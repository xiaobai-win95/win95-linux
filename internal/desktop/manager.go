package desktop

import (
	"sync"
	"sync/atomic"
	"time"
	_ "time/tzdata"

	"win95linux/internal/lanshare"
	"win95linux/internal/ui"
	"win95linux/internal/useracct"
	"win95linux/internal/vnc"
)

type Desktop struct {
	W, H int
	Mode Mode
	Host Host

	displayMode         DisplayMode
	displayRequested    DisplayMode
	displayRequestedSet bool

	windows []*Window
	active  *Window
	modal   *Window
	modals  []*Window

	MouseX, MouseY int
	mouseDown      bool
	capture        *Window
	hand           bool
	resizeCursor   string

	startOpen          bool
	startHover         string
	startSub           string
	startSel           string
	startScroll        int
	startSubScroll     int
	startSubDrag       bool
	startSubDragOffset int

	ws           int
	wsToast      string
	wsToastUntil time.Time
	spotlight    *SpotlightApp
	search       *SearchIndex
	share        *lanshare.Server
	vnc          *vnc.Server
	macro        *MacroApp

	icons         []*desktopIcon
	baseIcons     []*desktopIcon
	selected      int
	lastClick     time.Time
	lastIcon      int
	autoArrange   bool
	iconPositions map[string]iconPoint
	dragIcon      int
	dragIconDX    int
	dragIconDY    int
	dragStartX    int
	dragStartY    int
	dragIconMoved bool
	ctx           *contextMenu
	installer     *InstallerApp
	dirty         int32
	clock         string
	clockLoc      *time.Location
	clockZone     string
	lastSecond    int64
	lang          string
	theme         int
	dateFmt       int
	clock12       bool
	weekMonday    bool

	cpuPct, memPct int
	cpuTotal       uint64
	cpuIdle        uint64

	lastInput    time.Time
	saver        bool
	saverAt      time.Time
	saverStep    time.Time
	saverStyle   int
	saverWait    time.Duration
	saverTrails  []saverTrail
	saverStars   []saverStar
	saverWindows []saverWindow
	background   int
	bgColor      uint32
	bgColorSet   bool
	bgCache      []uint32
	bgCacheKey   bgCacheKey
	runHistory   []string
	eulaAccepted bool
	shortcutMod  time.Time
	shortcutNext time.Time

	notices     []notice
	noticeUntil time.Time
	noticeRect  ui.Rect
	netState    int
	netNext     time.Time
	netChecking bool
	fileDrag    *fileDrag

	sk  *softKeyboard
	ime pinyinState

	nuke     bool
	nukeAt   time.Time
	nukeStep time.Time
	bsodText string
	prank    *prankDemo

	eggStage map[string]int
	credits  *creditsOverlay

	login       *loginOverlay
	sessionUser string
	nested      bool
	// v26.9：嵌套沙盒的独立家目录与嵌套层级（宿主为 "" / 0）
	sandboxRoot  string
	sandboxDepth int

	a11yMagnifier    bool
	a11yLargeCursor  bool
	a11yReduceMotion bool

	sleepPending bool
	sleeping     bool

	bsod     bool
	bsodAt   time.Time
	bsodStep time.Time

	postMu sync.Mutex
	postQ  []func()
}

// sessionTermOptions 把当前登录用户注入终端选项：root 与退出登录时用 /root，
// 普通用户用自己的家目录与用户名，避免登录后终端仍显示 root。
func (d *Desktop) sessionTermOptions() termOptions {
	var opt termOptions
	if d != nil && d.sandboxRoot != "" {
		// 沙盒终端的 HOME 指向沙盒自己的家目录，不再落到主桌面的 /root
		opt.user, opt.home = "root", d.sandboxRoot
		return opt
	}
	if d == nil || d.sessionUser == "" || d.sessionUser == "root" {
		opt.user, opt.home = "root", "/root"
		return opt
	}
	opt.user = d.sessionUser
	opt.home = "/home/" + d.sessionUser
	if u, ok, err := useracct.New(userAccountsRoot).Lookup(d.sessionUser); ok && err == nil {
		if u.Home != "" {
			opt.home = u.Home
		}
		opt.uid, opt.gid = u.UID, u.GID
	}
	return opt
}

