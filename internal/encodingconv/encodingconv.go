// Package encodingconv converts between Unicode text and common text
// encodings (UTF-8, UTF-16LE/BE, Unicode code points, Base64 and GBK byte
// dumps). Malformed input never panics: invalid sequences are replaced with
// U+FFFD and reported as warnings so the UI can remind the user that the
// result may be garbled text (乱码).
package encodingconv

import (
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"io"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/transform"
)

// Format identifies how text or bytes are represented in the input/output box.
type Format string

const (
	// Text is plain Unicode text, normally encoded as UTF-8.
	Text Format = "text"
	// HexUTF8 is a hex byte dump of the UTF-8 encoding (E4 B8 AD ...).
	HexUTF8 Format = "hex_utf8"
	// HexUTF16LE is a hex dump of UTF-16 little-endian code units.
	HexUTF16LE Format = "hex_utf16le"
	// HexUTF16BE is a hex dump of UTF-16 big-endian code units.
	HexUTF16BE Format = "hex_utf16be"
	// Codepoint is a list of Unicode scalar values such as U+4E2D U+6587.
	Codepoint Format = "codepoint"
	// Base64 is Base64 of the UTF-8 bytes.
	Base64 Format = "base64"
	// HexGBK is a hex byte dump of the GBK (GB2312/GBK) encoding.
	HexGBK Format = "hex_gbk"
)

var allFormats = []Format{Text, HexUTF8, HexUTF16LE, HexUTF16BE, Codepoint, Base64, HexGBK}

// Formats returns every supported format in display order.
func Formats() []Format {
	return append([]Format(nil), allFormats...)
}

// Label returns the Chinese display name for the format.
func (f Format) Label() string {
	switch f {
	case Text:
		return "文本（UTF-8）"
	case HexUTF8:
		return "UTF-8 十六进制"
	case HexUTF16LE:
		return "UTF-16LE 十六进制"
	case HexUTF16BE:
		return "UTF-16BE 十六进制"
	case Codepoint:
		return "Unicode 码点（U+XXXX）"
	case Base64:
		return "Base64（UTF-8）"
	case HexGBK:
		return "GBK 十六进制"
	}
	return string(f)
}

// Result is the outcome of one conversion.
type Result struct {
	// Output is the converted text in the requested output format.
	Output string
	// Warnings describe invalid input or characters that could not be encoded.
	// Any warning means the output may contain garbled text (乱码).
	Warnings []string
	// Summary is a short human-readable description of the conversion.
	Summary string
	// Chars is the number of Unicode characters decoded from the input.
	Chars int
}

// Convert decodes input using inFormat and re-encodes the decoded text using
// outFormat. Invalid input is replaced with U+FFFD and reported in Warnings.
func Convert(input string, inFormat, outFormat Format) Result {
	text, warnings := decode(input, inFormat)
	chars := utf8.RuneCountInString(text)
	if strings.TrimSpace(input) == "" {
		return Result{Output: "", Warnings: nil, Summary: "请输入文字或编码。", Chars: 0}
	}
	output, encWarnings := encode(text, outFormat)
	warnings = append(warnings, encWarnings...)
	summary := fmt.Sprintf("%d 个字符 · UTF-8 %d 字节 · 输出 %s %d 字节",
		chars, len([]byte(text)), outFormat.Label(), outputByteLen(text, outFormat, output))
	return Result{Output: output, Warnings: warnings, Summary: summary, Chars: chars}
}

// UTF8ToUTF16 is a convenience wrapper for the common "decode UTF-8 to
// UTF-16" action. bigEndian selects UTF-16BE instead of UTF-16LE.
func UTF8ToUTF16(input string, bigEndian bool) Result {
	out := HexUTF16LE
	if bigEndian {
		out = HexUTF16BE
	}
	return Convert(input, Text, out)
}

