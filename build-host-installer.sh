#!/bin/bash
# Builds the cross-platform Windows95 Linux host installer:
#   - universal macOS .app bundle (arm64 + amd64)
#   - Windows amd64/arm64 executables
#   - static Linux amd64/arm64 binaries (glibc and musl)
#   - installer-manifest.json + SHA256SUMS for GitHub OTA
#   - "Install Windows95 Linux" delivery folder, also installed to /Applications
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

GO="$ROOT/.toolchain/go/bin/go"
VERSION="${VERSION:-1.2}"
REPO_SLUG="${REPO_SLUG:-xiaobai-win95/win95-linux}"
TAG="${TAG:-Install-v$VERSION}"
INSTALL_TO_APPLICATIONS="${INSTALL_TO_APPLICATIONS:-1}"
BUILD_DATE="${BUILD_DATE:-$(date +%Y-%m-%d)}"
BUNDLE_ID="com.xiaobaiwin95.win95linux.installer"
APP_NAME="Install Windows95 Linux"
BUNDLE="$APP_NAME.app"
BUILD="$ROOT/build/hostinstaller"
REL="$ROOT/out/hostinstaller"
DELIVERY="$ROOT/out/$APP_NAME"
ICON="$ROOT/assets/hostinstaller/icon-1024.png"
MAC_ZIP="Install-Windows95-Linux-macos-universal.zip"
LDFLAGS="-s -w -X main.version=$VERSION"

command -v lipo >/dev/null || { echo "lipo is required (macOS only)" >&2; exit 1; }
[ -f "$ICON" ] || { echo "missing icon: $ICON" >&2; exit 1; }

rm -rf "$BUILD"
mkdir -p "$BUILD"/{mac-arm64,mac-amd64,windows-amd64,windows-arm64,linux-amd64,linux-arm64} "$REL"

echo "[1/6] macOS universal binary"
CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 "$GO" build -trimpath -ldflags "$LDFLAGS" -o "$BUILD/mac-arm64/win95-installer" ./cmd/win95-installer
CGO_ENABLED=0 GOOS=darwin GOARCH=amd64 "$GO" build -trimpath -ldflags "$LDFLAGS" -o "$BUILD/mac-amd64/win95-installer" ./cmd/win95-installer
lipo -create -output "$BUILD/win95-installer" "$BUILD/mac-arm64/win95-installer" "$BUILD/mac-amd64/win95-installer"

echo "[2/6] Windows executables"
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 "$GO" build -trimpath -ldflags "$LDFLAGS -H windowsgui" -o "$REL/win95-installer-windows-amd64.exe" ./cmd/win95-installer
CGO_ENABLED=0 GOOS=windows GOARCH=arm64 "$GO" build -trimpath -ldflags "$LDFLAGS -H windowsgui" -o "$REL/win95-installer-windows-arm64.exe" ./cmd/win95-installer

echo "[3/6] Linux static binaries (glibc + musl)"
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 "$GO" build -trimpath -ldflags "$LDFLAGS" -o "$REL/win95-installer-linux-amd64" ./cmd/win95-installer
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 "$GO" build -trimpath -ldflags "$LDFLAGS" -o "$REL/win95-installer-linux-arm64" ./cmd/win95-installer
chmod 0755 "$REL/win95-installer-linux-amd64" "$REL/win95-installer-linux-arm64"

echo "[4/6] macOS app bundle"
APP="$BUILD/$BUNDLE"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BUILD/win95-installer" "$APP/Contents/MacOS/win95-installer"
ICONSET="$BUILD/AppIcon.iconset"
mkdir -p "$ICONSET"
sips -z 16 16 "$ICON" --out "$ICONSET/icon_16x16.png" >/dev/null
sips -z 32 32 "$ICON" --out "$ICONSET/icon_16x16@2x.png" >/dev/null
sips -z 32 32 "$ICON" --out "$ICONSET/icon_32x32.png" >/dev/null
sips -z 64 64 "$ICON" --out "$ICONSET/icon_32x32@2x.png" >/dev/null
sips -z 128 128 "$ICON" --out "$ICONSET/icon_128x128.png" >/dev/null
sips -z 256 256 "$ICON" --out "$ICONSET/icon_128x128@2x.png" >/dev/null
sips -z 256 256 "$ICON" --out "$ICONSET/icon_256x256.png" >/dev/null
sips -z 512 512 "$ICON" --out "$ICONSET/icon_256x256@2x.png" >/dev/null
sips -z 512 512 "$ICON" --out "$ICONSET/icon_512x512.png" >/dev/null
cp "$ICON" "$ICONSET/icon_512x512@2x.png"
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleDevelopmentRegion</key>
	<string>zh_CN</string>
	<key>CFBundleDisplayName</key>
	<string>$APP_NAME</string>
	<key>CFBundleExecutable</key>
	<string>win95-installer</string>
	<key>CFBundleIconFile</key>
	<string>AppIcon</string>
	<key>CFBundleIdentifier</key>
	<string>$BUNDLE_ID</string>
	<key>CFBundleInfoDictionaryVersion</key>
	<string>6.0</string>
	<key>CFBundleName</key>
	<string>$APP_NAME</string>
	<key>CFBundlePackageType</key>
	<string>APPL</string>
	<key>CFBundleShortVersionString</key>
	<string>$VERSION</string>
	<key>CFBundleVersion</key>
	<string>$VERSION</string>
	<key>LSApplicationCategoryType</key>
	<string>public.app-category.utilities</string>
	<key>LSMinimumSystemVersion</key>
	<string>11.0</string>
	<key>NSHighResolutionCapable</key>
	<true/>
	<key>NSHumanReadableCopyright</key>
	<string>Copyright (c) 2026 Windows95 Linux</string>
