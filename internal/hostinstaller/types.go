package hostinstaller

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net"
	"net/http"
	"sort"
	"strings"
	"time"
)

const (
	DefaultVersion = "1.1"
	DefaultRepo    = "xiaobai-win95/win95-linux"
	ImageAssetName = "win95-installer-aarch64.img"
	// The target image is an ARM64 UEFI GPT image. BIOS hosts cannot execute it.
	MinDiskBytes = 64 << 20
)

type Asset struct {
	Name string `json:"name"`
	URL  string `json:"url"`
	Size int64  `json:"size"`
}

type VersionInfo struct {
	Tag         string    `json:"tag"`
	Name        string    `json:"name"`
	Published   time.Time `json:"published"`
	Prerelease  bool      `json:"prerelease"`
	Image       *Asset    `json:"image,omitempty"`
	ImageSHA    *Asset    `json:"imageSha,omitempty"`
	Ready       bool      `json:"ready"`
	BlockedCode string    `json:"blockedCode,omitempty"`
	Requires    string    `json:"requires,omitempty"`
}

func (v VersionInfo) DisplayName() string {
	if strings.TrimSpace(v.Name) != "" && v.Name != v.Tag {
		return v.Tag + " · " + v.Name
	}
	return v.Tag
}

type VersionCatalog struct {
	Repo      string        `json:"repo"`
	Versions  []VersionInfo `json:"versions"`
	FetchedAt time.Time     `json:"fetchedAt"`
	Error     string        `json:"error,omitempty"`
	Stale     bool          `json:"stale,omitempty"`
}

type HostInfo struct {
	OS          string   `json:"os"`
	Arch        string   `json:"arch"`
	Firmware    string   `json:"firmware"`
	UEFI        bool     `json:"uefi"`
	Supported   bool     `json:"supported"`
	BlockCodes  []string `json:"blockCodes,omitempty"`
	Admin       bool     `json:"admin"`
	ProductName string   `json:"productName,omitempty"`
	Installer   string   `json:"installer"`
	Repo        string   `json:"repo"`
}

type Volume struct {
	Name       string `json:"name"`
	MountPoint string `json:"mountPoint"`
	FileSystem string `json:"fileSystem"`
	Size       uint64 `json:"size"`
	Used       uint64 `json:"used"`
	Free       uint64 `json:"free"`
	ReadOnly   bool   `json:"readOnly"`
}

type Disk struct {
	ID           string   `json:"id"`
	Path         string   `json:"path"`
	RawPath      string   `json:"rawPath"`
	Name         string   `json:"name"`
	Model        string   `json:"model"`
	Serial       string   `json:"serial"`
	Bus          string   `json:"bus"`
	Size         uint64   `json:"size"`
	SectorSize   uint64   `json:"sectorSize"`
	Removable    bool     `json:"removable"`
	Internal     bool     `json:"internal"`
	System       bool     `json:"system"`
	ReadOnly     bool     `json:"readOnly"`
	Virtual      bool     `json:"virtual"`
	Volumes      []Volume `json:"volumes"`
	HasData      bool     `json:"hasData"`
	Fingerprint  string   `json:"fingerprint"`
	BackupMount  string   `json:"backupMount,omitempty"`
	BackupFree   uint64   `json:"backupFree,omitempty"`
	BlockedCode  string   `json:"blockedCode,omitempty"`
	BlockedParam string   `json:"blockedParam,omitempty"`
}

func (d *Disk) Finalize() {
	if d.SectorSize == 0 {
		d.SectorSize = 512
	}
	sort.SliceStable(d.Volumes, func(i, j int) bool {
		return d.Volumes[i].MountPoint < d.Volumes[j].MountPoint
	})
	var best *Volume
	for i := range d.Volumes {
		v := &d.Volumes[i]
		if v.MountPoint == "" || v.ReadOnly || v.Free == 0 {
			continue
		}
		if best == nil || v.Free > best.Free {
			best = v
		}
	}
	if best != nil {
		d.BackupMount = best.MountPoint
		d.BackupFree = best.Free
	}
	d.HasData = len(d.Volumes) > 0
	for _, v := range d.Volumes {
		if v.Used > 0 || v.Name != "" {
			d.HasData = true
		}
	}
	switch {
	case d.System:
		d.BlockedCode = "disk_system_online"
	case d.Size < MinDiskBytes:
		d.BlockedCode = "disk_too_small"
		d.BlockedParam = fmt.Sprintf("%d", MinDiskBytes)
	case d.ReadOnly:
		d.BlockedCode = "disk_read_only"
	case d.Virtual:
		d.BlockedCode = "disk_virtual"
	}
	d.Fingerprint = d.computeFingerprint()
}

