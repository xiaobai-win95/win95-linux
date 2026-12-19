package desktop

import (
	"encoding/binary"
	"fmt"
	"image"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"win95linux/internal/ui"
)

var paintTools = []string{"铅笔", "画刷", "橡皮", "直线", "矩形", "椭圆", "选择", "马赛克"}

var paintColors = []uint32{
	0x000000, 0x808080, 0x800000, 0x808000, 0x008000, 0x008080, 0x000080, 0x800080,
	0xFFFFFF, 0xC0C0C0, 0xFF0000, 0xFFFF00, 0x00FF00, 0x00FFFF, 0x0000FF, 0xFF00FF,
}

const (
	paintPencil = iota
	paintBrush
	paintEraser
	paintLine
	paintRect
	paintEllipse
	paintSelect
	paintMosaic
)

const (
	paintToolbarH = 34
	// The palette needs two rows of swatches plus the status line below them;
	// 60px made the status text overlap the second swatch row.
	paintPaletteH = 80
)

type PaintApp struct {
	Base
	d   *Desktop
	win *Window

	cw, ch int
	pix    []uint32

	tool  int
	color uint32
	brush int

	dragging       bool
	startX, startY int
	lastX, lastY   int
	backup         []uint32

	selX0, selY0, selX1, selY1 int
	hasSel                     bool

	canvasR    ui.Rect
	toolRects  []ui.Rect
	widthRects []ui.Rect
	colorRects []ui.Rect
	press      string
	status     string
	path       string
	shot       bool
}

func NewPaintApp(d *Desktop) *PaintApp {
	return &PaintApp{d: d, color: 0x000000, brush: 3, status: "左键绘制；“选择”框选后可用“马赛克”打码；Ctrl+S 保存 PNG"}
}

func (a *PaintApp) Title() string           { return "画图" }
func (a *PaintApp) Icon() ui.IconKind       { return ui.IcoPaint }
func (a *PaintApp) DefaultSize() (int, int) { return 760, 540 }
func (a *PaintApp) MinSize() (int, int)     { return 620, 380 }
func (a *PaintApp) Resizable() bool         { return true }

func (a *PaintApp) printImage(d *Desktop) {
	title := "画图"
	if a.path != "" {
		title = filepath.Base(a.path)
	}
	c := &ui.Canvas{W: a.cw, H: a.ch, Stride: a.cw, Pix: a.pix}
	d.PrintImage(title, c)
}

func (a *PaintApp) Menus(d *Desktop, w *Window) []Menu {
	return []Menu{
		{Label: "文件(F)", Items: []MenuItem{
			{Label: "新建", Enabled: true, Action: func() { a.newImage(d) }},
			{Label: "打开…", Accel: "Ctrl+O", Enabled: true, Action: func() { a.open(d) }},
			{Label: "保存 PNG", Accel: "Ctrl+S", Enabled: true, Action: func() { a.save(d, false) }},
			{Label: "另存为…", Enabled: true, Action: func() { a.save(d, true) }},
			{Separator: true},
			{Label: "打印(P)…", Accel: "Ctrl+P", Enabled: true, Action: func() { a.printImage(d) }},
			{Separator: true},
			{Label: "退出", Enabled: true, Action: func() { d.CloseWindow(w) }},
		}},
		{Label: "编辑(E)", Items: []MenuItem{
			{Label: "清除图像", Enabled: true, Action: func() { a.newImage(d) }},
		}},
		{Label: "帮助(H)", Items: []MenuItem{
			{Label: "关于画图", Enabled: true, Action: func() {
				d.MessageBox("关于画图",
					"画图\n\n工具：铅笔、画刷、橡皮、直线、矩形、椭圆、选择、马赛克。\n下方调色板选择颜色，“笔宽”按钮调整粗细。\n\n打码：先用“选择”拖出区域，再选“马赛克”点击该区域。\n按 Print Screen 可把整屏截图载入画图。\n\n可用“文件 → 打开”载入 PNG 或 BMP 图片，\n保存时默认写入 PNG（BMP 也可）。",
					IconInfo, []string{"确定"}, nil)
			}},
		}},
	}
}

func paintCanvasRect(client ui.Rect) ui.Rect {
	r := ui.Rect{
		X: client.X + 6,
		Y: client.Y + paintToolbarH,
		W: client.W - 12,
		H: client.H - paintToolbarH - paintPaletteH,
	}
	if r.W < 32 {
		r.W = 32
	}
	if r.H < 32 {
		r.H = 32
	}
	return r
}

