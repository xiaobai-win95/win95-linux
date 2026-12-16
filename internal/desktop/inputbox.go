package desktop

import (
	"strings"

	"win95linux/internal/ui"
)

type InputBoxApp struct {
	Base
	d        *Desktop
	title    string
	prompt   string
	value    []rune
	caret    int
	cb       func(string, bool)
	validate func(string) string
	win      *Window
	press    string
	err      string
	mask     bool

	fieldR, okR, cancelR ui.Rect
}

func (d *Desktop) InputBox(title, prompt, initial string, cb func(string, bool)) *Window {
	return d.inputBox(title, prompt, initial, nil, cb)
}

// InputBoxChecked is InputBox with a custom validator. The validator returns
// an error message for invalid input, or "" to accept.
func (d *Desktop) InputBoxChecked(title, prompt, initial string, validate func(string) string, cb func(string, bool)) *Window {
	return d.inputBox(title, prompt, initial, validate, cb)
}

// PasswordBox asks for a password with the input masked by asterisks.
func (d *Desktop) PasswordBox(title, prompt string, cb func(string, bool)) *Window {
	w := d.inputBox(title, prompt, "", nil, cb)
	if w != nil {
		if a, ok := w.App.(*InputBoxApp); ok {
			a.mask = true
		}
	}
	return w
}

// PasswordBoxChecked is PasswordBox with a custom validator.
func (d *Desktop) PasswordBoxChecked(title, prompt string, validate func(string) string, cb func(string, bool)) *Window {
	w := d.inputBox(title, prompt, "", validate, cb)
	if w != nil {
		if a, ok := w.App.(*InputBoxApp); ok {
			a.mask = true
		}
	}
	return w
}

func (d *Desktop) inputBox(title, prompt, initial string, validate func(string) string, cb func(string, bool)) *Window {
	a := &InputBoxApp{d: d, title: title, prompt: prompt, cb: cb, validate: validate}
	a.value = []rune(initial)
	a.caret = len(a.value)
	w := d.OpenModal(a)
	a.win = w
	return w
}

func (a *InputBoxApp) Title() string           { return a.title }
func (a *InputBoxApp) Icon() ui.IconKind       { return ui.IcoInfo }
func (a *InputBoxApp) DefaultSize() (int, int) { return 440, 176 }
func (a *InputBoxApp) MinSize() (int, int)     { return 440, 176 }
func (a *InputBoxApp) Resizable() bool         { return false }

func (a *InputBoxApp) Paint(d *Desktop, w *Window, c *ui.Canvas, r ui.Rect) {
	c.FillRect(r, ui.ColFace)
	f := ui.DefaultFont()
	f.TextClip(c, r.X+16, r.Y+14, r.W-32, a.prompt, ui.ColText)

	a.fieldR = ui.Rect{r.X + 16, r.Y + 40, r.W - 32, 27}
	d.imeFocus(w, a.fieldR, a.insertText)
	c.FillRect(a.fieldR, ui.ColField)
	c.Sunken(a.fieldR)
	shown := string(a.value)
	if a.mask {
		shown = strings.Repeat("*", len(a.value))
	}
	f.TextClip(c, a.fieldR.X+5, a.fieldR.Y+5, a.fieldR.W-10, shown, ui.ColText)
	before := string(a.value[:a.caret])
	if a.mask {
		before = strings.Repeat("*", a.caret)
	}
	cx := a.fieldR.X + 5 + f.Width(before)
	if cx < a.fieldR.Right()-4 {
		c.VLine(cx, a.fieldR.Y+4, 18, ui.ColText)
	}

	a.okR = ui.Rect{r.Right() - 196, r.Bottom() - 42, 84, 26}
	a.cancelR = ui.Rect{r.Right() - 104, r.Bottom() - 42, 84, 26}
	ui.Button(c, a.okR, d.tr("确定"), a.press == "ok", true)
	ui.Button(c, a.cancelR, d.tr("取消"), a.press == "cancel", true)
	if a.err != "" {
		f.TextClip(c, r.X+16, r.Y+74, r.W-32, a.err, ui.ColRed)
	}
}

func (a *InputBoxApp) Mouse(d *Desktop, w *Window, client ui.Rect, ev MouseEvent) {
	if ev.Button != 1 {
		return
	}
	switch ev.Kind {
	case MouseDown:
		a.press = ""
		switch {
		case a.okR.Contains(ev.X, ev.Y):
			a.press = "ok"
		case a.cancelR.Contains(ev.X, ev.Y):
			a.press = "cancel"
		}
	case MouseUp:
		p := a.press
		a.press = ""
		switch p {
		case "ok":
			if a.okR.Contains(ev.X, ev.Y) {
				a.accept()
			}
		case "cancel":
			if a.cancelR.Contains(ev.X, ev.Y) {
				a.finish(false)
			}
		}
	}
}

func (a *InputBoxApp) accept() {
	name := strings.TrimSpace(string(a.value))
	if a.mask {
		name = string(a.value)
	}
	if a.validate != nil {
		if msg := a.validate(name); msg != "" {
			a.err = msg
			a.d.Invalidate()
			return
		}
		a.finish(true)
		return
	}
	if a.mask {
		a.finish(true)
		return
	}
	switch {
	case name == "":
		a.err = a.d.tr("名称不能为空。")
	case name == "." || name == "..":
		a.err = a.d.tr("这个名称无效。")
	case strings.ContainsAny(name, "/\\\x00"):
		a.err = a.d.tr("名称中不能包含斜杠。")
	case len([]rune(name)) > 200:
		a.err = a.d.tr("名称太长了。")
	default:
		a.finish(true)
		return
	}
	a.d.Invalidate()
}

func (a *InputBoxApp) finish(ok bool) {
	name := strings.TrimSpace(string(a.value))
	win, cb := a.win, a.cb
	if win != nil {
		a.d.CloseWindowForced(win)
	}
	if cb != nil {
		cb(name, ok)
	}
}

func (a *InputBoxApp) Key(d *Desktop, w *Window, ev KeyEvent) bool {
	switch ev.Name {
	case "Esc":
		a.finish(false)
		return true
	case "Enter":
		a.accept()
		return true
	case "Backspace":
		if a.caret > 0 {
			a.value = append(a.value[:a.caret-1], a.value[a.caret:]...)
			a.caret--
		}
		return true
	case "Delete":
		if a.caret < len(a.value) {
			a.value = append(a.value[:a.caret], a.value[a.caret+1:]...)
		}
		return true
	case "Left":
		if a.caret > 0 {
			a.caret--
		}
		return true
	case "Right":
		if a.caret < len(a.value) {
			a.caret++
		}
		return true
	case "Home":
		a.caret = 0
		return true
	case "End":
		a.caret = len(a.value)
		return true
	}
	if ev.Rune >= 32 && !ev.Ctrl && !ev.Alt {
		a.value = append(a.value, 0)
		copy(a.value[a.caret+1:], a.value[a.caret:])
		a.value[a.caret] = ev.Rune
		a.caret++
		a.err = ""
		return true
	}
	return false
}

func (a *InputBoxApp) insertText(text string) {
	for _, r := range []rune(text) {
		a.value = append(a.value, 0)
		copy(a.value[a.caret+1:], a.value[a.caret:])
		a.value[a.caret] = r
		a.caret++
	}
	a.err = ""
	a.d.Invalidate()
}

func (a *InputBoxApp) Close() {}
