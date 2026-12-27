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
		"gh-proxy.com/https://github.com/peppergrayxyz/box64/archive/$BOX64_COMMIT.tar.gz",
		"gh-proxy.org/https://github.com/peppergrayxyz/box64/archive/$BOX64_COMMIT.tar.gz",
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

// 回归：固定提交必须是支持 musl 的版本，并安装 musl 所需的独立兼容库。
// 旧的 e99ca512 在链接期引用 glibc 私有的 __libc_malloc/__libc_realloc 等符号，
// musl 不提供这些符号，Alpine 上必然编译失败。
func TestBox64InstallerUsesMuslCapableSource(t *testing.T) {
	setup := readWeChatScript(t, "win95-wechat-wine-setup")
	common := readWeChatScript(t, "win95-wechat-wine-common")
	for _, want := range []string{
		"BOX64_COMMIT=f40f64835530cf797beb17cdf0e612d0f62a0d94",
		"BOX64_TAG=v0.4.5-musl-1",
		"BOX64_SHA256=aea64cf8deaa409f052869997eb2e7275a213d0b715c8d60b8ef60d03337e588",
		"codeload.github.com/peppergrayxyz/box64/tar.gz/$BOX64_COMMIT",
	} {
		if !strings.Contains(common, want) {
			t.Errorf("Box64 source pin is missing %q", want)
		}
	}
	for _, want := range []string{
		"argp-standalone",
		"libucontext-dev",
		"musl-fts-dev",
		"musl-legacy-error",
		"musl-obstack-dev",
		"libncursesw",
		"-DCI=ON",
	} {
		if !strings.Contains(setup, want) {
			t.Errorf("Box64 musl build setup is missing %q", want)
		}
	}
	// 不再固定到 glibc-only 的旧提交
	if strings.Contains(common, "e99ca51299ec897e6a96da6d00983d90406a836f") ||
		strings.Contains(common, "ptitSeb/box64") {
		t.Fatal("Box64 must not be pinned to the glibc-only upstream commit")
	}
}
