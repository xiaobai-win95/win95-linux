package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"win95linux/internal/hostinstaller"
)

var version = hostinstaller.DefaultVersion

func main() {
	var (
		helper  = flag.String("helper", "", "run the privileged install helper with a plan file")
		noOpen  = flag.Bool("no-open", false, "do not open the wizard in a browser")
		dryRun  = flag.Bool("dry-run", false, "simulate installs without touching a disk")
		demo    = flag.Bool("demo", false, "show demo disks for interface testing")
		repo    = flag.String("repo", hostinstaller.DefaultRepo, "GitHub release repository")
		showVer = flag.Bool("version", false, "print the installer version")
	)
	flag.Parse()
	if *showVer {
		fmt.Println("Install-v" + version)
		return
	}
	if *helper != "" {
		os.Exit(hostinstaller.RunHelper(*helper))
	}

	logFile := openLog()
	if logFile != nil {
		defer logFile.Close()
		log.SetOutput(io.MultiWriter(os.Stderr, logFile))
	}
	log.SetFlags(log.LstdFlags | log.Lmicroseconds)
	log.Printf("Windows95 Linux Installer %s starting", version)

	app, err := hostinstaller.NewApp(hostinstaller.Options{
		Version: version,
		Repo:    *repo,
		DryRun:  *dryRun,
		Demo:    *demo,
	})
	if err != nil {
		fatal(err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	url, err := app.Start(ctx)
	if err != nil {
		fatal(err)
	}
	log.Printf("wizard listening at %s", url)
	if !*noOpen {
		if err := openBrowser(url); err != nil {
			log.Printf("open browser: %v", err)
			noOpenHint(url)
		}
	} else {
		noOpenHint(url)
	}
	<-app.Done()
}

func openLog() *os.File {
	dir, err := os.UserCacheDir()
	if err != nil {
		return nil
	}
	dir = filepath.Join(dir, "Windows95LinuxInstaller")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil
	}
	f, err := os.OpenFile(filepath.Join(dir, "installer.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return nil
	}
	return f
}
