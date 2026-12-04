package hostinstaller

import "strings"

func uniqueVolumes(in []Volume) []Volume {
	seen := map[string]bool{}
	out := in[:0]
	for _, v := range in {
		key := v.MountPoint
		if key == "" {
			key = "name\x00" + v.Name
		}
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, v)
	}
	return out
}

func findDisk(disks []Disk, id string) (Disk, bool) {
	id = strings.TrimSpace(id)
	for _, d := range disks {
		if d.ID == id {
			return d, true
		}
	}
	return Disk{}, false
}

func isMountedPathUnder(path, mount string) bool {
	if path == "" || mount == "" {
		return false
	}
	path = strings.TrimRight(path, "/\\")
	mount = strings.TrimRight(mount, "/\\")
	if path == mount {
		return true
	}
	return strings.HasPrefix(path, mount+"/") || strings.HasPrefix(path, mount+"\\")
}
