/* 纯逻辑自检（v0.7）：地图/地形/建筑/目标/需求/任务/解锁/联机地址与心跳重连参数（不依赖 WebGL） */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; } else { fail++; console.error('  ✗ ' + msg); } }

// 轻量 THREE mock：脚本顶层只用到材质/几何构造；支持 Group/Mesh/几何体，便于真正跑一遍建筑建模
const fakeMat = function () { return {}; };
function fakeGeo() {
  return {
    attributes: { uv: { count: 24, setXY() {}, getX() { return 0; }, getY() { return 0; }, setX() {}, setY() {} } },
    setAttribute() {}, computeVertexNormals() {}, setIndex() {}, dispose() {}
  };
}
function fakeObj() {
  return {
    position: { x: 0, y: 0, z: 0, set(a, b, c) { this.x = a; this.y = b; this.z = c; } },
    rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1, set(a, b, c) { this.x = a; this.y = b; this.z = c; }, setScalar(v) { this.x = this.y = this.z = v; } },
    children: [], userData: {}, castShadow: false, receiveShadow: false, isMesh: false,
    add(c) { this.children.push(c); return this; },
    traverse(fn) { fn(this); this.children.forEach(c => (c && c.traverse ? c.traverse(fn) : fn(c))); }
  };
}
const THREE = {
  MeshLambertMaterial: fakeMat, MeshBasicMaterial: fakeMat,
  Mesh: function (geo, mat) { const o = fakeObj(); o.geometry = geo; o.material = mat; o.isMesh = true; return o; },
  Group: function () { return fakeObj(); },
  Color: function () {},
  CylinderGeometry: fakeGeo, BoxGeometry: fakeGeo, ConeGeometry: fakeGeo, SphereGeometry: fakeGeo,
  PlaneGeometry: fakeGeo, CircleGeometry: fakeGeo, TorusGeometry: fakeGeo, DodecahedronGeometry: fakeGeo,
  BufferGeometry: function () { return fakeGeo(); }, Float32BufferAttribute: function () {},
  Vector3: function () { return { set: function () {} }; }, Vector2: function () { return {}; }, Raycaster: function () { return {}; }
};
const fakeTexMat = { isMaterial: true };
const sandbox = { window: {}, document: { createElement: () => ({ getContext: () => ({}) }), getElementById: () => null }, console, THREE };
sandbox.window.THREE = THREE;
sandbox.window.MCTex = {
  mat: () => fakeTexMat, plantMat: () => fakeTexMat, plasterMat: () => fakeTexMat,
  roofMat: () => fakeTexMat, latticeMat: () => fakeTexMat, plaqueMat: () => fakeTexMat,
  bannerMat: () => fakeTexMat
};
sandbox.self = sandbox.window;
vm.createContext(sandbox);
const jsDir = path.join(__dirname, '..', 'src', 'js');
['util.js', 'maps.js', 'buildings.js', 'quests.js', 'goals.js', 'needs.js', 'network.js'].forEach(f => {
  const code = fs.readFileSync(path.join(jsDir, f), 'utf8');
  try { vm.runInContext(code, sandbox, { filename: f }); }
  catch (e) { if (!/THREE is not defined/.test(e.message)) console.error('加载 ' + f + ' 出错: ' + e.message); }
});
const Maps = sandbox.window.MCMaps;
const B = sandbox.window.MCBuildings;
const Q = sandbox.window.MCQuests;
const G = sandbox.window.MCGoals;
const N = sandbox.window.MCNeeds;
const NetUtil = sandbox.window.MCNetUtil;

console.log('== 地图数据 ==');
ok(Maps.all.length === 4, '应有 4 张地图');
ok(Maps.get('jiangnan').cost === 0, '起始图免费');
ok(Maps.PORTAL_COST === 750, '传送门统一价 750 两');
ok(Maps.SIZE === 160, '世界尺寸 160×160');
const costs = Maps.all.map(m => m.cost);
ok(costs[1] === 750 && costs[2] === 750 && costs[3] === 750, '解锁价均为 750');
Maps.all.forEach(m => {
  ok(m.portals.length > 0, m.name + ' 至少有传送门');
  m.portals.forEach(p => ok(!!Maps.get(p.to) && Maps.get(p.to).id === p.to, '传送目标有效: ' + p.to));
  ok(!!m.view && typeof m.view.dist === 'number', m.name + ' 有默认机位');
});
ok(Maps.all.every(m => m.portals.some(p => p.to !== m.id)), '每张图都能通向别处');

console.log('== 地形（高度起伏 / 自然河流） ==');
Maps.all.forEach(m => {
  const t = Maps.terrain(m.id);
  ok(typeof t.heightAt === 'function' && typeof t.isWater === 'function', m.name + ' 地形函数齐全');
  let min = 99, max = -99;
  for (let z = -70; z <= 70; z += 5) for (let x = -70; x <= 70; x += 5) {
    const h = t.heightAt(x, z); if (h < min) min = h; if (h > max) max = h;
  }
  ok(max - min > 2.0, m.name + ' 地形有高度起伏（落差 ' + (max - min).toFixed(2) + '）');
  const rc0 = t.riverCenter(0), rc20 = t.riverCenter(20), rc40 = t.riverCenter(40);
  ok(Math.abs(rc20 - rc0) + Math.abs(rc40 - rc20) > 0.8, m.name + ' 河道蜿蜒');
  ok(t.isWater(rc0, 0), m.name + ' 河心为水面');
  ok(!t.isWater(rc0 + t.riverHalfWidth(0) + 14, 0), m.name + ' 河岸外为陆地');
  ok(t.heightAt(rc0, 0) < t.waterLevel, m.name + ' 河床低于水面');
});

console.log('== 建筑数据 ==');
ok(B.DEFS.length === 26, '应有 26 种建筑/设施，实际 ' + B.DEFS.length);
const ids = B.DEFS.map(d => d.id);
ok(new Set(ids).size === ids.length, '建筑 id 不重复');
['road', 'bridge', 'farm', 'house', 'pavilion', 'teahouse', 'mill', 'shop', 'garden', 'clinic', 'bank', 'park', 'attic', 'gate']
  .forEach(id => ok(ids.indexOf(id) >= 0, '包含 ' + id));
