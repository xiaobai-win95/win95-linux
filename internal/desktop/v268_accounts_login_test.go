package desktop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"win95linux/internal/ui"
	"win95linux/internal/useracct"
)

func seedAccountRoot(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	etc := filepath.Join(root, "etc")
	if err := os.MkdirAll(etc, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(etc, "passwd"), []byte("root:x:0:0:root:/root:/bin/sh\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(etc, "shadow"), []byte("root:*::0:::::\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(etc, "group"), []byte("root:x:0:\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "home"), 0o755); err != nil {
		t.Fatal(err)
	}
	return root
}

func TestApplyInstallAccounts(t *testing.T) {
	root := seedAccountRoot(t)
	acct := installAccounts{
		Users: []installAccount{
			{Name: "alice", Password: "secret"},
			{Name: "bob", Password: ""},
		},
		RootSet:  true,
		RootPass: "rootpw",
		Login:    true,
	}
	if err := applyInstallAccounts(root, acct); err != nil {
		t.Fatalf("applyInstallAccounts: %v", err)
	}
	store := useracct.New(root)
	users, err := store.RegularUsers()
	if err != nil {
		t.Fatal(err)
	}
	if len(users) != 2 {
		t.Fatalf("regular users = %d, want 2: %+v", len(users), users)
	}
	if ok, _ := store.Authenticate("alice", "secret"); !ok {
		t.Fatal("alice/secret should authenticate")
	}
	if ok, _ := store.Authenticate("alice", "wrong"); ok {
		t.Fatal("alice/wrong should fail")
	}
	if ok, _ := store.Authenticate("bob", ""); !ok {
		t.Fatal("bob with empty password should authenticate")
	}
	if ok, _ := store.Authenticate("root", "rootpw"); !ok {
		t.Fatal("root/rootpw should authenticate")
	}
	if !store.LoginEnabled() {
		t.Fatal("login screen should be enabled")
	}
}

func TestApplyInstallAccountsNoLogin(t *testing.T) {
	root := seedAccountRoot(t)
	if err := applyInstallAccounts(root, installAccounts{Login: false}); err != nil {
		t.Fatal(err)
	}
	store := useracct.New(root)
	if store.LoginEnabled() {
		t.Fatal("login screen should be disabled")
	}
	if ok, _ := store.Authenticate("root", ""); !ok {
		t.Fatal("root without password should accept empty password")
	}
}

func TestLoginScreenChecksCredentials(t *testing.T) {
	root := seedAccountRoot(t)
	store := useracct.New(root)
	if _, err := store.AddUser("alice", "secret"); err != nil {
		t.Fatal(err)
	}
	if err := store.SetLoginEnabled(true); err != nil {
		t.Fatal(err)
	}
	oldRoot := userAccountsRoot
	userAccountsRoot = root
	t.Cleanup(func() { userAccountsRoot = oldRoot })
	oldPrefs := prefsPath
	prefsPath = filepath.Join(t.TempDir(), "desktop.json")
	t.Cleanup(func() { prefsPath = oldPrefs })
	oldShort := shortcutsDir
	shortcutsDir = t.TempDir()
	t.Cleanup(func() { shortcutsDir = oldShort })

	d := New(1024, 768, ModeDesktop, Host{})
	if d.login == nil {
		t.Fatal("login overlay should be shown when login is enabled")
	}
	typeText := func(s string) {
		for _, r := range s {
			d.Key(KeyEvent{Rune: r, Name: string(r)})
		}
	}
	typeText("alice")
	if got := d.login.user; got != "alice" {
		t.Fatalf("typed user = %q", got)
	}
	// Tab moves focus to the password field.
	d.Key(KeyEvent{Name: "Tab"})
	if d.login.focus != 1 {
		t.Fatalf("focus = %d, want password field", d.login.focus)
	}
	typeText("wrong")
	d.Key(KeyEvent{Name: "Enter"})
	if d.login == nil {
		t.Fatal("wrong password must not log in")
	}
	if !strings.Contains(d.login.err, "密码不正确") {
		t.Fatalf("err = %q, want password error", d.login.err)
	}
	if d.login.pass != "" {
		t.Fatalf("password should be cleared after failure, got %q", d.login.pass)
	}
	typeText("secret")
	d.Key(KeyEvent{Name: "Enter"})
	if d.login != nil {
		t.Fatal("correct password should close the login screen")
	}
	if d.sessionUser != "alice" {
		t.Fatalf("sessionUser = %q, want alice", d.sessionUser)
	}
	if store.LastUser() != "alice" {
		t.Fatalf("last user = %q", store.LastUser())
	}
}

func TestLoginScreenDropdownPicksUser(t *testing.T) {
	root := seedAccountRoot(t)
	store := useracct.New(root)
	if _, err := store.AddUser("alice", "pw"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.AddUser("carol", "pw2"); err != nil {
		t.Fatal(err)
	}
	oldRoot := userAccountsRoot
	userAccountsRoot = root
	t.Cleanup(func() { userAccountsRoot = oldRoot })
	oldPrefs := prefsPath
	prefsPath = filepath.Join(t.TempDir(), "desktop.json")
	t.Cleanup(func() { prefsPath = oldPrefs })
	oldShort := shortcutsDir
	shortcutsDir = t.TempDir()
	t.Cleanup(func() { shortcutsDir = oldShort })

	d := New(1024, 768, ModeDesktop, Host{})
	d.login = newLoginOverlay(d, store)
	c := ui.NewCanvas(d.W, d.H)
	d.Draw(c) // compute field rects
	o := d.login
	// Click the drop-down arrow.
	d.Mouse(MouseEvent{Kind: MouseDown, Button: 1, X: o.dropBtnR.X + 4, Y: o.dropBtnR.Y + 4})
	if !o.showDrop {
		t.Fatal("drop-down should open after clicking the arrow")
	}
	d.Draw(c) // compute item rects
	if len(o.dropRects) != 3 {
		t.Fatalf("drop-down items = %d, want 3 (alice, carol, root)", len(o.dropRects))
	}
	r := o.dropRects[1]
	d.Mouse(MouseEvent{Kind: MouseDown, Button: 1, X: r.X + 4, Y: r.Y + 4})
	if o.user != "carol" {
		t.Fatalf("picked user = %q, want carol", o.user)
	}
	if o.showDrop {
		t.Fatal("drop-down should close after picking")
	}
	if o.focus != 1 {
		t.Fatalf("focus should move to password, got %d", o.focus)
	}
}

func TestLoginScreenUnknownUserShowsError(t *testing.T) {
	root := seedAccountRoot(t)
	store := useracct.New(root)
	if err := store.SetLoginEnabled(true); err != nil {
		t.Fatal(err)
	}
	oldRoot := userAccountsRoot
	userAccountsRoot = root
	t.Cleanup(func() { userAccountsRoot = oldRoot })
	oldPrefs := prefsPath
	prefsPath = filepath.Join(t.TempDir(), "desktop.json")
	t.Cleanup(func() { prefsPath = oldPrefs })
	oldShort := shortcutsDir
	shortcutsDir = t.TempDir()
	t.Cleanup(func() { shortcutsDir = oldShort })

	d := New(1024, 768, ModeDesktop, Host{})
	d.Key(KeyEvent{Rune: 'n', Name: "N"})
	d.Key(KeyEvent{Rune: 'o', Name: "O"})
	d.Key(KeyEvent{Name: "Enter"})
	if d.login == nil || !strings.Contains(d.login.err, "用户名不存在") {
		t.Fatalf("expected unknown-user error, got %+v", d.login)
	}
}
