package desktop

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"win95linux/internal/ui"
)

const (
	winXPSandboxScript = "/usr/bin/win95-winxp-sandbox"
	winXPSandboxPrefix = "/root/.winxp-sandbox"
	winXPSandboxLog    = "/var/log/win95-winxp-sandbox.log"
)

// winXPSandboxState mirrors the ASCII key=value lines printed by
// `win95-winxp-sandbox check`.
type winXPSandboxState struct {
	box64OK  bool
	wineOK   bool
	prefixOK bool
	langCN   bool
	sizeMB   int
}

func readWinXPSandboxState() winXPSandboxState {
	var st winXPSandboxState
	if _, err := os.Stat(winXPSandboxScript); err != nil {
		return st
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, winXPSandboxScript, "check").Output()
	if err != nil {
		return st
	}
	return parseWinXPSandboxState(string(out))
}

func parseWinXPSandboxState(out string) winXPSandboxState {
	var st winXPSandboxState
	for _, line := range strings.Split(out, "\n") {
		key, val, ok := strings.Cut(strings.TrimSpace(line), "=")
		if !ok {
			continue
		}
		switch key {
		case "box64":
			st.box64OK = val == "ok"
		case "wine_root":
			st.wineOK = val == "ok"
		case "prefix":
			st.prefixOK = val == "ok"
		case "lang":
			st.langCN = val == "zh-CN"
		case "size_mb":
			fmt.Sscanf(val, "%d", &st.sizeMB)
		}
	}
	return st
}

// WinXPSandboxApp 提供一个隔离的中文 Windows XP 风格环境（Box64 + x86_64
// Wine 11），并内置“打开现代浏览器”入口，使用本系统升级后的浏览器网络协议
// 栈（HTTP/2、TLS 1.2+、gzip/deflate/br/zstd）加载现代网页。
type WinXPSandboxApp struct {
	Base
	d   *Desktop
	win *Window

	status   string
	state    winXPSandboxState
	log      string
	busy     bool
	busyNote string
	lastTick time.Time

	btnSetup, btnDesktop, btnRun, btnBrowser, btnReset, btnCDrive, btnRefresh ui.Rect
}

func (d *Desktop) openWinXPSandbox() *WinXPSandboxApp {
	for _, w := range d.windows {
		if a, ok := w.App.(*WinXPSandboxApp); ok {
			a.refresh()
			d.bringToFront(w)
			return a
		}
	}
	a := &WinXPSandboxApp{d: d}
	a.refresh()
	a.win = d.Open(a)
	return a
}

func (a *WinXPSandboxApp) refresh() {
	if st, err := os.Stat(winXPSandboxScript); err != nil || st.IsDir() {
		a.state = winXPSandboxState{}
		a.status = "当前镜像缺少 Windows XP 沙盒组件（需要 v26.10 或更新）。"
		return
	}
	if !a.busy {
		a.state = readWinXPSandboxState()
		switch {
		case !a.state.box64OK || !a.state.wineOK:
			a.status = "尚未安装兼容运行时（Box64 + x86_64 Wine 11）。点击“安装/初始化”开始。"
		case !a.state.prefixOK:
			a.status = "运行时已就绪；中文隔离前缀 " + winXPSandboxPrefix + " 尚未初始化。"
		default:
			size := ""
			if a.state.sizeMB > 0 {
				size = fmt.Sprintf(" · 已用 %d MB", a.state.sizeMB)
			}
			lang := ""
			if a.state.langCN {
				lang = " · 简体中文区域"
			}
			a.status = "Windows XP 沙盒已就绪：隔离前缀 " + winXPSandboxPrefix + lang + size
		}
	}
	lines := tailTextLines(winXPSandboxLog, 40)
	a.log = strings.Join(lines, "\n")
}

func (a *WinXPSandboxApp) Title() string {
	return "Windows XP 沙盒 - 中文版 x86 Box 模拟环境"
}
func (a *WinXPSandboxApp) Icon() ui.IconKind       { return ui.IcoWine }
func (a *WinXPSandboxApp) DefaultSize() (int, int) { return 760, 500 }
func (a *WinXPSandboxApp) MinSize() (int, int)     { return 680, 440 }
func (a *WinXPSandboxApp) Resizable() bool         { return true }

