//go:build darwin

package hostinstaller

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
)

func unmountDiskForBackup(disk Disk) error {
	return darwinUnmountDisk(disk)
}

func unmountDiskForWrite(disk Disk) error {
	return darwinUnmountDisk(disk)
}

func darwinUnmountDisk(disk Disk) error {
	out, err := exec.Command("/usr/sbin/diskutil", "unmountDisk", "force", disk.ID).CombinedOutput()
	if err != nil {
		msg := strings.TrimSpace(string(out))
		if !strings.Contains(strings.ToLower(msg), "not mounted") {
			return fmt.Errorf("%v: %s", err, msg)
		}
	}
	disks, scanErr := EnumerateDisks()
	if scanErr == nil {
		for _, d := range disks {
			if d.ID != disk.ID {
				continue
			}
			for _, v := range d.Volumes {
				if v.MountPoint != "" {
					return fmt.Errorf("volume %s is still mounted", v.MountPoint)
				}
			}
		}
	}
	return nil
}

func openDiskForRead(disk Disk) (*os.File, error) {
	f, err := os.Open(disk.RawPath)
	if err != nil {
		return nil, err
	}
	return f, nil
}

func openDiskForWrite(disk Disk) (*os.File, error) {
	f, err := os.OpenFile(disk.RawPath, os.O_RDWR, 0)
	if err != nil {
		return nil, err
	}
	return f, nil
}

func finishDiskWrite(disk Disk) {
	if disk.Removable {
		_ = exec.Command("/usr/sbin/diskutil", "eject", disk.ID).Run()
	}
}

func runPrivilegedHelper(exe, planPath, logPath string) error {
	command := shellQuote(exe) + " --helper " + shellQuote(planPath) + " >> " + shellQuote(logPath) + " 2>&1"
	script := "do shell script " + appleScriptQuote(command) + " with administrator privileges"
	out, err := exec.Command("/usr/bin/osascript", "-e", script).CombinedOutput()
	if err != nil {
		msg := strings.TrimSpace(string(out))
		if msg == "" {
			msg = err.Error()
		}
		return errors.New(msg)
	}
	return nil
}

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

func appleScriptQuote(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `"`, `\"`)
	return `"` + s + `"`
}