func (a *PaintApp) Resized(d *Desktop, w *Window, client ui.Rect) {
	r := paintCanvasRect(client)
	if r.W == a.cw && r.H == a.ch && len(a.pix) > 0 {
		a.canvasR = r
		return
	}
	pix := make([]uint32, r.W*r.H)
	for i := range pix {
		pix[i] = 0xFFFFFF
	}
	mw, mh := a.cw, a.ch
	if mw > r.W {
		mw = r.W
	}
	if mh > r.H {
		mh = r.H
	}
	for y := 0; y < mh; y++ {
		copy(pix[y*r.W:y*r.W+mw], a.pix[y*a.cw:y*a.cw+mw])
	}
	a.pix, a.cw, a.ch = pix, r.W, r.H
	a.canvasR = r
}

func (a *PaintApp) Paint(d *Desktop, w *Window, c *ui.Canvas, r ui.Rect) {
	c.FillRect(r, ui.ColFace)
	f := ui.DefaultFont()

	a.toolRects = a.toolRects[:0]
	toolW := 46
	for i, name := range paintTools {
		br := ui.Rect{r.X + 6 + i*(toolW+2), r.Y + 5, toolW, 24}
		ui.Button(c, br, name, a.tool == i, true)
		a.toolRects = append(a.toolRects, br)
	}

	widths := []int{1, 3, 6}
	a.widthRects = a.widthRects[:0]
	totalW := len(widths)*26 + (len(widths)-1)*2
	x0 := r.Right() - 6 - totalW - 42
	f.Text(c, x0, r.Y+9, "笔宽:", ui.ColText)
	for i, wd := range widths {
		br := ui.Rect{x0 + 42 + i*28, r.Y + 5, 26, 24}
		ui.Button(c, br, strconv.Itoa(wd), a.brush == wd, true)
		a.widthRects = append(a.widthRects, br)
	}

	a.canvasR = paintCanvasRect(r)
	bevel := ui.Rect{a.canvasR.X - 2, a.canvasR.Y - 2, a.canvasR.W + 4, a.canvasR.H + 4}
	c.FillRect(bevel, ui.ColFace)
	c.Sunken(bevel)
	for y := 0; y < a.ch; y++ {
		dst := c.Pix[(a.canvasR.Y+y)*c.Stride+a.canvasR.X:]
		copy(dst[:a.cw], a.pix[y*a.cw:(y+1)*a.cw])
	}
	if a.hasSel || (a.dragging && a.tool == paintSelect) {
		x0, y0, x1, y1 := a.selX0, a.selY0, a.selX1, a.selY1
		if a.dragging && a.tool == paintSelect {
			x0, y0, x1, y1 = a.startX, a.startY, a.lastX, a.lastY
		}
		a.drawSelection(c, x0, y0, x1, y1)
	}

	palY := r.Bottom() - paintPaletteH + 4
	a.colorRects = a.colorRects[:0]
	sw := 20
	for i, col := range paintColors {
		row, idx := i/8, i%8
		cr := ui.Rect{r.X + 6 + idx*(sw+2), palY + row*(sw+2), sw, sw}
		c.FillRect(cr, col)
		c.Frame(cr, ui.ColDark)
		if col == a.color {
			c.Frame(ui.Rect{cr.X - 1, cr.Y - 1, cr.W + 2, cr.H + 2}, ui.ColWhite)
			c.Frame(ui.Rect{cr.X - 2, cr.Y - 2, cr.W + 4, cr.H + 4}, ui.ColDark)
		}
		a.colorRects = append(a.colorRects, cr)
	}

	cur := ui.Rect{r.X + 6 + 8*(sw+2) + 10, palY, 46, 24}
	c.FillRect(cur, a.color)
	c.Frame(cur, ui.ColDark)
	f.Text(c, cur.Right()+8, cur.Y+4, "当前颜色", ui.ColText)

	f.TextClip(c, r.X+8, r.Bottom()-18, r.W-160, a.status, ui.ColText)
	size := fmt.Sprintf("%d × %d", a.cw, a.ch)
	f.TextRight(c, r.Right()-8, r.Bottom()-18, size, ui.ColText)
}

