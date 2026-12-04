package hostinstaller

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"os"
	"path/filepath"
	"testing"
	"time"
)

type memDisk []byte

func (m memDisk) ReadAt(p []byte, off int64) (int, error) {
	if off < 0 || off >= int64(len(m)) {
		return 0, os.ErrInvalid
	}
	n := copy(p, m[off:])
	if n < len(p) {
		return n, os.ErrInvalid
	}
	return n, nil
}

func (m memDisk) WriteAt(p []byte, off int64) (int, error) {
	if off < 0 || off+int64(len(p)) > int64(len(m)) {
		return 0, os.ErrInvalid
	}
	return copy(m[off:], p), nil
}

func writeTestGPTHeader(dst []byte, current, backup, firstUsable, lastUsable, entryLBA uint64, entriesCRC uint32) {
	copy(dst, "EFI PART")
	binary.LittleEndian.PutUint32(dst[8:12], 0x00010000)
	binary.LittleEndian.PutUint32(dst[12:16], 92)
	binary.LittleEndian.PutUint64(dst[24:32], current)
	binary.LittleEndian.PutUint64(dst[32:40], backup)
	binary.LittleEndian.PutUint64(dst[40:48], firstUsable)
	binary.LittleEndian.PutUint64(dst[48:56], lastUsable)
	for i := 56; i < 72; i++ {
		dst[i] = byte(i)
	}
	binary.LittleEndian.PutUint64(dst[72:80], entryLBA)
	binary.LittleEndian.PutUint32(dst[80:84], 128)
	binary.LittleEndian.PutUint32(dst[84:88], 128)
	binary.LittleEndian.PutUint32(dst[88:92], entriesCRC)
	putHeaderCRC(dst)
}

func buildTestImage(t *testing.T, sectors uint64, partitionStart uint64) []byte {
	t.Helper()
	disk := make([]byte, sectors*gptSectorSize)
	entries := make([]byte, 128*128)
	copy(entries[0:16], efiSystemGUID[:])
	binary.LittleEndian.PutUint64(entries[32:40], partitionStart)
	binary.LittleEndian.PutUint64(entries[40:48], sectors-100)
	entriesCRC := crc32.ChecksumIEEE(entries)

	first := uint64(34)
	last := sectors - gptBackupSpace - 1
	writeTestGPTHeader(disk[gptHeaderLBA*gptSectorSize:], gptHeaderLBA, sectors-1, first, last, gptEntriesLBA, entriesCRC)
	copy(disk[gptEntriesLBA*gptSectorSize:], entries)
	copy(disk[(sectors-gptBackupSpace)*gptSectorSize:], entries)
	writeTestGPTHeader(disk[(sectors-1)*gptSectorSize:], sectors-1, gptHeaderLBA, first, last, sectors-gptBackupSpace, entriesCRC)
	return disk
}

func TestGPTInspectAndExpand(t *testing.T) {
	const imageSectors = 8192
	image := buildTestImage(t, imageSectors, 2048)

	g, err := InspectInstallerImage(bytes.NewReader(image), imageSectors*gptSectorSize)
	if err != nil {
		t.Fatalf("inspect installer image: %v", err)
	}
	if g.PartitionLBA != 2048 || g.PartitionIndex != 0 {
		t.Fatalf("unexpected partition geometry: start %d index %d", g.PartitionLBA, g.PartitionIndex)
	}

	disk := memDisk(make([]byte, 2*imageSectors*gptSectorSize))
	expand, err := g.Patch(disk, int64(len(disk)))
	if err != nil {
		t.Fatalf("patch larger disk: %v", err)
	}
	if !expand {
		t.Fatal("expected partition expansion")
	}
	if err := g.Verify(disk, int64(len(disk))); err != nil {
		t.Fatalf("verify patched disk: %v", err)
	}
	wantLast := uint64(len(disk)/gptSectorSize) - gptBackupSpace - 1
	if got := binary.LittleEndian.Uint64(disk[gptEntriesLBA*gptSectorSize+40:]); got != wantLast {
		t.Fatalf("partition end after expand = %d, want %d", got, wantLast)
	}

	same := memDisk(append([]byte(nil), image...))
	expand, err = g.Patch(same, int64(len(same)))
	if err != nil || expand {
		t.Fatalf("same-size patch = expand %t, err %v", expand, err)
	}
}

func TestGPTRejectsPartitionBeforeUsableArea(t *testing.T) {
	const sectors = 8192
	image := buildTestImage(t, sectors, 10)
	if _, err := InspectInstallerImage(bytes.NewReader(image), sectors*gptSectorSize); err == nil {
		t.Fatal("expected partition start inside GPT metadata to be rejected")
	}
}

func TestGPTRejectsSmallerDisk(t *testing.T) {
	const sectors = 8192
	g, err := InspectInstallerImage(bytes.NewReader(buildTestImage(t, sectors, 2048)), sectors*gptSectorSize)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := g.ExpandedPartitionEnd((sectors - 1) * gptSectorSize); err == nil {
		t.Fatal("expected a disk smaller than the image to be rejected")
	}
}

func TestRealCachedImageGPT(t *testing.T) {
	dir, err := os.UserCacheDir()
	if err != nil {
		t.Skip("no cache directory")
	}
	matches, _ := filepath.Glob(filepath.Join(dir, "Windows95LinuxInstaller", "images", "win95-installer-*.img"))
	if len(matches) == 0 {
		t.Skip("no cached installer image")
	}
	f, err := os.Open(matches[0])
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		t.Fatal(err)
	}
	g, err := InspectInstallerImage(f, st.Size())
	if err != nil {
		t.Fatalf("real installer image %s: %v", filepath.Base(matches[0]), err)
	}
	if g.PartitionLBA < g.FirstUsable || g.PartitionEnd > g.OldLastUsable {
		t.Fatalf("real image partition [%d,%d] outside usable [%d,%d]", g.PartitionLBA, g.PartitionEnd, g.FirstUsable, g.OldLastUsable)
	}
}

