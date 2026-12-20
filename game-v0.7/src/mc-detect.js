/* MC龙之崛起 v0.7 — 打开 Minecraft：跨平台检测本机 Minecraft（Java 版 / 基岩版）
   并支持让玩家从检测到的版本中选择启动。
   本模块只在 Electron 主进程（Node）中运行，不依赖 electron，可单独测试。
   支持平台：macOS (darwin)、Windows (win32)、Linux (linux)。 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const PLATFORM_NAMES = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };
const LAUNCHER_BRAND = 'MC龙之崛起';
const LAUNCHER_VERSION = '0.7.0';
const NO_FEATURES = {}; // 所有可选特性（demo、自定义分辨率、快速游玩）均不启用

/* ---------------- 基础工具 ---------------- */

function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }
function isFile(p) { try { return fs.statSync(p).isFile(); } catch (e) { return false; } }
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } }
function safeName(s) { return String(s || 'x').replace(/[^\w\u4e00-\u9fa5.\-]/g, '_'); }

function makeCtx(opts) {
  opts = opts || {};
  const platform = opts.platform || process.platform;
  const arch = opts.arch || process.arch;
  const home = opts.home || os.homedir();
  const env = opts.env || process.env;
  return {
    platform, arch, home, env,
    platformName: PLATFORM_NAMES[platform] || platform,
    osName: platform === 'darwin' ? 'osx' : (platform === 'win32' ? 'windows' : 'linux'),
    osVersion: opts.osVersion || (platform === 'darwin' ? '14.0' : os.release()),
    appDirs: opts.appDirs || null,
    tmpDir: opts.tmpDir || os.tmpdir(),
    earlyCheckMs: opts.earlyCheckMs,
    memoryMB: opts.memoryMB
  };
}

function platformName(platform) { return PLATFORM_NAMES[platform] || platform; }

function friendlySize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(n >= 100 * 1024 * 1024 ? 0 : 1) + ' MB';
  if (n >= 1024) return Math.round(n / 1024) + ' KB';
  return n + ' B';
}

function mavenPath(name, classifier) {
  const parts = String(name || '').split(':');
  const group = parts[0] || '', artifact = parts[1] || '', version = parts[2] || '';
  const cls = classifier || (parts.length > 3 ? parts.slice(3).join(':') : '');
  return group.replace(/\./g, '/') + '/' + artifact + '/' + version + '/' + artifact + '-' + version + (cls ? '-' + cls : '') + '.jar';
}

/* ---------------- 版本规则（rules） ---------------- */

function ruleMatches(rule, ctx, features) {
  if (!rule) return false;
  if (rule.os) {
    const o = rule.os;
    if (o.name && o.name !== ctx.osName) return false;
    if (o.arch) {
      if (o.arch === 'x86') { if (ctx.arch !== 'ia32') return false; }
      else if (o.arch === 'arm64') { if (ctx.arch !== 'arm64') return false; }
      else if (o.arch === 'x86_64' || o.arch === 'amd64') { if (ctx.arch !== 'x64') return false; }
      else if (o.arch !== ctx.arch) return false;
    }
    if (o.version) {
      try { if (!new RegExp(o.version).test(String(ctx.osVersion || ''))) return false; } catch (e) { /* 忽略坏正则 */ }
    }
  }
  if (rule.features) {
    for (const k of Object.keys(rule.features)) {
      if (!!features[k] !== !!rule.features[k]) return false;
    }
  }
  return true;
}

function rulesAllow(rules, ctx, features) {
  if (!rules || !rules.length) return true;
  let allowed = false;
  for (const r of rules) {
    if (ruleMatches(r, ctx, features || NO_FEATURES)) allowed = r.action === 'allow';
  }
  return allowed;
}

// 现代版本的原生库用 classifier 区分平台与架构：natives-macos / natives-macos-arm64 / natives-windows ...
function nativeClassifierForArch(cls, ctx) {
  if (!/^natives-/.test(cls)) return false;
  const rest = cls.slice('natives-'.length);
  const os = ctx.osName, arch = ctx.arch;
  if (rest === 'macos-arm64' || rest === 'osx-arm64') return os === 'osx' && arch === 'arm64';
  if (rest === 'macos' || rest === 'osx') return os === 'osx' && arch !== 'arm64';
  if (rest === 'windows-arm64') return os === 'windows' && arch === 'arm64';
  if (rest === 'windows-x86' || rest === 'windows-32') return os === 'windows' && arch === 'ia32';
  if (rest === 'windows') return os === 'windows' && arch !== 'arm64';
  if (rest === 'linux-arm64' || rest === 'linux-aarch64') return os === 'linux' && arch === 'arm64';
  if (rest === 'linux') return os === 'linux'; // Mojang 只提供 natives-linux 一种 Linux 分类，arm64 也沿用它
  return false;
}

/* ---------------- 库收集 ---------------- */

function missingEntry(kind, label, target, src) {
  return {
    kind, label, path: target,
    url: (src && src.url) || '',
    sha1: (src && src.sha1) || '',
    size: (src && src.size) || 0
  };
}

