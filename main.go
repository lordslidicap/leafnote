package main

import (
	"embed"
	"flag"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const version = "1.0.0"

//go:embed all:web
var webFS embed.FS

var staticFS fs.FS

func init() {
	var err error
	staticFS, err = fs.Sub(webFS, "web")
	if err != nil {
		panic(err)
	}
}

// Server holds application state shared across handlers.
type Server struct {
	store      *Store
	setupToken string
	setupMu    sync.Mutex
	secure     bool
}

func main() {
	var (
		addrFlag       = flag.String("addr", "", "listen address, e.g. :8080 (env LEAFNOTE_ADDR)")
		dataFlag       = flag.String("data", "", "path to the JSON data file (env LEAFNOTE_DATA)")
		secureFlag     = flag.Bool("secure-cookies", false, "set Secure flag on cookies (enable behind HTTPS)")
		setupTokenFlag = flag.String("setup-token", "", "first-run setup code (env LEAFNOTE_SETUP_TOKEN)")
	)
	flag.Parse()

	addr := firstNonEmpty(*addrFlag, os.Getenv("LEAFNOTE_ADDR"), ":8080")
	dataPath := firstNonEmpty(*dataFlag, os.Getenv("LEAFNOTE_DATA"), "leafnote-data.json")
	secure := *secureFlag || strings.EqualFold(os.Getenv("LEAFNOTE_SECURE_COOKIES"), "true")

	store, err := openStore(dataPath)
	if err != nil {
		log.Fatalf("failed to open data store %q: %v", dataPath, err)
	}

	s := &Server{store: store, secure: secure}

	if !store.configured() {
		s.setupToken = firstNonEmpty(*setupTokenFlag, os.Getenv("LEAFNOTE_SETUP_TOKEN"), randomToken(6))
		log.Println(strings.Repeat("=", 60))
		log.Println("  Leafnote first-run setup")
		log.Printf("  Setup code:  %s", s.setupToken)
		log.Println("  Open the app in your browser and enter this code to")
		log.Println("  create your username and password.")
		log.Println(strings.Repeat("=", 60))
	}

	mux := http.NewServeMux()

	// Public endpoints
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/status", s.handleStatus)
	mux.HandleFunc("POST /api/setup", s.handleSetup)
	mux.HandleFunc("POST /api/login", s.handleLogin)
	mux.HandleFunc("POST /api/logout", s.handleLogout)
	mux.HandleFunc("GET /api/share/{token}", s.handleShare)

	// Authenticated endpoints
	mux.HandleFunc("GET /api/me", s.requireAuth(s.handleMe))
	mux.HandleFunc("POST /api/change-password", s.requireAuth(s.handleChangePassword))
	mux.HandleFunc("GET /api/settings", s.requireAuth(s.handleGetSettings))
	mux.HandleFunc("PUT /api/settings", s.requireAuth(s.handlePutSettings))
	mux.HandleFunc("GET /api/notes", s.requireAuth(s.handleListNotes))
	mux.HandleFunc("POST /api/notes", s.requireAuth(s.handleCreateNote))
	mux.HandleFunc("GET /api/notes/{id}", s.requireAuth(s.handleGetNote))
	mux.HandleFunc("PUT /api/notes/{id}", s.requireAuth(s.handleUpdateNote))
	mux.HandleFunc("PATCH /api/notes/{id}", s.requireAuth(s.handlePatchNote))
	mux.HandleFunc("DELETE /api/notes/{id}", s.requireAuth(s.handleDeleteNote))
	mux.HandleFunc("GET /api/export", s.requireAuth(s.handleExport))
	mux.HandleFunc("POST /api/import", s.requireAuth(s.handleImport))

	// Static assets + SPA fallback
	mux.HandleFunc("/", s.serveStatic)

	server := &http.Server{
		Addr:              addr,
		Handler:           logRequests(mux),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      2 * time.Minute,
		IdleTimeout:       2 * time.Minute,
	}

	log.Printf("Leafnote %s listening on %s (data: %s)", version, addr, dataPath)
	if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}

// serveStatic serves embedded frontend assets with an SPA fallback.
func (s *Server) serveStatic(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	p := strings.TrimPrefix(r.URL.Path, "/")
	if p == "" {
		p = "index.html"
	}
	data, err := fs.ReadFile(staticFS, p)
	if err == nil {
		ct := mime.TypeByExtension(filepath.Ext(p))
		if ct == "" {
			ct = "text/plain; charset=utf-8"
		}
		w.Header().Set("Content-Type", ct)
		if strings.HasPrefix(ct, "text/html") {
			w.Header().Set("Cache-Control", "no-cache")
		}
		_, _ = w.Write(data)
		return
	}
	// SPA fallback to index.html
	data, err = fs.ReadFile(staticFS, "index.html")
	if err != nil {
		http.Error(w, "index.html not embedded", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	_, _ = w.Write(data)
}

// logRequests logs each request with method, path, status, and duration.
func logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(sw, r)
		log.Printf("%s %s -> %d (%s)", r.Method, r.URL.Path, sw.status, time.Since(start).Round(time.Millisecond))
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (sw *statusWriter) WriteHeader(code int) {
	sw.status = code
	sw.ResponseWriter.WriteHeader(code)
}