func outputByteLen(text string, f Format, output string) int {
	switch f {
	case Text:
		return len([]byte(text))
	case HexUTF8:
		return len([]byte(text))
	case HexUTF16LE, HexUTF16BE:
		return len(utf16.Encode([]rune(text))) * 2
	case Base64:
		return len([]byte(text))
	case HexGBK:
		return gbkByteLen(text)
	case Codepoint:
		return len([]byte(output))
	}
	return len(output)
}

func gbkByteLen(text string) int {
	out, err := encodeGBK(text)
	if err != nil {
		return len(out)
	}
	return len(out)
}

func decode(input string, f Format) (string, []string) {
	switch f {
	case Text:
		return decodeUTF8Bytes([]byte(input))
	case HexUTF8:
		b, warnings := parseHexBytes(input)
		text, more := decodeUTF8Bytes(b)
		return text, append(warnings, more...)
	case HexUTF16LE:
		b, warnings := parseHexBytes(input)
		text, more := decodeUTF16Bytes(b, false)
		return text, append(warnings, more...)
	case HexUTF16BE:
		b, warnings := parseHexBytes(input)
		text, more := decodeUTF16Bytes(b, true)
		return text, append(warnings, more...)
	case Codepoint:
		return decodeCodepoints(input)
	case Base64:
		b, warnings := parseBase64(input)
		text, more := decodeUTF8Bytes(b)
		return text, append(warnings, more...)
	case HexGBK:
		b, warnings := parseHexBytes(input)
		text, more := decodeGBKBytes(b)
		return text, append(warnings, more...)
	}
	return "", []string{"未知的输入格式：" + string(f)}
}

func encode(text string, f Format) (string, []string) {
	switch f {
	case Text:
		return text, nil
	case HexUTF8:
		return formatHexBytes([]byte(text)), nil
	case HexUTF16LE:
		return formatHexBytes(utf16Bytes(text, false)), nil
	case HexUTF16BE:
		return formatHexBytes(utf16Bytes(text, true)), nil
	case Codepoint:
		var b strings.Builder
		for i, r := range []rune(text) {
			if i > 0 {
				b.WriteByte(' ')
			}
			fmt.Fprintf(&b, "U+%04X", r)
		}
		return b.String(), nil
	case Base64:
		return base64.StdEncoding.EncodeToString([]byte(text)), nil
	case HexGBK:
		out, err := encodeGBK(text)
		if err != nil {
			return formatHexBytes(out), []string{"部分字符无法用 GBK 表示，已替换为 ?，结果可能出现乱码。"}
		}
		return formatHexBytes(out), nil
	}
	return "", []string{"未知的输出格式：" + string(f)}
}

// parseHexBytes parses a loose hex byte dump: whitespace, commas, colons,
// semicolons, dashes, brackets and 0x / \x prefixes are ignored. Non-hex
// characters are reported as warnings.
func parseHexBytes(input string) ([]byte, []string) {
	var warnings []string
	var digits []byte
	ignored := map[rune]bool{}
	for _, r := range input {
		switch {
		case r >= '0' && r <= '9', r >= 'a' && r <= 'f', r >= 'A' && r <= 'F':
			digits = append(digits, byte(r))
		case r == ' ' || r == '\t' || r == '\n' || r == '\r' || r == ',' || r == ';' ||
			r == ':' || r == '-' || r == '_' || r == '[' || r == ']' || r == '{' ||
			r == '}' || r == '(' || r == ')' || r == 'x' || r == 'X' || r == '\\' || r == '|':
			// separators / prefixes
		default:
			ignored[r] = true
		}
	}
	if len(ignored) > 0 {
		var bad strings.Builder
		n := 0
		for r := range ignored {
			if n >= 6 {
				bad.WriteString("…")
				break
			}
			if n > 0 {
				bad.WriteByte(' ')
			}
			bad.WriteRune(r)
			n++
		}
		warnings = append(warnings, fmt.Sprintf("十六进制输入中包含无效字符（%s），已忽略，结果可能出现乱码。", bad.String()))
	}
	if len(digits)%2 != 0 {
		warnings = append(warnings, fmt.Sprintf("十六进制数字为奇数位（%d 位），最后一位已补 0 处理，结果可能出现乱码。", len(digits)))
		digits = append(digits, '0')
	}
	out := make([]byte, len(digits)/2)
	for i := range out {
		hi := hexVal(digits[i*2])
		lo := hexVal(digits[i*2+1])
		out[i] = hi<<4 | lo
	}
	return out, warnings
}

