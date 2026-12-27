/* 「打开 Minecraft」自检（v0.7）：跨平台检测 / 版本选择 / 启动参数 / 下载校验 / 原生库解压（不真正打开游戏） */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const mc = require('../src/mc-detect');
const ota = require('../src/ota');

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; } else { fail++; console.error('  ✗ ' + msg); } }
function section(t) { console.log('== ' + t + ' =='); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mcdr-test-'));
function mkdirp(p) { fs.mkdirSync(p, { recursive: true }); }
function writeFile(p, content) { mkdirp(path.dirname(p)); fs.writeFileSync(p, content); }
function rmrf(p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) {} }

/* ---------- 构造迷你版本 JSON ---------- */
function miniVersion(id, opts) {
  opts = opts || {};
  return {
    id, type: opts.type || 'release', releaseTime: opts.releaseTime || '2026-12-08T09:55:40+00:00',
    mainClass: 'net.minecraft.client.main.Main', assets: '1',
    assetIndex: { id: '1', url: 'https://example.invalid/1.json', size: 10 },
    downloads: { client: { url: 'https://example.invalid/client-' + id + '.jar', sha1: '', size: 1000 } },
    javaVersion: { component: 'java-runtime-test', majorVersion: 21 },
    libraries: [
      { name: 'com.example:lib:1.0', downloads: { artifact: { path: 'com/example/lib/1.0/lib-1.0.jar', url: 'https://example.invalid/lib.jar', size: 100 } } },
      { name: 'com.example:lib:2.0', downloads: { artifact: { path: 'com/example/lib/2.0/lib-2.0.jar', url: 'https://example.invalid/lib2.jar', size: 200 } } },
      { name: 'org.lwjgl:lwjgl:3.3.0', downloads: { artifact: { path: 'org/lwjgl/lwjgl/3.3.0/lwjgl-3.3.0.jar', url: 'https://example.invalid/lwjgl.jar' } } },
      { name: 'org.lwjgl:lwjgl:3.3.0:natives-macos-arm64', rules: [{ action: 'allow', os: { name: 'osx' } }], downloads: { artifact: { path: 'org/lwjgl/lwjgl/3.3.0/lwjgl-3.3.0-natives-macos-arm64.jar' } } },
      { name: 'org.lwjgl:lwjgl:3.3.0:natives-macos', rules: [{ action: 'allow', os: { name: 'osx' } }], downloads: { artifact: { path: 'org/lwjgl/lwjgl/3.3.0/lwjgl-3.3.0-natives-macos.jar' } } },
      { name: 'org.lwjgl:lwjgl:3.3.0:natives-windows', rules: [{ action: 'allow', os: { name: 'windows' } }], downloads: { artifact: { path: 'org/lwjgl/lwjgl/3.3.0/lwjgl-3.3.0-natives-windows.jar' } } },
      { name: 'org.lwjgl:lwjgl:3.3.0:natives-windows-arm64', rules: [{ action: 'allow', os: { name: 'windows' } }], downloads: { artifact: { path: 'org/lwjgl/lwjgl/3.3.0/lwjgl-3.3.0-natives-windows-arm64.jar' } } },
      { name: 'org.lwjgl:lwjgl:3.3.0:natives-linux', rules: [{ action: 'allow', os: { name: 'linux' } }], downloads: { artifact: { path: 'org/lwjgl/lwjgl/3.3.0/lwjgl-3.3.0-natives-linux.jar' } } },
      { name: 'com.example:win-only:1.0', rules: [{ action: 'allow', os: { name: 'windows' } }], downloads: { artifact: { path: 'com/example/win-only/1.0/win-only-1.0.jar' } } },
      { name: 'com.example:demo-only:1.0', rules: [{ action: 'allow', features: { is_demo_user: true } }], downloads: { artifact: { path: 'com/example/demo-only/1.0/demo-only-1.0.jar' } } }
    ].concat(opts.extraLibs || []),
    arguments: {
      jvm: [
        { rules: [{ action: 'allow', os: { name: 'osx' } }], value: ['-XstartOnFirstThread'] },
        '-Djava.library.path=${natives_directory}/java',
        '-Dminecraft.launcher.brand=${launcher_name}',
        '-cp', '${classpath}'
      ],
      game: [
        '--username', '${auth_player_name}', '--version', '${version_name}', '--gameDir', '${game_directory}',
        '--assetsDir', '${assets_root}', '--assetIndex', '${assets_index_name}', '--uuid', '${auth_uuid}',
        '--accessToken', '${auth_access_token}', '--userType', '${user_type}', '--versionType', '${version_type}',
        { rules: [{ action: 'allow', features: { is_demo_user: true } }], value: '--demo' }
      ]
    }
  };
}

