package desktop

import (
	"strings"
	"testing"
)

func TestSessionEnvUsesLoggedInUser(t *testing.T) {
	home, env := sessionEnv("alice", "")
	if home != "/home/alice" {
		t.Fatalf("home = %q, want /home/alice", home)
	}
	joined := strings.Join(env, "\n")
	for _, want := range []string{"HOME=/home/alice", "USER=alice", "LOGNAME=alice", "alice@win95"} {
		if !strings.Contains(joined, want) {
			t.Errorf("session env missing %q: %s", want, joined)
		}
	}
	if strings.Contains(joined, "USER=root") || strings.Contains(joined, "root@win95") {
		t.Errorf("普通用户会话不应出现 root: %s", joined)
	}
}

func TestSessionEnvRootAndEmpty(t *testing.T) {
	for _, name := range []string{"", "root"} {
		home, env := sessionEnv(name, "")
		if home != "/root" {
			t.Fatalf("sessionEnv(%q) home = %q", name, home)
		}
		if !strings.Contains(strings.Join(env, "\n"), "USER=root") {
			t.Fatalf("sessionEnv(%q) should stay root", name)
		}
	}
}
