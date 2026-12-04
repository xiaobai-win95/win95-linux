//go:build linux

package main

import (
	"fmt"
	"os"
	"os/exec"
)

func openBrowser(url string) error {
	return exec.Command("xdg-open", url).Start()
}

func noOpenHint(url string) {
	fmt.Println("Windows95 Linux Installer:", url)
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, "Windows95 Linux Installer:", err)
}
