/* 联机客户端：上帝视角无小人，联机同步聊天、建造/拆除操作与状态
   v0.8：应用层心跳保活（10 秒 ping / 30 秒无响应判死）+ 断线指数退避自动重连 */
(function (global) {
  'use strict';
  const U = global.MCU;

  const HEARTBEAT_MS = 10000;         // 每 10 秒发一次应用层心跳
  const HEARTBEAT_TIMEOUT_MS = 30000; // 30 秒收不到任何服务器消息即判定假死
  const RETRY_MIN_MS = 1000;          // 重连首次等待 1 秒，之后翻倍
  const RETRY_MAX_MS = 8000;          // 重连间隔上限 8 秒

  function Net(game) {
    this.game = game;
    this.ws = null;
    this.id = null;
    this.peers = {};        // id -> {id, name, map, lastSeen}
    this.connected = false;
    this.isHost = false;
    this.name = '侠客';
    this.lastSend = 0;
    // v0.7：心跳与断线自动重连
    this.reconnecting = false;   // 是否正在自动重连（UI 显示「重连中…」）
    this._want = null;           // 最近一次手动连接参数 {host, port, name, isHost}
    this._everConnected = false; // 本轮连接是否成功过（区分首次连接与重连）
    this._manualClose = false;
    this._hbTimer = null;
    this._retryTimer = null;
    this._retryCount = 0;
    this._lastRecvAt = 0;
  }

  // 解析用户输入的地址：支持 192.168.1.5、host:44595、ws://...、[IPv6]:port、IPv6 区域 ID
  function parseAddress(input, fallbackPort) {
    let s = String(input || '').trim();
    if (!s) return { host: '127.0.0.1', port: fallbackPort || 44595 };
    // 兼容 ws://、wss://、http(s):// 以及 //host:port 这类写法，再截掉路径
    s = s.replace(/^(?:wss?|https?):\/\//i, '').replace(/^\/+/, '').replace(/\/.*$/, '').trim();
    let host = s, port = fallbackPort || 44595;
    if (s[0] === '[') {
      const close = s.indexOf(']');
      if (close > 0) {
        host = s.slice(0, close + 1);
        const rest = s.slice(close + 1).replace(/^:/, '');
        if (rest) port = parseInt(rest, 10) || port;
        return { host: host, port: port };
      }
    }
    const firstColon = s.indexOf(':');
    const lastColon = s.lastIndexOf(':');
    if (firstColon > 0 && firstColon === lastColon) {
      host = s.slice(0, firstColon);
      const p = parseInt(s.slice(firstColon + 1), 10);
      if (p > 0 && p <= 65535) port = p;
    } else if (firstColon > 0 && firstColon !== lastColon) {
      // 裸 IPv6：加方括号，保留 %25 / %zone
      host = '[' + s + ']';
    }
    return { host: host, port: port };
  }
  function wsURL(addr) {
    const h = String(addr.host || '').trim();
    const bracketed = h[0] === '[' || (h.match(/:/g) || []).length > 0;
    return 'ws://' + (bracketed && h[0] !== '[' ? '[' + h + ']' : h) + ':' + addr.port;
  }
  function candidates(addr) {
    const out = [], seen = {};
    function add(host, port) {
      const key = host + ':' + port;
      if (seen[key]) return;
      seen[key] = true; out.push({ host: host, port: port });
    }
    add(addr.host, addr.port);
    const bare = String(addr.host).replace(/^\[|\]$/g, '').replace(/%25/g, '%');
    if (/^(localhost|127\.0\.0\.1|::1)$/i.test(bare)) {
      add('127.0.0.1', addr.port); add('localhost', addr.port); add('[::1]', addr.port);
    } else if (/^\d+\.\d+\.\d+\.\d+$/.test(bare)) {
      // 同一台机器输入自己的 IP 时，也尝试本机回环
      add('127.0.0.1', addr.port); add('localhost', addr.port);
    }
    return out;
  }
  // 第 attempt 次重连的等待毫秒数：1s → 2s → 4s → 8s 封顶
  function retryDelay(attempt) {
    const n = Math.max(0, attempt | 0);
    return Math.min(RETRY_MAX_MS, RETRY_MIN_MS * Math.pow(2, n));
  }

  // 手动发起连接：重置重连状态并记住参数，之后断线会按这些参数自动重连
  Net.prototype.connect = function (host, port, name, isHost) {
    this._manualClose = false;
    this.reconnecting = false;
    this._everConnected = false;
    this._retryCount = 0;
    this._clearTimers();
    this._closeSocket();
    this.name = String(name || '侠客').slice(0, 12) || '侠客';
    this.isHost = !!isHost;
    this._want = { host: host, port: port, name: this.name, isHost: this.isHost };
    this._dial();
  };

  // 真正发起一轮连接（依次尝试多个候选地址）；首次连接与自动重连共用
  Net.prototype._dial = function () {
    const self = this;
    const want = this._want;
    if (!want) return;
    const addr = parseAddress(want.host, want.port);
    this.lastError = '';
    const list = candidates(addr);
    const report = function (msg) {
      self.lastError = msg;
      self.game.log('联机诊断：' + msg, 'warn');
      if (self.game.ui && self.game.ui.netError) self.game.ui.netError(msg);
      U.toast(msg, 'warn');
    };
    if (!this.reconnecting) U.toast('正在连接 ' + wsURL(addr) + ' …');
    // 代际编号：只有当前这一轮连接尝试的 socket 事件才生效，旧连接/超时后的迟到事件全部忽略
    const gen = (this._gen = (this._gen || 0) + 1);
    const perTry = this.reconnecting ? 1500 : 2800; // 重连时缩短单候选超时，尽快进入下一轮
    let idx = 0, timer = null;
    function tryNext() {
      if (gen !== self._gen) return;
      if (idx >= list.length) {
        if (self.reconnecting) {
          // 自动重连失败：不弹 toast 刷屏，按退避间隔继续下一轮
          self._scheduleRetry();
        } else {
          self._want = null;
          report(self.game.netHint || '连接失败：请确认房主已开启房间、IP/端口正确、防火墙放行 44595 端口');
        }
        return;
      }
      const a = list[idx++];
      const url = wsURL(a);
      let ws;
      try { ws = new WebSocket(url); } catch (e) { tryNext(); return; }
      self.ws = ws;
      let settled = false;
      timer = setTimeout(function () {
        if (gen !== self._gen || settled) return;
        settled = true;
        if (self.ws === ws) self.ws = null;
        try { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; ws.close(); } catch (e) {}
        tryNext();
      }, perTry);
      ws.onopen = function () {
        if (gen !== self._gen || settled) return;
        settled = true; if (timer) clearTimeout(timer);
        const reconnected = self._everConnected;
        self._everConnected = true;
        self.connected = true;
        self.reconnecting = false;
        self._retryCount = 0;
        self._lastRecvAt = Date.now();
        self._startHeartbeat(gen, ws);
        self.game.onNetworkChange(true, reconnected);
        U.toast(reconnected ? '已重新连接 ' + url + '，江湖再会！' : '已连接 ' + url + '，江湖相逢！', 'good');
        self.hello();
        if (self.game.ui) self.game.ui.updateStats();
      };
      ws.onmessage = function (ev) {
        if (gen !== self._gen || self.ws !== ws) return;
        self._lastRecvAt = Date.now();
        let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        self.onMessage(m);
      };
      ws.onerror = function () { /* 交给 onclose / 超时统一处理，避免重复提示 */ };
      ws.onclose = function () {
        if (gen !== self._gen) return;
        if (!settled) {
          // 这个候选地址连不上：换下一个候选
          settled = true; if (timer) clearTimeout(timer);
          if (self.ws === ws) self.ws = null;
          tryNext();
          return;
        }
        if (self.ws !== ws) return;
        self.ws = null;
        self._afterDisconnect();
      };
    }
    tryNext();
  };

  Net.prototype._startHeartbeat = function (gen, ws) {
    const self = this;
    this._stopHeartbeat();
    this._hbTimer = setInterval(function () {
      if (gen !== self._gen || self.ws !== ws || !self.connected) return;
      if (Date.now() - self._lastRecvAt > HEARTBEAT_TIMEOUT_MS) {
        // 30 秒没有任何服务器消息：判定连接假死，主动断开并进入自动重连
        self.game.log('心跳超时：联机服务器无响应，尝试重新连接…', 'warn');
        try { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; ws.close(); } catch (e) {}
        if (self.ws === ws) self.ws = null;
        self._afterDisconnect();
        return;
      }
      self.send({ t: 'ping' });
    }, HEARTBEAT_MS);
  };
  Net.prototype._stopHeartbeat = function () {
    if (this._hbTimer) { clearInterval(this._hbTimer); this._hbTimer = null; }
  };
  Net.prototype._clearTimers = function () {
    this._stopHeartbeat();
    if (this._retryTimer) { clearTimeout(this._retryTimer); this._retryTimer = null; }
  };
  Net.prototype._closeSocket = function () {
    this._gen = (this._gen || 0) + 1; // 作废尚未完成的候选重试/超时回调
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; ws.close(); } catch (e) {}
    }
  };

  // 连接断开后的收尾：未手动断开且有连接参数时进入自动重连
  Net.prototype._afterDisconnect = function () {
    this._stopHeartbeat();
    const wasConnected = this.connected;
    this.connected = false;
    this.id = null;
    this.clearPeers();
    if (this._manualClose) {
      this._manualClose = false;
      this.reconnecting = false;
      this.game.onNetworkChange(false);
      if (this.game.ui) this.game.ui.updateStats();
      return;
    }
    if (!this._want) {
      this.reconnecting = false;
      this.game.onNetworkChange(false);
      if (this.game.ui) this.game.ui.updateStats();
      return;
    }
    // 进入自动重连：先置 reconnecting 再回调，让日志/界面显示「正在自动重连…」
    this.reconnecting = true;
    this.game.onNetworkChange(false);
    if (wasConnected) U.toast('与主机断开连接，正在自动重连…', 'warn');
    if (this.game.ui) this.game.ui.updateStats();
    this._scheduleRetry();
  };

  // 安排下一次重连（指数退避 1s → 2s → 4s → 8s 封顶，永不放弃，直到手动断开或连上）
  Net.prototype._scheduleRetry = function () {
    const self = this;
    if (this._retryTimer) { clearTimeout(this._retryTimer); this._retryTimer = null; }
    if (!this._want || this._manualClose) return;
    const attempt = this._retryCount || 0;
    const delay = retryDelay(attempt);
    this._retryCount = attempt + 1;
    // 日志不刷屏：首次以及之后每 5 次记录一条
    if (attempt === 0 || attempt % 5 === 0) {
      this.game.log('正在自动重连联机服务器（' + Math.round(delay / 1000) + ' 秒后重试）…', 'info');
    }
    if (this.game.ui) this.game.ui.updateStats();
    this._retryTimer = setTimeout(function () {
      self._retryTimer = null;
      if (self._manualClose || !self._want) return;
      self._dial();
    }, delay);
  };

  Net.prototype.hello = function () {
    if (!this.connected) return;
    this.send({ t: 'hello', name: this.name, map: this.game.currentMapId });
  };

  Net.prototype.send = function (obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try { this.ws.send(JSON.stringify(obj)); } catch (e) {}
    }
  };

  Net.prototype.onMessage = function (m) {
    const g = this.game;
    this._lastRecvAt = Date.now();
    switch (m.t) {
      case 'pong':
        // 心跳应答：顺带用最新在线列表刷新同伴
        (m.peers || []).forEach(p => this._syncPeer(p));
        break;
      case 'welcome':
        this.id = m.id;
        (m.peers || []).forEach(p => this._syncPeer(p));
        if (this.game.ui && this.game.ui.renderNetPeers) this.game.ui.renderNetPeers();
        break;
      case 'join':
        this._syncPeer(m);
        g.log((m.name || '侠客') + ' 进入了房间', 'info');
        break;
      case 'hello':
        this._syncPeer(m);
        // 房主把当前城镇状态同步给新加入者
        if (this.isHost) this.send({ t: 'state', data: g.exportState() });
        break;
      case 'peerlist':
        (m.peers || []).forEach(p => this._syncPeer(p));
        break;
      case 'chat':
        g.onPeerChat(m.name || (this.peers[m.id] && this.peers[m.id].name) || '侠客', m.text);
        break;
      case 'op':
        g.onPeerOp(m);
        break;
      case 'trade':
      case 'trade:accept':
        if (g.onPeerTrade) g.onPeerTrade(m);
        break;
      case 'state':
        if (!this.isHost && m.data) g.importState(m.data);
        break;
      // v0.8：互访参观与协助建造
      case 'visit:request':
        if (g.onVisitRequest) g.onVisitRequest(m.name || (this.peers[m.id] && this.peers[m.id].name) || '访客', m.id);
        break;
      case 'visit:state':
        if (g.onVisitState) g.onVisitState(m);
        break;
      case 'help:request':
        if (g.onHelpRequest) g.onHelpRequest(m.name || (this.peers[m.id] && this.peers[m.id].name) || '访客', m.id);
        break;
      case 'help:accept':
      case 'help:deny':
      case 'help:revoke':
        if (g.onHelpAnswer) g.onHelpAnswer(m);
        break;
      case 'leave':
        if (this.peers[m.id]) g.log((this.peers[m.id].name || '侠客') + ' 离开了房间', 'info');
        delete this.peers[m.id];
        g.ui && g.ui.updateStats();
        break;
    }
  };

  Net.prototype._syncPeer = function (p) {
    if (!p || !p.id || p.id === this.id) return;
    let peer = this.peers[p.id];
    if (!peer) {
      peer = this.peers[p.id] = { id: p.id, name: p.name || '侠客', map: p.map, lastSeen: Date.now() };
      this.game.ui && this.game.ui.updateStats();
    }
    if (p.name) peer.name = p.name;
    if (p.map) peer.map = p.map;
    peer.lastSeen = Date.now();
  };

  Net.prototype.clearPeers = function () { this.peers = {}; };

  Net.prototype.update = function (dt) {
    const self = this;
    const now = Date.now();
    Object.keys(this.peers).forEach(function (id) {
      if (now - self.peers[id].lastSeen > 45000) {
        delete self.peers[id];
        self.game.ui && self.game.ui.updateStats();
      }
    });
  };

  Net.prototype.sendChat = function (text) {
    this.send({ t: 'chat', name: this.name, text: String(text).slice(0, 120) });
  };
  Net.prototype.sendOp = function (op) {
    if (!this.connected) return;
    this.send(Object.assign({ t: 'op' }, op));
  };

  Net.prototype.peersCount = function () { return Object.keys(this.peers).length + (this.connected ? 1 : 0); };

  // 手动断开：清空连接参数与全部定时器，不会再自动重连
  Net.prototype.disconnect = function () {
    this._manualClose = true;
    this.reconnecting = false;
    this._want = null;
    this._everConnected = false;
    this._retryCount = 0;
    this._clearTimers();
    this._closeSocket();
    this.connected = false;
    this.clearPeers();
    this.id = null;
    if (this.game.ui) this.game.ui.updateStats();
  };

  global.MCNet = Net;
  global.MCNetUtil = {
    parseAddress: parseAddress, wsURL: wsURL, candidates: candidates, retryDelay: retryDelay,
    HEARTBEAT_MS: HEARTBEAT_MS, HEARTBEAT_TIMEOUT_MS: HEARTBEAT_TIMEOUT_MS,
    RETRY_MIN_MS: RETRY_MIN_MS, RETRY_MAX_MS: RETRY_MAX_MS
  };
})(window);
