//go:build darwin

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
	marker := ".app/Contents/MacOS/"
	idx := strings.Index(exe, marker)
	if idx < 0 {
		return fmt.Errorf("OTA updates require the macOS app bundle; run Install Windows95 Linux.app")
	}
	bundle := exe[:idx+len(".app")]
	if st, err := os.Stat(bundle); err != nil || !st.IsDir() {
		return fmt.Errorf("app bundle not found at %s", bundle)
	}
	parent := filepath.Dir(bundle)
	probe, err := os.CreateTemp(parent, ".win95-update-check-*")
	if err != nil {
		return fmt.Errorf("app bundle is not writable: %w", err)
	}
	probeName := probe.Name()
	probe.Close()
	_ = os.Remove(probeName)

	dir := filepath.Dir(artifact)
	stage := filepath.Join(dir, "stage")
	_ = os.RemoveAll(stage)
	if err := os.MkdirAll(stage, 0o700); err != nil {
		return err
	}
	out, err := exec.Command("/usr/bin/ditto", "-x", "-k", artifact, stage).CombinedOutput()
	if err != nil {
		_ = os.RemoveAll(stage)
		return fmt.Errorf("extract update: %v: %s", err, strings.TrimSpace(string(out)))
	}
	entries, err := os.ReadDir(stage)
	if err != nil {
		return err
	}
	var stagedApp string
	for _, entry := range entries {
		if entry.IsDir() && strings.HasSuffix(entry.Name(), ".app") {
			if stagedApp != "" {
				return fmt.Errorf("update archive contains more than one application")
			}
			stagedApp = filepath.Join(stage, entry.Name())
		}
	}
	if stagedApp == "" {
		return fmt.Errorf("update archive does not contain an application")
	}
	info, err := os.Stat(filepath.Join(stagedApp, "Contents", "Info.plist"))
	if err != nil || info.IsDir() {
		return fmt.Errorf("update application has no Info.plist")
	}

	logPath := filepath.Join(dir, "update.log")
	scriptPath := filepath.Join(dir, "update.sh")
	script := "#!/bin/sh\n" +
		"exec >>" + shellQuote(logPath) + " 2>&1\n" +
		"pid=" + fmt.Sprint(os.Getpid()) + "\n" +
		"while kill -0 \"$pid\" 2>/dev/null; do sleep 0.3; done\n" +
		"sleep 0.4\n" +
		"old=" + shellQuote(bundle+".old") + "\n" +
		"rm -rf \"$old\"\n" +
		"if ! mv " + shellQuote(bundle) + " \"$old\"; then exit 1; fi\n" +
		"if ! mv " + shellQuote(stagedApp) + " " + shellQuote(bundle) + "; then\n" +
		"  mv \"$old\" " + shellQuote(bundle) + "\n" +
		"  exit 1\n" +
		"fi\n" +
		"/usr/bin/open " + shellQuote(bundle) + "\n" +
		"rm -rf \"$old\"\n" +
		"rm -rf " + shellQuote(dir) + "\n"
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
