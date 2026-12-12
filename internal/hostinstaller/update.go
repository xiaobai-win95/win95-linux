package hostinstaller

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const updateManifestName = "installer-manifest.json"

type githubUpdateRelease struct {
	TagName    string        `json:"tag_name"`
	Draft      bool          `json:"draft"`
	Prerelease bool          `json:"prerelease"`
	Assets     []githubAsset `json:"assets"`
}

func updateAssetKey() string {
	switch runtime.GOOS {
	case "darwin":
		return "macos-universal"
	case "windows":
		return "windows-" + runtime.GOARCH
	case "linux":
		return "linux-" + runtime.GOARCH
	default:
		return runtime.GOOS + "-" + runtime.GOARCH
	}
}

func (a *App) latestInstallerUpdate(ctx context.Context) (UpdateInfo, error) {
	info := UpdateInfo{Current: a.opts.Version}
	owner, name, ok := strings.Cut(a.opts.Repo, "/")
	if !ok {
		return info, fmt.Errorf("invalid repository")
	}
	u := fmt.Sprintf("%s/repos/%s/%s/releases?per_page=30", githubAPI, url.PathEscape(owner), url.PathEscape(name))
	body, err := githubGetJSON(ctx, a.client, u, 4<<20)
	if err != nil {
		return info, err
	}
	var releases []githubUpdateRelease
	if err := json.Unmarshal(body, &releases); err != nil {
		return info, err
	}
	for _, rel := range releases {
		if rel.Draft || rel.Prerelease {
			continue
		}
		var manifestAsset *Asset
		for i := range rel.Assets {
			if rel.Assets[i].Name == updateManifestName {
				manifestAsset = &Asset{Name: rel.Assets[i].Name, URL: rel.Assets[i].DownloadURL, Size: rel.Assets[i].Size}
				break
			}
		}
		if manifestAsset == nil {
			continue
		}
		manifest, err := a.fetchUpdateManifest(ctx, manifestAsset)
		if err != nil {
			return info, err
		}
		preferReleaseAssetURLs(manifest, rel.Assets)
		info.Latest = manifest.Version
		info.Manifest = manifest
		latest := parseVersion(manifest.Version)
		current := parseVersion(a.opts.Version)
		if latest == nil {
			return info, fmt.Errorf("installer manifest has an invalid version")
		}
		if current != nil && compareVersion(latest, current) > 0 {
			if _, ok := manifest.Assets[updateAssetKey()]; ok {
				info.Available = true
			}
		}
		return info, nil
	}
	info.Latest = a.opts.Version
	return info, nil
}

func (a *App) fetchUpdateManifest(ctx context.Context, asset *Asset) (*UpdateManifest, error) {
	if asset == nil || asset.URL == "" {
		return nil, fmt.Errorf("installer update manifest is missing")
	}
	if !trustedGitHubURL(asset.URL) {
		return nil, fmt.Errorf("installer update manifest is not hosted on GitHub")
	}
	data, err := fetchBytesWithMirrors(ctx, a.client, asset.URL, 256<<10)
	if err != nil {
		return nil, fmt.Errorf("installer update manifest: %w", err)
	}
	var manifest UpdateManifest
	if err := json.Unmarshal(data, &manifest); err != nil {
		return nil, fmt.Errorf("decode installer update manifest: %w", err)
	}
	if manifest.Format != 1 || parseVersion(manifest.Version) == nil {
		return nil, fmt.Errorf("unsupported installer update manifest")
	}
	for key, asset := range manifest.Assets {
		if !trustedGitHubURL(asset.URL) {
			return nil, fmt.Errorf("update asset %s is not hosted on GitHub", key)
		}
		if !planSHA.MatchString(asset.SHA256) || asset.Size <= 0 || asset.Size > 1<<30 {
			return nil, fmt.Errorf("update asset %s has invalid verification data", key)
		}
		asset.SHA256 = strings.ToLower(asset.SHA256)
		manifest.Assets[key] = asset
	}
	return &manifest, nil
}

