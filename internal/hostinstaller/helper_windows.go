//go:build windows

package hostinstaller

import (
	"encoding/base64"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"unicode/utf16"
)

func unmountDiskForBackup(disk Disk) error {
	return nil
}

func unmountDiskForWrite(disk Disk) error {
	n, err := strconv.Atoi(disk.ID)
	if err != nil {
		return fmt.Errorf("invalid Windows disk number")
	}
	script := fmt.Sprintf(`
$ErrorActionPreference = 'Stop'
$n = %d
$d = Get-Disk -Number $n
if ($null -eq $d) { throw 'disk not found' }
if ($d.IsSystem -or $d.IsBoot) { throw 'refusing to overwrite the running system disk' }
if ([UInt64]$d.Size -ne [UInt64]%d) { throw 'disk size changed' }
$serial = '%s'
if ($serial -ne '' -and $d.SerialNumber.Trim() -ne $serial) { throw 'disk serial changed' }
Set-Disk -Number $n -IsOffline $false
Set-Disk -Number $n -IsReadOnly $false
Clear-Disk -Number $n -RemoveData -RemoveOEM -Confirm:$false
Update-Disk -Number $n
`, n, disk.Size, psQuoteSingle(strings.TrimSpace(disk.Serial)))
	out, err := runPowerShell(script)
	if err != nil {
		return fmt.Errorf("%v: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func openDiskForRead(disk Disk) (*os.File, error) {
	return os.OpenFile(disk.RawPath, os.O_RDONLY, 0)
}

func openDiskForWrite(disk Disk) (*os.File, error) {
	return os.OpenFile(disk.RawPath, os.O_RDWR, 0)
}

func finishDiskWrite(disk Disk) {
	if n, err := strconv.Atoi(disk.ID); err == nil {
		script := fmt.Sprintf("Update-Disk -Number %d -ErrorAction SilentlyContinue", n)
		_, _ = runPowerShell(script)
	}
}

func runPrivilegedHelper(exe, planPath, logPath string) error {
	if isAdmin() {
		cmd := exec.Command(exe, "--helper", planPath)
		logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
		if err == nil {
			defer logFile.Close()
			cmd.Stdout = logFile
			cmd.Stderr = logFile
		}
		return cmd.Run()
	}
	script := fmt.Sprintf(`
$ErrorActionPreference = 'Stop'
$p = Start-Process -FilePath '%s' -ArgumentList @('--helper', '%s') -Verb RunAs -PassThru -Wait -WindowStyle Hidden
exit $p.ExitCode
`, psQuoteSingle(exe), psQuoteSingle(planPath))
	out, err := runPowerShell(script)
	if err != nil {
		if exitErr, ok := err.(*exec.ExitError); ok && exitErr.ExitCode() != 0 {
			return fmt.Errorf("administrator helper failed with exit code %d", exitErr.ExitCode())
		}
		return fmt.Errorf("%v: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func runPowerShell(script string) ([]byte, error) {
	encoded := encodePowerShell(script)
	return exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded).CombinedOutput()
}

func encodePowerShell(script string) string {
	runes := utf16.Encode([]rune(script))
	buf := make([]byte, len(runes)*2)
	for i, r := range runes {
		buf[i*2] = byte(r)
		buf[i*2+1] = byte(r >> 8)
	}
	return base64.StdEncoding.EncodeToString(buf)
}

func psQuoteSingle(s string) string {
	return strings.ReplaceAll(s, "'", "''")
}
