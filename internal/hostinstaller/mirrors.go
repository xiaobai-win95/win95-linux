package hostinstaller

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// githubMirrors are public prefix proxies for github.com downloads. They are
// tried in order after a direct attempt fails; every byte is still verified
// against the release SHA-256, so a hostile mirror cannot corrupt the result.
var githubMirrors = []string{
	"https://ghproxy.com/",
	"https://gh-proxy.com/",
	"https://ghproxy.net/",
	"https://ghproxy.cc/",
	"https://mirror.ghproxy.com/",
	"https://ghfast.top/",
}

const (
	downloadStallLimit  = 30 * time.Second
	downloadProgressGap = 150 * time.Millisecond
	smallFetchLimit     = 45 * time.Second
)

var (
	errChecksumMismatch = errors.New("checksum mismatch")
	errSizeMismatch     = errors.New("size mismatch")
)

func downloadCandidates(rawURL string) []string {
	candidates := []string{rawURL}
	u, err := url.Parse(rawURL)
	if err != nil {
		return candidates
	}
	host := strings.ToLower(u.Hostname())
	if u.Scheme != "https" || (host != "github.com" && !strings.HasSuffix(host, ".githubusercontent.com")) {
		return candidates
	}
	for _, mirror := range githubMirrors {
		if mirror != "" {
			candidates = append(candidates, mirror+rawURL)
		}
	}
	return candidates
}

// downloadToFileWithMirrors downloads rawURL into dest, falling back to GitHub
// mirrors when a route errors, stalls, or returns corrupt bytes. The file is
// truncated for every attempt; success requires exact size and SHA-256 match.
func downloadToFileWithMirrors(ctx context.Context, client *http.Client, rawURL, dest string, size int64, expectedSHA string, progress func(done, total int64)) error {
	candidates := downloadCandidates(rawURL)
	var lastErr error
	for i, candidate := range candidates {
		if err := ctx.Err(); err != nil {
			return err
		}
		err := downloadOnce(ctx, client, candidate, dest, size, expectedSHA, progress)
		if err == nil {
			return nil
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		lastErr = err
		if i < len(candidates)-1 {
			log.Printf("download route %d/%d failed, trying the next route: %v", i+1, len(candidates), err)
		}
	}
	if lastErr == nil {
		lastErr = errors.New("no download route is available")
	}
	return fmt.Errorf("all download routes failed: %w", lastErr)
}

func downloadOnce(ctx context.Context, client *http.Client, rawURL, dest string, size int64, expectedSHA string, progress func(done, total int64)) error {
	attemptCtx, cancelAttempt := context.WithCancel(ctx)
	defer cancelAttempt()
	stall := time.AfterFunc(downloadStallLimit, cancelAttempt)
	defer stall.Stop()
	req, err := http.NewRequestWithContext(attemptCtx, http.MethodGet, rawURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "Windows95LinuxInstaller")
	f, err := os.OpenFile(dest, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	resp, err := client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if attemptCtx.Err() != nil {
			return fmt.Errorf("download stalled for %s", downloadStallLimit)
		}
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("server returned HTTP %d", resp.StatusCode)
	}
	h := sha256.New()
	buf := make([]byte, 1<<20)
	var done int64
	lastProgress := time.Now()
	reader := io.Reader(resp.Body)
	if size > 0 {
		reader = io.LimitReader(resp.Body, size+1)
	}
	for {
		if err := attemptCtx.Err(); err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return fmt.Errorf("download stalled for %s", downloadStallLimit)
		}
		n, rerr := reader.Read(buf)
		if n > 0 {
			stall.Reset(downloadStallLimit)
			done += int64(n)
			if size > 0 && done > size {
				return fmt.Errorf("%w: server sent more than %d bytes", errSizeMismatch, size)
			}
			if _, err := f.Write(buf[:n]); err != nil {
				return err
			}
			_, _ = h.Write(buf[:n])
			if progress != nil && time.Since(lastProgress) >= downloadProgressGap {
				progress(done, size)
				lastProgress = time.Now()
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			if attemptCtx.Err() != nil && ctx.Err() == nil {
				return fmt.Errorf("download stalled for %s", downloadStallLimit)
			}
			return rerr
		}
	}
	if progress != nil {
		progress(done, size)
	}
	if size > 0 && done != size {
		return fmt.Errorf("%w: expected %d bytes, got %d", errSizeMismatch, size, done)
	}
	if err := f.Sync(); err != nil {
		return err
	}
	if expectedSHA != "" {
		sum := hex.EncodeToString(h.Sum(nil))
		if !strings.EqualFold(sum, expectedSHA) {
			return errChecksumMismatch
		}
	}
	return nil
}

// fetchBytesWithMirrors fetches a small trusted metadata file (SHA-256 file,
// update manifest) through the same direct-then-mirror route chain.
func fetchBytesWithMirrors(ctx context.Context, client *http.Client, rawURL string, maxBytes int64) ([]byte, error) {
	candidates := downloadCandidates(rawURL)
	var lastErr error
	for _, candidate := range candidates {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		data, err := fetchBytesOnce(ctx, client, candidate, maxBytes)
		if err == nil {
			return data, nil
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		lastErr = err
	}
	if lastErr == nil {
		lastErr = errors.New("no download route is available")
	}
	return nil, fmt.Errorf("all download routes failed: %w", lastErr)
}

func fetchBytesOnce(ctx context.Context, client *http.Client, rawURL string, maxBytes int64) ([]byte, error) {
	attemptCtx, cancel := context.WithTimeout(ctx, smallFetchLimit)
	defer cancel()
	req, err := http.NewRequestWithContext(attemptCtx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Windows95LinuxInstaller")
	resp, err := client.Do(req)
	if err != nil {
		return nil, routeError(ctx, attemptCtx, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("server returned HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return nil, routeError(ctx, attemptCtx, err)
	}
	if int64(len(data)) > maxBytes {
		return nil, errors.New("response is larger than expected")
	}
	return data, nil
}

// routeError replaces raw context deadline noise with a clear per-route
// timeout message; the caller still decides whether to try the next mirror.
func routeError(ctx, attemptCtx context.Context, err error) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if attemptCtx.Err() == context.DeadlineExceeded || errors.Is(err, context.DeadlineExceeded) {
		return fmt.Errorf("this download route timed out after %s", smallFetchLimit)
	}
	return err
}