func TestBuildVersionListFiltersInstallerReleases(t *testing.T) {
	releases := []githubRelease{
		{
			TagName:     "v26.6.1",
			PublishedAt: testTime(2),
			Assets:      []githubAsset{{Name: updateManifestName, DownloadURL: "https://github.com/x", Size: 100}},
		},
		{
			TagName:     "v26.6",
			PublishedAt: testTime(1),
			Assets: []githubAsset{
				{Name: ImageAssetName, DownloadURL: "https://github.com/img", Size: 130 << 20},
				{Name: ImageAssetName + ".sha256", DownloadURL: "https://github.com/sha", Size: 100},
			},
		},
		{
			TagName:     "v26.5",
			PublishedAt: testTime(0),
			Assets:      []githubAsset{{Name: ImageAssetName, DownloadURL: "https://github.com/img", Size: 130 << 20}},
		},
	}
	list := buildVersionList(releases)
	if len(list) != 2 {
		t.Fatalf("version list length = %d, want 2 (installer-only release filtered)", len(list))
	}
	if list[0].Tag != "v26.6" || !list[0].Ready {
		t.Fatalf("unexpected first version: %+v", list[0])
	}
	if list[1].Tag != "v26.5" || list[1].Ready || list[1].BlockedCode != "missing_sha" {
		t.Fatalf("unexpected blocked version: %+v", list[1])
	}
}

func TestParseVersion(t *testing.T) {
	cases := []struct {
		in   string
		want []int
	}{
		{"26.6.1", []int{26, 6, 1}},
		{"v26.10", []int{26, 10}},
		{" V26.6 ", []int{26, 6}},
		{"", nil},
		{"26.x", nil},
		{"26..1", nil},
	}
	for _, c := range cases {
		got := parseVersion(c.in)
		if len(got) != len(c.want) {
			t.Fatalf("parseVersion(%q) = %v, want %v", c.in, got, c.want)
		}
		for i := range got {
			if got[i] != c.want[i] {
				t.Fatalf("parseVersion(%q) = %v, want %v", c.in, got, c.want)
			}
		}
	}
	if compareVersion(parseVersion("26.6.1"), parseVersion("26.6")) <= 0 {
		t.Fatal("26.6.1 should be newer than 26.6")
	}
	if compareVersion(parseVersion("26.10"), parseVersion("26.9.9")) <= 0 {
		t.Fatal("26.10 should be newer than 26.9.9")
	}
}

func TestParseSHAFile(t *testing.T) {
	body := []byte("701299dac4c5282128cbd156f28d16bc1ea0b717f1e8b568b259adabaa9c080a  win95-installer-aarch64.img\n")
	sha, name, err := parseSHAFile(body)
	if err != nil || name != ImageAssetName || sha != "701299dac4c5282128cbd156f28d16bc1ea0b717f1e8b568b259adabaa9c080a" {
		t.Fatalf("parse sha: %q %q %v", sha, name, err)
	}
	if _, _, err := parseSHAFile([]byte("nonsense\n")); err == nil {
		t.Fatal("expected malformed SHA file to fail")
	}
	if _, _, err := parseSHAFile([]byte("701299dac4c5282128cbd156f28d16bc1ea0b717f1e8b568b259adabaa9c080a  ../evil.img\n")); err == nil {
		t.Fatal("expected path in SHA file to fail")
	}
}

func TestDiskFinalize(t *testing.T) {
	d := Disk{ID: "disk1", Path: "/dev/disk9", Size: 128 << 20}
	d.Finalize()
	if d.BlockedCode != "" {
		t.Fatalf("plain disk blocked: %s", d.BlockedCode)
	}
	if d.SectorSize != 512 {
		t.Fatalf("default sector size = %d", d.SectorSize)
	}
	fp := d.Fingerprint
	d.Finalize()
	if d.Fingerprint != fp {
		t.Fatal("fingerprint is not stable")
	}

	sys := Disk{ID: "disk1", Size: 1 << 30, System: true}
	sys.Finalize()
	if sys.BlockedCode != "disk_system_online" {
		t.Fatalf("system disk block = %q", sys.BlockedCode)
	}

	small := Disk{ID: "d", Size: MinDiskBytes - 1}
	small.Finalize()
	if small.BlockedCode != "disk_too_small" {
		t.Fatalf("small disk block = %q", small.BlockedCode)
	}

	ro := Disk{ID: "d", Size: 1 << 30, ReadOnly: true}
	ro.Finalize()
	if ro.BlockedCode != "disk_read_only" {
		t.Fatalf("read-only disk block = %q", ro.BlockedCode)
	}

	withVolumes := Disk{
		ID:   "d",
		Size: 1 << 30,
		Volumes: []Volume{
			{Name: "A", MountPoint: "/Volumes/A", Free: 10 << 30},
			{Name: "B", MountPoint: "/Volumes/B", Free: 20 << 30, ReadOnly: true},
			{Name: "C", MountPoint: "/Volumes/C", Free: 30 << 30},
			{Name: "D", MountPoint: "", Free: 40 << 30},
		},
	}
	withVolumes.Finalize()
	if withVolumes.BackupMount != "/Volumes/C" || withVolumes.BackupFree != 30<<30 {
		t.Fatalf("backup mount = %q (%d)", withVolumes.BackupMount, withVolumes.BackupFree)
	}
	if !withVolumes.HasData {
		t.Fatal("disk with volumes should report data")
	}
}

func testTime(offsetDays int) time.Time {
	return time.Now().AddDate(0, 0, offsetDays)
}
