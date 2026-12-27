package desktop

import (
	"time"

	"win95linux/internal/ui"
)

// 专属彩蛋：在 Win95 桌面上新建一个文件夹，依次重命名为下面三个名字，
// 然后双击它，会播放 Windows 95 风格的“Windows 95 Linux 产品团队！”滚动致谢。
const (
	eggRename1 = "现在，就是你们一直在等待的时刻"
	eggRename2 = "我们自豪地呈现，供您观赏"
	eggRename3 = "Windows 95 Linux 产品团队！"
)

const creditsGrace = 700 * time.Millisecond

type creditsOverlay struct {
	start time.Time
}

// noteEggRename tracks the three-step rename sequence for desktop folders.
// oldPath is the path before the rename and newPath the path after it.
func (d *Desktop) noteEggRename(oldPath, newPath, newName string) {
	if d.eggStage == nil {
		d.eggStage = map[string]int{}
	}
	oldStage := d.eggStage[oldPath]
	newStage := 0
	switch {
	case newName == eggRename1:
		newStage = 1
	case newName == eggRename2 && oldStage == 1:
		newStage = 2
	case newName == eggRename3 && oldStage == 2:
		newStage = 3
	}
	delete(d.eggStage, oldPath)
	if newStage > 0 {
		d.eggStage[newPath] = newStage
	}
}

func (d *Desktop) eggArmed(path string) bool {
	return d.eggStage != nil && d.eggStage[path] == 3
}

func (d *Desktop) startCredits() {
	d.credits = &creditsOverlay{start: time.Now()}
	d.closeContext()
	d.startOpen = false
	d.startSub = ""
	d.imeCommit("")
	beep()
	d.Invalidate()
}

// handleCreditsInput closes the credits overlay on a click or key press after
// a short grace period so the double-click that opened it does not close it.
func (d *Desktop) handleCreditsInput() {
	if d.credits == nil || time.Since(d.credits.start) < creditsGrace {
		return
	}
	d.credits = nil
	d.lastInput = time.Now()
	d.Invalidate()
}

var creditLines = []struct {
	title bool
	text  string
}{
	{title: true, text: "Windows 95 Linux 产品团队！"},
	{text: ""},
	{text: "Windows 95 Linux 中文版 26.10"},
	{text: ""},
	{text: "—— 设计 · 实现 · 测试 ——"},
	{text: "产品团队"},
	{text: ""},
	{text: "窗口管理  ·  任务栏  ·  开始菜单"},
	{text: "浏览器  ·  办公  ·  游戏"},
	{text: "安装程序  ·  系统更新"},
	{text: "嵌套系统  ·  Windows 95 Linux 沙盒"},
	{text: ""},
	{text: "特别感谢"},
	{text: "每一位使用 Windows 95 Linux 的你"},
	{text: ""},
	{text: "现在，就是你们一直在等待的时刻"},
	{text: "我们自豪地呈现，供您观赏"},
	{text: ""},
	{title: true, text: "感谢您的观看！"},
	{text: ""},
	{text: "单击或按任意键返回桌面"},
}

func (d *Desktop) drawCredits(c *ui.Canvas) {
	c.FillRect(ui.Rect{0, 0, c.W, c.H}, 0x000000)
	f := ui.DefaultFont()

	// Classic Win95 credits: text scrolls upward from below the screen and
	// stops when the final line is centered.
	const lineH = 26
	elapsed := time.Since(d.credits.start)
	totalH := len(creditLines) * lineH
	speed := 36.0 // pixels per second
	top := float64(c.H) - elapsed.Seconds()*speed
	minTop := float64(c.H/2) - float64(totalH)/2
	if top < minTop {
		top = minTop
	}

	// Title bar banner.
	banner := ui.Rect{0, 0, c.W, 34}
	c.FillRect(banner, 0x000080)
	f.TextBold(c, 14, 9, "Windows 95 Linux 产品团队！", ui.ColWhite)
	f.TextRight(c, c.W-12, 9, "专属彩蛋", 0xC8DCFF)

	for i, ln := range creditLines {
		y := int(top) + i*lineH
		if y < 40 || y > c.H-20 {
			continue
		}
		text := ln.text
		if text == "" {
			continue
		}
		if ln.title {
			scale := 2
			for scale > 1 && f.ScaledWidth(text, scale) > c.W-40 {
				scale--
			}
			x := (c.W - f.ScaledWidth(text, scale)) / 2
			col := uint32(0xFFD700)
			if i == 0 {
				col = ui.ColWhite
			}
			f.Scaled(c, x, y, text, col, scale)
			continue
		}
		x := (c.W - f.Width(text)) / 2
		col := uint32(0xE0E0E0)
		if i%2 == 0 {
			col = 0xA8D8FF
		}
		f.Text(c, x, y, text, col)
	}
}