func (a *WinXPSandboxApp) Menus(d *Desktop, w *Window) []Menu {
	return []Menu{
		{Label: "文件(F)", Items: []MenuItem{
			{Label: "运行 Windows 程序…", Enabled: true, Action: func() { a.runDialog(d) }},
			{Label: "打开沙盒 C: 盘", Enabled: true, Action: func() { a.openCDrive(d) }},
			{Separator: true},
			{Label: "关闭(X)", Enabled: true, Action: func() { d.CloseWindow(w) }},
		}},
		{Label: "沙盒(S)", Items: []MenuItem{
			{Label: "安装/初始化沙盒", Enabled: true, Action: func() { a.setupDialog(d) }},
			{Label: "打开 XP 桌面", Enabled: true, Action: func() { a.launchDesktop(d) }},
			{Separator: true},
			{Label: "打开现代浏览器", Enabled: true, Action: func() { a.openModernBrowser(d, "") }},
			{Label: "打开网址…", Enabled: true, Action: func() { a.openURLDialog(d) }},
			{Separator: true},
			{Label: "重置沙盒…", Enabled: true, Action: func() { a.resetDialog(d) }},
			{Label: "刷新状态(F5)", Enabled: true, Action: func() { a.refresh(); d.Invalidate() }},
		}},
		{Label: "帮助(H)", Items: []MenuItem{
			{Label: "关于 Windows XP 沙盒", Enabled: true, Action: func() {
				d.MessageBox("关于 Windows XP 沙盒",
					"Windows XP 沙盒（中文版）是构建在 Box64（x86 Box 模拟）与\n"+
						"独立 x86_64 Wine 11 之上的隔离中文 Windows 环境，\n"+
						"不是完整虚拟机，也没有真正的 Windows XP 内核。\n\n"+
						"· 独立的 WINEPREFIX：/root/.winxp-sandbox\n"+
						"  与微信、Windows 11 沙盒前缀完全隔离；\n"+
						"· 初始化时自动配置简体中文区域（CHS、yyyy-M-d、¥）；\n"+
						"· 可运行多数 Win32/Win64 程序；\n"+
						"· Wine 自带 IE 内核过旧，无法加载现代网页；请用\n"+
						"  “打开现代浏览器”，它使用本系统升级后的浏览器协议栈\n"+
						"  （HTTP/2、TLS 1.2+、gzip/deflate/br/zstd、现代 UA）。\n\n"+
						"XP 桌面由 Wine explorer 虚拟桌面提供（1024×768）。",
					IconInfo, []string{"确定"}, nil)
			}},
		}},
	}
}

func (a *WinXPSandboxApp) readyForRun() bool {
	return a.state.box64OK && a.state.wineOK && a.state.prefixOK
}

func (a *WinXPSandboxApp) setupDialog(d *Desktop) {
	if a.busy {
		d.MessageBox("Windows XP 沙盒", "安装/初始化任务正在进行，请等待完成。", IconInfo, []string{"确定"}, nil)
		return
	}
	if _, err := os.Stat(winXPSandboxScript); err != nil {
		d.MessageBox("Windows XP 沙盒", "当前镜像缺少沙盒组件（需要 v26.10 或更新）。", IconError, []string{"确定"}, nil)
		return
	}
	a.refresh()
	if a.readyForRun() {
		d.MessageBox("Windows XP 沙盒", "沙盒已经初始化。\n\n"+a.status, IconInfo, []string{"确定"}, nil)
		return
	}
	d.MessageBox("Windows XP 沙盒",
		"将在这台 Linux 电脑上准备一个隔离的中文 Windows 环境：\n\n"+
			"· 安装 Box64 + 独立 x86_64 Wine 11 运行时\n"+
			"  （首次约 3 GB；若微信 Wine 版或 Win11 沙盒已装过则直接复用）；\n"+
			"· 创建独立前缀 "+winXPSandboxPrefix+"，\n"+
			"  并配置简体中文区域设置；\n"+
			"· 完成后可打开 XP 桌面、运行 .exe，或打开现代浏览器。\n\n"+
			"注意：沙盒基于 Box64 + Wine 兼容层，不是完整虚拟机，\n"+
			"没有真正的 Windows XP 内核；Wine 自带 IE 无法加载现代网页，\n"+
			"现代网页请用“打开现代浏览器”。\n\n"+
			"安装期间桌面仍可使用，进度见“安装进度”窗口。是否继续？",
		IconQuestion, []string{"开始", "取消"}, func(i int) {
			if i == 0 {
				a.startSetup(d)
			}
		})
}

