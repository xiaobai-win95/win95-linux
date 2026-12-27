/* MC龙之崛起 OTA 版本选择与资产匹配（主进程与自检共用，不依赖 Electron） */
'use strict';

// 游戏与系统安装镜像共用同一个 GitHub 仓库，游戏 Release 的标签形如 game-v0.8 / game-v0.8.1。
const OTA_REPO = 'xiaobai-win95/win95-linux';
const RELEASES_URL = 'https://api.github.com/repos/' + OTA_REPO + '/releases?per_page=50';

// parseVersion('v0.8.1') / parseVersion('game-v0.8') -> [0, 8, 1]
function parseVersion(text) {
  let s = String(text == null ? '' : text).trim();
  s = s.replace(/^game-v/i, '').replace(/^v/i, '');
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(s);
  if (!m) return null;
  return [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
}

// 只接受 game-vX.Y[.Z] 标签，系统版本 v26.10 之类的 Release 会被忽略。
function parseGameTag(tag) {
  const m = /^game-v(\d+\.\d+(?:\.\d+)?)$/i.exec(String(tag == null ? '' : tag).trim());
  return m ? parseVersion(m[1]) : null;
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

function normalizeName(name) {
  return String(name == null ? '' : name).toLowerCase().replace(/[^a-z0-9.]+/g, '');
}

// 返回资产与当前平台的匹配分数，-1 表示不匹配。
function assetScore(asset, platform, arch) {
  const name = normalizeName(asset && asset.name);
  if (!name || /\.blockmap$/.test(name)) return -1;
  const wantArch = arch === 'arm64' ? ['arm64', 'aarch64'] : ['x64', 'x86_64', 'amd64', 'x86'];
  const hasArch = wantArch.some(function (t) { return name.indexOf(t) >= 0; });
  if (platform === 'linux') {
    if (name.indexOf('linux') < 0) return -1;
    if (!hasArch) return -1;
    if (/\.tar\.gz$/.test(name)) return 20;
    if (/\.appimage$/.test(name)) return 10;
    return 5;
  }
  if (platform === 'darwin' || platform === 'macos' || platform === 'osx') {
    if (name.indexOf('macos') < 0 && name.indexOf('darwin') < 0 && name.indexOf('mac') < 0) return -1;
    if (!hasArch) return -1;
    if (/\.dmg$/.test(name)) return 20;
    if (/\.zip$/.test(name)) return 10;
    return 5;
  }
  if (platform === 'win32' || platform === 'windows') {
    if (name.indexOf('windows') < 0 && name.indexOf('win') < 0) return -1;
    if (name.indexOf('arm64') >= 0 && arch !== 'arm64') return -1;
    if (/\.zip$/.test(name)) return 20;
    if (/\.exe$/.test(name)) return 10;
    return 5;
  }
  return -1;
}

// 按匹配度从高到低返回适合当前平台的资产（blockmap 等辅助文件被过滤）。
function pickAssets(assets, platform, arch) {
  return (assets || [])
    .map(function (a, i) { return { asset: a, score: assetScore(a, platform, arch), i: i }; })
    .filter(function (x) { return x.score >= 0; })
    .sort(function (a, b) { return b.score - a.score || a.i - b.i; })
    .map(function (x) { return x.asset; });
}

// 从 Release 列表中选出标签为 game-vX.Y[.Z] 且版本号最大的一个。
function pickGameRelease(releases) {
  let best = null, bestVer = null;
  (releases || []).forEach(function (r) {
    if (!r || r.draft) return;
    const ver = parseGameTag(r.tag_name);
    if (!ver) return;
    if (!bestVer || compareVersions(ver, bestVer) > 0) { best = r; bestVer = ver; }
  });
  if (!best) return null;
  return { release: best, version: bestVer, versionText: 'v' + bestVer.join('.') };
}

// 核心判断：当前版本 vs 最新游戏 Release，并挑选平台对应的下载资产。
function checkFromReleases(releases, currentVersion, platform, arch) {
  const picked = pickGameRelease(releases);
  if (!picked) return { available: false, noRelease: true, repo: OTA_REPO };
  const current = parseVersion(currentVersion) || [0, 0, 0];
  const newer = compareVersions(picked.version, current) > 0;
  const toAsset = function (a) { return { name: a.name, url: a.browser_download_url, size: a.size }; };
  const all = (picked.release.assets || []).filter(function (a) { return !/\.blockmap$/i.test(a.name || ''); });
  const matched = pickAssets(all, platform, arch).map(toAsset);
  return {
    available: newer,
    version: picked.versionText,
    latestVersion: picked.versionText,
    currentVersion: 'v' + current.join('.'),
    tag: picked.release.tag_name,
    notes: picked.release.body || '',
    assets: matched.length ? matched : all.map(toAsset),
    matchedAsset: matched.length ? matched[0].name : '',
    repo: OTA_REPO
  };
}

module.exports = {
  OTA_REPO: OTA_REPO,
  RELEASES_URL: RELEASES_URL,
  parseVersion: parseVersion,
  parseGameTag: parseGameTag,
  compareVersions: compareVersions,
  normalizeName: normalizeName,
  assetScore: assetScore,
  pickAssets: pickAssets,
  pickGameRelease: pickGameRelease,
  checkFromReleases: checkFromReleases
};
