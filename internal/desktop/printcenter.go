package desktop

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"win95linux/internal/pdfprint"
	"win95linux/internal/ui"
)

// Print settings. Tests override these with temporary paths.
var (
	printOutputDir  = "/root/打印"
	printConfigPath = "/root/.config/win95/printer.json"
	printJobsLog    = "/root/.config/win95/print-jobs.log"
)

type printerInfo struct {
	Name string
	Kind string // "pdf" or "cups"
	Desc string
}

type printerConfig struct {
	Default string `json:"default"`
}

func printDir() string {
	if err := os.MkdirAll(printOutputDir, 0o755); err == nil {
		return printOutputDir
	}
	fallback := filepath.Join(os.TempDir(), "win95-print")
	_ = os.MkdirAll(fallback, 0o755)
	return fallback
}

func listPrinters() []printerInfo {
	out := []printerInfo{{
		Name: "Microsoft Print to PDF",
		Kind: "pdf",
		Desc: "把文档打印为 PDF 文件，保存到 " + printDir(),
	}}
	if lpstat, err := exec.LookPath("lpstat"); err == nil {
		if b, err := exec.Command(lpstat, "-e").Output(); err == nil {
			for _, line := range strings.Split(string(b), "\n") {
				name := strings.TrimSpace(line)
				if name == "" || strings.ContainsAny(name, " \t") {
					continue
				}
				out = append(out, printerInfo{Name: name, Kind: "cups", Desc: "CUPS 打印机（通过 lp 提交任务）"})
			}
		}
	}
	return out
}

func loadPrinterConfig() printerConfig {
	var cfg printerConfig
	if b, err := os.ReadFile(printConfigPath); err == nil {
		_ = json.Unmarshal(b, &cfg)
	}
	return cfg
}

func savePrinterConfig(cfg printerConfig) error {
	if err := os.MkdirAll(filepath.Dir(printConfigPath), 0o755); err != nil {
		return err
	}
	b, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(printConfigPath, append(b, '\n'), 0o644)
}

func defaultPrinter() printerInfo {
	printers := listPrinters()
	cfg := loadPrinterConfig()
	for _, p := range printers {
		if p.Name == cfg.Default {
			return p
		}
	}
	return printers[0]
}

func sanitizePrintName(s string) string {
	s = strings.TrimSpace(s)
	s = strings.TrimSuffix(s, " - 记事本")
	if s == "" {
		s = "未命名"
	}
	repl := strings.NewReplacer("/", "_", "\\", "_", ":", "_", "*", "_", "?", "_", "\"", "_", "<", "_", ">", "_", "|", "_", "\n", " ", "\t", " ")
	s = repl.Replace(s)
	if len([]rune(s)) > 80 {
		s = string([]rune(s)[:80])
	}
	return s
}

type printResult struct {
	Printer string
	Path    string
}