// withSessionUser 为显式 argv/cwd 的终端补齐会话用户上下文。
func (d *Desktop) withSessionUser(opt termOptions) termOptions {
	s := d.sessionTermOptions()
	if opt.user == "" {
		opt.user = s.user
	}
	if opt.home == "" {
		opt.home = s.home
	}
	return opt
}

func New(width, height int, mode Mode, host Host) *Desktop {
	return newDesktop(width, height, mode, host, "", 0)
}

// newDesktop builds a desktop. sandboxRoot/sandboxDepth are non-empty only for
// nested sandbox desktops (v26.9), which get an isolated home directory.
func newDesktop(width, height int, mode Mode, host Host, sandboxRoot string, sandboxDepth int) *Desktop {
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		loc = time.Local
	}
	d := &Desktop{
		W:                width,
		H:                height,
		Mode:             mode,
		Host:             host,
		sandboxRoot:      sandboxRoot,
		sandboxDepth:     sandboxDepth,
		displayMode:      DisplayMode{Width: width, Height: height, Refresh: 60},
		displayRequested: DisplayMode{Width: width, Height: height, Refresh: 60},
		MouseX:           width / 2,
		MouseY:           height / 2,
		selected:         -1,
		lastIcon:         -1,
		dragIcon:         -1,
		autoArrange:      true,
		iconPositions:    map[string]iconPoint{},
		clockLoc:         loc,
		clockZone:        "Asia/Shanghai",
		lang:             "zh-CN",
		lastInput:        time.Now(),
		saverStyle:       saverMystify,
		saverWait:        saverIdleDefault,
	}
	d.clock = time.Now().In(loc).Format("15:04")
	d.loadPrefs()
	d.loadWin95INI()
	if d.Host.CurrentDisplayMode != nil {
		d.displayMode = d.Host.CurrentDisplayMode().Normalized()
	}
	if !d.displayRequestedSet {
		d.displayRequested = d.displayMode
	}
	ui.ApplyPalette(ui.Palettes[d.theme])
	d.clock = d.formatClock(time.Now())
	d.sampleSystem()
	d.setupShell()
	if mode == ModeDesktop && sandboxRoot == "" {
		d.initLoginIfNeeded()
	}
	if d.displayRequestedSet && d.displayRequested != d.displayMode && d.Host.SetDisplayMode != nil {
		requested := d.displayRequested
		d.Post(func() { d.applyDisplayMode(requested, false) })
	}
	d.Invalidate()
	return d
}

func (d *Desktop) Invalidate() {
	atomic.StoreInt32(&d.dirty, 1)
}

// Post schedules f on the UI thread and wakes the host event loop.
func (d *Desktop) Post(f func()) {
	if f == nil {
		return
	}
	d.postMu.Lock()
	d.postQ = append(d.postQ, f)
	d.postMu.Unlock()
	if d.Host.Wake != nil {
		d.Host.Wake()
	}
}

// RunPosted drains callbacks queued by worker goroutines.
func (d *Desktop) RunPosted() {
	for {
		d.postMu.Lock()
		if len(d.postQ) == 0 {
			d.postMu.Unlock()
			return
		}
		f := d.postQ[0]
		d.postQ = d.postQ[1:]
		d.postMu.Unlock()
		f()
	}
}

func (d *Desktop) NeedsRedraw() bool {
	return atomic.SwapInt32(&d.dirty, 0) != 0
}

func (d *Desktop) taskbarTop() int { return d.H - taskbarH }

func (d *Desktop) workspace() ui.Rect {
	return ui.Rect{0, 0, d.W, d.taskbarTop()}
}

