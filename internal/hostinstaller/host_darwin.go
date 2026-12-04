//go:build darwin

package hostinstaller

import (
	"os"
	"os/exec"
	"strings"
)

func detectFirmware() (product, firmware string, uefi bool) {
	out, err := exec.Command("/usr/sbin/sysctl", "-n", "hw.model").Output()
	if err == nil {
		product = strings.TrimSpace(string(out))
	}
	return product, "uefi", true
}

func isAdmin() bool {
	return os.Geteuid() == 0
}
