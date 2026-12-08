package main

import (
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

const (
	shell  = "<!doctype html>SHELL"
	secret = "SECRET"
)

// fixture builds a web root shaped like the real build. The secret sits one
// level above the root, where no request may reach it.
func fixture(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	root := filepath.Join(dir, "site")
	files := map[string]string{
		"index.html":                                shell,
		"service-worker.js":                         "self.x=1",
		"manifest.webmanifest":                      "{}",
		"favicon.svg":                               "<svg/>",
		"icon-192.png":                              "png",
		"_app/version.json":                         `{"version":"1"}`,
		"_app/immutable/chunks/app.js":              "console.log(1)",
		"_app/immutable/chunks/app.js.br":           "BR-APP",
		"_app/immutable/chunks/app.js.gz":           "GZ-APP",
		"_app/immutable/chunks/lonely.js.br":        "BR-LONE",
		"_app/immutable/assets/common_wasm_bg.wasm": "\x00asm",
		"_app/immutable/assets/font.woff2":          "wOF2",
	}
	for rel, body := range files {
		p := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "secret.txt"), []byte(secret), 0o644); err != nil {
		t.Fatal(err)
	}
	return root
}

func serve(root, method, target string, hdr map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, nil)
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	newHandler(root, nil).ServeHTTP(rec, req)
	return rec
}

func TestServe(t *testing.T) {
	root := fixture(t)
	const immutable = "public, max-age=31536000, immutable"
	const html = "text/html; charset=utf-8"

	tests := []struct {
		name, method, target string
		status               int
		ctype, cache, body   string // "" means not checked
	}{
		{"root is the shell", "GET", "/", 200, html, "no-cache", shell},
		{"route falls back to the shell", "GET", "/edit/abc", 200, html, "no-cache", shell},
		{"nested route falls back", "GET", "/present/x/y", 200, html, "no-cache", shell},
		{"missing script under _app is 404", "GET", "/_app/immutable/nope.js", 404, "", "", ""},
		{"missing file under _app is 404", "GET", "/_app/nope", 404, "", "", ""},
		{"_app directory is not listed", "GET", "/_app/immutable/", 404, "", "", ""},
		{"missing png is 404", "GET", "/missing.png", 404, "", "", ""},
		{"route with an extension is 404", "GET", "/edit/abc.json", 404, "", "", ""},
		{"dot files are never served", "GET", "/.git/config", 404, "", "", ""},
		{"wasm type and immutable cache", "GET", "/_app/immutable/assets/common_wasm_bg.wasm", 200,
			"application/wasm", immutable, "\x00asm"},
		{"js type and immutable cache", "GET", "/_app/immutable/chunks/app.js", 200,
			"text/javascript; charset=utf-8", immutable, "console.log(1)"},
		{"webmanifest type", "GET", "/manifest.webmanifest", 200,
			"application/manifest+json", "no-cache", "{}"},
		{"service worker revalidates", "GET", "/service-worker.js", 200,
			"text/javascript; charset=utf-8", "no-cache", "self.x=1"},
		{"version file revalidates", "GET", "/_app/version.json", 200,
			"application/json", "no-cache", `{"version":"1"}`},
		{"svg type and short cache", "GET", "/favicon.svg", 200,
			"image/svg+xml", "public, max-age=3600", "<svg/>"},
		{"png type", "GET", "/icon-192.png", 200, "image/png", "public, max-age=3600", "png"},
		{"woff2 type", "GET", "/_app/immutable/assets/font.woff2", 200,
			"font/woff2", immutable, "wOF2"},
		{"HEAD of the shell", "HEAD", "/edit/abc", 200, html, "no-cache", ""},
		{"HEAD of a file", "HEAD", "/service-worker.js", 200,
			"text/javascript; charset=utf-8", "no-cache", ""},
		{"POST is refused", "POST", "/edit/abc", 405, "", "", ""},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rec := serve(root, tc.method, tc.target, nil)
			if rec.Code != tc.status {
				t.Fatalf("status = %d, want %d", rec.Code, tc.status)
			}
			if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
				t.Errorf("X-Content-Type-Options = %q, want nosniff", got)
			}
			if tc.ctype != "" {
				if got := rec.Header().Get("Content-Type"); got != tc.ctype {
					t.Errorf("Content-Type = %q, want %q", got, tc.ctype)
				}
			}
			if tc.cache != "" {
				if got := rec.Header().Get("Cache-Control"); got != tc.cache {
					t.Errorf("Cache-Control = %q, want %q", got, tc.cache)
				}
			}
			if tc.body != "" && rec.Body.String() != tc.body {
				t.Errorf("body = %q, want %q", rec.Body.String(), tc.body)
			}
			if tc.method == http.MethodHead && rec.Body.Len() != 0 {
				t.Errorf("HEAD wrote a body of %d bytes", rec.Body.Len())
			}
			if tc.method == http.MethodPost && rec.Header().Get("Allow") != "GET, HEAD" {
				t.Errorf("Allow = %q, want GET, HEAD", rec.Header().Get("Allow"))
			}
		})
	}
}

