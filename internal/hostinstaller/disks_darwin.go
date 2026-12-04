//go:build darwin

package hostinstaller

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"syscall"
)

var (
	darwinWholeDisk     = regexp.MustCompile(`^disk[0-9]+$`)
	darwinPartitionDisk = regexp.MustCompile(`^(disk[0-9]+)(?:s[0-9]+)+$`)
)

type macVolumeRecord struct {
	DeviceIdentifier string `json:"DeviceIdentifier"`
	VolumeName       string `json:"VolumeName"`
	MountPoint       string `json:"MountPoint"`
	Content          string `json:"Content"`
	FileSystem       string `json:"FileSystem"`
	Size             uint64 `json:"Size"`
	CapacityInUse    uint64 `json:"CapacityInUse"`
	MountedSnapshots []struct {
		SnapshotMountPoint string `json:"SnapshotMountPoint"`
	} `json:"MountedSnapshots"`
}

type macDiskRecord struct {
	DeviceIdentifier   string            `json:"DeviceIdentifier"`
	Content            string            `json:"Content"`
	Size               uint64            `json:"Size"`
	OSInternal         bool              `json:"OSInternal"`
	Partitions         []macVolumeRecord `json:"Partitions"`
	APFSVolumes        []macVolumeRecord `json:"APFSVolumes"`
	APFSPhysicalStores []struct {
		DeviceIdentifier string `json:"DeviceIdentifier"`
	} `json:"APFSPhysicalStores"`
}

type macDiskList struct {
	AllDisksAndPartitions []macDiskRecord `json:"AllDisksAndPartitions"`
}

type macDiskInfo struct {
	DeviceIdentifier               string `json:"DeviceIdentifier"`
	DeviceNode                     string `json:"DeviceNode"`
	MediaName                      string `json:"MediaName"`
	IORegistryEntryName            string `json:"IORegistryEntryName"`
	BusProtocol                    string `json:"BusProtocol"`
	VirtualOrPhysical              string `json:"VirtualOrPhysical"`
	Size                           uint64 `json:"Size"`
	TotalSize                      uint64 `json:"TotalSize"`
	DeviceBlockSize                uint64 `json:"DeviceBlockSize"`
	Internal                       bool   `json:"Internal"`
	RemovableMedia                 bool   `json:"RemovableMedia"`
	RemovableMediaOrExternalDevice bool   `json:"RemovableMediaOrExternalDevice"`
	WritableMedia                  bool   `json:"WritableMedia"`
	WholeDisk                      bool   `json:"WholeDisk"`
	SystemImage                    bool   `json:"SystemImage"`
	Ejectable                      bool   `json:"Ejectable"`
}

func decodePlistCommand(cmd *exec.Cmd, dst any) error {
	raw, err := cmd.Output()
	if err != nil {
		return fmt.Errorf("plist command %s: %w", strings.Join(cmd.Args, " "), err)
	}
	convert := exec.Command("/usr/bin/plutil", "-convert", "json", "-o", "-", "-")
	convert.Stdin = bytes.NewReader(raw)
	data, err := convert.Output()
	if err != nil {
		return fmt.Errorf("convert plist: %w", err)
	}
	if err := json.Unmarshal(data, dst); err != nil {
		return fmt.Errorf("decode plist json: %w", err)
	}
	return nil
}

