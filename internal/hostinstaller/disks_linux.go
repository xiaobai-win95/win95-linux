//go:build linux

package hostinstaller

import (
	"encoding/json"
	"fmt"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

type linuxBlock struct {
	Name       string       `json:"name"`
	Path       string       `json:"path"`
	Type       string       `json:"type"`
	Size       uint64       `json:"size"`
	RO         bool         `json:"ro"`
	RM         bool         `json:"rm"`
	Tran       string       `json:"tran"`
	Model      string       `json:"model"`
	Serial     string       `json:"serial"`
	LogSec     uint64       `json:"log-sec"`
	MountPoint string       `json:"mountpoint"`
	FSType     string       `json:"fstype"`
	Label      string       `json:"label"`
	Children   []linuxBlock `json:"children"`
}

type linuxLSBLK struct {
	BlockDevices []linuxBlock `json:"blockdevices"`
}

func EnumerateDisks() ([]Disk, error) {
	args := []string{"-J", "-b", "-o", "NAME,PATH,TYPE,SIZE,RO,RM,TRAN,MODEL,SERIAL,LOG-SEC,MOUNTPOINT,FSTYPE,LABEL"}
	out, err := exec.Command("lsblk", args...).Output()
	if err != nil {
		return nil, fmt.Errorf("lsblk: %w", err)
	}
	var parsed linuxLSBLK
	if err := json.Unmarshal(out, &parsed); err != nil {
		return nil, fmt.Errorf("decode lsblk: %w", err)
	}
	var disks []Disk
	for _, dev := range parsed.BlockDevices {
		if dev.Type != "disk" {
			continue
		}
		name := strings.TrimSpace(dev.Name)
		if name == "" || strings.HasPrefix(name, "loop") || strings.HasPrefix(name, "zram") || strings.HasPrefix(name, "sr") {
			continue
		}
		d := Disk{
			ID:         name,
			Path:       dev.Path,
			RawPath:    dev.Path,
			Name:       strings.TrimSpace(dev.Model),
			Model:      strings.TrimSpace(dev.Model),
			Serial:     strings.TrimSpace(dev.Serial),
			Bus:        strings.TrimSpace(dev.Tran),
			Size:       dev.Size,
			SectorSize: dev.LogSec,
			Removable:  dev.RM || strings.EqualFold(dev.Tran, "usb"),
			Internal:   !strings.EqualFold(dev.Tran, "usb"),
			ReadOnly:   dev.RO,
		}
		if d.Path == "" {
			d.Path = "/dev/" + name
			d.RawPath = d.Path
		}
		if d.SectorSize == 0 {
			d.SectorSize = 512
		}
		d.Volumes, d.System = linuxVolumes(dev.Children)
		if dev.MountPoint == "/" {
			d.System = true
		}
		d.Finalize()
		disks = append(disks, d)
	}
	return disks, nil
}

func linuxVolumes(nodes []linuxBlock) ([]Volume, bool) {
	var volumes []Volume
	system := false
	var walk func([]linuxBlock)
	walk = func(list []linuxBlock) {
		for _, node := range list {
			if node.MountPoint == "/" || node.MountPoint == "/boot" || node.MountPoint == "/boot/efi" || node.MountPoint == "/efi" {
				system = true
			}
			if node.MountPoint != "" || node.FSType != "" {
				v := Volume{
					Name:       strings.TrimSpace(node.Label),
					MountPoint: node.MountPoint,
					FileSystem: node.FSType,
					Size:       node.Size,
					ReadOnly:   node.RO,
				}
				if node.MountPoint != "" {
					var st syscall.Statfs_t
					if err := syscall.Statfs(node.MountPoint, &st); err == nil {
						v.Size = uint64(st.Blocks) * uint64(st.Bsize)
						v.Free = uint64(st.Bavail) * uint64(st.Bsize)
						if st.Blocks >= st.Bavail {
							v.Used = v.Size - v.Free
						}
						v.ReadOnly = node.RO || st.Flags&linuxMntReadOnly != 0
					}
				}
				volumes = append(volumes, v)
			}
			walk(node.Children)
		}
	}
	walk(nodes)
	return uniqueVolumes(volumes), system
}

const linuxMntReadOnly = 1

func DiskPathForFile(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	disks, err := EnumerateDisks()
	if err != nil {
		return "", err
	}
	best := ""
	bestLen := -1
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
