package useracct

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// Store points at a root filesystem. Root is "" or "/" for the live system,
// or a mounted target slot (e.g. /mnt/win95-super/slots/A) for the installer.
type Store struct {
	Root string
}

func New(root string) Store {
	if root == "" {
		root = "/"
	}
	return Store{Root: root}
}

func (s Store) path(p string) string {
	return filepath.Join(s.Root, p)
}

// User is one entry from /etc/passwd.
type User struct {
	Name        string
	UID         int
	GID         int
	Gecos       string
	Home        string
	Shell       string
	IsRoot      bool
	HasPassword bool
	Locked      bool
}

type loginConfig struct {
	Enabled  bool   `json:"enabled"`
	LastUser string `json:"last_user,omitempty"`
}

const (
	minRegularUID = 1000
	maxRegularUID = 60000
)

var ErrInvalidName = errors.New("用户名只能包含小写字母、数字、下划线，且以字母或下划线开头（1-32 位）")

// ValidName reports whether name is an acceptable regular-user name.
func ValidName(name string) bool {
	if len(name) == 0 || len(name) > 32 {
		return false
	}
	for i, r := range name {
		switch {
		case r >= 'a' && r <= 'z':
		case i > 0 && r >= '0' && r <= '9':
		case r == '_' || r == '-':
		default:
			return false
		}
	}
	return true
}

type passwdEntry struct {
	Name  string
	UID   int
	GID   int
	Gecos string
	Home  string
	Shell string
}

func (s Store) readLines(rel string) ([]string, error) {
	b, err := os.ReadFile(s.path(rel))
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	text := strings.ReplaceAll(string(b), "\r\n", "\n")
	text = strings.TrimRight(text, "\n")
	if text == "" {
		return nil, nil
	}
	return strings.Split(text, "\n"), nil
}

func (s Store) writeLines(rel string, lines []string, mode os.FileMode) error {
	path := s.path(rel)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	data := strings.Join(lines, "\n") + "\n"
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(data), mode); err != nil {
		return err
	}
	if err := os.Chmod(tmp, mode); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func parsePasswd(lines []string) []passwdEntry {
	var out []passwdEntry
	for _, ln := range lines {
		if strings.TrimSpace(ln) == "" || strings.HasPrefix(ln, "#") {
			continue
		}
		f := strings.Split(ln, ":")
		if len(f) < 7 {
			continue
		}
		uid, err1 := strconv.Atoi(f[2])
		gid, err2 := strconv.Atoi(f[3])
		if err1 != nil || err2 != nil {
			continue
		}
		out = append(out, passwdEntry{Name: f[0], UID: uid, GID: gid, Gecos: f[4], Home: f[5], Shell: f[6]})
	}
	return out
}

func (s Store) shadowMap() map[string]string {
	lines, _ := s.readLines("etc/shadow")
	m := map[string]string{}
	for _, ln := range lines {
		f := strings.Split(ln, ":")
		if len(f) >= 2 {
			m[f[0]] = f[1]
		}
	}
	return m
}

func isLocked(hash string) bool {
	return strings.HasPrefix(hash, "!") || strings.HasPrefix(hash, "*")
}

func (s Store) decorate(e passwdEntry, shadows map[string]string) User {
	h := shadows[e.Name]
	return User{
		Name:        e.Name,
		UID:         e.UID,
		GID:         e.GID,
		Gecos:       e.Gecos,
		Home:        e.Home,
		Shell:       e.Shell,
		IsRoot:      e.UID == 0,
		HasPassword: h != "" && !isLocked(h),
		Locked:      isLocked(h),
	}
}

// RegularUsers returns non-system accounts (UID 1000..59999), sorted by UID.
func (s Store) RegularUsers() ([]User, error) {
	lines, err := s.readLines("etc/passwd")
	if err != nil {
		return nil, err
	}
	shadows := s.shadowMap()
	var out []User
	for _, e := range parsePasswd(lines) {
		if e.UID >= minRegularUID && e.UID < maxRegularUID {
			out = append(out, s.decorate(e, shadows))
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].UID < out[j].UID })
	return out, nil
}

// Lookup finds any account by name.
func (s Store) Lookup(name string) (User, bool, error) {
	lines, err := s.readLines("etc/passwd")
	if err != nil {
		return User{}, false, err
	}
	shadows := s.shadowMap()
	for _, e := range parsePasswd(lines) {
		if e.Name == name {
			return s.decorate(e, shadows), true, nil
		}
	}
	return User{}, false, nil
}

// LoginCandidates returns the names shown in the login drop-down: regular
// users first, then root.
func (s Store) LoginCandidates() []string {
	users, _ := s.RegularUsers()
	names := make([]string, 0, len(users)+1)
	for _, u := range users {
		names = append(names, u.Name)
	}
	names = append(names, "root")
	return names
}