// 收集版本 JSON 中当前平台需要的 classpath 库与原生库，并列出缺失文件（含官方下载地址）
function collectLibraries(mcDir, versionJson, ctx) {
  const libsDir = path.join(mcDir, 'libraries');
  const classpath = [], nativeJars = [], missing = [];
  const seen = {};
  const pushCp = function (p) { if (!seen[p]) { seen[p] = true; classpath.push(p); } };
  for (const lib of (versionJson.libraries || [])) {
    if (!rulesAllow(lib.rules, ctx, NO_FEATURES)) continue;
    const name = lib.name || '';
    const parts = name.split(':');
    const cls = parts.length >= 4 ? parts.slice(3).join(':') : '';
    const dl = lib.downloads || {};
    if (lib.natives && typeof lib.natives === 'object') {
      // 旧格式（1.12 及更早）：natives 字段指定各平台 classifier
      const raw = lib.natives[ctx.osName];
      if (raw) {
        const c = String(raw).replace('${arch}', ctx.arch === 'ia32' ? '32' : '64');
        const art = (dl.classifiers || {})[c];
        const rel = art && art.path ? art.path : mavenPath(name, c);
        const target = path.join(libsDir, rel);
        if (isFile(target)) nativeJars.push(target);
        else missing.push(missingEntry('library', name + ':' + c, target, art ? { url: art.url, sha1: art.sha1, size: art.size } : { url: 'https://libraries.minecraft.net/' + rel }));
      }
      if (dl.artifact) {
        const target = path.join(libsDir, dl.artifact.path || mavenPath(name));
        if (isFile(target)) pushCp(target);
        else missing.push(missingEntry('library', name, target, dl.artifact));
      }
      continue;
    }
    if (/^natives-/.test(cls)) {
      if (!nativeClassifierForArch(cls, ctx)) continue; // 其他平台/架构的原生库不参与
      const art = dl.artifact;
      const rel = art && art.path ? art.path : mavenPath(name);
      const target = path.join(libsDir, rel);
      if (isFile(target)) { pushCp(target); nativeJars.push(target); }
      else missing.push(missingEntry('library', name, target, art ? { url: art.url, sha1: art.sha1, size: art.size } : { url: 'https://libraries.minecraft.net/' + rel }));
      continue;
    }
    const art = dl.artifact;
    let rel, src;
    if (art) { rel = art.path || mavenPath(name); src = { url: art.url, sha1: art.sha1, size: art.size }; }
    else { rel = mavenPath(name); src = { url: 'https://libraries.minecraft.net/' + rel }; }
    const target = path.join(libsDir, rel);
    if (isFile(target)) pushCp(target);
    else missing.push(missingEntry('library', name, target, src));
  }
  return { classpath, nativeJars, missing };
}

/* ---------------- Java 运行时 ---------------- */

function walkJavaBins(dir, depth, out) {
  if (depth > 8) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'bin') {
        for (const exe of ['java', 'java.exe', 'javaw.exe']) {
          const b = path.join(p, exe);
          if (isFile(b)) { out.push(b); break; }
        }
      } else {
        walkJavaBins(p, depth + 1, out);
      }
    }
  }
}

function whichBin(name, ctx) {
  const exts = ctx.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  const dirs = String(ctx.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    for (const ext of exts) {
      const p = path.join(d, name + ext);
      if (isFile(p)) return p;
    }
  }
  return '';
}

function systemJava(ctx) {
  if (ctx.env.JAVA_HOME) {
    for (const rel of ['bin/java', 'bin/java.exe', 'bin/javaw.exe']) {
      const p = path.join(ctx.env.JAVA_HOME, rel);
      if (isFile(p)) return { path: p, source: 'system', component: 'JAVA_HOME', major: 0 };
    }
  }
  const found = whichBin('java', ctx);
  if (found) return { path: found, source: 'system', component: 'PATH', major: 0 };
  if (ctx.platform === 'darwin' && isFile('/usr/bin/java')) return { path: '/usr/bin/java', source: 'system', component: 'system', major: 0 };
  return null;
}

// 查找版本对应的 Java：优先游戏目录 runtime 里的官方运行时，其次 JAVA_HOME / PATH 中的 java
function findJavaRuntime(mcDir, component, ctx) {
  const runtimeRoot = path.join(mcDir, 'runtime');
  const wantArch = ctx.platform === 'darwin' ? (ctx.arch === 'arm64' ? 'mac-os-arm64' : 'mac-os')
    : (ctx.platform === 'win32' ? (ctx.arch === 'arm64' ? 'windows-arm64' : (ctx.arch === 'ia32' ? 'windows-x86' : 'windows-x64'))
      : (ctx.arch === 'arm64' ? 'linux-arm64' : 'linux-x64'));
  const comps = [];
  if (component) comps.push(component);
  try {
    for (const d of fs.readdirSync(runtimeRoot)) if (comps.indexOf(d) < 0 && d !== 'jre-legacy') comps.push(d);
  } catch (e) { /* 没有 runtime 目录 */ }
  if (comps.indexOf('jre-legacy') < 0) comps.push('jre-legacy');

  for (const comp of comps) {
    const compDir = path.join(runtimeRoot, comp);
    if (!isDir(compDir)) continue;
    const found = [];
    walkJavaBins(compDir, 0, found);
    if (!found.length) continue;
    // 优先匹配当前架构（路径里含 mac-os-arm64 / windows-x64 等）
    let best = found.find(function (p) { return p.indexOf(wantArch) >= 0 || p.indexOf(path.sep + comp + path.sep) >= 0; }) || found[0];
    best = found.find(function (p) { return p.indexOf(wantArch) >= 0; }) || best;
    return { path: best, source: 'runtime', component: comp, major: 0 };
  }
  return systemJava(ctx);
}

/* ---------------- 启动器与游戏目录检测 ---------------- */

function readPlistVersion(appPath) {
  try {
    const txt = fs.readFileSync(path.join(appPath, 'Contents', 'Info.plist'), 'utf8');
    const m = txt.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/);
    return m ? m[1] : '';
  } catch (e) { return ''; }
}

function javaGameDirCandidates(ctx) {
  if (ctx.platform === 'darwin') {
    return [path.join(ctx.home, 'Library', 'Application Support', 'minecraft')];
  }
  if (ctx.platform === 'win32') {
    const roaming = ctx.env.APPDATA || path.join(ctx.home, 'AppData', 'Roaming');
    return [path.join(roaming, '.minecraft'), path.join(ctx.home, 'AppData', 'Roaming', '.minecraft')];
  }
  const list = [];
  if (ctx.env.MINECRAFT_HOME) list.push(ctx.env.MINECRAFT_HOME);
  list.push(path.join(ctx.home, '.minecraft'));
  list.push(path.join(ctx.home, '.var', 'app', 'com.mojang.Minecraft', '.minecraft'));
  list.push(path.join(ctx.home, 'snap', 'minecraft-launcher', 'current', '.minecraft'));
  return list;
}