func EnumerateDisks() ([]Disk, error) {
	var list macDiskList
	if err := decodePlistCommand(exec.Command("/usr/sbin/diskutil", "list", "-plist"), &list); err != nil {
		return nil, err
	}
	volumesByPhysical := map[string][]Volume{}
	systemPhysical := map[string]bool{}
	containerDisk := map[string]string{}
	for _, item := range list.AllDisksAndPartitions {
		if len(item.APFSPhysicalStores) == 0 {
			continue
		}
		for _, store := range item.APFSPhysicalStores {
			if physical := darwinPhysicalDisk(store.DeviceIdentifier); physical != "" {
				containerDisk[item.DeviceIdentifier] = physical
			}
		}
	}
	for _, item := range list.AllDisksAndPartitions {
		if len(item.APFSPhysicalStores) == 0 {
			continue
		}
		for _, store := range item.APFSPhysicalStores {
			physical := darwinPhysicalDisk(store.DeviceIdentifier)
			if physical == "" {
				continue
			}
			for _, vol := range item.APFSVolumes {
				if volume := darwinVolume(vol); volume.MountPoint != "" || volume.Name != "" {
					volumesByPhysical[physical] = append(volumesByPhysical[physical], volume)
				}
				if darwinVolumeIsSystem(vol) {
					systemPhysical[physical] = true
				}
			}
		}
	}
	for _, item := range list.AllDisksAndPartitions {
		if len(item.APFSPhysicalStores) != 0 || !darwinWholeDisk.MatchString(item.DeviceIdentifier) {
			continue
		}
		for _, part := range item.Partitions {
			if volume := darwinVolume(part); volume.MountPoint != "" || volume.Name != "" {
				volumesByPhysical[item.DeviceIdentifier] = append(volumesByPhysical[item.DeviceIdentifier], volume)
			}
		}
	}
	for physical, vols := range darwinVolumesFromMounts(containerDisk) {
		volumesByPhysical[physical] = append(volumesByPhysical[physical], vols...)
	}

	var candidates []macDiskInfo
	for _, item := range list.AllDisksAndPartitions {
		if len(item.APFSPhysicalStores) != 0 || !darwinWholeDisk.MatchString(item.DeviceIdentifier) {
			continue
		}
		var info macDiskInfo
		if err := decodePlistCommand(exec.Command("/usr/sbin/diskutil", "info", "-plist", item.DeviceIdentifier), &info); err != nil {
			continue
		}
		if !info.WholeDisk || info.SystemImage {
			continue
		}
		candidates = append(candidates, info)
	}
	sort.Slice(candidates, func(i, j int) bool {
		return darwinDiskNumber(candidates[i].DeviceIdentifier) < darwinDiskNumber(candidates[j].DeviceIdentifier)
	})

	disks := make([]Disk, 0, len(candidates))
	for _, info := range candidates {
		volumes := uniqueVolumes(volumesByPhysical[info.DeviceIdentifier])
		model := strings.TrimSpace(info.MediaName)
		if model == "" {
			model = strings.TrimSpace(info.IORegistryEntryName)
		}
		disk := Disk{
			ID:         info.DeviceIdentifier,
			Path:       info.DeviceNode,
			RawPath:    "/dev/r" + info.DeviceIdentifier,
			Name:       model,
			Model:      model,
			Bus:        info.BusProtocol,
			Size:       info.Size,
			SectorSize: info.DeviceBlockSize,
			Removable:  info.RemovableMedia || info.RemovableMediaOrExternalDevice || info.Ejectable,
			Internal:   info.Internal,
			System:     systemPhysical[info.DeviceIdentifier],
			ReadOnly:   !info.WritableMedia,
			Virtual:    strings.EqualFold(info.VirtualOrPhysical, "Virtual"),
			Volumes:    volumes,
		}
		if disk.Path == "" {
			disk.Path = "/dev/" + info.DeviceIdentifier
		}
		if disk.Size == 0 {
			disk.Size = info.TotalSize
		}
		for _, v := range volumes {
			if v.MountPoint == "/" || v.MountPoint == "/System/Volumes/Data" {
				disk.System = true
			}
		}
		disk.Finalize()
		disks = append(disks, disk)
	}
	return disks, nil
}

