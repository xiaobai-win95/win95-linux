package desktop

import (
	"strings"
	"testing"
)

func TestBox64InstallerHasMirrorsAndCMake4Fallback(t *testing.T) {
	setup := readWeChatScript(t, "win95-wechat-wine-setup")
	common := readWeChatScript(t, "win95-wechat-wine-common")
	for _, want := range []string{
		"BOX64_URLS=",
		"gh-proxy.com/https://github.com/ptitSeb/box64/archive/$BOX64_COMMIT.tar.gz",
		"gh-proxy.org/https://github.com/ptitSeb/box64/archive/$BOX64_COMMIT.tar.gz",
		"download_box64_source",
		"box64_archive_valid",
		"failed SHA256/gzip check, trying next source",
		"CMAKE_POLICY_VERSION_MINIMUM=3.5",
		"Wno-error=implicit-function-declaration",
		"WIN95_BOX64_JOBS",
		"retrying with -j1",
	} {
		if !strings.Contains(setup+common, want) {
			t.Errorf("Box64 installer is missing %q", want)
		}
	}
	// 旧版单源直连逻辑必须被替换，不能再只依赖 codeload.github.com 一条路
	if strings.Contains(setup, "fail \"Box64 源码 SHA256 校验失败\"") {
		t.Fatal("old single-source Box64 download path should be gone")
	}
}
