//go:build linux

package hostinstaller

import (
	"os"
	"strings"
)

func detectFirmware() (product, firmware string, uefi bool) {
	if data, err := os.ReadFile("/sys/class/dmi/id/product_name"); err == nil {
		product = strings.TrimSpace(string(data))
	}
	if _, err := os.Stat("/sys/firmware/efi"); err == nil {
		return product, "uefi", true
	}
	return product, "bios", false
}

func isAdmin() bool {
	return os.Geteuid() == 0
}
