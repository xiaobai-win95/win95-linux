package desktop

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// v26.8: external <script src="..."> used to fail with
// "仅支持本地 file:// 外部脚本". These tests cover relative file:// scripts,
// http(s):// scripts and data: URLs.

func TestExternalScriptFileRelative(t *testing.T) {
	dir := t.TempDir()
	script := filepath.Join(dir, "ext.js")
	if err := os.WriteFile(script, []byte(`document.getElementById("x").textContent = "外部脚本已运行";`), 0o644); err != nil {
		t.Fatal(err)
	}
	page := filepath.Join(dir, "index.html")
	html := `<!DOCTYPE html><html><body><p id="x">未运行</p><script src="ext.js"></script></body></html>`
	if err := os.WriteFile(page, []byte(html), 0o644); err != nil {
		t.Fatal(err)
	}
	d := New(800, 600, ModeDesktop, Host{})
	a := &BrowserApp{d: d, visited: map[string]bool{}, histIdx: -1, curURL: "file://" + page}
	a.raw = html
	a.kind = pageHTML
	a.startPageDOM()
	if a.js == nil {
		t.Fatal("JS runtime missing")
	}
	if len(a.js.errors) > 0 {
		t.Fatalf("script errors: %v", a.js.errors)
	}
	if got := textContentOf(findID(a.dom, "x")); got != "外部脚本已运行" {
		t.Fatalf("external file script result = %q", got)
	}
}

func TestExternalScriptHTTP(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/app.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/javascript")
		w.Write([]byte(`document.getElementById("y").textContent = "HTTP 外部脚本";`))
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		w.Write([]byte(`<!DOCTYPE html><html><body><p id="y">未运行</p><script src="/app.js"></script></body></html>`))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	d := New(800, 600, ModeDesktop, Host{})
	a := &BrowserApp{d: d, visited: map[string]bool{}, histIdx: -1, curURL: srv.URL + "/"}
	a.raw = `<!DOCTYPE html><html><body><p id="y">未运行</p><script src="/app.js"></script></body></html>`
	a.kind = pageHTML
	a.startPageDOM()
	if a.js == nil {
		t.Fatal("JS runtime missing")
	}
	if len(a.js.errors) > 0 {
		t.Fatalf("script errors: %v", a.js.errors)
	}
	if got := textContentOf(findID(a.dom, "y")); got != "HTTP 外部脚本" {
		t.Fatalf("HTTP external script result = %q", got)
	}
}

func TestExternalScriptDataURL(t *testing.T) {
	d := New(800, 600, ModeDesktop, Host{})
	a := &BrowserApp{d: d, visited: map[string]bool{}, histIdx: -1, curURL: "about:data"}
	a.raw = `<!DOCTYPE html><html><body><p id="z">0</p><script src="data:text/javascript,document.getElementById('z').textContent='data脚本';"></script></body></html>`
	a.kind = pageHTML
	a.startPageDOM()
	if a.js == nil {
		t.Fatal("JS runtime missing")
	}
	if len(a.js.errors) > 0 {
		t.Fatalf("script errors: %v", a.js.errors)
	}
	if got := textContentOf(findID(a.dom, "z")); got != "data脚本" {
		t.Fatalf("data URL script result = %q", got)
	}
}

func TestExternalScriptHTTPErrorIsReported(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	defer srv.Close()
	d := New(800, 600, ModeDesktop, Host{})
	a := &BrowserApp{d: d, visited: map[string]bool{}, histIdx: -1, curURL: srv.URL + "/"}
	a.raw = `<!DOCTYPE html><html><body><script src="/missing.js"></script></body></html>`
	a.kind = pageHTML
	a.startPageDOM()
	if a.js == nil {
		t.Fatal("JS runtime missing")
	}
	joined := strings.Join(a.js.errors, "\n")
	if !strings.Contains(joined, "外部脚本") || !strings.Contains(joined, "404") {
		t.Fatalf("missing script error = %q", joined)
	}
}
