package useracct

import (
	"os"
	"path/filepath"
	"testing"
)

func newTestStore(t *testing.T) Store {
	t.Helper()
	root := t.TempDir()
	etc := filepath.Join(root, "etc")
	if err := os.MkdirAll(etc, 0o755); err != nil {
		t.Fatal(err)
	}
	passwd := "root:x:0:0:root:/root:/bin/sh\nnobody:x:65534:65534:nobody:/:/sbin/nologin\n"
	shadow := "root:*::0:::::\nnobody:!::0:::::\n"
	group := "root:x:0:root\nnobody:x:65534:nobody\n"
	for name, content := range map[string]string{"passwd": passwd, "shadow": shadow, "group": group} {
		if err := os.WriteFile(filepath.Join(etc, name), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return New(root)
}

func TestAddUserAndAuthenticate(t *testing.T) {
	s := newTestStore(t)
	u, err := s.AddUser("alice", "s3cret!")
	if err != nil {
		t.Fatal(err)
	}
	if u.UID != 1000 || u.Home != "/home/alice" {
		t.Fatalf("unexpected user: %+v", u)
	}
	users, err := s.RegularUsers()
	if err != nil || len(users) != 1 || users[0].Name != "alice" || !users[0].HasPassword {
		t.Fatalf("RegularUsers = %+v, %v", users, err)
	}
	ok, err := s.Authenticate("alice", "s3cret!")
	if err != nil || !ok {
		t.Fatalf("Authenticate(alice, correct) = %v, %v", ok, err)
	}
	ok, _ = s.Authenticate("alice", "wrong")
	if ok {
		t.Fatal("wrong password accepted")
	}
	ok, _ = s.Authenticate("nobody", "")
	if ok {
		t.Fatal("locked account accepted")
	}
	// Second user gets the next UID.
	u2, err := s.AddUser("bob", "pw2")
	if err != nil || u2.UID != 1001 {
		t.Fatalf("second user = %+v, %v", u2, err)
	}
	if _, err := s.AddUser("alice", "x"); err == nil {
		t.Fatal("duplicate user accepted")
	}
	if _, err := s.AddUser("Bad Name", "x"); err == nil {
		t.Fatal("invalid name accepted")
	}
	if _, err := os.Stat(filepath.Join(s.Root, "home", "alice", "桌面")); err != nil {
		t.Fatalf("home folder missing: %v", err)
	}
}

func TestRootPasswordAndLoginConfig(t *testing.T) {
	s := newTestStore(t)
	if s.LoginEnabled() {
		t.Fatal("login should be disabled by default")
	}
	if ok, _ := s.Authenticate("root", ""); ok {
		t.Fatal("locked root accepted empty password")
	}
	if err := s.SetPassword("root", "toor"); err != nil {
		t.Fatal(err)
	}
	if ok, _ := s.Authenticate("root", "toor"); !ok {
		t.Fatal("root password did not authenticate")
	}
	if err := s.SetLoginEnabled(true); err != nil {
		t.Fatal(err)
	}
	if !s.LoginEnabled() {
		t.Fatal("login config was not persisted")
	}
	s.SetLastUser("root")
	if s.LastUser() != "root" {
		t.Fatalf("last user = %q", s.LastUser())
	}
	if cands := s.LoginCandidates(); len(cands) == 0 || cands[len(cands)-1] != "root" {
		t.Fatalf("login candidates = %v", cands)
	}
}

func TestDeleteUser(t *testing.T) {
	s := newTestStore(t)
	if _, err := s.AddUser("carol", "pw"); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteUser("carol"); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := s.Lookup("carol"); ok {
		t.Fatal("deleted user still present")
	}
	if err := s.DeleteUser("root"); err == nil {
		t.Fatal("root should not be deletable")
	}
}

func TestPasswordCanBeCleared(t *testing.T) {
	s := newTestStore(t)
	if _, err := s.AddUser("dave", "pw"); err != nil {
		t.Fatal(err)
	}
	if err := s.SetPassword("dave", ""); err != nil {
		t.Fatal(err)
	}
	if ok, _ := s.Authenticate("dave", ""); !ok {
		t.Fatal("empty password should authenticate after clearing")
	}
	if ok, _ := s.Authenticate("dave", "pw"); ok {
		t.Fatal("old password still works after clearing")
	}
}
