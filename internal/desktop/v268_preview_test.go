package desktop

import (
	"os"
	"path/filepath"
	"testing"

	"win95linux/internal/encodingconv"
	"win95linux/internal/ui"
	"win95linux/internal/useracct"
)

// TestV268Previews renders the new 26.8 screens to out/ for visual inspection.
func TestV268Previews(t *testing.T) {
	if _, err := os.Stat("/Users/madic/aiwork/win95linux/out"); err != nil {
		t.Skip("preview output directory not present")
	}
	isolatePrefs(t)
	root := seedAccountRoot(t)
	store := useracct.New(root)
	if _, err := store.AddUser("alice", "secret"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.AddUser("bob", "pw"); err != nil {
		t.Fatal(err)
	}
	if err := store.SetLoginEnabled(true); err != nil {
		t.Fatal(err)
	}
	oldRoot := userAccountsRoot
	userAccountsRoot = root
	t.Cleanup(func() { userAccountsRoot = oldRoot })

	d := New(1024, 768, ModeDesktop, Host{Info: "预览环境"})
	d.clock = "09:41"
	d.cpuPct, d.memPct = 37, 64
	c := ui.NewCanvas(1024, 768)

	// Login screen with drop-down open.
	if d.login == nil {
		t.Fatal("login overlay missing")
	}
	d.Draw(c)
	savePreview(t, c, "desk-preview-v268-login.png")
	d.login.showDrop = true
	d.login.dropSel = 1
	d.Draw(c)
	savePreview(t, c, "desk-preview-v268-login-dropdown.png")
	d.login = nil

	// Accessibility app.
	d.openAccessibility()
	d.Draw(c)
	savePreview(t, c, "desk-preview-v268-accessibility.png")
	// close all windows
	d.windows = nil
	d.active = nil

	// Print center.
	d.openPrintCenter()
	d.Draw(c)
	savePreview(t, c, "desk-preview-v268-printcenter.png")
	d.windows = nil
	d.active = nil

	// Nested sandbox window.
	a := d.openNestedSandbox()
	a.Animate(d, a.win, a.lastTick.Add(1))
	a.dirty = true
	d.Draw(c)
	savePreview(t, c, "desk-preview-v268-nested.png")

	// User accounts app.
	d.windows = nil
	d.active = nil
	d.openUserAccounts()
	d.Draw(c)
	savePreview(t, c, "desk-preview-v268-useraccounts.png")

	// Encoding converter (normal and garbled-warning states).
	d.windows = nil
	d.active = nil
	enc := d.openEncodingConv()
	enc.input = []rune("中文 UTF-16 测试")
	enc.reconvert()
	d.Draw(c)
	savePreview(t, c, "desk-preview-v269-encodingconv.png")
	enc.inFmt = indexOfFormat(enc.formats, encodingconv.HexUTF8)
	enc.outFmt = indexOfFormat(enc.formats, encodingconv.Text)
	enc.input = []rune("D6 D0 CE C4")
	enc.reconvert()
	d.Draw(c)
	savePreview(t, c, "desk-preview-v269-encodingconv-warning.png")
	_ = filepath.Join
}