func (d *Desktop) Open(app App) *Window {
	if app == nil {
		return nil
	}
	w := &Window{
		App:       app,
		MinW:      220,
		MinH:      140,
		Resizable: true,
		Workspace: d.ws,
		menuOpen:  -1,
		created:   time.Now(),
	}
	if s, ok := app.(WindowSizer); ok {
		w.W, w.H = s.DefaultSize()
		w.MinW, w.MinH = s.MinSize()
		w.Resizable = s.Resizable()
	} else {
		w.W, w.H = 640, 440
	}
	if w.W > d.W-20 {
		w.W = d.W - 20
	}
	if w.H > d.taskbarTop()-20 {
		w.H = d.taskbarTop() - 20
	}
	w.X = (d.W - w.W) / 2
	w.Y = (d.taskbarTop() - w.H) / 2
	n := 0
	for _, other := range d.windows {
		if !other.Modal && other.Workspace == d.ws {
			n++
		}
	}
	w.X += (n % 6) * 24
	w.Y += (n % 6) * 20
	if w.X+w.W > d.W-8 {
		w.X = d.W - w.W - 8
	}
	if w.Y+w.H > d.taskbarTop()-8 {
		w.Y = d.taskbarTop() - w.H - 8
	}
	if w.X < 8 {
		w.X = 8
	}
	if w.Y < 8 {
		w.Y = 8
	}
	if w.Modal {
		w.X = (d.W - w.W) / 2
		w.Y = (d.taskbarTop() - w.H) / 2
	}
	d.windows = append(d.windows, w)
	d.refreshMenus(w)
	if w.Modal {
		d.modal = w
		d.startOpen = false
	}
	d.active = w
	d.closeMenusExcept(w)
	d.Invalidate()
	if client := w.ClientRect(); client.W > 0 && client.H > 0 {
		w.App.Resized(d, w, client)
	}
	return w
}

// OpenModal opens a dialog, dims nothing (classic Win95) and blocks the rest
// of the desktop until it is closed.
func (d *Desktop) OpenModal(app App) *Window {
	prev := d.active
	w := d.Open(app)
	w.Modal = true
	w.Resizable = false
	w.prevActive = prev
	w.X = (d.W - w.W) / 2
	w.Y = (d.taskbarTop() - w.H) / 2
	if w.Y < 4 {
		w.Y = 4
	}
	d.modal = w
	d.modals = append(d.modals, w)
	d.startOpen = false
	d.startSub = ""
	d.active = w
	return w
}

// WindowSizer lets an application choose its initial size and constraints.
type WindowSizer interface {
	DefaultSize() (w, h int)
	MinSize() (w, h int)
	Resizable() bool
}

type Ticker interface {
	Tick(d *Desktop, w *Window, now time.Time)
}

func (d *Desktop) Tick(now time.Time) {
	clock := d.formatClock(now)
	if clock != d.clock {
		d.clock = clock
		d.Invalidate()
	}
	sec := now.Unix()
	if sec != d.lastSecond {
		d.lastSecond = sec
		oldCPU, oldMem := d.cpuPct, d.memPct
		d.sampleSystem()
		if d.cpuPct != oldCPU || d.memPct != oldMem {
			d.Invalidate()
		}
		d.pollNotifications()
		if !now.Before(d.netNext) {
			d.netNext = now.Add(12 * time.Second)
			d.checkNetwork()
		}
		d.refreshShortcuts(false)
		for _, w := range d.windows {
			if t, ok := w.App.(Ticker); ok {
				t.Tick(d, w, now)
			}
		}
	}
}

// Animate advances time-based visual effects. The host calls it on a short
// frame ticker; the desktop stays mostly idle when nothing is animating.
func (d *Desktop) Animate(now time.Time) {
	if d.wsToast != "" && !now.Before(d.wsToastUntil) {
		d.wsToast = ""
		d.Invalidate()
	}
	if d.prank != nil {
		d.prank.animate(d, now)
		return
	}
	if d.credits != nil {
		// Keep redrawing so the credits scroll smoothly.
		d.Invalidate()
		return
	}
	if d.nuke {
		if now.Sub(d.nukeAt) >= 1600*time.Millisecond {
			d.nuke = false
			d.showBSODText("System Override: Nuclear Strike Confirmed.")
			return
		}
		if now.Sub(d.nukeStep) >= 340*time.Millisecond {
			d.nukeStep = now
			d.Invalidate()
		}
		return
	}
	if d.bsod {
		// Redraw slowly so the "Press any key" prompt keeps blinking.
		if now.Sub(d.bsodStep) >= 400*time.Millisecond {
			d.bsodStep = now
			d.Invalidate()
		}
		return
	}
	if d.macro != nil {
		d.macro.step(d, now)
	}
	if len(d.notices) > 0 && d.visible() {
		if d.noticeUntil.IsZero() {
			d.noticeUntil = now.Add(noticeLifetime)
		} else if now.After(d.noticeUntil) {
			d.notices = d.notices[1:]
			if len(d.notices) > 0 {
				d.noticeUntil = now.Add(noticeLifetime)
			} else {
				d.noticeUntil = time.Time{}
			}
			d.Invalidate()
		}
	}
	if d.sleepPending {
		d.runSleep()
		return
	}
	if d.saver {
		if now.Sub(d.saverStep) < 33*time.Millisecond {
			return
		}
		d.stepSaver(now)
		d.Invalidate()
		return
	}
	// 沙盒桌面不自动启动屏保：避免沙盒看起来像“假死”，也避免白白占用渲染
	if d.saverStyle > 0 && !d.nested && !d.a11yReduceMotion && !d.lastInput.IsZero() && now.Sub(d.lastInput) >= d.saverWait {
		d.startSaver(now)
		d.Invalidate()
	}
	if d.spotlight != nil && d.spotlight.active {
		d.spotlight.refreshIndexing(now)
	}
	// Give live apps (browser timers, games) a chance to advance. Snapshot the
	// window list because an animator may post callbacks that open dialogs.
	windows := append([]*Window(nil), d.windows...)
	for _, w := range windows {
		if w.App == nil || w.Minimized {
			continue
		}
		if an, ok := w.App.(Animator); ok {
			an.Animate(d, w, now)
		}
	}
}

