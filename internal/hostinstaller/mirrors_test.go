package hostinstaller

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func shaOf(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func withMirrors(t *testing.T, mirrors []string) {
	t.Helper()
	old := githubMirrors
	githubMirrors = mirrors
	t.Cleanup(func() { githubMirrors = old })
}

func TestDownloadCandidates(t *testing.T) {
	raw := "https://github.com/o/r/releases/download/v1/a.bin"
	got := downloadCandidates(raw)
	if len(got) != 1+len(githubMirrors) {
		t.Fatalf("expected %d candidates, got %d", 1+len(githubMirrors), len(got))
	}
	if got[0] != raw {
		t.Fatalf("first candidate must be the direct URL, got %q", got[0])
	}
	for i, mirror := range githubMirrors {
		if got[i+1] != mirror+raw {
			t.Fatalf("mirror %d: expected %q, got %q", i, mirror+raw, got[i+1])
		}
	}
	other := downloadCandidates("https://example.com/file.bin")
	if len(other) != 1 || other[0] != "https://example.com/file.bin" {
		t.Fatalf("non-GitHub URL must not be mirrored, got %v", other)
	}
}

func TestDownloadMirrorFallback(t *testing.T) {
	payload := []byte("windows95linux-installer-image-payload")
	raw := "https://github.com/o/r/releases/download/v1/a.bin"
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "mirror exploded", http.StatusBadGateway)
	}))
	defer bad.Close()
	good := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/"+raw {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write(payload)
	}))
	defer good.Close()
	withMirrors(t, []string{bad.URL + "/", good.URL + "/"})

	dest := filepath.Join(t.TempDir(), "out.bin")
	var progressCalls int
	err := downloadToFileWithMirrors(context.Background(), http.DefaultClient, raw, dest, int64(len(payload)), shaOf(payload), func(done, total int64) {
		progressCalls++
	})
	if err != nil {
		t.Fatalf("download failed: %v", err)
	}
	data, err := os.ReadFile(dest)
	if err != nil {
		t.Fatal(err)
	}
	if string(data) != string(payload) {
		t.Fatalf("downloaded content mismatch")
	}
	if progressCalls == 0 {
		t.Fatalf("progress callback was never called")
	}
}

func TestDownloadChecksumRetry(t *testing.T) {
	payload := []byte("the-real-image-bytes")
	corrupt := make([]byte, len(payload))
	copy(corrupt, payload)
	corrupt[0] ^= 0xff
	raw := "https://github.com/o/r/releases/download/v1/a.bin"
	liar := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(corrupt)
	}))
	defer liar.Close()
	honest := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(payload)
	}))
	defer honest.Close()
	withMirrors(t, []string{liar.URL + "/", honest.URL + "/"})

	dest := filepath.Join(t.TempDir(), "out.bin")
	if err := downloadToFileWithMirrors(context.Background(), http.DefaultClient, raw, dest, int64(len(payload)), shaOf(payload), nil); err != nil {
		t.Fatalf("download should succeed through the honest mirror: %v", err)
	}
	data, _ := os.ReadFile(dest)
	if string(data) != string(payload) {
		t.Fatalf("corrupt mirror content leaked through: %q", data)
	}
}

func TestDownloadSizeMismatch(t *testing.T) {
	raw := "https://github.com/o/r/releases/download/v1/a.bin"
	short := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("short"))
	}))
	defer short.Close()
	withMirrors(t, []string{short.URL + "/"})
	dest := filepath.Join(t.TempDir(), "out.bin")
	err := downloadToFileWithMirrors(context.Background(), http.DefaultClient, raw, dest, 4096, strings.Repeat("a", 64), nil)
	if !errors.Is(err, errSizeMismatch) {
		t.Fatalf("expected size mismatch, got %v", err)
	}
}

func TestDownloadChecksumMismatchAllRoutes(t *testing.T) {
	raw := "https://github.com/o/r/releases/download/v1/a.bin"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("evil-bytes"))
	}))
	defer srv.Close()
	withMirrors(t, []string{srv.URL + "/"})
	dest := filepath.Join(t.TempDir(), "out.bin")
	err := downloadToFileWithMirrors(context.Background(), http.DefaultClient, raw, dest, int64(len("evil-bytes")), shaOf([]byte("real-bytes")), nil)
	if !errors.Is(err, errChecksumMismatch) {
		t.Fatalf("expected checksum mismatch, got %v", err)
	}
}

func TestFetchBytesWithMirrors(t *testing.T) {
	raw := "https://github.com/o/r/releases/download/v1/a.sha256"
	dead := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.NotFound(w, r)
	}))
	defer dead.Close()
	alive := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("deadbeef"))
	}))
	defer alive.Close()
	withMirrors(t, []string{dead.URL + "/", alive.URL + "/"})
	data, err := fetchBytesWithMirrors(context.Background(), http.DefaultClient, raw, 1024)
	if err != nil {
		t.Fatalf("fetch failed: %v", err)
	}
	if string(data) != "deadbeef" {
		t.Fatalf("unexpected data %q", data)
	}
}