B.DEFS.forEach(d => {
  ok(d.cost > 0 && typeof d.silver === 'number' && d.silver >= 0, d.name + ' 造价/产出有效');
  ok(d.w > 0 && d.d > 0, d.name + ' 占地有效');
  ok(!!d.icon && !!d.desc, d.name + ' 有图标与说明');
  if (!d.tile) ok(!!d.sign, d.name + ' 有匾额文字');
});
ok(B.get('attic').cost === 1600, '阁楼造价 1600 两');
ok(B.get('road').tile && B.get('bridge').tile, '道路与桥梁为单格 tile');
ok(B.get('mill').silver > 0 && B.get('teahouse').silver > 0, '磨坊/茶馆有产出');

console.log('== 建筑经济 ==');
const farms = [{ type: 'farm' }, { type: 'farm' }, { type: 'teahouse' }];
const income = farms.reduce((s, b) => s + (B.get(b.type).silver || 0), 0);
ok(Math.abs(income - 4.0) < 1e-9, '两农田一茶馆产出 = 4.0，实际 ' + income);
const houses = [{ type: 'house' }, { type: 'house' }];
const pop = houses.reduce((s, b) => s + (B.get(b.type).pop || 0), 0);
ok(pop === 8, '两民居人口 = 8');

console.log('== 突发任务 ==');
ok(Q && Q.TEMPLATES.length >= 12, '任务模板充足，实际 ' + (Q ? Q.TEMPLATES.length : 0));
ok(new Set(Q.TEMPLATES.map(t => t.id)).size === Q.TEMPLATES.length, '任务 id 不重复');
Q.TEMPLATES.forEach(t => {
  ok(!!t.title && !!t.desc && t.need > 0 && t.reward > 0 && t.time > 0 && t.weight > 0, '任务「' + t.title + '」字段有效');
});
const fakeGame = { silver: 300, totalPop: function () { return 12; }, totalIncome: function () { return 4.5; }, unlocked: { jiangnan: true } };
const qBuild = Q.make(Q.get('build_house'), fakeGame);
ok(qBuild.kind === 'build' && qBuild.type === 'house' && qBuild.need === 2 && qBuild.progress === 0 && qBuild.remain === Q.get('build_house').time, '营造任务实例正确');
ok(Q.objectiveText(qBuild) === '建成「民居」' && Q.progressText(qBuild) === '0/2 座', '营造任务文案：' + Q.objectiveText(qBuild) + ' ' + Q.progressText(qBuild));
const qSilver = Q.make(Q.get('silver'), fakeGame);
ok(qSilver.progress === 300 && Q.progressText(qSilver) === '300/800 两', '银两任务初始进度：' + Q.progressText(qSilver));
const qPop = Q.make(Q.get('pop'), fakeGame);
ok(qPop.progress === 12 && Q.progressText(qPop) === '12/30 人', '人口任务初始进度：' + Q.progressText(qPop));
const qIncome = Q.make(Q.get('income'), fakeGame);
ok(qIncome.progress === 4.5 && Q.progressText(qIncome) === '4.5/12 两/秒', '进项任务初始进度：' + Q.progressText(qIncome));
let pickedOk = true;
for (let i = 0; i < 60; i++) { const t = Q.pick(fakeGame, []); if (!t || !t.id || !t.run && !t.cond) { pickedOk = false; break; } }
ok(pickedOk, '随机抽取任务始终有效');
const earlyGame = { silver: 300, totalPop: function () { return 0; }, totalIncome: function () { return 0; }, unlocked: { jiangnan: true } };
const earlyPool = Q.TEMPLATES.filter(t => !t.cond || t.cond(earlyGame)).map(t => t.id);
ok(earlyPool.indexOf('build_attic') < 0 && earlyPool.indexOf('silver') < 0 && earlyPool.indexOf('unlock') < 0 && earlyPool.indexOf('pop') < 0, '开局不会派高价/高人口任务');
ok(earlyPool.indexOf('road') >= 0 && earlyPool.indexOf('build_house') >= 0 && earlyPool.indexOf('build_farm') >= 0, '开局可派铺路/民居/农田等基础任务');
const brokeGame = { silver: 0, totalPop: function () { return 0; }, totalIncome: function () { return 0; }, unlocked: { jiangnan: true } };
ok(Q.TEMPLATES.filter(t => !t.cond || t.cond(brokeGame)).length === 0, '身无分文时不派任务，避免不可能完成');


