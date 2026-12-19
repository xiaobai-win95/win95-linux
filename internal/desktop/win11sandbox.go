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
	win11SandboxScript = "/usr/bin/win95-win11-sandbox"
	win11SandboxPrefix = "/root/.win11-sandbox"
	win11SandboxLog    = "/var/log/win95-win11-sandbox.log"
)

// win11SandboxState mirrors the ASCII key=value lines printed by
// `win95-win11-sandbox check`.
type win11SandboxState struct {
	box64OK  bool
	wineOK   bool
	prefixOK bool
	sizeMB   int
}

func readWin11SandboxState() win11SandboxState {
	var st win11SandboxState
	if _, err := os.Stat(win11SandboxScript); err != nil {
		return st
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, win11SandboxScript, "check").Output()
	if err != nil {
		return st
	}
	for _, line := range strings.Split(string(out), "\n") {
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
		case "size_mb":
			fmt.Sscanf(val, "%d", &st.sizeMB)
		}
	}
	return st
}

type Win11SandboxApp struct {
	Base
	d   *Desktop
	win *Window

	status   string
	state    win11SandboxState
	log      string
	busy     bool
	busyNote string
	lastTick time.Time

	btnSetup, btnDesktop, btnRun, btnReset, btnCDrive, btnRefresh ui.Rect
}

func (d *Desktop) openWin11Sandbox() *Win11SandboxApp {
	for _, w := range d.windows {
		if a, ok := w.App.(*Win11SandboxApp); ok {
			a.refresh()
			d.bringToFront(w)
			return a
		}
	}
	a := &Win11SandboxApp{d: d}
	a.refresh()
	a.win = d.Open(a)
	return a
}

func (a *Win11SandboxApp) refresh() {
	if st, err := os.Stat(win11SandboxScript); err != nil || st.IsDir() {
		a.state = win11SandboxState{}
		a.status = "当前镜像缺少 Windows 11 沙盒组件（需要 v26.7 或更新）。"
		return
	}
	if !a.busy {
		a.state = readWin11SandboxState()
		switch {
		case !a.state.box64OK || !a.state.wineOK:
			a.status = "尚未安装兼容运行时（Box64 + x86_64 Wine 11）。点击“安装/初始化”开始。"
		case !a.state.prefixOK:
			a.status = "运行时已就绪；隔离前缀 " + win11SandboxPrefix + " 尚未初始化。"
		default:
			size := ""
			if a.state.sizeMB > 0 {
				size = fmt.Sprintf(" · 已用 %d MB", a.state.sizeMB)
			}
			a.status = "沙盒已就绪：隔离前缀 " + win11SandboxPrefix + size
		}
	}
	lines := tailTextLines(win11SandboxLog, 40)
	a.log = strings.Join(lines, "\n")
}

func (a *Win11SandboxApp) Title() string           { return "Windows 11 沙盒 - 隔离的 Windows 环境" }
func (a *Win11SandboxApp) Icon() ui.IconKind       { return ui.IcoWine }
func (a *Win11SandboxApp) DefaultSize() (int, int) { return 700, 480 }
func (a *Win11SandboxApp) MinSize() (int, int)     { return 600, 420 }
func (a *Win11SandboxApp) Resizable() bool         { return true }