function findJavaLaunchers(ctx) {
  const out = [];
  const add = function (o) { if (o && o.path && !out.some(function (x) { return x.path === o.path; })) out.push(o); };
  if (ctx.platform === 'darwin') {
    const appDirs = ctx.appDirs || ['/Applications', path.join(ctx.home, 'Applications')];
    for (const d of appDirs) {
      for (const n of ['Minecraft.app', 'Minecraft Preview.app']) {
        const p = path.join(d, n);
        if (isDir(p)) add({ path: p, name: n.replace(/\.app$/, ''), version: readPlistVersion(p), kind: 'app' });
      }
    }
  } else if (ctx.platform === 'win32') {
    const pf = ctx.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = ctx.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const local = ctx.env.LOCALAPPDATA || path.join(ctx.home, 'AppData', 'Local');
    const cands = [
      path.join(pf86, 'Minecraft Launcher', 'MinecraftLauncher.exe'),
      path.join(pf, 'Minecraft Launcher', 'MinecraftLauncher.exe'),
      path.join(local, 'Programs', 'Minecraft Launcher', 'MinecraftLauncher.exe'),
      'C:\\XboxGames\\Minecraft Launcher\\Content\\MinecraftLauncher.exe'
    ];
    for (const p of cands) if (isFile(p)) add({ path: p, name: 'Minecraft Launcher', version: '', kind: 'exe' });
  } else {
    const cands = [
      path.join(ctx.home, '.local', 'bin', 'minecraft-launcher'),
      '/usr/bin/minecraft-launcher',
      '/usr/local/bin/minecraft-launcher',
      '/opt/minecraft-launcher/minecraft-launcher',
      '/snap/bin/minecraft-launcher'
    ];
    for (const p of cands) if (isFile(p)) add({ path: p, name: 'Minecraft Launcher', version: '', kind: 'exe' });
    const inPath = whichBin('minecraft-launcher', ctx);
    if (inPath) add({ path: inPath, name: 'Minecraft Launcher', version: '', kind: 'exe' });
    // Flatpak 版官方启动器
    const flatpakData = path.join(ctx.home, '.var', 'app', 'com.mojang.Minecraft');
    if (isDir(flatpakData) || isDir('/var/lib/flatpak/app/com.mojang.Minecraft') || isDir(path.join(ctx.home, '.local/share/flatpak/app/com.mojang.Minecraft'))) {
      add({ path: 'com.mojang.Minecraft', name: 'Minecraft Launcher（Flatpak）', version: '', kind: 'flatpak' });
    }
    // AppImage（常见于 ~/Applications 或 ~/bin）
    for (const d of [path.join(ctx.home, 'Applications'), path.join(ctx.home, 'bin')]) {
      let names = [];
      try { names = fs.readdirSync(d); } catch (e) { /* 无目录 */ }
      for (const n of names) {
        if (/minecraft.*\.appimage$/i.test(n)) add({ path: path.join(d, n), name: n, version: '', kind: 'exe' });
      }
    }
  }
  return out;
}

/* ---------------- 版本扫描 ---------------- */

function inspectVersion(mcDir, id, json, ctx, latest) {
  const dir = path.join(mcDir, 'versions', id);
  const jarPath = path.join(dir, id + '.jar');
  const item = {
    id: id,
    type: json.type || 'other',
    releaseTime: json.releaseTime || json.time || '',
    inheritsFrom: json.inheritsFrom || '',
    javaMajor: (json.javaVersion && json.javaVersion.majorVersion) || 0,
    javaComponent: (json.javaVersion && json.javaVersion.component) || '',
    assets: (json.assetIndex && json.assetIndex.id) || json.assets || '',
    hasJar: isFile(jarPath),
    latest: !!(latest && (latest.release === id || latest.snapshot === id)),
    missingCount: 0,
    downloadBytes: 0,
    state: 'ready',
    reason: ''
  };
  if (json.inheritsFrom) {
    item.state = 'launcher-only';
    item.reason = '继承/模组版本（基于 ' + json.inheritsFrom + '），请用官方启动器打开';
    return item;
  }
  const missing = [];
  const lib = collectLibraries(mcDir, json, ctx);
  for (const m of lib.missing) missing.push(m);
  if (!isFile(jarPath)) {
    const cl = (json.downloads && json.downloads.client) || null;
    if (cl && cl.url) missing.push(missingEntry('client', '客户端 ' + id + '.jar', jarPath, cl));
    else {
      item.state = 'launcher-only';
      item.reason = '缺少客户端 ' + id + '.jar，且版本文件没有提供下载地址';
      return item;
    }
  }
  const assetId = item.assets;
  if (assetId) {
    const idxPath = path.join(mcDir, 'assets', 'indexes', assetId + '.json');
    if (!isFile(idxPath)) {
      const ai = json.assetIndex;
      if (ai && ai.url) missing.push(missingEntry('assetIndex', '资源索引 ' + assetId + '.json', idxPath, ai));
      else {
        item.state = 'launcher-only';
        item.reason = '缺少资源索引 ' + assetId + '.json，请用官方启动器补全';
        return item;
      }
    }
  }
  const java = findJavaRuntime(mcDir, item.javaComponent, ctx);
  item.missingCount = missing.length;
  item.downloadBytes = missing.reduce(function (s, m) { return s + (m.size || 0); }, 0);
  if (!java) {
    item.state = 'launcher-only';
    item.reason = '缺少 Java 运行时，请用官方启动器补全';
    return item;
  }
  if (missing.length === 0) { item.state = 'ready'; item.reason = ''; return item; }
  if (missing.some(function (m) { return !m.url; })) {
    item.state = 'launcher-only';
    item.reason = '缺少 ' + missing.length + ' 个库文件且无官方下载地址，请用启动器打开';
    return item;
  }
  const hasClient = missing.some(function (m) { return m.kind === 'client'; });
  const libCount = missing.filter(function (m) { return m.kind === 'library'; }).length;
  const parts = [];
  if (hasClient) parts.push('客户端');
  if (libCount) parts.push(libCount + ' 个库文件');
  if (missing.some(function (m) { return m.kind === 'assetIndex'; })) parts.push('资源索引');
  item.state = 'downloadable';
  item.reason = '首次直接启动需从 Mojang 官方下载' + parts.join('、') + '（约 ' + friendlySize(item.downloadBytes) + '）';
  return item;
}

