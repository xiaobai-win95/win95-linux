//go:build linux

package hostinstaller

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
)

func unmountDiskForBackup(disk Disk) error {
	return linuxUnmountDisk(disk)
}

func unmountDiskForWrite(disk Disk) error {
	return linuxUnmountDisk(disk)
}

func linuxUnmountDisk(disk Disk) error {
	_ = linuxSwapoff(disk)
	mounts := make([]string, 0, len(disk.Volumes))
	for _, v := range disk.Volumes {
		if v.MountPoint != "" {
			mounts = append(mounts, v.MountPoint)
		}
	}
	sort.Slice(mounts, func(i, j int) bool { return len(mounts[i]) > len(mounts[j]) })
	for pass := 0; pass < 2; pass++ {
		for _, mount := range mounts {
			out, err := exec.Command("/bin/umount", "--", mount).CombinedOutput()
			if err != nil && !linuxMountStillPresent(mount) {
				continue
			}
			if err != nil {
				if pass == 1 {
					return fmt.Errorf("cannot unmount %s: %v: %s", mount, err, strings.TrimSpace(string(out)))
				}
			}
		}
		if !linuxDiskBusy(disk.MountPoints()) {
			return nil
		}
	}
	state, err := EnumerateDisks()
	if err != nil {
		return fmt.Errorf("cannot verify that the target disk is unmounted: %w", err)
	}
	for _, d := range state {
		if d.ID == disk.ID {
			for _, v := range d.Volumes {
				if v.MountPoint != "" {
					return fmt.Errorf("volume %s is still mounted", v.MountPoint)
				}
			}
		}
	}
	return nil
}

func (d Disk) MountPoints() []string {
	var out []string
	for _, v := range d.Volumes {
		if v.MountPoint != "" {
			out = append(out, v.MountPoint)
		}
	}
	return out
}

func linuxMountStillPresent(mount string) bool {
	data, err := os.ReadFile("/proc/mounts")
	if err != nil {
		return true
	}
	for _, line := range strings.Split(string(data), "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 2 && strings.ReplaceAll(fields[1], `\040`, " ") == mount {
			return true
		}
	}
	return false
}

func linuxDiskBusy(mounts []string) bool {
	for _, m := range mounts {
		if linuxMountStillPresent(m) {
			return true
		}
	}
	return false
}

func linuxSwapoff(disk Disk) error {
	data, err := os.ReadFile("/proc/swaps")
	if err != nil {
		return nil
	}
	swapoff, err := exec.LookPath("swapoff")
	if err != nil {
		return nil
	}
	lines := strings.Split(string(data), "\n")
	for _, line := range lines[1:] {
		fields := strings.Fields(line)
		if len(fields) == 0 {
			continue
		}
		dev := fields[0]
		if !linuxDeviceUnderDisk(filepath.Base(dev), disk.ID) {
			continue
		}
		if out, err := exec.Command(swapoff, dev).CombinedOutput(); err != nil {
			return fmt.Errorf("cannot disable swap on %s: %v: %s", dev, err, strings.TrimSpace(string(out)))
		}
	}
	return nil
}

func linuxDeviceUnderDisk(base, diskID string) bool {
	if !strings.HasPrefix(base, diskID) {
		return false
	}
	rest := base[len(diskID):]
	if rest == "" {
		return false
	}
	if rest[0] >= '0' && rest[0] <= '9' {
		return true
	}
	return rest[0] == 'p' && len(rest) > 1 && rest[1] >= '0' && rest[1] <= '9'
}

func openDiskForRead(disk Disk) (*os.File, error) {
	return os.Open(disk.RawPath)
}

func openDiskForWrite(disk Disk) (*os.File, error) {
	return os.OpenFile(disk.RawPath, os.O_WRONLY|os.O_CREATE|syscall.O_EXCL, 0)
}

func finishDiskWrite(disk Disk) {
	_ = exec.Command("/bin/sync").Run()
	if blockdev, err := exec.LookPath("blockdev"); err == nil {
		_ = exec.Command(blockdev, "--flushbufs", disk.RawPath).Run()
	}
}

func runPrivilegedHelper(exe, planPath, logPath string) error {
	var cmd *exec.Cmd
	if os.Geteuid() == 0 {
		cmd = exec.Command(exe, "--helper", planPath)
	} else {
		pkexec, err := exec.LookPath("pkexec")
		if err != nil {
			return errors.New("polkit (pkexec) is required to request administrator access on Linux")
		}
		cmd = exec.Command(pkexec, exe, "--helper", planPath)
	}
	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err == nil {
		defer logFile.Close()
		cmd.Stdout = logFile
		cmd.Stderr = logFile
	}
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("%w", err)
	}
	return nil
}