func (a *Win11SandboxApp) Menus(d *Desktop, w *Window) []Menu {
	return []Menu{
		{Label: "文件(F)", Items: []MenuItem{
			{Label: "运行 Windows 程序…", Enabled: true, Action: func() { a.runDialog(d) }},
			{Label: "打开沙盒 C: 盘", Enabled: true, Action: func() { a.openCDrive(d) }},
			{Separator: true},
			{Label: "关闭(X)", Enabled: true, Action: func() { d.CloseWindow(w) }},
		}},
		{Label: "沙盒(S)", Items: []MenuItem{
			{Label: "安装/初始化沙盒", Enabled: true, Action: func() { a.setupDialog(d) }},
			{Label: "打开沙盒桌面", Enabled: true, Action: func() { a.launchDesktop(d) }},
			{Label: "重置沙盒…", Enabled: true, Action: func() { a.resetDialog(d) }},
			{Separator: true},
			{Label: "刷新状态(F5)", Enabled: true, Action: func() { a.refresh(); d.Invalidate() }},
		}},
		{Label: "帮助(H)", Items: []MenuItem{
			{Label: "关于 Windows 11 沙盒", Enabled: true, Action: func() {
				d.MessageBox("关于 Windows 11 沙盒",
					"Windows 11 沙盒是构建在 Box64 与独立 x86_64 Wine 11\n"+
						"之上的隔离 Windows 环境，不是完整虚拟机。\n\n"+
						"· 独立的 WINEPREFIX：/root/.win11-sandbox\n"+
						"  与微信 Wine 前缀完全隔离，重置互不影响；\n"+
						"· 可运行多数 Win32/Win64 程序，窗口出现在\n"+
						"  X11 嵌套代理中；\n"+
						"· 不支持 Windows 内核驱动与 UWP 商店应用，\n"+
						"  也不提供真实 Windows 内核。\n\n"+
						"沙盒桌面由 Wine 的 explorer 虚拟桌面提供（1024×768）。",
					IconInfo, []string{"确定"}, nil)
			}},
		}},
	}
}

func (a *Win11SandboxApp) readyForRun() bool {
	return a.state.box64OK && a.state.wineOK && a.state.prefixOK
}

func (a *Win11SandboxApp) setupDialog(d *Desktop) {
	if a.busy {
		d.MessageBox("Windows 11 沙盒", "安装/初始化任务正在进行，请等待完成。", IconInfo, []string{"确定"}, nil)
		return
	}
	if _, err := os.Stat(win11SandboxScript); err != nil {
		d.MessageBox("Windows 11 沙盒", "当前镜像缺少沙盒组件（需要 v26.7 或更新）。", IconError, []string{"确定"}, nil)
		return
	}
	a.refresh()
	if a.readyForRun() {
		d.MessageBox("Windows 11 沙盒", "沙盒已经初始化。\n\n"+a.status, IconInfo, []string{"确定"}, nil)
		return
	}
	d.MessageBox("Windows 11 沙盒",
		"将在这台 Linux 电脑上准备一个隔离的 Windows 环境：\n\n"+
			"· 安装 Box64 + 独立 x86_64 Wine 11 运行时\n"+
			"  （首次约 3 GB；若微信 Wine 版已装过则直接复用）；\n"+
			"· 创建独立前缀 "+win11SandboxPrefix+"，\n"+
			"  与微信前缀完全隔离；\n"+
			"· 完成后可打开沙盒桌面或直接运行 .exe。\n\n"+
			"注意：沙盒基于 Wine 兼容层，不是完整虚拟机，\n"+
			"不支持 Windows 内核驱动与 UWP 商店应用。\n\n"+
			"安装期间桌面仍可使用，进度见“安装进度”窗口。是否继续？",
		IconQuestion, []string{"开始", "取消"}, func(i int) {
			if i == 0 {
				a.startSetup(d)
			}
		})
}

func (a *Win11SandboxApp) startSetup(d *Desktop) {
	a.busy = true
	a.busyNote = "正在安装运行时并初始化沙盒，日志实时显示在下方。"
	d.Invalidate()
	d.openInstallStatus("Windows 11 沙盒")
	cmd := exec.Command(win11SandboxScript, "setup")
	cmd.Dir = "/"
	cmd.Env = []string{
		"PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
		"HOME=/root",
		"WIN95_INSTALL_JOB=win11-sandbox",
	}
	if err := cmd.Start(); err != nil {
		a.busy = false
		a.busyNote = ""
		d.MessageBox("Windows 11 沙盒", "无法启动安装任务：\n"+err.Error(), IconError, []string{"确定"}, nil)
		return
	}
	d.Notify("Windows 11 沙盒", "正在安装运行时并初始化沙盒，进度见“安装进度”窗口。")
	go func() {
		err := cmd.Wait()
		d.Post(func() {
			a.busy = false
			a.busyNote = ""
			a.refresh()
			if err != nil {
				a.status = "安装失败（" + err.Error() + "）。详见 " + win11SandboxLog
			} else {
				d.Notify("Windows 11 沙盒", "沙盒已就绪，可以打开沙盒桌面或运行 Windows 程序。")
			}
			d.Invalidate()
		})
	}()
}

