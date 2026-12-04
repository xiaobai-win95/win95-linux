//go:build windows

package hostinstaller

import (
	"os/exec"
	"strings"
)

func detectFirmware() (product, firmware string, uefi bool) {
	script := `$cs = Get-CimInstance Win32_ComputerSystem; $fw = Get-CimInstance Win32_BIOS; Write-Output ($cs.Manufacturer + " " + $cs.Model); Write-Output $env:firmware_type; $b = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control' -ErrorAction SilentlyContinue; if ($null -ne $b.PEFirmwareType) { Write-Output $b.PEFirmwareType }`
	out, err := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script).Output()
	if err != nil {
		return "", "unknown", false
	}
	lines := strings.Split(strings.ReplaceAll(string(out), "\r", ""), "\n")
	if len(lines) > 0 {
		product = strings.TrimSpace(lines[0])
	}
	for _, line := range lines {
		switch strings.TrimSpace(line) {
		case "1":
			return product, "bios", false
		case "2":
			return product, "uefi", true
		}
	}
	return product, "unknown", false
}

func isAdmin() bool {
	script := `([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)`
	out, err := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script).Output()
	return err == nil && strings.EqualFold(strings.TrimSpace(string(out)), "true")
}
