/* ws-lite — 零依赖的极简 WebSocket 服务器（RFC 6455），只依赖 Node 内置 http/crypto。
   用途：打包后的游戏（app 目录里没有 node_modules）也能正常开房，不再 require('ws')。
   仅实现中继所需：握手、文本/二进制帧、分片重组、ping/pong、close。 */
'use strict';
const crypto = require('crypto');
const EventEmitter = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 2 * 1024 * 1024; // 2MB 上限，防止恶意大包
const OPEN = 1, CLOSING = 2, CLOSED = 3;

function acceptKey(key) {
  return crypto.createHash('sha1').update(key + GUID).digest('base64');
}

function encodeFrame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) {
    head = Buffer.alloc(2);
    head[1] = len;
  } else if (len < 65536) {
    head = Buffer.alloc(4);
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[1] = 127;
    head.writeUInt32BE(Math.floor(len / 0x100000000), 2);
    head.writeUInt32BE(len >>> 0, 6);
  }
  head[0] = 0x80 | (opcode & 0x0f);
  return Buffer.concat([head, payload]);
}

class LiteSocket extends EventEmitter {
  constructor(socket, req) {
    super();
    this.socket = socket;
    this.req = req;
    this.readyState = OPEN;
    this.buf = Buffer.alloc(0);
    this.fragOpcode = 0;
    this.frags = [];
    this.fragLen = 0;
    this.closed = false;
    socket.setNoDelay(true);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._finish());
    socket.on('error', (err) => { this.emit('error', err); this._finish(); });
  }

  _finish() {
    if (this.closed) return;
    this.closed = true;
    this.readyState = CLOSED;
    try { this.socket.destroy(); } catch (e) {}
    this.emit('close');
  }

  _onData(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    while (this.readyState === OPEN) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        const hi = this.buf.readUInt32BE(2), lo = this.buf.readUInt32BE(6);
        len = hi * 0x100000000 + lo;
        off = 10;
      }
      if (len > MAX_PAYLOAD) { this.close(1009, 'too big'); return; }
      let maskKey = null;
      if (masked) {
        if (this.buf.length < off + 4) return;
        maskKey = this.buf.subarray(off, off + 4);
        off += 4;
      }
      if (this.buf.length < off + len) return;
      const payload = Buffer.from(this.buf.subarray(off, off + len));
      this.buf = this.buf.subarray(off + len);
      if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i & 3];

      if (opcode === 0x8) { // close
        this.close(1000);
        return;
      } else if (opcode === 0x9) { // ping
        this._raw(0xA, payload);
      } else if (opcode === 0xA) { // pong
        this.emit('pong', payload);
      } else if (opcode === 0x0 || opcode === 0x1 || opcode === 0x2) {
        if (opcode === 0x0) {
          if (!this.fragOpcode) continue;
          this.fragLen += payload.length;
          if (this.fragLen > MAX_PAYLOAD) { this.close(1009, 'too big'); return; }
          this.frags.push(payload);
          if (fin) {
            const full = Buffer.concat(this.frags);
            const op = this.fragOpcode;
            this.frags = []; this.fragLen = 0; this.fragOpcode = 0;
            this.emit('message', op === 0x2 ? full : full.toString('utf8'), op === 0x2);
          }
        } else if (fin) {
          this.emit('message', opcode === 0x2 ? payload : payload.toString('utf8'), opcode === 0x2);
        } else {
          this.fragOpcode = opcode;
          this.frags = [payload];
          this.fragLen = payload.length;
        }
      }
    }
  }

  _raw(opcode, payload) {
    if (this.closed || this.readyState === CLOSED) return;
    try { if (this.socket.writable) this.socket.write(encodeFrame(opcode, payload)); } catch (e) {}
  }

  send(data, cb) {
    if (this.readyState !== OPEN || this.closed) {
      if (cb) cb(new Error('not open'));
      return;
    }
    const isBin = Buffer.isBuffer(data);
    const buf = isBin ? data : Buffer.from(String(data), 'utf8');
    this._raw(isBin ? 0x2 : 0x1, buf);
    if (cb) cb();
  }

  ping() { this._raw(0x9, Buffer.alloc(0)); }

  close(code, reason) {
    if (this.readyState === CLOSED || this.readyState === CLOSING) return;
    this.readyState = CLOSING;
    const c = Buffer.alloc(2 + (reason ? Buffer.byteLength(reason) : 0));
    c.writeUInt16BE(code || 1000, 0);
    if (reason) c.write(reason, 2, 'utf8');
    this._raw(0x8, c);
    try { this.socket.end(); } catch (e) {}
    // 兜底：对端不回应时强制收尾
    setTimeout(() => this._finish(), 500).unref();
  }

  terminate() { this._finish(); }
}

class WebSocketServer extends EventEmitter {
  constructor(opts) {
    super();
    this.clients = new Set();
    this._server = opts && opts.server;
    this._onUpgrade = (req, socket, head) => this._handleUpgrade(req, socket, head);
    if (this._server) this._server.on('upgrade', this._onUpgrade);
  }

  _handleUpgrade(req, socket, head) {
    const key = req.headers['sec-websocket-key'];
    const upgrade = String(req.headers.upgrade || '').toLowerCase();
    if (upgrade !== 'websocket' || !key) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      'Sec-WebSocket-Accept: ' + acceptKey(key)
    ];
    socket.write(headers.join('\r\n') + '\r\n\r\n');
    const ws = new LiteSocket(socket, req);
    if (head && head.length) ws._onData(head);
    this.clients.add(ws);
    ws.on('close', () => { this.clients.delete(ws); });
    this.emit('connection', ws, req);
  }

  close(cb) {
    if (this._server) this._server.removeListener('upgrade', this._onUpgrade);
    this.clients.forEach((ws) => { try { ws.terminate(); } catch (e) {} });
    this.clients.clear();
    if (cb) cb();
  }
}

module.exports = { Server: WebSocketServer, OPEN, CLOSED, CLOSING };