func (a *Win11SandboxApp) launchDesktop(d *Desktop) {
	if a.busy {
		return
	}
	a.refresh()
	if !a.readyForRun() {
		d.MessageBox("Windows 11 沙盒", "沙盒尚未初始化。\n\n请先点击“安装/初始化”。", IconWarning, []string{"确定"}, nil)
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
	px.launchArgv([]string{win11SandboxScript, "desktop"})
	d.Notify("Windows 11 沙盒", "正在 X11 代理窗口中打开沙盒桌面。")
}

func (a *Win11SandboxApp) runDialog(d *Desktop) {
	if a.busy {
		return
	}
	a.refresh()
	if !a.readyForRun() {
		d.MessageBox("Windows 11 沙盒", "沙盒尚未初始化。\n\n请先点击“安装/初始化”。", IconWarning, []string{"确定"}, nil)
		return
	}
	d.FileDialog(FileOpen, d.homeDir(), "", func(path string, ok bool) {
		if ok && path != "" {
			a.runProgram(d, path)
		}
	})
}

func (a *Win11SandboxApp) runProgram(d *Desktop, path string) {
	px := d.x11ProxyWindow("", nil)
	if px == nil {
		return
	}
	if px.win != nil {
		d.bringToFront(px.win)
		d.maximizeWindow(px.win)
	}
	px.launchArgv([]string{win11SandboxScript, "run", path})
}

func (a *Win11SandboxApp) resetDialog(d *Desktop) {
	if a.busy {
		d.MessageBox("Windows 11 沙盒", "安装/初始化任务正在进行，请等待完成。", IconInfo, []string{"确定"}, nil)
		return
	}
	if _, err := os.Stat(win11SandboxPrefix); err != nil {
		d.MessageBox("Windows 11 沙盒", "沙盒前缀还不存在，无需重置。", IconInfo, []string{"确定"}, nil)
		return
	}
	d.MessageBox("重置 Windows 11 沙盒",
		"将删除沙盒前缀 "+win11SandboxPrefix+" 的全部内容：\n"+
			"沙盒里安装的 Windows 程序和文件都会丢失。\n\n"+
			"Box64 / Wine 11 运行时与微信 Wine 版不受影响。\n\n"+
			"确定要重置吗？",
		IconWarning, []string{"重置", "取消"}, func(i int) {
			if i != 0 {
				return
			}
			d.MessageBox("重置 Windows 11 沙盒",
				"再次确认：删除后无法恢复。\n\n仍然要重置沙盒吗？",
				IconWarning, []string{"删除沙盒", "取消"}, func(j int) {
					if j == 0 {
						a.startReset(d)
					}
				})
		})
}

func (a *Win11SandboxApp) startReset(d *Desktop) {
	a.busy = true
	a.busyNote = "正在删除沙盒前缀…"
	d.Invalidate()
	cmd := exec.Command(win11SandboxScript, "reset")
	cmd.Dir = "/"
	cmd.Env = []string{
		"PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
		"HOME=/root",
	}
	if err := cmd.Start(); err != nil {
		a.busy = false
		a.busyNote = ""
		d.MessageBox("Windows 11 沙盒", "无法启动重置任务：\n"+err.Error(), IconError, []string{"确定"}, nil)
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
				d.Notify("Windows 11 沙盒", "沙盒已重置，下次使用前需要重新初始化。")
			}
			d.Invalidate()
		})
	}()
}

