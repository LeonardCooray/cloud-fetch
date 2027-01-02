package server

import (
	"io"
	"mime"
	"net/http"
	"path/filepath"
	"strings"
)

// refuseCrossSite stops other websites from using the browser's saved login
// to change anything here. IDM, VLC, curl and the like send neither header
// it goes by, so they pass.
func refuseCrossSite(h http.Handler) http.Handler {
	p := http.NewCrossOriginProtection()
	p.SetDenyHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "Refused: this request came from another site. Behind a plain HTTP reverse proxy, make it pass on the original Host header.", http.StatusForbidden)
	}))
	return p.Handler(h)
}

// setDownloadType sets a download's Content-Type, and sandboxes anything a
// browser might run as a page: downloads share the UI's origin, so a script
// in one would act with the user's login. An empty ctype means unknown.
func setDownloadType(h http.Header, ctype string) {
	if ctype == "" {
		ctype = "application/octet-stream"
	}
	h.Set("Content-Type", ctype)
	if !inert(ctype) {
		h.Set("Content-Security-Policy", "sandbox")
	}
}

// inert lists types browsers never run scripts from in the page's origin. It
// is an allowlist so an unexpected type is sandboxed; PDFs have to be on it,
// because Chrome won't show a sandboxed one.
func inert(ctype string) bool {
	t, _, err := mime.ParseMediaType(ctype)
	if err != nil || strings.HasSuffix(t, "+xml") {
		return false
	}
	switch t {
	case "application/octet-stream", "application/pdf", "application/zip", "text/plain":
		return true
	}
	kind, _, _ := strings.Cut(t, "/")
	return kind == "video" || kind == "audio" || kind == "image"
}

// fileType picks the type http.ServeContent would: by name, then by content.
func fileType(name string, f io.ReadSeeker) (string, error) {
	if t := mime.TypeByExtension(filepath.Ext(name)); t != "" {
		return t, nil
	}
	var buf [512]byte
	n, _ := io.ReadFull(f, buf[:])
	_, err := f.Seek(0, io.SeekStart)
	return http.DetectContentType(buf[:n]), err
}