func (a *PaintApp) toCanvas(x, y int) (int, int) {
	cx, cy := x-a.canvasR.X, y-a.canvasR.Y
	if cx < 0 {
		cx = 0
	}
	if cy < 0 {
		cy = 0
	}
	if cx >= a.cw {
		cx = a.cw - 1
	}
	if cy >= a.ch {
		cy = a.ch - 1
	}
	return cx, cy
}

func (a *PaintApp) put(x, y int, col uint32) {
	if x < 0 || y < 0 || x >= a.cw || y >= a.ch {
		return
	}
	a.pix[y*a.cw+x] = col
}

func (a *PaintApp) dot(x, y, radius int, col uint32) {
	if radius < 1 {
		radius = 1
	}
	r := radius - 1
	for dy := -r; dy <= r; dy++ {
		for dx := -r; dx <= r; dx++ {
			if dx*dx+dy*dy <= r*r+1 {
				a.put(x+dx, y+dy, col)
			}
		}
	}
}

func (a *PaintApp) line(x0, y0, x1, y1 int, thickness int, col uint32) {
	dx := abs(x1 - x0)
	sx := 1
	if x0 > x1 {
		sx = -1
	}
	dy := -abs(y1 - y0)
	sy := 1
	if y0 > y1 {
		sy = -1
	}
	err := dx + dy
	for {
		a.dot(x0, y0, thickness, col)
		if x0 == x1 && y0 == y1 {
			break
		}
		e2 := 2 * err
		if e2 >= dy {
			err += dy
			x0 += sx
		}
		if e2 <= dx {
			err += dx
			y0 += sy
		}
	}
}

func (a *PaintApp) rect(x0, y0, x1, y1, thickness int, col uint32) {
	a.line(x0, y0, x1, y0, thickness, col)
	a.line(x0, y1, x1, y1, thickness, col)
	a.line(x0, y0, x0, y1, thickness, col)
	a.line(x1, y0, x1, y1, thickness, col)
}

func (a *PaintApp) ellipse(x0, y0, x1, y1, thickness int, col uint32) {
	cx, cy := (x0+x1)/2, (y0+y1)/2
	rx, ry := abs(x1-x0)/2, abs(y1-y0)/2
	if rx < 2 || ry < 2 {
		a.line(x0, y0, x1, y1, thickness, col)
		return
	}
	steps := (rx + ry) * 3
	if steps < 32 {
		steps = 32
	}
	if steps > 900 {
		steps = 900
	}
	for i := 0; i < steps; i++ {
		t := 2 * math.Pi * float64(i) / float64(steps)
		x := cx + int(math.Round(float64(rx)*math.Cos(t)))
		y := cy + int(math.Round(float64(ry)*math.Sin(t)))
		a.dot(x, y, thickness, col)
	}
}

func (a *PaintApp) drawSelection(c *ui.Canvas, x0, y0, x1, y1 int) {
	if x0 > x1 {
		x0, x1 = x1, x0
	}
	if y0 > y1 {
		y0, y1 = y1, y0
	}
	if x0 < 0 {
		x0 = 0
	}
	if y0 < 0 {
		y0 = 0
	}
	if x1 >= a.cw {
		x1 = a.cw - 1
	}
	if y1 >= a.ch {
		y1 = a.ch - 1
	}
	dash := func(x, y, phase int) {
		col := uint32(0x000000)
		if ((x+y+phase)/3)%2 == 0 {
			col = 0xFFFFFF
		}
		c.Set(a.canvasR.X+x, a.canvasR.Y+y, col)
	}
	for x := x0; x <= x1; x++ {
		dash(x, y0, 0)
		dash(x, y1, 1)
	}
	for y := y0; y <= y1; y++ {
		dash(x0, y, 0)
		dash(x1, y, 1)
	}
}