func (a *Win11SandboxApp) openCDrive(d *Desktop) {
	dir := filepath.Join(win11SandboxPrefix, "drive_c")
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		d.MessageBox("Windows 11 沙盒", "沙盒 C: 盘还不存在。\n\n请先运行“安装/初始化”。", IconWarning, []string{"确定"}, nil)
		return
	}
	d.openFiles(dir)
}

func (a *Win11SandboxApp) Key(d *Desktop, w *Window, ev KeyEvent) bool {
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

func (a *Win11SandboxApp) Mouse(d *Desktop, w *Window, client ui.Rect, ev MouseEvent) {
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
	case a.btnReset.Contains(ev.X, ev.Y):
		a.resetDialog(d)
	case a.btnCDrive.Contains(ev.X, ev.Y):
		a.openCDrive(d)
	case a.btnRefresh.Contains(ev.X, ev.Y):
		a.refresh()
		d.Invalidate()
	}
}

func (a *Win11SandboxApp) Tick(d *Desktop, w *Window, now time.Time) {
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

func (a *Win11SandboxApp) Paint(d *Desktop, w *Window, c *ui.Canvas, r ui.Rect) {
	c.FillRect(r, ui.ColFace)
	f := ui.DefaultFont()
	header := ui.Rect{r.X, r.Y, r.W, 52}
	ready := a.readyForRun()
	top, bottom := uint32(0x5B2C83), uint32(0x7B3FA0)
	if ready {
		top, bottom = 0x1F3864, 0x2F5496
	}
	c.TitleBar(header, top, bottom)
	ui.DrawIcon32(c, ui.IcoWine, header.X+12, header.Y+10, false)
	f.TextBold(c, header.X+56, header.Y+8, "Windows 11 沙盒", ui.ColWhite)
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
	f.Text(c, header.X+56, header.Y+28, state+" · Wine 11 x64 / Box64 · ARM64", 0xC8DCFF)

	y := header.Bottom() + 12
	statusBox := ui.Rect{r.X + 12, y, r.W - 24, 44}
	c.FillRect(statusBox, 0xFFFFFF)
	c.Sunken(statusBox)
	f.TextClip(c, statusBox.X+8, statusBox.Y+6, statusBox.W-16, a.status, ui.ColText)
	if a.busyNote != "" {
		f.TextClip(c, statusBox.X+8, statusBox.Y+24, statusBox.W-16, a.busyNote, ui.ColTextDis)
	}

	y = statusBox.Bottom() + 10
	bw, gap := 104, 6
	a.btnSetup = ui.Rect{r.X + 12, y, bw, 28}
	a.btnDesktop = ui.Rect{a.btnSetup.Right() + gap, y, bw, 28}
	a.btnRun = ui.Rect{a.btnDesktop.Right() + gap, y, bw, 28}
	a.btnReset = ui.Rect{a.btnRun.Right() + gap, y, bw, 28}
	a.btnCDrive = ui.Rect{a.btnReset.Right() + gap, y, bw, 28}
	a.btnRefresh = ui.Rect{a.btnCDrive.Right() + gap, y, bw, 28}
	ui.Button(c, a.btnSetup, "安装/初始化", a.busy, !a.busy)
	ui.Button(c, a.btnDesktop, "沙盒桌面", false, ready && !a.busy)
	ui.Button(c, a.btnRun, "运行 EXE…", false, ready && !a.busy)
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
	notes := "提示：沙盒是 Box64 + x86_64 Wine 11 上的隔离环境，不是完整虚拟机；前缀位于 " + win11SandboxPrefix + "。"
	f.TextClip(c, r.X+12, r.Bottom()-38, r.W-24, notes, ui.ColTextDis)
	f.TextClip(c, r.X+12, r.Bottom()-20, r.W-24, "可运行多数 Win32/Win64 程序；Windows 内核驱动与 UWP 商店应用不受支持。", ui.ColTextDis)
}
