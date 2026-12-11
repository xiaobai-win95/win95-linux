package hostinstaller

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

//go:embed web/*
var embeddedWeb embed.FS

func init() {
	_ = mime.AddExtensionType(".woff2", "font/woff2")
}

var supportedLanguages = map[string]bool{
	"zh-CN": true, "zh-TW": true, "en": true, "ja": true, "ko": true,
	"fr": true, "de": true, "es": true, "ru": true, "pt": true, "it": true,
}

type Options struct {
	Version string
	Repo    string
	DryRun  bool
	Demo    bool
}

type App struct {
	mu        sync.Mutex
	opts      Options
	token     string
	addr      string
	host      HostInfo
	settings  Settings
	configDir string
	cacheDir  string
	imageDir  string
	plansDir  string
	client    *http.Client

	versions        VersionCatalog
	versionsFetched time.Time
	versionsLoading bool

	image     *CacheImage
	operation *Operation
	opCancel  context.CancelFunc
	pending   *pendingInstall

	rootCtx   context.Context
	quit      chan struct{}
	quitOnce  sync.Once
	server    *http.Server
	webFS     fs.FS
	indexHTML []byte
}

type apiError struct {
	Status int
	Code   string
	Msg    string
}

func (e *apiError) Error() string { return e.Msg }

func newAPIError(status int, code, format string, args ...any) *apiError {
	return &apiError{Status: status, Code: code, Msg: fmt.Sprintf(format, args...)}
}

func NewApp(opts Options) (*App, error) {
	if opts.Version == "" {
		opts.Version = DefaultVersion
	}
	opts.Repo = normalizeRepo(opts.Repo)
	cacheDir, err := os.UserCacheDir()
	if err != nil {
		return nil, fmt.Errorf("locate user cache directory: %w", err)
	}
	configDir, err := os.UserConfigDir()
	if err != nil {
		return nil, fmt.Errorf("locate user config directory: %w", err)
	}
	a := &App{
		opts:      opts,
		configDir: filepath.Join(configDir, "Windows95LinuxInstaller"),
		cacheDir:  filepath.Join(cacheDir, "Windows95LinuxInstaller"),
		client:    newHTTPClient(),
		quit:      make(chan struct{}),
	}
	a.imageDir = filepath.Join(a.cacheDir, "images")
	a.plansDir = filepath.Join(a.cacheDir, "plans")
	for _, dir := range []string{a.cacheDir, a.imageDir, a.plansDir, a.configDir} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return nil, fmt.Errorf("create app directory: %w", err)
		}
	}
	token, err := randomHex(32)
	if err != nil {
		return nil, err
	}
	a.token = token
	a.settings = a.loadSettings()
	a.host = DetectHost(opts.Version, opts.Repo)
	sub, err := fs.Sub(embeddedWeb, "web")
	if err != nil {
		return nil, err
	}
	a.webFS = sub
	index, err := fs.ReadFile(sub, "index.html")
	if err != nil {
		return nil, fmt.Errorf("embedded UI missing: %w", err)
	}
	a.indexHTML = index
	return a, nil
}

func (a *App) Start(ctx context.Context) (string, error) {
	a.rootCtx = ctx
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	a.addr = ln.Addr().String()
	mux := a.routes()
	a.server = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		MaxHeaderBytes:    32 << 10,
	}
	go func() {
		if err := a.server.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("installer server: %v", err)
		}
	}()
	go func() {
		select {
		case <-ctx.Done():
			a.RequestQuit()
		case <-a.quit:
		}
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = a.server.Shutdown(shutdownCtx)
	}()
	return fmt.Sprintf("http://%s/?token=%s", a.addr, a.token), nil
}

func (a *App) URL() string {
	if a.addr == "" {
		return ""
	}
	return fmt.Sprintf("http://%s/?token=%s", a.addr, a.token)
}

func (a *App) Done() <-chan struct{} { return a.quit }

func (a *App) RequestQuit() {
	a.quitOnce.Do(func() {
		a.mu.Lock()
		if a.opCancel != nil && a.operation != nil && a.operation.Kind == "download" {
			a.opCancel()
		}
		a.mu.Unlock()
		close(a.quit)
	})
}

func (a *App) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /", a.handleIndex)
	mux.Handle("GET /assets/", http.FileServer(http.FS(a.webFS)))
	mux.HandleFunc("GET /favicon.ico", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("GET /api/state", a.api(a.handleState))
	mux.HandleFunc("GET /api/versions", a.api(a.handleVersions))
	mux.HandleFunc("GET /api/disks", a.api(a.handleDisks))
	mux.HandleFunc("POST /api/settings", a.api(a.handleSettings))
	mux.HandleFunc("POST /api/download", a.api(a.handleDownload))
	mux.HandleFunc("POST /api/download/cancel", a.api(a.handleDownloadCancel))
	mux.HandleFunc("POST /api/install/prepare", a.api(a.handleInstallPrepare))
	mux.HandleFunc("POST /api/install/start", a.api(a.handleInstallStart))
	mux.HandleFunc("GET /api/update/check", a.api(a.handleUpdateCheck))
	mux.HandleFunc("POST /api/update/apply", a.api(a.handleUpdateApply))
	mux.HandleFunc("POST /api/quit", a.api(a.handleQuit))
	return a.securityHeaders(a.hostCheck(mux))
}