func hexVal(c byte) byte {
	switch {
	case c >= '0' && c <= '9':
		return c - '0'
	case c >= 'a' && c <= 'f':
		return c - 'a' + 10
	case c >= 'A' && c <= 'F':
		return c - 'A' + 10
	}
	return 0
}

func formatHexBytes(b []byte) string {
	if len(b) == 0 {
		return ""
	}
	var sb strings.Builder
	sb.Grow(len(b) * 3)
	for i, c := range b {
		if i > 0 {
			sb.WriteByte(' ')
		}
		const hexDigits = "0123456789ABCDEF"
		sb.WriteByte(hexDigits[c>>4])
		sb.WriteByte(hexDigits[c&0x0F])
	}
	return sb.String()
}

func decodeUTF8Bytes(b []byte) (string, []string) {
	if utf8.Valid(b) {
		return string(b), nil
	}
	var sb strings.Builder
	invalid := 0
	for i := 0; i < len(b); {
		r, size := utf8.DecodeRune(b[i:])
		if r == utf8.RuneError && size == 1 {
			invalid++
			sb.WriteRune('\uFFFD')
			i++
			continue
		}
		sb.WriteRune(r)
		i += size
	}
	warning := fmt.Sprintf("检测到 %d 处无效的 UTF-8 字节，已替换为 �，结果可能出现乱码（若原文是 GBK 等编码，请改用对应输入格式）。", invalid)
	return sb.String(), []string{warning}
}

func decodeUTF16Bytes(b []byte, bigEndian bool) (string, []string) {
	var warnings []string
	if len(b)%2 != 0 {
		warnings = append(warnings, "UTF-16 字节数为奇数，末尾多余的 1 个字节已忽略，结果可能出现乱码。")
		b = b[:len(b)-1]
	}
	if len(b) >= 2 {
		if bigEndian && b[0] == 0xFE && b[1] == 0xFF {
			b = b[2:]
		} else if !bigEndian && b[0] == 0xFF && b[1] == 0xFE {
			b = b[2:]
		}
	}
	units := make([]uint16, len(b)/2)
	for i := range units {
		if bigEndian {
			units[i] = binary.BigEndian.Uint16(b[i*2:])
		} else {
			units[i] = binary.LittleEndian.Uint16(b[i*2:])
		}
	}
	bad := 0
	for i := 0; i < len(units); i++ {
		u := units[i]
		switch {
		case u >= 0xD800 && u <= 0xDBFF:
			if i+1 < len(units) && units[i+1] >= 0xDC00 && units[i+1] <= 0xDFFF {
				i++
			} else {
				bad++
			}
		case u >= 0xDC00 && u <= 0xDFFF:
			bad++
		}
	}
	if bad > 0 {
		warnings = append(warnings, fmt.Sprintf("检测到 %d 个无效的 UTF-16 代理项，已替换为 �，结果可能出现乱码。", bad))
	}
	return string(utf16.Decode(units)), warnings
}

func utf16Bytes(text string, bigEndian bool) []byte {
	units := utf16.Encode([]rune(text))
	if len(units) == 0 {
		return nil
	}
	b := make([]byte, len(units)*2)
	for i, u := range units {
		if bigEndian {
			binary.BigEndian.PutUint16(b[i*2:], u)
		} else {
			binary.LittleEndian.PutUint16(b[i*2:], u)
		}
	}
	return b
}

