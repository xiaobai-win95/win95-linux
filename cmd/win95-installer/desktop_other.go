//go:build !darwin && !linux && !windows

package main

import (
	"fmt"
	"os"
)

func openBrowser(string) error {
	return fmt.Errorf("opening a browser is not supported on this platform")
}

func noOpenHint(url string) {
	fmt.Println("Windows95 Linux Installer:", url)
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, "Windows95 Linux Installer:", err)
}
