// Command web-server serves the RedNotes Plus web build (the app/build folder
// that the `TARGET=web` Vite build writes) as static files.
//
// It uses only the standard library, so the image can be distroless and the
// whole server can be read in one sitting. It is not a general file server:
// the rules below are what a single-page app needs and nothing more.
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"os"
	"os/signal"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const (
	// Vite names every hashed chunk, asset and wasm file under this prefix, and
	// the name changes with its content, so a year-long immutable cache is safe.
	immutablePrefix = "/_app/immutable/"
	appPrefix       = "/_app/"

	cacheImmutable  = "public, max-age=31536000, immutable"
	cacheRevalidate = "no-cache"
	cacheShort      = "public, max-age=3600"

	// Sent by -healthcheck. Its requests are not logged, or the 30 s probe
	// would fill the container log.
	healthUserAgent = "rnp-healthcheck"
)

// contentTypes lists the types this app ships. The standard library reads the
// system mime table, which a distroless image does not have, so these are fixed
// here. Anything else falls back to mime.TypeByExtension.
var contentTypes = map[string]string{
	".html":        "text/html; charset=utf-8",
	".js":          "text/javascript; charset=utf-8",
	".mjs":         "text/javascript; charset=utf-8",
	".css":         "text/css; charset=utf-8",
	".json":        "application/json",
	".webmanifest": "application/manifest+json",
	".wasm":        "application/wasm",
	".svg":         "image/svg+xml",
	".png":         "image/png",
	".ico":         "image/x-icon",
	".woff":        "font/woff",
	".woff2":       "font/woff2",
	".txt":         "text/plain; charset=utf-8",
}

// encodings are the precompressed siblings the build writes (see the Dockerfile),
// in the order the server prefers them.
var encodings = []struct{ name, suffix string }{
	{"br", ".br"},
	{"gzip", ".gz"},
}

func main() {
	root := flag.String("root", "/srv", "directory holding the built web app")
	quiet := flag.Bool("quiet", false, "do not log requests")
	check := flag.Bool("healthcheck", false, "GET http://127.0.0.1:$PORT/ and exit 0 on 200, 1 otherwise")
	flag.Parse()

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	if *check {
		os.Exit(probe(port))
	}

	if info, err := os.Stat(*root); err != nil || !info.IsDir() {
		log.Fatalf("web root %q is not a directory", *root)
	}
	var logger *log.Logger
	if !*quiet {
		logger = log.New(os.Stdout, "", log.LstdFlags)
	}

	srv := &http.Server{
		Addr:    ":" + port,
		Handler: newHandler(*root, logger),
		// The timeouts bound how long a slow or stalled client can hold a
		// connection. WriteTimeout is generous: the wasm files are several MB
		// and may be sent over a slow link.
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      2 * time.Minute,
		IdleTimeout:       90 * time.Second,
		MaxHeaderBytes:    1 << 16,
	}

	// Containers stop with SIGTERM: finish the requests in flight, then exit.
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	log.Printf("serving %s on %s", *root, srv.Addr)

	select {
	case err := <-errc:
		// ListenAndServe returns only on failure here (for example, the port is in use).
		log.Fatal(err)
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			log.Fatalf("shutdown: %v", err)
		}
	}
}

// probe is the container health check. distroless has no curl and no shell, so
// the server answers for itself.
func probe(port string) int {
	req, err := http.NewRequest(http.MethodGet, "http://127.0.0.1:"+port+"/", nil)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	req.Header.Set("User-Agent", healthUserAgent)
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}

func newHandler(root string, logger *log.Logger) http.Handler {
	var h http.Handler = &site{root: root}
	if logger != nil {
		h = logRequests(h, logger)
	}
	return h
}

// site serves files from root under the rules in the package comment.
type site struct {
	root string
}

func (s *site) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Set on every response, errors included, so a file is never sniffed into
	// another type.
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "same-origin")
	// No Content-Security-Policy on purpose: the app runs wasm, blob: URLs and
	// workers, and a policy written without the browser at hand would break it.

	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		h.Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if strings.ContainsAny(r.URL.Path, "\x00\\") {
		// NUL and backslash have no place in a URL path. A backslash would also
		// be a path separator on Windows, so it is refused rather than cleaned.
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	clean, ok := cleanPath(r.URL.Path)
	if !ok {
		http.NotFound(w, r)
		return
	}
	if s.sendFile(w, r, clean) {
		return
	}

	// Not a file. A missing asset must fail rather than come back as HTML: the
	// browser would read that HTML as a script or stylesheet, and the service
	// worker would cache it.
	if clean == "/_app" || strings.HasPrefix(clean, appPrefix) || path.Ext(clean) != "" {
		http.NotFound(w, r)
		return
	}
	// Anything else is a route of the single-page app. The shell answers with
	// 200 and the client router takes over.
	if !s.sendFile(w, r, "/index.html") {
		http.Error(w, "index.html is missing from the web root", http.StatusInternalServerError)
	}
}