function scanVersions(mcDir, ctx, latest) {
  const versionsDir = path.join(mcDir, 'versions');
  const versions = [];
  let dirs = [];
  try { dirs = fs.readdirSync(versionsDir, { withFileTypes: true }).filter(function (d) { return d.isDirectory(); }).map(function (d) { return d.name; }); } catch (e) { return versions; }
  for (const id of dirs) {
    if (id.charAt(0) === '.') continue;
    const json = readJson(path.join(versionsDir, id, id + '.json'));
    if (!json || !json.id) continue;
    versions.push(inspectVersion(mcDir, id, json, ctx, latest));
  }
  const order = { release: 0, snapshot: 1, old_beta: 2, old_alpha: 3, other: 4 };
  versions.sort(function (a, b) {
    const t = (Date.parse(b.releaseTime) || 0) - (Date.parse(a.releaseTime) || 0);
    if (t) return t;
    return (order[a.type] || 4) - (order[b.type] || 4) || a.id.localeCompare(b.id);
  });
  return versions;
}

function detectJava(opts) {
  const ctx = makeCtx(opts);
  const dirs = javaGameDirCandidates(ctx);
  let gameDir = dirs[0];
  for (const d of dirs) { if (isDir(d)) { gameDir = d; break; } }
  const gameDirExists = isDir(gameDir);
  const launchers = findJavaLaunchers(ctx);

  const manifest = readJson(path.join(gameDir, 'versions', 'version_manifest_v2.json')) || {};
  const latest = manifest.latest || {};
  let versions = gameDirExists ? scanVersions(gameDir, ctx, latest) : [];

  // 没有清单时用已装版本推断最新版
  let latestRelease = latest.release || '';
  let latestSnapshot = latest.snapshot || '';
  if (!latestRelease) {
    const rel = versions.filter(function (v) { return v.type === 'release'; });
    if (rel.length) latestRelease = rel[0].id;
  }
  if (!latestSnapshot) {
    const snap = versions.filter(function (v) { return v.type === 'snapshot'; });
    if (snap.length) latestSnapshot = snap[0].id;
  }
  if (latestRelease || latestSnapshot) {
    versions.forEach(function (v) { v.latest = (v.id === latestRelease || v.id === latestSnapshot); });
  }

  // 默认版本：上次使用的配置 → 最新正式版 → 任意正式版 → 第一个版本
  let defaultVersion = '';
  const profilesJson = readJson(path.join(gameDir, 'launcher_profiles.json'));
  if (profilesJson && profilesJson.profiles) {
    const list = Object.keys(profilesJson.profiles).map(function (k) { return profilesJson.profiles[k]; });
    list.sort(function (a, b) { return (Date.parse(b.lastUsed) || 0) - (Date.parse(a.lastUsed) || 0); });
    for (const p of list) {
      let want = p && p.lastVersionId;
      if (want === 'latest-release') want = latestRelease;
      else if (want === 'latest-snapshot') want = latestSnapshot;
      if (want && versions.some(function (v) { return v.id === want; })) { defaultVersion = want; break; }
    }
  }
  if (!defaultVersion && latestRelease && versions.some(function (v) { return v.id === latestRelease; })) defaultVersion = latestRelease;
  if (!defaultVersion) {
    const rel = versions.find(function (v) { return v.type === 'release'; });
    if (rel) defaultVersion = rel.id;
  }
  if (!defaultVersion && versions.length) defaultVersion = versions[0].id;

  // 启动器账户名（仅用于展示）
  let accountName = '';
  const acc = readJson(path.join(gameDir, 'launcher_accounts.json'));
  if (acc && acc.accounts) {
    const active = acc.accounts[acc.activeAccountLocalId] || acc.accounts[Object.keys(acc.accounts)[0]];
    if (active) accountName = (active.minecraftProfile && active.minecraftProfile.name) || active.username || '';
  }

  const hint = {
    darwin: '未检测到 Java 版：请把 Minecraft.app 放入「应用程序」文件夹，并确认 ~/Library/Application Support/minecraft 存在。',
    win32: '未检测到 Java 版：请安装官方 Minecraft 启动器（默认位于 C:\\Program Files (x86)\\Minecraft Launcher），并确认 %APPDATA%\\.minecraft 存在。',
    linux: '未检测到 Java 版：请安装官方 minecraft-launcher，或确认 ~/.minecraft 存在（Flatpak 版位于 ~/.var/app/com.mojang.Minecraft/.minecraft）。'
  }[ctx.platform] || '未检测到 Java 版 Minecraft。';

  return {
    found: launchers.length > 0 || versions.length > 0,
    launcher: launchers[0] || null,
    launchers: launchers,
    gameDir: gameDir,
    gameDirExists: gameDirExists,
    versions: versions,
    versionCount: versions.length,
    latestRelease: latestRelease,
    latestSnapshot: latestSnapshot,
    defaultVersion: defaultVersion,
    accountName: accountName,
    hint: hint
  };
}

/* ---------------- 基岩版检测 ---------------- */

function bedrockHint(platform) {
  if (platform === 'darwin') return 'macOS 官方没有发行基岩版；若你用 CrossOver / Whisky / Parallels 装了 Windows 版，请从对应容器里启动。';
  if (platform === 'win32') return '未检测到基岩版：可在 Microsoft Store / Xbox 应用安装「Minecraft for Windows」（Microsoft.MinecraftUWP）。';
  return '未检测到基岩版兼容层（MCPE Launcher）；Linux 上可安装 mcpelauncher 或 io.mrarm.mcpelauncher Flatpak 后重试。';
}