func (a *WinXPSandboxApp) startSetup(d *Desktop) {
	a.busy = true
	a.busyNote = "正在安装运行时并初始化 Windows XP 沙盒，日志实时显示在下方。"
	d.Invalidate()
	d.openInstallStatus("Windows XP 沙盒")
	cmd := exec.Command(winXPSandboxScript, "setup")
	cmd.Dir = "/"
	cmd.Env = []string{
		"PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
		"HOME=/root",
		"WIN95_INSTALL_JOB=winxp-sandbox",
	}
	if err := cmd.Start(); err != nil {
		a.busy = false
		a.busyNote = ""
		d.MessageBox("Windows XP 沙盒", "无法启动安装任务：\n"+err.Error(), IconError, []string{"确定"}, nil)
		return
	}
	d.Notify("Windows XP 沙盒", "正在安装运行时并初始化沙盒，进度见“安装进度”窗口。")
	go func() {
		err := cmd.Wait()
		d.Post(func() {
			a.busy = false
			a.busyNote = ""
			a.refresh()
			if err != nil {
				a.status = "安装失败（" + err.Error() + "）。详见 " + winXPSandboxLog
			} else {
				d.Notify("Windows XP 沙盒", "沙盒已就绪，可以打开 XP 桌面、运行程序或打开现代浏览器。")
			}
			d.Invalidate()
		})
	}()
}

func (a *WinXPSandboxApp) launchDesktop(d *Desktop) {
	if a.busy {
		return
	}
	a.refresh()
	if !a.readyForRun() {
		d.MessageBox("Windows XP 沙盒", "沙盒尚未初始化。\n\n请先点击“安装/初始化”。", IconWarning, []string{"确定"}, nil)
		return
	}
	px := d.x11ProxyWindow("", nil)
	if px == nil {
		return
	}
	if px.win != nil {
		d.bringToFront(px.win)
		d.maximizeWindow(px.win)
	}
	px.launchArgv([]string{winXPSandboxScript, "desktop"})
	d.Notify("Windows XP 沙盒", "正在 X11 代理窗口中打开 XP 沙盒桌面。")
}

// openModernBrowser 使用本系统内置的现代浏览器打开网页；该浏览器使用
// browser_net.go 中升级后的协议栈（HTTP/2、TLS 1.2+、br/zstd 解压等）。
func (a *WinXPSandboxApp) openModernBrowser(d *Desktop, url string) {
	if url == "" {
		url = "https://www.bing.com/"
	}
	d.openBrowser(url)
	d.Notify("Windows XP 沙盒", "已打开现代浏览器（支持 HTTP/2 与 brotli/zstd 压缩网页）。")
}

func (a *WinXPSandboxApp) openURLDialog(d *Desktop) {
	d.InputBox("Windows XP 沙盒 - 打开网址", "输入要打开的网址（支持 https:// 与 data: 页面）：", "https://", func(v string, ok bool) {
		if !ok {
			return
		}
		v = strings.TrimSpace(v)
		if v == "" {
			return
		}
		a.openModernBrowser(d, v)
	})
}

func (a *WinXPSandboxApp) runDialog(d *Desktop) {
	if a.busy {
		return
	}
	a.refresh()
	if !a.readyForRun() {
		d.MessageBox("Windows XP 沙盒", "沙盒尚未初始化。\n\n请先点击“安装/初始化”。", IconWarning, []string{"确定"}, nil)
		return
	}
	d.FileDialog(FileOpen, d.homeDir(), "", func(path string, ok bool) {
		if ok && path != "" {
			a.runProgram(d, path)
		}
	})
}

func (a *WinXPSandboxApp) runProgram(d *Desktop, path string) {
	px := d.x11ProxyWindow("", nil)
	if px == nil {
		return
	}
	if px.win != nil {
		d.bringToFront(px.win)
		d.maximizeWindow(px.win)
	}
	px.launchArgv([]string{winXPSandboxScript, "run", path})
}

