/* MC龙之崛起 v0.7 — Electron 主进程：单独窗口内运行游戏，内置联机中继与 OTA */
'use strict';
const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const path = require('path');
const https = require('https');
const fs = require('fs');
const os = require('os');
const { createRelay } = require('./server/relay');
const mc = require('./src/mc-detect');

let win = null;
const relay = createRelay(function (s) { console.log('[MC龙之崛起] ' + s); });

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 780, minWidth: 900, minHeight: 600,
    title: 'MC龙之崛起 v0.7',
    backgroundColor: '#0c0a08',
    icon: path.join(__dirname, 'assets', 'icons', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  });
  // 精简菜单：默认菜单会拦截 F5 等，这里给一个干净的菜单
  const template = [
    { label: '游戏', submenu: [
      { label: '游戏菜单', accelerator: 'CmdOrCtrl+M', click: () => win.webContents.send('menu:open') },
      { label: '打开 Minecraft', click: () => win.webContents.send('menu:mc') },
      { label: '暂停 / 继续', accelerator: 'CmdOrCtrl+P', click: () => win.webContents.send('menu:pause') },
      { label: '重新载入', accelerator: 'CmdOrCtrl+R', click: () => win.reload() },
      { type: 'separator' },
      { label: '全屏切换', accelerator: 'F11', click: () => win.setFullScreen(!win.isFullScreen()) },
      { type: 'separator' },
      { role: 'quit', label: '退出' }
    ]},
    { label: '帮助', submenu: [
      { label: '检查更新（OTA）', click: () => win.webContents.send('menu:ota') },
      { label: '关于 MC龙之崛起', click: () => win.webContents.send('menu:about') }
    ]}
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  win.loadFile(path.join(__dirname, 'index.html'));
  // 外链用系统浏览器打开
  win.webContents.setWindowOpenHandler(function (d) { shell.openExternal(d.url); return { action: 'deny' }; });
  win.on('closed', function () { win = null; });
}