</dict>
</plist>
EOF
printf 'APPL????' > "$APP/Contents/PkgInfo"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

echo "[5/6] release assets and macOS zip"
ditto -c -k --keepParent "$APP" "$REL/$MAC_ZIP"
(
	cd "$REL"
	shasum -a 256 "$MAC_ZIP" win95-installer-windows-amd64.exe win95-installer-windows-arm64.exe \
		win95-installer-linux-amd64 win95-installer-linux-arm64 > SHA256SUMS
)
asset_json() {
	printf '    "%s": {\n      "name": "%s",\n      "url": "https://github.com/%s/releases/download/%s/%s",\n      "sha256": "%s",\n      "size": %s\n    }' \
		"$1" "$2" "$REPO_SLUG" "$TAG" "$2" \
		"$(shasum -a 256 "$REL/$2" | awk '{print $1}')" "$(stat -f%z "$REL/$2")"
}
{
	printf '{\n'
	printf '  "format": 1,\n'
	printf '  "version": "%s",\n' "$VERSION"
	printf '  "released": "%s",\n' "$BUILD_DATE"
	printf '  "notes": "Install-v%s：把 Windows 95 Linux 安装盘写入 U 盘或移动硬盘（不会安装到本机），支持 GitHub 版本目录、校验下载、安全写盘与自动更新；v1.1 修复下载与安装超时、增强镜像线路回退与错误提示；v1.2 修复 OTA 更新按错误标签下载导致 404 的问题（改用 Release 实际资产地址）。",\n' "$VERSION"
	printf '  "assets": {\n'
	asset_json "macos-universal" "$MAC_ZIP"; printf ',\n'
	asset_json "windows-amd64" "win95-installer-windows-amd64.exe"; printf ',\n'
	asset_json "windows-arm64" "win95-installer-windows-arm64.exe"; printf ',\n'
	asset_json "linux-amd64" "win95-installer-linux-amd64"; printf ',\n'
	asset_json "linux-arm64" "win95-installer-linux-arm64"; printf '\n'
	printf '  }\n}\n'
} > "$REL/installer-manifest.json"
( cd "$REL" && shasum -a 256 installer-manifest.json >> SHA256SUMS )

echo "[6/6] delivery folder and /Applications"
rm -rf "$DELIVERY"
mkdir -p "$DELIVERY/Other Platforms"
ditto "$APP" "$DELIVERY/$BUNDLE"
cp "$REL/win95-installer-windows-amd64.exe" "$REL/win95-installer-windows-arm64.exe" \
	"$REL/win95-installer-linux-amd64" "$REL/win95-installer-linux-arm64" "$DELIVERY/Other Platforms/"
cp "$REL/SHA256SUMS" "$DELIVERY/Other Platforms/SHA256SUMS.txt"
cat > "$DELIVERY/安装说明.txt" <<EOF
Windows95 Linux 安装盘制作程序 (Install-v$VERSION)
==============================================

这个程序制作的是“安装盘”，不是把 Windows 95 Linux 安装到本机：
它把可 UEFI 启动的安装镜像写入 U 盘或移动硬盘，写好后请用这块
磁盘启动目标电脑，再在目标电脑上完成系统安装。

macOS（Apple 芯片，UEFI 启动）
  双击“Install Windows95 Linux.app”，向导会在浏览器中打开。
  首次打开如被 Gatekeeper 拦截，请右键 →“打开”。
  安装器会检查这台电脑、从 GitHub 读取所有版本、校验下载、
  备份磁盘数据，然后写入安装盘。安装器自身也支持 OTA 更新。

Windows（x64 / ARM64 请选对应文件）
  双击 win95-installer-windows-amd64.exe 或 -arm64.exe。
  操作磁盘时会弹出 UAC 管理员授权。

Linux（x86_64 / aarch64，glibc 与 musl 均可）
  先执行 chmod +x win95-installer-linux-*，再运行对应文件。
  写盘授权使用 pkexec（图形密码框）或直接以 root 运行。

目前暂不支持：
  * BIOS / 传统启动 —— 安装镜像是 ARM64 UEFI GPT 格式，BIOS
    固件无法引导；BIOS 机器通常需要 x86 镜像，目前没有提供。
  * x86 主机 —— 镜像为 ARM64，需要 ARM64 UEFI 电脑（如 Apple 芯片
    Mac、ARM64 Windows/Linux 设备）。
  * 正在运行的系统盘不会被写入：安装器只允许选择非系统盘作为目标。
    若要把原系统迁到别的磁盘再覆盖原盘，请先在系统中完成迁移，
    再从外部启动本安装器。

所有安装镜像与 SHA-256 校验文件都从 GitHub Releases 获取，
写入前会整盘校验，写完会回读比对。
EOF

APP_DEST="/Applications/$BUNDLE"
if [ "$INSTALL_TO_APPLICATIONS" = "1" ]; then
	if [ -d "$APP_DEST" ]; then
		existing_id="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP_DEST/Contents/Info.plist" 2>/dev/null || true)"
		if [ "$existing_id" != "$BUNDLE_ID" ]; then
			echo "refusing to replace $APP_DEST: unexpected bundle id '$existing_id'" >&2
			exit 1
		fi
		rm -rf "$APP_DEST"
	fi
	ditto "$APP" "$APP_DEST"
else
	echo "INSTALL_TO_APPLICATIONS=0: keeping the existing app in /Applications (OTA test mode)"
fi

echo
echo "Installer $VERSION is ready:"
if [ "$INSTALL_TO_APPLICATIONS" = "1" ]; then
	echo "  app:      $APP_DEST"
fi
echo "  bundle:   $APP"
echo "  folder:   $DELIVERY"
echo "  release:  $REL (upload to GitHub Release $TAG)"
