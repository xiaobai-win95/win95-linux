//go:build linux

package hostinstaller

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

func stageInstallerUpdate(artifact string) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	exe, err = filepath.EvalSymlinks(exe)
	if err != nil {
		return err
	}
	if strings.Contains(exe, "/go-build") || strings.HasPrefix(exe, os.TempDir()) {
		return fmt.Errorf("OTA updates require the built installer binary, not go run")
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
	logPath := filepath.Join(dir, "update.log")
	scriptPath := filepath.Join(dir, "update.sh")
	script := "#!/bin/sh\n" +
		"exec >>" + shellQuote(logPath) + " 2>&1\n" +
		"pid=" + fmt.Sprint(os.Getpid()) + "\n" +
		"while kill -0 \"$pid\" 2>/dev/null; do sleep 0.3; done\n" +
		"sleep 0.4\n" +
		"old=" + shellQuote(exe+".old") + "\n" +
		"rm -f \"$old\"\n" +
		"if ! mv " + shellQuote(exe) + " \"$old\"; then exit 1; fi\n" +
		"if cp " + shellQuote(artifact) + " " + shellQuote(exe) + " && chmod 0755 " + shellQuote(exe) + "; then\n" +
		"  nohup " + shellQuote(exe) + " >/dev/null 2>&1 &\n" +
		"  rm -f \"$old\"\n" +
		"  rm -rf " + shellQuote(dir) + "\n" +
		"else\n" +
		"  mv \"$old\" " + shellQuote(exe) + "\n" +
		"fi\n"
	if err := os.WriteFile(scriptPath, []byte(script), 0o700); err != nil {
		return err
	}
	cmd := exec.Command("/bin/sh", scriptPath)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		return err
	}
	_ = cmd.Process.Release()
	return nil
}

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}