// submitPrintJob sends rendered pages to the default printer.
func (d *Desktop) submitPrintJob(title string, pages []pdfprint.Page) (printResult, error) {
	var res printResult
	if len(pages) == 0 {
		return res, fmt.Errorf("没有可打印的内容")
	}
	printer := defaultPrinter()
	res.Printer = printer.Name
	tmp, err := os.CreateTemp("", "win95print-*.pdf")
	if err != nil {
		return res, fmt.Errorf("无法创建临时文件: %v", err)
	}
	tmpPath := tmp.Name()
	tmp.Close()
	defer os.Remove(tmpPath)
	if err := pdfprint.WritePDF(tmpPath, pages); err != nil {
		return res, fmt.Errorf("生成 PDF 失败: %v", err)
	}
	if printer.Kind == "cups" {
		lp, err := exec.LookPath("lp")
		if err != nil {
			return res, fmt.Errorf("未找到 CUPS 命令 lp")
		}
		out, err := exec.Command(lp, "-d", printer.Name, "-t", sanitizePrintName(title), tmpPath).CombinedOutput()
		if err != nil {
			return res, fmt.Errorf("打印失败: %v\n%s", err, strings.TrimSpace(string(out)))
		}
		res.Path = strings.TrimSpace(string(out))
		recordPrintJob(printer.Name, title, "已提交到 CUPS")
		return res, nil
	}
	dir := printDir()
	base := sanitizePrintName(title)
	ts := time.Now().Format("20060102-150405")
	dst := filepath.Join(dir, fmt.Sprintf("%s-%s.pdf", base, ts))
	for i := 1; ; i++ {
		if _, err := os.Stat(dst); os.IsNotExist(err) {
			break
		}
		dst = filepath.Join(dir, fmt.Sprintf("%s-%s-%d.pdf", base, ts, i))
	}
	data, err := os.ReadFile(tmpPath)
	if err != nil {
		return res, err
	}
	if err := os.WriteFile(dst, data, 0o644); err != nil {
		return res, fmt.Errorf("保存 PDF 失败: %v", err)
	}
	res.Path = dst
	recordPrintJob(printer.Name, title, dst)
	return res, nil
}

func recordPrintJob(printer, title, detail string) {
	if err := os.MkdirAll(filepath.Dir(printJobsLog), 0o755); err != nil {
		return
	}
	f, err := os.OpenFile(printJobsLog, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "%s\t%s\t%s\t%s\n", time.Now().Format("2006-01-02 15:04:05"), printer, sanitizePrintName(title), detail)
}

// wrapPrintLine splits one logical line into pieces that fit maxW pixels.
func wrapPrintLine(f *ui.Font, s string, maxW int) []string {
	if s == "" {
		return []string{""}
	}
	var out []string
	var cur []rune
	w := 0
	for _, r := range s {
		rw := f.RuneWidth(r)
		if w+rw > maxW && len(cur) > 0 {
			out = append(out, string(cur))
			cur = cur[:0]
			w = 0
		}
		cur = append(cur, r)
		w += rw
	}
	out = append(out, string(cur))
	return out
}

// renderTextPages lays out text on A4 pages as bitmap images.
func (d *Desktop) renderTextPages(title, text string) []pdfprint.Page {
	const pageW, pageH = 794, 1123
	const margin = 64
	f := ui.DefaultFont()
	lineH := 22
	maxW := pageW - 2*margin
	maxY := pageH - margin - 26

	var canvases []*ui.Canvas
	newPage := func() (*ui.Canvas, int) {
		c := ui.NewCanvas(pageW, pageH)
		c.FillRect(ui.Rect{0, 0, pageW, pageH}, 0xFFFFFF)
		return c, margin
	}
	c, y := newPage()
	if title != "" {
		f.TextBold(c, margin, y, title, 0x000000)
		y += 30
		c.HLine(margin, y-8, maxW, 0xC0C0C0)
	}
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	for _, raw := range strings.Split(text, "\n") {
		for _, ln := range wrapPrintLine(f, raw, maxW) {
			if y+lineH > maxY {
				canvases = append(canvases, c)
				c, y = newPage()
			}
			if ln != "" {
				f.Text(c, margin, y, ln, 0x000000)
			}
			y += lineH
		}
	}
	canvases = append(canvases, c)
	for i, cv := range canvases {
		label := fmt.Sprintf("第 %d / %d 页", i+1, len(canvases))
		f.TextRight(cv, pageW-margin, pageH-margin, label, 0x606060)
	}
	pages := make([]pdfprint.Page, 0, len(canvases))
	for _, cv := range canvases {
		pages = append(pages, pdfprint.Page{W: cv.W, H: cv.H, Stride: cv.Stride, Pix: cv.Pix})
	}
	return pages
}

