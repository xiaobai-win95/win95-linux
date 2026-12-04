//go:build windows

package hostinstaller

import (
	"encoding/json"
	"fmt"
	"os/exec"
	"path/filepath"
	"strings"
)

type winVolumeRecord struct {
	DriveLetter     string `json:"driveLetter"`
	FileSystemLabel string `json:"fileSystemLabel"`
	FileSystem      string `json:"fileSystem"`
	Size            uint64 `json:"size"`
	SizeRemaining   uint64 `json:"sizeRemaining"`
	DriveType       string `json:"driveType"`
}

type winPartitionRecord struct {
	DiskNumber  int    `json:"diskNumber"`
	DriveLetter string `json:"driveLetter"`
	Size        uint64 `json:"size"`
	Type        string `json:"type"`
	IsReadOnly  bool   `json:"isReadOnly"`
	IsSystem    bool   `json:"isSystem"`
	IsBoot      bool   `json:"isBoot"`
}

type winDiskRecord struct {
	Number            int    `json:"number"`
	FriendlyName      string `json:"friendlyName"`
	SerialNumber      string `json:"serialNumber"`
	BusType           string `json:"busType"`
	Size              uint64 `json:"size"`
	PartitionStyle    string `json:"partitionStyle"`
	IsBoot            bool   `json:"isBoot"`
	IsSystem          bool   `json:"isSystem"`
	IsReadOnly        bool   `json:"isReadOnly"`
	IsOffline         bool   `json:"isOffline"`
	LogicalSectorSize uint64 `json:"logicalSectorSize"`
}

type winInventory struct {
	Disks      []winDiskRecord      `json:"disks"`
	Partitions []winPartitionRecord `json:"partitions"`
	Volumes    []winVolumeRecord    `json:"volumes"`
}

func EnumerateDisks() ([]Disk, error) {
	script := `
$disks = @(Get-Disk | Select-Object Number,
  @{n='friendlyName';e={$_.FriendlyName}},
  @{n='serialNumber';e={$_.SerialNumber}},
  @{n='busType';e={$_.BusType.ToString()}},
  Size, @{n='partitionStyle';e={$_.PartitionStyle.ToString()}},
  IsBoot, IsSystem, IsReadOnly, IsOffline, LogicalSectorSize)
$parts = @(Get-Partition | Select-Object DiskNumber,
  @{n='driveLetter';e={if ($_.DriveLetter) { $_.DriveLetter.ToString() } else { '' }}},
  Size, @{n='type';e={$_.Type}}, IsReadOnly, IsSystem, IsBoot)
$vols = @(Get-Volume | Where-Object { $_.DriveLetter } | Select-Object
  @{n='driveLetter';e={$_.DriveLetter.ToString()}},
  @{n='fileSystemLabel';e={$_.FileSystemLabel}},
  @{n='fileSystem';e={$_.FileSystem}},
  @{n='size';e={$_.Size}},
  @{n='sizeRemaining';e={$_.SizeRemaining}},
  @{n='driveType';e={$_.DriveType.ToString()}})
[pscustomobject]@{ disks=$disks; partitions=$parts; volumes=$vols } | ConvertTo-Json -Depth 5 -Compress
`
	out, err := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script).Output()
	if err != nil {
		return nil, fmt.Errorf("enumerate Windows disks: %w", err)
	}
	var inv winInventory
	if err := json.Unmarshal(out, &inv); err != nil {
		return nil, fmt.Errorf("decode Windows disk inventory: %w", err)
	}
	volByLetter := map[string]winVolumeRecord{}
	for _, v := range inv.Volumes {
		volByLetter[strings.ToUpper(v.DriveLetter)] = v
	}
	var disks []Disk
	for _, wd := range inv.Disks {
		d := Disk{
			ID:         fmt.Sprintf("%d", wd.Number),
			Path:       fmt.Sprintf(`\\.\PhysicalDrive%d`, wd.Number),
			RawPath:    fmt.Sprintf(`\\.\PhysicalDrive%d`, wd.Number),
			Name:       strings.TrimSpace(wd.FriendlyName),
			Model:      strings.TrimSpace(wd.FriendlyName),
			Serial:     strings.TrimSpace(wd.SerialNumber),
			Bus:        strings.TrimSpace(wd.BusType),
			Size:       wd.Size,
			SectorSize: wd.LogicalSectorSize,
			Removable:  strings.EqualFold(wd.BusType, "USB"),
			Internal:   !strings.EqualFold(wd.BusType, "USB"),
			System:     wd.IsBoot || wd.IsSystem,
			ReadOnly:   wd.IsReadOnly || wd.IsOffline,
		}
		hasPartitions := false
		for _, part := range inv.Partitions {
			if part.DiskNumber != wd.Number {
				continue
			}
			hasPartitions = true
			if part.IsReadOnly || part.IsSystem || part.IsBoot {
				d.System = d.System || part.IsSystem || part.IsBoot
				d.ReadOnly = d.ReadOnly || part.IsReadOnly
			}
			v := Volume{
				Size:       part.Size,
				FileSystem: strings.TrimSpace(part.Type),
				ReadOnly:   part.IsReadOnly || wd.IsReadOnly,
			}
			letter := strings.ToUpper(part.DriveLetter)
			if letter != "" {
				if wv, ok := volByLetter[letter]; ok {
					v.Name = strings.TrimSpace(wv.FileSystemLabel)
					v.FileSystem = strings.TrimSpace(wv.FileSystem)
					v.Size = wv.Size
					v.Free = wv.SizeRemaining
					if wv.Size >= wv.SizeRemaining {
						v.Used = wv.Size - wv.SizeRemaining
					}
					v.MountPoint = letter + `:\`
				}
			}
			d.Volumes = append(d.Volumes, v)
		}
		if !hasPartitions {
			d.HasData = !strings.EqualFold(wd.PartitionStyle, "GPT") && !strings.EqualFold(wd.PartitionStyle, "MBR")
		}
		d.Finalize()
		if !hasPartitions && d.HasData == false && !strings.EqualFold(wd.PartitionStyle, "GPT") && !strings.EqualFold(wd.PartitionStyle, "MBR") {
			d.HasData = true
			d.Fingerprint = d.computeFingerprint()
		}
		disks = append(disks, d)
	}
	return disks, nil
}

func DiskPathForFile(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	if len(abs) < 2 || abs[1] != ':' {
		return "", fmt.Errorf("path is not on a drive: %s", path)
	}
	letter := abs[:1]
	script := fmt.Sprintf(`$part = Get-Partition -DriveLetter '%s'; if ($part) { $part.DiskNumber }`, strings.ReplaceAll(letter, "'", "''"))
	out, err := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script).Output()
	if err != nil {
		return "", fmt.Errorf("identify Windows disk for %s: %w", path, err)
	}
	return strings.TrimSpace(string(out)), nil
}
