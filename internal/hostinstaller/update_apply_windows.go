//go:build windows

package hostinstaller

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

func stageInstallerUpdate(artifact string) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if !strings.HasSuffix(strings.ToLower(exe), ".exe") {
		return fmt.Errorf("OTA updates require the installer executable")
	}
	parent := filepath.Dir(exe)
	probe, err := os.CreateTemp(parent, ".win95-update-check-*")
	if err != nil {
		return fmt.Errorf("installer is not writable: %w", err)
	}
	probeName := probe.Name()
	probe.Close()
	_ = os.Remove(probeName)

	dir := filepath.Dir(artifact)
	scriptPath := filepath.Join(dir, "update.ps1")
	logPath := filepath.Join(dir, "update.log")
	script := "$ErrorActionPreference = 'Stop'\n" +
		"$parentPid = " + fmt.Sprint(os.Getpid()) + "\n" +
		"$current = " + psQuoteSingle(exe) + "\n" +
		"$artifact = " + psQuoteSingle(artifact) + "\n" +
		"$log = " + psQuoteSingle(logPath) + "\n" +
		"Start-Transcript -LiteralPath $log -Force | Out-Null\n" +
		"try {\n" +
		"  for ($i = 0; $i -lt 200; $i++) {\n" +
		"    if (-not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)) { break }\n" +
		"    Start-Sleep -Milliseconds 300\n" +
		"  }\n" +
		"  Start-Sleep -Milliseconds 800\n" +
		"  $old = \"$current.old\"\n" +
		"  Remove-Item -LiteralPath $old -Force -ErrorAction SilentlyContinue\n" +
		"  $moved = $false\n" +
		"  for ($i = 0; $i -lt 60; $i++) {\n" +
		"    try { Move-Item -LiteralPath $current -Destination $old -Force; $moved = $true; break }\n" +
		"    catch { Start-Sleep -Milliseconds 500 }\n" +
		"  }\n" +
		"  if (-not $moved) { throw 'could not replace the running installer' }\n" +
		"  try {\n" +
		"    Copy-Item -LiteralPath $artifact -Destination $current -Force\n" +
		"  } catch {\n" +
		"    Move-Item -LiteralPath $old -Destination $current -Force\n" +
		"    throw\n" +
		"  }\n" +
		"  Start-Process -FilePath $current\n" +
		"  Start-Sleep -Seconds 2\n" +
		"  Remove-Item -LiteralPath $old -Force -ErrorAction SilentlyContinue\n" +
		"} finally {\n" +
		"  Stop-Transcript | Out-Null\n" +
		"}\n"
	if err := os.WriteFile(scriptPath, []byte("\ufeff"+script), 0o600); err != nil {
		return err
	}
	cmd := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	if err := cmd.Start(); err != nil {
		return err
	}
	_ = cmd.Process.Release()
	return nil
}