func (a *PaintApp) mosaicArea(x0, y0, x1, y1, block int) {
	if block < 2 {
		block = 2
	}
	if x0 > x1 {
		x0, x1 = x1, x0
	}
	if y0 > y1 {
		y0, y1 = y1, y0
	}
	if x0 < 0 {
		x0 = 0
	}
	if y0 < 0 {
		y0 = 0
	}
	if x1 >= a.cw {
		x1 = a.cw - 1
	}
	if y1 >= a.ch {
		y1 = a.ch - 1
	}
	for by := y0; by <= y1; by += block {
		ey := by + block
		if ey > y1+1 {
			ey = y1 + 1
		}
		for bx := x0; bx <= x1; bx += block {
			ex := bx + block
			if ex > x1+1 {
				ex = x1 + 1
			}
			var r, g, b, n uint32
			for y := by; y < ey; y++ {
				for x := bx; x < ex; x++ {
					v := a.pix[y*a.cw+x]
					r += v >> 16 & 0xFF
					g += v >> 8 & 0xFF
					b += v & 0xFF
					n++
				}
			}
			if n == 0 {
				continue
			}
			col := r/n<<16 | g/n<<8 | b/n
			for y := by; y < ey; y++ {
				for x := bx; x < ex; x++ {
					a.pix[y*a.cw+x] = col
				}
			}
		}
	}
}

func (a *PaintApp) mosaicAt(cx, cy int) {
	if a.hasSel {
		a.mosaicArea(a.selX0, a.selY0, a.selX1, a.selY1, 9)
		a.status = "已对选区打码；按 Esc 可取消选区"
		return
	}
	a.mosaicArea(cx-18, cy-18, cx+18, cy+18, 8)
	a.status = "马赛克画笔；先用“选择”框选区域可整块打码"
}

func (a *PaintApp) begin(x, y int) {
	cx, cy := a.toCanvas(x, y)
	a.dragging = true
	a.startX, a.startY = cx, cy
	a.lastX, a.lastY = cx, cy
	a.backup = append(a.backup[:0], a.pix...)
	switch a.tool {
	case paintPencil:
		a.dot(cx, cy, 1, a.color)
	case paintBrush:
		a.dot(cx, cy, a.brush, a.color)
	case paintEraser:
		a.dot(cx, cy, 9, 0xFFFFFF)
	case paintSelect:
		a.hasSel = false
	case paintMosaic:
		a.mosaicAt(cx, cy)
	}
}

func (a *PaintApp) drag(x, y int) {
	cx, cy := a.toCanvas(x, y)
	switch a.tool {
	case paintPencil:
		a.line(a.lastX, a.lastY, cx, cy, 1, a.color)
	case paintBrush:
		a.line(a.lastX, a.lastY, cx, cy, a.brush, a.color)
	case paintEraser:
		a.line(a.lastX, a.lastY, cx, cy, 9, 0xFFFFFF)
	case paintLine:
		copy(a.pix, a.backup)
		a.line(a.startX, a.startY, cx, cy, a.brush, a.color)
	case paintRect:
		copy(a.pix, a.backup)
		a.rect(a.startX, a.startY, cx, cy, a.brush, a.color)
	case paintEllipse:
		copy(a.pix, a.backup)
		a.ellipse(a.startX, a.startY, cx, cy, a.brush, a.color)
	case paintMosaic:
		if !a.hasSel {
			a.mosaicAt(cx, cy)
		}
	}
	a.lastX, a.lastY = cx, cy
}

func (a *PaintApp) Mouse(d *Desktop, w *Window, client ui.Rect, ev MouseEvent) {
	if ev.Kind == MouseMove {
		if a.dragging {
			a.drag(ev.X, ev.Y)
			d.Invalidate()
		} else if a.canvasR.Contains(ev.X, ev.Y) {
			cx, cy := a.toCanvas(ev.X, ev.Y)
			a.status = fmt.Sprintf("坐标 %d, %d", cx, cy)
			d.Invalidate()
		}
		return
	}
	if ev.Button != 1 {
		return
	}
	switch ev.Kind {
	case MouseDown:
		a.press = ""
		for i, r := range a.toolRects {
			if r.Contains(ev.X, ev.Y) {
				a.tool = i
				a.press = "tool"
				d.Invalidate()
				return
			}
		}
		widths := []int{1, 3, 6}
		for i, r := range a.widthRects {
			if r.Contains(ev.X, ev.Y) {
				a.brush = widths[i]
				a.press = "width"
				d.Invalidate()
				return
			}
		}
		for i, r := range a.colorRects {
			if r.Contains(ev.X, ev.Y) {
				a.color = paintColors[i]
				a.press = "color"
				d.Invalidate()
				return
			}
		}
		if a.canvasR.Contains(ev.X, ev.Y) {
			a.begin(ev.X, ev.Y)
			d.Invalidate()
		}
	case MouseUp:
		if a.dragging {
			a.dragging = false
			if a.tool == paintSelect {
				x0, y0, x1, y1 := a.startX, a.startY, a.lastX, a.lastY
				if x0 > x1 {
					x0, x1 = x1, x0
				}
				if y0 > y1 {
					y0, y1 = y1, y0
				}
				if x1-x0 >= 3 && y1-y0 >= 3 {
					a.selX0, a.selY0, a.selX1, a.selY1 = x0, y0, x1, y1
					a.hasSel = true
					a.status = fmt.Sprintf("已选区 %d × %d；选“马赛克”打码，Esc 取消", x1-x0+1, y1-y0+1)
				} else {
					a.hasSel = false
				}
			}
		}
		a.press = ""
		d.Invalidate()
	}
}

