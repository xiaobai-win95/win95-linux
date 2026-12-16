package desktop

import (
	"strings"

	"win95linux/internal/ime"
	"win95linux/internal/ui"
)

type pinyinState struct {
	enabled    bool
	owner      *Window
	overlay    string
	anchor     ui.Rect
	insert     func(string)
	engine     *ime.Engine
	candidates []ime.Candidate
	sel        int
	rects      []ui.Rect
	window     ui.Rect
}

func (d *Desktop) imeFocus(w *Window, anchor ui.Rect, insert func(string)) {
	if d.ime.owner != w || d.ime.overlay != "" {
		d.ime.engine = nil
		d.ime.candidates = nil
		d.ime.sel = 0
	}
	d.ime.overlay = ""
	d.ime.owner = w
	d.ime.anchor = anchor
	d.ime.insert = insert
}

// imeFocusOverlay attaches the input method to a desktop-level overlay (for
// example the spotlight search box) that is not backed by a Window.
func (d *Desktop) imeFocusOverlay(name string, anchor ui.Rect, insert func(string)) {
	if d.ime.overlay != name || d.ime.owner != nil {
		d.ime.engine = nil
		d.ime.candidates = nil
		d.ime.sel = 0
	}
	d.ime.overlay = name
	d.ime.owner = nil
	d.ime.anchor = anchor
	d.ime.insert = insert
}

func (d *Desktop) imeOverlayActive(name string) bool {
	switch name {
	case "spotlight":
		return d.spotlight != nil && d.spotlight.active
	}
	return false
}

// imeBlur detaches the input method from w when its text field loses focus,
// so typing letters no longer starts a composition in a hidden field.
func (d *Desktop) imeBlur(w *Window) {
	if w != nil && d.ime.owner == w {
		d.ime.engine = nil
		d.ime.candidates = nil
		d.ime.sel = 0
		d.ime.insert = nil
		d.ime.owner = nil
		d.ime.anchor = ui.Rect{}
	}
}

func (d *Desktop) imeCurrent() *Window {
	if d.modal != nil {
		return d.modal
	}
	return d.active
}

func (d *Desktop) imeComposing() bool {
	return d.ime.engine != nil && d.ime.engine.Composition() != ""
}

func (d *Desktop) imeCommit(text string) {
	d.ime.engine = nil
	d.ime.candidates = nil
	d.ime.sel = 0
	d.ime.rects = nil
	d.ime.window = ui.Rect{}
	if text != "" && d.ime.insert != nil {
		d.ime.insert(text)
	}
}

func (d *Desktop) toggleIME() {
	d.ime.enabled = !d.ime.enabled
	if !d.ime.enabled {
		d.imeCommit("")
	}
	d.Invalidate()
}

func (d *Desktop) imeMoveSel(delta int) {
	n := len(d.ime.candidates)
	if n == 0 {
		return
	}
	d.ime.sel = (d.ime.sel + delta + n) % n
	d.Invalidate()
}

func (d *Desktop) imeHandle(ev KeyEvent) bool {
	if ev.Ctrl && ev.Shift && !ev.Alt && (ev.Name == "Space" || ev.Rune == ' ') {
		d.toggleIME()
		return true
	}
	if !d.ime.enabled || d.ime.insert == nil || ev.Ctrl || ev.Alt {
		return false
	}
	if d.ime.overlay != "" {
		if !d.imeOverlayActive(d.ime.overlay) {
			return false
		}
	} else {
		w := d.imeCurrent()
		if w == nil || w.Minimized || d.ime.owner != w {
			return false
		}
	}
	composing := d.imeComposing()
	if ev.Name == "Esc" && composing {
		d.imeCommit("")
		return true
	}
	if composing {
		switch ev.Name {
		case "Up":
			d.imeMoveSel(-1)
			return true
		case "Down":
			d.imeMoveSel(1)
			return true
		}
	}
	key := ""
	switch ev.Name {
	case "Backspace":
		if composing {
			key = "Backspace"
		}
	case "Space":
		if composing {
			if d.ime.sel > 0 {
				if text := d.ime.engine.CommitCandidate(d.ime.sel); text != "" {
					d.imeCommit(text)
					return true
				}
			}
			key = "Space"
		}
	case "Enter":
		if composing {
			if d.ime.sel > 0 {
				if text := d.ime.engine.CommitCandidate(d.ime.sel); text != "" {
					d.imeCommit(text)
					return true
				}
			}
			key = "Enter"
		}
	default:
		r := ev.Rune
		if r == 0 && len([]rune(ev.Name)) == 1 {
			r = []rune(ev.Name)[0]
		}
		if r >= 'A' && r <= 'Z' {
			r += 'a' - 'A'
		}
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			key = string(r)
		} else if composing && r >= 32 {
			d.imeCommit(d.ime.engine.Composition())
			return false
		}
	}
	if key == "" {
		return false
	}
	if d.ime.engine == nil {
		d.ime.engine = ime.New()
	}
	result := d.ime.engine.Handle(key)
	if !result.Handled {
		return false
	}
	d.ime.candidates = result.Candidates
	d.ime.sel = 0
	if result.Committed != "" {
		d.imeCommit(result.Committed)
	}
	return true
}

