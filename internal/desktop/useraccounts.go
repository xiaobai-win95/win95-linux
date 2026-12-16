package desktop

import (
	"fmt"
	"strings"
	"time"

	"win95linux/internal/ui"
	"win95linux/internal/useracct"
)

// userAccountsRoot points the User Accounts app at the live system. Tests can
// override it with a temporary rootfs.
var userAccountsRoot = "/"

// UserAccountsApp manages regular user accounts, passwords and the boot login
// screen. It is available both after installation and from the Start menu.
type UserAccountsApp struct {
	Base
	d   *Desktop
	win *Window

	users        []useracct.User
	root         useracct.User
	hasRoot      bool
	loginEnabled bool
	status       string
	sel          int
	lastClick    time.Time
	lastRow      int

	btnAdd, btnPass, btnDel, btnToggle, btnRefresh ui.Rect
	listR                                         ui.Rect
	rows                                          []ui.Rect
}

func (d *Desktop) openUserAccounts() *UserAccountsApp {
	for _, w := range d.windows {
		if a, ok := w.App.(*UserAccountsApp); ok {
			a.refresh()
			d.bringToFront(w)
			return a
		}
	}
	a := &UserAccountsApp{d: d, sel: -1, lastRow: -1}
	a.refresh()
	a.win = d.Open(a)
	return a
}

func (a *UserAccountsApp) Title() string           { return "用户账户与登录" }
func (a *UserAccountsApp) Icon() ui.IconKind       { return ui.IcoSetup }
func (a *UserAccountsApp) DefaultSize() (int, int) { return 660, 470 }
func (a *UserAccountsApp) MinSize() (int, int)     { return 560, 400 }
func (a *UserAccountsApp) Resizable() bool         { return true }

func (a *UserAccountsApp) refresh() {
	store := useracct.New(userAccountsRoot)
	a.loginEnabled = store.LoginEnabled()
	a.status = ""
	users, err := store.RegularUsers()
	if err != nil {
		a.status = "读取用户列表失败：" + err.Error()
	}
	a.users = users
	a.hasRoot = false
	if r, ok, _ := store.Lookup("root"); ok {
		a.root = r
		a.hasRoot = true
	}
	if a.sel >= len(a.users) {
		a.sel = len(a.users) - 1
	}
}

func (a *UserAccountsApp) Menus(d *Desktop, w *Window) []Menu {
	return []Menu{
		{Label: "文件(F)", Items: []MenuItem{
			{Label: "刷新(F5)", Enabled: true, Action: func() { a.refresh(); d.Invalidate() }},
			{Separator: true},
			{Label: "关闭(X)", Enabled: true, Action: func() { d.CloseWindow(w) }},
		}},
		{Label: "账户(A)", Items: []MenuItem{
			{Label: "添加用户…", Enabled: true, Action: func() { a.addUserDialog(d) }},
			{Label: "设置密码…", Enabled: a.sel >= 0 && a.sel < len(a.users), Action: func() { a.setPasswordDialog(d) }},
			{Label: "删除用户…", Enabled: a.sel >= 0 && a.sel < len(a.users), Action: func() { a.deleteDialog(d) }},
			{Separator: true},
			{Label: "设置 root 密码…", Enabled: true, Action: func() { a.setRootPasswordDialog(d) }},
			{Label: "切换启动登录界面", Enabled: true, Action: func() { a.toggleLogin(d) }},
		}},
		{Label: "帮助(H)", Items: []MenuItem{
			{Label: "关于用户账户(A)", Enabled: true, Action: func() {
				d.MessageBox("关于用户账户",
					"用户账户与登录\n\n"+
						"· 可创建多个普通用户（UID 从 1000 起），并设置或修改密码；\n"+
						"· 可设置或清除 root 密码；\n"+
						"· 开启“启动时显示登录界面”后，系统启动时会要求输入\n"+
						"  用户名与密码（用户名可下拉选择，也可直接输入）；\n"+
						"· 账户保存在 /etc/passwd 与 /etc/shadow，密码使用 SHA-512 哈希。",
					IconInfo, []string{"确定"}, nil)
			}},
		}},
	}
}

func (a *UserAccountsApp) addUserDialog(d *Desktop) {
	store := useracct.New(userAccountsRoot)
	d.InputBoxChecked("添加用户", "输入新用户名（小写字母、数字、下划线）：", "", func(name string) string {
		name = strings.TrimSpace(name)
		if !useracct.ValidName(name) {
			return useracct.ErrInvalidName.Error()
		}
		if _, ok, _ := store.Lookup(name); ok {
			return "用户 " + name + " 已存在。"
		}
		return ""
	}, func(name string, ok bool) {
		if !ok {
			return
		}
		name = strings.TrimSpace(name)
		d.PasswordBox("设置密码", "为 "+name+" 设置密码（留空表示不设密码）：", func(pw string, ok bool) {
			if !ok {
				return
			}
			u, err := store.AddUser(name, pw)
			if err != nil {
				d.MessageBox("添加用户", "无法创建用户：\n"+err.Error(), IconError, []string{"确定"}, nil)
				return
			}
			a.refresh()
			for i, x := range a.users {
				if x.Name == u.Name {
					a.sel = i
					break
				}
			}
			a.status = "已创建用户 " + name + "（UID " + fmt.Sprint(u.UID) + "）。"
			d.Invalidate()
		})
	})
}