console.log('== 目标🎯 与居民需求 ==');
ok(G && G.GOALS.length === 13, '应有 13 项目标，实际 ' + (G ? G.GOALS.length : 0));
ok(new Set(G.GOALS.map(g => g.id)).size === G.GOALS.length, '目标 id 不重复');
G.GOALS.forEach(function (goal) {
  ok(!!goal.name && !!goal.desc && goal.need > 0 && goal.reward > 0 && typeof goal.value === 'function', '目标「' + goal.name + '」字段有效');
});
const goalGame = {
  silver: 2000, unlocked: { jiangnan: true, changan: true, shaolin: true, forbidden: true },
  countTiles: function (t) { return t === 'road' ? 20 : 3; },
  countBuildings: function (t) { if (!t) return 40; if (t === 'house') return 5; if (t === 'farm') return 5; if (t === 'well') return 2; return 1; },
  totalPop: function () { return 40; }, totalIncome: function () { return 25; },
  mianmianHits: 12, mianmianLuckyHits: 1,
  countUpgradedHouses: function () { return 3; }
};
const goals = new G.Class(goalGame);
ok(goals.progress(G.GOALS[0]) === 20 && goals.progress(G.GOALS[9]) === 4, '目标进度读取正确');
ok(goals.progress(G.GOALS.find(x => x.id === 'mianmian10')) === 10, '打棉绵 10 次目标进度正确（封顶 10）');
ok(goals.progress(G.GOALS.find(x => x.id === 'lucky1')) === 1, '幸运棉绵目标进度正确');
ok(goals.progress(G.GOALS.find(x => x.id === 'houseUp3')) === 3, '民居升级目标进度正确');
const doneGoals = goals.check();
ok(doneGoals.length === 13 && goals.allDone(), '十三项目标全部可判定完成');
// 新目标在旧数据/空对象下不能抛错
const emptyGoalGame = {};
['mianmian10', 'lucky1', 'houseUp3'].forEach(function (id) {
  const goal = G.GOALS.find(x => x.id === id);
  let v = -1;
  try { v = goal.value(emptyGoalGame); } catch (e) { v = -1; }
  ok(v === 0, '目标「' + goal.name + '」在无进度数据时安全返回 0');
});
ok(N && N.CATS.length === 6, '居民需求有 6 类');
ok(N.CATS.map(c => c.id).join(',') === 'food,cloth,house,move,water,fun', '需求类别为衣食住行水乐');
ok(N.incomeMult(1) === 1.15 && N.incomeMult(0) === 0.75, '满足度影响收入系数');
ok(N.popCap(0.5) === 50 && N.popCap(1) === 100, '满足度影响人口上限（满满足度 100 人）');
const wonderGame = {
  mapsData: { jiangnan: { buildings: [
    { type: 'huanghelou', on: true, done: false }, { type: 'zijincheng', on: true, done: true }
  ], roads: [], bridges: [] } },
  mapData: function (id) { return this.mapsData[id]; },
  countBuildings: function (t) { return t === 'huanghelou' || t === 'zijincheng' ? 1 : 0; },
  countDoneBuildings: function (t) { let n = 0; Object.keys(this.mapsData).forEach(mid => this.mapsData[mid].buildings.forEach(b => { if (b.type === t && b.done !== false) n++; })); return n; }
};
const wonderGoal = G.GOALS.find(x => x.id === 'wonder');
ok(wonderGoal.value(wonderGame) === 1, '千古奇迹只统计已竣工的奇迹（施工中不算）');
const needGame = {
  mapsData: { jiangnan: { buildings: [
    { type: 'farm', on: true }, { type: 'mill', on: true }, { type: 'shop', on: true },
    { type: 'house', on: true }, { type: 'house', on: true }, { type: 'well', on: true },
    { type: 'pavilion', on: true }, { type: 'theater', on: true }
  ], roads: [[1,1],[2,1],[3,1]], bridges: [] } },
  mapData: function (id) { return this.mapsData[id]; },
  rawPop: function () { return 8; }, totalPop: function () { return 8; }
};
const needInfo = N.calculate(needGame);
ok(needInfo.categories.length === 6 && needInfo.happy > 0 && needInfo.happy <= 1, '需求计算正常');
ok(needInfo.categories.find(c => c.id === 'water').supply === 1, '水井计入供水');
ok(needInfo.categories.find(c => c.id === 'fun').supply === 2, '凉亭/戏台计入玩乐');
// 升级后的民居按等级提供居所（2 级 6 人 / 3 级 8 人，居所供应同步提升，不会因升级反而掉满足度）
const upHouseGame = {
  mapsData: { jiangnan: { buildings: [{ type: 'house', on: true, level: 3 }], roads: [], bridges: [] } },
  mapData: function (id) { return this.mapsData[id]; },
  rawPop: function () { return 8; }, totalPop: function () { return 8; }
};
const upNeed = N.calculate(upHouseGame);
const upHouseCat = upNeed.categories.find(c => c.id === 'house');
ok(upHouseCat.supply === 12 && upHouseCat.need === 8 && upHouseCat.ok, '3 级民居居所供应 12 ≥ 人口 8');
const lv2HouseGame = {
  mapsData: { jiangnan: { buildings: [{ type: 'house', on: true, level: 2 }, { type: 'house', on: true }], roads: [], bridges: [] } },
  mapData: function (id) { return this.mapsData[id]; },
  rawPop: function () { return 10; }, totalPop: function () { return 10; }
};
const lv2HouseCat = N.calculate(lv2HouseGame).categories.find(c => c.id === 'house');
ok(lv2HouseCat.supply === 12 && lv2HouseCat.need === 10 && lv2HouseCat.ok, '2 级 + 1 级民居（6+4 人）居所充足');

console.log('== 联机地址解析（v0.6 修复） ==');
ok(NetUtil.parseAddress('192.168.1.10', 44595).host === '192.168.1.10', 'IPv4 解析');
const withPort = NetUtil.parseAddress('192.168.1.10:5000', 44595);
ok(withPort.host === '192.168.1.10' && withPort.port === 5000, '地址内端口优先，不重复拼接');
const wsFull = NetUtil.parseAddress('ws://192.168.1.10:5000/path', 44595);
ok(wsFull.host === '192.168.1.10' && wsFull.port === 5000, '整行 ws:// 地址可粘贴');
const slashFull = NetUtil.parseAddress('//192.168.1.10:5000', 44595);
ok(slashFull.host === '192.168.1.10' && slashFull.port === 5000, '// 开头的地址可解析');
const httpFull = NetUtil.parseAddress('http://192.168.1.10:5000/', 44595);
ok(httpFull.host === '192.168.1.10' && httpFull.port === 5000, 'http:// 地址可解析');
const v6 = NetUtil.parseAddress('[fe80::1%25en0]:44595', 44595);
ok(v6.host === '[fe80::1%25en0]' && v6.port === 44595, 'IPv6 区域 ID 与括号保留');
ok(NetUtil.parseAddress('', 44595).host === '127.0.0.1', '空地址回环');
const cands = NetUtil.candidates(NetUtil.parseAddress('127.0.0.1', 44595));
ok(cands.length >= 3 && cands[0].host === '127.0.0.1' && cands[1].host === 'localhost' && cands[2].host === '[::1]', '本机连接自动多候选重试');

