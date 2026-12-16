package desktop

import (
	"fmt"
	"time"

	"win95linux/internal/ui"
)

// AccessibilityApp offers one-click accessibility options that work natively
// in the Win95 desktop: high contrast, large pointer, screen magnifier,
// reduced motion, on-screen keyboard and the built-in Chinese input method.
type AccessibilityApp struct {
	Base
	d   *Desktop
	win *Window

	sel      int
	lastClick time.Time
	lastRow   int

	btnAccounts, btnReset, btnClose ui.Rect
	rows                            []ui.Rect
	listR                           ui.Rect
}

func (d *Desktop) openAccessibility() *AccessibilityApp {
	for _, w := range d.windows {
		if a, ok := w.App.(*AccessibilityApp); ok {
			d.bringToFront(w)
			return a
		}
	}
	a := &AccessibilityApp{d: d, sel: 0, lastRow: -1}
	a.win = d.Open(a)
	return a
}

func (a *AccessibilityApp) Title() string           { return "辅助功能（无障碍工具）" }
func (a *AccessibilityApp) Icon() ui.IconKind       { return ui.IcoSetup }
func (a *AccessibilityApp) DefaultSize() (int, int) { return 700, 560 }
func (a *AccessibilityApp) MinSize() (int, int)     { return 580, 500 }
func (a *AccessibilityApp) Resizable() bool         { return true }

type a11yItem struct {
	title  string
	desc   string
	on     bool
	toggle func()
}

func (a *AccessibilityApp) items() []a11yItem {
	d := a.d
	setA11y := func(field *bool) func() {
		return func() {
			*field = !*field
			d.savePrefs()
			d.Invalidate()
		}
	}
	return []a11yItem{
		{
			title: "高对比度主题",
			desc:  "使用黑底白字的高对比度配色，便于弱视用户辨认界面。",
			on:    d.theme == 2,
			toggle: func() {
				if d.theme == 2 {
					d.theme = 0
				} else {
					d.theme = 2
				}
				ui.ApplyPalette(ui.Palettes[d.theme])
				d.savePrefs()
				d.Invalidate()
			},
		},
		{
			title:  "大号鼠标指针",
			desc:   "把箭头指针放大为两倍，更容易看清和定位。",
			on:     d.a11yLargeCursor,
			toggle: setA11y(&d.a11yLargeCursor),
		},
		{
			title:  "屏幕放大镜",
			desc:   "在屏幕右上角显示鼠标附近的 2 倍放大画面，跟随鼠标移动。",
			on:     d.a11yMagnifier,
			toggle: setA11y(&d.a11yMagnifier),
		},
		{
			title:  "减少动态效果",
			desc:   "停用屏幕保护与自动动画，降低视觉干扰。",
			on:     d.a11yReduceMotion,
			toggle: setA11y(&d.a11yReduceMotion),
		},
		{
			title:  "屏幕键盘",
			desc:   "在桌面底部显示屏幕键盘，可用鼠标点击输入（Ctrl+Alt+K 切换）。",
			on:     d.sk != nil,
			toggle: func() { d.toggleSoftKeyboard() },
		},
		{
			title:  "内置中文输入法（拼音）",
			desc:   "无需 X11 嵌套代理，直接在 Win95 桌面应用里用拼音输入中文（Ctrl+Shift+Space 切换）。",
			on:     d.ime.enabled,
			toggle: func() { d.toggleIME() },
		},
	}
}

