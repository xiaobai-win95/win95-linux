package desktop

import (
	"strings"
	"testing"

	"win95linux/internal/encodingconv"
	"win95linux/internal/ui"
)

// TestEncodingConvAppQuickUTF16 verifies the one-click UTF-8 to UTF-16 action
// and the format swap, plus the garbled-text warning path.
func TestEncodingConvAppQuickUTF16(t *testing.T) {
	d := testDesktop(t)
	a := &EncodingConvApp{d: d, formats: encodingconv.Formats(), inSel: -1, outSel: -1}
	a.input = []rune("中文")
	a.reconvert()

	a.quickUTF16(d)
	if got := a.result.Output; got != "2D 4E 87 65" {
		t.Fatalf("utf16le output = %q", got)
	}
	if len(a.result.Warnings) != 0 {
		t.Fatalf("unexpected warnings: %v", a.result.Warnings)
	}
	inFmt, outFmt := a.formats[a.inFmt], a.formats[a.outFmt]
	if inFmt != encodingconv.Text || outFmt != encodingconv.HexUTF16LE {
		t.Fatalf("formats = %s -> %s", inFmt, outFmt)
	}

	// After swapping, the hex dump becomes the input and decodes back to text.
	a.swapFormats(d)
	if string(a.input) != "2D 4E 87 65" {
		t.Fatalf("input after swap = %q", string(a.input))
	}
	if got := a.result.Output; got != "中文" {
		t.Fatalf("decoded output = %q", got)
	}
}

func TestEncodingConvAppWarnsOnGarbledInput(t *testing.T) {
	d := testDesktop(t)
	a := &EncodingConvApp{d: d, formats: encodingconv.Formats(), inSel: -1, outSel: -1}
	// Interpret GBK bytes as UTF-8 -> invalid -> warning about 乱码.
	a.inFmt = indexOfFormat(a.formats, encodingconv.HexUTF8)
	a.outFmt = indexOfFormat(a.formats, encodingconv.Text)
	a.input = []rune("D6 D0 CE C4") // GBK for 中文
	a.reconvert()
	if len(a.result.Warnings) == 0 {
		t.Fatal("expected a garbled-text warning")
	}
	if !strings.Contains(a.status, "乱码") {
		t.Fatalf("status should mention 乱码, got %q", a.status)
	}
}

func TestEncodingConvAppInsertAndClear(t *testing.T) {
	d := testDesktop(t)
	a := &EncodingConvApp{d: d, formats: encodingconv.Formats(), inSel: -1, outSel: -1}
	a.insertText("A")
	a.insertText("中")
	if string(a.input) != "A中" {
		t.Fatalf("input = %q", string(a.input))
	}
	if a.caret != 2 {
		t.Fatalf("caret = %d", a.caret)
	}
	a.clearInput(d)
	if len(a.input) != 0 || a.caret != 0 {
		t.Fatalf("not cleared: %q caret=%d", string(a.input), a.caret)
	}
}

// TestIMEExpandsToMoreFields exercises the IME commit callbacks wired into
// additional applications (run dialog, downloader, find, file dialog,
// encoding converter). Each must insert committed text at the caret.
func TestIMEExpandsToMoreFields(t *testing.T) {
	d := testDesktop(t)

	run := &RunDialogApp{d: d}
	run.insertText("notepad")
	if string(run.value) != "notepad" {
		t.Fatalf("run value = %q", string(run.value))
	}

	dl := &DownloaderApp{d: d}
	dl.insertText("https://example.com/中文")
	if !strings.HasPrefix(string(dl.value), "https://example.com/") {
		t.Fatalf("download value = %q", string(dl.value))
	}

	find := &FindApp{d: d}
	find.insertText("中文")
	if string(find.query) != "中文" {
		t.Fatalf("find query = %q", string(find.query))
	}
	find.focus = 1
	find.insertText("内容")
	if string(find.content) != "内容" {
		t.Fatalf("find content = %q", string(find.content))
	}

	fd := &FileDialogApp{d: d}
	fd.insertText("文档.txt")
	if string(fd.filename) != "文档.txt" || fd.focus != 1 {
		t.Fatalf("file dialog filename = %q focus=%d", string(fd.filename), fd.focus)
	}

	pkg := &PkgManApp{d: d}
	pkg.insertText("git")
	if string(pkg.query) != "git" || pkg.focus != 1 {
		t.Fatalf("pkg query = %q focus=%d", string(pkg.query), pkg.focus)
	}

	net := &NetworkCenterApp{d: d}
	net.insertText("192.168.1.1")
	if string(net.target) != "192.168.1.1" || !net.focus {
		t.Fatalf("net target = %q focus=%v", string(net.target), net.focus)
	}
}

// TestIMEOverlayCommitSpotlight verifies the overlay-based IME callback used
// by the desktop spotlight search box.
func TestIMEOverlayCommitSpotlight(t *testing.T) {
	d := testDesktop(t)
	d.spotlight = &SpotlightApp{d: d, active: true}
	d.spotlight.insertText("中文")
	if string(d.spotlight.query) != "中文" {
		t.Fatalf("spotlight query = %q", string(d.spotlight.query))
	}
	if !d.imeOverlayActive("spotlight") {
		t.Fatal("spotlight overlay should be active for IME")
	}
	d.spotlight.active = false
	if d.imeOverlayActive("spotlight") {
		t.Fatal("spotlight overlay should be inactive")
	}
}

// TestWrapConvLines keeps long hex dumps inside the output box width.
func TestWrapConvLines(t *testing.T) {
	f := ui.DefaultFont()
	lines := wrapConvLines(f, "E4 B8 AD E6 96 87 2D 4E 87 65", 100)
	if len(lines) < 2 {
		t.Fatalf("expected wrapping, got %d lines: %v", len(lines), lines)
	}
	for _, ln := range lines {
		if f.Width(ln) > 100+16 {
			t.Fatalf("line too wide (%d): %q", f.Width(ln), ln)
		}
	}
	if got := wrapConvLines(f, "A\nB", 100); len(got) != 2 {
		t.Fatalf("explicit newlines: %v", got)
	}
}
