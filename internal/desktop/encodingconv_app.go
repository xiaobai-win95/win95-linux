package desktop

import (
	"strings"

	"win95linux/internal/encodingconv"
	"win95linux/internal/ui"
)

// EncodingConvApp converts between plain text and common byte/code
// representations (UTF-8, UTF-16LE/BE, Unicode code points, Base64 and GBK).
// It deliberately warns the user whenever the result may be garbled text
// (乱码), for example when UTF-8 bytes are interpreted as UTF-16 or GBK.
type EncodingConvApp struct {
	Base
	d   *Desktop
	win *Window

	input    []rune
	caret    int
	inFmt    int
	outFmt   int
	result   encodingconv.Result
	status   string
	formats  []encodingconv.Format

	inFocus  bool
	showIn   bool
	showOut  bool
	inSel    int
	outSel   int
	inItems  []ui.Rect
	outItems []ui.Rect

	inFieldR, outFieldR         ui.Rect
	inBtnR, outBtnR             ui.Rect
	inDropR, outDropR           ui.Rect
	btnConvert, btnSwap         ui.Rect
	btnUTF16, btnCopy, btnClear ui.Rect
	btnClose                    ui.Rect
}

func (d *Desktop) openEncodingConv() *EncodingConvApp {
	for _, w := range d.windows {
		if a, ok := w.App.(*EncodingConvApp); ok {
			d.bringToFront(w)
			return a
		}
	}
	a := &EncodingConvApp{d: d, formats: encodingconv.Formats(), inSel: -1, outSel: -1}
	a.reconvert()
	a.win = d.Open(a)
	return a
}

func (a *EncodingConvApp) Title() string           { return "编码转换器" }
func (a *EncodingConvApp) Icon() ui.IconKind       { return ui.IcoFile }
func (a *EncodingConvApp) DefaultSize() (int, int) { return 720, 560 }
func (a *EncodingConvApp) MinSize() (int, int)     { return 560, 440 }
func (a *EncodingConvApp) Resizable() bool         { return true }

func (a *EncodingConvApp) Menus(d *Desktop, w *Window) []Menu {
	return []Menu{
		{Label: "文件(F)", Items: []MenuItem{
			{Label: "复制结果(C)", Accel: "Ctrl+C", Enabled: a.result.Output != "", Action: func() { a.copyResult(d) }},
			{Label: "清空输入", Enabled: true, Action: func() { a.clearInput(d) }},
			{Separator: true},
			{Label: "关闭(X)", Enabled: true, Action: func() { d.CloseWindow(w) }},
		}},
		{Label: "转换(T)", Items: []MenuItem{
			{Label: "立即转换(F9)", Enabled: true, Action: func() { a.reconvert(); d.Invalidate() }},
			{Label: "交换输入/输出格式", Enabled: true, Action: func() { a.swapFormats(d) }},
			{Label: "UTF-8 → UTF-16 LE", Enabled: true, Action: func() { a.quickUTF16(d) }},
		}},
		{Label: "帮助(H)", Items: []MenuItem{
			{Label: "关于编码转换器(A)", Enabled: true, Action: func() {
				d.MessageBox("关于编码转换器",
					"编码转换器\n\n"+
						"· 输入文字或编码，选择输入/输出格式，即可互相转换；\n"+
						"· 支持 UTF-8 / UTF-16LE / UTF-16BE 十六进制、Unicode 码点、\n"+
						"  Base64 与 GBK 十六进制；\n"+
						"· “UTF-8 → UTF-16”可把输入的中文直接转成 UTF-16 编码；\n"+
						"· 当字节与所选格式不匹配、或字符无法表示时，会显示红色\n"+
						"  警告提醒可能出现乱码（乱码）；\n"+
						"· 输入框支持内置中文拼音输入法（Ctrl+Shift+Space 切换）。",
					IconInfo, []string{"确定"}, nil)
			}},
		}},
	}
}