func (a *AccessibilityApp) Menus(d *Desktop, w *Window) []Menu {
	return []Menu{
		{Label: "文件(F)", Items: []MenuItem{
			{Label: "刷新(F5)", Enabled: true, Action: func() { d.Invalidate() }},
			{Separator: true},
			{Label: "关闭(X)", Enabled: true, Action: func() { d.CloseWindow(w) }},
		}},
		{Label: "选项(O)", Items: []MenuItem{
			{Label: "恢复默认设置", Enabled: true, Action: func() { a.resetDefaults(d) }},
			{Label: "打开用户账户与登录", Enabled: true, Action: func() { d.openUserAccounts() }},
		}},
		{Label: "帮助(H)", Items: []MenuItem{
			{Label: "关于辅助功能", Enabled: true, Action: func() {
				d.MessageBox("关于辅助功能",
					"辅助功能（无障碍工具）\n\n"+
						"· 高对比度主题、大号鼠标指针、屏幕放大镜；\n"+
						"· 减少动态效果、屏幕键盘；\n"+
						"· 内置中文拼音输入法，直接在桌面应用内使用。\n\n"+
						"常用快捷键：\n"+
						"  Ctrl+Shift+Space  切换中文输入法\n"+
						"  Ctrl+Alt+K        屏幕键盘\n"+
						"  Ctrl+Space        聚光灯搜索\n"+
						"  Print Screen      截屏并打开画图\n"+
						"  Alt+Tab           切换窗口",
					IconInfo, []string{"确定"}, nil)
			}},
		}},
	}
}

func (a *AccessibilityApp) resetDefaults(d *Desktop) {
	a.d.a11yLargeCursor = false
	a.d.a11yMagnifier = false
	a.d.a11yReduceMotion = false
	if a.d.theme == 2 {
		a.d.theme = 0
		ui.ApplyPalette(ui.Palettes[0])
	}
	a.d.savePrefs()
	a.d.Invalidate()
}

func (a *AccessibilityApp) layout(client ui.Rect) {
	a.listR = ui.Rect{client.X + 12, client.Y + 62, client.W - 24, client.Bottom() - client.Y - 62 - 92}
	a.rows = a.rows[:0]
	const rowH = 46
	n := a.listR.H / rowH
	if n > 6 {
		n = 6
	}
	for i := 0; i < n; i++ {
		a.rows = append(a.rows, ui.Rect{a.listR.X + 2, a.listR.Y + 2 + i*rowH, a.listR.W - 4, rowH - 2})
	}
	by := client.Bottom() - 36
	a.btnAccounts = ui.Rect{client.X + 12, by, 150, 28}
	a.btnReset = ui.Rect{a.btnAccounts.Right() + 8, by, 120, 28}
	a.btnClose = ui.Rect{client.Right() - 12 - 88, by, 88, 28}
}

func (a *AccessibilityApp) Paint(d *Desktop, w *Window, c *ui.Canvas, client ui.Rect) {
	a.layout(client)
	c.FillRect(client, ui.ColFace)
	f := ui.DefaultFont()

	header := ui.Rect{client.X, client.Y, client.W, 52}
	c.TitleBar(header, 0x1F3864, 0x2F5496)
	ui.DrawIcon32(c, ui.IcoSetup, header.X+12, header.Y+10, false)
	f.TextBold(c, header.X+56, header.Y+8, "辅助功能（无障碍工具）", ui.ColWhite)
	f.Text(c, header.X+56, header.Y+28, "高对比度 · 大号指针 · 放大镜 · 屏幕键盘 · 中文输入法", 0xC8DCFF)

	c.FillRect(a.listR, ui.ColField)
	c.Sunken(a.listR)
	items := a.items()
	for i, it := range items {
		if i >= len(a.rows) {
			break
		}
		row := a.rows[i]
		if i == a.sel {
			c.FillRect(row, ui.ColNavy)
		}
		col, sub := ui.ColText, ui.ColShadow
		if i == a.sel {
			col, sub = ui.ColWhite, 0xC0D0FF
		}
		ui.Checkbox(c, row.X+10, row.Y+6, it.on, true)
		f.TextBold(c, row.X+34, row.Y+3, it.title, col)
		state := "已关闭"
		if it.on {
			state = "已开启"
		}
		f.TextRight(c, row.Right()-10, row.Y+3, state, sub)
		f.TextClip(c, row.X+34, row.Y+22, row.W-44, it.desc, sub)
		if i < len(items)-1 {
			c.HLine(row.X+4, row.Bottom()+1, row.W-8, 0xE0E0E0)
		}
	}
	if len(items) > len(a.rows) {
		f.TextClip(c, a.listR.X+8, a.listR.Bottom()-20, a.listR.W-16, "窗口太小，请放大窗口以显示全部选项。", ui.ColRed)
	}

	help := "快捷键：Ctrl+Shift+Space 中文输入法 · Ctrl+Alt+K 屏幕键盘 · Ctrl+Space 聚光灯"
	f.TextClip(c, client.X+12, client.Bottom()-62, client.W-24, help, ui.ColShadow)

	ui.Button(c, a.btnAccounts, "用户账户与登录", false, true)
	ui.Button(c, a.btnReset, "恢复默认", false, true)
	ui.Button(c, a.btnClose, "关闭", false, true)
}