// renderImagePages fits one image onto an A4 page.
func (d *Desktop) renderImagePages(title string, src *ui.Canvas) []pdfprint.Page {
	const pageW, pageH = 794, 1123
	const margin = 64
	f := ui.DefaultFont()
	c := ui.NewCanvas(pageW, pageH)
	c.FillRect(ui.Rect{0, 0, pageW, pageH}, 0xFFFFFF)
	y := margin
	if title != "" {
		f.TextBold(c, margin, y, title, 0x000000)
		y += 30
		c.HLine(margin, y-8, pageW-2*margin, 0xC0C0C0)
	}
	availW := pageW - 2*margin
	availH := pageH - margin - y - 26
	if src != nil && src.W > 0 && src.H > 0 && availW > 0 && availH > 0 {
		dw, dh := availW, availH
		if src.W*availH < src.H*availW {
			dw = src.W * availH / src.H
		} else {
			dh = src.H * availW / src.W
		}
		if dw < 1 {
			dw = 1
		}
		if dh < 1 {
			dh = 1
		}
		ox := margin + (availW-dw)/2
		oy := y + (availH-dh)/2
		for py := 0; py < dh; py++ {
			sy := py * src.H / dh
			for px := 0; px < dw; px++ {
				sx := px * src.W / dw
				c.Set(ox+px, oy+py, src.Pix[sy*src.Stride+sx])
			}
		}
	}
	f.TextRight(c, pageW-margin, pageH-margin, "第 1 / 1 页", 0x606060)
	return []pdfprint.Page{{W: c.W, H: c.H, Stride: c.Stride, Pix: c.Pix}}
}

// PrintText renders text and prints it via the default printer.
func (d *Desktop) PrintText(title, text string) {
	d.printPages(title, d.renderTextPages(title, text))
}

// PrintImage prints a canvas image via the default printer.
func (d *Desktop) PrintImage(title string, src *ui.Canvas) {
	d.printPages(title, d.renderImagePages(title, src))
}

func (d *Desktop) printPages(title string, pages []pdfprint.Page) {
	res, err := d.submitPrintJob(title, pages)
	if err != nil {
		d.MessageBox("打印失败", "无法完成打印：\n\n"+err.Error(), IconError, []string{"确定"}, nil)
		return
	}
	msg := "已发送到打印机：" + res.Printer
	if res.Path != "" {
		msg += "\n\n输出位置：\n" + res.Path
	}
	d.MessageBox("打印完成", msg, IconInfo, []string{"打开打印文件夹", "确定"}, func(i int) {
		if i == 0 {
			d.openFiles(printDir())
		}
	})
}

// PrintCenterApp manages printers, test pages and the print history.
type PrintCenterApp struct {
	Base
	d   *Desktop
	win *Window

	printers []printerInfo
	def      string
	jobs     []string
	sel      int
	status   string

	btnTest, btnDefault, btnOpen, btnRefresh, btnClose ui.Rect
	listR                                              ui.Rect
	rows                                               []ui.Rect
}

func (d *Desktop) openPrintCenter() *PrintCenterApp {
	for _, w := range d.windows {
		if a, ok := w.App.(*PrintCenterApp); ok {
			a.refresh()
			d.bringToFront(w)
			return a
		}
	}
	a := &PrintCenterApp{d: d, sel: 0}
	a.refresh()
	a.win = d.Open(a)
	return a
}

func (a *PrintCenterApp) Title() string           { return "打印中心" }
func (a *PrintCenterApp) Icon() ui.IconKind       { return ui.IcoFile }
func (a *PrintCenterApp) DefaultSize() (int, int) { return 700, 490 }
func (a *PrintCenterApp) MinSize() (int, int)     { return 560, 400 }
func (a *PrintCenterApp) Resizable() bool         { return true }

func (a *PrintCenterApp) refresh() {
	a.printers = listPrinters()
	a.def = defaultPrinter().Name
	a.jobs = tailTextLines(printJobsLog, 10)
	if a.sel >= len(a.printers) {
		a.sel = len(a.printers) - 1
	}
}

