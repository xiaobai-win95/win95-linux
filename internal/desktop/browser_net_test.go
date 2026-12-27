package desktop

import (
	"bytes"
	"compress/flate"
	"compress/gzip"
	"compress/zlib"
	"crypto/tls"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/andybalholm/brotli"
	"github.com/klauspost/compress/zstd"
)

func TestBrowserModernTransportDecodesEncodings(t *testing.T) {
	const plain = "<html><body>现代网页协议测试 OK</body></html>"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.Contains(r.Header.Get("Accept-Encoding"), "br") ||
			!strings.Contains(r.Header.Get("Accept-Encoding"), "zstd") ||
			!strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
			t.Errorf("Accept-Encoding = %q, want gzip/deflate/br/zstd", r.Header.Get("Accept-Encoding"))
		}
		if !strings.Contains(r.Header.Get("User-Agent"), "Chrome/") {
			t.Errorf("User-Agent = %q, want a modern Chrome-compatible agent", r.Header.Get("User-Agent"))
		}
		if r.Header.Get("Accept-Language") == "" || r.Header.Get("Upgrade-Insecure-Requests") != "1" {
			t.Errorf("missing modern request headers: lang=%q uir=%q",
				r.Header.Get("Accept-Language"), r.Header.Get("Upgrade-Insecure-Requests"))
		}
		var buf bytes.Buffer
		switch r.URL.Path {
		case "/gzip":
			w.Header().Set("Content-Encoding", "gzip")
			zw := gzip.NewWriter(&buf)
			_, _ = zw.Write([]byte(plain))
			_ = zw.Close()
		case "/deflate":
			w.Header().Set("Content-Encoding", "deflate")
			zw := zlib.NewWriter(&buf)
			_, _ = zw.Write([]byte(plain))
			_ = zw.Close()
		case "/rawdeflate":
			w.Header().Set("Content-Encoding", "deflate")
			fw, _ := flate.NewWriter(&buf, flate.DefaultCompression)
			_, _ = fw.Write([]byte(plain))
			_ = fw.Close()
		case "/br":
			w.Header().Set("Content-Encoding", "br")
			bw := brotli.NewWriter(&buf)
			_, _ = bw.Write([]byte(plain))
			_ = bw.Close()
		case "/zstd":
			w.Header().Set("Content-Encoding", "zstd")
			zw, _ := zstd.NewWriter(&buf)
			_, _ = zw.Write([]byte(plain))
			_ = zw.Close()
		case "/chain":
			w.Header().Set("Content-Encoding", "br, gzip")
			var inner bytes.Buffer
			bw := brotli.NewWriter(&inner)
			_, _ = bw.Write([]byte(plain))
			_ = bw.Close()
			zw := gzip.NewWriter(&buf)
			_, _ = zw.Write(inner.Bytes())
			_ = zw.Close()
		default:
			_, _ = io.WriteString(w, plain)
		}
		_, _ = w.Write(buf.Bytes())
	}))
	defer srv.Close()

	client := newBrowserHTTPClient(10 * time.Second)
	for _, path := range []string{"/gzip", "/deflate", "/rawdeflate", "/br", "/zstd", "/chain"} {
		resp, err := client.Get(srv.URL + path)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		body, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil {
			t.Fatalf("%s read: %v", path, err)
		}
		if string(body) != plain {
			t.Fatalf("%s: decoded body = %q, want %q", path, string(body), plain)
		}
		if resp.Header.Get("Content-Encoding") != "" {
			t.Fatalf("%s: Content-Encoding should be cleared after decoding", path)
		}
	}
}

func TestBrowserHTTP2Negotiation(t *testing.T) {
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, "<h1>h2 ok</h1>")
	}))
	srv.EnableHTTP2 = true
	srv.StartTLS()
	defer srv.Close()

	tr := newBrowserTransport()
	tr.TLSClientConfig = &tls.Config{InsecureSkipVerify: true, MinVersion: tls.VersionTLS12}
	client := &http.Client{Transport: &browserModernTransport{base: tr}}
	resp, err := client.Get(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.ProtoMajor != 2 {
		t.Fatalf("negotiated protocol = %s, want HTTP/2.0", resp.Proto)
	}
	if tr.TLSClientConfig.MinVersion != tls.VersionTLS12 {
		t.Fatal("TLS minimum version must be 1.2")
	}
}

func TestBrowserFetchHTTPDecodesModernPage(t *testing.T) {
	const page = "<html><head><title>现代站点</title></head><body>你好，现代网页</body></html>"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Encoding", "br")
		bw := brotli.NewWriter(w)
		_, _ = bw.Write([]byte(page))
		_ = bw.Close()
	}))
	defer srv.Close()
	res := fetchPage(srv.URL+"/", false)
	if res.err != nil {
		t.Fatalf("fetchPage error: %v", res.err)
	}
	if res.entry.raw != page {
		t.Fatalf("page body was not decoded: %q", res.entry.raw)
	}
	if res.entry.kind != pageHTML {
		t.Fatalf("kind = %v, want pageHTML", res.entry.kind)
	}
}

func TestBrowserFetchDataURL(t *testing.T) {
	if got := normalizeURL("data:text/html,<h1>hi</h1>"); got != "data:text/html,<h1>hi</h1>" {
		t.Fatalf("normalizeURL(data:) = %q", got)
	}
	res := fetchPage("data:text/html;charset=utf-8,%3Ch1%3Edata%20page%3C%2Fh1%3E", false)
	if res.err != nil {
		t.Fatalf("data page error: %v", res.err)
	}
	if res.entry.raw != "<h1>data page</h1>" || res.entry.kind != pageHTML {
		t.Fatalf("data page = %q kind=%v", res.entry.raw, res.entry.kind)
	}
	res = fetchPage("data:text/plain;base64,SGVsbG8g5LiW55WM", false)
	if res.err != nil {
		t.Fatalf("base64 data page error: %v", res.err)
	}
	if res.entry.raw != "Hello 世界" {
		t.Fatalf("base64 data page = %q", res.entry.raw)
	}
}
