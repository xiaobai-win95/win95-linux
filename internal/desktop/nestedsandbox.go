package desktop

import (
	"fmt"
	"os"
	"path/filepath"
	"time"

	"win95linux/internal/ui"
)

const (
	nestedW = 800
	nestedH = 600
)

// NestedSandboxApp runs a complete second Windows 95 Linux desktop inside a
// window. It has its own virtual screen, icons, taskbar, windows and input
// routing, so the user can try things in a sandboxed session and restart it
// cleanly at any time without touching the outer desktop.
type NestedSandboxApp struct {
	Base
	d   *Desktop
	win *Window

	child  *Desktop
	canvas *ui.Canvas
	dirty  bool
	closed bool

	lastTick  time.Time
	lastDraw  time.Time
	restarts  int
	statusMsg string

	vx, vy, vw, vh int
	down           bool

	btnRestart, btnFolder, btnClose ui.Rect
}

func (d *Desktop) openNestedSandbox() *NestedSandboxApp {
	for _, w := range d.windows {
		if a, ok := w.App.(*NestedSandboxApp); ok {
			d.bringToFront(w)
			return a
		}
	}
	a := &NestedSandboxApp{d: d, dirty: true}
	a.resetChild()
	a.win = d.Open(a)
	return a
}

// nestedSandboxDir returns the shared folder for the nested system.
func nestedSandboxDir() string {
	dir := "/root/.win95-sandbox/共享"
	if err := os.MkdirAll(dir, 0o755); err == nil {
		return dir
	}
	dir = filepath.Join(os.TempDir(), "win95-sandbox", "共享")
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

// newChildDesktop builds the inner desktop and its host callbacks.
func (a *NestedSandboxApp) newChildDesktop() *Desktop {
	parent := a.d
	restart := func() {
		parent.Post(func() {
			if a.closed {
				return
			}
			a.resetChild()
			parent.Notify("Windows 95 Linux 沙盒", "嵌套系统已重新启动。")
			parent.Invalidate()
		})
	}
	host := Host{
		Info: "嵌套系统（沙盒会话）",
		Wake: func() {
			parent.Post(func() {
				a.dirty = true
				parent.Invalidate()
			})
		},
		Reboot:   restart,
		PowerOff: restart,
		Logout:   restart,
		CurrentDisplayMode: func() DisplayMode {
			return DisplayMode{Width: nestedW, Height: nestedH, Refresh: 60}
		},
		Visible: func() bool { return true },
	}
	child := New(nestedW, nestedH, ModeDesktop, host)
	child.login = nil
	child.nested = true
	child.selected = -1
	child.lastInput = time.Now()
	return child
}

func (a *NestedSandboxApp) resetChild() {
	a.child = a.newChildDesktop()
	a.canvas = ui.NewCanvas(nestedW, nestedH)
	a.dirty = true
	a.restarts++
	a.lastTick = time.Time{}
	if a.restarts > 1 {
		a.statusMsg = fmt.Sprintf("嵌套系统已重启（第 %d 次）", a.restarts-1)
	}
}

func (a *NestedSandboxApp) Title() string           { return "Windows 95 Linux 沙盒（嵌套系统）" }
func (a *NestedSandboxApp) Icon() ui.IconKind       { return ui.IcoComputer }
func (a *NestedSandboxApp) DefaultSize() (int, int) { return 900, 690 }
func (a *NestedSandboxApp) MinSize() (int, int)     { return 520, 400 }
func (a *NestedSandboxApp) Resizable() bool         { return true }

func (a *NestedSandboxApp) Menus(d *Desktop, w *Window) []Menu {
	return []Menu{
		{Label: "文件(F)", Items: []MenuItem{
			{Label: "打开沙盒共享文件夹", Enabled: true, Action: func() { d.openFiles(nestedSandboxDir()) }},
			{Separator: true},
			{Label: "关闭沙盒(X)", Enabled: true, Action: func() { d.CloseWindow(w) }},
		}},
		{Label: "沙盒(S)", Items: []MenuItem{
			{Label: "重启嵌套系统(R)", Enabled: true, Action: func() { a.restart(d) }},
			{Label: "重置嵌套系统…", Enabled: true, Action: func() { a.resetDialog(d) }},
			{Separator: true},
			{Label: "打开沙盒共享文件夹", Enabled: true, Action: func() { d.openFiles(nestedSandboxDir()) }},
		}},
		{Label: "帮助(H)", Items: []MenuItem{
			{Label: "关于嵌套系统", Enabled: true, Action: func() {
				d.MessageBox("关于 Windows 95 Linux 沙盒",
					"Windows 95 Linux 沙盒（嵌套系统）\n\n"+
						"在一个窗口里运行一套完整的 Windows 95 Linux 桌面：\n"+
						"它有自己的 800×600 虚拟屏幕、图标、开始菜单、任务栏和窗口，\n"+
						"鼠标与键盘输入会转发到嵌套桌面中。\n\n"+
						"· 嵌套系统与主桌面完全独立，可在“沙盒”菜单中随时重启或重置；\n"+
						"· 共享文件夹："+nestedSandboxDir()+"\n"+
						"· 按 Ctrl+Alt+Esc 或点击窗口关闭按钮退出沙盒；\n"+
						"· 嵌套系统内部不再提供嵌套沙盒入口，避免无限递归。",
					IconInfo, []string{"确定"}, nil)
			}},
		}},
	}
}

func (a *NestedSandboxApp) restart(d *Desktop) {
	if a.closed {
		return
	}
	a.resetChild()
	d.Notify("Windows 95 Linux 沙盒", "嵌套系统已重新启动。")
	d.Invalidate()
}

func (a *NestedSandboxApp) resetDialog(d *Desktop) {
	d.MessageBox("重置嵌套系统", "重置会关闭嵌套系统里所有窗口和程序，并回到干净的初始桌面。\n\n确定要重置吗？", IconQuestion, []string{"重置", "取消"}, func(i int) {
		if i == 0 {
			a.restart(d)
		}
	})
}

func (a *NestedSandboxApp) Close() {
	a.closed = true
	a.child = nil
	a.canvas = nil
}

// viewport computes the letterboxed destination rectangle for the nested
// 800×600 screen inside the window client area (leaving a status bar).
func (a *NestedSandboxApp) viewport(client ui.Rect) (vx, vy, vw, vh int) {
	const statusH = 24
	availH := client.H - statusH
	if availH < 60 {
		availH = client.H
	}
	if client.W <= 0 || availH <= 0 {
		return client.X, client.Y, 1, 1
	}
	vw = client.W
	vh = vw * nestedH / nestedW
	if vh > availH {
		vh = availH
		vw = vh * nestedW / nestedH
	}
	if vw < 1 {
		vw = 1
	}
	if vh < 1 {
		vh = 1
	}
	vx = client.X + (client.W-vw)/2
	vy = client.Y + (availH-vh)/2
	return
}

func (a *NestedSandboxApp) renderChild() {
	if a.child == nil || a.canvas == nil {
		return
	}
	parentTheme := a.d.theme
	if parentTheme < 0 || parentTheme >= len(ui.Palettes) {
		parentTheme = 0
	}
	childTheme := a.child.theme
	if childTheme < 0 || childTheme >= len(ui.Palettes) {
		childTheme = 0
	}
	ui.ApplyPalette(ui.Palettes[childTheme])
	a.child.Draw(a.canvas)
	ui.ApplyPalette(ui.Palettes[parentTheme])
	a.dirty = false
	a.lastDraw = time.Now()
}

func (a *NestedSandboxApp) Paint(d *Desktop, w *Window, c *ui.Canvas, client ui.Rect) {
	c.FillRect(client, 0x000000)
	a.vx, a.vy, a.vw, a.vh = a.viewport(client)
	if a.dirty {
		a.renderChild()
	}
	if a.canvas != nil && a.vw > 0 && a.vh > 0 {
		src := a.canvas
		for dy := 0; dy < a.vh; dy++ {
			sy := dy * nestedH / a.vh
			if sy >= src.H {
				sy = src.H - 1
			}
			row := src.Pix[sy*src.Stride : sy*src.Stride+src.W]
			for dx := 0; dx < a.vw; dx++ {
				sx := dx * nestedW / a.vw
				if sx >= src.W {
					sx = src.W - 1
				}
				c.Set(a.vx+dx, a.vy+dy, row[sx])
			}
		}
		c.Frame(ui.Rect{a.vx - 1, a.vy - 1, a.vw + 2, a.vh + 2}, 0x808080)
	}
	// Status bar at the bottom of the window.
	f := ui.DefaultFont()
	sy := client.Bottom() - 22
	c.FillRect(ui.Rect{client.X, sy, client.W, 22}, ui.ColFace)
	c.HLine(client.X, sy, client.W, ui.ColLight)
	c.VLine(client.X, sy, 22, ui.ColLight)
	msg := a.statusMsg
	if msg == "" {
		msg = "嵌套系统 800×600 · 鼠标/键盘已接入"
	}
	f.TextClip(c, client.X+8, sy+3, client.W-260, msg, ui.ColText)
	f.TextRight(c, client.Right()-8, sy+3, "Ctrl+Alt+Esc 退出沙盒", ui.ColShadow)
}

func (a *NestedSandboxApp) Mouse(d *Desktop, w *Window, client ui.Rect, ev MouseEvent) {
	a.vx, a.vy, a.vw, a.vh = a.viewport(client)
	if a.child == nil {
		return
	}
	inside := ev.X >= a.vx && ev.X < a.vx+a.vw && ev.Y >= a.vy && ev.Y < a.vy+a.vh
	switch ev.Kind {
	case MouseDown:
		if !inside {
			return
		}
		a.down = true
	case MouseUp:
		if !a.down && !inside {
			return
		}
		a.down = false
	case MouseWheel:
		if !inside {
			return
		}
	case MouseMove:
		if !inside && !a.down {
			return
		}
	}
	cx := (ev.X - a.vx) * nestedW / a.vw
	cy := (ev.Y - a.vy) * nestedH / a.vh
	if cx < 0 {
		cx = 0
	}
	if cy < 0 {
		cy = 0
	}
	if cx >= nestedW {
		cx = nestedW - 1
	}
	if cy >= nestedH {
		cy = nestedH - 1
	}
	cev := ev
	cev.X, cev.Y = cx, cy
	a.child.Mouse(cev)
	a.child.Invalidate()
	d.Invalidate()
}

func (a *NestedSandboxApp) Key(d *Desktop, w *Window, ev KeyEvent) bool {
	if ev.Ctrl && ev.Alt && (ev.Name == "Esc" || ev.Name == "Escape") {
		d.CloseWindow(w)
		return true
	}
	if a.child == nil {
		return true
	}
	a.child.Key(ev)
	a.child.Invalidate()
	d.Invalidate()
	return true
}

// Animate advances the nested desktop and repaints when it changed.
func (a *NestedSandboxApp) Animate(d *Desktop, w *Window, now time.Time) {
	if a.closed || a.child == nil {
		return
	}
	a.child.RunPosted()
	if a.lastTick.IsZero() || now.Sub(a.lastTick) >= time.Second {
		a.lastTick = now
		a.child.Tick(now)
	}
	a.child.Animate(now)
	if a.child.NeedsRedraw() {
		a.dirty = true
		d.Invalidate()
	}
}

func (a *NestedSandboxApp) Tick(d *Desktop, w *Window, now time.Time) {
	// Animate drives the nested system every frame; Tick only makes sure a
	// repaint happens after a host wake-up.
	if a.dirty {
		d.Invalidate()
	}
}