func darwinVolume(rec macVolumeRecord) Volume {
	v := Volume{
		Name:       strings.TrimSpace(rec.VolumeName),
		MountPoint: rec.MountPoint,
		FileSystem: rec.FileSystem,
		Size:       rec.Size,
		Used:       rec.CapacityInUse,
	}
	if v.FileSystem == "" {
		v.FileSystem = rec.Content
	}
	for _, snap := range rec.MountedSnapshots {
		if snap.SnapshotMountPoint == "/" {
			v.MountPoint = "/"
		}
	}
	if v.MountPoint != "" {
		var st syscall.Statfs_t
		if err := syscall.Statfs(v.MountPoint, &st); err == nil {
			v.Size = uint64(st.Blocks) * uint64(st.Bsize)
			v.Free = uint64(st.Bavail) * uint64(st.Bsize)
			if v.Free <= uint64(st.Blocks)*uint64(st.Bsize) {
				v.Used = v.Size - v.Free
			}
			v.ReadOnly = st.Flags&1 != 0
		}
	}
	return v
}

func darwinCString(b []int8) string {
	var sb strings.Builder
	for _, c := range b {
		if c == 0 {
			break
		}
		sb.WriteByte(byte(c))
	}
	return sb.String()
}

// darwinVolumesFromMounts identifies disks through mounted /Volumes entries,
// so external drives are recognized by the volumes the user actually sees.
func darwinVolumesFromMounts(containerDisk map[string]string) map[string][]Volume {
	out := map[string][]Volume{}
	entries, err := os.ReadDir("/Volumes")
	if err != nil {
		return out
	}
	for _, entry := range entries {
		name := entry.Name()
		if name == "" || strings.HasPrefix(name, ".") || entry.Type()&os.ModeSymlink != 0 {
			continue
		}
		mountPoint := filepath.Join("/Volumes", name)
		var st syscall.Statfs_t
		if err := syscall.Statfs(mountPoint, &st); err != nil {
			continue
		}
		device := darwinCString(st.Mntfromname[:])
		if !strings.HasPrefix(device, "/dev/") {
			continue
		}
		physical := darwinPhysicalDisk(strings.TrimPrefix(device, "/dev/"))
		if physical == "" {
			continue
		}
		if mapped, ok := containerDisk[physical]; ok {
			physical = mapped
		}
		v := Volume{
			Name:       name,
			MountPoint: mountPoint,
			FileSystem: darwinCString(st.Fstypename[:]),
			Size:       uint64(st.Blocks) * uint64(st.Bsize),
			Free:       uint64(st.Bavail) * uint64(st.Bsize),
			ReadOnly:   st.Flags&1 != 0,
		}
		if v.Free <= v.Size {
			v.Used = v.Size - v.Free
		}
		out[physical] = append(out[physical], v)
	}
	return out
}

func darwinVolumeIsSystem(rec macVolumeRecord) bool {
	if rec.MountPoint == "/" || rec.MountPoint == "/System/Volumes/Data" {
		return true
	}
	for _, snap := range rec.MountedSnapshots {
		if snap.SnapshotMountPoint == "/" {
			return true
		}
	}
	return false
}

func darwinPhysicalDisk(partitionID string) string {
	if partitionID == "" {
		return ""
	}
	if m := darwinPartitionDisk.FindStringSubmatch(partitionID); m != nil {
		return m[1]
	}
	if darwinWholeDisk.MatchString(partitionID) {
		return partitionID
	}
	return ""
}

func darwinDiskNumber(id string) int {
	var n int
	fmt.Sscanf(id, "disk%d", &n)
	return n
}

func DiskPathForFile(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	disks, err := EnumerateDisks()
	if err != nil {
		return "", err
	}
	var best string
	var bestLen int
	for _, d := range disks {
		for _, v := range d.Volumes {
			if v.MountPoint == "" {
				continue
			}
			clean := filepath.Clean(v.MountPoint)
			if abs == clean || strings.HasPrefix(abs, clean+string(filepath.Separator)) {
				if len(clean) > bestLen {
					bestLen = len(clean)
					best = d.ID
				}
			}
		}
	}
	if best == "" {
		return "", fmt.Errorf("cannot identify disk for %s", path)
	}
	return best, nil
}