func (a *PaintApp) Key(d *Desktop, w *Window, ev KeyEvent) bool {
	if ev.Ctrl && (ev.Rune == 's' || ev.Rune == 'S') {
		a.save(d, false)
		return true
	}
	if ev.Ctrl && (ev.Rune == 'o' || ev.Rune == 'O') {
		a.open(d)
		return true
	}
	if ev.Ctrl && (ev.Rune == 'p' || ev.Rune == 'P' || ev.Name == "P") {
		a.printImage(d)
		return true
	}
	if ev.Name == "Esc" && a.hasSel {
		a.hasSel = false
		a.status = "已取消选区"
		d.Invalidate()
		return true
	}
	return false
}

func (a *PaintApp) open(d *Desktop) {
	if a.win == nil {
		return
	}
	d.FileDialog(FileOpen, d.pictureDir(), "", func(path string, ok bool) {
		if !ok || path == "" {
			return
		}
		a.openPath(d, path)
	})
}

func (a *PaintApp) openPath(d *Desktop, path string) {
	data, err := os.ReadFile(path)
	if err != nil {
		d.MessageBox("画图", "无法打开文件：\n"+err.Error(), IconError, []string{"确定"}, nil)
		return
	}
	ext := strings.ToLower(filepath.Ext(path))
	img, err := decodeImageData(data, ext)
	if err != nil {
		d.MessageBox("画图", "无法打开图片：\n"+err.Error()+"\n\n仅支持 PNG 与 BMP。", IconError, []string{"确定"}, nil)
		return
	}
	a.path = ""
	a.showImage(d, path, toRGBA(img))
}

func (a *PaintApp) showImage(d *Desktop, path string, img *image.RGBA) {
	w := a.win
	if w == nil {
		return
	}
	iw, ih := img.Bounds().Dx(), img.Bounds().Dy()
	maxCW := d.W - 20 - 18
	maxCH := d.taskbarTop() - 20 - 166
	if maxCW < 64 {
		maxCW = 64
	}
	if maxCH < 64 {
		maxCH = 64
	}
	scale := 1.0
	if iw > maxCW {
		scale = float64(maxCW) / float64(iw)
	}
	if ih > maxCH {
		if s := float64(maxCH) / float64(ih); s < scale {
			scale = s
		}
	}
	if scale < 1 {
		iw = maxInt(1, int(float64(iw)*scale))
		ih = maxInt(1, int(float64(ih)*scale))
		img = scaleRGBA(img, iw, ih)
	}
	winW := iw + 18
	winH := ih + 166
	if winW < w.MinW {
		winW = w.MinW
	}
	if winH < w.MinH {
		winH = w.MinH
	}
	if winW > d.W-20 {
		winW = d.W - 20
	}
	if winH > d.taskbarTop()-20 {
		winH = d.taskbarTop() - 20
	}
	w.W, w.H = winW, winH
	w.X = (d.W - winW) / 2
	w.Y = (d.taskbarTop() - winH) / 2
	if w.Y < 4 {
		w.Y = 4
	}
	a.Resized(d, w, w.ClientRect())

	for i := range a.pix {
		a.pix[i] = 0xFFFFFF
	}
	ox := (a.cw - iw) / 2
	oy := (a.ch - ih) / 2
	if ox < 0 {
		ox = 0
	}
	if oy < 0 {
		oy = 0
	}
	for y := 0; y < ih; y++ {
		ty := oy + y
		if ty >= a.ch {
			break
		}
		for x := 0; x < iw; x++ {
			tx := ox + x
			if tx >= a.cw {
				break
			}
			o := y*img.Stride + x*4
			a.pix[ty*a.cw+tx] = uint32(img.Pix[o])<<16 | uint32(img.Pix[o+1])<<8 | uint32(img.Pix[o+2])
		}
	}
	a.status = fmt.Sprintf("已打开 %s（%d × %d）", filepath.Base(path), iw, ih)
	d.Invalidate()
}