func (a *App) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), usb=()")
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store")
		}
		next.ServeHTTP(w, r)
	})
}

func (a *App) hostCheck(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := strings.ToLower(r.Host)
		want := strings.ToLower(a.addr)
		if host != want && host != strings.Replace(want, "127.0.0.1", "localhost", 1) {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

type apiHandler func(http.ResponseWriter, *http.Request) error

func (a *App) api(fn apiHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			origin := r.Header.Get("Origin")
			if origin != "" && origin != "http://"+a.addr && origin != "http://localhost:"+portOf(a.addr) {
				writeAPIError(w, newAPIError(http.StatusForbidden, "bad_origin", "request origin is not allowed"))
				return
			}
			if !strings.HasPrefix(strings.ToLower(r.Header.Get("Content-Type")), "application/json") {
				writeAPIError(w, newAPIError(http.StatusUnsupportedMediaType, "json_required", "JSON body required"))
				return
			}
		}
		token := r.Header.Get("X-Win95-Token")
		if subtle.ConstantTimeCompare([]byte(token), []byte(a.token)) != 1 {
			writeAPIError(w, newAPIError(http.StatusForbidden, "bad_token", "installer session token is invalid"))
			return
		}
		if err := fn(w, r); err != nil {
			var ae *apiError
			if errors.As(err, &ae) {
				writeAPIError(w, ae)
				return
			}
			log.Printf("installer API %s: %v", r.URL.Path, err)
			writeAPIError(w, newAPIError(http.StatusInternalServerError, "internal_error", "%v", err))
		}
	}
}

func (a *App) handleIndex(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	token := r.URL.Query().Get("token")
	if token == "" {
		if c, err := r.Cookie("win95_installer_token"); err == nil {
			token = c.Value
		}
	}
	if subtle.ConstantTimeCompare([]byte(token), []byte(a.token)) != 1 {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusForbidden)
		_, _ = io.WriteString(w, `<!doctype html><meta charset="utf-8"><title>Windows 95 Linux Installer</title><body style="font-family:system-ui;padding:2rem"><h1>Installer session locked</h1><p>Open this wizard through the Windows 95 Linux Installer app.</p></body>`)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name:     "win95_installer_token",
		Value:    a.token,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   86400,
	})
	page := bytes.ReplaceAll(a.indexHTML, []byte("__WIN95_TOKEN__"), []byte(a.token))
	page = bytes.ReplaceAll(page, []byte("__WIN95_VERSION__"), []byte(a.opts.Version))
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
	_, _ = w.Write(page)
}

func (a *App) handleState(w http.ResponseWriter, r *http.Request) error {
	a.mu.Lock()
	var op *Operation
	if a.operation != nil {
		copied := *a.operation
		op = &copied
	}
	var image *CacheImage
	if a.image != nil {
		copied := *a.image
		image = &copied
	}
	resp := map[string]any{
		"version":   a.opts.Version,
		"host":      a.host,
		"settings":  a.settings,
		"operation": op,
		"image":     image,
		"dryRun":    a.opts.DryRun,
		"demo":      a.opts.Demo,
		"platform":  runtime.GOOS,
	}
	a.mu.Unlock()
	writeJSON(w, http.StatusOK, resp)
	return nil
}

func (a *App) handleSettings(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		Language string `json:"language"`
	}
	if err := decodeJSON(r, &body); err != nil {
		return newAPIError(http.StatusBadRequest, "bad_request", "%v", err)
	}
	if !supportedLanguages[body.Language] {
		return newAPIError(http.StatusBadRequest, "bad_language", "unsupported language")
	}
	a.mu.Lock()
	a.settings.Language = body.Language
	settings := a.settings
	a.mu.Unlock()
	if err := a.saveSettings(settings); err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"settings": settings})
	return nil
}

func (a *App) handleVersions(w http.ResponseWriter, r *http.Request) error {
	refresh := r.URL.Query().Get("refresh") == "1"
	a.mu.Lock()
	cached := a.versions
	fetchedAt := a.versionsFetched
	loading := a.versionsLoading
	a.mu.Unlock()
	if !refresh && len(cached.Versions) > 0 && time.Since(fetchedAt) < 10*time.Minute {
		writeJSON(w, http.StatusOK, cached)
		return nil
	}
	if loading {
		if len(cached.Versions) > 0 {
			writeJSON(w, http.StatusOK, cached)
			return nil
		}
		return newAPIError(http.StatusConflict, "versions_loading", "version list is already loading")
	}
	a.mu.Lock()
	a.versionsLoading = true
	a.mu.Unlock()
	defer func() {
		a.mu.Lock()
		a.versionsLoading = false
		a.mu.Unlock()
	}()
	ctx, cancel := context.WithTimeout(a.context(), 75*time.Second)
	defer cancel()
	catalog, err := fetchVersionsWithRetry(ctx, a.client, a.opts.Repo)
	if err != nil {
		if len(cached.Versions) > 0 {
			cached.Error = ""
			writeJSON(w, http.StatusOK, cached)
			return nil
		}
		return newAPIError(http.StatusBadGateway, "versions_failed", "%v", err)
	}
	a.mu.Lock()
	a.versions = catalog
	a.versionsFetched = time.Now()
	a.mu.Unlock()
	writeJSON(w, http.StatusOK, catalog)
	return nil
}

