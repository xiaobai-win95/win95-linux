/* 纯逻辑自检（v0.7）：地图/地形/建筑/目标/需求/任务/解锁/联机地址与心跳重连参数（不依赖 WebGL） */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; } else { fail++; console.error('  ✗ ' + msg); } }

// 轻量 THREE mock：脚本顶层只用到材质/几何构造，不真正建网格
const fakeMat = function () { return {}; };
const THREE = {
  MeshLambertMaterial: fakeMat, MeshBasicMaterial: fakeMat, Mesh: function () { return {}; },
  Color: function () {}, CylinderGeometry: function () {}, BoxGeometry: function () {},
  Vector3: function () { return {}; }, Vector2: function () { return {}; }, Raycaster: function () { return {}; }
};
const sandbox = { window: {}, document: { createElement: () => ({ getContext: () => ({}) }), getElementById: () => null }, console, THREE };
sandbox.window.THREE = THREE;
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
ok(B.DEFS.length === 21, '应有 21 种建筑/设施，实际 ' + B.DEFS.length);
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
sandbox.window.MCWorld = function () { this.keepOuts = []; this.obstacles = []; };
sandbox.window.MCUI = function () {};
sandbox.window.MCCases = { Class: function (g) { this.game = g; } };
let gameCode = fs.readFileSync(path.join(jsDir, 'game.js'), 'utf8');
gameCode = gameCode.replace('// 启动', 'global.__MCGameCtor = Game;\n  // 启动');
vm.runInContext(gameCode, sandbox, { filename: 'game.js' });
const Game = sandbox.window.__MCGameCtor;
ok(typeof Game === 'function', 'game.js 可加载并取得 Game 构造器');
const mg = new Game();
ok(mg.mianmianLimit === 10 && mg.MIANMIAN_MAX === 10, '默认棉绵上限为每图 10 只');
ok(mg.MIANMIAN_MAX_PRESETS.join(',') === '10,20,50,100', '预设档位为 10/20/50/100');
ok(mg.mianmianLimitText() === '每图至多 10 只', '默认上限文案正确');
ok(store['mcdragonrising.v0.7.settings'] === undefined, '未改设置时不写本地存储');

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
ok(JSON.parse(store['mcdragonrising.v0.7.settings']).mianmianLimit === 0, '上限设置写入本地存储');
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
store['mcdragonrising.v0.7.settings'] = JSON.stringify({ mianmianLimit: 30 });
mg.setMianmianLimit(70, true);
ok(mg.mianmianLimit === 70 && JSON.parse(store['mcdragonrising.v0.7.settings']).mianmianLimit === 30, 'silent 模式只改内存值不写存储');
store['mcdragonrising.v0.7.settings'] = '{坏数据';
const mg3 = new Game();
ok(mg3.mianmianLimit === 10, '设置数据损坏时回退默认 10 只');
store['mcdragonrising.v0.7.settings'] = JSON.stringify({ mianmianLimit: -5 });
const mg4 = new Game();
ok(mg4.mianmianLimit === 10, '非法已存上限回退默认 10 只');
delete store['mcdragonrising.v0.7.settings'];

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