/* 准备一个「已就绪」版本目录：客户端 jar + 所需库 + 资源索引 + 假 Java 运行时 */
function installReadyVersion(mcDir, id, opts) {
  opts = opts || {};
  const vdir = path.join(mcDir, 'versions', id);
  const json = miniVersion(id, opts);
  writeFile(path.join(vdir, id + '.json'), JSON.stringify(json));
  writeFile(path.join(vdir, id + '.jar'), 'fake-client-jar');
  const libsDir = path.join(mcDir, 'libraries');
  ['com/example/lib/1.0/lib-1.0.jar', 'com/example/lib/2.0/lib-2.0.jar', 'org/lwjgl/lwjgl/3.3.0/lwjgl-3.3.0.jar'].forEach(function (r) { writeFile(path.join(libsDir, r), 'fake-lib'); });
  const plat = opts.platform || 'darwin';
  const nativeRel = plat === 'darwin' ? 'org/lwjgl/lwjgl/3.3.0/lwjgl-3.3.0-natives-macos-arm64.jar'
    : (plat === 'win32' ? 'org/lwjgl/lwjgl/3.3.0/lwjgl-3.3.0-natives-windows.jar' : 'org/lwjgl/lwjgl/3.3.0/lwjgl-3.3.0-natives-linux.jar');
  writeFile(path.join(libsDir, nativeRel), 'fake-native');
  if (plat === 'win32') {
    writeFile(path.join(libsDir, 'com/example/win-only/1.0/win-only-1.0.jar'), 'fake-win-lib');
    writeFile(path.join(libsDir, 'org/lwjgl/lwjgl/3.3.0/lwjgl-3.3.0-natives-windows-arm64.jar'), 'fake-native-arm64');
  }
  for (const extra of (opts.extraLibs || [])) {
    const art = extra.downloads && extra.downloads.artifact;
    if (art && art.path && art.url) writeFile(path.join(libsDir, art.path), 'fake-extra-lib');
  }
  writeFile(path.join(mcDir, 'assets', 'indexes', '1.json'), '{}');
  // 假 Java 运行时（可执行脚本）
  const comp = 'java-runtime-test';
  let javaPath;
  if (plat === 'darwin') javaPath = path.join(mcDir, 'runtime', comp, 'mac-os-arm64', comp, 'jre.bundle', 'Contents', 'Home', 'bin', 'java');
  else if (plat === 'win32') javaPath = path.join(mcDir, 'runtime', comp, 'windows-x64', comp, 'bin', 'javaw.exe');
  else javaPath = path.join(mcDir, 'runtime', comp, 'linux', comp, 'bin', 'java');
  writeFile(javaPath, '#!/bin/sh\nexit 0\n');
  try { fs.chmodSync(javaPath, 0o755); } catch (e) {}
  return { dir: vdir, json: json, javaPath: javaPath };
}

/* ================= 1. 纯函数 ================= */
section('纯函数与规则');
{
  const u1 = mc.offlineUUID('Player');
  ok(/^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(u1), '离线 UUID 为 v3 格式: ' + u1);
  ok(mc.offlineUUID('Player') === u1, '离线 UUID 确定可复现');
  ok(mc.offlineUUID('Steve') !== u1, '不同昵称 UUID 不同');
  ok(mc.sanitizeUsername('东家') === 'Player', '非 ASCII 昵称回退 Player');
  ok(mc.sanitizeUsername('ab') === 'Player', '过短昵称回退 Player');
  ok(mc.sanitizeUsername('Dong_jia!') === 'Dong_jia', '非法字符被过滤');
  ok(mc.sanitizeUsername('abcdefghijklmnopqrstuvwxyz').length === 16, '昵称截断到 16 位');
  ok(mc.friendlySize(75481950) === '72.0 MB', '大小格式化 72.0 MB');
  ok(mc.friendlySize(512) === '512 B', '大小格式化 B');

  const osxCtx = { osName: 'osx', arch: 'arm64', osVersion: '14.0' };
  const winCtx = { osName: 'windows', arch: 'x64', osVersion: '10.0' };
  const linCtx = { osName: 'linux', arch: 'arm64', osVersion: '6.0' };
  ok(mc.rulesAllow(null, osxCtx) === true, '无规则默认允许');
  ok(mc.rulesAllow([{ action: 'allow', os: { name: 'osx' } }], osxCtx) === true, 'osx 规则在 macOS 允许');
  ok(mc.rulesAllow([{ action: 'allow', os: { name: 'osx' } }], winCtx) === false, 'osx 规则在 Windows 不允许');
  ok(mc.rulesAllow([{ action: 'allow', os: { name: 'windows' } }], winCtx) === true, 'windows 规则允许');
  ok(mc.rulesAllow([{ action: 'allow', os: { name: 'linux' } }], linCtx) === true, 'linux 规则允许');
  ok(mc.rulesAllow([{ action: 'allow', features: { is_demo_user: true } }], osxCtx, {}) === false, 'demo 特性默认关闭');
  ok(mc.rulesAllow([{ action: 'allow' }, { action: 'disallow', os: { name: 'osx' } }], osxCtx) === false, '后置 disallow 生效');
  ok(mc.rulesAllow([{ action: 'allow', os: { arch: 'x86' } }], osxCtx) === false, 'arch=x86 不匹配 arm64');
  ok(mc.nativeClassifierForArch('natives-macos-arm64', osxCtx) === true, 'macOS arm64 选 natives-macos-arm64');
  ok(mc.nativeClassifierForArch('natives-macos', osxCtx) === false, 'macOS arm64 不选 x64 natives-macos');
  ok(mc.nativeClassifierForArch('natives-macos', { osName: 'osx', arch: 'x64' }) === true, 'macOS x64 选 natives-macos');
  ok(mc.nativeClassifierForArch('natives-windows', winCtx) === true, 'Windows x64 选 natives-windows');
  ok(mc.nativeClassifierForArch('natives-windows-arm64', winCtx) === false, 'Windows x64 不选 arm64 natives');
  ok(mc.nativeClassifierForArch('natives-windows-arm64', { osName: 'windows', arch: 'arm64' }) === true, 'Windows arm64 选 arm64 natives');
  ok(mc.nativeClassifierForArch('natives-linux', linCtx) === true, 'Linux arm64 沿用 natives-linux');
  ok(mc.nativeClassifierForArch('natives-linux', { osName: 'linux', arch: 'x64' }) === true, 'Linux x64 选 natives-linux');
}

