/* WebSocket 中继服务器 — 支持 IPv4 / IPv6，可被 Electron 主进程或独立 CLI 复用 */
'use strict';
const http = require('http');
const os = require('os');
const WebSocket = require('./ws-lite'); // 零依赖内置实现，打包后无需 node_modules

function createRelay(logger) {
  const log = logger || function () {};
  let httpServer = null;
  let wss = null;
  let clients = new Map(); // ws -> {id, name, ip, lastSeen}
  let seq = 1;
  let sweepTimer = null;

  // 心跳巡检（v0.7）：每 15 秒发一次协议层 ping（浏览器自动回 pong），
  // 45 秒内没有任何消息/pong 的连接视为僵尸连接并清理
  function startSweep() {
    if (sweepTimer) return;
    sweepTimer = setInterval(function () {
      const now = Date.now();
      clients.forEach(function (c, ws) {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (now - c.lastSeen > 45000) {
          log('心跳超时，清理无响应连接 ' + c.id + ' @ ' + c.ip);
          try { ws.terminate(); } catch (e) {}
          return;
        }
        try { ws.ping(); } catch (e) {}
      });
    }, 15000);
    if (sweepTimer.unref) sweepTimer.unref();
  }

  function broadcast(obj, except) {
    const data = JSON.stringify(obj);
    wss && wss.clients.forEach(function (c) {
      if (c !== except && c.readyState === WebSocket.OPEN) {
        try { c.send(data); } catch (e) {}
      }
    });
  }

  function start(port, bind) {
    return new Promise(function (resolve, reject) {
      if (httpServer) { reject(new Error('服务器已在运行')); return; }
      bind = bind || '::';
      httpServer = http.createServer(function (req, res) {
        const p = String(req.url || '/').split('?')[0];
        if (p === '/ping') {
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('MC龙之崛起 relay OK');
        } else if (p === '/') {
          // 浏览器直接打开根地址时给个可读的提示页（显式 UTF-8，避免中文乱码）
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>MC龙之崛起 · 联机中继</title></head>' +
            '<body style="font-family:system-ui,sans-serif;max-width:640px;margin:48px auto;line-height:1.7">' +
            '<h2>MC龙之崛起 联机中继运行中</h2>' +
            '<p>relay OK。请在另一台电脑的游戏中打开「联机 → 加入房间」，主机地址填本机局域网 IP，端口填 44595。</p>' +
            '<p>若通过整行地址加入，请使用 <code>ws://本机IP:44595</code>。</p></body></html>');
        } else {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('404 Not Found');
        }
      });
      wss = new WebSocket.Server({ server: httpServer });
      wss.on('connection', function (ws, req) {
        const id = 'p' + (seq++);
        const ip = (req.socket.remoteAddress || '').replace('::ffff:', '');
        clients.set(ws, { id: id, name: '侠客', ip: ip, lastSeen: Date.now() });
        log('玩家接入 ' + id + ' @ ' + ip);
        // 发送欢迎（含自己的 id）
        ws.send(JSON.stringify({ t: 'welcome', id: id, peers: peerList() }));
        // 广播新玩家
        broadcast({ t: 'join', id: id, name: '侠客' }, ws);
        ws.on('pong', function () {
          const c = clients.get(ws);
          if (c) c.lastSeen = Date.now();
        });
        ws.on('message', function (raw) {
          const c = clients.get(ws);
          if (c) c.lastSeen = Date.now();
          let msg;
          try { msg = JSON.parse(raw.toString()); } catch (e) { return; }
          if (msg.t === 'ping') {
            // 应用层心跳：只回给发送者，并附带最新在线列表
            try { ws.send(JSON.stringify({ t: 'pong', peers: peerList(), time: Date.now() })); } catch (e) {}
            return;
          }
          if (msg.t === 'pong') return;
          if (msg.t === 'hello') {
            if (c) c.name = String(msg.name || '侠客').slice(0, 12);
            broadcast({ t: 'hello', id: id, name: c ? c.name : '侠客', map: msg.map, x: msg.x, z: msg.z, robe: msg.robe, skin: msg.skin }, ws);
          } else if (msg.t === 'peerlist') {
            ws.send(JSON.stringify({ t: 'peerlist', peers: peerList() }));
          } else {
            // 位置 / 聊天 / 建筑等，透传并附带发送者 id
            msg.id = id;
            broadcast(msg, ws);
          }
        });
        ws.on('close', function () {
          clients.delete(ws);
          log('玩家离开 ' + id);
          broadcast({ t: 'leave', id: id });
        });
        ws.on('error', function () {});
      });
      wss.on('error', function (err) {
        log('服务器错误: ' + err.message);
        try { reject(err); } catch (e) {}
      });
      httpServer.on('error', function (err) {
        log('监听失败: ' + err.message);
        reject(err);
      });
      httpServer.listen(port, bind, function () {
        const addr = httpServer.address();
        const result = { port: addr.port, bind: bind, urls: localURLs(addr.port, bind) };
        startSweep();
        log('中继已启动 ' + JSON.stringify(result));
        resolve(result);
      });
    });
  }

  function peerList() {
    const arr = [];
    clients.forEach(function (c, ws) {
      arr.push({ id: c.id, name: c.name });
    });
    return arr;
  }

  function stop() {
    return new Promise(function (resolve) {
      if (sweepTimer) { clearInterval(sweepTimer); sweepTimer = null; }
      if (wss) { try { wss.close(); } catch (e) {} }
      if (httpServer) {
        httpServer.close(function () { httpServer = null; wss = null; clients.clear(); resolve(); });
      } else resolve();
    });
  }

  function isRunning() { return !!httpServer; }

  return { start, stop, broadcast, isRunning, localURLs: function (p, b) { return localURLs(p, b); } };
}

function localURLs(port, bind) {
  const urls = [];
  const seen = {};
  function add(host, label) {
    if (!host || seen[host]) return;
    seen[host] = true;
    const isV6 = host.indexOf(':') >= 0;
    const u = 'ws://' + (isV6 ? '[' + host + ']' : host) + ':' + port + '  (' + label + ')';
    urls.push(u);
  }
  const ifs = os.networkInterfaces();
  Object.keys(ifs).forEach(function (name) {
    (ifs[name] || []).forEach(function (a) {
      if (a.family === 'IPv4') add(a.address, name + ' IPv4');
      else if (a.family === 'IPv6' && !a.internal) add(a.address, name + ' IPv6');
    });
  });
  if (!bind || bind === '::' || bind === '::1') add('::1', '本机 IPv6');
  if (!bind || bind === '0.0.0.0' || bind === '127.0.0.1') add('127.0.0.1', '本机 IPv4');
  return urls;
}

module.exports = { createRelay, localURLs };