func (d *Desktop) bringToFront(w *Window) {
	if w == nil {
		return
	}
	if w.Workspace != d.ws {
		d.ws = w.Workspace
	}
	if w.Minimized {
		w.Minimized = false
	}
	out := make([]*Window, 0, len(d.windows))
	for _, o := range d.windows {
		if o != w {
			out = append(out, o)
		}
	}
	out = append(out, w)
	d.windows = out
	d.active = w
	d.Invalidate()
}

func (d *Desktop) closeMenusExcept(keep *Window) {
	for _, w := range d.windows {
		if w != keep {
			w.menuOpen = -1
		}
	}
}

func (d *Desktop) removeWindow(w *Window, callClose bool) {
	if callClose {
		w.App.Close()
	}
	for i, o := range d.windows {
		if o == w {
			d.windows = append(d.windows[:i], d.windows[i+1:]...)
			break
		}
	}
	if d.modal == w {
		for i := len(d.modals) - 1; i >= 0; i-- {
			if d.modals[i] == w {
				d.modals = append(d.modals[:i], d.modals[i+1:]...)
				break
			}
		}
		d.modal = nil
		if len(d.modals) > 0 {
			d.modal = d.modals[len(d.modals)-1]
		}
	}
	if d.capture == w {
		d.capture = nil
	}
	if d.active == w {
		d.active = d.modal
		if d.active == nil && w.prevActive != nil {
			found := false
			for _, o := range d.windows {
				if o == w.prevActive {
					found = true
					break
				}
			}
			if found {
				d.active = w.prevActive
			}
		}
		if d.active == nil {
			for i := len(d.windows) - 1; i >= 0; i-- {
				c := d.windows[i]
				if !c.Minimized && !c.Modal && c.Workspace == d.ws {
					d.active = c
					break
				}
			}
		}
	}
	d.Invalidate()
}

func (d *Desktop) CloseWindow(w *Window) {
	if w == nil {
		return
	}
	if r, ok := w.App.(CloseRequester); ok {
		if !r.RequestClose(d, w) {
			return
		}
	}
	d.removeWindow(w, true)
}

func (d *Desktop) CloseWindowForced(w *Window) {
	d.removeWindow(w, true)
}

func (d *Desktop) Windows() []*Window { return d.windows }

func (d *Desktop) Active() *Window { return d.active }

func (d *Desktop) SetHand(v bool) { d.hand = v }

func (d *Desktop) refreshMenus(w *Window) {
	if p, ok := w.App.(MenuProvider); ok {
		w.menus = p.Menus(d, w)
	} else {
		w.menus = nil
	}
	if w.menuOpen >= len(w.menus) {
		w.menuOpen = -1
	}
}

func (d *Desktop) frameIcon(w *Window) ui.IconKind { return w.App.Icon() }

func (d *Desktop) MenuHeight(w *Window) int {
	if len(w.menus) > 0 {
		return menuBarH
	}
	return 0
}