func (a *UserAccountsApp) selectedUser() (useracct.User, bool) {
	if a.sel >= 0 && a.sel < len(a.users) {
		return a.users[a.sel], true
	}
	return useracct.User{}, false
}

func (a *UserAccountsApp) setPasswordDialog(d *Desktop) {
	u, ok := a.selectedUser()
	if !ok {
		d.MessageBox("设置密码", "请先在列表中选择一个用户。", IconInfo, []string{"确定"}, nil)
		return
	}
	store := useracct.New(userAccountsRoot)
	d.PasswordBox("设置密码", "为 "+u.Name+" 设置新密码（留空表示清除密码）：", func(pw string, ok bool) {
		if !ok {
			return
		}
		if err := store.SetPassword(u.Name, pw); err != nil {
			d.MessageBox("设置密码", "无法修改密码：\n"+err.Error(), IconError, []string{"确定"}, nil)
			return
		}
		a.refresh()
		a.status = "已更新 " + u.Name + " 的密码。"
		d.Invalidate()
	})
}

func (a *UserAccountsApp) setRootPasswordDialog(d *Desktop) {
	store := useracct.New(userAccountsRoot)
	d.PasswordBox("设置 root 密码", "为 root 设置新密码（留空表示清除密码）：", func(pw string, ok bool) {
		if !ok {
			return
		}
		if err := store.SetPassword("root", pw); err != nil {
			d.MessageBox("设置 root 密码", "无法修改密码：\n"+err.Error(), IconError, []string{"确定"}, nil)
			return
		}
		a.refresh()
		a.status = "已更新 root 的密码。"
		d.Invalidate()
	})
}

func (a *UserAccountsApp) deleteDialog(d *Desktop) {
	u, ok := a.selectedUser()
	if !ok {
		d.MessageBox("删除用户", "请先在列表中选择一个用户。", IconInfo, []string{"确定"}, nil)
		return
	}
	store := useracct.New(userAccountsRoot)
	d.MessageBox("删除用户", "确实要删除用户“"+u.Name+"”吗？\n\n该用户的账户会被移除，主目录 "+u.Home+" 会保留。", IconQuestion,
		[]string{"删除", "取消"}, func(i int) {
			if i != 0 {
				return
			}
			if err := store.DeleteUser(u.Name); err != nil {
				d.MessageBox("删除用户", "无法删除用户：\n"+err.Error(), IconError, []string{"确定"}, nil)
				return
			}
			a.refresh()
			a.status = "已删除用户 " + u.Name + "。"
			d.Invalidate()
		})
}

func (a *UserAccountsApp) toggleLogin(d *Desktop) {
	store := useracct.New(userAccountsRoot)
	next := !a.loginEnabled
	if next {
		// Warn when there is no account with a usable password: the login
		// screen would accept an empty password for a password-less account.
		hasUsable := false
		if a.hasRoot && a.root.HasPassword {
			hasUsable = true
		}
		for _, u := range a.users {
			if u.HasPassword {
				hasUsable = true
			}
		}
		if !hasUsable {
			d.MessageBox("启动登录界面", "还没有任何账户设置密码。\n\n开启登录界面后，未设密码的账户可用空密码登录；\n建议先为用户或 root 设置密码。", IconWarning, []string{"继续", "取消"}, func(i int) {
				if i != 0 {
					return
				}
				a.applyLoginToggle(d, store, next)
			})
			return
		}
	}
	a.applyLoginToggle(d, store, next)
}

func (a *UserAccountsApp) applyLoginToggle(d *Desktop, store useracct.Store, on bool) {
	if err := store.SetLoginEnabled(on); err != nil {
		d.MessageBox("启动登录界面", "无法保存设置：\n"+err.Error(), IconError, []string{"确定"}, nil)
		return
	}
	a.loginEnabled = on
	if on {
		a.status = "已开启启动登录界面：下次开机将显示登录屏幕。"
	} else {
		a.status = "已关闭启动登录界面：开机将直接以 root 进入桌面。"
	}
	d.Invalidate()
}

func (a *UserAccountsApp) Key(d *Desktop, w *Window, ev KeyEvent) bool {
	switch ev.Name {
	case "F5":
		a.refresh()
		d.Invalidate()
		return true
	case "Up":
		if a.sel > 0 {
			a.sel--
			d.Invalidate()
		}
		return true
	case "Down":
		if a.sel < len(a.users)-1 {
			a.sel++
			d.Invalidate()
		}
		return true
	}
	return false
}