// reconvert runs the conversion on the current input and formats.
func (a *EncodingConvApp) reconvert() {
	if len(a.formats) == 0 {
		return
	}
	if a.inFmt >= len(a.formats) {
		a.inFmt = 0
	}
	if a.outFmt >= len(a.formats) {
		a.outFmt = 0
	}
	a.result = encodingconv.Convert(string(a.input), a.formats[a.inFmt], a.formats[a.outFmt])
	if len(a.result.Warnings) > 0 {
		a.status = "⚠ 可能出现乱码，请查看下方警告。"
	} else {
		a.status = a.result.Summary
	}
}

func (a *EncodingConvApp) swapFormats(d *Desktop) {
	a.inFmt, a.outFmt = a.outFmt, a.inFmt
	a.input = []rune(a.result.Output)
	a.caret = len(a.input)
	a.reconvert()
	d.Invalidate()
}

func (a *EncodingConvApp) quickUTF16(d *Desktop) {
	a.inFmt = indexOfFormat(a.formats, encodingconv.Text)
	a.outFmt = indexOfFormat(a.formats, encodingconv.HexUTF16LE)
	a.reconvert()
	d.Invalidate()
}

func indexOfFormat(formats []encodingconv.Format, f encodingconv.Format) int {
	for i, v := range formats {
		if v == f {
			return i
		}
	}
	return 0
}

func (a *EncodingConvApp) copyResult(d *Desktop) {
	if a.result.Output == "" {
		return
	}
	clipboardWrite(a.result.Output)
	d.Notify("编码转换器", "结果已复制到剪贴板。")
}

func (a *EncodingConvApp) clearInput(d *Desktop) {
	a.input = nil
	a.caret = 0
	a.reconvert()
	d.Invalidate()
}

func (a *EncodingConvApp) layout(client ui.Rect) {
	rowY := client.Y + 54
	half := (client.W - 36) / 2
	a.inBtnR = ui.Rect{client.X + 12, rowY, half, 26}
	a.outBtnR = ui.Rect{a.inBtnR.Right() + 12, rowY, half, 26}

	fieldY := rowY + 40
	// Reserve room at the bottom for the status line and the warning box,
	// which can wrap to multiple lines when the result may be garbled.
	fieldH := (client.H - 290) / 2
	if fieldH < 40 {
		fieldH = 40
	}
	a.inFieldR = ui.Rect{client.X + 12, fieldY, client.W - 24, fieldH}
	a.outFieldR = ui.Rect{client.X + 12, a.inFieldR.Bottom() + 22, client.W - 24, fieldH}

	by := a.outFieldR.Bottom() + 8
	bw, gap := 96, 8
	a.btnConvert = ui.Rect{client.X + 12, by, 96, 28}
	a.btnSwap = ui.Rect{a.btnConvert.Right() + gap, by, bw, 28}
	a.btnUTF16 = ui.Rect{a.btnSwap.Right() + gap, by, 132, 28}
	a.btnCopy = ui.Rect{a.btnUTF16.Right() + gap, by, 96, 28}
	a.btnClear = ui.Rect{a.btnCopy.Right() + gap, by, 80, 28}
	a.btnClose = ui.Rect{client.Right() - 12 - 72, by, 72, 28}

	a.inDropR = ui.Rect{a.inBtnR.X, a.inBtnR.Bottom(), a.inBtnR.W, len(a.formats) * 22}
	a.outDropR = ui.Rect{a.outBtnR.X, a.outBtnR.Bottom(), a.outBtnR.W, len(a.formats) * 22}
}