function detectBedrock(opts) {
  const ctx = makeCtx(opts);
  const installs = [];
  if (ctx.platform === 'win32') {
    const local = ctx.env.LOCALAPPDATA || path.join(ctx.home, 'AppData', 'Local');
    const pf = ctx.env.ProgramFiles || 'C:\\Program Files';
    const pkgs = [
      { base: 'Microsoft.MinecraftUWP', app: 'Microsoft.MinecraftUWP_8wekyb3d8bbwe!App', name: 'Minecraft（基岩版 · Microsoft Store）', xbox: 'Minecraft for Windows' },
      { base: 'Microsoft.MinecraftWindowsBeta', app: 'Microsoft.MinecraftWindowsBeta_8wekyb3d8bbwe!App', name: 'Minecraft Preview（基岩预览版）', xbox: 'Minecraft Preview for Windows' }
    ];
    for (const p of pkgs) {
      const dataDir = path.join(local, 'Packages', p.app.split('!')[0]);
      let found = isDir(dataDir);
      let winAppsHit = '';
      if (!found) {
        try {
          const hit = fs.readdirSync(path.join(pf, 'WindowsApps')).find(function (n) { return n.indexOf(p.base + '_') === 0; });
          if (hit) { found = true; winAppsHit = path.join(pf, 'WindowsApps', hit); }
        } catch (e) { /* 无权限或目录不存在 */ }
      }
      const xboxExe = (ctx.env.SystemDrive || 'C:') + '\\XboxGames\\' + p.xbox + '\\Content\\Minecraft.Windows.exe';
      if (!found && isFile(xboxExe)) found = true;
      if (found) {
        installs.push({
          id: p.base, name: p.name, path: isFile(xboxExe) ? xboxExe : (winAppsHit || dataDir), kind: 'store',
          launch: { cmd: 'explorer.exe', args: ['shell:AppsFolder\\' + p.app] }
        });
      }
    }
  } else if (ctx.platform === 'darwin') {
    const appDirs = ctx.appDirs || ['/Applications', path.join(ctx.home, 'Applications')];
    for (const d of appDirs) {
      for (const n of ['Minecraft Bedrock.app', 'Minecraft for Windows.app', 'Minecraft Preview.app']) {
        const p = path.join(d, n);
        if (isDir(p)) installs.push({ id: n.replace(/\.app$/, ''), name: n.replace(/\.app$/, '') + '（基岩版）', path: p, kind: 'app', launch: { cmd: 'open', args: ['-a', p] } });
      }
    }
  } else {
    const bins = ['mcpelauncher-ui-qt', 'mcpelauncher-ui', 'mcpelauncher-client', 'minecraft-bedrock-launcher'];
    for (const b of bins) {
      const p = whichBin(b, ctx);
      if (p) installs.push({ id: b, name: 'MCPE Launcher（' + b + '）', path: p, kind: 'bin', launch: { cmd: p, args: [] } });
    }
    for (const id of ['io.mrarm.mcpelauncher', 'io.mrarm.mcpelauncher.ui']) {
      if (isDir(path.join(ctx.home, '.var', 'app', id)) || isDir(path.join('/var/lib/flatpak/app', id))) {
        installs.push({ id: id, name: 'MCPE Launcher（Flatpak）', path: id, kind: 'flatpak', launch: { cmd: 'flatpak', args: ['run', id] } });
        break;
      }
    }
  }
  return { found: installs.length > 0, installs: installs, hint: bedrockHint(ctx.platform) };
}

/* ---------------- 启动计划（纯计算，可测试） ---------------- */

function offlineUUID(name) {
  const buf = crypto.createHash('md5').update('OfflinePlayer:' + String(name || 'Player'), 'utf8').digest();
  buf[6] = (buf[6] & 0x0f) | 0x30;
  buf[8] = (buf[8] & 0x3f) | 0x80;
  const h = buf.toString('hex');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20, 32);
}

function sanitizeUsername(name) {
  let s = String(name || '').trim().replace(/[^A-Za-z0-9_]/g, '');
  if (s.length < 3) s = 'Player';
  return s.slice(0, 16);
}

function defaultMemoryMB() {
  try {
    const totalMB = Math.floor(os.totalmem() / 1024 / 1024);
    const m = Math.floor(totalMB * 0.35 / 128) * 128;
    return Math.max(1024, Math.min(4096, m));
  } catch (e) { return 2048; }
}

function substitute(str, vars) {
  return String(str).replace(/\$\{([A-Za-z0-9_]+)\}/g, function (m, k) {
    return vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : '';
  });
}

function resolveArgList(list, ctx, features, vars) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    if (typeof item === 'string') { out.push(substitute(item, vars)); continue; }
    if (!item || !rulesAllow(item.rules, ctx, features)) continue;
    const val = item.value;
    if (Array.isArray(val)) { for (const v of val) out.push(substitute(v, vars)); }
    else if (typeof val === 'string') out.push(substitute(val, vars));
  }
  return out;
}