func (a *UserAccountsApp) layout(client ui.Rect) {
	a.listR = ui.Rect{client.X + 12, client.Y + 84, client.W - 24, client.Bottom() - client.Y - 84 - 52}
	rowH := 40
	a.rows = a.rows[:0]
	n := a.listR.H / rowH
	for i := 0; i < n; i++ {
		a.rows = append(a.rows, ui.Rect{a.listR.X + 2, a.listR.Y + 2 + i*rowH, a.listR.W - 4, rowH - 2})
	}
	by := client.Bottom() - 36
	bw, gap := 104, 6
	a.btnAdd = ui.Rect{client.X + 12, by, bw, 28}
	a.btnPass = ui.Rect{a.btnAdd.Right() + gap, by, bw, 28}
	a.btnDel = ui.Rect{a.btnPass.Right() + gap, by, bw, 28}
	a.btnToggle = ui.Rect{a.btnDel.Right() + gap, by, 160, 28}
	a.btnRefresh = ui.Rect{client.Right() - 12 - 84, by, 84, 28}
}

func (a *UserAccountsApp) Mouse(d *Desktop, w *Window, client ui.Rect, ev MouseEvent) {
	a.layout(client)
	if ev.Kind != MouseDown || ev.Button != 1 {
		return
	}
	switch {
	case a.btnAdd.Contains(ev.X, ev.Y):
		a.addUserDialog(d)
		return
	case a.btnPass.Contains(ev.X, ev.Y):
		a.setPasswordDialog(d)
		return
	case a.btnDel.Contains(ev.X, ev.Y):
		a.deleteDialog(d)
		return
	case a.btnToggle.Contains(ev.X, ev.Y):
		a.toggleLogin(d)
		return
	case a.btnRefresh.Contains(ev.X, ev.Y):
		a.refresh()
		d.Invalidate()
		return
	}
	if a.listR.Contains(ev.X, ev.Y) {
		rowIdx := (ev.Y - a.listR.Y - 2) / 40
		if rowIdx >= 0 && rowIdx < len(a.rows) && rowIdx < len(a.users) {
			now := time.Now()
			if a.lastRow == rowIdx && now.Sub(a.lastClick) < 450*time.Millisecond {
				a.lastRow = -1
				a.sel = rowIdx
				a.setPasswordDialog(d)
				return
			}
			a.sel = rowIdx
			a.lastRow = rowIdx
			a.lastClick = now
			d.Invalidate()
		}
	}
}

func (a *UserAccountsApp) Paint(d *Desktop, w *Window, c *ui.Canvas, r ui.Rect) {
	a.layout(r)
	c.FillRect(r, ui.ColFace)
	f := ui.DefaultFont()

	header := ui.Rect{r.X, r.Y, r.W, 52}
	c.TitleBar(header, 0x1F3864, 0x2F5496)
	ui.DrawIcon32(c, ui.IcoSetup, header.X+12, header.Y+10, false)
	f.TextBold(c, header.X+56, header.Y+8, "用户账户与登录", ui.ColWhite)
	f.Text(c, header.X+56, header.Y+28, "创建普通用户 · 设置密码 · 启动登录界面", 0xC8DCFF)

	state := "关闭（开机直接以 root 进入桌面）"
	if a.loginEnabled {
		state = "开启（开机显示登录界面）"
	}
	f.Text(c, r.X+14, r.Y+62, "启动时显示登录界面："+state, ui.ColText)

	c.FillRect(a.listR, ui.ColField)
	c.Sunken(a.listR)
	idx := 0
	paintRow := func(u useracct.User, tag string) {
		if idx >= len(a.rows) {
			idx++
			return
		}
		row := a.rows[idx]
		if idx == a.sel {
			c.FillRect(row, ui.ColNavy)
		}
		col, sub := ui.ColText, ui.ColShadow
		if idx == a.sel {
			col, sub = ui.ColWhite, 0xC0D0FF
		}
		f.TextBold(c, row.X+8, row.Y+4, u.Name+tag, col)
		pw := "未设置密码（可空密码登录）"
		if u.Locked {
			pw = "已锁定"
		} else if u.HasPassword {
			pw = "已设置密码"
		}
		info := fmt.Sprintf("UID %d · %s · %s", u.UID, u.Home, pw)
		f.TextClip(c, row.X+8, row.Y+21, row.W-16, info, sub)
		idx++
	}
	for _, u := range a.users {
		paintRow(u, "")
	}
	if a.hasRoot {
		paintRow(a.root, "（系统管理员）")
	}
	if len(a.users) == 0 {
		f.TextClip(c, a.listR.X+10, a.listR.Y+10, a.listR.W-20, "还没有普通用户。点击“添加用户”创建一个。", ui.ColShadow)
	}

	ui.Button(c, a.btnAdd, "添加用户", false, true)
	ui.Button(c, a.btnPass, "设置密码", false, a.sel >= 0 && a.sel < len(a.users))
	ui.Button(c, a.btnDel, "删除用户", false, a.sel >= 0 && a.sel < len(a.users))
	toggleLabel := "开启登录界面"
	if a.loginEnabled {
		toggleLabel = "关闭登录界面"
	}
	ui.Button(c, a.btnToggle, toggleLabel, false, true)
	ui.Button(c, a.btnRefresh, "刷新", false, true)

	if a.status != "" {
		f.TextClip(c, r.X+14, r.Bottom()-16, r.W-28, a.status, ui.ColShadow)
	}
}
