package server

import (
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
	// unreadable folders are dropped from the list
	unreadable bool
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

// listTree lists up to limit items below root. It goes level by level, and
// through the smallest folders of a level first, so what a huge folder can't
// fit is left out of that folder and not of its neighbours.
func listTree(root string, limit int) (*fsNode, error) {
	type folder struct {
		path    string
		node    *fsNode
		entries []os.DirEntry
	}
	info, err := os.Stat(root)
	if err != nil {
		return nil, err
	}
	top := &folder{path: root, node: &fsNode{Name: info.Name(), Modified: info.ModTime(), Children: []*fsNode{}}}
	var all []*folder // parents before their children
	for level := []*folder{top}; len(level) > 0; {
		for _, f := range level {
			if f.entries, err = listable(f.path); err != nil {
				if f == top {
					return nil, err
				}
				f.node.unreadable = true
			}
		}
		all = append(all, level...)
		slices.SortStableFunc(level, func(a, b *folder) int { return len(a.entries) - len(b.entries) })
		var next []*folder
		for _, f := range level {
			for i, e := range f.entries {
				if limit == 0 {
					f.node.Hidden = len(f.entries) - i
					break
				}
				info, err := e.Info()
				if err != nil {
					continue // gone since the folder was read
				}
				limit--
				c := &fsNode{Name: e.Name(), Size: info.Size(), Modified: info.ModTime()}
				if e.IsDir() {
					c.Size = 0
					// non-nil so an empty folder marshals as [] and still reads as a folder
					c.Children = []*fsNode{}
					next = append(next, &folder{path: filepath.Join(f.path, e.Name()), node: c})
				}
				f.node.Children = append(f.node.Children, c)
			}
			f.entries = nil
		}
		level = next
	}
	// backwards, so a folder's subfolders are added up before it is
	for _, f := range slices.Backward(all) {
		n := f.node
		n.Children = slices.DeleteFunc(n.Children, func(c *fsNode) bool { return c.unreadable })
		n.Partial = n.Hidden > 0
		for _, c := range n.Children {
			n.Size += c.Size
			n.Partial = n.Partial || c.Partial
		}
	}
	return top.node, nil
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
