package hostinstaller

import (
	"os"
	"runtime"
	"strings"
)

func DetectHost(installerVersion, repo string) HostInfo {
	h := HostInfo{
		OS:        runtime.GOOS,
		Arch:      runtime.GOARCH,
		Installer: installerVersion,
		Repo:      repo,
	}
	product, firmware, uefi := detectFirmware()
	h.ProductName = product
	h.Firmware = firmware
	h.UEFI = uefi
	h.Admin = runningAsAdmin()
	if h.OS != "darwin" && h.OS != "linux" && h.OS != "windows" {
		h.BlockCodes = append(h.BlockCodes, "unsupported_host_os")
	}
	if h.UEFI == false {
		h.BlockCodes = append(h.BlockCodes, "bios_needs_x86")
	}
	if h.Arch != "arm64" {
		h.BlockCodes = append(h.BlockCodes, "arch_not_arm64")
	}
	h.Supported = len(h.BlockCodes) == 0
	return h
}

func runningAsAdmin() bool {
	if strings.EqualFold(os.Getenv("WIN95_INSTALLER_TEST_ADMIN"), "1") {
		return true
	}
	return isAdmin()
}