// 生成完整的启动参数；不实际启动进程
function buildJavaLaunch(mcDir, versionId, opts) {
  opts = opts || {};
  const ctx = makeCtx(opts);
  const jsonPath = path.join(mcDir, 'versions', versionId, versionId + '.json');
  const json = readJson(jsonPath);
  if (!json) return { ok: false, error: '找不到版本「' + versionId + '」的版本文件' };
  if (json.inheritsFrom) return { ok: false, error: '继承/模组版本（基于 ' + json.inheritsFrom + '），请用官方启动器打开', launcherOnly: true };

  const lib = collectLibraries(mcDir, json, ctx);
  const missing = lib.missing.slice();
  const jarPath = path.join(mcDir, 'versions', versionId, versionId + '.jar');
  let clientJar = null;
  if (isFile(jarPath)) clientJar = jarPath;
  else if (json.downloads && json.downloads.client && json.downloads.client.url) {
    missing.push(missingEntry('client', '客户端 ' + versionId + '.jar', jarPath, json.downloads.client));
  } else {
    return { ok: false, error: '缺少客户端 ' + versionId + '.jar，且版本文件未提供下载地址' };
  }

  const assetIndexId = (json.assetIndex && json.assetIndex.id) || json.assets || '';
  const assetsDir = path.join(mcDir, 'assets');
  if (assetIndexId) {
    const idxPath = path.join(assetsDir, 'indexes', assetIndexId + '.json');
    if (!isFile(idxPath)) {
      const ai = json.assetIndex;
      if (ai && ai.url) missing.push(missingEntry('assetIndex', '资源索引 ' + assetIndexId + '.json', idxPath, ai));
      else return { ok: false, error: '缺少资源索引 ' + assetIndexId + '.json，请用官方启动器打开一次以补全' };
    }
  }

  const java = findJavaRuntime(mcDir, (json.javaVersion && json.javaVersion.component) || '', ctx);
  if (!java) {
    return { ok: false, error: '未找到可用的 Java 运行时，请用官方启动器打开一次以补全', missing: missing, launcherOnly: true };
  }

  const username = sanitizeUsername(opts.username);
  const uuid = offlineUUID(username);
  const nativesDir = opts.nativesDir || path.join(ctx.tmpDir, 'mc-dragon-rising-natives', ctx.platform + '-' + ctx.arch, versionId);
  const classpath = lib.classpath.concat(clientJar ? [clientJar] : []);
  const cp = classpath.join(path.delimiter);
  const sep = path.delimiter;
  const vars = {
    auth_player_name: username,
    auth_uuid: uuid,
    auth_access_token: opts.accessToken || '0',
    auth_session: opts.accessToken ? ('token:' + opts.accessToken + ':' + uuid) : 'token:0:0',
    auth_xuid: '0',
    clientid: '0',
    user_type: opts.accessToken ? 'msa' : 'legacy',
    user_properties: '{}',
    version_name: versionId,
    version_type: json.type || 'release',
    game_directory: mcDir,
    assets_root: assetsDir,
    assets_index_name: assetIndexId,
    natives_directory: nativesDir,
    launcher_name: LAUNCHER_BRAND,
    launcher_version: LAUNCHER_VERSION,
    classpath: cp,
    classpath_separator: sep,
    library_directory: path.join(mcDir, 'libraries'),
    resolution_width: '1280',
    resolution_height: '720'
  };

  const memoryMB = opts.memoryMB || defaultMemoryMB();
  const jvmArgs = ['-Xms512M', '-Xmx' + memoryMB + 'M'];
  let rawJvm;
  if (json.arguments && Array.isArray(json.arguments.jvm)) {
    rawJvm = resolveArgList(json.arguments.jvm, ctx, NO_FEATURES, vars);
  } else {
    rawJvm = ['-Djava.library.path=' + nativesDir, '-cp', cp];
  }
  jvmArgs.push.apply(jvmArgs, rawJvm);
  // 统一把 java.library.path 指向解压后的原生库目录（追加在最后，覆盖 JSON 里的旧值）
  jvmArgs.push('-Djava.library.path=' + nativesDir);
  if (!rawJvm.some(function (a) { return a.indexOf('-Dminecraft.launcher.brand=') === 0; })) jvmArgs.push('-Dminecraft.launcher.brand=' + LAUNCHER_BRAND);
  if (!rawJvm.some(function (a) { return a.indexOf('-Dminecraft.launcher.version=') === 0; })) jvmArgs.push('-Dminecraft.launcher.version=' + LAUNCHER_VERSION);

  let gameArgs;
  if (json.arguments && Array.isArray(json.arguments.game)) {
    gameArgs = resolveArgList(json.arguments.game, ctx, NO_FEATURES, vars);
  } else {
    const legacy = String(json.minecraftArguments || '').split(/\s+/).filter(Boolean).map(function (a) { return substitute(a, vars); });
    const need = { '--username': 1, '--version': 1, '--gameDir': 1, '--assetsDir': 1, '--assetIndex': 1, '--uuid': 1, '--accessToken': 1, '--userType': 1, '--versionType': 1 };
    const have = {};
    legacy.forEach(function (a) { if (need[a]) have[a] = 1; });
    if (!have['--username']) legacy.push('--username', username);
    if (!have['--version']) legacy.push('--version', versionId);
    if (!have['--gameDir']) legacy.push('--gameDir', mcDir);
    if (!have['--assetsDir']) legacy.push('--assetsDir', assetsDir);
    if (assetIndexId && !have['--assetIndex']) legacy.push('--assetIndex', assetIndexId);
    if (!have['--uuid']) legacy.push('--uuid', uuid);
    if (!have['--accessToken']) legacy.push('--accessToken', vars.auth_access_token);
    if (!have['--userType']) legacy.push('--userType', vars.user_type);
    if (!have['--versionType']) legacy.push('--versionType', vars.version_type);
    gameArgs = legacy;
  }

  const mainClass = json.mainClass || 'net.minecraft.client.main.Main';
  const args = jvmArgs.concat([mainClass], gameArgs);
  const totalMissingBytes = missing.reduce(function (s, m) { return s + (m.size || 0); }, 0);
  return {
    ok: missing.length === 0,
    error: missing.length ? '缺少启动所需文件' : '',
    versionId: versionId,
    username: username,
    uuid: uuid,
    java: java,
    nativesDir: nativesDir,
    nativeJars: lib.nativeJars,
    classpath: classpath,
    mainClass: mainClass,
    args: args,
    cwd: mcDir,
    missing: missing,
    totalMissingBytes: totalMissingBytes,
    memoryMB: memoryMB,
    logFile: path.join(mcDir, 'logs', 'mc-dragon-rising-' + safeName(versionId) + '.log')
  };
}

