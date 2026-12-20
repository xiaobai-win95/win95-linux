package desktop

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"win95linux/internal/ui"
)

// withMCGameDirs 临时替换游戏目录/安装包搜索路径，测试结束后恢复。
func withMCGameDirs(t *testing.T, dirs, tarDirs []string) {
	t.Helper()
	oldDirs, oldTar := mcGameDirs, mcGameTarballDirs
	mcGameDirs, mcGameTarballDirs = dirs, tarDirs
	t.Cleanup(func() {
		mcGameDirs, mcGameTarballDirs = oldDirs, oldTar
	})
}

func writeMCGameDir(t *testing.T, dir, entry string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Join(dir, "resources", "app"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "resources", "app", "index.html"), []byte("<html></html>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, entry), []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
}

func TestMCGameDetectDirAndTarball(t *testing.T) {
	tmp := t.TempDir()
	optDir := filepath.Join(tmp, "opt")
	downloads := filepath.Join(tmp, "downloads")
	if err := os.MkdirAll(optDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(downloads, 0o755); err != nil {
		t.Fatal(err)
	}
	withMCGameDirs(t, []string{filepath.Join(optDir, "game-v0.7")}, []string{downloads})

	// 什么都没装：既没有目录也没有安装包
	if got := mcGameFindDir(); got != "" {
		t.Fatalf("mcGameFindDir() = %q, want empty", got)
	}
	if got := mcGameFindTarball(); got != "" {
		t.Fatalf("mcGameFindTarball() = %q, want empty", got)
	}
	if desc := mcGameMenuDesc(); !strings.Contains(desc, "未安装") {
		t.Fatalf("menu desc = %q, want 未安装 hint", desc)
	}

	// 只有安装包：菜单提示“发现 v0.7 安装包”
	tarPath := filepath.Join(downloads, "MC龙之崛起-v0.7-Linux-arm64.tar.gz")
	if err := os.WriteFile(tarPath, []byte("fake-tar"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := mcGameFindTarball(); got != tarPath {
		t.Fatalf("mcGameFindTarball() = %q, want %q", got, tarPath)
	}
	if desc := mcGameMenuDesc(); !strings.Contains(desc, "发现 v0.7 安装包") {
		t.Fatalf("menu desc = %q, want 安装包 hint", desc)
	}
	// 无关的 tar.gz 不能被误认
	if err := os.WriteFile(filepath.Join(downloads, "other-linux-arm64.tar.gz"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := mcGameFindTarball(); got != tarPath {
		t.Fatalf("unrelated archive picked: %q", got)
	}

	// 不完整的目录（缺少 resources/app/index.html）不算已安装
	gameDir := filepath.Join(optDir, "game-v0.7")
	if err := os.MkdirAll(filepath.Join(gameDir, "resources"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(gameDir, "mc-dragon-rising"), []byte("bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	if mcGameValidDir(gameDir) {
		t.Fatal("incomplete game dir accepted")
	}

	// 完整目录：识别为已安装，菜单提示“已检测到”
	writeMCGameDir(t, gameDir, "mc-dragon-rising")
	if got := mcGameFindDir(); got != gameDir {
		t.Fatalf("mcGameFindDir() = %q, want %q", got, gameDir)
	}
	if desc := mcGameMenuDesc(); !strings.Contains(desc, "已检测到 v0.7") {
		t.Fatalf("menu desc = %q, want 已检测到 hint", desc)
	}

	// 带启动脚本的目录同样有效（官方 Linux 包内的 启动MC龙之崛起.sh）
	altDir := filepath.Join(tmp, "alt-game")
	writeMCGameDir(t, altDir, "启动MC龙之崛起.sh")
	if !mcGameValidDir(altDir) {
		t.Fatal("game dir with launcher script rejected")
	}
}

func TestMCGameMenuAndRunEntries(t *testing.T) {
	tmp := t.TempDir()
	withMCGameDirs(t, []string{filepath.Join(tmp, "missing")}, []string{filepath.Join(tmp, "missing-dl")})
	d := testDesktop(t)

	d.openGames()
	launcher, ok := d.windows[len(d.windows)-1].App.(*launcherApp)
	if !ok {
		t.Fatalf("games launcher not opened: %T", d.windows[len(d.windows)-1].App)
	}
	found := false
	for _, it := range launcher.items() {
		if it.name == "MC龙之崛起" {
			found = true
			if !strings.Contains(it.desc, "未安装") {
				t.Fatalf("MC龙之崛起 desc = %q, want 未安装 hint", it.desc)
			}
		}
	}
	if !found {
		t.Fatal("games launcher is missing MC龙之崛起")
	}

	// 程序菜单里有独立入口
	progFound := false
	for _, it := range d.programEntries() {
		if it.id == "mcdragon" && it.label == "MC龙之崛起" {
			progFound = true
		}
	}
	if !progFound {
		t.Fatal("program menu is missing mcdragon entry")
	}

	// 「运行」支持 mcdragon 别名：未安装时弹出安装说明对话框
	if !d.runCommand("mcdragon") {
		t.Fatal("runCommand(mcdragon) = false, want true")
	}
	if d.modal == nil {
		t.Fatal("runCommand(mcdragon) did not show install hint dialog")
	}
	if _, ok := d.modal.App.(*dialogApp); !ok {
		t.Fatalf("modal = %T, want dialogApp", d.modal.App)
	}
}

func TestMCGameLauncherScript(t *testing.T) {
	path := filepath.Join("..", "..", "rootfs-overlay", "usr", "bin", "win95-mc-dragon")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode()&0o111 == 0 {
		t.Fatalf("%s is not executable", path)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	script := string(data)
	for _, want := range []string{
		"MC龙之崛起-v0.7-Linux-arm64.tar.gz",
		"resources/app/index.html",
		"/opt/game-v0.7",
		"win95-arch-bootstrap",
		"win95-arch-run",
		"pacman -Sy --noconfirm --needed",
		"gtk3",
		"nss",
		"--no-sandbox",
		"--enable-unsafe-swiftshader",
		"DISPLAY",
	} {
		if !strings.Contains(script, want) {
			t.Errorf("win95-mc-dragon is missing %q", want)
		}
	}
}

func TestBackgroundCacheReuseAndInvalidate(t *testing.T) {
	oldTheme := ui.Palettes[0]
	ui.ApplyPalette(oldTheme)
	d := testDesktop(t)
	d.theme = 0
	d.background = 0
	d.bgColorSet = false

	c1 := ui.NewCanvas(800, 600)
	d.drawDesktopBackground(c1)
	if d.bgCache == nil || len(d.bgCache) != 800*600 {
		t.Fatalf("background cache not populated: len=%d", len(d.bgCache))
	}
	if d.bgCacheKey != (bgCacheKey{w: 800, h: 600, style: 0, theme: 0}) {
		t.Fatalf("cache key = %+v", d.bgCacheKey)
	}
	want := append([]uint32(nil), c1.Pix...)

	// 第二次绘制走缓存：先往画布写入垃圾，再绘制应恢复成同样的背景
	c2 := ui.NewCanvas(800, 600)
	for i := range c2.Pix {
		c2.Pix[i] = 0xDEADBEEF
	}
	d.drawDesktopBackground(c2)
	if !reflect.DeepEqual(c2.Pix, want) {
		t.Fatal("cached background differs from fresh render")
	}

	// 换背景样式：缓存失效并重算
	d.background = 1
	c3 := ui.NewCanvas(800, 600)
	d.drawDesktopBackground(c3)
	if d.bgCacheKey.style != 1 {
		t.Fatalf("cache key style = %d, want 1", d.bgCacheKey.style)
	}
	if reflect.DeepEqual(c3.Pix, want) {
		t.Fatal("background cache was not invalidated after style change")
	}
	if !reflect.DeepEqual(c3.Pix, d.bgCache) {
		t.Fatal("recomputed background cache does not match canvas")
	}

	// 换主题（调色板）：缓存同样失效
	d.background = 0
	c4 := ui.NewCanvas(800, 600)
	d.drawDesktopBackground(c4)
	ui.ApplyPalette(ui.Palettes[2])
	d.theme = 2
	c5 := ui.NewCanvas(800, 600)
	d.drawDesktopBackground(c5)
	if d.bgCacheKey.theme != 2 {
		t.Fatalf("cache key theme = %d, want 2", d.bgCacheKey.theme)
	}
	if reflect.DeepEqual(c5.Pix, c4.Pix) {
		t.Fatal("background cache was not invalidated after palette change")
	}
	ui.ApplyPalette(ui.Palettes[0])
}
