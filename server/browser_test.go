package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// deleteFile asks the server to delete a download with the given browser
// headers, and reports the status and whether the file is still there.
func deleteFile(t *testing.T, auth string, headers map[string]string) (int, bool) {
	t.Helper()
	s, root := newTestServer(t, auth)
	file := filepath.Join(root, "downloads", "a.txt")
	if err := os.WriteFile(file, []byte("a"), 0644); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("DELETE", "http://files.example:3000/download/a.txt", nil)
	if auth != "" {
		r.SetBasicAuth("leo", "pw")
	}
	for k, v := range headers {
		r.Header.Set(k, v)
	}
	w := do(t, s.handler(), r)
	_, err := os.Stat(file)
	return w.Code, err == nil
}

func TestChangesFromOtherSitesAreRefused(t *testing.T) {
	for name, headers := range map[string]map[string]string{
		"cross-site":                 {"Sec-Fetch-Site": "cross-site", "Origin": "https://other.example"},
		"another port or subdomain":  {"Sec-Fetch-Site": "same-site", "Origin": "http://files.example:4000"},
		"plain HTTP, Origin only":    {"Origin": "http://other.example"},
		"sandboxed page, no address": {"Origin": "null"},
	} {
		for _, auth := range []string{"", "leo:pw"} {
			t.Run(name+" auth="+auth, func(t *testing.T) {
				code, kept := deleteFile(t, auth, headers)
				if code != http.StatusForbidden || !kept {
					t.Fatalf("status %d, file kept %v; want 403 and kept", code, kept)
				}
			})
		}
	}
}

func TestChangesFromTheUIAndOtherProgramsStillWork(t *testing.T) {
	for name, headers := range map[string]map[string]string{
		"no browser headers":      nil,
		"same origin":             {"Sec-Fetch-Site": "same-origin", "Origin": "http://files.example:3000"},
		"same origin, plain HTTP": {"Origin": "http://files.example:3000"},
		"proxy that changes Host": {"Sec-Fetch-Site": "same-origin", "Origin": "https://public.example"},
		"typed or from an add-on": {"Sec-Fetch-Site": "none"},
	} {
		t.Run(name, func(t *testing.T) {
			if code, kept := deleteFile(t, "leo:pw", headers); code != http.StatusOK || kept {
				t.Fatalf("status %d, file kept %v; want 200 and deleted", code, kept)
			}
		})
	}
}

func TestEveryAPIActionIsRefusedFromOtherSites(t *testing.T) {
	s, _ := newTestServer(t, "")
	h := s.handler()
	for _, action := range []string{"configure", "magnet", "url", "torrentfile", "torrent", "file", "clearfinished", "share", "share-revoke"} {
		r := httptest.NewRequest("POST", "/api/"+action, nil)
		r.Header.Set("Sec-Fetch-Site", "cross-site")
		if w := do(t, h, r); w.Code != http.StatusForbidden {
			t.Errorf("%s: status %d, want 403", action, w.Code)
		}
	}
}

// Links on other pages must keep opening downloads and share links.
func TestDownloadsOpenFromOtherSites(t *testing.T) {
	s, root := newTestServer(t, "")
	os.WriteFile(filepath.Join(root, "downloads", "movie.mkv"), movie(), 0644)
	r := httptest.NewRequest("GET", "/download/movie.mkv", nil)
	r.Header.Set("Sec-Fetch-Site", "cross-site")
	if w := do(t, s.handler(), r); w.Code != http.StatusOK {
		t.Fatalf("status %d, want 200", w.Code)
	}
}

const page = "<!doctype html><script>1</script>"

func TestDownloadedPagesAreSandboxed(t *testing.T) {
	s, root := newTestServer(t, "")
	h := s.handler()
	for name, body := range map[string]string{
		"page.html":  page,
		"PAGE.HTM":   page,
		"page.xhtml": page,
		"image.svg":  `<svg xmlns="http://www.w3.org/2000/svg"/>`,
		"feed.xml":   `<?xml version="1.0"?><a/>`,
		"README":     page, // no extension, so the type comes from the content
	} {
		os.WriteFile(filepath.Join(root, "downloads", name), []byte(body), 0644)
		links := shareLinks(t, h, []int64{3600}, name)
		for _, link := range []string{"download/" + name, links.Links[0][0]} {
			w := get(t, h, link)
			if w.Code != http.StatusOK || w.Body.String() != body {
				t.Errorf("%s: status %d, body %q", link, w.Code, w.Body)
			}
			if got := w.Header().Get("Content-Security-Policy"); got != "sandbox" {
				t.Errorf("%s (%s): Content-Security-Policy %q, want sandbox", link, w.Header().Get("Content-Type"), got)
			}
		}
	}
}

// Browsers refuse to show a sandboxed PDF, and media needs no sandbox.
func TestMediaAndDocumentsAreNotSandboxed(t *testing.T) {
	s, root := newTestServer(t, "")
	for name, body := range map[string]string{
		"book.pdf":  "%PDF-1.4",
		"photo.png": "\x89PNG\r\n\x1a\n",
		"notes.txt": page, // served as text, so never run
		"song":      "ID3\x03\x00\x00",
	} {
		os.WriteFile(filepath.Join(root, "downloads", name), []byte(body), 0644)
		w := get(t, s.handler(), "download/"+name)
		if got := w.Header().Get("Content-Security-Policy"); w.Code != http.StatusOK || got != "" {
			t.Errorf("%s (%s): status %d, Content-Security-Policy %q", name, w.Header().Get("Content-Type"), w.Code, got)
		}
	}
}

// Inside another site's frame the UI's own requests are same-origin, so a
// tricked click would pass the cross-site check.
func TestUICannotBeFramed(t *testing.T) {
	s, _ := newTestServer(t, "")
	for _, path := range []string{"", "index.html"} {
		w := get(t, s.handler(), path)
		if got := w.Header().Get("Content-Security-Policy"); got != "frame-ancestors 'none'" {
			t.Errorf("/%s: Content-Security-Policy %q", path, got)
		}
	}
}

func TestRefusedRequestsDoNotCountAsFailedLogins(t *testing.T) {
	s, _ := newTestServer(t, "leo:pw")
	h := s.handler()
	for range 10 {
		r := httptest.NewRequest("POST", "/api/clearfinished", nil)
		r.SetBasicAuth("leo", "wrong")
		r.Header.Set("Sec-Fetch-Site", "cross-site")
		if w := do(t, h, r); w.Code != http.StatusForbidden {
			t.Fatalf("status %d, want 403", w.Code)
		}
	}
	r := httptest.NewRequest("GET", "/", nil)
	r.SetBasicAuth("leo", "pw")
	if w := do(t, h, r); w.Code != http.StatusOK {
		t.Fatalf("login after refused requests: status %d, want 200", w.Code)
	}
}
