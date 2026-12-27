package desktop

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// MC龙之崛起 v0.8 集成（Windows 95 Linux 26.10 起）。
//
// 游戏本体是 Electron（glibc）程序，源码随仓库放在 game-v0.8/ 目录，Linux ARM64
// 成品由维护者另行上传 Release。桌面的「游戏 → MC龙之崛起」入口通过
// /usr/bin/win95-mc-dragon 在 X11 嵌套代理里启动它：脚本负责自动解压安装包、
// 准备 Arch Linux ARM（glibc）子系统与 Electron 依赖，再以软件渲染运行游戏。
const (
	mcGameName        = "MC龙之崛起"
	mcGameVersion     = "v0.8"
	mcGameLauncher    = "win95-mc-dragon"
	mcGameLinuxBinary = "mc-dragon-rising"
)

// mcGameDirs 是 Linux ARM64 版 MC龙之崛起 解压后可能所在的目录（按优先级）。
// 测试可以临时替换。
var mcGameDirs = []string{
	"/opt/game-v0.8",
	"/root/游戏/game-v0.8",
	"/root/下载/game-v0.8",
	"/root/桌面/game-v0.8",
	"/root/game-v0.8",
}

// mcGameTarballDirs 是查找安装包 MC龙之崛起-v0.8-Linux-arm64.tar.gz 的目录。
var mcGameTarballDirs = []string{
	"/root/下载",
	"/root/桌面",
	"/root/共享",
	"/opt",
}

// mcGameValidDir 判断 dir 是否是一份完整可运行的 Linux ARM64 游戏目录。
func mcGameValidDir(dir string) bool {
	if dir == "" {
		return false
	}
	st, err := os.Stat(filepath.Join(dir, "resources", "app", "index.html"))
	if err != nil || st.IsDir() {
		return false
	}
	for _, name := range []string{mcGameLinuxBinary, "启动MC龙之崛起.sh"} {
		if st, err := os.Stat(filepath.Join(dir, name)); err == nil && !st.IsDir() {
			return true
		}
	}
	return false
}

// mcGameFindDir 返回第一个已解压的游戏目录；未找到时返回空字符串。
func mcGameFindDir() string {
	for _, dir := range mcGameDirs {
		if mcGameValidDir(dir) {
			return dir
		}
	}
	return ""
}

// mcGameFindTarball 在下载/桌面/共享目录中查找 Linux ARM64 安装包。
func mcGameFindTarball() string {
	var found []string
	for _, dir := range mcGameTarballDirs {
		ents, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, e := range ents {
			if e.IsDir() {
				continue
			}
			name := strings.ToLower(e.Name())
			if strings.HasSuffix(name, ".tar.gz") &&
				strings.Contains(name, "v0.8") &&
				strings.Contains(name, "linux") &&
				strings.Contains(name, "arm64") {
				found = append(found, filepath.Join(dir, e.Name()))
			}
		}
	}
	if len(found) == 0 {
		return ""
	}
	sort.Strings(found)
	return found[0]
}

// mcGameMenuDesc 返回游戏菜单里显示的状态说明。
func mcGameMenuDesc() string {
	if mcGameFindDir() != "" {
		return "已检测到 v0.8 · 双击通过 X11 代理启动"
	}
	if mcGameFindTarball() != "" {
		return "发现 v0.8 安装包 · 双击自动解压并启动"
	}
	return "v0.8 跨平台 3D 经营沙盒 · 未安装（双击查看安装方法）"
}

// openMCGame 是「游戏 → MC龙之崛起」的入口。它只负责检测安装状态、给出指引并
// 打开 X11 嵌套代理窗口；真正的解压、依赖安装与启动由 win95-mc-dragon 完成。
func (d *Desktop) openMCGame() {
	if mcGameFindDir() == "" && mcGameFindTarball() == "" {
		d.MessageBox(mcGameName,
			"未检测到 MC龙之崛起 v0.8（Linux ARM64 版）。\n\n"+
				"安装方法：\n"+
				"1. 把 MC龙之崛起-v0.8-Linux-arm64.tar.gz 下载到 /root/下载；\n"+
				"2. 再次双击本入口，会自动解压到 /opt/game-v0.8 并启动；\n"+
				"   也可以手动解压到 /opt/game-v0.8。\n\n"+
				"首次运行需要 Arch Linux ARM（glibc）子系统（约 800MB）与\n"+
				"X11 嵌套代理组件，会自动下载安装。",
			IconInfo, []string{"打开下载文件夹", "确定"}, func(i int) {
				if i == 0 {
					d.openFiles("/root/下载")
				}
			})
		return
	}
	if _, err := os.Stat("/usr/bin/" + mcGameLauncher); err != nil {
		d.MessageBox(mcGameName,
			"当前系统缺少启动组件 /usr/bin/"+mcGameLauncher+"（需要 v26.10 或更新）。",
			IconError, []string{"确定"}, nil)
		return
	}
	d.openInstallStatus(mcGameName)
	d.openX11ProxyArgs(mcGameLauncher, nil)
	d.Notify(mcGameName, "正在准备 MC龙之崛起 v0.8，首次运行会自动安装 glibc 子系统与依赖。")
}
