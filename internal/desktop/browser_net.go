package desktop

import (
	"bufio"
	"compress/flate"
	"compress/gzip"
	"compress/zlib"
	"crypto/tls"
	"encoding/base64"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/andybalholm/brotli"
	"github.com/klauspost/compress/zstd"
)

// browserUserAgent presents the built-in browser as a modern Chromium so
// sites that sniff for ancient browsers (or block unknown agents) still serve
// their standard HTML instead of a legacy/unsupported page.
const browserUserAgent = "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Win95Browser/26.10"

const browserAcceptHTML = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8"

// newBrowserTransport builds the protocol layer for modern web pages:
// HTTP/2 with HTTP/1.1 fallback (ForceAttemptHTTP2), TLS 1.2/1.3 with SNI,
// connection pooling and proxy support from the environment.
func newBrowserTransport() *http.Transport {
	return &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   15 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          32,
		MaxIdleConnsPerHost:   8,
		IdleConnTimeout:       60 * time.Second,
		TLSHandshakeTimeout:   15 * time.Second,
		ResponseHeaderTimeout: 25 * time.Second,
		ExpectContinueTimeout: 1 * time.Second,
		TLSClientConfig: &tls.Config{
			MinVersion: tls.VersionTLS12,
		},
	}
}

// browserModernTransport adds modern request headers and transparently
// decodes gzip / deflate / brotli / zstd response bodies. Because it sets
// Accept-Encoding itself, Go's automatic gzip handling is replaced by our
// decoder chain that also understands br and zstd.
type browserModernTransport struct {
	base http.RoundTripper
}

func (t *browserModernTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	r := req.Clone(req.Context())
	ua := r.Header.Get("User-Agent")
	if ua == "" || strings.HasPrefix(ua, "Win95LinuxBrowser") || strings.HasPrefix(ua, "Mozilla/5.0 (X11; Linux aarch64) Win95Browser") {
		r.Header.Set("User-Agent", browserUserAgent)
	}
	accept := r.Header.Get("Accept")
	if accept == "" || accept == "text/html,text/plain;q=0.9,*/*;q=0.8" {
		r.Header.Set("Accept", browserAcceptHTML)
	}
	if r.Header.Get("Accept-Language") == "" {
		r.Header.Set("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
	}
	if r.Header.Get("Accept-Encoding") == "" {
		r.Header.Set("Accept-Encoding", "gzip, deflate, br, zstd")
	}
	if r.Header.Get("Upgrade-Insecure-Requests") == "" {
		r.Header.Set("Upgrade-Insecure-Requests", "1")
	}
	resp, err := t.base.RoundTrip(r)
	if err != nil {
		return nil, err
	}
	ce := strings.ToLower(strings.TrimSpace(resp.Header.Get("Content-Encoding")))
	if ce == "" || ce == "identity" || resp.Body == nil ||
		req.Method == http.MethodHead || resp.StatusCode == http.StatusNoContent ||
		resp.StatusCode == http.StatusNotModified {
		return resp, nil
	}
	body, err := decompressBody(resp.Body, ce)
	if err != nil {
		resp.Body.Close()
		return nil, err
	}
	resp.Body = body
	resp.Header.Del("Content-Encoding")
	resp.Header.Del("Content-Length")
	resp.ContentLength = -1
	resp.Uncompressed = true
	return resp, nil
}

type closeFunc func() error

func (f closeFunc) Close() error { return f() }

type decompressCloser struct {
	io.Reader
	closers []io.Closer
}

func (d *decompressCloser) Close() error {
	var first error
	for _, c := range d.closers {
		if c == nil {
			continue
		}
		if err := c.Close(); err != nil && first == nil {
			first = err
		}
	}
	return first
}

// decompressBody wraps body with decoders for the codings listed in
// Content-Encoding (applied in order, so decoded in reverse order).
func decompressBody(body io.ReadCloser, encoding string) (io.ReadCloser, error) {
	encs := strings.Split(encoding, ",")
	var r io.Reader = body
	closers := []io.Closer{body}
	for i := len(encs) - 1; i >= 0; i-- {
		enc := strings.ToLower(strings.TrimSpace(encs[i]))
		switch enc {
		case "", "identity":
		case "gzip", "x-gzip":
			zr, err := gzip.NewReader(r)
			if err != nil {
				for _, c := range closers {
					_ = c.Close()
				}
				return nil, fmt.Errorf("gzip 解压失败: %w", err)
			}
			r = zr
			closers = append([]io.Closer{zr}, closers...)
		case "deflate":
			br := bufio.NewReader(r)
			if hdr, err := br.Peek(2); err == nil && len(hdr) == 2 &&
				hdr[0]&0x0f == 8 && (int(hdr[0])<<8|int(hdr[1]))%31 == 0 {
				zr, err := zlib.NewReader(br)
				if err != nil {
					for _, c := range closers {
						_ = c.Close()
					}
					return nil, fmt.Errorf("deflate 解压失败: %w", err)
				}
				r = zr
				closers = append([]io.Closer{zr}, closers...)
			} else {
				fr := flate.NewReader(br)
				r = fr
				closers = append([]io.Closer{fr}, closers...)
			}
		case "br":
			r = brotli.NewReader(r)
		case "zstd":
			zr, err := zstd.NewReader(r)
			if err != nil {
				for _, c := range closers {
					_ = c.Close()
				}
				return nil, fmt.Errorf("zstd 解压失败: %w", err)
			}
			dec := zr
			r = zr
			closers = append([]io.Closer{closeFunc(func() error { dec.Close(); return nil })}, closers...)
		default:
			// Unknown coding: leave the body as-is rather than failing.
			return body, nil
		}
	}
	return &decompressCloser{Reader: r, closers: closers}, nil
}

func newBrowserHTTPClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout:   timeout,
		Transport: &browserModernTransport{base: newBrowserTransport()},
	}
}

// fetchDataURL loads a data: URL as a page (HTML or plain text).
func fetchDataURL(raw string) fetchResult {
	res := fetchResult{finalURL: raw}
	comma := strings.IndexByte(raw, ',')
	if comma < 0 {
		res.err = fmt.Errorf("data 地址无效")
		return res
	}
	meta, payload := raw[5:comma], raw[comma+1:]
	media := "text/plain"
	base64Encoded := false
	parts := strings.Split(meta, ";")
	if len(parts) > 0 {
		first := strings.ToLower(strings.TrimSpace(parts[0]))
		if strings.Contains(first, "/") {
			media = first
		}
	}
	for _, p := range parts[1:] {
		if strings.EqualFold(strings.TrimSpace(p), "base64") {
			base64Encoded = true
		}
	}
	var data []byte
	var err error
	if base64Encoded {
		clean := strings.Map(func(r rune) rune {
			switch r {
			case ' ', '\n', '\r', '\t':
				return -1
			}
			return r
		}, payload)
		data, err = base64.StdEncoding.DecodeString(clean)
		if err != nil {
			data, err = base64.RawStdEncoding.DecodeString(clean)
		}
		if err != nil {
			res.err = fmt.Errorf("data 内容解码失败: %v", err)
			return res
		}
	} else {
		decoded, derr := url.PathUnescape(payload)
		if derr != nil {
			decoded = payload
		}
		data = []byte(decoded)
	}
	kind := pageText
	if strings.Contains(media, "html") || strings.Contains(media, "xml") || media == "text/plain" {
		kind = pageHTML
	}
	if len(data) > 2*1024*1024 {
		res.err = fmt.Errorf("data 页面过大")
		return res
	}
	res.entry = histEntry{url: raw, raw: string(data), title: "data:", kind: kind}
	return res
}