func (a *EncodingConvApp) Paint(d *Desktop, w *Window, c *ui.Canvas, client ui.Rect) {
	a.layout(client)
	c.FillRect(client, ui.ColFace)
	f := ui.DefaultFont()

	header := ui.Rect{client.X, client.Y, client.W, 46}
	c.TitleBar(header, 0x1F3864, 0x2F5496)
	ui.DrawIcon32(c, ui.IcoFile, header.X+12, header.Y+7, false)
	f.TextBold(c, header.X+56, header.Y+6, "编码转换器", ui.ColWhite)
	f.TextClip(c, header.X+56, header.Y+25, header.W-64, "文字 ⇄ 编码 · UTF-8 / UTF-16 / 码点 / Base64 / GBK", 0xC8DCFF)

	// Format selector buttons.
	a.drawFormatButton(c, a.inBtnR, "输入格式", a.inFmt, a.showIn)
	a.drawFormatButton(c, a.outBtnR, "输出格式", a.outFmt, a.showOut)

	// Input field (editable, supports the built-in Chinese IME).
	a.drawField(c, a.inFieldR, string(a.input), a.caret, a.inFocus, "输入文字或编码…")
	d.imeFocus(w, a.inFieldR, a.insertText)

	// Output field (read-only, wrapped to multiple lines).
	c.FillRect(a.outFieldR, ui.ColField)
	c.Sunken(a.outFieldR)
	f.Text(c, a.outFieldR.X+8, a.outFieldR.Y+5, "转换结果：", ui.ColShadow)
	outLines := wrapConvLines(f, a.result.Output, a.outFieldR.W-16)
	maxLines := (a.outFieldR.H - 26) / 16
	if maxLines < 1 {
		maxLines = 1
	}
	for i, line := range outLines {
		if i >= maxLines {
			break
		}
		f.TextClip(c, a.outFieldR.X+8, a.outFieldR.Y+21+i*16, a.outFieldR.W-16, line, ui.ColText)
	}

	ui.Button(c, a.btnConvert, "转换(F9)", false, true)
	ui.Button(c, a.btnSwap, "⇄ 交换", false, true)
	ui.Button(c, a.btnUTF16, "UTF-8→UTF-16", false, true)
	ui.Button(c, a.btnCopy, "复制结果", false, a.result.Output != "")
	ui.Button(c, a.btnClear, "清空", false, true)
	ui.Button(c, a.btnClose, "关闭", false, true)

	// Status / warning line.
	warn := len(a.result.Warnings) > 0
	statusCol := ui.ColShadow
	if warn {
		statusCol = ui.ColRed
	}
	f.TextClip(c, client.X+12, a.btnConvert.Bottom()+6, client.W-24, a.status, statusCol)

	// Warning box, only when the result may be garbled.
	warnR := ui.Rect{client.X + 12, a.btnConvert.Bottom() + 26, client.W - 24, client.Bottom() - (a.btnConvert.Bottom() + 26) - 6}
	if warnR.H < 20 {
		warnR.H = 20
	}
	if warn {
		c.FillRect(warnR, 0xFFE0E0)
		c.Frame(warnR, ui.ColRed)
		f.TextBold(c, warnR.X+8, warnR.Y+4, "⚠ 警告：结果可能出现乱码（乱码）", ui.ColRed)
		line := 0
		for _, msg := range a.result.Warnings {
			if 24+line*16 >= warnR.H {
				break
			}
			for _, seg := range wrapConvLines(f, "· "+msg, warnR.W-16) {
				if 24+line*16 >= warnR.H {
					break
				}
				f.TextClip(c, warnR.X+8, warnR.Y+24+line*16, warnR.W-16, seg, 0x800000)
				line++
			}
		}
	} else {
		c.FillRect(warnR, ui.ColField)
		c.Sunken(warnR)
		f.TextClip(c, warnR.X+8, warnR.Y+5, warnR.W-16, "✓ 未发现问题，结果可直接复制使用。", ui.ColShadow)
	}

	// Dropdowns are painted last so they overlay all other controls.
	a.inItems, a.outItems = nil, nil
	if a.showIn {
		a.inItems = a.drawDropdown(c, a.inDropR, a.inSel)
	}
	if a.showOut {
		a.outItems = a.drawDropdown(c, a.outDropR, a.outSel)
	}
}

func (a *EncodingConvApp) drawFormatButton(c *ui.Canvas, r ui.Rect, prefix string, idx int, open bool) {
	f := ui.DefaultFont()
	c.FillRect(r, ui.ColField)
	c.Sunken(r)
	label := prefix + "：" + a.formats[idx].Label()
	f.TextClip(c, r.X+6, r.Y+5, r.W-30, label, ui.ColText)
	ax, ay := r.Right()-14, r.Y+r.H/2
	if open {
		ui.Arrow(c, ax-4, ay-2, "up", ui.ColText)
	} else {
		ui.Arrow(c, ax-4, ay-2, "down", ui.ColText)
	}
}