console.log('== 心跳保活与自动重连参数（v0.7） ==');
ok(NetUtil.HEARTBEAT_MS === 10000, '心跳间隔 10 秒');
ok(NetUtil.HEARTBEAT_TIMEOUT_MS === 30000, '30 秒无响应判死');
ok(NetUtil.retryDelay(0) === 1000 && NetUtil.retryDelay(1) === 2000 && NetUtil.retryDelay(2) === 4000, '重连退避 1→2→4 秒');
ok(NetUtil.retryDelay(3) === 8000 && NetUtil.retryDelay(10) === 8000, '重连退避封顶 8 秒');
ok(typeof NetUtil.wsURL === 'function' && NetUtil.wsURL({ host: '127.0.0.1', port: 44595 }) === 'ws://127.0.0.1:44595', 'wsURL 拼接正确');
// 客户端心跳/重连状态机（用假 WebSocket 驱动，不依赖浏览器）
function FakeWS() { this.readyState = 1; this.sent = []; this.handlers = {}; FakeWS.instances.push(this); }
FakeWS.OPEN = 1; FakeWS.instances = [];
FakeWS.prototype.send = function (s) { this.sent.push(s); };
FakeWS.prototype.close = function () { this.readyState = 3; if (this.onclose) this.onclose(); };
const timers = { intervals: [], timeouts: [], nextId: 1 };
const netSandbox = {
  window: { MCU: { toast: function () {} } }, console, WebSocket: FakeWS,
  setInterval: function (fn, ms) { const t = { id: timers.nextId++, fn: fn, ms: ms, cleared: false }; timers.intervals.push(t); return t; },
  clearInterval: function (t) { if (t) t.cleared = true; },
  setTimeout: function (fn, ms) { const t = { id: timers.nextId++, fn: fn, ms: ms, cleared: false }; timers.timeouts.push(t); return t; },
  clearTimeout: function (t) { if (t) t.cleared = true; },
  Date: Date, Math: Math, JSON: JSON, Object: Object, String: String
};
vm.createContext(netSandbox);
vm.runInContext(fs.readFileSync(path.join(jsDir, 'network.js'), 'utf8'), netSandbox, { filename: 'network.js' });
const NetCls = netSandbox.window.MCNet;
const netEvents = [];
const fakeNetGame = {
  currentMapId: 'jiangnan', netHint: '', log: function () {}, exportState: function () { return {}; },
  ui: { updateStats: function () {}, netError: function () {} },
  onNetworkChange: function (c, r) { netEvents.push([c, !!r]); }
};
const net = new NetCls(fakeNetGame);
net.connect('127.0.0.1', 44595, '测试', false);
ok(FakeWS.instances.length === 1, 'connect 创建 WebSocket');
const ws1 = FakeWS.instances[0];
ws1.onopen();
ok(net.connected && !net.reconnecting, '连接成功后 connected=true');
ok(netEvents.length === 1 && netEvents[0][0] === true && netEvents[0][1] === false, '首次连接回调 onNetworkChange(true, false)');
ok(ws1.sent.some(s => JSON.parse(s).t === 'hello'), '连接后发送 hello');
const hb = timers.intervals.filter(t => !t.cleared && t.ms === 10000).pop();
ok(!!hb, '连接成功后启动 10 秒心跳定时器');
ws1.sent = [];
hb.fn();
ok(ws1.sent.some(s => JSON.parse(s).t === 'ping'), '心跳定时器发送 ping');
net._lastRecvAt = Date.now() - 31000; // 模拟 30 秒无任何服务器消息
ws1.sent = [];
hb.fn();
ok(!net.connected && net.reconnecting, '心跳超时判定假死并进入重连状态');
ok(netEvents.length === 2 && netEvents[1][0] === false, '断线回调 onNetworkChange(false)');
const retry1 = timers.timeouts.filter(t => !t.cleared).pop();
ok(!!retry1 && retry1.ms === 1000, '首次重连等待 1 秒');
retry1.fn();
ok(FakeWS.instances.length === 2, '重连定时器触发后重新拨号');
const ws2 = FakeWS.instances[1];
ws2.onopen();
ok(net.connected && !net.reconnecting, '重连成功恢复 connected');
ok(netEvents.length === 3 && netEvents[2][0] === true && netEvents[2][1] === true, '重连成功回调 onNetworkChange(true, true)');
// 服务端主动断开（非手动）→ 自动重连；手动 disconnect → 不再重连
ws2.onclose();
ok(!net.connected && net.reconnecting, '服务端断开后自动进入重连');
const retry2 = timers.timeouts.filter(t => !t.cleared).pop();
ok(!!retry2 && retry2.ms === 1000, '重连成功后再断开仍从 1 秒开始退避');
const before = FakeWS.instances.length;
net.disconnect();
ok(!net.reconnecting && !net.connected, '手动断开清除重连状态');
const retryAfter = timers.timeouts.filter(t => !t.cleared && t.fn && !t.cleared).length;
timers.timeouts.forEach(t => { if (!t.cleared && t.ms === 1000) t.fn(); });
ok(FakeWS.instances.length === before, '手动断开后不再自动重连');

console.log('== 联机地址（IPv4/IPv6 方括号） ==');
function wsURL(host, port) {
  host = String(host || '').trim(); if (!host) host = '127.0.0.1';
  let h = host.indexOf(':') >= 0 && host[0] !== '[' ? '[' + host + ']' : host;
  return 'ws://' + h + ':' + port;
}
ok(wsURL('192.168.1.10', 44595) === 'ws://192.168.1.10:44595', 'IPv4 地址');
ok(wsURL('fe80::1', 44595) === 'ws://[fe80::1]:44595', 'IPv6 加方括号');
ok(wsURL('[::1]', 44595) === 'ws://[::1]:44595', '已带括号不重复');
ok(wsURL('', 44595) === 'ws://127.0.0.1:44595', '空地址回环');

console.log('== 传送门解锁与银两 ==');
let silver = 500, unlocked = { jiangnan: true };
function tryUnlock(id) { const m = Maps.get(id); if (unlocked[id]) return; if (silver < m.cost) return; silver -= m.cost; unlocked[id] = true; }
tryUnlock('changan'); ok(!unlocked.changan && silver === 500, '银两不足 750 无法解锁长安');
silver = 800; tryUnlock('changan'); ok(unlocked.changan && silver === 50, '解锁长安扣 750 剩 50');
tryUnlock('changan'); ok(silver === 50, '重复解锁不重复扣费');

console.log('== 棉绵数量上限设置 ==');
const store = {};
sandbox.localStorage = {
  getItem: k => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; }
};
sandbox.performance = { now: () => 0 };
sandbox.window.addEventListener = function () {};
sandbox.window.MCWorld = function () {
  this.keepOuts = []; this.obstacles = [];
  this.terrain = { heightAt: function () { return 1; } };
  this.camera = { position: { set: function () {} }, lookAt: function () {} };
  this.npc = { setPortals: function () {}, setPopulation: function () {} };
};
sandbox.window.MCWorld.prototype.loadMap = function () {};
sandbox.window.MCWorld.prototype.setGhost = function () {};
sandbox.window.MCWorld.prototype.setSunTarget = function () {};
sandbox.window.MCWorld.prototype.hideGhost = function () {};
sandbox.window.MCWorld.prototype.addMianmian = function () {};
sandbox.window.MCUI = function () {};
sandbox.window.MCCases = { Class: function (g) { this.game = g; this.records = []; this.nextId = 1; } };
sandbox.window.MCCases.Class.prototype.clear = function () {};
sandbox.window.MCCases.Class.prototype.update = function () {};
let gameCode = fs.readFileSync(path.join(jsDir, 'game.js'), 'utf8');
gameCode = gameCode.replace('// 启动', 'global.__MCGameCtor = Game;\n  // 启动');
vm.runInContext(gameCode, sandbox, { filename: 'game.js' });
const Game = sandbox.window.__MCGameCtor;
ok(typeof Game === 'function', 'game.js 可加载并取得 Game 构造器');
const mg = new Game();
ok(mg.mianmianLimit === 10 && mg.MIANMIAN_MAX === 10, '默认棉绵上限为每图 10 只');
ok(mg.MIANMIAN_MAX_PRESETS.join(',') === '10,20,50,100', '预设档位为 10/20/50/100');
ok(mg.mianmianLimitText() === '每图至多 10 只', '默认上限文案正确');
ok(mg.autoSaveEnabled === true, '默认开启自动存档');
ok(store['mcdragonrising.v0.8.settings'] === undefined, '未改设置时不写本地存储');

