package hostinstaller

import "testing"

func TestPreferReleaseAssetURLs(t *testing.T) {
	manifest := &UpdateManifest{
		Version: "1.2",
		Assets: map[string]UpdateAsset{
			"macos-universal": {
				Name:   "Install-Windows95-Linux-macos-universal.zip",
				URL:    "https://github.com/o/r/releases/download/v1.1/Install-Windows95-Linux-macos-universal.zip",
				SHA256: "699289c289b1d5397791bf2b30fefc10e1d4b14c9e5a46b08d0333998e8490e4",
				Size:   7605606,
			},
			"linux-amd64": {
				Name:   "win95-installer-linux-amd64",
				URL:    "https://github.com/o/r/releases/download/v1.1/win95-installer-linux-amd64",
				SHA256: "fad5c51a1991eaf14164bf4fe95574b653d722e5df53ae6def22aac0f4240541",
				Size:   8405152,
			},
			"windows-arm64": {
				Name:   "win95-installer-windows-arm64.exe",
				URL:    "https://github.com/o/r/releases/download/v1.1/win95-installer-windows-arm64.exe",
				SHA256: "b95771255d2cd9e64aa67ffd8d7cad9725e2605d5ec4b5d7fb0352ab4d8066bc",
				Size:   7870976,
			},
		},
	}
	release := []githubAsset{
		{
			Name:        "Install-Windows95-Linux-macos-universal.zip",
			DownloadURL: "https://github.com/o/r/releases/download/Install-v1.1/Install-Windows95-Linux-macos-universal.zip",
			Size:        7605606,
		},
		{
			Name:        "win95-installer-linux-amd64",
			DownloadURL: "https://github.com/o/r/releases/download/Install-v1.1/win95-installer-linux-amd64",
			Size:        8405152,
		},
		{
			Name:        "installer-manifest.json",
			DownloadURL: "https://github.com/o/r/releases/download/Install-v1.1/installer-manifest.json",
			Size:        1871,
		},
	}

	preferReleaseAssetURLs(manifest, release)

	mac := manifest.Assets["macos-universal"]
	if mac.URL != release[0].DownloadURL {
		t.Fatalf("macos URL = %q, want %q", mac.URL, release[0].DownloadURL)
	}
	if mac.SHA256 != "699289c289b1d5397791bf2b30fefc10e1d4b14c9e5a46b08d0333998e8490e4" || mac.Size != 7605606 {
		t.Fatalf("macos verification data changed: %+v", mac)
	}
	linux := manifest.Assets["linux-amd64"]
	if linux.URL != release[1].DownloadURL {
		t.Fatalf("linux URL = %q, want %q", linux.URL, release[1].DownloadURL)
	}
	win := manifest.Assets["windows-arm64"]
	if win.URL != "https://github.com/o/r/releases/download/v1.1/win95-installer-windows-arm64.exe" {
		t.Fatalf("asset without a release match should keep its URL, got %q", win.URL)
	}
}
