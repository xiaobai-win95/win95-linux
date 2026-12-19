package desktop

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// Nested sandbox filesystem layout (v26.9):
//
//	/root/.win95-sandbox/共享          主桌面与所有沙盒层级共用的“共享文件夹”
//	/root/.win95-sandbox/l1            第 1 层沙盒的独立家目录
//	/root/.win95-sandbox/l2            第 2 层沙盒（沙盒里再建的沙盒）的独立家目录
//	/root/.win95-sandbox/l3            第 3 层沙盒的独立家目录
//
// 每个沙盒桌面只把自己的家目录当作“我的文档/桌面/下载/图片”，默认不再读写主桌面的
// /root；只有“共享文件夹”是显式互通的。sandboxBaseDir 是变量，便于测试时指向临时目录。
var sandboxBaseDir = "/root/.win95-sandbox"

const (
	sandboxShareName = "共享"
	nestedMaxDepth   = 3
)

func sandboxShareDir() string { return filepath.Join(sandboxBaseDir, sandboxShareName) }

// sandboxHomeDir returns the isolated home directory for the given nesting depth.
func sandboxHomeDir(depth int) string {
	if depth < 1 {
		depth = 1
	}
	if depth > nestedMaxDepth {
		depth = nestedMaxDepth
	}
	return filepath.Join(sandboxBaseDir, fmt.Sprintf("l%d", depth))
}

// ensureSandboxHome prepares an isolated home for a sandbox desktop. It only
// copies small seed files (sample documents and .desktop shortcuts) the first
// time; afterwards the sandbox keeps its own copies, so editing or deleting
// them inside the sandbox never touches the host desktop.
func ensureSandboxHome(depth int) string {
	root := sandboxHomeDir(depth)
	share := sandboxShareDir()
	_ = os.MkdirAll(share, 0o755)
	_ = os.MkdirAll(filepath.Join(root, ".config", "win95"), 0o755)
	for _, sub := range []string{"桌面", "文档", "下载", "图片"} {
		_ = os.MkdirAll(filepath.Join(root, sub), 0o755)
	}
	// 共享文件夹：家目录里的快捷入口（符号链接，指向真正的共享目录）
	link := filepath.Join(root, sandboxShareName)
	if _, err := os.Lstat(link); os.IsNotExist(err) {
		_ = os.Symlink(share, link)
	}
	readme := filepath.Join(share, "共享说明.txt")
	if _, err := os.Stat(readme); os.IsNotExist(err) {
		_ = os.WriteFile(readme, []byte(
			"这是主桌面与沙盒共用的“共享文件夹”。\n\n"+
				"· 把文件拖进来，主桌面和每一层沙盒都能看到；\n"+
				"· 沙盒自己的桌面、文档、下载都在各自独立的家目录里，不会影响主桌面；\n"+
				"· 沙盒窗口菜单“打开沙盒共享文件夹”或沙盒桌面上的“共享文件夹”图标都可以打开这里。\n"), 0o644)
	}
	// 示例文档：只复制主桌面里已有的，不覆盖沙盒自己的文件
	for _, name := range []string{"欢迎使用.txt", "工作计划.txt", "会议记录.txt"} {
		src := filepath.Join("/root", "文档", name)
		dst := filepath.Join(root, "文档", name)
		if _, err := os.Stat(dst); err == nil {
			continue
		}
		if b, err := os.ReadFile(src); err == nil {
			_ = os.WriteFile(dst, b, 0o644)
		}
	}
	// 桌面快捷方式：复制 .desktop 文件本身（不是符号链接），沙盒里删改不影响主桌面
	if ents, err := os.ReadDir(shortcutsDir); err == nil {
		for _, e := range ents {
			if e.IsDir() || !strings.HasSuffix(strings.ToLower(e.Name()), ".desktop") {
				continue
			}
			dst := filepath.Join(root, "桌面", e.Name())
			if _, err := os.Stat(dst); err == nil {
				continue
			}
			if b, err := os.ReadFile(filepath.Join(shortcutsDir, e.Name())); err == nil {
				_ = os.WriteFile(dst, b, 0o644)
			}
		}
	}
	return root
}

// homeDir returns the home directory this desktop should treat as "mine".
// Sandbox desktops get their own isolated directory; the host desktop keeps
// using /root (normal login users still get /home/<user> in the terminal via
// sessionTermOptions).
func (d *Desktop) homeDir() string {
	if d != nil && d.sandboxRoot != "" {
		return d.sandboxRoot
	}
	return "/root"
}

func (d *Desktop) homePath(elem ...string) string {
	return filepath.Join(append([]string{d.homeDir()}, elem...)...)
}

func (d *Desktop) docDir() string      { return d.homePath("文档") }
func (d *Desktop) downloadDir() string { return d.homePath("下载") }
func (d *Desktop) pictureDir() string  { return d.homePath("图片") }

// desktopDir returns the folder backing the desktop icons. Host tests override
// shortcutsDir; sandbox desktops always use their own 桌面 directory.
func (d *Desktop) desktopDir() string {
	if d != nil && d.sandboxRoot != "" {
		return filepath.Join(d.sandboxRoot, "桌面")
	}
	return shortcutsDir
}

// prefsFile returns the desktop preference file for this desktop. Sandbox
// desktops keep their own settings (theme, wallpaper, ...) so changing them
// inside the sandbox does not overwrite the host preferences.
func (d *Desktop) prefsFile() string {
	if d != nil && d.sandboxRoot != "" {
		return filepath.Join(d.sandboxRoot, ".config", "win95", "desktop.json")
	}
	return prefsPath
}

func (d *Desktop) inSandbox() bool { return d != nil && d.sandboxRoot != "" }
