package desktop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"win95linux/internal/ui"
)

func isolatePrefs(t *testing.T) {
	t.Helper()
	oldPrefs := prefsPath
	prefsPath = filepath.Join(t.TempDir(), "desktop.json")
	t.Cleanup(func() { prefsPath = oldPrefs })
	oldShort := shortcutsDir
	shortcutsDir = t.TempDir()
	t.Cleanup(func() { shortcutsDir = oldShort })
}

func TestRenderTextPagesAndSubmitPDF(t *testing.T) {
	isolatePrefs(t)
	dir := t.TempDir()
	oldOut, oldCfg, oldLog := printOutputDir, printConfigPath, printJobsLog
	printOutputDir = filepath.Join(dir, "打印")
	printConfigPath = filepath.Join(dir, "printer.json")
	printJobsLog = filepath.Join(dir, "jobs.log")
	t.Cleanup(func() { printOutputDir, printConfigPath, printJobsLog = oldOut, oldCfg, oldLog })

	d := New(1024, 768, ModeDesktop, Host{})
	long := strings.Repeat("这是一行用于测试分页与自动换行的中文文本，包含 English words 与数字 1234567890。\n", 120)
	pages := d.renderTextPages("测试文档", long)
	if len(pages) < 2 {
		t.Fatalf("long document should paginate, got %d page(s)", len(pages))
	}
	if pages[0].W != 794 || pages[0].H != 1123 {
		t.Fatalf("unexpected page size %dx%d", pages[0].W, pages[0].H)
	}
	res, err := d.submitPrintJob("测试文档", pages)
	if err != nil {
		t.Fatalf("submitPrintJob: %v", err)
	}
	if res.Printer != "Microsoft Print to PDF" {
		t.Fatalf("printer = %q", res.Printer)
	}
	if !strings.HasPrefix(res.Path, printOutputDir) {
		t.Fatalf("output path = %q, want inside %q", res.Path, printOutputDir)
	}
	data, err := os.ReadFile(res.Path)
	if err != nil {
		t.Fatalf("read pdf: %v", err)
	}
	if !strings.HasPrefix(string(data), "%PDF-1.4") {
		t.Fatal("output is not a PDF")
	}
	if !strings.Contains(string(data), "/Type /Page") {
		t.Fatal("PDF has no page object")
	}
	if n := strings.Count(string(data), "/Subtype /Image"); n != len(pages) {
		t.Fatalf("image objects = %d, want %d", n, len(pages))
	}
	if !strings.HasSuffix(strings.TrimSpace(string(data)), "%%EOF") {
		t.Fatal("PDF is missing EOF marker")
	}
	// Job log should record the print.
	logData, err := os.ReadFile(printJobsLog)
	if err != nil || !strings.Contains(string(logData), "测试文档") {
		t.Fatalf("print job log missing entry: %v %q", err, string(logData))
	}
}

func TestPrintImageAndDefaultPrinter(t *testing.T) {
	isolatePrefs(t)
	dir := t.TempDir()
	oldOut, oldCfg, oldLog := printOutputDir, printConfigPath, printJobsLog
	printOutputDir = filepath.Join(dir, "打印")
	printConfigPath = filepath.Join(dir, "printer.json")
	printJobsLog = filepath.Join(dir, "jobs.log")
	t.Cleanup(func() { printOutputDir, printConfigPath, printJobsLog = oldOut, oldCfg, oldLog })

	d := New(1024, 768, ModeDesktop, Host{})
	src := ui.NewCanvas(200, 100)
	src.FillRect(ui.Rect{0, 0, 200, 100}, 0x00FF00)
	pages := d.renderImagePages("绿色方块", src)
	if len(pages) != 1 {
		t.Fatalf("image print pages = %d, want 1", len(pages))
	}
	// The green square must be present somewhere on the page.
	found := false
	for _, p := range pages[0].Pix {
		if p == 0x00FF00 {
			found = true
			break
		}
	}
	if !found {
		t.Fatal("rendered image page does not contain the source pixels")
	}
	if err := savePrinterConfig(printerConfig{Default: "Microsoft Print to PDF"}); err != nil {
		t.Fatal(err)
	}
	if got := defaultPrinter().Name; got != "Microsoft Print to PDF" {
		t.Fatalf("default printer = %q", got)
	}
}

