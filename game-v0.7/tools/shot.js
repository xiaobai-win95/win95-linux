/* 截图/验证工具：用本机 Chrome（无头 + SwiftShader WebGL）真实渲染游戏并截图、执行脚本、收集报错
   用法：node tools/shot.js out.png [--eval "js"] [--wait 800] [--w 1440] [--h 900] [--url "index.html?dev=1"] */
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('../node_modules/ws');

const args = process.argv.slice(2);
const out = args[0] || '/tmp/shot.png';
function opt(name, def) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] != null ? args[i + 1] : def;
}
const evalJs = opt('eval', '');
const waitMs = parseInt(opt('wait', '800'), 10);
const W = parseInt(opt('w', '1440'), 10);
const H = parseInt(opt('h', '900'), 10);
const urlArg = opt('url', 'index.html?dev=1');
const root = path.join(__dirname, '..');
const pageUrl = urlArg.startsWith('http') ? urlArg : ('file://' + path.join(root, urlArg));

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9300 + Math.floor(Math.random() * 300);
const profile = '/tmp/mc-chrome-' + process.pid;
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader', '--hide-scrollbars', '--allow-file-access-from-files',
  '--disable-dev-shm-usage', '--mute-audio', '--remote-debugging-port=' + PORT,
  '--user-data-dir=' + profile, '--window-size=' + W + ',' + H, 'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe'] });
let chromeErr = '';
chrome.stderr.on('data', d => { chromeErr += d.toString(); });

function getJSON(u) {
  return new Promise((res, rej) => {
    http.get(u, r => {
      let s = ''; r.on('data', d => s += d); r.on('end', () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } });
    }).on('error', rej);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  let target = null;
  for (let i = 0; i < 80; i++) {
    try {
      const list = await getJSON('http://127.0.0.1:' + PORT + '/json/list');
      target = list.find(t => t.type === 'page');
      if (target) break;
    } catch (e) {}
    await sleep(150);
  }
  if (!target) { console.error('Chrome 启动失败\n' + chromeErr.slice(-800)); chrome.kill(); process.exit(1); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const logs = [];
  function send(method, params) {
    return new Promise((res, rej) => {
      const mid = ++id;
      pending.set(mid, { res, rej });
      ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
    });
  }
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      if (m.error) p.rej(new Error(JSON.stringify(m.error))); else p.res(m.result);
      return;
    }
    if (m.method === 'Runtime.consoleAPICalled') {
      const txt = (m.params.args || []).map(a => a.value != null ? String(a.value) : (a.description || '')).join(' ');
      logs.push('[console.' + m.params.type + '] ' + txt);
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      logs.push('[EXCEPTION] ' + (d.exception && d.exception.description || d.text) + ' @' + (d.url || '') + ':' + d.lineNumber);
    } else if (m.method === 'Log.entryAdded') {
      const e = m.params.entry;
      if (e.level === 'error' || e.level === 'warning') logs.push('[log.' + e.level + '] ' + e.text + ' ' + (e.url || ''));
    }
  });
  await new Promise(res => ws.on('open', res));
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  await send('Page.navigate', { url: pageUrl });
  // 等待就绪
  const t0 = Date.now();
  let ready = false;
  while (Date.now() - t0 < 20000) {
    try {
      const r = await send('Runtime.evaluate', { expression: 'window.__MC_READY === true', returnByValue: true });
      if (r.result && r.result.value === true) { ready = true; break; }
    } catch (e) {}
    await sleep(250);
  }
  await sleep(waitMs);
  if (evalJs) {
    const r = await send('Runtime.evaluate', { expression: evalJs, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) logs.push('[eval EXCEPTION] ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    else if (r.result && r.result.value !== undefined) console.log('EVAL:', typeof r.result.value === 'string' ? r.result.value : JSON.stringify(r.result.value));
    await sleep(600);
  }
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log('READY=' + ready + ' screenshot=' + out);
  const errs = logs.filter(l => /EXCEPTION|console\.error|log\.error/.test(l));
  console.log('--- logs (' + logs.length + ') ---');
  logs.slice(0, 60).forEach(l => console.log(l));
  if (errs.length) console.log('ERRORS: ' + errs.length);
  ws.close();
  chrome.kill('SIGKILL');
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  process.exit(0);
})().catch(e => { console.error(e); try { chrome.kill('SIGKILL'); } catch (x) {} process.exit(1); });
