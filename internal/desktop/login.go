package desktop

import (
	"strings"
	"time"

	"win95linux/internal/ui"
	"win95linux/internal/useracct"
)

// loginOverlay is the graphical login screen shown before the desktop when
// /etc/win95-login.conf enables it. It accepts a typed user name or one picked
// from the drop-down list, masks the password, and checks credentials against
// /etc/shadow before entering the desktop.
type loginOverlay struct {
	d     *Desktop
	store useracct.Store

	users []string

	user  string
	pass  string
	focus int // 0 = user name, 1 = password

	userCaret int
	passCaret int

	showDrop bool
	dropSel  int
	dropRects []ui.Rect
	dropScroll int

	err      string
	lastClick time.Time

	userR, dropBtnR, dropR ui.Rect
	passR                  ui.Rect
	okR, offR              ui.Rect
	boxR                   ui.Rect
	dropItemH              int
}

func newLoginOverlay(d *Desktop, store useracct.Store) *loginOverlay {
	o := &loginOverlay{d: d, store: store, dropItemH: 22}
	o.users = store.LoginCandidates()
	if last := strings.TrimSpace(store.LastUser()); last != "" {
		if _, ok, _ := store.Lookup(last); ok {
			o.user = last
			o.userCaret = len([]rune(last))
			o.focus = 1
		}
	}
	return o
}

// initLoginIfNeeded shows the login screen on startup when enabled.
func (d *Desktop) initLoginIfNeeded() {
	store := useracct.New(userAccountsRoot)
	if !store.LoginEnabled() {
		return
	}
	d.login = newLoginOverlay(d, store)
}

func (o *loginOverlay) refreshUsers() {
	o.users = o.store.LoginCandidates()
}

func (o *loginOverlay) mouse(ev MouseEvent) {
	o.d.lastInput = time.Now()
	o.d.MouseX, o.d.MouseY = ev.X, ev.Y
	if ev.Kind == MouseWheel {
		if o.showDrop && o.dropR.Contains(ev.X, ev.Y) {
			o.dropScroll -= ev.Wheel
			o.clampDrop()
		}
		o.d.Invalidate()
		return
	}
	if ev.Kind != MouseDown || ev.Button != 1 {
		return
	}
	// Drop-down list items first: they overlay the panel.
	if o.showDrop {
		for i, r := range o.dropRects {
			if r.Contains(ev.X, ev.Y) {
				idx := o.dropScroll + i
				if idx >= 0 && idx < len(o.users) {
					o.pickUser(o.users[idx])
				}
				return
			}
		}
		if !o.dropR.Contains(ev.X, ev.Y) && !o.dropBtnR.Contains(ev.X, ev.Y) {
			o.showDrop = false
		}
	}
	switch {
	case o.dropBtnR.Contains(ev.X, ev.Y):
		o.showDrop = !o.showDrop
		o.dropScroll = 0
		o.dropSel = -1
		o.refreshUsers()
		o.d.Invalidate()
		return
	case o.userR.Contains(ev.X, ev.Y):
		o.focus = 0
		o.showDrop = false
		o.d.Invalidate()
		return
	case o.passR.Contains(ev.X, ev.Y):
		o.focus = 1
		o.showDrop = false
		o.d.Invalidate()
		return
	case o.okR.Contains(ev.X, ev.Y):
		o.submit()
		return
	case o.offR.Contains(ev.X, ev.Y):
		if o.d.Host.PowerOff != nil {
			o.d.Host.PowerOff()
		} else {
			o.d.MessageBox("关闭计算机", "预览模式无法关闭计算机。", IconInfo, []string{"确定"}, nil)
		}
		return
	}
}

func (o *loginOverlay) pickUser(name string) {
	o.user = name
	o.userCaret = len([]rune(name))
	o.showDrop = false
	o.err = ""
	o.focus = 1
	o.d.Invalidate()
}

func (o *loginOverlay) clampDrop() {
	maxScroll := len(o.users) - o.dropVisibleRows()
	if maxScroll < 0 {
		maxScroll = 0
	}
	if o.dropScroll > maxScroll {
		o.dropScroll = maxScroll
	}
	if o.dropScroll < 0 {
		o.dropScroll = 0
	}
}

func (o *loginOverlay) dropVisibleRows() int {
	h := 132
	if len(o.users)*o.dropItemH < h {
		return len(o.users)
	}
	return h / o.dropItemH
}