func (a *PrintCenterApp) Menus(d *Desktop, w *Window) []Menu {
	return []Menu{
		{Label: "文件(F)", Items: []MenuItem{
			{Label: "打开打印文件夹", Enabled: true, Action: func() { d.openFiles(printDir()) }},
			{Label: "刷新(F5)", Enabled: true, Action: func() { a.refresh(); d.Invalidate() }},
			{Separator: true},
			{Label: "关闭(X)", Enabled: true, Action: func() { d.CloseWindow(w) }},
		}},
		{Label: "打印(P)", Items: []MenuItem{
			{Label: "打印测试页(T)", Enabled: true, Action: func() { a.printTestPage(d) }},
			{Label: "设为默认打印机", Enabled: a.sel >= 0 && a.sel < len(a.printers), Action: func() { a.setDefault(d) }},
		}},
		{Label: "帮助(H)", Items: []MenuItem{
			{Label: "关于打印中心", Enabled: true, Action: func() {
				d.MessageBox("关于打印中心",
					"打印中心\n\n"+
						"· 内置 Microsoft Print to PDF 虚拟打印机：\n"+
						"  把文档渲染成 PDF 保存到 "+printDir()+"；\n"+
						"· 若系统安装了 CUPS（lp/lpstat），会自动列出真实打印机；\n"+
						"· 记事本与画图的“文件 → 打印”会把内容送到默认打印机；\n"+
						"· 中文文本以位图页面方式打印，无需额外字体。",
					IconInfo, []string{"确定"}, nil)
			}},
		}},
	}
}

func (a *PrintCenterApp) setDefault(d *Desktop) {
	if a.sel < 0 || a.sel >= len(a.printers) {
		return
	}
	p := a.printers[a.sel]
	if err := savePrinterConfig(printerConfig{Default: p.Name}); err != nil {
		a.status = "保存默认打印机失败：" + err.Error()
		d.Invalidate()
		return
	}
	a.def = p.Name
	a.status = "默认打印机已设为：" + p.Name
	d.Invalidate()
}

func (a *PrintCenterApp) printTestPage(d *Desktop) {
	title := "Windows 95 Linux 打印测试页"
	text := "Windows 95 Linux 打印测试页\n\n" +
		"打印时间：" + time.Now().Format("2006-01-02 15:04:05") + "\n" +
		"打印机：" + defaultPrinter().Name + "\n" +
		"输出文件夹：" + printDir() + "\n\n" +
		"这是一张测试页，用于确认打印功能工作正常。\n" +
		"中文、数字 0123456789 与 English text 都可以正常打印。\n\n" +
		"提示：在记事本或画图中使用“文件 → 打印”即可打印您的内容。\n"
	d.PrintText(title, text)
	a.refresh()
	d.Invalidate()
}

func (a *PrintCenterApp) layout(client ui.Rect) {
	a.listR = ui.Rect{client.X + 12, client.Y + 108, client.W - 24, 140}
	a.rows = a.rows[:0]
	for i := 0; i < 4; i++ {
		a.rows = append(a.rows, ui.Rect{a.listR.X + 2, a.listR.Y + 2 + i*34, a.listR.W - 4, 33})
	}
	by := a.listR.Bottom() + 12
	bw, gap := 120, 8
	a.btnTest = ui.Rect{client.X + 12, by, bw, 28}
	a.btnDefault = ui.Rect{a.btnTest.Right() + gap, by, bw, 28}
	a.btnOpen = ui.Rect{a.btnDefault.Right() + gap, by, 130, 28}
	a.btnRefresh = ui.Rect{a.btnOpen.Right() + gap, by, 90, 28}
	a.btnClose = ui.Rect{client.Right() - 12 - 80, by, 80, 28}
}

