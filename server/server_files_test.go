package server

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestListFilesWalksTreeSkippingHiddenAndSymlinks(t *testing.T) {
	s, root := newTestServer(t, "")
	dl := filepath.Join(root, "downloads")
	os.MkdirAll(filepath.Join(dl, "Show", "S01"), 0755)
	os.WriteFile(filepath.Join(dl, "Show", "S01", "e1.mkv"), make([]byte, 300), 0644)
	os.WriteFile(filepath.Join(dl, "Show", "notes.txt"), make([]byte, 20), 0644)
	os.WriteFile(filepath.Join(dl, "b.iso"), make([]byte, 7), 0644)
	os.MkdirAll(filepath.Join(dl, ".cloud-fetch"), 0700)
	os.WriteFile(filepath.Join(dl, ".cloud-fetch", "x.json"), make([]byte, 1000), 0600)
	os.Symlink("/etc", filepath.Join(dl, "etc-link"))

	tree := s.listFiles()

	if tree.Size != 327 {
		t.Fatalf("root size %d, want 327 (hidden store and symlink excluded)", tree.Size)
	}
	var names []string
	for _, c := range tree.Children {
		names = append(names, c.Name)
	}
	if len(names) != 2 || names[0] != "Show" || names[1] != "b.iso" {
		t.Fatalf("root children %v, want [Show b.iso]", names)
	}
	show := tree.Children[0]
	if show.Size != 320 || len(show.Children) != 2 || show.Children[0].Name != "S01" || show.Children[1].Name != "notes.txt" {
		t.Fatalf("Show node wrong: size %d children %d", show.Size, len(show.Children))
	}
	if ep := show.Children[0].Children; len(ep) != 1 || ep[0].Name != "e1.mkv" || ep[0].Size != 300 {
		t.Fatalf("S01 contents wrong: %+v", ep)
	}
}

// The UI tells folders from files by Children being a list, so an empty
// folder must send [] rather than null.
func TestListFilesSendsEmptyFolderAsFolder(t *testing.T) {
	s, root := newTestServer(t, "")
	os.MkdirAll(filepath.Join(root, "downloads", "empty"), 0755)

	b, err := json.Marshal(s.listFiles())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"Name":"empty","Size":0,`) || !strings.Contains(string(b), `"Children":[]`) {
		t.Fatalf("empty folder not sent as a folder: %s", b)
	}
}

// writeFiles creates n one-byte files in dir.
func writeFiles(t *testing.T, dir string, n int) {
	t.Helper()
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	for i := range n {
		if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("f%03d", i)), []byte("x"), 0644); err != nil {
			t.Fatal(err)
		}
	}
}

func childNamed(t *testing.T, n *fsNode, name string) *fsNode {
	t.Helper()
	for _, c := range n.Children {
		if c.Name == name {
			return c
		}
	}
	t.Fatalf("%s isn't listed in %s", name, n.Name)
	return nil
}

func countNodes(n *fsNode) int {
	total := len(n.Children)
	for _, c := range n.Children {
		total += countNodes(c)
	}
	return total
}

func TestBigFolderDoesNotPushOthersOffTheList(t *testing.T) {
	dl := t.TempDir()
	writeFiles(t, filepath.Join(dl, "big"), 50)
	writeFiles(t, filepath.Join(dl, "nested", "deep"), 2)
	writeFiles(t, filepath.Join(dl, "small"), 3)

	tree, err := listTree(dl, 20)
	if err != nil {
		t.Fatal(err)
	}
	if got := countNodes(tree); got != 20 {
		t.Fatalf("%d items listed, want 20", got)
	}
	// 3 folders, nested's 1, deep's 2 and small's 3 leave 11 for big
	big, small := childNamed(t, tree, "big"), childNamed(t, tree, "small")
	if len(big.Children) != 11 || big.Hidden != 39 || !big.Partial {
		t.Fatalf("big: %d listed, %d hidden, partial %v; want 11, 39, true", len(big.Children), big.Hidden, big.Partial)
	}
	if len(small.Children) != 3 || small.Hidden != 0 || small.Partial {
		t.Fatalf("small: %d listed, %d hidden, partial %v; want 3, 0, false", len(small.Children), small.Hidden, small.Partial)
	}
	// a folder further down counts by its own size, not its depth
	nested := childNamed(t, tree, "nested")
	if deep := childNamed(t, nested, "deep"); len(deep.Children) != 2 || nested.Partial {
		t.Fatalf("deep: %d listed, nested partial %v; want 2, false", len(deep.Children), nested.Partial)
	}
	if !tree.Partial || tree.Hidden != 0 {
		t.Fatalf("root: partial %v, %d hidden; want true, 0", tree.Partial, tree.Hidden)
	}
}

func TestFolderWithNoRoomLeftSaysSo(t *testing.T) {
	dl := t.TempDir()
	writeFiles(t, filepath.Join(dl, "a", "b"), 2)
	tree, err := listTree(dl, 2)
	if err != nil {
		t.Fatal(err)
	}
	a := childNamed(t, tree, "a")
	b := childNamed(t, a, "b")
	if len(b.Children) != 0 || b.Hidden != 2 || !b.Partial {
		t.Fatalf("b: %d listed, %d hidden, partial %v; want 0, 2, true", len(b.Children), b.Hidden, b.Partial)
	}
	if !a.Partial || a.Hidden != 0 || !tree.Partial {
		t.Fatalf("partial should reach every parent: a %v, root %v", a.Partial, tree.Partial)
	}
}

func TestListThatJustFitsIsNotPartial(t *testing.T) {
	dl := t.TempDir()
	writeFiles(t, filepath.Join(dl, "a"), 9)
	tree, err := listTree(dl, 10)
	if err != nil {
		t.Fatal(err)
	}
	if countNodes(tree) != 10 || tree.Partial {
		t.Fatalf("%d listed, partial %v; want 10, false", countNodes(tree), tree.Partial)
	}
	if b, _ := json.Marshal(tree); strings.Contains(string(b), "Partial") || strings.Contains(string(b), "Hidden") {
		t.Fatalf("a full list should send neither field: %s", b)
	}
}

// Entries that are never listed mustn't be reported as missing.
func TestHiddenCountIgnoresDotFilesAndSymlinks(t *testing.T) {
	dl := t.TempDir()
	writeFiles(t, dl, 4)
	os.WriteFile(filepath.Join(dl, ".secret"), nil, 0644)
	os.Symlink("/etc", filepath.Join(dl, "z-link"))
	tree, err := listTree(dl, 3)
	if err != nil {
		t.Fatal(err)
	}
	if len(tree.Children) != 3 || tree.Hidden != 1 {
		t.Fatalf("%d listed, %d hidden; want 3, 1", len(tree.Children), tree.Hidden)
	}
}

func TestUnreadableFolderIsLeftOut(t *testing.T) {
	dl := t.TempDir()
	writeFiles(t, filepath.Join(dl, "ok"), 1)
	locked := filepath.Join(dl, "locked")
	os.Mkdir(locked, 0000)
	t.Cleanup(func() { os.Chmod(locked, 0755) })
	if _, err := os.ReadDir(locked); err == nil {
		t.Skip("running as a user who can read everything")
	}
	tree, err := listTree(dl, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(tree.Children) != 1 || tree.Children[0].Name != "ok" || tree.Size != 1 {
		t.Fatalf("got %d children, size %d; want only ok", len(tree.Children), tree.Size)
	}
}