func scaleRGBA(src *image.RGBA, w, h int) *image.RGBA {
	if w < 1 {
		w = 1
	}
	if h < 1 {
		h = 1
	}
	sw, sh := src.Bounds().Dx(), src.Bounds().Dy()
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		sy := y * sh / h
		srow := src.Pix[sy*src.Stride:]
		drow := dst.Pix[y*dst.Stride:]
		for x := 0; x < w; x++ {
			sx := x * sw / w
			so, do := sx*4, x*4
			drow[do] = srow[so]
			drow[do+1] = srow[so+1]
			drow[do+2] = srow[so+2]
			drow[do+3] = 0xFF
		}
	}
	return dst
}

func (a *PaintApp) newImage(d *Desktop) {
	d.MessageBox("画图", "要清除当前图像并重新开始吗？", IconQuestion, []string{"确定", "取消"}, func(i int) {
		if i != 0 {
			return
		}
		for i := range a.pix {
			a.pix[i] = 0xFFFFFF
		}
		a.path = ""
		a.status = "已新建空白图像"
		d.Invalidate()
	})
}

func (a *PaintApp) save(d *Desktop, saveAs bool) {
	if a.path == "" || saveAs {
		name := "未命名.png"
		if a.path != "" {
			name = filepath.Base(a.path)
		}
		d.FileDialog(FileSave, d.pictureDir(), name, func(path string, ok bool) {
			if !ok || path == "" {
				return
			}
			a.writeTo(d, path)
		})
		return
	}
	a.writeTo(d, a.path)
}

func (a *PaintApp) writeTo(d *Desktop, path string) {
	lower := strings.ToLower(path)
	var err error
	if strings.HasSuffix(lower, ".bmp") {
		err = a.writeBMP(path)
	} else {
		if !strings.HasSuffix(lower, ".png") {
			path += ".png"
		}
		err = a.writePNG(path)
	}
	if err != nil {
		d.MessageBox("画图", "保存失败: "+err.Error(), IconError, []string{"确定"}, nil)
		return
	}
	a.path = path
	a.status = "已保存到 " + path
	d.Invalidate()
}

func (a *PaintApp) writePNG(path string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	img := image.NewRGBA(image.Rect(0, 0, a.cw, a.ch))
	for y := 0; y < a.ch; y++ {
		for x := 0; x < a.cw; x++ {
			v := a.pix[y*a.cw+x]
			o := y*img.Stride + x*4
			img.Pix[o] = byte(v >> 16)
			img.Pix[o+1] = byte(v >> 8)
			img.Pix[o+2] = byte(v)
			img.Pix[o+3] = 0xFF
		}
	}
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	if err := png.Encode(f, img); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}

func (a *PaintApp) writeBMP(path string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	stride := (a.cw*3 + 3) &^ 3
	hdr := make([]byte, 54)
	copy(hdr[0:2], "BM")
	binary.LittleEndian.PutUint32(hdr[2:], uint32(54+stride*a.ch))
	binary.LittleEndian.PutUint32(hdr[10:], 54)
	binary.LittleEndian.PutUint32(hdr[14:], 40)
	binary.LittleEndian.PutUint32(hdr[18:], uint32(a.cw))
	binary.LittleEndian.PutUint32(hdr[22:], uint32(a.ch))
	binary.LittleEndian.PutUint16(hdr[26:], 1)
	binary.LittleEndian.PutUint16(hdr[28:], 24)
	binary.LittleEndian.PutUint32(hdr[34:], uint32(stride*a.ch))
	binary.LittleEndian.PutUint32(hdr[38:], 2835)
	binary.LittleEndian.PutUint32(hdr[42:], 2835)

	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	if _, err := f.Write(hdr); err != nil {
		return err
	}
	row := make([]byte, stride)
	for y := a.ch - 1; y >= 0; y-- {
		for x := 0; x < a.cw; x++ {
			v := a.pix[y*a.cw+x]
			row[x*3] = byte(v)
			row[x*3+1] = byte(v >> 8)
			row[x*3+2] = byte(v >> 16)
		}
		if _, err := f.Write(row); err != nil {
			return err
		}
	}
	return nil
}