func (d *Desktop) imeTrayRect() ui.Rect {
	lan := d.lanTrayRect()
	return ui.Rect{lan.X - 34, lan.Y, 30, lan.H}
}

func (d *Desktop) drawIMETray(c *ui.Canvas) {
	r := d.imeTrayRect()
	c.FillRect(r, ui.ColFace)
	c.Sunken(r)
	label := "EN"
	if d.ime.enabled {
		label = "拼"
	}
	f := ui.DefaultFont()
	f.Text(c, r.X+(r.W-f.Width(label))/2, r.Y+4, label, ui.ColText)
}

func (d *Desktop) imeMouse(ev MouseEvent) bool {
	if ev.Kind != MouseDown || ev.Button != 1 || !d.imeComposing() {
		return false
	}
	for i, r := range d.ime.rects {
		if r.Contains(ev.X, ev.Y) && i < len(d.ime.candidates) {
			d.imeCommit(d.ime.candidates[i].Text)
			return true
		}
	}
	return false
}

func (d *Desktop) drawIME(c *ui.Canvas) {
	d.ime.rects = nil
	d.ime.window = ui.Rect{}
	if !d.ime.enabled || !d.imeComposing() {
		return
	}
	if d.ime.overlay != "" {
		if !d.imeOverlayActive(d.ime.overlay) {
			return
		}
	} else if d.imeCurrent() != d.ime.owner {
		return
	}
	f := ui.DefaultFont()
	comp := strings.Join(d.ime.engine.Syllables(), " ")
	width := f.Width(comp) + 18
	for _, candidate := range d.ime.candidates {
		width += f.Width(candidate.Text) + 28
	}
	width = maxInt(150, minInt(width, d.W-8))
	height := 50
	x := maxInt(4, minInt(d.ime.anchor.X, d.W-width-4))
	y := d.ime.anchor.Y - height - 4
	if y < 4 {
		y = minInt(d.ime.anchor.Bottom()+4, d.taskbarTop()-height-4)
	}
	r := ui.Rect{x, y, width, height}
	d.ime.window = r
	c.FillRect(ui.Rect{r.X + 2, r.Y + 2, r.W, r.H}, ui.ColShadow)
	c.FillRect(r, ui.ColFace)
	c.Frame(r, ui.ColDark)
	hint := "↑↓ 选择 · Enter 确认"
	if width-f.Width(comp)-18 >= f.Width(hint)+8 {
		f.TextClip(c, r.X+6, r.Y+4, r.W-12-f.Width(hint)-6, comp, ui.ColText)
		f.TextRight(c, r.Right()-6, r.Y+4, hint, ui.ColShadow)
	} else {
		f.TextClip(c, r.X+6, r.Y+4, r.W-12, comp, ui.ColText)
	}
	xx := r.X + 5
	for i, candidate := range d.ime.candidates {
		label := string(rune('1' + i))
		if i == 9 {
			label = "0"
		}
		label += " " + candidate.Text
		w := f.Width(label) + 10
		if xx+w > r.Right()-4 {
			break
		}
		cr := ui.Rect{xx, r.Y + 25, w, 20}
		if i == d.ime.sel {
			c.FillRect(cr, ui.ColNavy)
			c.Frame(cr, ui.ColDark)
			f.Text(c, cr.X+4, cr.Y+3, label, ui.ColWhite)
		} else {
			c.FillRect(cr, ui.ColField)
			c.Frame(cr, ui.ColShadow)
			f.Text(c, cr.X+4, cr.Y+3, label, ui.ColText)
		}
		d.ime.rects = append(d.ime.rects, cr)
		xx += w + 3
	}
}
