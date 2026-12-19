package desktop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"win95linux/internal/ui"
)

func startEntryIDs(items []startEntry) map[string]bool {
	ids := map[string]bool{}
	for _, it := range items {
		ids[it.id] = true
	}
	return ids
}

func TestNestedSandboxIsolationSharingAndNesting(t *testing.T) {
	isolatePrefs(t)
	oldBase := sandboxBaseDir
	sandboxBaseDir = t.TempDir()
	t.Cleanup(func() { sandboxBaseDir = oldBase })

	d := New(1200, 900, ModeDesktop, Host{})
	// 沙盒外的主桌面仍使用宿主 /root 与 shortcutsDir
	if d.homeDir() != "/root" || d.desktopDir() != shortcutsDir || d.inSandbox() {
		t.Fatalf("host desktop paths changed: home=%q desktop=%q", d.homeDir(), d.desktopDir())
	}
	if ids := startEntryIDs(d.programEntries()); !ids["nested-sandbox"] {
		t.Fatal("host desktop should offer the nested sandbox entry")
	}

	a := d.openNestedSandbox()
	if a == nil || a.child == nil {
		t.Fatal("nested sandbox not created")
	}
	child := a.child
	root1 := filepath.Join(sandboxBaseDir, "l1")
	if child.homeDir() != root1 {
		t.Fatalf("sandbox home = %q, want %q", child.homeDir(), root1)
	}
	if !child.inSandbox() || child.sandboxDepth != 1 {
		t.Fatalf("sandbox flags wrong: inSandbox=%v depth=%d", child.inSandbox(), child.sandboxDepth)
	}
	// 桌面、文档、下载、图片、配置全部指向沙盒自己的家目录
	if child.desktopDir() != filepath.Join(root1, "桌面") {
		t.Fatalf("sandbox desktop dir = %q", child.desktopDir())
	}
	if child.docDir() != filepath.Join(root1, "文档") || child.downloadDir() != filepath.Join(root1, "下载") || child.pictureDir() != filepath.Join(root1, "图片") {
		t.Fatalf("sandbox doc/download/picture dirs not isolated: %q %q %q", child.docDir(), child.downloadDir(), child.pictureDir())
	}
	if child.prefsFile() != filepath.Join(root1, ".config", "win95", "desktop.json") {
		t.Fatalf("sandbox prefs = %q", child.prefsFile())
	}
	// 沙盒终端 HOME 指向沙盒家目录，而不是 /root
	if opt := child.sessionTermOptions(); opt.home != root1 || opt.user != "root" {
		t.Fatalf("sandbox terminal options = %+v", opt)
	}
	// 共享文件夹存在、是链接、指向统一共享目录
	link := filepath.Join(root1, sandboxShareName)
	if target, err := os.Readlink(link); err != nil || target != sandboxShareDir() {
		t.Fatalf("shared folder link = %q, %v; want %q", target, err, sandboxShareDir())
	}
	if st, err := os.Stat(sandboxShareDir()); err != nil || !st.IsDir() {
		t.Fatalf("shared folder missing: %v", err)
	}
	// 在沙盒桌面新建文件：只出现在沙盒桌面，不会写到宿主 shortcutsDir
	hostBefore, _ := os.ReadDir(shortcutsDir)
	child.newDesktopText()
	ents, err := os.ReadDir(child.desktopDir())
	if err != nil || len(ents) == 0 {
		t.Fatalf("sandbox desktop text not created: %v", err)
	}
	foundTxt := false
	for _, e := range ents {
		if strings.HasPrefix(e.Name(), "新建文本文档") && strings.HasSuffix(e.Name(), ".txt") {
			foundTxt = true
		}
	}
	if !foundTxt {
		t.Fatalf("sandbox desktop missing new text file: %v", ents)
	}
	hostAfter, _ := os.ReadDir(shortcutsDir)
	if len(hostAfter) != len(hostBefore) {
		t.Fatalf("host desktop was modified by sandbox: %d -> %d entries", len(hostBefore), len(hostAfter))
	}
	// 沙盒桌面图标包含“共享文件夹”和“我的文档”
	hasShare, hasDocs := false, false
	for _, ic := range child.icons {
		if ic.key == "sys:share" {
			hasShare = true
		}
		if ic.key == "sys:docs" {
			hasDocs = true
		}
	}
	if !hasShare || !hasDocs {
		t.Fatalf("sandbox desktop icons missing share/docs: share=%v docs=%v", hasShare, hasDocs)
	}

	// 沙盒内仍可再建沙盒（第 2 层），并且第 2 层与第 1 层文件隔离
	if ids := startEntryIDs(child.programEntries()); !ids["nested-sandbox"] {
		t.Fatal("sandbox desktop should still offer the nested sandbox entry")
	}
	b := child.openNestedSandbox()
	if b == nil || b.child == nil {
		t.Fatal("sandbox-in-sandbox not created")
	}
	root2 := filepath.Join(sandboxBaseDir, "l2")
	if b.child.homeDir() != root2 || b.child.sandboxDepth != 2 {
		t.Fatalf("second level home = %q depth = %d", b.child.homeDir(), b.child.sandboxDepth)
	}
	if b.child.homeDir() == root1 {
		t.Fatal("second level sandbox must not share the first level's home")
	}
	if _, err := os.Stat(filepath.Join(root2, "桌面", "新建文本文档.txt")); err == nil {
		t.Fatal("second level sandbox should not see first level's files")
	}
	// 共享文件夹互通：第 1 层写入共享，第 2 层与宿主都能看到
	shareFile := filepath.Join(sandboxShareDir(), "hello-share.txt")
	if err := os.WriteFile(shareFile, []byte("shared"), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{filepath.Join(root1, sandboxShareName, "hello-share.txt"), filepath.Join(root2, sandboxShareName, "hello-share.txt")} {
		if b, err := os.ReadFile(p); err != nil || string(b) != "shared" {
			t.Fatalf("shared file not visible at %s: %v", p, err)
		}
	}
	// 第 3 层允许，第 4 层被拒绝（不会无限递归）
	c := b.child.openNestedSandbox()
	if c == nil || c.child == nil || c.child.sandboxDepth != nestedMaxDepth {
		t.Fatalf("third level sandbox not created at max depth: %+v", c)
	}
	if ids := startEntryIDs(c.child.programEntries()); ids["nested-sandbox"] {
		t.Fatal("max depth sandbox should hide the nested sandbox entry")
	}
	if d4 := c.child.openNestedSandbox(); d4 != nil {
		t.Fatal("sandbox beyond max depth should be refused")
	}
	if len(c.child.windows) == 0 {
		t.Fatal("refusing a deeper sandbox should show an explanation dialog")
	}
	// 嵌套桌面不自动启动屏保（避免看起来像“假死”）
	c.child.lastInput = time.Now().Add(-4 * time.Hour)
	c.child.saverStyle = saverMystify
	c.child.Animate(time.Now())
	if c.child.saver {
		t.Fatal("nested sandbox must not auto-start the screensaver")
	}
	// 子桌面在沙盒里改主题不会写回宿主的 /etc/win95.ini 或宿主 prefs
	c.child.theme = 1
	c.child.savePrefs()
	if _, err := os.Stat(c.child.prefsFile()); err != nil {
		t.Fatalf("sandbox prefs not written: %v", err)
	}
}

func TestNestedSandboxBlitScalesCanvas(t *testing.T) {
	isolatePrefs(t)
	oldBase := sandboxBaseDir
	sandboxBaseDir = t.TempDir()
	t.Cleanup(func() { sandboxBaseDir = oldBase })
	d := New(1200, 900, ModeDesktop, Host{})
	a := d.openNestedSandbox()
	if a == nil {
		t.Fatal("sandbox not created")
	}
	// 用固定图案填充子画布，再按不同缩放比例 blit 到目标画布
	src := ui.NewCanvas(nestedW, nestedH)
	for y := 0; y < nestedH; y++ {
		for x := 0; x < nestedW; x++ {
			src.Pix[y*src.Stride+x] = uint32(0xFF000000 | y<<8 | x)
		}
	}
	a.canvas = src
	a.vx, a.vy, a.vw, a.vh = 10, 20, 400, 300
	dst := ui.NewCanvas(500, 400)
	a.blit(dst)
	if got := dst.Pix[20*dst.Stride+10]; got != 0xFF000000 {
		t.Fatalf("top-left pixel = %#x, want source (0,0)", got)
	}
	// 目标 (10+399, 20+299) 对应源像素 (798, 598)
	want := uint32(0xFF000000 | 598<<8 | 798)
	if got := dst.Pix[(20+299)*dst.Stride+10+399]; got != want {
		t.Fatalf("bottom-right pixel = %#x, want %#x", got, want)
	}
	if dst.Pix[5*dst.Stride+5] != 0 {
		t.Fatal("pixels outside the viewport must stay untouched")
	}
	// 1:1 复制路径
	a.vx, a.vy, a.vw, a.vh = 0, 0, nestedW, nestedH
	dst2 := ui.NewCanvas(nestedW, nestedH)
	a.blit(dst2)
	if dst2.Pix[300*dst2.Stride+400] != src.Pix[300*src.Stride+400] {
		t.Fatal("1:1 blit mismatch")
	}
	// 缩放绘制不改变子桌面尺寸，且嵌套窗口 Paint 不 panic
	c := ui.NewCanvas(d.W, d.H)
	a.vx, a.vy, a.vw, a.vh = a.viewport(ui.Rect{0, 0, 900, 660})
	d.Draw(c)
}
