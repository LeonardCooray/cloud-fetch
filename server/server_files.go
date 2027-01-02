package server

import (
	"container/heap"
	"errors"
	"log"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/LeonardCooray/cloud-fetch/engine"
	"github.com/jpillora/archive"
)

// maxListed caps the Downloads list, which is walked every second and held
// by every open page.
const maxListed = 5000

type fsNode struct {
	Name     string
	Size     int64
	Modified time.Time
	Children []*fsNode
	// Hidden is how many of a folder's items the cap left out. Partial means
	// something in it, at any depth, was, so Size is a minimum.
	Hidden  int  `json:",omitempty"`
	Partial bool `json:",omitempty"`
}

// listFiles expects s.state to be locked.
func (s *Server) listFiles() *fsNode {
	rootDir := s.state.Config.DownloadDirectory
	if _, err := os.Stat(rootDir); err != nil {
		return &fsNode{}
	}
	root, err := listTree(rootDir, maxListed)
	if err != nil {
		log.Printf("File listing failed: %s", err)
		return &fsNode{}
	}
	return root
}

func (s *Server) serveFiles(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/download/") {
		url := strings.TrimPrefix(r.URL.Path, "/download/")
		//dldir is absolute
		s.state.Lock()
		dldir := s.state.Config.DownloadDirectory
		s.state.Unlock()
		file := filepath.Join(dldir, url)
		if !insideDir(dldir, file) {
			http.Error(w, "Invalid path", http.StatusBadRequest)
			return
		}
		// an unfinished file is read through the torrent, since its bytes on
		// disk have holes where pieces haven't arrived
		if r.Method == "GET" && s.serveStream(w, r, dldir, file) {
			return
		}
		info, err := os.Stat(file)
		if err != nil {
			http.Error(w, "File stat error: "+err.Error(), http.StatusBadRequest)
			return
		}
		switch r.Method {
		case "GET":
			if info.IsDir() {
				w.Header().Set("Content-Type", "application/zip")
				w.WriteHeader(200)
				//write .zip archive directly into response
				a := archive.NewZipWriter(w)
				a.AddDir(file)
				a.Close()
			} else {
				f, err := os.Open(file)
				if err != nil {
					http.Error(w, "File open error: "+err.Error(), http.StatusBadRequest)
					return
				}
				defer f.Close()
				ctype, err := fileType(info.Name(), f)
				if err != nil {
					http.Error(w, "File read error: "+err.Error(), http.StatusInternalServerError)
					return
				}
				setDownloadType(w.Header(), ctype)
				http.ServeContent(w, r, info.Name(), info.ModTime(), f)
			}
		case "DELETE":
			if err := os.RemoveAll(file); err != nil {
				http.Error(w, "Delete failed: "+err.Error(), http.StatusInternalServerError)
			}
		default:
			http.Error(w, "Not allowed", http.StatusMethodNotAllowed)
		}
		return
	}
	// no site may frame the UI: clicks inside a frame are same-origin, so
	// refuseCrossSite can't tell them from the user's own
	w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'")
	s.static.ServeHTTP(w, r)
}

// serveStream reports whether it handled the request: false means no torrent
// is still downloading file, so it's served from disk.
func (s *Server) serveStream(w http.ResponseWriter, r *http.Request, dldir, file string) bool {
	rel, err := filepath.Rel(dldir, file)
	if err != nil {
		return false
	}
	st, ok, err := s.engine.StreamFile(r.Context(), filepath.ToSlash(rel))
	if errors.Is(err, engine.ErrStreamPaused) {
		http.Error(w, err.Error(), http.StatusConflict)
		return true
	}
	if !ok {
		return false
	}
	defer st.Close()
	name := strings.TrimSuffix(filepath.Base(file), ".part")
	// set up front: ServeContent would otherwise sniff the first 512 bytes,
	// making even a mid-file Range request wait for the first piece
	setDownloadType(w.Header(), mime.TypeByExtension(filepath.Ext(name)))
	// zero modtime: there's no finished file to date yet, so no Last-Modified
	http.ServeContent(w, r, name, time.Time{}, st)
	return true
}

// insideDir reports whether p is strictly below dir. A plain prefix check
// would let "/dl" match "/dl2/secret".
func insideDir(dir, p string) bool {
	rel, err := filepath.Rel(dir, p)
	if err != nil || rel == "." {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// folder is one waiting for, or given, its place in listTree's result.
type folder struct {
	path    string
	node    *fsNode
	entries []os.DirEntry
}

// smallestFirst is a heap of folders by number of entries.
type smallestFirst []*folder

func (h smallestFirst) Len() int           { return len(h) }
func (h smallestFirst) Less(i, j int) bool { return len(h[i].entries) < len(h[j].entries) }
func (h smallestFirst) Swap(i, j int)      { h[i], h[j] = h[j], h[i] }
func (h *smallestFirst) Push(f any)        { *h = append(*h, f.(*folder)) }
func (h *smallestFirst) Pop() any {
	old := *h
	f := old[len(old)-1]
	*h = old[:len(old)-1]
	return f
}

// listTree lists up to limit items below root. It always fills the smallest
// folder found so far next, at any depth, so what a huge folder can't fit is
// left out of that folder and not of the others.
func listTree(root string, limit int) (*fsNode, error) {
	info, err := os.Stat(root)
	if err != nil {
		return nil, err
	}
	entries, err := listable(root)
	if err != nil {
		return nil, err
	}
	top := &fsNode{Name: info.Name(), Modified: info.ModTime(), Children: []*fsNode{}}
	waiting := &smallestFirst{{path: root, node: top, entries: entries}}
	var all []*folder // parents before their children
	for waiting.Len() > 0 {
		f := heap.Pop(waiting).(*folder)
		all = append(all, f)
		for i, e := range f.entries {
			if limit == 0 {
				f.node.Hidden = len(f.entries) - i
				break
			}
			info, err := e.Info()
			if err != nil {
				continue // gone since the folder was read
			}
			c := &fsNode{Name: e.Name(), Size: info.Size(), Modified: info.ModTime()}
			if e.IsDir() {
				path := filepath.Join(f.path, e.Name())
				entries, err := listable(path)
				if err != nil {
					continue
				}
				c.Size = 0
				// non-nil so an empty folder marshals as [] and still reads as a folder
				c.Children = []*fsNode{}
				heap.Push(waiting, &folder{path: path, node: c, entries: entries})
			}
			limit--
			f.node.Children = append(f.node.Children, c)
		}
		f.entries = nil
	}
	// backwards, so a folder's subfolders are added up before it is
	for _, f := range slices.Backward(all) {
		n := f.node
		n.Partial = n.Hidden > 0
		for _, c := range n.Children {
			n.Size += c.Size
			n.Partial = n.Partial || c.Partial
		}
	}
	return top, nil
}

// listable returns a folder's files and folders, without dotfiles, symlinks
// and other special files.
func listable(dir string) ([]os.DirEntry, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(entries, func(e os.DirEntry) bool {
		return strings.HasPrefix(e.Name(), ".") || !(e.IsDir() || e.Type().IsRegular())
	}), nil
}