/* ================= 2. macOS 检测 ================= */
section('macOS 检测');
const macHome = path.join(TMP, 'mac-home');
const macMc = path.join(macHome, 'Library', 'Application Support', 'minecraft');
let macReady, macDownloadable;
{
  macReady = installReadyVersion(macMc, '26.3', { releaseTime: '2026-09-15T11:23:02+00:00' });
  const extra264 = { name: 'com.example:extra:26.4', downloads: { artifact: { path: 'com/example/extra/26.4/extra-26.4.jar', url: 'https://example.invalid/extra.jar', size: 200 } } };
  macDownloadable = installReadyVersion(macMc, '26.4', { releaseTime: '2026-12-08T09:55:40+00:00', extraLibs: [extra264] });
  // 快照版本
  installReadyVersion(macMc, '26.4.1-rc-3', { type: 'snapshot', releaseTime: '2026-12-12T09:00:00+00:00' });
  // 26.4：删掉客户端 jar 与它独有的库，制造「需下载」（须在安装完其他版本之后删）
  fs.unlinkSync(path.join(macMc, 'versions', '26.4', '26.4.jar'));
  fs.unlinkSync(path.join(macMc, 'libraries', 'com/example/extra/26.4/extra-26.4.jar'));
  // 继承/模组版本
  writeFile(path.join(macMc, 'versions', '26.3-Fabric', '26.3-Fabric.json'), JSON.stringify({ id: '26.3-Fabric', type: 'release', inheritsFrom: '26.3', releaseTime: '2026-12-01T00:00:00+00:00' }));
  // 版本清单与启动器配置
  writeFile(path.join(macMc, 'versions', 'version_manifest_v2.json'), JSON.stringify({ latest: { release: '26.4', snapshot: '26.4.1-rc-3' } }));
  writeFile(path.join(macMc, 'launcher_profiles.json'), JSON.stringify({ profiles: {
    a: { name: '旧', lastVersionId: '26.3', lastUsed: '2026-12-01T00:00:00.000Z' },
    b: { name: '新', lastVersionId: 'latest-release', lastUsed: '2026-12-16T00:00:00.000Z' }
  } }));
  writeFile(path.join(macMc, 'launcher_accounts.json'), JSON.stringify({ activeAccountLocalId: 'x', accounts: { x: { minecraftProfile: { name: 'TestAccount' } } } }));
  // 假 Minecraft.app
  const appDir = path.join(TMP, 'mac-apps');
  writeFile(path.join(appDir, 'Minecraft.app', 'Contents', 'Info.plist'), '<plist><dict><key>CFBundleShortVersionString</key><string>2.6.12</string></dict></plist>');
  const info = mc.detectAll({ platform: 'darwin', arch: 'arm64', home: macHome, env: {}, appDirs: [appDir] });
  ok(info.platformName === 'macOS', '平台名 macOS');
  ok(info.java.found === true, 'macOS 检测到 Java 版');
  ok(info.java.launcher && info.java.launcher.path === path.join(appDir, 'Minecraft.app'), 'macOS 找到 Minecraft.app');
  ok(info.java.launcher && info.java.launcher.version === '2.6.12', '读取 Info.plist 版本 2.6.12');
  ok(info.java.gameDir === macMc, 'macOS 游戏目录为 ~/Library/Application Support/minecraft');
  ok(info.java.versionCount === 4, '扫描到 4 个版本，实际 ' + info.java.versionCount);
  ok(info.java.latestRelease === '26.4' && info.java.latestSnapshot === '26.4.1-rc-3', '读取版本清单最新正式版/快照');
  ok(info.java.defaultVersion === '26.4', '默认选中上次使用配置映射的最新正式版 26.4，实际 ' + info.java.defaultVersion);
  ok(info.java.accountName === 'TestAccount', '读取启动器账户名');
  const v264 = info.java.versions.find(v => v.id === '26.4');
  const v263 = info.java.versions.find(v => v.id === '26.3');
  const vFab = info.java.versions.find(v => v.id === '26.3-Fabric');
  ok(v264 && v264.state === 'downloadable' && v264.missingCount === 2 && v264.downloadBytes === 1200, '26.4 标记为需下载 2 个文件 1200 字节，实际 ' + JSON.stringify(v264 && { s: v264.state, m: v264.missingCount, b: v264.downloadBytes }));
  ok(v263 && v263.state === 'ready' && v263.hasJar === true, '26.3 可直接启动');
  ok(vFab && vFab.state === 'launcher-only' && /启动器/.test(vFab.reason), '继承/模组版本标记为需启动器');
  ok(info.java.versions[0].id === '26.4.1-rc-3', '版本按发布时间倒序排列，实际 ' + info.java.versions[0].id);
  ok(v264.latest === true && v263.latest === false, '最新版本标记正确');
  ok(info.bedrock.found === false && /macOS/.test(info.bedrock.hint), 'macOS 未检测到基岩版并给出说明');

  // 启动参数
  const plan = mc.buildJavaLaunch(macMc, '26.3', { platform: 'darwin', arch: 'arm64', home: macHome, env: {}, username: 'Dongjia' });
  ok(plan.ok === true && plan.missing.length === 0, '26.3 启动计划就绪');
  ok(plan.java.source === 'runtime' && plan.java.path === macReady.javaPath, '优先使用版本对应的官方运行时');
  ok(plan.args.indexOf('-XstartOnFirstThread') >= 0, 'macOS 带 -XstartOnFirstThread');
  ok(plan.args.indexOf('-Xmx4096M') >= 0 || plan.args.some(a => /^-Xmx\d+M$/.test(a)), '包含堆内存参数');
  ok(plan.args.some(a => a === '-Dminecraft.launcher.brand=MC龙之崛起'), '启动器品牌为 MC龙之崛起');
  ok(plan.args.some(a => a === '-Djava.library.path=' + plan.nativesDir), 'java.library.path 指向解压目录');
  const cpIdx = plan.args.indexOf('-cp');
  const cp = cpIdx >= 0 ? plan.args[cpIdx + 1].split(path.delimiter) : [];
  ok(cp.some(p => p.endsWith('lib-1.0.jar')) && cp.some(p => p.endsWith('lwjgl-3.3.0.jar')), 'classpath 含普通库');
  ok(cp.some(p => p.endsWith('26.3.jar')), 'classpath 含客户端 jar');
  ok(cp.some(p => p.endsWith('natives-macos-arm64.jar')) && !cp.some(p => p.endsWith('natives-macos.jar')), 'classpath 只含 arm64 原生库');
  ok(!cp.some(p => p.endsWith('win-only-1.0.jar')) && !cp.some(p => p.endsWith('demo-only-1.0.jar')), '其他平台与 demo 专属库被排除');
  ok(plan.nativeJars.length === 1 && plan.nativeJars[0].endsWith('natives-macos-arm64.jar'), '原生库列表正确');
  ok(plan.args[plan.args.indexOf(plan.mainClass) + 1] === '--username' && plan.args[plan.args.indexOf('--username') + 1] === 'Dongjia', '游戏参数含昵称 Dongjia');
  ok(plan.args[plan.args.indexOf('--version') + 1] === '26.3', '游戏参数含版本 26.3');
  ok(plan.args[plan.args.indexOf('--gameDir') + 1] === macMc, '游戏参数含 gameDir');
  ok(plan.args[plan.args.indexOf('--assetsDir') + 1] === path.join(macMc, 'assets'), '游戏参数含 assetsDir');
  ok(plan.args[plan.args.indexOf('--assetIndex') + 1] === '1', '游戏参数含 assetIndex');
  ok(plan.args[plan.args.indexOf('--accessToken') + 1] === '0', '离线 accessToken 为 0');
  ok(plan.args[plan.args.indexOf('--userType') + 1] === 'legacy', '离线 userType 为 legacy');
  ok(plan.args[plan.args.indexOf('--uuid') + 1] === mc.offlineUUID('Dongjia'), 'UUID 为离线 UUID');
  ok(plan.args.indexOf('--demo') < 0, '不包含 demo 参数');

  // 26.4 缺文件
  const plan4 = mc.buildJavaLaunch(macMc, '26.4', { platform: 'darwin', arch: 'arm64', home: macHome, env: {}, username: 'Dongjia' });
  ok(plan4.ok === false && plan4.missing.length === 2, '26.4 启动计划列出 2 个缺失文件');
  ok(plan4.missing.some(m => m.kind === 'client' && m.url && m.path.endsWith('26.4.jar')), '缺失客户端带下载地址');
  ok(plan4.missing.some(m => m.kind === 'library' && m.url && m.path.endsWith('extra-26.4.jar')), '缺失库带下载地址');
  ok(plan4.totalMissingBytes === 1200, '缺失文件总大小 1200');
  const planFab = mc.buildJavaLaunch(macMc, '26.3-Fabric', { platform: 'darwin', arch: 'arm64', home: macHome, env: {} });
  ok(planFab.ok === false && /启动器/.test(planFab.error), '继承版本拒绝直接启动并提示用启动器');
  const planNo = mc.buildJavaLaunch(macMc, '不存在', { platform: 'darwin', arch: 'arm64', home: macHome, env: {} });
  ok(planNo.ok === false && /找不到/.test(planNo.error), '不存在的版本给出明确错误');
}

