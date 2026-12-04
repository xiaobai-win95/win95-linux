//go:build !darwin && !linux && !windows

package hostinstaller

import (
	"errors"
	"os"
)

func unmountDiskForBackup(disk Disk) error { return errors.New("unsupported host") }
func unmountDiskForWrite(disk Disk) error  { return errors.New("unsupported host") }
func openDiskForRead(disk Disk) (*os.File, error) {
	return nil, errors.New("unsupported host")
}
func openDiskForWrite(disk Disk) (*os.File, error) {
	return nil, errors.New("unsupported host")
}
func finishDiskWrite(disk Disk) {}
func runPrivilegedHelper(exe, planPath, logPath string) error {
	return errors.New("unsupported host")
}