app.whenReady().then(function () {
  createWindow();
  app.on('activate', function () { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', function () {
  if (relay.isRunning()) relay.stop();
  if (process.platform !== 'darwin') app.quit();
});
app.on('before-quit', function () { if (relay.isRunning()) relay.stop(); });

ipcMain.handle('host:start', async function (e, port, bind) {
  const p = parseInt(port, 10) || 44595;
  const tries = [bind || '::'];
  if (!bind || bind === '::') tries.push('0.0.0.0');
  let last;
  for (const b of tries) {
    try {
      const r = await relay.start(p, b);
      return { ok: true, port: r.port, bind: r.bind, urls: r.urls };
    } catch (err) { last = err; }
  }
  return { ok: false, error: (last && last.message) || '未知错误' };
});
ipcMain.handle('host:stop', async function () {
  await relay.stop();
  return { ok: true };
});
ipcMain.handle('host:status', async function () {
  return { running: relay.isRunning() };
});
ipcMain.handle('sys:platform', async function () { return process.platform; });

/* ---------- 打开 Minecraft（v0.7）：检测本机 Minecraft 并按玩家选择的版本启动 ---------- */
function mcMinimize() {
  if (win && !win.isDestroyed()) { try { win.minimize(); } catch (e) { /* 忽略 */ } }
}
ipcMain.handle('mc:detect', async function () {
  try { return mc.detectAll(); } catch (err) { return { error: err.message || String(err) }; }
});
ipcMain.handle('mc:launch', async function (e, req) {
  req = req || {};
  try {
    let result;
    if (req.edition === 'bedrock') {
      const b = mc.detectBedrock();
      const inst = b.installs.find(function (i) { return i.id === req.installId; }) || b.installs[0];
      if (!inst) return { ok: false, error: b.hint || '未检测到可用的基岩版' };
      result = mc.launchBedrock(inst);
    } else if (req.mode === 'launcher') {
      const info = mc.detectAll();
      if (!info.java.launcher) return { ok: false, error: info.java.hint || '未检测到 Minecraft 启动器' };
      result = mc.launchLauncher(info.java.launcher);
    } else {
      result = await mc.launchJava({
        version: req.version,
        username: req.username,
        allowDownload: req.allowDownload !== false,
        onProgress: function (p) {
          if (win && !win.isDestroyed()) win.webContents.send('mc:progress', p);
        }
      });
    }
    if (result && result.ok) mcMinimize();
    return result;
  } catch (err) { return { ok: false, error: err.message || String(err) }; }
});
ipcMain.handle('mc:open-folder', async function (e, which) {
  try {
    const info = mc.detectAll();
    let dir = info.java.gameDir;
    if (which === 'versions') dir = path.join(info.java.gameDir, 'versions');
    if (which === 'bedrock') dir = (info.bedrock.installs[0] && info.bedrock.installs[0].path) || '';
    if (!dir || !fs.existsSync(dir)) return { ok: false, error: '目录不存在：' + (dir || '未检测到') };
    const err = await shell.openPath(dir);
    return err ? { ok: false, error: err } : { ok: true };
  } catch (err) { return { ok: false, error: err.message || String(err) }; }
});
ipcMain.handle('mc:open-site', async function () {
  try {
    await shell.openExternal('https://www.minecraft.net/download');
    return { ok: true };
  } catch (err) { return { ok: false, error: err.message || String(err) }; }
});


/* OTA：自动从 GitHub Releases 检查新版本并下载到「下载」目录。
   仓库目前尚无发布，接口返回 noRelease，不会报错或打断游戏。 */
const OTA_REPO = 'xiaobai-win95/mc-dragon-rising';
function httpsJSON(url, redirects) {
  redirects = redirects || 0;
  return new Promise(function (resolve, reject) {
    if (redirects > 5) { reject(new Error('重定向次数过多')); return; }
    https.get(url, { headers: { 'User-Agent': 'MC-Dragon-Rising-OTA', 'Accept': 'application/vnd.github+json' } }, function (res) {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume(); httpsJSON(res.headers.location, redirects + 1).then(resolve, reject); return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', function (d) { body += d; });
      res.on('end', function () {
        if (res.statusCode === 404) { resolve({ __noRelease: true }); return; }
        if (res.statusCode !== 200) { reject(new Error('GitHub 返回 ' + res.statusCode)); return; }
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}
ipcMain.handle('ota:check', async function () {
  try {
    const j = await httpsJSON('https://api.github.com/repos/' + OTA_REPO + '/releases/latest');
    if (j.__noRelease || !j.tag_name) return { available: false, noRelease: true };
    const current = (require('./package.json').version || '0.0.0').replace(/^v/, '').split('.').map(Number);
    const latest = String(j.tag_name).replace(/^v/, '').split('.').map(Number);
    let newer = false;
    for (let i = 0; i < 3; i++) if ((latest[i] || 0) > (current[i] || 0)) { newer = true; break; }
    return {
      available: newer, version: j.tag_name, notes: j.body || '',
      assets: (j.assets || []).map(function (a) { return { name: a.name, url: a.browser_download_url, size: a.size }; })
    };
  } catch (err) { return { available: false, error: err.message }; }
});
ipcMain.handle('ota:download', async function (e, url, name) {
  try {
    if (!/^https:\/\//i.test(String(url))) return { ok: false, error: '下载地址无效' };
    const safe = String(name || 'mc-update').replace(/[^\w\u4e00-\u9fa5.\-]/g, '_');
    const target = path.join(app.getPath('downloads'), safe);
    await new Promise(function (resolve, reject) {
      const go = function (u, n) {
        if (n > 5) { reject(new Error('重定向次数过多')); return; }
        https.get(u, { headers: { 'User-Agent': 'MC-Dragon-Rising-OTA' } }, function (res) {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume(); go(res.headers.location, n + 1); return;
          }
          if (res.statusCode !== 200) { res.resume(); reject(new Error('HTTP ' + res.statusCode)); return; }
          const f = fs.createWriteStream(target);
          res.pipe(f);
          f.on('finish', function () { f.close(resolve); });
          f.on('error', reject);
        }).on('error', reject);
      };
      go(url, 0);
    });
    return { ok: true, path: target };
  } catch (err) { return { ok: false, error: err.message }; }
});