func (a *App) handleDisks(w http.ResponseWriter, r *http.Request) error {
	disks, err := a.enumerateDisks()
	if err != nil {
		return newAPIError(http.StatusInternalServerError, "disks_failed", "%v", err)
	}
	writeJSON(w, http.StatusOK, map[string]any{"disks": disks})
	return nil
}

func (a *App) handleQuit(w http.ResponseWriter, r *http.Request) error {
	a.mu.Lock()
	busy := a.operation != nil && !a.operation.Finished && a.operation.Kind == "install"
	a.mu.Unlock()
	if busy {
		return newAPIError(http.StatusConflict, "install_in_progress", "the installer cannot quit while writing a disk")
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	go func() {
		time.Sleep(150 * time.Millisecond)
		a.RequestQuit()
	}()
	return nil
}

func (a *App) context() context.Context {
	if a.rootCtx != nil {
		return a.rootCtx
	}
	return context.Background()
}

func (a *App) loadSettings() Settings {
	s := Settings{Language: detectLanguage(), Repo: a.opts.Repo}
	data, err := os.ReadFile(filepath.Join(a.configDir, "settings.json"))
	if err == nil {
		var stored Settings
		if json.Unmarshal(data, &stored) == nil {
			if supportedLanguages[stored.Language] {
				s.Language = stored.Language
			}
			if stored.Repo != "" {
				s.Repo = normalizeRepo(stored.Repo)
			}
		}
	}
	return s
}

func (a *App) saveSettings(s Settings) error {
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	return atomicWriteFile(filepath.Join(a.configDir, "settings.json"), append(data, '\n'), 0o600)
}

func detectLanguage() string {
	loc := strings.ToLower(os.Getenv("LC_ALL") + " " + os.Getenv("LC_MESSAGES") + " " + os.Getenv("LANG"))
	switch {
	case strings.Contains(loc, "zh_tw") || strings.Contains(loc, "zh_hk"):
		return "zh-TW"
	case strings.Contains(loc, "zh"):
		return "zh-CN"
	case strings.Contains(loc, "ja"):
		return "ja"
	case strings.Contains(loc, "ko"):
		return "ko"
	case strings.Contains(loc, "fr"):
		return "fr"
	case strings.Contains(loc, "de"):
		return "de"
	case strings.Contains(loc, "es"):
		return "es"
	case strings.Contains(loc, "ru"):
		return "ru"
	case strings.Contains(loc, "pt"):
		return "pt"
	case strings.Contains(loc, "it"):
		return "it"
	case strings.Contains(loc, "en"):
		return "en"
	default:
		return "zh-CN"
	}
}

func (a *App) enumerateDisks() ([]Disk, error) {
	if a.opts.Demo {
		return demoDisks(), nil
	}
	return EnumerateDisks()
}

func demoDisks() []Disk {
	target := Disk{
		ID: "demo-usb", Path: "/dev/demo-usb", RawPath: "/dev/demo-usb",
		Name: "Demo USB Drive", Model: "Demo USB 3.2", Bus: "USB",
		Size: 16 << 30, SectorSize: 512, Removable: true,
		Volumes: []Volume{{Name: "OLD DATA", MountPoint: "/Volumes/OLD DATA", FileSystem: "exFAT", Size: 15 << 30, Used: 2 << 30, Free: 13 << 30}},
	}
	target.Finalize()
	backup := Disk{
		ID: "demo-backup", Path: "/dev/demo-backup", RawPath: "/dev/demo-backup",
		Name: "Demo Backup Disk", Model: "Demo SSD", Bus: "USB",
		Size: 64 << 30, SectorSize: 512, Removable: true,
		Volumes: []Volume{{Name: "BACKUP", MountPoint: "/Volumes/BACKUP", FileSystem: "APFS", Size: 64 << 30, Used: 10 << 30, Free: 54 << 30}},
	}
	backup.Finalize()
	return []Disk{target, backup}
}

func randomHex(n int) (string, error) {
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func portOf(addr string) string {
	_, port, err := net.SplitHostPort(addr)
	if err != nil {
		return ""
	}
	return port
}

func decodeJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
	if err := dec.Decode(dst); err != nil {
		return err
	}
	if dec.Decode(&struct{}{}) != io.EOF {
		return errors.New("multiple JSON values in request body")
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeAPIError(w http.ResponseWriter, err *apiError) {
	writeJSON(w, err.Status, map[string]string{"error": err.Msg, "code": err.Code})
}

func atomicWriteFile(path string, data []byte, mode os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, "."+filepath.Base(path)+".tmp-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if err := f.Chmod(mode); err != nil {
		f.Close()
		return err
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