// 找一块可放置棉绵的陆地
const terrain = Maps.terrain(mg.currentMapId);
let spot = null;
for (let x = -70; x <= 70 && !spot; x++) {
  for (let z = -70; z <= 70 && !spot; z++) {
    const h = terrain.heightAt(x, z);
    if (h >= 0.8 && h <= 2.6) spot = { x: x, z: z };
  }
}
ok(!!spot, '找到可放置棉绵的陆地格');
mg.silver = 99999;
mg._idxCache = {};
const md = mg.mapData(mg.currentMapId);
md.mianmians = [];
ok(mg.validateMianmian(spot.x, spot.z).ok === true, '空地可放置棉绵');
// v0.8：棉绵可以放在道路上
md.roads = [[spot.x, spot.z]];
mg._idxCache = {};
ok(mg.validateMianmian(spot.x, spot.z).ok === true, '道路格可以放置棉绵');
md.roads = [];
mg._idxCache = {};
for (let i = 0; i < 10; i++) md.mianmians.push({ id: 'T' + i, x: 500 + i, z: 500, lucky: false });
const full10 = mg.validateMianmian(spot.x, spot.z);
ok(full10.ok === false && /最多 10 只/.test(full10.reason), '默认上限 10 只：满额后拒绝并提示上限');
ok(/菜单/.test(full10.reason), '满额提示告知可在菜单调整上限');

const uiCalls = { hint: 0, sync: 0, list: 0 };
mg.ui = {
  updateCursorHint() { uiCalls.hint++; }, syncMianmianLimit() { uiCalls.sync++; },
  buildList() { uiCalls.list++; }, appendLog() {}
};
ok(mg.setMianmianLimit(0) === true && mg.mianmianLimit === 0, '可设为不限（0）');
ok(mg.mianmianLimitText() === '每图不限数量', '不限时文案正确');
ok(JSON.parse(store['mcdragonrising.v0.8.settings']).mianmianLimit === 0, '上限设置写入本地存储');
ok(uiCalls.hint === 1 && uiCalls.sync === 1 && uiCalls.list === 1, '改上限后刷新光标提示/菜单/营造列表');
ok(mg.validateMianmian(spot.x, spot.z).ok === true, '不限时已有 10 只仍可继续放置');
for (let i = 0; i < 90; i++) md.mianmians.push({ id: 'U' + i, x: 600 + i, z: 600, lucky: false });
ok(mg.validateMianmian(spot.x, spot.z).ok === true, '不限时已有 100 只仍可继续放置');

ok(mg.setMianmianLimit(100) === true && mg.validateMianmian(spot.x, spot.z).ok === false, '上限 100 只：满 100 只后拒绝');
mg.setMianmianLimit(20);
md.mianmians.length = 5;
ok(mg.validateMianmian(spot.x, spot.z).ok === true, '上限 20 只：仅 5 只时可放置');
md.mianmians.length = 20;
const full20 = mg.validateMianmian(spot.x, spot.z);
ok(full20.ok === false && full20.reason.indexOf('最多 20 只') >= 0, '上限 20 只：满 20 只后拒绝并提示当前上限');

const beforeLim = mg.mianmianLimit;
ok(mg.setMianmianLimit(-1) === false && mg.mianmianLimit === beforeLim, '负数上限被拒绝且不改动当前值');
ok(mg.setMianmianLimit('abc') === false && mg.mianmianLimit === beforeLim, '非数字上限被拒绝');
ok(mg.setMianmianLimit(12.9) === true && mg.mianmianLimit === 12, '小数上限向下取整');
ok(mg.setMianmianLimit('25') === true && mg.mianmianLimit === 25, '字符串数字上限可接受');

mg.setMianmianLimit(50);
const mg2 = new Game();
ok(mg2.mianmianLimit === 50, '重新进入游戏后读取已保存的上限（50 只）');
store['mcdragonrising.v0.8.settings'] = JSON.stringify({ mianmianLimit: 30 });
mg.setMianmianLimit(70, true);
ok(mg.mianmianLimit === 70 && JSON.parse(store['mcdragonrising.v0.8.settings']).mianmianLimit === 30, 'silent 模式只改内存值不写存储');
store['mcdragonrising.v0.8.settings'] = '{坏数据';
const mg3 = new Game();
ok(mg3.mianmianLimit === 10, '设置数据损坏时回退默认 10 只');
store['mcdragonrising.v0.8.settings'] = JSON.stringify({ mianmianLimit: -5 });
const mg4 = new Game();
ok(mg4.mianmianLimit === 10, '非法已存上限回退默认 10 只');
delete store['mcdragonrising.v0.8.settings'];

function makeUIStub() {
  const noop = function () {};
  return {
    updateStats: noop, updateCursorHint: noop, buildList: noop, mapList: noop, appendLog: noop,
    renderLogAll: noop, renderBuffs: noop, renderQuest: noop, renderGoals: noop, renderNeeds: noop,
    renderWonders: noop, renderCases: noop, renderTrade: noop, renderLogin: noop, renderPause: noop,
    renderTax: noop, renderSlots: noop, renderDiplomacy: noop, renderCaves: noop, renderNetPeers: noop,
    updateVisitBar: noop, syncMianmianLimit: noop, syncAutoSave: noop, hide: noop, show: noop,
    openHelpRequest: noop, $: function () { return null; }
  };
}

