//go:build darwin

package hostinstaller

import (
	"testing"
)

func TestDarwinVolumesFromMounts(t *testing.T) {
	vols := darwinVolumesFromMounts(nil)
	if len(vols) == 0 {
		t.Skip("no mounted volumes under /Volumes")
	}
	for disk, list := range vols {
		for _, v := range list {
			if v.MountPoint == "" || v.Name == "" {
				t.Fatalf("incomplete volume from /Volumes: %+v", v)
			}
			if v.Size > 0 && v.Free > v.Size {
				t.Fatalf("free space exceeds size on %s: %+v", disk, v)
			}
			t.Logf("%s %s %s", disk, v.Name, v.MountPoint)
		}
	}
}

func TestEnumerateDisksDarwin(t *testing.T) {
	disks, err := EnumerateDisks()
	if err != nil {
		t.Fatalf("enumerate disks: %v", err)
	}
	for _, d := range disks {
		t.Logf("%s %q size=%d system=%t removable=%t volumes=%d", d.ID, d.Name, d.Size, d.System, d.Removable, len(d.Volumes))
	}
}