func (a *WinXPSandboxApp) resetDialog(d *Desktop) {
	if a.busy {
		d.MessageBox("Windows XP 沙盒", "安装/初始化任务正在进行，请等待完成。", IconInfo, []string{"确定"}, nil)
		return
	}
	if _, err := os.Stat(winXPSandboxPrefix); err != nil {
		d.MessageBox("Windows XP 沙盒", "沙盒前缀还不存在，无需重置。", IconInfo, []string{"确定"}, nil)
		return
	}
	d.MessageBox("重置 Windows XP 沙盒",
		"将删除沙盒前缀 "+winXPSandboxPrefix+" 的全部内容：\n"+
			"沙盒里安装的 Windows 程序和文件都会丢失。\n\n"+
			"Box64 / Wine 11 运行时、微信与 Windows 11 沙盒不受影响。\n\n"+
			"确定要重置吗？",
		IconWarning, []string{"重置", "取消"}, func(i int) {
			if i != 0 {
				return
			}
			d.MessageBox("重置 Windows XP 沙盒",
				"再次确认：删除后无法恢复。\n\n仍然要重置沙盒吗？",
				IconWarning, []string{"删除沙盒", "取消"}, func(j int) {
					if j == 0 {
						a.startReset(d)
					}
				})
		})
}

func (a *WinXPSandboxApp) startReset(d *Desktop) {
	a.busy = true
	a.busyNote = "正在删除 Windows XP 沙盒前缀…"
	d.Invalidate()
	cmd := exec.Command(winXPSandboxScript, "reset")
	cmd.Dir = "/"
	cmd.Env = []string{
		"PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
		"HOME=/root",
	}
	if err := cmd.Start(); err != nil {
		a.busy = false
		a.busyNote = ""
		d.MessageBox("Windows XP 沙盒", "无法启动重置任务：\n"+err.Error(), IconError, []string{"确定"}, nil)
		return
	}
	go func() {
		err := cmd.Wait()
		d.Post(func() {
			a.busy = false
			a.busyNote = ""
			a.refresh()
			if err != nil {
				a.status = "重置失败：" + err.Error()
			} else {
				d.Notify("Windows XP 沙盒", "沙盒已重置，下次使用前需要重新初始化。")
			}
			d.Invalidate()
		})
	}()
}

func (a *WinXPSandboxApp) openCDrive(d *Desktop) {
	dir := filepath.Join(winXPSandboxPrefix, "drive_c")
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		d.MessageBox("Windows XP 沙盒", "沙盒 C: 盘还不存在。\n\n请先运行“安装/初始化”。", IconWarning, []string{"确定"}, nil)
		return
	}
	d.openFiles(dir)
}

func (a *WinXPSandboxApp) Key(d *Desktop, w *Window, ev KeyEvent) bool {
	switch ev.Name {
	case "Esc":
		d.CloseWindow(w)
		return true
	case "F5":
		a.refresh()
		d.Invalidate()
		return true
	}
	return false
}

func (a *WinXPSandboxApp) Mouse(d *Desktop, w *Window, client ui.Rect, ev MouseEvent) {
	if ev.Kind != MouseDown || ev.Button != 1 {
		return
	}
	switch {
	case a.btnSetup.Contains(ev.X, ev.Y):
		a.setupDialog(d)
	case a.btnDesktop.Contains(ev.X, ev.Y):
		a.launchDesktop(d)
	case a.btnRun.Contains(ev.X, ev.Y):
		a.runDialog(d)
	case a.btnBrowser.Contains(ev.X, ev.Y):
		a.openModernBrowser(d, "")
	case a.btnReset.Contains(ev.X, ev.Y):
		a.resetDialog(d)
	case a.btnCDrive.Contains(ev.X, ev.Y):
		a.openCDrive(d)
	case a.btnRefresh.Contains(ev.X, ev.Y):
		a.refresh()
		d.Invalidate()
	}
}

func (a *WinXPSandboxApp) Tick(d *Desktop, w *Window, now time.Time) {
	if now.Sub(a.lastTick) < 3*time.Second {
		return
	}
	a.lastTick = now
	oldStatus, oldLog, oldBusy := a.status, a.log, a.busy
	a.refresh()
	if a.status != oldStatus || a.log != oldLog || a.busy != oldBusy {
		d.Invalidate()
	}
}

