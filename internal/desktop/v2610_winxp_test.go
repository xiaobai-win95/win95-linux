package desktop

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestWinXPSandboxScriptContract(t *testing.T) {
	path := filepath.Join("..", "..", "rootfs-overlay", "usr", "bin", "win95-winxp-sandbox")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("XP sandbox script missing: %v", err)
	}
	script := string(data)
	for _, want := range []string{
		"WINE_PREFIX=/root/.winxp-sandbox",
		"SANDBOX_MARKER=$WINE_PREFIX/.win95-winxp-sandbox",
		"DESKTOP_NAME=winxp",
		"DESKTOP_SIZE=1024x768",
		"win95-wechat-wine-setup",
		"wineboot --init",
		"sandbox=winxp",
		"lang=zh-CN",
		"apply_xp_cn_locale",
		"sLanguage CHS",
		"Locale 00000804",
		"iCountry 86",
		"desktop=$DESKTOP_NAME,$DESKTOP_SIZE",
		"win95-winxp-sandbox check|setup|desktop|run <exe>|reset",
	} {
		if !strings.Contains(script, want) {
			t.Errorf("XP sandbox script missing %q", want)
		}
	}
	// 不得改动微信或 Win11 沙盒的前缀
	if strings.Contains(script, "/root/.wine-wechat-x64") || strings.Contains(script, "/root/.win11-sandbox") {
		t.Error("XP sandbox script must not reference other prefixes")
	}
	if strings.Contains(script, "e99ca512") || strings.Contains(script, "ptitSeb/box64") {
		t.Error("XP sandbox script still references the glibc-only Box64 source")
	}
	if st, err := os.Stat(path); err != nil || st.Mode()&0o111 == 0 {
		t.Errorf("XP sandbox script is not executable: %v", err)
	}
	if out, err := exec.Command("sh", "-n", path).CombinedOutput(); err != nil {
		t.Fatalf("XP sandbox script has shell syntax errors: %v\n%s", err, out)
	}
}

func TestWinXPSandboxStateParsing(t *testing.T) {
	st := parseWinXPSandboxState("box64=ok\nwine_root=ok\nprefix=ok\nlang=zh-CN\nsize_mb=512\n")
	if !st.box64OK || !st.wineOK || !st.prefixOK || !st.langCN || st.sizeMB != 512 {
		t.Fatalf("unexpected parsed state: %+v", st)
	}
	st = parseWinXPSandboxState("box64=missing\nwine_root=missing\nprefix=missing\nlang=unknown\nsize_mb=0\n")
	if st.box64OK || st.wineOK || st.prefixOK || st.langCN || st.sizeMB != 0 {
		t.Fatalf("unexpected parsed state: %+v", st)
	}
}

func TestWinXPSandboxMenuAndApp(t *testing.T) {
	isolatePrefs(t)
	d := New(1200, 900, ModeDesktop, Host{})
	ids := startEntryIDs(d.programEntries())
	if !ids["winxpsandbox"] || !ids["win11sandbox"] {
		t.Fatalf("program menu missing sandbox entries: %v", ids)
	}
	a := d.openWinXPSandbox()
	if a == nil || a.win == nil {
		t.Fatal("XP sandbox window not created")
	}
	if !strings.Contains(a.Title(), "Windows XP") || !strings.Contains(a.Title(), "中文版") {
		t.Fatalf("unexpected title: %q", a.Title())
	}
	if a.readyForRun() {
		t.Fatal("XP sandbox should not report ready without runtime")
	}
	if a.win != nil {
		d.CloseWindow(a.win)
	}
}
