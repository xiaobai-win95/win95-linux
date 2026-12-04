//go:build !darwin && !linux && !windows

package hostinstaller

func detectFirmware() (product, firmware string, uefi bool) {
	return "", "unknown", false
}

func isAdmin() bool {
	return false
}