func (a *EncodingConvApp) drawField(c *ui.Canvas, r ui.Rect, text string, caret int, focused bool, placeholder string) {
	f := ui.DefaultFont()
	c.FillRect(r, ui.ColField)
	c.Sunken(r)
	if text == "" {
		f.TextClip(c, r.X+6, r.Y+6, r.W-12, placeholder, ui.ColShadow)
	} else {
		f.TextClip(c, r.X+6, r.Y+6, r.W-12, text, ui.ColText)
	}
	if focused {
		c.Frame(ui.Rect{r.X, r.Y, r.W, r.H}, ui.ColNavy)
		before := text
		if caret < len([]rune(text)) {
			before = string([]rune(text)[:caret])
		}
		cx := r.X + 6 + f.Width(before)
		if cx < r.Right()-4 {
			c.VLine(cx, r.Y+4, 18, ui.ColText)
		}
	}
}

func (a *EncodingConvApp) drawDropdown(c *ui.Canvas, r ui.Rect, sel int) []ui.Rect {
	f := ui.DefaultFont()
	c.FillRect(r, ui.ColFace)
	c.Frame(r, ui.ColDark)
	rects := make([]ui.Rect, 0, len(a.formats))
	for i, format := range a.formats {
		ir := ui.Rect{r.X + 1, r.Y + i*22, r.W - 2, 22}
		if i == sel {
			c.FillRect(ir, ui.ColNavy)
			f.TextClip(c, ir.X+6, ir.Y+3, ir.W-12, format.Label(), ui.ColWhite)
		} else {
			f.TextClip(c, ir.X+6, ir.Y+3, ir.W-12, format.Label(), ui.ColText)
		}
		rects = append(rects, ir)
	}
	return rects
}

// wrapConvLines folds text into lines that fit maxW. Explicit newlines are
// preserved. Long unbroken runs are split by character width.
func wrapConvLines(f *ui.Font, text string, maxW int) []string {
	if text == "" {
		return nil
	}
	var lines []string
	for _, para := range strings.Split(text, "\n") {
		if para == "" {
			lines = append(lines, "")
			continue
		}
		var line strings.Builder
		w := 0
		for _, r := range para {
			rw := f.RuneWidth(r)
			if w+rw > maxW && line.Len() > 0 {
				lines = append(lines, line.String())
				line.Reset()
				w = 0
			}
			line.WriteRune(r)
			w += rw
		}
		if line.Len() > 0 {
			lines = append(lines, line.String())
		}
	}
	return lines
}

func (a *EncodingConvApp) Mouse(d *Desktop, w *Window, client ui.Rect, ev MouseEvent) {
	a.layout(client)
	if ev.Kind == MouseMove {
		return
	}
	if ev.Button != 1 && ev.Kind != MouseWheel {
		return
	}
	if ev.Kind == MouseWheel {
		return
	}

	// Dropdown item selection takes priority.
	if a.showIn {
		for i, r := range a.inItems {
			if r.Contains(ev.X, ev.Y) {
				a.inFmt = i
				a.showIn = false
				a.reconvert()
				d.Invalidate()
				return
			}
		}
		a.showIn = false
	}
	if a.showOut {
		for i, r := range a.outItems {
			if r.Contains(ev.X, ev.Y) {
				a.outFmt = i
				a.showOut = false
				a.reconvert()
				d.Invalidate()
				return
			}
		}
		a.showOut = false
	}

	switch ev.Kind {
	case MouseDown:
		switch {
		case a.inBtnR.Contains(ev.X, ev.Y):
			a.showIn = !a.showIn
			a.showOut = false
			a.inSel = a.inFmt
			d.Invalidate()
			return
		case a.outBtnR.Contains(ev.X, ev.Y):
			a.showOut = !a.showOut
			a.showIn = false
			a.outSel = a.outFmt
			d.Invalidate()
			return
		case a.btnConvert.Contains(ev.X, ev.Y):
			a.reconvert()
			d.Invalidate()
			return
		case a.btnSwap.Contains(ev.X, ev.Y):
			a.swapFormats(d)
			return
		case a.btnUTF16.Contains(ev.X, ev.Y):
			a.quickUTF16(d)
			return
		case a.btnCopy.Contains(ev.X, ev.Y):
			a.copyResult(d)
			return
		case a.btnClear.Contains(ev.X, ev.Y):
			a.clearInput(d)
			return
		case a.btnClose.Contains(ev.X, ev.Y):
			d.CloseWindow(w)
			return
		case a.inFieldR.Contains(ev.X, ev.Y):
			a.inFocus = true
			d.Invalidate()
			return
		default:
			a.inFocus = false
		}
	}
}