func (a *WinXPSandboxApp) Paint(d *Desktop, w *Window, c *ui.Canvas, r ui.Rect) {
	c.FillRect(r, ui.ColFace)
	f := ui.DefaultFont()
	header := ui.Rect{r.X, r.Y, r.W, 52}
	ready := a.readyForRun()
	top, bottom := uint32(0x7A4A00), uint32(0xA06400)
	if ready {
		top, bottom = 0x0B3D91, 0x2E6BC4
	}
	c.TitleBar(header, top, bottom)
	ui.DrawIcon32(c, ui.IcoWine, header.X+12, header.Y+10, false)
	f.TextBold(c, header.X+56, header.Y+8, "Windows XP 沙盒（中文版）", ui.ColWhite)
	state := "未初始化"
	if ready {
		state = "已就绪"
		if a.state.sizeMB > 0 {
			state = fmt.Sprintf("已就绪 · %d MB", a.state.sizeMB)
		}
	} else if a.state.box64OK && a.state.wineOK {
		state = "运行时已就绪，前缀未初始化"
	}
	if a.busy {
		state = "正在处理…"
	}
	f.Text(c, header.X+56, header.Y+28, state+" · 简体中文 · x86 Box（Box64）+ Wine 11 x64", 0xD6E4FF)

	y := header.Bottom() + 12
	statusBox := ui.Rect{r.X + 12, y, r.W - 24, 44}
	c.FillRect(statusBox, 0xFFFFFF)
	c.Sunken(statusBox)
	f.TextClip(c, statusBox.X+8, statusBox.Y+6, statusBox.W-16, a.status, ui.ColText)
	if a.busyNote != "" {
		f.TextClip(c, statusBox.X+8, statusBox.Y+24, statusBox.W-16, a.busyNote, ui.ColTextDis)
	}

	y = statusBox.Bottom() + 10
	bw, gap := 96, 6
	a.btnSetup = ui.Rect{r.X + 12, y, bw, 28}
	a.btnDesktop = ui.Rect{a.btnSetup.Right() + gap, y, bw, 28}
	a.btnRun = ui.Rect{a.btnDesktop.Right() + gap, y, bw, 28}
	a.btnBrowser = ui.Rect{a.btnRun.Right() + gap, y, bw, 28}
	a.btnReset = ui.Rect{a.btnBrowser.Right() + gap, y, bw, 28}
	a.btnCDrive = ui.Rect{a.btnReset.Right() + gap, y, bw, 28}
	a.btnRefresh = ui.Rect{a.btnCDrive.Right() + gap, y, bw, 28}
	ui.Button(c, a.btnSetup, "安装/初始化", a.busy, !a.busy)
	ui.Button(c, a.btnDesktop, "XP 桌面", false, ready && !a.busy)
	ui.Button(c, a.btnRun, "运行 EXE…", false, ready && !a.busy)
	ui.Button(c, a.btnBrowser, "现代浏览器", false, !a.busy)
	ui.Button(c, a.btnReset, "重置沙盒", false, !a.busy)
	ui.Button(c, a.btnCDrive, "打开 C: 盘", false, true)
	ui.Button(c, a.btnRefresh, "刷新", false, true)

	y = a.btnSetup.Bottom() + 12
	logBox := ui.Rect{r.X + 12, y, r.W - 24, r.Bottom() - y - 62}
	c.FillRect(logBox, 0x101010)
	c.Sunken(logBox)
	if a.log == "" {
		f.Text(c, logBox.X+8, logBox.Y+8, "沙盒安装与运行日志会显示在这里。", 0x9A9A9A)
	} else {
		lines := strings.Split(strings.TrimRight(a.log, "\n"), "\n")
		maxLines := (logBox.H - 10) / 16
		start := len(lines) - maxLines
		if start < 0 {
			start = 0
		}
		for i := 0; i < maxLines && start+i < len(lines); i++ {
			f.TextClip(c, logBox.X+8, logBox.Y+6+i*16, logBox.W-16, lines[start+i], 0xD0D0D0)
		}
	}
	notes := "提示：Box64（x86 Box 模拟）+ Wine 11 兼容层，并非完整虚拟机；前缀位于 " + winXPSandboxPrefix + "。"
	f.TextClip(c, r.X+12, r.Bottom()-38, r.W-24, notes, ui.ColTextDis)
	f.TextClip(c, r.X+12, r.Bottom()-20, r.W-24, "Wine 自带 IE 无法加载现代网页；“现代浏览器”使用本系统升级后的协议栈（HTTP/2 · TLS 1.2+ · br/zstd）。", ui.ColTextDis)
}