func decodeCodepoints(input string) (string, []string) {
	var warnings []string
	s := strings.ReplaceAll(input, `\u`, " U+")
	s = strings.ReplaceAll(s, `\U`, " U+")
	tokens := strings.FieldsFunc(s, func(r rune) bool {
		switch r {
		case ' ', '\t', '\n', '\r', ',', ';', '|':
			return true
		}
		return false
	})
	if len(tokens) == 0 {
		return "", nil
	}
	var sb strings.Builder
	invalid := 0
	for _, tok := range tokens {
		t := strings.TrimSpace(tok)
		if t == "" {
			continue
		}
		upper := strings.ToUpper(t)
		switch {
		case strings.HasPrefix(upper, "U+"):
			t = t[2:]
		case strings.HasPrefix(upper, "0X"):
			t = t[2:]
		case strings.HasPrefix(upper, "&#X") && strings.HasSuffix(t, ";"):
			t = t[3 : len(t)-1]
		}
		v, err := strconv.ParseUint(t, 16, 32)
		if err != nil || v > 0x10FFFF || (v >= 0xD800 && v <= 0xDFFF) {
			invalid++
			sb.WriteRune('\uFFFD')
			continue
		}
		sb.WriteRune(rune(v))
	}
	if invalid > 0 {
		warnings = append(warnings, fmt.Sprintf("检测到 %d 个无效的 Unicode 码点，已替换为 �，结果可能出现乱码。", invalid))
	}
	return sb.String(), warnings
}

func parseBase64(input string) ([]byte, []string) {
	clean := strings.Map(func(r rune) rune {
		if r == ' ' || r == '\t' || r == '\n' || r == '\r' {
			return -1
		}
		return r
	}, input)
	if clean == "" {
		return nil, nil
	}
	if b, err := base64.StdEncoding.DecodeString(clean); err == nil {
		return b, nil
	}
	if b, err := base64.RawStdEncoding.DecodeString(clean); err == nil {
		return b, []string{"Base64 输入缺少填充字符（=），已按无填充方式解码。"}
	}
	if b, err := base64.URLEncoding.DecodeString(clean); err == nil {
		return b, []string{"已按 URL 安全 Base64 解码。"}
	}
	if b, err := base64.RawURLEncoding.DecodeString(clean); err == nil {
		return b, []string{"已按无填充 URL 安全 Base64 解码。"}
	}
	// Best-effort: decode as much as possible and warn loudly.
	var b []byte
	for len(clean) >= 4 {
		chunk, err := base64.StdEncoding.DecodeString(clean[:4])
		if err != nil {
			break
		}
		b = append(b, chunk...)
		clean = clean[4:]
	}
	return b, []string{"Base64 数据无效或不完整，已尽可能解码，结果可能出现乱码。"}
}

func decodeGBKBytes(b []byte) (string, []string) {
	if len(b) == 0 {
		return "", nil
	}
	dec := simplifiedchinese.GBK.NewDecoder()
	reader := transform.NewReader(strings.NewReader(string(b)), dec)
	out, err := io.ReadAll(reader)
	text := string(out)
	var warnings []string
	if err != nil || strings.ContainsRune(text, '\uFFFD') {
		warnings = append(warnings, "字节不符合 GBK 编码（或包含无法映射的字节），已替换为 �，结果可能出现乱码。")
	}
	return text, warnings
}

func encodeGBK(text string) ([]byte, error) {
	if text == "" {
		return nil, nil
	}
	enc := simplifiedchinese.GBK.NewEncoder()
	out, _, err := transform.Bytes(enc, []byte(text))
	if err == nil {
		return out, nil
	}
	// Encode rune by rune so unsupported characters become '?' instead of
	// failing the whole conversion.
	var b []byte
	for _, r := range []rune(text) {
		part, _, rerr := transform.Bytes(enc, []byte(string(r)))
		if rerr != nil {
			b = append(b, '?')
			continue
		}
		b = append(b, part...)
	}
	return b, err
}