// AddUser creates a regular account with a home directory.
func (s Store) AddUser(name, password string) (User, error) {
	if !ValidName(name) {
		return User{}, ErrInvalidName
	}
	if _, ok, _ := s.Lookup(name); ok {
		return User{}, fmt.Errorf("用户 %s 已存在", name)
	}
	passwd, err := s.readLines("etc/passwd")
	if err != nil {
		return User{}, err
	}
	entries := parsePasswd(passwd)
	nextUID := minRegularUID
	for _, e := range entries {
		if e.UID >= nextUID && e.UID < maxRegularUID {
			nextUID = e.UID + 1
		}
	}
	hash := ""
	if password != "" {
		hash, err = HashPassword(password)
		if err != nil {
			return User{}, err
		}
	}
	home := "/home/" + name
	passwd = append(passwd, fmt.Sprintf("%s:x:%d:%d::%s:/bin/sh", name, nextUID, nextUID, home))
	if err := s.writeLines("etc/passwd", passwd, 0o644); err != nil {
		return User{}, err
	}

	shadow, err := s.readLines("etc/shadow")
	if err != nil {
		return User{}, err
	}
	shadow = upsertColon(shadow, name, []string{name, hash, "19000", "0", "99999", "7", "", "", ""})
	if err := s.writeLines("etc/shadow", shadow, 0o600); err != nil {
		return User{}, err
	}

	group, err := s.readLines("etc/group")
	if err != nil {
		return User{}, err
	}
	if !hasGroup(group, name) {
		group = append(group, fmt.Sprintf("%s:x:%d:", name, nextUID))
		if err := s.writeLines("etc/group", group, 0o644); err != nil {
			return User{}, err
		}
	}

	// Create the home directory with a few familiar folders.
	homeDir := s.path("home/" + name)
	for _, sub := range []string{"", "桌面", "文档", "下载", "图片"} {
		if err := os.MkdirAll(filepath.Join(homeDir, sub), 0o755); err != nil {
			return User{}, err
		}
	}
	_ = os.Chown(homeDir, nextUID, nextUID)
	_ = os.Chown(s.path("home"), 0, 0)

	return User{Name: name, UID: nextUID, GID: nextUID, Home: home, Shell: "/bin/sh", HasPassword: password != ""}, nil
}

func hasGroup(lines []string, name string) bool {
	for _, ln := range lines {
		if strings.HasPrefix(ln, name+":") {
			return true
		}
	}
	return false
}

// upsertColon replaces the line whose first field is name, or appends it.
func upsertColon(lines []string, name string, fields []string) []string {
	line := strings.Join(fields, ":")
	for i, ln := range lines {
		if strings.HasPrefix(ln, name+":") {
			lines[i] = line
			return lines
		}
	}
	return append(lines, line)
}

// SetPassword sets (or clears, when password is empty) an account's password.
func (s Store) SetPassword(name, password string) error {
	if _, ok, _ := s.Lookup(name); !ok {
		return fmt.Errorf("用户 %s 不存在", name)
	}
	var hash string
	var err error
	if password == "" {
		hash = ""
	} else {
		hash, err = HashPassword(password)
		if err != nil {
			return err
		}
	}
	shadow, err := s.readLines("etc/shadow")
	if err != nil {
		return err
	}
	shadow = upsertColon(shadow, name, []string{name, hash, "19000", "0", "99999", "7", "", "", ""})
	return s.writeLines("etc/shadow", shadow, 0o600)
}

// DeleteUser removes a regular account (its home directory is kept).
func (s Store) DeleteUser(name string) error {
	u, ok, err := s.Lookup(name)
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("用户 %s 不存在", name)
	}
	if u.IsRoot {
		return errors.New("不能删除 root 账户")
	}
	passwd, _ := s.readLines("etc/passwd")
	passwd = removeLine(passwd, name)
	if err := s.writeLines("etc/passwd", passwd, 0o644); err != nil {
		return err
	}
	shadow, _ := s.readLines("etc/shadow")
	shadow = removeLine(shadow, name)
	if err := s.writeLines("etc/shadow", shadow, 0o600); err != nil {
		return err
	}
	group, _ := s.readLines("etc/group")
	group = removeLine(group, name)
	_ = s.writeLines("etc/group", group, 0o644)
	return nil
}

func removeLine(lines []string, name string) []string {
	out := lines[:0]
	for _, ln := range lines {
		if strings.HasPrefix(ln, name+":") {
			continue
		}
		out = append(out, ln)
	}
	return out
}

// Authenticate checks a username and password against /etc/shadow.
func (s Store) Authenticate(name, password string) (bool, error) {
	_, ok, err := s.Lookup(name)
	if err != nil {
		return false, err
	}
	if !ok {
		return false, nil
	}
	hash := s.shadowMap()[name]
	if isLocked(hash) {
		return false, nil
	}
	if hash == "" {
		// No password set: only an empty password is accepted.
		return password == "", nil
	}
	if strings.HasPrefix(hash, "$6$") {
		return VerifyPassword(hash, password), nil
	}
	// Other hash schemes (e.g. $1$/$5$/DES) are not supported.
	return false, fmt.Errorf("不支持的密码哈希格式")
}

func (s Store) configPath() string {
	return s.path("etc/win95-login.conf")
}

func (s Store) readConfig() loginConfig {
	var cfg loginConfig
	if b, err := os.ReadFile(s.configPath()); err == nil {
		_ = json.Unmarshal(b, &cfg)
	}
	return cfg
}

// LoginEnabled reports whether the system should show a login screen.
func (s Store) LoginEnabled() bool {
	return s.readConfig().Enabled
}

// SetLoginEnabled turns the boot login screen on or off.
func (s Store) SetLoginEnabled(on bool) error {
	cfg := s.readConfig()
	cfg.Enabled = on
	b, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	path := s.configPath()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, append(b, '\n'), 0o644)
}

// LastUser returns the last successfully logged-in user name.
func (s Store) LastUser() string { return s.readConfig().LastUser }

// SetLastUser remembers the last logged-in user.
func (s Store) SetLastUser(name string) {
	cfg := s.readConfig()
	cfg.LastUser = name
	b, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return
	}
	_ = os.WriteFile(s.configPath(), append(b, '\n'), 0o644)
}