console.log('== v0.8：新建筑与物资产出 ==');
['lumbermill', 'coalmine', 'ironmine', 'tradeStation', 'cavepost'].forEach(function (id) {
  ok(!!B.get(id), '包含建筑 ' + id);
});
ok(B.get('lumbermill').name === '伐木场' && B.get('coalmine').name === '煤矿厂' && B.get('ironmine').name === '铁矿厂', '伐木场/煤矿厂/铁矿厂名称正确');
ok(B.get('tradeStation').name === '贸易站' && B.get('cavepost').name === '探险营地', '贸易站/探险营地名称正确');
ok(B.get('clothier').desc.indexOf('布匹') >= 0, '布庄说明提供布匹');
const pg = new Game();
pg.ui = makeUIStub();
pg.mapData('jiangnan').buildings.push({ type: 'lumbermill', on: true, done: true, level: 1 });
pg.tickGoods(4);
ok(pg.inventory.wood === 12, '伐木场连通后产出木材（+2）');
pg.mapData('jiangnan').buildings.push({ type: 'coalmine', on: true, done: true, level: 1 });
pg.mapData('jiangnan').buildings.push({ type: 'ironmine', on: true, done: true, level: 1 });
pg.mapData('jiangnan').buildings.push({ type: 'clothier', on: true, done: true, level: 1 });
pg.tickGoods(10);
ok(pg.inventory.coal >= 4 && pg.inventory.iron >= 3 && pg.inventory.cloth >= 8, '煤矿厂/铁矿厂/布庄持续产出煤、铁、布匹');
const pg2 = new Game();
pg2.ui = makeUIStub();
pg2.mapData('jiangnan').buildings.push({ type: 'lumbermill', on: false, done: true });
pg2.tickGoods(10);
ok(pg2.inventory.wood === 10, '未连通道路的伐木场不产出');
ok(pg2.inventory.coal === 0 && pg2.inventory.iron === 0 && pg2.inventory.gem === 0, '初始煤/铁/钻石为 0');

console.log('== v0.8：洞穴与探险小队 ==');
Maps.all.forEach(function (m) {
  const cs = Maps.caves(m.id);
  ok(cs.length === 3, m.name + ' 有 3 处洞穴');
  cs.forEach(function (c) {
    const h = Maps.terrain(m.id).heightAt(c.x, c.z);
    ok(h >= 0.5 && h <= 3.0, m.name + ' 洞穴位于陆地 (' + c.x + ',' + c.z + ')');
  });
});
const cg = new Game();
cg.ui = makeUIStub();
cg.silver = 500;
const cr0 = cg.dispatchCaveTeam('jiangnan', 0);
ok(cr0.ok === false && /探险营地/.test(cr0.reason), '未建探险营地不能派队');
cg.mapData('jiangnan').buildings.push({ type: 'cavepost', on: true, done: true, x: 0, z: 0, x0: 0, x1: 1, z0: 0, z1: 1 });
const cr1 = cg.dispatchCaveTeam('jiangnan', 0);
ok(cr1.ok === true && cg.silver === 480 && cg.caveCooldown('jiangnan', 0) > 0, '派队探险扣 20 两并进入冷却');
ok(cr1.outcome === 'nothing' || cr1.outcome === 'goods' || cr1.outcome === 'gem', '探险结果为一无所获/物资/钻石之一');
const cr2 = cg.dispatchCaveTeam('jiangnan', 0);
ok(cr2.ok === false && /尚未归来/.test(cr2.reason), '冷却中不能重复派队');
cg.tickCaves(30);
ok(cg.caveCooldown('jiangnan', 0) === 0, '冷却结束后可再次派队');
ok(cg.dispatchCaveTeam('jiangnan', 9).ok === false, '不存在的洞穴被拒绝');

console.log('== v0.8：外贸建交与商队 ==');
const dg = new Game();
dg.ui = makeUIStub();
dg.silver = 1000;
dg.inventory.cloth = 20; dg.inventory.grain = 20;
ok(dg.foreignCities().length >= 4, '有多个外国城市');
const dg1 = dg.giftCity('luoyang', 'cloth', 2);
ok(dg1.ok && dg1.relation > 0 && dg.inventory.cloth === 18, '送礼扣除库存并提升关系');
ok(dg1.liked === true, '赠送喜好物资标记为喜爱');
const dgBad = dg.giftCity('luoyang', 'gem', 99);
ok(dgBad.ok === false && /库存不足/.test(dgBad.reason), '库存不足时拒绝送礼');
let est = false;
for (let i = 0; i < 40 && !est; i++) {
  dg.inventory.cloth += 5;
  const r = dg.giftCity('luoyang', 'cloth', 2);
  if (r.established) est = true;
}
ok(est && dg.cityState('luoyang').established === true, '关系足够后成功建交');
ok(dg.giftCity('luoyang', 'cloth', 1).ok === true, '已建交城市仍可继续送礼');
const gs = dg.giftSilver('jinling', 50);
ok(gs.ok && dg.silver === 950 && dg.cityState('jinling').relation === 5, '送银 50 两提升 5 点关系');
dg.caravans = [];
dg.caravanTimer = 0;
dg.mapData('jiangnan').buildings.push({ type: 'tradeStation', on: true, done: true, x: 0, z: 0, x0: 0, x1: 1, z0: 0, z1: 1 });
dg.tickCaravans(0.1);
ok(dg.caravans.length === 1, '建交 + 贸易站后商队来访');
const cv = dg.caravans[0];
const silverBefore = dg.silver, invBefore = dg.inventory[cv.good] || 0;
ok(dg.acceptCaravan(cv.id) === true && dg.silver === silverBefore - cv.wantSilver && dg.inventory[cv.good] === invBefore + cv.count, '与商队成交扣银两得特产');
ok(dg.acceptCaravan('nope') === false, '不存在的商队被拒绝');
const dg2 = new Game();
dg2.ui = makeUIStub();
dg2.caravans = [];
dg2.cityState('luoyang').established = true;
dg2.caravanTimer = 0;
dg2.tickCaravans(1);
ok(dg2.caravans.length === 0, '没有贸易站时商队不来访');

