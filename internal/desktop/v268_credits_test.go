package desktop

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestEasterEggRenameSequence(t *testing.T) {
	old := shortcutsDir
	shortcutsDir = t.TempDir()
	t.Cleanup(func() { shortcutsDir = old })

	d := testDesktop(t)
	dir := filepath.Join(shortcutsDir, "新建文件夹")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}

	// Renaming straight to the second or third name without the previous step
	// must not arm the easter egg.
	p2 := filepath.Join(shortcutsDir, eggRename2)
	d.noteEggRename(dir, p2, eggRename2)
	if d.eggArmed(p2) {
		t.Fatal("egg armed without the first rename")
	}

	// Correct sequence: 新建文件夹 → name1 → name2 → name3.
	p1 := filepath.Join(shortcutsDir, eggRename1)
	d.noteEggRename(dir, p1, eggRename1)
	if d.eggStage[p1] != 1 || d.eggArmed(p1) {
		t.Fatalf("stage after rename 1 = %d", d.eggStage[p1])
	}
	d.noteEggRename(p1, p2, eggRename2)
	if d.eggStage[p2] != 2 {
		t.Fatalf("stage after rename 2 = %d", d.eggStage[p2])
	}
	p3 := filepath.Join(shortcutsDir, eggRename3)
	d.noteEggRename(p2, p3, eggRename3)
	if !d.eggArmed(p3) {
		t.Fatalf("egg not armed after rename 3, stage=%d", d.eggStage[p3])
	}
	if err := os.Mkdir(p3, 0o755); err != nil {
		t.Fatal(err)
	}

	d.openDesktopPath(p3)
	if d.credits == nil {
		t.Fatal("double-clicking the armed folder did not start the credits")
	}
}

func TestEasterEggCreditsDismiss(t *testing.T) {
	d := testDesktop(t)
	d.credits = &creditsOverlay{start: time.Now()}
	// Inside the grace period the click that opened it must not dismiss it.
	d.Key(KeyEvent{Name: "Space"})
	if d.credits == nil {
		t.Fatal("credits closed during grace period")
	}
	d.credits.start = time.Now().Add(-2 * creditsGrace)
	d.Key(KeyEvent{Name: "Space"})
	if d.credits != nil {
		t.Fatal("credits did not close on key press")
	}
}

func TestEasterEggWrongRenameResets(t *testing.T) {
	old := shortcutsDir
	shortcutsDir = t.TempDir()
	t.Cleanup(func() { shortcutsDir = old })

	d := testDesktop(t)
	dir := filepath.Join(shortcutsDir, "新建文件夹")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	p1 := filepath.Join(shortcutsDir, eggRename1)
	d.noteEggRename(dir, p1, eggRename1)
	// Renaming to an unrelated name resets the sequence.
	pX := filepath.Join(shortcutsDir, "随便什么名字")
	d.noteEggRename(p1, pX, "随便什么名字")
	if d.eggStage[pX] != 0 {
		t.Fatalf("wrong rename left stage %d", d.eggStage[pX])
	}
	p2 := filepath.Join(shortcutsDir, eggRename2)
	d.noteEggRename(pX, p2, eggRename2)
	if d.eggArmed(p2) {
		t.Fatal("egg armed after reset")
	}
}