/* ---------------- 下载缺失文件 ---------------- */

function httpsDownload(url, dest, redirects) {
  return new Promise(function (resolve, reject) {
    const mod = /^http:\/\//i.test(url) ? require('http') : require('https');
    const req = mod.get(url, { headers: { 'User-Agent': 'MC-Dragon-Rising/' + LAUNCHER_VERSION } }, function (res) {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const n = redirects || 0;
        if (n > 6) { reject(new Error('重定向次数过多')); return; }
        const next = new URL(res.headers.location, url).toString();
        httpsDownload(next, dest, n + 1).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error('HTTP ' + res.statusCode + '（' + url + '）')); return; }
      const part = dest + '.part';
      try { fs.mkdirSync(path.dirname(dest), { recursive: true }); } catch (e) { /* ignore */ }
      const f = fs.createWriteStream(part);
      let got = 0;
      res.on('data', function (d) { got += d.length; });
      res.pipe(f);
      f.on('finish', function () {
        f.close(function () {
          try { fs.renameSync(part, dest); resolve({ bytes: got }); }
          catch (e) { reject(e); }
        });
      });
      f.on('error', function (e) { try { fs.unlinkSync(part); } catch (x) {} reject(e); });
      res.on('error', function (e) { try { f.destroy(); fs.unlinkSync(part); } catch (x) {} reject(e); });
    });
    req.on('error', reject);
    req.setTimeout(60000, function () { req.destroy(new Error('下载超时')); });
  });
}

function sha1File(p) {
  return new Promise(function (resolve, reject) {
    const h = crypto.createHash('sha1');
    const s = fs.createReadStream(p);
    s.on('data', function (d) { h.update(d); });
    s.on('end', function () { resolve(h.digest('hex')); });
    s.on('error', reject);
  });
}

async function ensureFiles(missing, opts, onProgress) {
  opts = opts || {};
  const list = (missing || []).filter(function (m) { return m.url; });
  const total = list.reduce(function (s, m) { return s + (m.size || 0); }, 0);
  let done = 0;
  for (const m of list) {
    if (isFile(m.path)) { done += m.size || 0; continue; }
    if (typeof onProgress === 'function') onProgress({ phase: 'download', file: m.label, done: done, total: total, percent: total ? Math.round(done / total * 100) : 0 });
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await httpsDownload(m.url, m.path);
        if (m.sha1) {
          const got = await sha1File(m.path);
          if (got.toLowerCase() !== String(m.sha1).toLowerCase()) {
            try { fs.unlinkSync(m.path); } catch (e) {}
            throw new Error('校验失败（SHA1 不匹配）：' + m.label);
          }
        }
        lastErr = null;
        break;
      } catch (e) { lastErr = e; }
    }
    if (lastErr) throw new Error('下载 ' + m.label + ' 失败：' + lastErr.message);
    done += m.size || 0;
    if (typeof onProgress === 'function') onProgress({ phase: 'download', file: m.label, done: done, total: total, percent: total ? Math.round(done / total * 100) : 100 });
  }
}

/* ---------------- 原生库解压 ---------------- */

function extractNatives(nativeJars, nativesDir, ctx) {
  ctx = ctx || makeCtx();
  try { fs.mkdirSync(nativesDir, { recursive: true }); } catch (e) { /* ignore */ }
  for (const sub of ['java', 'jna', 'lwjgl', 'netty']) {
    try { fs.mkdirSync(path.join(nativesDir, sub), { recursive: true }); } catch (e) { /* ignore */ }
  }
  if (!nativeJars || !nativeJars.length) return { ok: true, extracted: 0 };
  const stampFile = path.join(nativesDir, '.mcdr-natives');
  const stamp = nativeJars.map(function (j) { try { const st = fs.statSync(j); return j + '|' + st.size + '|' + Math.floor(st.mtimeMs); } catch (e) { return j; } }).join('\n');
  try { if (fs.readFileSync(stampFile, 'utf8') === stamp) return { ok: true, extracted: 0, cached: true }; } catch (e) { /* 需要解压 */ }

  let okCount = 0;
  for (const jar of nativeJars) {
    let r;
    if (ctx.platform === 'win32') {
      r = spawnSync('tar', ['-xf', jar, '-C', nativesDir], { timeout: 60000 });
    } else {
      r = spawnSync('unzip', ['-o', '-q', jar, '-d', nativesDir], { timeout: 60000 });
    }
    if (r && r.status === 0) okCount++;
  }
  try { fs.writeFileSync(stampFile, stamp); } catch (e) { /* ignore */ }
  return { ok: okCount === nativeJars.length, extracted: okCount };
}

/* ---------------- 实际启动 ---------------- */

function readTail(file, max) {
  try {
    const st = fs.statSync(file);
    const size = Math.min(st.size, max || 1500);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(size);
    fs.readSync(fd, buf, 0, size, st.size - size);
    fs.closeSync(fd);
    return buf.toString('utf8').trim();
  } catch (e) { return ''; }
}

function launchErrorTail(file) {
  const txt = readTail(file, 4000);
  if (!txt) return '';
  const lines = txt.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
  const key = lines.filter(function (l) { return /error|exception|could not|failed|unable|not found|fatal/i.test(l); });
  const pick = (key.length ? key.slice(-2) : lines.slice(-2)).join(' | ');
  return pick.slice(0, 500);
}

