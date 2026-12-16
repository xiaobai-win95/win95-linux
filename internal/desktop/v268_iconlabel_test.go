package desktop

import (
	"strings"
	"testing"

	"win95linux/internal/ui"
)

func TestIconLabelWrapShortStaysOneLine(t *testing.T) {
	f := ui.DefaultFont()
	lines := wrapIconLabel(f, "我的电脑", iconLabelW, iconLabelMax)
	if len(lines) != 1 || lines[0] != "我的电脑" {
		t.Fatalf("short label = %#v, want single line", lines)
	}
}

func TestIconLabelWrapLongFitsCell(t *testing.T) {
	f := ui.DefaultFont()
	cases := []string{
		"Netscape Navigator",
		"学英语(四年级上册20、《陀螺-1》教学PPT.pptx",
		"尝试 The Microsoft Network",
	}
	for _, name := range cases {
		lines := wrapIconLabel(f, name, iconLabelW, iconLabelMax)
		if len(lines) == 0 || len(lines) > iconLabelMax {
			t.Fatalf("%q: got %d lines %#v", name, len(lines), lines)
		}
		for i, ln := range lines {
			if w := f.Width(ln); w > iconLabelW {
				t.Fatalf("%q line %d width %d > %d (%q)", name, i, w, iconLabelW, ln)
			}
		}
		last := lines[len(lines)-1]
		ellipsized := strings.HasSuffix(last, "…")
		joined := strings.Join(lines, "")
		strip := func(s string) string { return strings.ReplaceAll(s, " ", "") }
		if ellipsized {
			prefix := strip(strings.TrimSuffix(joined, "…"))
			if !strings.HasPrefix(strip(name), prefix) {
				t.Fatalf("%q: ellipsized label %q is not a prefix", name, joined)
			}
		} else if strip(joined) != strip(name) {
			t.Fatalf("%q: wrapped label %q lost text without ellipsis", name, joined)
		}
	}
}