func (a *AccessibilityApp) Mouse(d *Desktop, w *Window, client ui.Rect, ev MouseEvent) {
	a.layout(client)
	if ev.Kind != MouseDown || ev.Button != 1 {
		return
	}
	switch {
	case a.btnAccounts.Contains(ev.X, ev.Y):
		d.openUserAccounts()
		return
	case a.btnReset.Contains(ev.X, ev.Y):
		a.resetDefaults(d)
		return
	case a.btnClose.Contains(ev.X, ev.Y):
		d.CloseWindow(w)
		return
	}
	if a.listR.Contains(ev.X, ev.Y) {
		rowIdx := (ev.Y - a.listR.Y - 2) / 46
		items := a.items()
		if rowIdx >= 0 && rowIdx < len(items) && rowIdx < len(a.rows) {
			a.sel = rowIdx
			items[rowIdx].toggle()
			d.Invalidate()
		}
	}
}

func (a *AccessibilityApp) Key(d *Desktop, w *Window, ev KeyEvent) bool {
	switch ev.Name {
	case "Esc":
		d.CloseWindow(w)
		return true
	case "Up":
		if a.sel > 0 {
			a.sel--
			d.Invalidate()
		}
		return true
	case "Down":
		if a.sel < 5 {
			a.sel++
			d.Invalidate()
		}
		return true
	case "Space", "Enter":
		items := a.items()
		if a.sel >= 0 && a.sel < len(items) {
			items[a.sel].toggle()
			d.Invalidate()
		}
		return true
	}
	return false
}

// drawMagnifier paints a 2x zoomed view of the area around the pointer.
func (d *Desktop) drawMagnifier(c *ui.Canvas) {
	if !d.a11yMagnifier {
		return
	}
	const zoom = 2
	const sw, sh = 96, 64
	dw, dh := sw*zoom, sh*zoom
	if c.W < dw+40 || c.H < dh+60 {
		return
	}
	sx0 := d.MouseX - sw/2
	sy0 := d.MouseY - sh/2
	buf := make([]uint32, sw*sh)
	for y := 0; y < sh; y++ {
		sy := sy0 + y
		for x := 0; x < sw; x++ {
			sx := sx0 + x
			var col uint32
			if sx >= 0 && sy >= 0 && sx < c.W && sy < c.H {
				col = c.Pix[sy*c.Stride+sx]
			}
			buf[y*sw+x] = col
		}
	}
	dx := d.W - dw - 12
	dy := 34
	frame := ui.Rect{dx - 5, dy - 24, dw + 10, dh + 29}
	c.FillRect(ui.Rect{frame.X + 2, frame.Y + 2, frame.W, frame.H}, ui.ColShadow)
	c.FillRect(frame, ui.ColFace)
	c.Raised(frame)
	f := ui.DefaultFont()
	f.Text(c, frame.X+6, frame.Y+4, fmt.Sprintf("放大镜 %d×  (%d,%d)", zoom, d.MouseX, d.MouseY), ui.ColText)
	for y := 0; y < dh; y++ {
		sy := y / zoom
		row := buf[sy*sw : (sy+1)*sw]
		for x := 0; x < dw; x++ {
			c.Set(dx+x, dy+y, row[x/zoom])
		}
	}
	c.Frame(ui.Rect{dx - 1, dy - 1, dw + 2, dh + 2}, ui.ColDark)
	// Crosshair at the centre of the magnified view.
	cx, cy := dx+dw/2, dy+dh/2
	c.HLine(cx-6, cy, 13, 0xFF0000)
	c.VLine(cx, cy-6, 13, 0xFF0000)
}
