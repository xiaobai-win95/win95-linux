//go:build windows

package main

import (
	"os/exec"
)

func openBrowser(url string) error {
	return exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", url).Start()
}

func noOpenHint(url string) {
	showMessage("Windows95 Linux Installer", "Open this address in a browser:\n\n"+url)
}

func fatal(err error) {
	showMessage("Windows95 Linux Installer", err.Error())
}
