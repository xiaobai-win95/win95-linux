package encodingconv

import (
	"strings"
	"testing"
)

func TestTextToUTF8HexRoundTrip(t *testing.T) {
	res := Convert("中文", Text, HexUTF8)
	if res.Output != "E4 B8 AD E6 96 87" {
		t.Fatalf("hex = %q", res.Output)
	}
	if len(res.Warnings) != 0 {
		t.Fatalf("unexpected warnings: %v", res.Warnings)
	}
	back := Convert(res.Output, HexUTF8, Text)
	if back.Output != "中文" {
		t.Fatalf("round trip = %q", back.Output)
	}
	if len(back.Warnings) != 0 {
		t.Fatalf("unexpected warnings: %v", back.Warnings)
	}
}

func TestUTF8ToUTF16(t *testing.T) {
	res := UTF8ToUTF16("中文", false)
	if res.Output != "2D 4E 87 65" {
		t.Fatalf("utf16le = %q", res.Output)
	}
	if res.Chars != 2 {
		t.Fatalf("chars = %d", res.Chars)
	}
	be := UTF8ToUTF16("中文", true)
	if be.Output != "4E 2D 65 87" {
		t.Fatalf("utf16be = %q", be.Output)
	}
	// A non-BMP character becomes a surrogate pair in UTF-16.
	emoji := UTF8ToUTF16("😀", false)
	if emoji.Output != "3D D8 00 DE" {
		t.Fatalf("emoji utf16le = %q", emoji.Output)
	}
	back := Convert(emoji.Output, HexUTF16LE, Text)
	if back.Output != "😀" {
		t.Fatalf("emoji round trip = %q", back.Output)
	}
	// Little endian bytes differ from big endian.
	le := Convert("中", Text, HexUTF16LE).Output
	be2 := Convert("中", Text, HexUTF16BE).Output
	if le != "2D 4E" || be2 != "4E 2D" {
		t.Fatalf("endianness: le=%q be=%q", le, be2)
	}
	// BOM is stripped when decoding.
	bom := Convert("FF FE 2D 4E", HexUTF16LE, Text)
	if bom.Output != "中" || len(bom.Warnings) != 0 {
		t.Fatalf("bom decode = %q warnings=%v", bom.Output, bom.Warnings)
	}
}

func TestInvalidUTF8WarnsGarbled(t *testing.T) {
	// GBK bytes for "中文" decoded as UTF-8 are invalid.
	res := Convert("D6 D0 CE C4", HexUTF8, Text)
	if !strings.Contains(res.Output, "\uFFFD") {
		t.Fatalf("expected replacement char, got %q", res.Output)
	}
	if len(res.Warnings) == 0 || !strings.Contains(strings.Join(res.Warnings, ""), "乱码") {
		t.Fatalf("expected garbled warning, got %v", res.Warnings)
	}
}

func TestGBKHexRoundTrip(t *testing.T) {
	res := Convert("中文", Text, HexGBK)
	if res.Output != "D6 D0 CE C4" {
		t.Fatalf("gbk hex = %q", res.Output)
	}
	back := Convert(res.Output, HexGBK, Text)
	if back.Output != "中文" {
		t.Fatalf("gbk decode = %q", back.Output)
	}
	if len(back.Warnings) != 0 {
		t.Fatalf("unexpected warnings: %v", back.Warnings)
	}
}

func TestCodepointAndBase64RoundTrip(t *testing.T) {
	cp := Convert("中文A", Text, Codepoint)
	if cp.Output != "U+4E2D U+6587 U+0041" {
		t.Fatalf("codepoint = %q", cp.Output)
	}
	back := Convert("\\u4e2d\\u6587 U+0041", Codepoint, Text)
	if back.Output != "中文A" {
		t.Fatalf("codepoint decode = %q", back.Output)
	}
	b64 := Convert("你好", Text, Base64)
	if b64.Output != "5L2g5aW9" {
		t.Fatalf("base64 = %q", b64.Output)
	}
	if got := Convert(b64.Output, Base64, Text).Output; got != "你好" {
		t.Fatalf("base64 decode = %q", got)
	}
}

func TestMalformedInputWarnings(t *testing.T) {
	odd := Convert("E4 B8 A", HexUTF8, Text)
	if len(odd.Warnings) == 0 {
		t.Fatal("expected odd-length warning")
	}
	badChars := Convert("E4 ZZ B8 AD", HexUTF8, Text)
	if len(badChars.Warnings) == 0 || !strings.Contains(strings.Join(badChars.Warnings, ""), "无效字符") {
		t.Fatalf("expected invalid char warning, got %v", badChars.Warnings)
	}
	surrogate := Convert("3D D8", HexUTF16LE, Text)
	if len(surrogate.Warnings) == 0 || !strings.Contains(strings.Join(surrogate.Warnings, ""), "代理项") {
		t.Fatalf("expected surrogate warning, got %v", surrogate.Warnings)
	}
	badPoint := Convert("U+ZZZZ U+4E2D", Codepoint, Text)
	if len(badPoint.Warnings) == 0 || !strings.Contains(badPoint.Output, "中") {
		t.Fatalf("bad codepoint result = %q warnings=%v", badPoint.Output, badPoint.Warnings)
	}
	badGBK := Convert("FF FF", HexGBK, Text)
	if len(badGBK.Warnings) == 0 || !strings.Contains(strings.Join(badGBK.Warnings, ""), "乱码") {
		t.Fatalf("expected GBK warning, got %v", badGBK.Warnings)
	}
	badB64 := Convert("!!!notbase64", Base64, Text)
	if len(badB64.Warnings) == 0 {
		t.Fatalf("expected base64 warning, got none")
	}
}

func TestEmptyInput(t *testing.T) {
	res := Convert("   ", Text, HexUTF8)
	if res.Output != "" || res.Summary == "" {
		t.Fatalf("empty result = %#v", res)
	}
	if len(Formats()) != 7 {
		t.Fatalf("formats = %d", len(Formats()))
	}
	for _, f := range Formats() {
		if f.Label() == "" {
			t.Fatalf("format %q has no label", f)
		}
	}
}