func TestTraversalStaysInsideRoot(t *testing.T) {
	root := fixture(t)
	for _, target := range []string{
		"/../secret.txt",
		"/../../secret.txt",
		"/%2e%2e/secret.txt",
		"/%2e%2e/%2e%2e/secret.txt",
		"/..%2fsecret.txt",
		"/..%2f..%2fsecret.txt",
		"/_app/../../secret.txt",
		"/..%5csecret.txt",
		"/%00/../secret.txt",
	} {
		rec := serve(root, http.MethodGet, target, nil)
		if strings.Contains(rec.Body.String(), secret) {
			t.Errorf("%s served the file above the root", target)
		}
		if rec.Code != http.StatusNotFound && rec.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 404 or 400", target, rec.Code)
		}
	}
}

func TestPrecompressedSibling(t *testing.T) {
	root := fixture(t)
	const js = "/_app/immutable/chunks/app.js"
	tests := []struct{ name, accept, enc, body string }{
		{"brotli preferred", "gzip, deflate, br", "br", "BR-APP"},
		{"gzip when no brotli", "gzip", "gzip", "GZ-APP"},
		{"q=0 refuses brotli", "br;q=0, gzip;q=0.5", "gzip", "GZ-APP"},
		{"no header serves the original", "", "", "console.log(1)"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rec := serve(root, http.MethodGet, js, map[string]string{"Accept-Encoding": tc.accept})
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", rec.Code)
			}
			if got := rec.Header().Get("Content-Encoding"); got != tc.enc {
				t.Errorf("Content-Encoding = %q, want %q", got, tc.enc)
			}
			if got := rec.Header().Get("Content-Type"); got != "text/javascript; charset=utf-8" {
				t.Errorf("Content-Type = %q, want the original file's type", got)
			}
			if got := rec.Header().Get("Vary"); got != "Accept-Encoding" {
				t.Errorf("Vary = %q, want Accept-Encoding", got)
			}
			if rec.Body.String() != tc.body {
				t.Errorf("body = %q, want %q", rec.Body.String(), tc.body)
			}
		})
	}

	// A .br sibling alone must not stand in for a file that is not there.
	rec := serve(root, http.MethodGet, "/_app/immutable/chunks/lonely.js", map[string]string{"Accept-Encoding": "br"})
	if rec.Code != http.StatusNotFound {
		t.Errorf("lone sibling: status = %d, want 404", rec.Code)
	}
}

func TestProbe(t *testing.T) {
	// The health check answers 200 for a root with an index, and 1 without one.
	ok := httptest.NewServer(newHandler(fixture(t), nil))
	defer ok.Close()
	if code := probe(portOf(t, ok)); code != 0 {
		t.Errorf("probe against a served root = %d, want 0", code)
	}

	empty := httptest.NewServer(newHandler(t.TempDir(), nil))
	defer empty.Close()
	if code := probe(portOf(t, empty)); code != 1 {
		t.Errorf("probe against a root without index.html = %d, want 1", code)
	}
}

func portOf(t *testing.T, s *httptest.Server) string {
	t.Helper()
	addr, ok := s.Listener.Addr().(*net.TCPAddr)
	if !ok {
		t.Fatalf("listener address %v is not TCP", s.Listener.Addr())
	}
	return strconv.Itoa(addr.Port)
}
