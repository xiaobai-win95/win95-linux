package hostinstaller

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
)

const githubAPI = "https://api.github.com"

type githubRelease struct {
	TagName     string        `json:"tag_name"`
	Name        string        `json:"name"`
	Draft       bool          `json:"draft"`
	Prerelease  bool          `json:"prerelease"`
	PublishedAt time.Time     `json:"published_at"`
	Assets      []githubAsset `json:"assets"`
}

type githubAsset struct {
	Name        string `json:"name"`
	DownloadURL string `json:"browser_download_url"`
	Size        int64  `json:"size"`
}

func fetchVersions(ctx context.Context, client *http.Client, repo string) (VersionCatalog, error) {
	owner, name, ok := strings.Cut(repo, "/")
	if !ok {
		return VersionCatalog{}, fmt.Errorf("invalid repository %q", repo)
	}
	u := fmt.Sprintf("%s/repos/%s/%s/releases?per_page=100", githubAPI, url.PathEscape(owner), url.PathEscape(name))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return VersionCatalog{}, err
	}
	setGitHubHeaders(req)
	resp, err := client.Do(req)
	if err != nil {
		return VersionCatalog{}, fmt.Errorf("GitHub release request failed: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return VersionCatalog{}, err
	}
	if resp.StatusCode != http.StatusOK {
		return VersionCatalog{}, fmt.Errorf("GitHub releases returned HTTP %d: %s", resp.StatusCode, apiErrorDetail(body))
	}
	var releases []githubRelease
	if err := json.Unmarshal(body, &releases); err != nil {
		return VersionCatalog{}, fmt.Errorf("decode GitHub releases: %w", err)
	}
	catalog := VersionCatalog{Repo: repo, FetchedAt: time.Now(), Versions: buildVersionList(releases)}
	return catalog, nil
}

func buildVersionList(releases []githubRelease) []VersionInfo {
	out := make([]VersionInfo, 0, len(releases))
	for _, rel := range releases {
		if rel.Draft {
			continue
		}
		info := VersionInfo{
			Tag:        rel.TagName,
			Name:       strings.TrimSpace(rel.Name),
			Published:  rel.PublishedAt,
			Prerelease: rel.Prerelease,
		}
		hasInstallerManifest := false
		for i := range rel.Assets {
			asset := rel.Assets[i]
			switch asset.Name {
			case ImageAssetName:
				info.Image = &Asset{Name: asset.Name, URL: asset.DownloadURL, Size: asset.Size}
			case ImageAssetName + ".sha256":
				info.ImageSHA = &Asset{Name: asset.Name, URL: asset.DownloadURL, Size: asset.Size}
			case updateManifestName:
				hasInstallerManifest = true
			}
		}
		if hasInstallerManifest && info.Image == nil {
			// Installer-only releases (updates for this app) are not installable OS versions.
			continue
		}
		switch {
		case info.Image == nil:
			info.BlockedCode = "missing_image"
		case info.ImageSHA == nil:
			info.BlockedCode = "missing_sha"
		case info.Image.Size <= 0 || info.Image.Size > 4<<30:
			info.BlockedCode = "image_size_invalid"
		default:
			info.Ready = true
		}
		out = append(out, info)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Published.Equal(out[j].Published) {
			return out[i].Tag > out[j].Tag
		}
		return out[i].Published.After(out[j].Published)
	})
	return out
}

func fetchImageSHA(ctx context.Context, client *http.Client, asset *Asset) (string, error) {
	if asset == nil || asset.URL == "" {
		return "", fmt.Errorf("missing SHA-256 asset")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, asset.URL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "Windows95LinuxInstaller")
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("download SHA-256 file: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	if err != nil {
		return "", err
	}
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("SHA-256 file returned HTTP %d", resp.StatusCode)
	}
	sha, name, err := parseSHAFile(body)
	if err != nil {
		return "", err
	}
	if name != "" && name != ImageAssetName {
		return "", fmt.Errorf("SHA-256 file names %q, expected %q", name, ImageAssetName)
	}
	return sha, nil
}

var shaLine = regexp.MustCompile(`(?i)^([0-9a-f]{64})(?:\s+\*?(.+?))?\s*$`)

func parseSHAFile(body []byte) (string, string, error) {
	for _, line := range strings.Split(strings.ReplaceAll(string(body), "\r", ""), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		m := shaLine.FindStringSubmatch(line)
		if m == nil {
			return "", "", fmt.Errorf("malformed SHA-256 file")
		}
		name := strings.TrimSpace(m[2])
		if strings.ContainsAny(name, `/\`) {
			return "", "", fmt.Errorf("SHA-256 file contains an invalid filename")
		}
		return strings.ToLower(m[1]), name, nil
	}
	return "", "", fmt.Errorf("SHA-256 file is empty")
}

func setGitHubHeaders(req *http.Request) {
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	req.Header.Set("User-Agent", "Windows95LinuxInstaller")
}

func apiErrorDetail(body []byte) string {
	var payload struct {
		Message string `json:"message"`
	}
	if json.Unmarshal(body, &payload) == nil && payload.Message != "" {
		return payload.Message
	}
	s := strings.TrimSpace(string(body))
	if len(s) > 200 {
		s = s[:200]
	}
	return s
}