func preferReleaseAssetURLs(manifest *UpdateManifest, assets []githubAsset) {
	// The manifest lives inside the release, so its download URLs go stale
	// whenever the release is tagged differently than at build time. Prefer
	// the URLs the release API reports for the same file names.
	releaseURLs := make(map[string]string, len(assets))
	for _, asset := range assets {
		releaseURLs[asset.Name] = asset.DownloadURL
	}
	for key, asset := range manifest.Assets {
		if u, ok := releaseURLs[asset.Name]; ok {
			asset.URL = u
			manifest.Assets[key] = asset
		}
	}
}

func trustedGitHubURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	return host == "github.com" || strings.HasSuffix(host, ".githubusercontent.com")
}

func parseVersion(s string) []int {
	s = strings.TrimPrefix(strings.ToLower(strings.TrimSpace(s)), "v")
	if s == "" {
		return nil
	}
	parts := strings.Split(s, ".")
	out := make([]int, 0, len(parts))
	for _, p := range parts {
		if p == "" {
			return nil
		}
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 {
			return nil
		}
		out = append(out, n)
	}
	return out
}

func compareVersion(a, b []int) int {
	n := len(a)
	if len(b) > n {
		n = len(b)
	}
	for i := 0; i < n; i++ {
		var av, bv int
		if i < len(a) {
			av = a[i]
		}
		if i < len(b) {
			bv = b[i]
		}
		if av < bv {
			return -1
		}
		if av > bv {
			return 1
		}
	}
	return 0
}

func (a *App) handleUpdateCheck(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(a.context(), 75*time.Second)
	defer cancel()
	info, err := a.latestInstallerUpdate(ctx)
	if err != nil {
		info.Error = err.Error()
	}
	writeJSON(w, http.StatusOK, info)
	return nil
}

func (a *App) handleUpdateApply(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		Version string `json:"version"`
	}
	if err := decodeJSON(r, &body); err != nil {
		return newAPIError(400, "bad_request", "%v", err)
	}
	a.mu.Lock()
	busy := a.operation != nil && !a.operation.Finished
	a.mu.Unlock()
	if a.opts.Demo {
		return newAPIError(409, "demo_mode", "installer updates are disabled in demo mode")
	}
	if busy {
		return newAPIError(409, "operation_busy", "finish the current installer operation before updating")
	}
	ctx, cancel := context.WithTimeout(a.context(), 40*time.Minute)
	defer cancel()
	info, err := a.latestInstallerUpdate(ctx)
	if err != nil {
		return newAPIError(502, "update_check_failed", "%v", err)
	}
	if !info.Available || info.Manifest == nil {
		return newAPIError(409, "no_update", "no installer update is available")
	}
	if body.Version != "" && body.Version != info.Latest {
		return newAPIError(409, "update_changed", "the available installer update changed; check again")
	}
	asset, ok := info.Manifest.Assets[updateAssetKey()]
	if !ok {
		return newAPIError(409, "no_platform_update", "this platform has no installer update asset")
	}
	dir := filepath.Join(a.cacheDir, "updates", safeTagName(info.Latest))
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return newAPIError(500, "update_failed", "%v", err)
	}
	artifact := filepath.Join(dir, filepath.Base(asset.Name))
	if err := downloadVerified(ctx, a.client, asset, artifact); err != nil {
		return newAPIError(502, "update_download_failed", "%v", err)
	}
	if err := stageInstallerUpdate(artifact); err != nil {
		return newAPIError(500, "update_failed", "%v", err)
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "restarting": true, "version": info.Latest})
	go func() {
		time.Sleep(700 * time.Millisecond)
		a.RequestQuit()
	}()
	return nil
}

func safeTagName(s string) string {
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '.' || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "update"
	}
	return b.String()
}

func downloadVerified(ctx context.Context, client *http.Client, asset UpdateAsset, dest string) error {
	if !trustedGitHubURL(asset.URL) {
		return fmt.Errorf("update URL is not trusted")
	}
	if asset.Size <= 0 || asset.Size > 1<<30 {
		return fmt.Errorf("update size is invalid")
	}
	if !planSHA.MatchString(asset.SHA256) {
		return fmt.Errorf("update checksum is invalid")
	}
	tmp := dest + ".part"
	_ = os.Remove(tmp)
	if err := downloadToFileWithMirrors(ctx, client, asset.URL, tmp, asset.Size, asset.SHA256, nil); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, dest); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}