// cleanPath turns a URL path into a rooted, cleaned path, or reports false.
// path.Clean on a rooted path drops every leading "..", so the result cannot
// climb out of the root. Dot-segments are refused outright, so hidden files
// (a stray .DS_Store, a .env) are never served.
func cleanPath(urlPath string) (string, bool) {
	clean := path.Clean("/" + urlPath)
	for _, seg := range strings.Split(clean, "/") {
		if strings.HasPrefix(seg, ".") {
			return "", false
		}
	}
	return clean, true
}

// fileIn joins a cleaned URL path onto root and checks that the result is still
// inside root. This is the second guard after cleanPath.
func fileIn(root, clean string) (string, bool) {
	full := filepath.Join(root, filepath.FromSlash(clean))
	rel, err := filepath.Rel(root, full)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", false
	}
	return full, true
}

// sendFile writes the regular file at urlPath, or its precompressed sibling when
// the client accepts one, and reports whether it found a file. Directories never
// match, so there are no listings.
func (s *site) sendFile(w http.ResponseWriter, r *http.Request, urlPath string) bool {
	full, ok := fileIn(s.root, urlPath)
	if !ok {
		return false
	}
	f, info, enc, ok := openBest(full, r.Header.Get("Accept-Encoding"))
	if !ok {
		return false
	}
	defer f.Close()

	h := w.Header()
	// The type comes from the original name, never from the .br or .gz sibling.
	h.Set("Content-Type", contentType(urlPath))
	h.Set("Cache-Control", cacheControl(urlPath))
	// Caches must keep the encodings apart, or a gzip body reaches a client that
	// asked for something else.
	h.Set("Vary", "Accept-Encoding")
	if enc != "" {
		h.Set("Content-Encoding", enc)
	}
	// Each encoding is a different file, so each gets its own ETag.
	h.Set("ETag", fmt.Sprintf(`"%x-%x-%s"`, info.Size(), info.ModTime().UnixNano(), enc))
	// ServeContent answers conditional requests (304) and HEAD. It takes the
	// type from the name only when Content-Type is not set already.
	http.ServeContent(w, r, urlPath, info.ModTime(), f)
	return true
}

// openBest opens the file, or the precompressed sibling the client accepts, in
// the order of encodings. The original must exist: a lone .gz never stands in
// for the file it was made from.
func openBest(full, acceptEncoding string) (*os.File, os.FileInfo, string, bool) {
	if !isRegular(full) {
		return nil, nil, "", false
	}
	for _, e := range encodings {
		if !acceptsEncoding(acceptEncoding, e.name) || !isRegular(full+e.suffix) {
			continue
		}
		if f, info, err := openFile(full + e.suffix); err == nil {
			return f, info, e.name, true
		}
	}
	f, info, err := openFile(full)
	if err != nil {
		return nil, nil, "", false
	}
	return f, info, "", true
}

func isRegular(name string) bool {
	info, err := os.Stat(name)
	return err == nil && info.Mode().IsRegular()
}

func openFile(name string) (*os.File, os.FileInfo, error) {
	f, err := os.Open(name)
	if err != nil {
		return nil, nil, err
	}
	info, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, nil, err
	}
	return f, info, nil
}

// acceptsEncoding reports whether an Accept-Encoding header allows enc. q=0
// means "not this one". The wildcard is ignored: the client must name the
// encoding.
func acceptsEncoding(header, enc string) bool {
	for _, item := range strings.Split(header, ",") {
		parts := strings.Split(item, ";")
		if !strings.EqualFold(strings.TrimSpace(parts[0]), enc) {
			continue
		}
		for _, p := range parts[1:] {
			p = strings.TrimSpace(p)
			if !strings.HasPrefix(p, "q=") {
				continue
			}
			q, err := strconv.ParseFloat(strings.TrimPrefix(p, "q="), 64)
			return err == nil && q > 0
		}
		return true
	}
	return false
}

func contentType(urlPath string) string {
	ext := strings.ToLower(path.Ext(urlPath))
	if t, ok := contentTypes[ext]; ok {
		return t
	}
	if t := mime.TypeByExtension(ext); t != "" {
		return t
	}
	return "application/octet-stream"
}

func cacheControl(urlPath string) string {
	switch {
	case strings.HasPrefix(urlPath, immutablePrefix):
		return cacheImmutable
	// These name the current build (the shell, the worker, the manifest and the
	// version the app polls), so a new deploy must reach the browser at once.
	case urlPath == "/index.html",
		urlPath == "/service-worker.js",
		urlPath == "/manifest.webmanifest",
		urlPath == "/_app/version.json":
		return cacheRevalidate
	default:
		return cacheShort
	}
}

// statusWriter remembers the status and size of a response for the access log.
type statusWriter struct {
	http.ResponseWriter
	status int
	bytes  int64
}

func (w *statusWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	n, err := w.ResponseWriter.Write(b)
	w.bytes += int64(n)
	return n, err
}

// logRequests writes one line per request: method, path, status, bytes, time
// and client. The path is quoted, so a crafted URL cannot forge log lines.
func logRequests(next http.Handler, logger *log.Logger) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.UserAgent() == healthUserAgent {
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(sw, r)
		status := sw.status
		if status == 0 {
			status = http.StatusOK
		}
		logger.Printf("%s %q %d %dB %s %s", r.Method, r.URL.Path, status, sw.bytes,
			time.Since(start).Round(time.Microsecond), r.RemoteAddr)
	})
}