console.log('== v0.8.2：建交后仍可送礼 / 对方遣使回礼 ==');
const dg3 = new Game();
dg3.ui = makeUIStub();
dg3.silver = 1000;
dg3.inventory.cloth = 20;
dg3.cityState('luoyang').established = true;
dg3.cityState('luoyang').relation = 80;
const g3 = dg3.giftCity('luoyang', 'cloth', 2);
ok(g3.ok === true && g3.wasEstablished === true && g3.relation > 80, '建交后仍可送礼并提升关系');
const s3 = dg3.giftSilver('luoyang', 50);
ok(s3.ok === true && s3.wasEstablished === true && dg3.silver === 950, '建交后仍可送银两');
dg3.cityState('luoyang').relation = 100;
const g3b = dg3.giftCity('luoyang', 'cloth', 1);
ok(g3b.ok === true && g3b.gain === 0 && g3b.relation === 100, '关系已满时仍可送礼（不报错）');
const dg4 = new Game();
dg4.ui = makeUIStub();
dg4.silver = 0;
dg4.inventory = {};
dg4.cityState('luoyang').relation = 10;
const noEst = dg4.tickCityGifts(999);
ok(noEst === undefined && dg4.cityGiftTimer <= 15, '未建交时不会收到回礼');
dg4.cityState('luoyang').established = true;
dg4.cityGiftTimer = 0;
dg4.tickCityGifts(0.1);
ok(dg4.silver > 0 || Object.keys(dg4.inventory).length > 0, '建交城市会遣使送来银两或特产');
ok(dg4.cityState('luoyang').relation >= 12, '收到回礼后关系提升');
const rg = dg4.receiveCityGift('luoyang');
ok(!!rg && rg.ok === true && rg.cityId === 'luoyang' && (rg.silver > 0 || (rg.good && rg.count > 0)), 'receiveCityGift 返回回礼明细');
const rg2 = dg4.receiveCityGift('nope');
ok(!!rg2 && rg2.cityId === 'luoyang', '指定未建交城市时改为随机挑选建交城市');
ok(dg4.receiveCityGift('luoyang').gain >= 0, '回礼关系增益不为负');

console.log('== v0.8：无限存档系统 ==');
const sg = new Game();
sg.ui = makeUIStub();
sg.silver = 777;
sg.mapData('jiangnan').mianmians = [{ id: 'M9', x: 5, z: 6, lucky: false }];
const s1 = sg.saveNew('第一城');
ok(!!s1 && sg.listSaves().length === 1, '保存为新存档');
ok(sg.listSaves()[0].name === '第一城' && sg.listSaves()[0].mianmians === 1, '存档列表显示名称与棉绵数');
sg.silver = 888;
const s2 = sg.saveNew('');
ok(!!s2 && sg.listSaves().length === 2, '再次保存新建第二个存档（不覆盖）');
ok(sg.saveMeta(s1.id).silver === 777 && sg.saveMeta(s2.id).silver === 888, '旧存档内容未被覆盖');
const dup = sg.duplicateSave(s1.id);
ok(!!dup && sg.listSaves().length === 3 && dup.name.indexOf('副本') >= 0, '复制存档新增独立存档');
ok(sg.readSave(dup.id).silver === 777, '复制出的存档内容与原存档一致');
ok(sg.loadSave(s2.id) === true && sg.silver === 888, '读取指定存档恢复银两');
const d1 = sg.readSave(s1.id);
ok(d1 && d1.mapsData.jiangnan.mianmians.length === 1 && d1.mapsData.jiangnan.mianmians[0].id === 'M9', '存档保留棉绵数据');
sg.deleteSave(s1.id);
ok(sg.listSaves().length === 2 && !sg.readSave(s1.id), '删除存档');
// 自动存档：每 3 秒新建一个，不覆盖
sg.autoSaveEnabled = true; sg.paused = false; sg.gameOver = false;
sg._autoSaveAt = 1000;
const a0 = sg.listSaves().length;
ok(sg.autoSaveTick(2000) === null, '未满 3 秒不自动存档');
const a1 = sg.autoSaveTick(4000);
ok(!!a1 && a1.auto === true && sg.listSaves().length === a0 + 1, '满 3 秒新建一个自动存档');
const a2 = sg.autoSaveTick(7000);
ok(!!a2 && a2.id !== a1.id && sg.listSaves().length === a0 + 2, '每 3 秒各新建一个自动存档，互不覆盖');
ok(sg.listSaves().filter(function (m) { return m.auto; }).every(function (m) { return m.name.indexOf('自动存档') === 0; }), '自动存档自动命名');
sg.setAutoSave(false);
const a3 = sg.autoSaveTick(20000);
ok(a3 === null && sg.listSaves().length === a0 + 2, '关闭自动存档后不再自动新建');
ok(JSON.parse(store['mcdragonrising.v0.8.settings']).autoSaveEnabled === false, '自动存档开关写入设置');
sg.setAutoSave(true, true);
ok(sg.autoSaveEnabled === true, '可重新开启自动存档');
// 迁移旧版 v0.7 存档
const migStore = {};
sandbox.localStorage = {
  getItem: k => (Object.prototype.hasOwnProperty.call(migStore, k) ? migStore[k] : null),
  setItem: (k, v) => { migStore[k] = String(v); },
  removeItem: k => { delete migStore[k]; }
};
const oldSnap = JSON.stringify({ v: 7, savedAt: 123456, silver: 4321, mapsData: { jiangnan: { buildings: [], roads: [], bridges: [], mianmians: [{ id: 'M0', x: 1, z: 1 }] } }, currentMapId: 'jiangnan' });
migStore['mcdragonrising.v0.7.save'] = oldSnap;
migStore['mcdragonrising.v0.7.slot.0'] = oldSnap;
const mgr = new Game();
mgr.ui = makeUIStub();
mgr.load();
ok(mgr.listSaves().length === 2, '旧版 v0.7 自动存档与栏位迁移为独立存档');
ok(mgr.listSaves().some(function (m) { return m.name === 'v0.7 自动存档' && m.auto; }) && mgr.listSaves().some(function (m) { return m.name === 'v0.7 栏位 1'; }), '迁移后存档名称正确');
ok(mgr.readSave(mgr.listSaves()[0].id).mapsData.jiangnan.mianmians.length === 1, '迁移后棉绵数据保留');
sandbox.localStorage = {
  getItem: k => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; }
};