func (o *loginOverlay) submit() {
	name := strings.TrimSpace(o.user)
	if name == "" {
		o.err = "请输入用户名。"
		o.focus = 0
		o.d.Invalidate()
		return
	}
	u, exists, err := o.store.Lookup(name)
	if err != nil {
		o.err = "无法读取账户：" + err.Error()
		o.d.Invalidate()
		return
	}
	if !exists {
		o.err = "用户名不存在，请检查后重试。"
		o.focus = 0
		o.d.Invalidate()
		return
	}
	if u.Locked {
		o.err = "该账户已被锁定，无法登录。"
		o.d.Invalidate()
		return
	}
	ok, err := o.store.Authenticate(name, o.pass)
	if err != nil {
		o.err = "无法验证密码：" + err.Error()
		o.d.Invalidate()
		return
	}
	if !ok {
		o.err = "密码不正确，请重新输入。"
		o.pass = ""
		o.passCaret = 0
		o.focus = 1
		o.d.Invalidate()
		return
	}
	o.store.SetLastUser(name)
	o.d.sessionUser = name
	o.d.login = nil
	o.d.lastInput = time.Now()
	o.d.Notify("登录", "欢迎，"+name+"！")
	o.d.Invalidate()
}

func (o *loginOverlay) key(ev KeyEvent) {
	o.d.lastInput = time.Now()
	if ev.Ctrl && ev.Alt && (ev.Name == "Delete" || ev.Name == "Del") {
		// Ctrl+Alt+Del on the login screen clears the form.
		o.pass = ""
		o.passCaret = 0
		o.err = ""
		o.d.Invalidate()
		return
	}
	if o.showDrop {
		switch ev.Name {
		case "Esc":
			o.showDrop = false
			o.d.Invalidate()
			return
		case "Up":
			if o.dropSel > 0 {
				o.dropSel--
			}
			o.ensureDropVisible()
			o.d.Invalidate()
			return
		case "Down":
			if o.dropSel < len(o.users)-1 {
				o.dropSel++
			}
			o.ensureDropVisible()
			o.d.Invalidate()
			return
		case "Enter":
			if o.dropSel >= 0 && o.dropSel < len(o.users) {
				o.pickUser(o.users[o.dropSel])
			} else {
				o.showDrop = false
				o.d.Invalidate()
			}
			return
		case "Tab":
			o.showDrop = false
			o.focus = (o.focus + 1) % 2
			o.d.Invalidate()
			return
		}
	}
	switch ev.Name {
	case "Tab":
		o.focus = (o.focus + 1) % 2
		o.err = ""
		o.d.Invalidate()
		return
	case "Enter":
		o.submit()
		return
	case "Esc":
		o.pass = ""
		o.passCaret = 0
		o.err = ""
		o.showDrop = false
		o.d.Invalidate()
		return
	case "Backspace":
		if o.focus == 0 {
			rs := []rune(o.user)
			if o.userCaret > 0 && o.userCaret <= len(rs) {
				o.user = string(append(rs[:o.userCaret-1], rs[o.userCaret:]...))
				o.userCaret--
			}
		} else if o.passCaret > 0 {
			rs := []rune(o.pass)
			if o.passCaret <= len(rs) {
				o.pass = string(append(rs[:o.passCaret-1], rs[o.passCaret:]...))
				o.passCaret--
			}
		}
		o.err = ""
		o.d.Invalidate()
		return
	case "Delete":
		if o.focus == 0 {
			rs := []rune(o.user)
			if o.userCaret < len(rs) {
				o.user = string(append(rs[:o.userCaret], rs[o.userCaret+1:]...))
			}
		} else {
			rs := []rune(o.pass)
			if o.passCaret < len(rs) {
				o.pass = string(append(rs[:o.passCaret], rs[o.passCaret+1:]...))
			}
		}
		o.d.Invalidate()
		return
	case "Left":
		if o.focus == 0 && o.userCaret > 0 {
			o.userCaret--
		} else if o.focus == 1 && o.passCaret > 0 {
			o.passCaret--
		}
		o.d.Invalidate()
		return
	case "Right":
		if o.focus == 0 && o.userCaret < len([]rune(o.user)) {
			o.userCaret++
		} else if o.focus == 1 && o.passCaret < len([]rune(o.pass)) {
			o.passCaret++
		}
		o.d.Invalidate()
		return
	case "Home":
		if o.focus == 0 {
			o.userCaret = 0
		} else {
			o.passCaret = 0
		}
		o.d.Invalidate()
		return
	case "End":
		if o.focus == 0 {
			o.userCaret = len([]rune(o.user))
		} else {
			o.passCaret = len([]rune(o.pass))
		}
		o.d.Invalidate()
		return
	}
	if ev.Rune >= 32 && !ev.Ctrl && !ev.Alt {
		if o.focus == 0 {
			rs := []rune(o.user)
			if o.userCaret > len(rs) {
				o.userCaret = len(rs)
			}
			rs = append(rs[:o.userCaret], append([]rune{ev.Rune}, rs[o.userCaret:]...)...)
			o.user = string(rs)
			o.userCaret++
		} else {
			rs := []rune(o.pass)
			if o.passCaret > len(rs) {
				o.passCaret = len(rs)
			}
			rs = append(rs[:o.passCaret], append([]rune{ev.Rune}, rs[o.passCaret:]...)...)
			o.pass = string(rs)
			o.passCaret++
		}
		o.err = ""
		o.d.Invalidate()
	}
}