/* ================= 3. Windows 检测 ================= */
section('Windows 检测');
{
  const winHome = path.join(TMP, 'win-home');
  const winEnv = {
    APPDATA: path.join(winHome, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(winHome, 'AppData', 'Local'),
    ProgramFiles: path.join(winHome, 'Program Files'),
    'ProgramFiles(x86)': path.join(winHome, 'Program Files (x86)'),
    PATH: ''
  };
  const winMc = path.join(winEnv.APPDATA, '.minecraft');
  installReadyVersion(winMc, '26.4', { platform: 'win32', releaseTime: '2026-12-08T09:55:40+00:00' });
  writeFile(path.join(winEnv['ProgramFiles(x86)'], 'Minecraft Launcher', 'MinecraftLauncher.exe'), 'MZ');
  // 基岩版：Microsoft Store 数据目录 + 预览版
  mkdirp(path.join(winEnv.LOCALAPPDATA, 'Packages', 'Microsoft.MinecraftUWP_8wekyb3d8bbwe'));
  mkdirp(path.join(winEnv.LOCALAPPDATA, 'Packages', 'Microsoft.MinecraftWindowsBeta_8wekyb3d8bbwe'));
  const info = mc.detectAll({ platform: 'win32', arch: 'x64', home: winHome, env: winEnv });
  ok(info.platformName === 'Windows', '平台名 Windows');
  ok(info.java.found === true, 'Windows 检测到 Java 版');
  ok(info.java.launcher && info.java.launcher.path === path.join(winEnv['ProgramFiles(x86)'], 'Minecraft Launcher', 'MinecraftLauncher.exe'), 'Windows 找到官方启动器 exe');
  ok(info.java.launcher && info.java.launcher.kind === 'exe', 'Windows 启动器类型为 exe');
  ok(info.java.gameDir === winMc, 'Windows 游戏目录为 %APPDATA%\\.minecraft');
  ok(info.java.defaultVersion === '26.4', 'Windows 默认版本 26.4');
  ok(info.bedrock.found === true && info.bedrock.installs.length >= 1, 'Windows 检测到基岩版');
  const uwp = info.bedrock.installs.find(i => i.id === 'Microsoft.MinecraftUWP');
  ok(!!uwp && uwp.kind === 'store' && uwp.launch.cmd === 'explorer.exe' && /shell:AppsFolder\\Microsoft\.MinecraftUWP_8wekyb3d8bbwe!App/.test(uwp.launch.args[0]), '基岩版通过 shell:AppsFolder 启动');
  ok(!!info.bedrock.installs.find(i => i.id === 'Microsoft.MinecraftWindowsBeta'), '检测到基岩预览版数据目录');

  const plan = mc.buildJavaLaunch(winMc, '26.4', { platform: 'win32', arch: 'x64', home: winHome, env: winEnv, username: 'Steve' });
  ok(plan.ok === true, 'Windows 启动计划就绪');
  ok(plan.java.path.endsWith('javaw.exe') && plan.java.path.indexOf('windows-x64') >= 0, 'Windows 使用 windows-x64 javaw.exe');
  ok(plan.nativeJars.length === 1 && plan.nativeJars[0].endsWith('natives-windows.jar'), 'Windows 选 natives-windows');
  ok(plan.args.indexOf('-XstartOnFirstThread') < 0, 'Windows 不带 -XstartOnFirstThread');
  ok(plan.classpath.some(p => p.endsWith('win-only-1.0.jar')), 'Windows 包含 windows 专属库');
  ok(plan.args.indexOf('--username') >= 0 && plan.args[plan.args.indexOf('--username') + 1] === 'Steve', 'Windows 游戏参数含昵称');
  const arm = mc.buildJavaLaunch(winMc, '26.4', { platform: 'win32', arch: 'arm64', home: winHome, env: winEnv, username: 'Steve' });
  ok(arm.nativeJars.length === 1 && arm.nativeJars[0].endsWith('natives-windows-arm64.jar'), 'Windows arm64 选 arm64 原生库');
  // 只有 WindowsApps 包目录（数据目录不存在）也能检测到
  const winHome2 = path.join(TMP, 'win-home2');
  const winEnv2 = Object.assign({}, winEnv, { LOCALAPPDATA: path.join(winHome2, 'AppData', 'Local'), APPDATA: path.join(winHome2, 'AppData', 'Roaming') });
  mkdirp(path.join(winEnv2.ProgramFiles, 'WindowsApps', 'Microsoft.MinecraftUWP_1.0.0.0_x64__8wekyb3d8bbwe'));
  const b2 = mc.detectBedrock({ platform: 'win32', arch: 'x64', home: winHome2, env: winEnv2 });
  ok(b2.found === true && b2.installs[0].path.indexOf('WindowsApps') >= 0, 'Windows 从 WindowsApps 目录检测到基岩版');
}

/* ================= 4. Linux 检测 ================= */
section('Linux 检测');
{
  const linHome = path.join(TMP, 'lin-home');
  const linMc = path.join(linHome, '.minecraft');
  installReadyVersion(linMc, '26.3', { platform: 'linux', releaseTime: '2026-09-15T11:23:02+00:00' });
  const binDir = path.join(linHome, 'bin');
  writeFile(path.join(binDir, 'mcpelauncher-ui-qt'), '#!/bin/sh\nexit 0\n');
  try { fs.chmodSync(path.join(binDir, 'mcpelauncher-ui-qt'), 0o755); } catch (e) {}
  writeFile(path.join(binDir, 'minecraft-launcher'), '#!/bin/sh\nexit 0\n');
  try { fs.chmodSync(path.join(binDir, 'minecraft-launcher'), 0o755); } catch (e) {}
  // Flatpak 官方启动器数据目录与 Flatpak 版 MCPE Launcher
  mkdirp(path.join(linHome, '.var', 'app', 'com.mojang.Minecraft', '.minecraft'));
  mkdirp(path.join(linHome, '.var', 'app', 'io.mrarm.mcpelauncher'));
  const linEnv = { PATH: binDir };
  const info = mc.detectAll({ platform: 'linux', arch: 'arm64', home: linHome, env: linEnv });
  ok(info.platformName === 'Linux', '平台名 Linux');
  ok(info.java.found === true, 'Linux 检测到 Java 版');
  ok(info.java.launcher && info.java.launcher.kind === 'exe' && info.java.launcher.path === path.join(binDir, 'minecraft-launcher'), 'Linux 从 PATH 找到 minecraft-launcher');
  ok(info.java.launchers.some(l => l.kind === 'flatpak' && l.path === 'com.mojang.Minecraft'), 'Linux 检测到 Flatpak 启动器');
  ok(info.java.gameDir === linMc, 'Linux 游戏目录为 ~/.minecraft');
  ok(info.bedrock.found === true && info.bedrock.installs.some(i => i.id === 'mcpelauncher-ui-qt' && i.kind === 'bin'), 'Linux 从 PATH 检测到 MCPE Launcher');
  const plan = mc.buildJavaLaunch(linMc, '26.3', { platform: 'linux', arch: 'arm64', home: linHome, env: linEnv, username: 'Alex' });
  ok(plan.ok === true && plan.java.path.indexOf('linux') >= 0 && plan.java.path.endsWith('/java'), 'Linux 使用 linux 运行时 java');
  ok(plan.nativeJars.length === 1 && plan.nativeJars[0].endsWith('natives-linux.jar'), 'Linux 选 natives-linux');
  // 仅 Flatpak 数据目录（~/.minecraft 不存在）也能找到游戏目录
  const linHome2 = path.join(TMP, 'lin-home2');
  const flatMc = path.join(linHome2, '.var', 'app', 'com.mojang.Minecraft', '.minecraft');
  installReadyVersion(flatMc, '26.3', { platform: 'linux' });
  mkdirp(path.join(linHome2, '.var', 'app', 'io.mrarm.mcpelauncher'));
  const info2 = mc.detectAll({ platform: 'linux', arch: 'x64', home: linHome2, env: { PATH: '' } });
  ok(info2.java.found === true && info2.java.gameDir === flatMc, 'Linux 回退到 Flatpak 游戏目录');
  ok(info2.bedrock.found === true && info2.bedrock.installs.some(i => i.kind === 'flatpak'), 'Linux 检测到 Flatpak 版 MCPE Launcher');
}

/* ================= 5. 未安装的情况 ================= */
section('未安装的情况');
{
  const emptyHome = path.join(TMP, 'empty-home');
  mkdirp(emptyHome);
  for (const plat of ['darwin', 'win32', 'linux']) {
    const info = mc.detectAll({ platform: plat, arch: 'arm64', home: emptyHome, env: { PATH: '', APPDATA: path.join(emptyHome, 'AppData/Roaming'), LOCALAPPDATA: path.join(emptyHome, 'AppData/Local') }, appDirs: [] });
    ok(info.java.found === false, plat + ' 未安装时 found=false');
    ok(/未检测到/.test(info.java.hint), plat + ' 未安装时给出提示');
    ok(info.java.versions.length === 0 && info.java.launcher === null, plat + ' 未安装时无版本无启动器');
    ok(info.bedrock.found === false && !!info.bedrock.hint, plat + ' 未安装时基岩版有提示');
    ok(info.java.defaultVersion === '', plat + ' 无版本时 defaultVersion 为空');
  }
}

/* ================= 6. 下载缺失文件（本地 HTTP） ================= */
(async () => {
  section('下载缺失文件与校验');
  const payload = Buffer.from('hello-minecraft-client-jar-'.repeat(200));
  const sha = crypto.createHash('sha1').update(payload).digest('hex');
  const server = http.createServer(function (req, res) {
    if (req.url === '/good') { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); res.end(payload); }
    else if (req.url === '/bad') { res.writeHead(200); res.end('tampered'); }
    else if (req.url === '/redirect') { res.writeHead(302, { Location: '/good' }); res.end(); }
    else { res.writeHead(404); res.end('nope'); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const dlDir = path.join(TMP, 'dl');
  const prog = [];
  const good = path.join(dlDir, 'a/client.jar');
  await mc.ensureFiles([{ kind: 'client', label: '客户端', path: good, url: base + '/redirect', sha1: sha, size: payload.length }], {}, p => prog.push(p));
  ok(fs.existsSync(good) && fs.readFileSync(good).equals(payload), '下载（含 302 重定向）成功写入目标');
  ok(prog.length >= 2 && prog[prog.length - 1].percent === 100, '下载进度回调到 100%');
  ok(!fs.existsSync(good + '.part'), '临时 .part 文件已重命名');
  // 已存在则跳过
  const prog2 = [];
  await mc.ensureFiles([{ kind: 'client', label: '客户端', path: good, url: base + '/good', sha1: sha, size: payload.length }], {}, p => prog2.push(p));
  ok(prog2.length === 0, '已存在的文件不会重复下载');
  // SHA1 不匹配
  let badErr = '';
  try { await mc.ensureFiles([{ kind: 'client', label: '坏文件', path: path.join(dlDir, 'bad.jar'), url: base + '/bad', sha1: sha, size: 8 }]); } catch (e) { badErr = e.message; }
  ok(/校验失败|SHA1/.test(badErr), 'SHA1 不匹配时报错：' + badErr);
  ok(!fs.existsSync(path.join(dlDir, 'bad.jar')), '校验失败不会留下坏文件');
  // 404
  let nfErr = '';
  try { await mc.ensureFiles([{ kind: 'client', label: '不存在', path: path.join(dlDir, 'nf.jar'), url: base + '/missing' }]); } catch (e) { nfErr = e.message; }
  ok(/404|失败/.test(nfErr), 'HTTP 404 时报错：' + nfErr);
  await new Promise(r => server.close(r));

  /* ================= 7. 原生库解压 ================= */
  section('原生库解压');
  const zipDir = path.join(TMP, 'native-src');
  writeFile(path.join(zipDir, 'libtest.dylib'), 'fake-dylib');
  writeFile(path.join(zipDir, 'META-INF', 'MANIFEST.MF'), 'Manifest-Version: 1.0');
  const jar = path.join(TMP, 'natives-test.jar');
  let zipped = false;
  const z1 = spawnSync('zip', ['-q', '-r', jar, '.'], { cwd: zipDir });
  if (z1.status === 0) zipped = true;
  if (!zipped) {
    const py = 'import zipfile,os\nz=zipfile.ZipFile(' + JSON.stringify(jar) + ',"w")\nfor b,d,f in os.walk(' + JSON.stringify(zipDir) + '):\n for n in f: z.write(os.path.join(b,n), os.path.relpath(os.path.join(b,n), ' + JSON.stringify(zipDir) + '))\nz.close()';
    zipped = spawnSync('python3', ['-c', py]).status === 0;
  }
  if (zipped) {
    const nativesDir = path.join(TMP, 'natives-out');
    const r1 = mc.extractNatives([jar], nativesDir, { platform: 'darwin' });
    ok(fs.existsSync(path.join(nativesDir, 'libtest.dylib')), '原生库已解压到目录');
    ok(fs.existsSync(path.join(nativesDir, 'lwjgl')) && fs.existsSync(path.join(nativesDir, 'java')), 'LWJGL 子目录已创建');
    ok(r1.extracted === 1, '首次解压 1 个 jar');
    const r2 = mc.extractNatives([jar], nativesDir, { platform: 'darwin' });
    ok(r2.cached === true && r2.extracted === 0, '相同 jar 第二次使用缓存');
  } else {
    ok(true, '跳过原生库解压（系统无 zip/python3）');
  }

  /* ================= 8. 启动进程（假 Java） ================= */
  section('启动进程');
  const fakeJava = path.join(TMP, 'fake-java.sh');
  const outFile = path.join(TMP, 'fake-java-out.txt');
  writeFile(fakeJava, '#!/bin/sh\nprintf "%s\\n" "$@" > ' + JSON.stringify(outFile) + '\nsleep 5\n');
  fs.chmodSync(fakeJava, 0o755);
  const launch = await mc.launchJava({ version: '26.3', username: 'Tester', allowDownload: false }, {
    platform: 'darwin', arch: 'arm64', home: macHome, env: {}, mcDir: macMc, javaBin: fakeJava, earlyCheckMs: 400, tmpDir: path.join(TMP, 'tmp')
  });
  ok(launch.ok === true && launch.pid > 0, '假 Java 启动成功并返回 PID');
  ok(launch.message.indexOf('26.3') >= 0, '启动消息含版本号');
  await sleep(200);
  const gotArgs = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : '';
  ok(gotArgs.indexOf('--username\nTester') >= 0 || gotArgs.indexOf('--username') >= 0, '子进程收到游戏参数');
  ok(gotArgs.indexOf('net.minecraft.client.main.Main') >= 0, '子进程收到主类');
  ok(gotArgs.indexOf('-XstartOnFirstThread') >= 0, '子进程收到 macOS JVM 参数');
  ok(fs.existsSync(launch.logFile) && fs.readFileSync(launch.logFile, 'utf8').indexOf('MC龙之崛起 启动 Minecraft 26.3') >= 0, '启动日志已写入');
  try { process.kill(-launch.pid, 'SIGKILL'); } catch (e) { try { process.kill(launch.pid, 'SIGKILL'); } catch (x) {} }

  // 启动后立即退出（模拟崩溃）
  const badJava = path.join(TMP, 'bad-java.sh');
  writeFile(badJava, '#!/bin/sh\necho "Error: could not find or load main class net.minecraft.client.main.Main" >&2\nexit 1\n');
  fs.chmodSync(badJava, 0o755);
  const failed = await mc.launchJava({ version: '26.3', username: 'Tester', allowDownload: false }, {
    platform: 'darwin', arch: 'arm64', home: macHome, env: {}, mcDir: macMc, javaBin: badJava, earlyCheckMs: 800, tmpDir: path.join(TMP, 'tmp')
  });
  ok(failed.ok === false && /退出|Error/.test(failed.error), '假 Java 立即退出时返回失败：' + String(failed.error).slice(0, 80));
  ok(!!failed.logFile && fs.existsSync(failed.logFile), '失败时仍保留日志文件');

  // 缺文件且禁止下载
  const noDl = await mc.launchJava({ version: '26.4', username: 'Tester', allowDownload: false }, {
    platform: 'darwin', arch: 'arm64', home: macHome, env: {}, mcDir: macMc, earlyCheckMs: 300, tmpDir: path.join(TMP, 'tmp')
  });
  ok(noDl.ok === false && noDl.needDownload === true && noDl.missing.length === 2, '禁止下载时返回缺失文件列表');

  // 通过启动器 / 基岩版启动（用 /bin/echo 验证命令分发）
  const lr = mc.launchLauncher({ kind: 'exe', path: '/bin/echo', name: 'echo' });
  ok(lr.ok === true, 'launchLauncher 可执行');
  const br = mc.launchBedrock({ name: '测试基岩版', launch: { cmd: '/bin/echo', args: ['hi'] } });
  ok(br.ok === true && br.message.indexOf('测试基岩版') >= 0, 'launchBedrock 可执行');
  ok(mc.launchLauncher(null).ok === false && mc.launchBedrock(null).ok === false, '缺少启动器/基岩版时返回失败');

  /* ================= 9. OTA 版本选择与平台资产匹配 ================= */
  section('OTA 检查更新');
  ok(JSON.stringify(ota.parseVersion('game-v0.8.1')) === '[0,8,1]', 'parseVersion 解析 game-v0.8.1');
  ok(JSON.stringify(ota.parseVersion('v0.8')) === '[0,8,0]', 'parseVersion 解析 v0.8');
  ok(ota.parseGameTag('v26.10') === null && ota.parseGameTag('game-v0.7') !== null, '只接受 game-v* 标签，忽略系统版本');
  ok(ota.OTA_REPO === 'xiaobai-win95/win95-linux', 'OTA 指向正确仓库');
  const rels = [
    { tag_name: 'v26.10', draft: false, assets: [{ name: 'win95-ota-26.10-aarch64.tar.gz', browser_download_url: 'https://example.invalid/sys' }] },
    { tag_name: 'game-v0.7', draft: false, assets: [{ name: 'MC.-v0.7-Linux-arm64.tar.gz', browser_download_url: 'https://example.invalid/old', size: 1 }] },
    { tag_name: 'game-v0.8.1', draft: false, body: '修复 OTA', assets: [
      { name: 'MC.-v0.8.1-Linux-arm64.tar.gz', browser_download_url: 'https://example.invalid/la', size: 10 },
      { name: 'MC.-v0.8.1-Linux-x64.tar.gz', browser_download_url: 'https://example.invalid/lx', size: 10 },
      { name: 'MC.-v0.8.1-macOS-arm64.dmg', browser_download_url: 'https://example.invalid/md', size: 10 },
      { name: 'MC.-v0.8.1-macOS-arm64.dmg.blockmap', browser_download_url: 'https://example.invalid/mb', size: 1 },
      { name: 'MC.-v0.8.1-macOS-arm64.zip', browser_download_url: 'https://example.invalid/mz', size: 10 },
      { name: 'MC.-v0.8.1-Windows-x64-.zip', browser_download_url: 'https://example.invalid/wz', size: 10 }
    ] },
    { tag_name: 'game-v0.8', draft: false, assets: [{ name: 'MC.-v0.8-Linux-arm64.tar.gz', browser_download_url: 'https://example.invalid/v08', size: 10 }] },
    { tag_name: 'game-v0.9', draft: true, assets: [] }
  ];
  const picked = ota.pickGameRelease(rels);
  ok(picked && picked.versionText === 'v0.8.1' && picked.release.tag_name === 'game-v0.8.1', '跳过系统版本与草稿，选出最高 game-v*');
  const from07 = ota.checkFromReleases(rels, '0.7.0', 'linux', 'arm64');
  ok(from07.available === true && from07.version === 'v0.8.1' && from07.tag === 'game-v0.8.1', 'v0.7 能发现 v0.8.1 更新');
  ok(from07.assets.length >= 1 && from07.assets[0].name === 'MC.-v0.8.1-Linux-arm64.tar.gz' && from07.matchedAsset === 'MC.-v0.8.1-Linux-arm64.tar.gz', 'Linux ARM64 选中对应安装包');
  const from081 = ota.checkFromReleases(rels, '0.8.1', 'darwin', 'arm64');
  ok(from081.available === false && from081.latestVersion === 'v0.8.1', '同为 v0.8.1 时判定已是最新');
  ok(from081.assets[0].name === 'MC.-v0.8.1-macOS-arm64.dmg' && !/\.blockmap$/.test(from081.assets[0].name), 'macOS 优先 .dmg 并过滤 blockmap');
  const win = ota.checkFromReleases(rels, '0.8.0', 'win32', 'x64');
  ok(win.available === true && win.assets[0].name === 'MC.-v0.8.1-Windows-x64-.zip', 'Windows x64 选中便携 zip');
  const lx = ota.checkFromReleases(rels, '0.8.0', 'linux', 'x64');
  ok(lx.assets[0].name === 'MC.-v0.8.1-Linux-x64.tar.gz', 'Linux x64 选中对应安装包');
  const none = ota.checkFromReleases([{ tag_name: 'v26.10', draft: false, assets: [] }], '0.8.1', 'darwin', 'arm64');
  ok(none.available === false && none.noRelease === true, '没有 game-v* 发布时返回 noRelease');

  /* ================= 汇总 ================= */
  rmrf(TMP);
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常：', e); rmrf(TMP); process.exit(1); });