func (a *EncodingConvApp) Key(d *Desktop, w *Window, ev KeyEvent) bool {
	if a.showIn || a.showOut {
		items, sel, count := a.inItems, a.inSel, len(a.formats)
		isIn := a.showIn
		if !isIn {
			items, sel = a.outItems, a.outSel
		}
		_ = items
		switch ev.Name {
		case "Esc":
			a.showIn, a.showOut = false, false
			d.Invalidate()
			return true
		case "Up":
			if sel > 0 {
				sel--
			}
			a.setDropSel(isIn, sel)
			d.Invalidate()
			return true
		case "Down":
			if sel < count-1 {
				sel++
			}
			a.setDropSel(isIn, sel)
			d.Invalidate()
			return true
		case "Enter", "Space":
			if sel >= 0 && sel < count {
				if isIn {
					a.inFmt = sel
				} else {
					a.outFmt = sel
				}
				a.showIn, a.showOut = false, false
				a.reconvert()
				d.Invalidate()
			}
			return true
		}
	}
	switch ev.Name {
	case "Esc":
		d.CloseWindow(w)
		return true
	case "F9":
		a.reconvert()
		d.Invalidate()
		return true
	case "Backspace":
		if a.caret > 0 {
			a.input = append(a.input[:a.caret-1], a.input[a.caret:]...)
			a.caret--
			a.reconvert()
			d.Invalidate()
		}
		return true
	case "Delete":
		if a.caret < len(a.input) {
			a.input = append(a.input[:a.caret], a.input[a.caret+1:]...)
			a.reconvert()
			d.Invalidate()
		}
		return true
	case "Left":
		if a.caret > 0 {
			a.caret--
			d.Invalidate()
		}
		return true
	case "Right":
		if a.caret < len(a.input) {
			a.caret++
			d.Invalidate()
		}
		return true
	case "Home":
		a.caret = 0
		d.Invalidate()
		return true
	case "End":
		a.caret = len(a.input)
		d.Invalidate()
		return true
	}
	if ev.Ctrl && (ev.Rune == 'c' || ev.Rune == 'C' || ev.Name == "C") {
		a.copyResult(d)
		return true
	}
	if ev.Ctrl && (ev.Rune == 'a' || ev.Rune == 'A' || ev.Name == "A") {
		a.caret = len(a.input)
		d.Invalidate()
		return true
	}
	if ev.Rune >= 32 && !ev.Ctrl && !ev.Alt {
		a.input = append(a.input, 0)
		copy(a.input[a.caret+1:], a.input[a.caret:])
		a.input[a.caret] = ev.Rune
		a.caret++
		a.reconvert()
		d.Invalidate()
		return true
	}
	return false
}

func (a *EncodingConvApp) setDropSel(isIn bool, sel int) {
	if isIn {
		a.inSel = sel
	} else {
		a.outSel = sel
	}
}

func (a *EncodingConvApp) insertText(text string) {
	for _, r := range []rune(text) {
		a.input = append(a.input, 0)
		copy(a.input[a.caret+1:], a.input[a.caret:])
		a.input[a.caret] = r
		a.caret++
	}
	a.reconvert()
	a.d.Invalidate()
}