func (o *loginOverlay) ensureDropVisible() {
	rows := o.dropVisibleRows()
	if rows <= 0 {
		return
	}
	if o.dropSel < o.dropScroll {
		o.dropScroll = o.dropSel
	}
	if o.dropSel >= o.dropScroll+rows {
		o.dropScroll = o.dropSel - rows + 1
	}
	o.clampDrop()
}

// checkStatus returns a live hint about whether the typed user exists.
func (o *loginOverlay) checkStatus() (string, uint32) {
	name := strings.TrimSpace(o.user)
	if name == "" {
		return "可直接输入用户名，或点击右侧箭头从列表中选择。", ui.ColShadow
	}
	u, ok, err := o.store.Lookup(name)
	if err != nil {
		return "无法读取账户信息。", ui.ColRed
	}
	if !ok {
		return "未找到该用户，请检查用户名。", ui.ColRed
	}
	if u.Locked {
		return "账户已找到（已锁定，无法登录）。", ui.ColRed
	}
	if u.HasPassword {
		return "账户已找到，请输入密码。", 0x006000
	}
	return "账户已找到（未设置密码，可直接登录）。", 0x006000
}

func (o *loginOverlay) drawField(c *ui.Canvas, f *ui.Font, r ui.Rect, text string, mask bool, focused bool, caret int) {
	c.FillRect(r, ui.ColField)
	if focused {
		c.Frame(r, ui.ColNavy)
		c.Frame(r.Inset(1), ui.ColNavy)
	} else {
		c.Sunken(r)
	}
	shown := text
	if mask {
		shown = strings.Repeat("*", len([]rune(text)))
	}
	clipW := r.W - 10
	f.TextClip(c, r.X+5, r.Y+5, clipW, shown, ui.ColText)
	if focused {
		before := shown
		if caret >= 0 && caret <= len([]rune(shown)) {
			before = string([]rune(shown)[:caret])
		}
		cx := r.X + 5 + f.Width(before)
		if cx > r.Right()-5 {
			cx = r.Right() - 5
		}
		c.VLine(cx, r.Y+4, r.H-8, ui.ColText)
	}
}