console.log('== v0.8：奇迹建筑建模与跨舆图判定 ==');
['huanghelou', 'zijincheng', 'yiheyuan'].forEach(function (id) {
  [1, 2, 3].forEach(function (lv) {
    let grp = null, err = null;
    try { grp = B.build(id, { level: lv }); } catch (e) { err = e; }
    ok(!!grp && !err && grp.children.length > 30, B.get(id).name + ' ' + lv + ' 级模型可构建（部件 ' + (grp ? grp.children.length : 0) + '）' + (err ? '：' + err.message : ''));
  });
});
const buildErr = [];
B.DEFS.forEach(function (d) { try { B.build(d.id, { level: 1 }); } catch (e) { buildErr.push(d.id + ': ' + e.message); } });
ok(buildErr.length === 0, '全部 ' + B.DEFS.length + ' 种建筑模型可构建' + (buildErr.length ? '（失败：' + buildErr.join('; ') + '）' : ''));
// 跨舆图查找奇迹：建在长安的紫禁城，在江南也能查到、升级、判定已建成
const wg = new Game();
wg.ui = makeUIStub();
wg.unlocked = { jiangnan: true, changan: true };
wg.mapData('changan').buildings.push({ type: 'zijincheng', cx: 10, cz: 10, x: 10, z: 10, rot: 0, w: 13, d: 11, on: true, level: 1, done: true });
ok(wg.currentMapId === 'jiangnan' && !!wg.findWonder('zijincheng'), '建在别张舆图的紫禁城也能查到');
ok(wg.wonderIsDone(wg.findWonder('zijincheng').rec) === true, '别图的紫禁城视为已建成');
// 升级条件：人口 ≥ 20 且建有医馆
for (let i = 0; i < 5; i++) wg.mapData('jiangnan').buildings.push({ type: 'house', on: true, level: 1, cx: i, cz: 0, x: i, z: 0, w: 3, d: 3 });
wg.mapData('jiangnan').buildings.push({ type: 'clinic', on: true, level: 1, cx: 9, cz: 0, x: 9, z: 0, w: 4, d: 4 });
wg.silver = 99999;
const recZ = wg.findWonder('zijincheng').rec;
ok(wg.upgradeWonder('zijincheng') === true && recZ.level === 2, '别图的紫禁城可以升级');
ok(wg.mapData('jiangnan').buildings.every(function (b) { return b.type !== 'zijincheng'; }), '升级不会在别图重复建造');
// 旧存档奇迹缺少 done 字段时按 buildLeft 判断，不误报“未建成”
const legacyDone = { type: 'huanghelou', cx: 1, cz: 1, x: 1, z: 1, rot: 0, w: 9, d: 9, on: true, level: 1 };
wg.mapData('jiangnan').buildings.push(legacyDone);
ok(wg.wonderIsDone(legacyDone) === true, '旧存档奇迹缺少 done 字段时视为已建成');
const building = { type: 'yiheyuan', cx: 2, cz: 2, x: 2, z: 2, rot: 0, w: 12, d: 10, on: true, level: 1, done: false, buildLeft: 50 };
wg.mapData('jiangnan').buildings.push(building);
ok(wg.wonderIsDone(building) === false && wg.browseWonder('yiheyuan') === false, '施工中的奇迹不能游览');
// 目标“千古奇迹”跨舆图统计已竣工奇迹
ok(wg.countDoneBuildings('zijincheng') === 1 && wg.countDoneBuildings('yiheyuan') === 0, '目标统计已竣工奇迹且不计施工中的');
// 读档归一化：缺少 done 的奇迹补齐为已建成
const norm = new Game();
norm.ui = makeUIStub();
norm.applySnapshot({ v: 7, silver: 10, currentMapId: 'jiangnan', mapsData: { jiangnan: { buildings: [{ type: 'huanghelou', x: 1, z: 1, cx: 1, cz: 1, w: 9, d: 9, on: true, level: 1 }], roads: [], bridges: [] } }, unlocked: { jiangnan: true } }, false);
ok(norm.mapData('jiangnan').buildings[0].done === true, '读档时为缺少 done 的旧奇迹补上已建成标记');

console.log('== v0.8：联机互访与协助建造 ==');
const vg = new Game();
vg.ui = makeUIStub();
vg.net.id = 'p1';
vg.mapData('jiangnan').buildings.push({ type: 'house', cx: 3, cz: 3, rot: 0, w: 1, d: 1, x0: 3, x1: 3, z0: 3, z1: 3, x: 3, z: 3, on: false, level: 1 });
const hostData = { mapsData: { jiangnan: { buildings: [{ type: 'teahouse', cx: 9, cz: 9, rot: 0, w: 4, d: 4, x0: 8, x1: 10, z0: 8, z1: 10, x: 9, z: 9, on: true, level: 1 }], roads: [], bridges: [] } }, unlocked: { jiangnan: true } };
ok(vg.enterVisit('房主甲', 'p0', hostData) === true, '可进入参观模式');
ok(vg.visit.active && vg.canBuildNow() === false, '参观时只读，不能建造');
ok(vg.mapData('jiangnan').buildings.length === 1 && vg.mapData('jiangnan').buildings[0].type === 'teahouse', '参观时显示对方城市布局');
vg.leaveVisit();
ok(vg.visit === null && vg.canBuildNow() === true && vg.mapData('jiangnan').buildings[0].type === 'house', '离开参观恢复自己的城市');
vg.enterVisit('房主甲', 'p0', hostData);
vg.onHelpAnswer({ t: 'help:accept', to: 'p1', name: '房主甲' });
ok(vg.visit.canHelp === true && vg.canBuildNow() === true, '房主同意后可协助建造');
vg.onHelpAnswer({ t: 'help:revoke', to: 'p1' });
ok(vg.visit.canHelp === false && vg.canBuildNow() === false, '房主收回权限后恢复只读');
vg.onHelpAnswer({ t: 'help:accept', to: 'p99' });
ok(vg.visit.canHelp === false, '发给别人的同意消息不影响自己');
vg.onHelpAnswer({ t: 'help:deny', to: 'p1', name: '房主甲' });
ok(vg.visit.canHelp === false, '房主拒绝后不能协助建造');
const hg = new Game();
hg.ui = makeUIStub();
hg.onHelpRequest('侠客乙', 'p2');
ok(hg.helpRequests.length === 1 && hg.helpRequests[0].name === '侠客乙', '收到协助建造请求');
hg.answerHelpRequest('p2', false);
ok(hg.helpRequests.length === 0, '拒绝后移除请求');
const ig = new Game();
ig.ui = makeUIStub();
ig.mapData('jiangnan').mianmians = [{ id: 'MINE', x: 2, z: 2, lucky: true }];
ig.importState(hostData);
ok(ig.mapData('jiangnan').buildings.length === 1 && ig.mapData('jiangnan').mianmians.some(function (m) { return m.id === 'MINE'; }), '同步房主布局时保留自己的棉绵');

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