// 启动所选 Java 版本：缺失文件会自动从 Mojang 官方下载并校验；支持通过 opts.javaBin 覆盖 java 路径（测试用）
async function launchJava(req, opts) {
  req = req || {}; opts = opts || {};
  const ctx = makeCtx(opts);
  const mcDir = opts.mcDir || req.mcDir || detectJava(opts).gameDir;
  const versionId = String(req.version || '');
  if (!versionId) return { ok: false, error: '未选择要启动的版本' };

  const buildOpts = Object.assign({}, opts, { username: req.username, accessToken: req.accessToken || '' });
  let plan = buildJavaLaunch(mcDir, versionId, buildOpts);
  if (!plan.ok && plan.missing && plan.missing.length && req.allowDownload !== false) {
    try {
      if (typeof opts.onProgress === 'function') opts.onProgress({ phase: 'prepare', file: '', done: 0, total: plan.totalMissingBytes, percent: 0 });
      await ensureFiles(plan.missing, opts, opts.onProgress);
      plan = buildJavaLaunch(mcDir, versionId, buildOpts);
    } catch (e) {
      return { ok: false, error: e.message, missing: plan.missing };
    }
  }
  if (!plan.ok) {
    return {
      ok: false,
      error: plan.error || '缺少启动所需文件',
      missing: plan.missing || [],
      totalMissingBytes: plan.totalMissingBytes || 0,
      needDownload: !!(plan.missing && plan.missing.length),
      launcherOnly: !!plan.launcherOnly
    };
  }

  if (typeof opts.onProgress === 'function') opts.onProgress({ phase: 'extract', file: '', done: 0, total: 0, percent: 100 });
  try { extractNatives(plan.nativeJars, plan.nativesDir, ctx); } catch (e) { /* 解压失败时仍可尝试由 LWJGL 自行从 classpath 解压 */ }

  const logFile = plan.logFile;
  let fd = null;
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fd = fs.openSync(logFile, 'a');
    fs.writeSync(fd, '\n=== ' + LAUNCHER_BRAND + ' 启动 Minecraft ' + versionId + ' @ ' + new Date().toISOString() + ' ===\n');
    fs.writeSync(fd, 'java: ' + plan.java.path + '\nargs: ' + plan.args.join(' ') + '\n\n');
  } catch (e) { fd = null; }

  const javaBin = opts.javaBin || plan.java.path;
  let child;
  try {
    child = spawn(javaBin, plan.args, {
      cwd: plan.cwd,
      detached: true,
      stdio: fd !== null ? ['ignore', fd, fd] : 'ignore',
      windowsHide: false
    });
  } catch (e) {
    if (fd !== null) { try { fs.closeSync(fd); } catch (x) {} }
    return { ok: false, error: '无法启动 Java：' + e.message, logFile: logFile };
  }

  if (typeof opts.onProgress === 'function') opts.onProgress({ phase: 'launch', file: '', done: 0, total: 0, percent: 100 });
  const earlyMs = typeof opts.earlyCheckMs === 'number' ? opts.earlyCheckMs : 2600;
  const early = await new Promise(function (resolve) {
    let settled = false;
    const finish = function (r) { if (!settled) { settled = true; resolve(r); } };
    child.on('exit', function (code, signal) { finish({ exited: true, code: code, signal: signal }); });
    child.on('error', function (err) { finish({ exited: true, error: err.message }); });
    setTimeout(function () { finish({ exited: false }); }, earlyMs);
  });
  if (fd !== null) { try { fs.closeSync(fd); } catch (x) {} }

  if (early.exited) {
    const tail = launchErrorTail(logFile);
    const reason = early.error || ('Minecraft 启动后立即退出（退出码 ' + early.code + '）');
    return { ok: false, error: reason + (tail ? '：' + tail : ''), logFile: logFile, code: early.code };
  }
  try { child.unref(); } catch (e) { /* ignore */ }
  return {
    ok: true, pid: child.pid, version: versionId, logFile: logFile, java: plan.java.path,
    message: '已启动 Minecraft ' + versionId + (plan.java.source === 'system' ? '（使用系统 Java）' : '')
  };
}

function launchLauncher(launcher) {
  if (!launcher || !launcher.path) return { ok: false, error: '未检测到 Minecraft 启动器' };
  try {
    let child;
    if (launcher.kind === 'app') child = spawn('open', ['-a', launcher.path], { detached: true, stdio: 'ignore' });
    else if (launcher.kind === 'flatpak') child = spawn('flatpak', ['run', launcher.path], { detached: true, stdio: 'ignore' });
    else child = spawn(launcher.path, [], { detached: true, stdio: 'ignore' });
    child.on('error', function () { /* 错误由调用方通过结果判断，这里避免未捕获异常 */ });
    child.unref();
    return { ok: true, message: '已打开 Minecraft 启动器' };
  } catch (e) { return { ok: false, error: '无法打开启动器：' + e.message }; }
}

function launchBedrock(install) {
  if (!install || !install.launch) return { ok: false, error: '未检测到可用的基岩版' };
  try {
    const child = spawn(install.launch.cmd, install.launch.args || [], { detached: true, stdio: 'ignore' });
    child.on('error', function () { /* 忽略异步错误 */ });
    child.unref();
    return { ok: true, message: '已启动 ' + install.name };
  } catch (e) { return { ok: false, error: '无法启动基岩版：' + e.message }; }
}

/* ---------------- 汇总检测 ---------------- */

function detectAll(opts) {
  const ctx = makeCtx(opts);
  const java = detectJava(opts);
  const bedrock = detectBedrock(opts);
  return {
    platform: ctx.platform,
    platformName: ctx.platformName,
    arch: ctx.arch,
    home: ctx.home,
    generatedAt: Date.now(),
    java: java,
    bedrock: bedrock
  };
}

module.exports = {
  PLATFORM_NAMES: PLATFORM_NAMES,
  platformName: platformName,
  friendlySize: friendlySize,
  rulesAllow: rulesAllow,
  nativeClassifierForArch: nativeClassifierForArch,
  collectLibraries: collectLibraries,
  findJavaRuntime: findJavaRuntime,
  detectJava: detectJava,
  detectBedrock: detectBedrock,
  detectAll: detectAll,
  offlineUUID: offlineUUID,
  sanitizeUsername: sanitizeUsername,
  buildJavaLaunch: buildJavaLaunch,
  ensureFiles: ensureFiles,
  extractNatives: extractNatives,
  launchJava: launchJava,
  launchLauncher: launchLauncher,
  launchBedrock: launchBedrock
};