func (a *PrintCenterApp) Paint(d *Desktop, w *Window, c *ui.Canvas, client ui.Rect) {
	a.layout(client)
	c.FillRect(client, ui.ColFace)
	f := ui.DefaultFont()

	header := ui.Rect{client.X, client.Y, client.W, 52}
	c.TitleBar(header, 0x1F3864, 0x2F5496)
	ui.DrawIcon32(c, ui.IcoFile, header.X+12, header.Y+10, false)
	f.TextBold(c, header.X+56, header.Y+8, "打印中心", ui.ColWhite)
	f.TextClip(c, header.X+56, header.Y+28, header.W-64, "默认打印机："+a.def, 0xC8DCFF)

	c.FillRect(a.listR, ui.ColField)
	c.Sunken(a.listR)
	for i, p := range a.printers {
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
		mark := ""
		if p.Name == a.def {
			mark = "（默认）"
		}
		f.TextClip(c, row.X+8, row.Y+2, row.W-16, p.Name+mark, col)
		f.TextClip(c, row.X+8, row.Y+17, row.W-16, p.Desc, sub)
	}

	ui.Button(c, a.btnTest, "打印测试页", false, true)
	ui.Button(c, a.btnDefault, "设为默认", false, a.sel >= 0 && a.sel < len(a.printers))
	ui.Button(c, a.btnOpen, "打开打印文件夹", false, true)
	ui.Button(c, a.btnRefresh, "刷新", false, true)
	ui.Button(c, a.btnClose, "关闭", false, true)

	logR := ui.Rect{client.X + 12, a.btnTest.Bottom() + 10, client.W - 24, client.Bottom() - a.btnTest.Bottom() - 10 - (26)}
	if logR.H < 20 {
		logR.H = 20
	}
	c.FillRect(logR, ui.ColField)
	c.Sunken(logR)
	f.Text(c, logR.X+8, logR.Y+4, "打印记录：", ui.ColText)
	if len(a.jobs) == 0 {
		f.Text(c, logR.X+8, logR.Y+22, "还没有打印记录。点击“打印测试页”试试。", ui.ColShadow)
	} else {
		start := 0
		maxLines := (logR.H - 24) / 16
		if maxLines < 1 {
			maxLines = 1
		}
		if len(a.jobs) > maxLines {
			start = len(a.jobs) - maxLines
		}
		for i := start; i < len(a.jobs); i++ {
			f.TextClip(c, logR.X+8, logR.Y+22+(i-start)*16, logR.W-16, a.jobs[i], ui.ColText)
		}
	}
	status := a.status
	if status == "" {
		status = "输出文件夹：" + printDir()
	}
	f.TextClip(c, client.X+12, client.Bottom()-18, client.W-24, status, ui.ColShadow)
}

func (a *PrintCenterApp) Mouse(d *Desktop, w *Window, client ui.Rect, ev MouseEvent) {
	a.layout(client)
	if ev.Kind != MouseDown || ev.Button != 1 {
		return
	}
	switch {
	case a.btnTest.Contains(ev.X, ev.Y):
		a.printTestPage(d)
		return
	case a.btnDefault.Contains(ev.X, ev.Y):
		a.setDefault(d)
		return
	case a.btnOpen.Contains(ev.X, ev.Y):
		d.openFiles(printDir())
		return
	case a.btnRefresh.Contains(ev.X, ev.Y):
		a.refresh()
		d.Invalidate()
		return
	case a.btnClose.Contains(ev.X, ev.Y):
		d.CloseWindow(w)
		return
	}
	if a.listR.Contains(ev.X, ev.Y) {
		rowIdx := (ev.Y - a.listR.Y - 2) / 34
		if rowIdx >= 0 && rowIdx < len(a.printers) && rowIdx < len(a.rows) {
			a.sel = rowIdx
			d.Invalidate()
		}
	}
}

func (a *PrintCenterApp) Key(d *Desktop, w *Window, ev KeyEvent) bool {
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