func (o *loginOverlay) draw(c *ui.Canvas) {
	d := o.d
	f := ui.DefaultFont()
	// Background: smooth classic teal gradient.
	den := float64(maxInt(1, d.H-1))
	for y := 0; y < d.H; y++ {
		t := float64(y) / den
		r := int(0x00 + t*0x08)
		g := int(0x48 + t*0x48)
		b := int(0x58 + t*0x40)
		col := uint32(r)<<16 | uint32(g)<<8 | uint32(b)
		c.FillRect(ui.Rect{0, y, d.W, 1}, col)
	}
	// Top banner strip.
	c.FillRect(ui.Rect{0, 0, d.W, 6}, ui.ColNavy)

	boxW, boxH := 460, 344
	if boxW > d.W-24 {
		boxW = d.W - 24
	}
	if boxH > d.H-24 {
		boxH = d.H - 24
	}
	bx := (d.W - boxW) / 2
	by := (d.H - boxH) / 2
	o.boxR = ui.Rect{bx, by, boxW, boxH}
	c.FillRect(ui.Rect{bx + 4, by + 4, boxW, boxH}, 0x003838)
	c.FillRect(o.boxR, ui.ColFace)
	c.Raised(o.boxR)

	// Title bar.
	tb := ui.Rect{bx + 4, by + 4, boxW - 8, 26}
	c.TitleBar(tb, 0x000040, 0x1084D0)
	f.TextBold(c, tb.X+10, tb.Y+5, "欢迎使用 Windows 95 Linux", ui.ColWhite)

	// Logo / flag strip.
	ui.FlagLogo(c, bx+22, by+44, 28)
	f.TextBold(c, bx+62, by+46, "Windows 95 Linux 中文版", ui.ColText)
	f.Text(c, bx+62, by+66, "请输入用户名和密码登录。", ui.ColShadow)

	lx := bx + 26
	fw := boxW - 52
	y := by + 96

	// User name field with drop-down button.
	f.Text(c, lx, y, "用户名(U)：", ui.ColText)
	y += 20
	fieldH := 27
	dropW := 26
	o.userR = ui.Rect{lx, y, fw - dropW, fieldH}
	o.dropBtnR = ui.Rect{o.userR.Right(), y, dropW, fieldH}
	o.drawField(c, f, o.userR, o.user, false, o.focus == 0, o.userCaret)
	c.FillRect(o.dropBtnR, ui.ColFace)
	c.Raised(o.dropBtnR)
	// Down arrow.
	ax := o.dropBtnR.X + dropW/2
	ay := o.dropBtnR.Y + fieldH/2
	for i := 0; i < 4; i++ {
		c.HLine(ax-4+i, ay-2+i, 9-2*i, ui.ColText)
	}
	y += fieldH + 6

	// Live user name check.
	hint, hcol := o.checkStatus()
	f.TextClip(c, lx, y, fw, hint, hcol)
	y += 20

	// Password field.
	f.Text(c, lx, y, "密码(P)：", ui.ColText)
	y += 20
	o.passR = ui.Rect{lx, y, fw, fieldH}
	o.drawField(c, f, o.passR, o.pass, true, o.focus == 1, o.passCaret)
	y += fieldH + 10

	// Error message.
	if o.err != "" {
		c.FillRect(ui.Rect{lx, y, fw, 22}, 0xFFE0E0)
		c.Frame(ui.Rect{lx, y, fw, 22}, ui.ColRed)
		f.TextClip(c, lx+6, y+3, fw-12, "✗ "+o.err, ui.ColRed)
	} else {
		f.TextClip(c, lx, y+3, fw, "提示：可输入或下拉选择用户名，回车登录。", ui.ColShadow)
	}
	y += 32

	// Buttons.
	btnW := 96
	o.okR = ui.Rect{bx + boxW - 26 - btnW, by + boxH - 46, btnW, 28}
	o.offR = ui.Rect{o.okR.X - 10 - 110, by + boxH - 46, 110, 28}
	ui.Button(c, o.okR, "确定", false, true)
	ui.Button(c, o.offR, "关闭计算机", false, true)
	f.TextClip(c, lx, by+boxH-40, o.offR.X-lx-8, "登录后加载桌面。", ui.ColShadow)

	// Footer.
	f.Text(c, 12, d.H-20, "Windows 95 Linux · ARM64 / UEFI", 0xC0E0E0)

	// Drop-down list (drawn last so it overlays everything below).
	o.dropRects = nil
	if o.showDrop {
		rows := o.dropVisibleRows()
		dh := rows * o.dropItemH
		if dh < o.dropItemH {
			dh = o.dropItemH
		}
		dr := ui.Rect{o.userR.X, o.userR.Bottom(), o.userR.W, dh + 4}
		o.dropR = dr
		c.FillRect(ui.Rect{dr.X + 2, dr.Y + 2, dr.W, dr.H}, ui.ColShadow)
		c.FillRect(dr, ui.ColField)
		c.Frame(dr, ui.ColDark)
		for i := 0; i < rows; i++ {
			idx := o.dropScroll + i
			if idx >= len(o.users) {
				break
			}
			ir := ui.Rect{dr.X + 2, dr.Y + 2 + i*o.dropItemH, dr.W - 4, o.dropItemH - 1}
			if idx == o.dropSel {
				c.FillRect(ir, ui.ColNavy)
			} else if idx == 0 && len(o.users) > 0 && o.dropScroll == 0 && i == 0 {
				// no-op: keep default field background
			}
			col := ui.ColText
			if idx == o.dropSel {
				col = ui.ColWhite
			}
			label := o.users[idx]
			if idx == len(o.users)-1 && label == "root" {
				label += "（系统管理员）"
			}
			f.TextClip(c, ir.X+6, ir.Y+3, ir.W-12, label, col)
			o.dropRects = append(o.dropRects, ir)
		}
	}
}