func TestAccessibilityToggles(t *testing.T) {
	isolatePrefs(t)
	d := New(1024, 768, ModeDesktop, Host{})
	a := d.openAccessibility()
	if a == nil {
		t.Fatal("openAccessibility returned nil")
	}
	// High contrast toggle changes theme and palette.
	a.items()[0].toggle()
	if d.theme != 2 {
		t.Fatalf("theme = %d, want 2", d.theme)
	}
	if ui.ColFace != ui.Palettes[2].Face {
		t.Fatal("palette was not applied")
	}
	a.items()[0].toggle()
	if d.theme != 0 {
		t.Fatalf("theme = %d, want 0", d.theme)
	}
	a.items()[1].toggle()
	if !d.a11yLargeCursor {
		t.Fatal("large cursor not enabled")
	}
	a.items()[2].toggle()
	if !d.a11yMagnifier {
		t.Fatal("magnifier not enabled")
	}
	a.items()[3].toggle()
	if !d.a11yReduceMotion {
		t.Fatal("reduce motion not enabled")
	}
	a.items()[4].toggle()
	if d.sk == nil {
		t.Fatal("soft keyboard not shown")
	}
	a.items()[5].toggle()
	if !d.ime.enabled {
		t.Fatal("IME not enabled")
	}
	// Drawing with magnifier and large cursor must not panic and must paint
	// the magnifier frame near the top-right corner.
	c := ui.NewCanvas(d.W, d.H)
	d.MouseX, d.MouseY = 500, 400
	d.Draw(c)
	frameTop := 34 - 24
	nonZero := false
	for x := d.W - 12 - 192 - 5; x < d.W-12; x++ {
		if x >= 0 && x < d.W && c.Pix[frameTop*c.Stride+x] != 0 {
			nonZero = true
			break
		}
	}
	if !nonZero {
		t.Fatal("magnifier frame was not drawn")
	}
	// Reduce motion stops the screensaver from auto-starting.
	d.saverStyle = saverMystify
	d.lastInput = time.Now().Add(-2 * time.Hour)
	d.Animate(time.Now())
	if d.saver {
		t.Fatal("screensaver should stay off when reduce motion is enabled")
	}
}

func TestNestedSandboxMouseMappingAndRestart(t *testing.T) {
	isolatePrefs(t)
	d := New(1200, 900, ModeDesktop, Host{})
	a := d.openNestedSandbox()
	if a == nil || a.child == nil {
		t.Fatal("nested sandbox not created")
	}
	if !a.child.nested {
		t.Fatal("child desktop should be marked nested")
	}
	if a.child.login != nil {
		t.Fatal("nested system should not show a login screen")
	}
	c := ui.NewCanvas(d.W, d.H)
	d.Draw(c)
	if a.vw <= 0 || a.vh <= 0 {
		t.Fatalf("invalid nested viewport %dx%d", a.vw, a.vh)
	}
	cx, cy := a.vx+a.vw/2, a.vy+a.vh/2
	d.Mouse(MouseEvent{Kind: MouseMove, X: cx, Y: cy})
	if a.child.MouseX < nestedW/2-2 || a.child.MouseX > nestedW/2+2 {
		t.Fatalf("child mouse X = %d, want near %d", a.child.MouseX, nestedW/2)
	}
	if a.child.MouseY < nestedH/2-2 || a.child.MouseY > nestedH/2+2 {
		t.Fatalf("child mouse Y = %d, want near %d", a.child.MouseY, nestedH/2)
	}
	// Mouse click reaches the nested desktop (deselects icons, etc.) without panic.
	d.Mouse(MouseEvent{Kind: MouseDown, Button: 1, X: cx, Y: cy})
	d.Mouse(MouseEvent{Kind: MouseUp, Button: 1, X: cx, Y: cy})
	// Keyboard input is forwarded and the nested desktop still draws.
	d.Key(KeyEvent{Rune: 'x', Name: "X"})
	a.Animate(d, a.win, time.Now())
	d.Draw(c)
	// Restarting replaces the child desktop instance.
	oldChild := a.child
	a.restart(d)
	if a.child == oldChild {
		t.Fatal("restart should create a new nested desktop")
	}
	// Ctrl+Alt+Esc closes the sandbox window.
	d.Key(KeyEvent{Name: "Esc", Ctrl: true, Alt: true})
	found := false
	for _, w := range d.windows {
		if w.App == a {
			found = true
		}
	}
	if found {
		t.Fatal("sandbox window should close on Ctrl+Alt+Esc")
	}
}