func (d Disk) computeFingerprint() string {
	var b strings.Builder
	fmt.Fprintf(&b, "%s\x00%s\x00%s\x00%s\x00%s\x00%s\x00%d\x00%d\x00%t\x00%t\x00%t\x00%t\x00%d",
		d.ID, d.Path, d.RawPath, d.Model, d.Serial, d.Bus, d.Size, d.SectorSize,
		d.Removable, d.Internal, d.System, d.HasData, len(d.Volumes))
	for _, v := range d.Volumes {
		fmt.Fprintf(&b, "\x00%d", v.Size)
	}
	sum := sha256.Sum256([]byte(b.String()))
	return hex.EncodeToString(sum[:])
}

type CacheImage struct {
	Tag      string    `json:"tag"`
	Path     string    `json:"path"`
	Size     int64     `json:"size"`
	SHA256   string    `json:"sha256"`
	Verified time.Time `json:"verified"`
}

type Operation struct {
	ID         string    `json:"id"`
	Kind       string    `json:"kind"`
	Stage      string    `json:"stage"`
	Progress   float64   `json:"progress"`
	Done       int64     `json:"done"`
	Total      int64     `json:"total"`
	MessageKey string    `json:"messageKey"`
	Detail     string    `json:"detail,omitempty"`
	Error      string    `json:"error,omitempty"`
	ErrorCode  string    `json:"errorCode,omitempty"`
	BackupPath string    `json:"backupPath,omitempty"`
	TargetDisk string    `json:"targetDisk,omitempty"`
	Warnings   []string  `json:"warnings,omitempty"`
	StartedAt  time.Time `json:"startedAt"`
	UpdatedAt  time.Time `json:"updatedAt"`
	Finished   bool      `json:"finished"`
	OK         bool      `json:"ok"`
}

type Settings struct {
	Language string `json:"language"`
	Repo     string `json:"repo"`
}

type UpdateInfo struct {
	Available bool            `json:"available"`
	Current   string          `json:"current"`
	Latest    string          `json:"latest"`
	Manifest  *UpdateManifest `json:"manifest,omitempty"`
	Error     string          `json:"error,omitempty"`
}

type UpdateManifest struct {
	Format   int                    `json:"format"`
	Version  string                 `json:"version"`
	Released string                 `json:"released"`
	Notes    string                 `json:"notes"`
	Assets   map[string]UpdateAsset `json:"assets"`
}

type UpdateAsset struct {
	Name   string `json:"name"`
	URL    string `json:"url"`
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
}

type InstallRequest struct {
	VersionTag   string `json:"versionTag"`
	DiskID       string `json:"diskId"`
	Fingerprint  string `json:"fingerprint"`
	BackupMode   string `json:"backupMode"`
	BackupDiskID string `json:"backupDiskId"`
	Confirm      string `json:"confirm"`
	Nonce        string `json:"nonce"`
}

type PrepareRequest struct {
	DiskID       string `json:"diskId"`
	Fingerprint  string `json:"fingerprint"`
	BackupMode   string `json:"backupMode"`
	BackupDiskID string `json:"backupDiskId"`
}

type PrepareResponse struct {
	Nonce          string   `json:"nonce"`
	ExpectedPhrase string   `json:"expectedPhrase"`
	Disk           Disk     `json:"disk"`
	BackupDisk     *Disk    `json:"backupDisk,omitempty"`
	Warnings       []string `json:"warnings"`
	NeedBackup     bool     `json:"needBackup"`
}

type pendingInstall struct {
	nonce             string
	phrase            string
	versionTag        string
	diskID            string
	fingerprint       string
	backupMode        string
	backupDiskID      string
	backupMount       string
	backupFingerprint string
	expires           time.Time
}

type HelperPlan struct {
	Format           int       `json:"format"`
	Operation        string    `json:"operation"`
	Version          string    `json:"version"`
	Disk             Disk      `json:"disk"`
	DiskFingerprint  string    `json:"diskFingerprint"`
	ImagePath        string    `json:"imagePath"`
	ImageSize        int64     `json:"imageSize"`
	ImageSHA256      string    `json:"imageSha256"`
	BackupMode       string    `json:"backupMode"`
	BackupDisk       *Disk     `json:"backupDisk,omitempty"`
	BackupMount      string    `json:"backupMount,omitempty"`
	DataAcknowledged bool      `json:"dataAcknowledged"`
	StatusPath       string    `json:"statusPath"`
	LogPath          string    `json:"logPath"`
	OwnerUID         int       `json:"ownerUid,omitempty"`
	OwnerGID         int       `json:"ownerGid,omitempty"`
	CreatedAt        time.Time `json:"createdAt"`
}

func normalizeRepo(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return DefaultRepo
	}
	parts := strings.Split(s, "/")
	if len(parts) != 2 {
		return DefaultRepo
	}
	for _, p := range parts {
		if p == "" || strings.ContainsAny(p, " \t\r\n\\") {
			return DefaultRepo
		}
	}
	return parts[0] + "/" + parts[1]
}

func newHTTPClient() *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.MaxIdleConnsPerHost = 4
	transport.ResponseHeaderTimeout = 25 * time.Second
	transport.TLSHandshakeTimeout = 10 * time.Second
	dialer := &net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}
	transport.DialContext = dialer.DialContext
	return &http.Client{
		Timeout:   0,
		Transport: transport,
	}
}
