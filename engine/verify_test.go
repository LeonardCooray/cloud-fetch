package engine

import (
	"bytes"
	"crypto/sha1"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/anacrolix/torrent"
	"github.com/anacrolix/torrent/bencode"
	"github.com/anacrolix/torrent/metainfo"
)

// badLastPiece puts a full-size file in dir whose last piece alone fails its
// hash. Pieces are checked in order, so a check cut short never reaches it.
func badLastPiece(t *testing.T, dir string) *metainfo.MetaInfo {
	t.Helper()
	const n = 4096
	good := sha1.Sum(make([]byte, pieceLen))
	hashes := bytes.Repeat(good[:], n)
	hashes[len(hashes)-1] ^= 0xff
	info := metainfo.Info{Name: "big.bin", PieceLength: pieceLen, Length: n * pieceLen, Pieces: hashes}
	b, err := bencode.Marshal(info)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, info.Name)
	if err := os.WriteFile(path, nil, 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.Truncate(path, info.Length); err != nil {
		t.Fatal(err)
	}
	return &metainfo.MetaInfo{InfoBytes: b}
}

func currentVerify(e *Engine, ih string) *verification {
	e.mut.Lock()
	defer e.mut.Unlock()
	return e.ts[ih].verify
}

func TestInterruptedVerificationIsRedoneAfterARestart(t *testing.T) {
	for name, interrupt := range map[string]func(*testing.T, *Engine, string) *Engine{
		"process restart": restart,
		"reconfigure": func(t *testing.T, e *Engine, dir string) *Engine {
			if err := configureOnFreePort(t, e, Config{DownloadDirectory: dir, AutoStart: true}); err != nil {
				t.Fatal(err)
			}
			return e
		},
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			mi := badLastPiece(t, dir)
			ih := mi.HashInfoBytes().HexString()
			e := startEngine(t, dir)
			if err := e.NewTorrent(torrent.TorrentSpecFromMetaInfo(mi)); err != nil {
				t.Fatal(err)
			}
			v := currentVerify(e, ih)
			select {
			case <-v.done:
				t.Fatal("the verification finished before it could be interrupted")
			default:
			}
			e = interrupt(t, e, dir)
			percentEventually(t, e, ih, 99.97) // 4095 of 4096 pieces
		})
	}
}

func TestMagnetRestartedBeforeMetadataStillVerifiesDataOnDisk(t *testing.T) {
	dir := t.TempDir()
	mi := dataTorrent(t, dir, "junk.bin", bytes.Repeat([]byte{0x55}, 300000))
	ih := mi.HashInfoBytes().HexString()
	e := startEngine(t, dir)
	if err := e.NewMagnet("magnet:?xt=urn:btih:" + ih); err != nil {
		t.Fatal(err)
	}
	e = restart(t, e, dir)
	h, _ := str2ih(ih)
	tt, ok := e.client.Torrent(h)
	if !ok {
		t.Fatal("magnet not in client")
	}
	if err := tt.SetInfoBytes(mi.InfoBytes); err != nil {
		t.Fatal(err)
	}
	percentEventually(t, e, ih, 0)
}

// savedUnverified is what a restart would read back for ih.
func savedUnverified(t *testing.T, e *Engine, ih string) bool {
	t.Helper()
	saved, errs := e.store.load()
	if len(errs) != 0 {
		t.Fatal(errs)
	}
	for _, st := range saved {
		if st.InfoHash == ih {
			return st.Unverified
		}
	}
	t.Fatalf("no record for %s", ih)
	return false
}

// Rehashing a large folder on every start is slow, so a finished
// verification must stick.
func TestFinishedVerificationIsNotRepeatedAfterARestart(t *testing.T) {
	dir := t.TempDir()
	mi := dataTorrent(t, dir, "good.bin", nil)
	ih := mi.HashInfoBytes().HexString()
	e := startEngine(t, dir)
	if err := e.NewTorrent(torrent.TorrentSpecFromMetaInfo(mi)); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(10 * time.Second)
	for savedUnverified(t, e, ih) {
		if time.Now().After(deadline) {
			t.Fatal("the finished verification was never recorded")
		}
		time.Sleep(20 * time.Millisecond)
	}
	e = restart(t, e, dir)
	if currentVerify(e, ih) != nil {
		t.Fatal("verified again after a restart")
	}
	percentEventually(t, e, ih, 100)
}

// Pausing saves the record again; it mustn't lose the unfinished check.
func TestPausingDuringVerificationKeepsItPending(t *testing.T) {
	dir := t.TempDir()
	mi := badLastPiece(t, dir)
	ih := mi.HashInfoBytes().HexString()
	e := startEngine(t, dir)
	if err := e.NewTorrent(torrent.TorrentSpecFromMetaInfo(mi)); err != nil {
		t.Fatal(err)
	}
	if err := e.StopTorrent(ih); err != nil {
		t.Fatal(err)
	}
	select {
	case <-currentVerify(e, ih).done:
		t.Fatal("the verification finished before it could be interrupted")
	default:
	}
	e = restart(t, e, dir)
	percentEventually(t, e, ih, 99.97)
}

// The verification reports back after releasing its waiters, so a delete can
// get in between.
func TestDeletingAsVerificationFinishesLeavesNoRecord(t *testing.T) {
	dir := t.TempDir()
	mi := dataTorrent(t, dir, "good.bin", nil)
	e := startEngine(t, dir)
	e.mut.Lock()
	tt, err := e.client.AddTorrent(mi)
	if err != nil {
		e.mut.Unlock()
		t.Fatal(err)
	}
	tr := e.trackLocked(tt, "", true, true)
	e.saveLocked(tr)
	<-tr.verify.done
	e.dropLocked(tr)
	e.mut.Unlock()
	time.Sleep(300 * time.Millisecond) // the report is waiting for e.mut
	if saved, _ := e.store.load(); len(saved) != 0 {
		t.Fatalf("deleted torrent's record came back: %+v", saved[0].record)
	}
	if _, err := os.Stat(filepath.Join(dir, storeDirName, tr.InfoHash+".json")); !os.IsNotExist(err) {
		t.Fatalf("deleted torrent's record is back on disk (%v)", err)
	}
}
