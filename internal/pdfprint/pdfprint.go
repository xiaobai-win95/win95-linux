// Package pdfprint writes minimal image-based PDF documents. Each page is a
// 32-bit XRGB bitmap (as drawn by the desktop canvas), compressed with
// FlateDecode and embedded as a full-page RGB image. This keeps Chinese text
// and graphics intact without needing an embedded font.
package pdfprint

import (
	"bytes"
	"compress/zlib"
	"fmt"
	"os"
	"sort"
	"strings"
	"time"
)

// Page is one raster page. Pix holds 0x00RRGGBB pixels, row-major.
type Page struct {
	W, H, Stride int
	Pix          []uint32
}

// A4 page size in PDF points.
const (
	PageW = 595.0
	PageH = 842.0
)

// WritePDF writes pages to path.
func WritePDF(path string, pages []Page) error {
	data, err := Bytes(pages)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dirOf(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o644)
}

func dirOf(path string) string {
	i := strings.LastIndex(path, "/")
	if i <= 0 {
		return "."
	}
	return path[:i]
}

type pdfObj struct {
	num  int
	body []byte
}

// Bytes builds the PDF file contents.
func Bytes(pages []Page) ([]byte, error) {
	if len(pages) == 0 {
		return nil, fmt.Errorf("没有可打印的页面")
	}
	const catalogNum = 1
	const pagesNum = 2
	next := 3
	var objs []pdfObj
	addObj := func(body []byte) int {
		n := next
		next++
		objs = append(objs, pdfObj{num: n, body: body})
		return n
	}

	var pageNums []int
	for _, p := range pages {
		if p.W <= 0 || p.H <= 0 {
			return nil, fmt.Errorf("页面尺寸无效")
		}
		stride := p.Stride
		if stride <= 0 {
			stride = p.W
		}
		if len(p.Pix) < p.W*p.H {
			return nil, fmt.Errorf("页面像素数据不足")
		}
		rgb := make([]byte, 0, p.W*p.H*3)
		for y := 0; y < p.H; y++ {
			row := p.Pix[y*stride : y*stride+p.W]
			for _, col := range row {
				rgb = append(rgb, byte(col>>16), byte(col>>8), byte(col))
			}
		}
		var comp bytes.Buffer
		zw, _ := zlib.NewWriterLevel(&comp, zlib.BestSpeed)
		if _, err := zw.Write(rgb); err != nil {
			return nil, err
		}
		if err := zw.Close(); err != nil {
			return nil, err
		}

		imgBody := &bytes.Buffer{}
		fmt.Fprintf(imgBody, "<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length %d >>\nstream\n",
			p.W, p.H, comp.Len())
		imgBody.Write(comp.Bytes())
		imgBody.WriteString("\nendstream")
		imgNum := addObj(imgBody.Bytes())

		content := fmt.Sprintf("q %.2f 0 0 %.2f 0 0 cm /Im Do Q", PageW, PageH)
		contentNum := addObj([]byte(fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(content), content)))

		pageBody := fmt.Sprintf("<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %.0f %.0f] /Resources << /XObject << /Im %d 0 R >> >> /Contents %d 0 R >>",
			pagesNum, PageW, PageH, imgNum, contentNum)
		pageNum := addObj([]byte(pageBody))
		pageNums = append(pageNums, pageNum)
	}

	kids := make([]string, 0, len(pageNums))
	for _, n := range pageNums {
		kids = append(kids, fmt.Sprintf("%d 0 R", n))
	}
	objs = append(objs, pdfObj{num: pagesNum, body: []byte(fmt.Sprintf("<< /Type /Pages /Kids [%s] /Count %d >>", strings.Join(kids, " "), len(pageNums)))})
	objs = append(objs, pdfObj{num: catalogNum, body: []byte(fmt.Sprintf("<< /Type /Catalog /Pages %d 0 R >>", pagesNum))})
	sort.Slice(objs, func(i, j int) bool { return objs[i].num < objs[j].num })

	var buf bytes.Buffer
	buf.WriteString("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n")
	offsets := make(map[int]int, len(objs))
	for _, o := range objs {
		offsets[o.num] = buf.Len()
		fmt.Fprintf(&buf, "%d 0 obj\n", o.num)
		buf.Write(o.body)
		buf.WriteString("\nendobj\n")
	}
	xrefPos := buf.Len()
	fmt.Fprintf(&buf, "xref\n0 %d\n", next)
	buf.WriteString("0000000000 65535 f \n")
	for n := 1; n < next; n++ {
		fmt.Fprintf(&buf, "%010d 00000 n \n", offsets[n])
	}
	now := time.Now().Format("20060102150405")
	fmt.Fprintf(&buf, "trailer\n<< /Size %d /Root %d 0 R /Info << /Producer (Windows 95 Linux Print Center) /CreationDate (D:%s) >> >>\nstartxref\n%d\n%%%%EOF\n",
		next, catalogNum, now, xrefPos)
	return buf.Bytes(), nil
}
