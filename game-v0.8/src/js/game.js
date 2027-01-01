/* MC龙之崛起 v0.8.2 — 游戏主控制器：上帝视角、道路连通、目标🎯、居民需求、奇迹、案件、暂停/菜单、无限存档、棉绵与房屋升级、联机共建/互访、外贸建交、洞穴探险、钓鱼老头 */
(function (global) {
  'use strict';
  const T = global.THREE;
  const U = global.MCU;
  const Maps = global.MCMaps;
  const B = global.MCBuildings;
  const World = global.MCWorld;
  const Net = global.MCNet;
  const UI = global.MCUI;
  const Quests = global.MCQuests;
  const Goals = global.MCGoals;
  const Needs = global.MCNeeds;
  const Cases = global.MCCases;

  const TAXES = [
    { id: 'light', name: '轻税', mult: 0.75, happy: 0.12, desc: '轻徭薄赋，百姓安居（收入 ×0.75，满足度 +12%）' },
    { id: 'mid', name: '中税', mult: 1.0, happy: 0, desc: '适中税赋，收支平衡' },
    { id: 'heavy', name: '重税', mult: 1.4, happy: -0.18, desc: '苛捐杂税，收入 ×1.4，但满足度 -18%' }
  ];

  // v0.8：无限存档 —— 每个存档独立 key（mcdragonrising.v0.8.save.<id>），索引记在 .saves 里，永不覆盖旧存档
  const SAVE_PREFIX = 'mcdragonrising.v0.8.save.';
  const SAVE_INDEX_KEY = 'mcdragonrising.v0.8.saves';
  const LEGACY_SAVE_KEY = 'mcdragonrising.v0.7.save';
  const LEGACY_SLOT_PREFIX = 'mcdragonrising.v0.7.slot.';
  const LEGACY_SLOT_COUNT = 3;
  const LEGACY_KEYS = ['mcdragonrising.v0.6.save', 'mcdragonrising.v0.5.save'];
  const LEGACY_SLOT_PREFIXES = ['mcdragonrising.v0.6.slot.', 'mcdragonrising.v0.5.slot.'];
  const PLAYER_KEY = 'mcdragonrising.v0.8.player';
  const AUTO_SAVE_INTERVAL = 3000;        // 自动存档：每 3 秒新建一个存档（不覆盖）
  const MIANMIAN_COST = 100;
  const MIANMIAN_MAX = 10;                 // 默认每张舆图棉绵上限（只）；0 表示不限
  const MIANMIAN_MAX_PRESETS = [10, 20, 50, 100]; // 菜单里可选的上限档位（另有“不限”）
  const MIANMIAN_LUCKY_RATE = 0.1;
  const SETTINGS_KEY = 'mcdragonrising.v0.8.settings';
  const HOUSE_MAX_LEVEL = 3;
  const HOUSE_POP = [0, 4, 6, 8];
  const HOUSE_UPGRADE_COST = [0, 0, 120, 260];
  const SHICHEN = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];

  // v0.8：物资产出建筑 → 库存物资（每秒产量）
  const GOODS_PRODUCTION = {
    farm: { good: 'grain', rate: 0.5 },
    lumbermill: { good: 'wood', rate: 0.5 },
    coalmine: { good: 'coal', rate: 0.4 },
    ironmine: { good: 'iron', rate: 0.3 },
    clothier: { good: 'cloth', rate: 0.35 }
  };
  const GOODS_NAMES = { grain: '粮食', wood: '木材', stone: '石料', cloth: '布匹', fish: '鱼干', coal: '煤', iron: '铁', gem: '钻石' };

  // v0.8：外贸诸城（送礼可提升关系，关系足够即有机会建交；建交后商队会来贸易站）
  const FOREIGN_CITIES = [
    { id: 'luoyang', name: '东都洛阳', specialty: 'cloth', likes: ['cloth', 'grain'], desc: '牡丹花城，喜爱绫罗绸缎与五谷' },
    { id: 'jinling', name: '金陵', specialty: 'fish', likes: ['fish', 'wood'], desc: '江南佳丽地，嗜食鱼干、好木料' },
    { id: 'dali', name: '大理', specialty: 'iron', likes: ['iron', 'coal'], desc: '苍山洱海，矿产丰饶，喜铁与煤' },
    { id: 'xiyu', name: '西域龟兹', specialty: 'gem', likes: ['gem', 'cloth'], desc: '丝路重镇，珍爱宝石与锦缎' },
    { id: 'quanzhou', name: '泉州', specialty: 'wood', likes: ['wood', 'fish'], desc: '海上丝路起点，好木材与海味' }
  ];
  const CAVE_COOLDOWN = 25;               // 每次派队探索洞穴后的冷却（秒）
  const CAVE_TEAM_COST = 20;              // 每次派队花费银两
  const FISH_INTERVAL = 25;               // 河边钓鱼老头送鱼干间隔（秒）
  const CARAVAN_INTERVAL = 40;            // 建交商队到访间隔（秒）
  const CARAVAN_TTL = 75;                 // 商队停留时间（秒）
  const CITY_GIFT_INTERVAL = 45;          // 建交城市遣使回礼间隔（秒）

  // 随机事件表
  const EVENTS = [
    { id: 'weather', w: 10, run: function (g) { g.addMod('weather', '风调雨顺', 'farm', 2, 40); return { kind: 'good', text: '风调雨顺，农田收成翻倍（40 秒）' }; } },
    { id: 'caravan', w: 10, run: function (g) { g.addMod('caravan', '商旅云集', 'shop', 1.6, 40); return { kind: 'good', text: '商旅云集，商铺生意红火（40 秒）' }; } },
    { id: 'fair', w: 9, run: function (g) { g.addMod('fair', '庙会盛况', 'teahouse', 1.8, 35); return { kind: 'good', text: '庙会盛况，茶馆宾客盈门（35 秒）' }; } },
    { id: 'market', w: 8, run: function (g) { g.addMod('market', '集市开张', 'all', 1.25, 30); return { kind: 'good', text: '集市开张，全城进项 +25%（30 秒）' }; } },
    { id: 'locust', w: 7, run: function (g) {
      const hasGarden = g.hasBuilding('garden') || g.hasBuilding('park');
      g.addMod('locust', '蝗灾', 'farm', hasGarden ? 0.6 : 0.3, 30);
      return { kind: 'warn', text: '蝗虫过境，农田减产（30 秒）' + (hasGarden ? '；幸有园林，灾情稍缓' : '') };
    } },
    { id: 'plague', w: 6, run: function (g) {
      if (g.hasBuilding('clinic')) return { kind: 'good', text: '时疫来袭，医馆悬壶济世、救死扶伤，疫情未起' };
      g.addMod('plague', '瘟疫', 'all', 0.6, 30);
      return { kind: 'warn', text: '瘟疫流行，百业萧条（30 秒）—— 建有医馆可免' };
    } },
    { id: 'reward', w: 6, run: function (g) { const gain = 40 + g.totalPop() * 3; g.silver += gain; return { kind: 'good', text: '朝廷嘉奖善政，赏银 ' + Math.round(gain) + ' 两' }; } },
    { id: 'refugee', w: 5, run: function (g) { g.silver += 25; return { kind: 'good', text: '流民来投，添丁进口，带来 25 两' }; } },
    { id: 'bandit', w: 5, run: function (g) {
      if (g.hasBuilding('bank')) { g.silver = Math.max(0, g.silver - 10); return { kind: 'warn', text: '盗匪出没，钱庄护院得力，仅损 10 两' }; }
      const loss = Math.min(60, Math.floor(g.silver * 0.08));
      g.silver = Math.max(0, g.silver - loss);
      return { kind: 'warn', text: '盗匪出没，被劫去 ' + loss + ' 两' };
    } },
    { id: 'scholar', w: 4, run: function (g) {
      if (g.hasBuilding('attic')) { g.silver += 180; return { kind: 'good', text: '名士登阁楼讲学，士绅捐助 180 两' }; }
      g.silver += 35; return { kind: 'good', text: '名士到访，留下 35 两润笔' };
    } },
    { id: 'drought', w: 5, run: function (g) { g.addMod('drought', '旱灾', 'farm', 0.5, 30); return { kind: 'warn', text: '天旱少雨，农田减产（30 秒）' }; } },
    { id: 'flood', w: 4, run: function (g) { g.addMod('flood', '水患', 'shop', 0.75, 30); return { kind: 'warn', text: '河水泛滥，商铺受损（30 秒）' }; } },
    { id: 'snow', w: 5, run: function (g) {
      g.addMod('snow', '瑞雪兆丰年', 'farm', 1.4, 30); g.addMod('snow2', '瑞雪兆丰年', 'all', 1.1, 30);
      return { kind: 'good', text: '瑞雪兆丰年，农田 +40%，全城 +10%（30 秒）' };
    } },
    { id: 'harmony', w: 5, run: function (g) { g.addMod('harmony', '河清海晏', 'all', 1.3, 25); return { kind: 'good', text: '河清海晏，天下太平，全城进项 +30%（25 秒）' }; } },
    { id: 'kids', w: 4, cond: function (g) { return g.totalPop() > 0; }, run: function (g) { g.silver += 8; return { kind: 'info', text: '孩童在街巷嬉戏，市井平添几分热闹' }; } }
  ];

  function Game() {
    this.world = new World();
    this.net = new Net(this);
    this.ui = null;
    this.silver = 300;
    this.unlocked = { jiangnan: true };
    this.mapsData = {};             // mapId -> {buildings:[], roads:[[cx,cz]], bridges:[[cx,cz]]}
    this.currentMapId = Maps.start;
    this.selected = null;           // 建筑 id | 'remove' | null
    this.ghostRot = 0;
    this.keys = {};
    this.camYaw = 0.62;
    this.camDist = 48;
    this.camPitch = 0.78;
    this.camTarget = new T.Vector3(24, 1, 12);
    this.mouse = { down: false, button: 0, x: 0, y: 0, sx: 0, sy: 0, moved: false, painting: false, dragMode: null, lastCell: null };
    this.raycaster = new T.Raycaster();
    this.ndc = new T.Vector2();
    this.hover = null;
    this._lastRemoveKey = null;
    this.lastFrame = performance.now();
    this.elapsed = 0;
    this.mods = [];
    this.eventTimer = 20;
    this.accSilver = 0;
    this._idxCache = {};
    this._lastSave = 0;
    this.logEntries = [];
    this._modsSig = '';
    this._paintStop = false;
    // 突发任务
    this.activeQuest = null;
    this.pendingQuest = null;
    this.questTimer = 18;
    this.recentQuests = [];
    this._questSig = '';
    this._questSaveAt = 0;
    // v0.6
    this.goals = new Goals.Class(this);
    this.cases = new Cases.Class(this);
    this.tax = 'mid';
    this.paused = false;
    this.sfxMuted = false;
    this.gameOver = false;
    this.victory = false;
    this.hadPop = false;
    this.playerName = '';
    this.inventory = { grain: 12, wood: 10, stone: 8, cloth: 5, fish: 4, coal: 0, iron: 0, gem: 0 };
    this.goodAcc = {};              // v0.8：物资产出的小数累加器
    this.tradeOffers = [];
    this._goalSig = '';
    this._needSig = '';
    this._priceCheckAt = 0;
    // v0.7：棉绵与房屋升级
    this.mianmianHits = 0;
    this.mianmianLuckyHits = 0;
    this._mmHitAtDown = false;
    this.MIANMIAN_COST = MIANMIAN_COST;
    this.MIANMIAN_MAX = MIANMIAN_MAX;
    this.MIANMIAN_MAX_PRESETS = MIANMIAN_MAX_PRESETS.slice();
    this.MIANMIAN_LUCKY_RATE = MIANMIAN_LUCKY_RATE;
    this.HOUSE_MAX_LEVEL = HOUSE_MAX_LEVEL;
    this.mianmianLimit = MIANMIAN_MAX;      // 玩家可调：每图棉绵上限，0 = 不限
    // v0.8：存档 / 自动存档开关
    this.autoSaveEnabled = true;            // 自动存档开关（每 3 秒新建一个存档）
    this.currentSaveId = null;              // 当前读取的存档 id
    this._autoSaveAt = Date.now();
    this._dirty = false;
    // v0.8：外贸建交 / 商队 / 洞穴探险 / 钓鱼老头
    this.diplomacy = {};                    // cityId -> { relation, established, gifts }
    this.caravans = [];                     // 来访商队 [{ id, cityId, cityName, good, count, wantSilver, ttl }]
    this.caveRuns = {};                     // 'mapId:idx' -> 剩余冷却秒数
    this.fishTimer = FISH_INTERVAL;
    this.caravanTimer = 20;
    this.cityGiftTimer = 30;                // v0.8.2：建交城市遣使回礼倒计时（秒）
    this.visit = null;                      // 联机互访状态 { hostName, hostId, active, canHelp, pendingHelp, own }
    this.helpRequests = [];                 // 收到的协助建造请求 [{ id, name }]
    this._initDiplomacy();
    this.loadSettings();
  }

  // v0.8：初始化外贸诸城状态
  Game.prototype._initDiplomacy = function () {
    const self = this;
    FOREIGN_CITIES.forEach(function (c) {
      if (!self.diplomacy[c.id]) self.diplomacy[c.id] = { relation: 0, established: false, gifts: 0 };
    });
  };

  /* ---------- 初始化 ---------- */
  Game.prototype.init = function () {
    const self = this;
    setTimeout(function () {
      const l = document.getElementById('loading');
      if (l && l.parentNode) { l.classList.add('hide'); setTimeout(function () { if (l.parentNode) l.parentNode.removeChild(l); }, 600); }
    }, 12000);
    try {
      this.load();
      try {
        const savedName = localStorage.getItem(PLAYER_KEY) || localStorage.getItem('mcdragonrising.v0.6.player');
        if (savedName) { this.playerName = savedName; this.net.name = savedName; }
      } catch (e) {}
      this.world.initRenderer(document.getElementById('viewport'));
      this.world.setUnlockedGetter(function (id) { return self.isUnlocked(id); });
      const run = function () {
        try {
          self.world.loadMap(self.currentMapId, self.mapData(self.currentMapId), function (id) { return self.isUnlocked(id); });
          self.world.onMianmianCaught = function (entry) { self.onMianmianCaught(entry); };
          self.refreshNpcPortals();
          self.recomputeConnectivity(self.currentMapId, false);
          self.ui = new UI(self);
          self.ui.buildList();
          self.ui.mapList();
          self.ui.updateStats();
          self.ui.renderLogAll();
          self.ui.renderBuffs(self.mods);
          self.ui.renderQuest(true);
          self.ui.renderLogin();
          self.ui.renderGoals();
          self.ui.renderNeeds();
          self.ui.renderWonders();
          self.ui.renderCases();
          self.ui.renderTrade();
          self.bindInput();
          self.applyMapView(self.currentMapId, true);
          self.updateCamera(0);
          self.world.setSunTarget(self.camTarget.x, self.camTarget.z);
          self.hideLoading();
          self.log('欢迎来到 MC龙之崛起 v0.8.2（上帝视角）', 'good');
          self.log('先选「道路」拖拽铺路，再选建筑放在道路旁才会产出银两', 'info');
          self.log('点击传送门可前往其他舆图，每座传送门需 750 两解锁', 'info');
          self.log('右上「存档」可随时新建/读取/复制/删除存档；自动存档每 3 秒新建一个，不再覆盖', 'info');
          self.log('新：伐木场/煤矿厂/铁矿厂/布庄产出物资，洞穴探险可寻钻石，外贸建交后商队来访贸易站', 'info');
          self.log('新：点击棉绵可以拍它（可放在道路上）；联机支持共建城市与互访协助（需同意）', 'info');
          self.autoCheckOTA();
          requestAnimationFrame(function (t) { self.loop(t); });
        } catch (e) {
          console.error('[MC龙之崛起] 初始化失败：' + (e && e.stack || e));
          const l = document.getElementById('loading');
          if (l && l.parentNode) l.parentNode.removeChild(l);
        }
      };
      if (global.MCTex && global.MCTex.loadAll) global.MCTex.loadAll().then(run, run);
      else run();
    } catch (e) {
      console.error('[MC龙之崛起] 初始化失败：' + (e && e.stack || e));
      const l = document.getElementById('loading');
      if (l && l.parentNode) l.parentNode.removeChild(l);
    }
  };

  Game.prototype.hideLoading = function () {
    window.__MC_READY = true;
    console.log('[MC龙之崛起] v0.8.2 初始化完成，3D 场景已就绪。');
    const l = document.getElementById('loading');
    if (!l) return;
    setTimeout(function () { l.classList.add('hide'); }, 200);
    setTimeout(function () { if (l.parentNode) l.parentNode.removeChild(l); }, 800);
  };

  /* ---------- 存档 / 读档 ---------- */
  Game.prototype.snapshot = function () {
    return {
      v: 8, savedAt: Date.now(),
      silver: this.silver,
      unlocked: JSON.parse(JSON.stringify(this.unlocked)),
      mapsData: JSON.parse(JSON.stringify(this.mapsData)),
      currentMapId: this.currentMapId,
      elapsed: this.elapsed,
      mods: JSON.parse(JSON.stringify(this.mods || [])),
      quest: this.activeQuest ? JSON.parse(JSON.stringify(this.activeQuest)) : null,
      questTimer: this.questTimer,
      recentQuests: (this.recentQuests || []).slice(-5),
      logEntries: (this.logEntries || []).slice(-60),
      goals: JSON.parse(JSON.stringify(this.goals.state || {})),
      cases: (this.cases.records || []).slice(0, 20),
      caseCount: this.cases.nextId,
      tax: this.tax, paused: this.paused, victory: this.victory, gameOver: this.gameOver,
      playerName: this.playerName,
      inventory: JSON.parse(JSON.stringify(this.inventory || {})),
      goodAcc: JSON.parse(JSON.stringify(this.goodAcc || {})),
      tradeOffers: (this.tradeOffers || []).slice(0, 12),
      mianmianHits: this.mianmianHits || 0,
      mianmianLuckyHits: this.mianmianLuckyHits || 0,
      diplomacy: JSON.parse(JSON.stringify(this.diplomacy || {})),
      caravans: JSON.parse(JSON.stringify(this.caravans || [])),
      cityGiftTimer: this.cityGiftTimer,
      caveRuns: JSON.parse(JSON.stringify(this.caveRuns || {}))
    };
  };
  // v0.8：所有玩法操作只标记“有改动”，真正写盘由自动存档（每 3 秒新建一个存档）或玩家手动保存完成
  Game.prototype.save = function () {
    this._dirty = true;
  };
  // 将一份存档数据应用到当前游戏；boot=true 时仅恢复数据（世界由 init 随后加载）
  Game.prototype.applySnapshot = function (d, boot) {
    if (!d || typeof d !== 'object' || !d.mapsData || typeof d.mapsData !== 'object') return false;
    const self = this;
    this.silver = (typeof d.silver === 'number' && isFinite(d.silver)) ? Math.max(0, d.silver) : 0;
    this.unlocked = {};
    if (d.unlocked && typeof d.unlocked === 'object') {
      Object.keys(d.unlocked).forEach(function (k) { if (d.unlocked[k]) self.unlocked[k] = true; });
    }
    this.unlocked.jiangnan = true;
    this.mapsData = JSON.parse(JSON.stringify(d.mapsData));
    // v0.8：兼容旧存档 —— 奇迹建筑缺少 done 字段时按施工剩余时间补齐，避免误判为“未建成”
    Object.keys(this.mapsData).forEach(function (mid) {
      const md = self.mapsData[mid];
      if (!md || !Array.isArray(md.buildings)) return;
      md.buildings.forEach(function (b) {
        const def = b && B.get(b.type);
        if (def && def.wonder && b.done === undefined) b.done = !(b.buildLeft > 0);
      });
    });
    this.currentMapId = (d.currentMapId && Maps.get(d.currentMapId).id === d.currentMapId) ? d.currentMapId : Maps.start;
    this.elapsed = (typeof d.elapsed === 'number' && isFinite(d.elapsed)) ? Math.max(0, d.elapsed) : 0;
    this.mods = [];
    if (Array.isArray(d.mods)) {
      d.mods.forEach(function (m) {
        if (m && m.id && typeof m.remain === 'number' && m.remain > 0) {
          self.mods.push({ id: m.id, label: m.label || m.id, cat: m.cat || 'all', mult: m.mult || 1, remain: m.remain, duration: m.duration || m.remain });
        }
      });
    }
    this.recentQuests = Array.isArray(d.recentQuests) ? d.recentQuests.slice(-5) : [];
    this.questTimer = (typeof d.questTimer === 'number' && isFinite(d.questTimer)) ? Math.max(1, d.questTimer) : 18;
    this.activeQuest = null;
    if (d.quest && typeof d.quest === 'object' && d.quest.title && typeof d.quest.need === 'number') {
      const q = JSON.parse(JSON.stringify(d.quest));
      q.progress = typeof q.progress === 'number' ? q.progress : 0;
      q.remain = typeof q.remain === 'number' ? Math.max(1, q.remain) : (q.time || 120);
      q.reward = typeof q.reward === 'number' ? q.reward : 0;
      this.activeQuest = q;
    }
    this.pendingQuest = null;
    if (Array.isArray(d.logEntries)) {
      this.logEntries = d.logEntries.filter(function (e) { return e && typeof e.text === 'string'; }).slice(-60);
    } else {
      this.logEntries = [];
    }
    this._idxCache = {};
    this._lastRemoveKey = null;
    this._modsSig = '';
    this._questSig = '';
    this._goalSig = '';
    this.goals.state = (d.goals && typeof d.goals === 'object') ? JSON.parse(JSON.stringify(d.goals)) : {};
    this.cases.records = Array.isArray(d.cases) ? d.cases.slice(0, 20) : [];
    this.cases.nextId = typeof d.caseCount === 'number' ? d.caseCount : (this.cases.records.length + 1);
    this.tax = TAXES.some(function (t) { return t.id === d.tax; }) ? d.tax : 'mid';
    this.paused = !!d.paused;
    this.victory = !!d.victory;
    this.gameOver = !!d.gameOver;
    this.playerName = String(d.playerName || '');
    if (d.inventory && typeof d.inventory === 'object') {
      Object.keys(this.inventory).forEach(function (k) {
        if (typeof d.inventory[k] === 'number') self.inventory[k] = Math.max(0, Math.floor(d.inventory[k]));
      });
    }
    this.tradeOffers = Array.isArray(d.tradeOffers) ? d.tradeOffers.slice(0, 12) : [];
    this.mianmianHits = (typeof d.mianmianHits === 'number' && isFinite(d.mianmianHits)) ? Math.max(0, Math.floor(d.mianmianHits)) : 0;
    this.mianmianLuckyHits = (typeof d.mianmianLuckyHits === 'number' && isFinite(d.mianmianLuckyHits)) ? Math.max(0, Math.floor(d.mianmianLuckyHits)) : 0;
    // v0.8：外贸 / 商队 / 洞穴 / 物资累加器
    this.diplomacy = {};
    this._initDiplomacy();
    if (d.diplomacy && typeof d.diplomacy === 'object') {
      Object.keys(d.diplomacy).forEach(function (cid) {
        const src = d.diplomacy[cid];
        if (!src || typeof src !== 'object') return;
        const cur = self.diplomacy[cid] || (self.diplomacy[cid] = { relation: 0, established: false, gifts: 0 });
        cur.relation = (typeof src.relation === 'number' && isFinite(src.relation)) ? Math.max(0, Math.min(100, Math.floor(src.relation))) : 0;
        cur.established = !!src.established;
        cur.gifts = (typeof src.gifts === 'number' && isFinite(src.gifts)) ? Math.max(0, Math.floor(src.gifts)) : 0;
      });
    }
    this.caravans = Array.isArray(d.caravans) ? d.caravans.filter(function (c) { return c && c.cityId && c.good; }).slice(0, 8) : [];
    this.caveRuns = {};
    if (d.caveRuns && typeof d.caveRuns === 'object') {
      Object.keys(d.caveRuns).forEach(function (k) {
        const v = Number(d.caveRuns[k]);
        if (Number.isFinite(v) && v > 0) self.caveRuns[k] = v;
      });
    }
    this.goodAcc = {};
    if (d.goodAcc && typeof d.goodAcc === 'object') {
      Object.keys(d.goodAcc).forEach(function (k) {
        const v = Number(d.goodAcc[k]);
        if (Number.isFinite(v) && v > 0) self.goodAcc[k] = v;
      });
    }
    this.fishTimer = FISH_INTERVAL;
    this.caravanTimer = CARAVAN_INTERVAL;
    this.cityGiftTimer = (typeof d.cityGiftTimer === 'number' && isFinite(d.cityGiftTimer) && d.cityGiftTimer > 0) ? Math.min(120, d.cityGiftTimer) : 30;
    this.travelers = {};
    this.hadPop = this.rawPop() > 0;
    if (this.playerName) this.net.name = this.playerName;
    if (boot) return true;
    // 运行时读档：重建当前地图、界面与相机
    this.selected = null;
    this.hover = null;
    this.ghostRot = 0;
    this._lastSave = Date.now();
    this.accSilver = 0;
    this.cases.clear();
    this.world.setGhost(null, 0);
    this.world.loadMap(this.currentMapId, this.mapData(this.currentMapId), function (id) { return self.isUnlocked(id); });
    this.refreshNpcPortals();
    this.recomputeConnectivity(this.currentMapId, false);
    this.applyMapView(this.currentMapId, true);
    this.updateCamera(0);
    this.world.setSunTarget(this.camTarget.x, this.camTarget.z);
    if (this.ui) {
      this.ui.hide('dlg-end');
      this.ui.buildList();
      this.ui.mapList();
      this.ui.updateStats();
      this.ui.renderLogAll();
      this.ui.renderBuffs(this.mods);
      this.ui.renderQuest(true);
      this.ui.updateCursorHint();
      this.ui.renderGoals();
      this.ui.renderNeeds();
      this.ui.renderWonders();
      this.ui.renderCases();
      this.ui.renderTrade();
      this.ui.renderLogin();
      this.ui.renderPause();
      this.ui.renderTax();
      if (this.gameOver) this.ui.showEnd(false);
    }
    return true;
  };
  /* ---------- v0.8：无限存档系统（localStorage 独立 key，永不覆盖） ---------- */
  Game.prototype.saveKey = function (id) { return SAVE_PREFIX + id; };
  Game.prototype.newSaveId = function () {
    return 'S' + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36);
  };
  Game.prototype._stampShort = function (ts) {
    const d = new Date(ts || Date.now());
    const pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  };
  Game.prototype._readSaveIndex = function () {
    try {
      const raw = localStorage.getItem(SAVE_INDEX_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.filter(function (m) { return m && m.id && m.name; });
    } catch (e) { return []; }
  };
  Game.prototype._writeSaveIndex = function (list) {
    try { localStorage.setItem(SAVE_INDEX_KEY, JSON.stringify(list)); return true; } catch (e) { return false; }
  };
  Game.prototype.listSaves = function () {
    return this._readSaveIndex().slice().sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); });
  };
  Game.prototype.saveMeta = function (id) {
    const list = this._readSaveIndex();
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  };
  Game.prototype.readSave = function (id) {
    if (!id) return null;
    try {
      const raw = localStorage.getItem(this.saveKey(id));
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  };
  // 把快照摘要写入存档元数据（列表显示用）
  Game.prototype._fillMeta = function (meta, snap) {
    const sum = this.slotSummary(snap) || {};
    meta.silver = sum.silver || 0;
    meta.mapName = sum.mapName || '';
    meta.day = sum.day || 1;
    meta.buildings = sum.buildings || 0;
    meta.roads = sum.roads || 0;
    meta.bridges = sum.bridges || 0;
    meta.unlocked = sum.unlocked || 1;
    meta.mianmians = sum.mianmians || 0;
    return meta;
  };
  // 本地存储满时，仅清理最旧的“自动存档”（手动存档永不删除），保证新存档能写入
  Game.prototype._pruneOldAutoSaves = function (protectId) {
    const list = this._readSaveIndex();
    const autos = list.filter(function (m) { return m.auto && m.id !== protectId; }).sort(function (a, b) { return (a.savedAt || 0) - (b.savedAt || 0); });
    if (!autos.length) return 0;
    const victim = autos[0];
    try { localStorage.removeItem(this.saveKey(victim.id)); } catch (e) {}
    this._writeSaveIndex(list.filter(function (m) { return m.id !== victim.id; }));
    return 1;
  };
  Game.prototype._storeSave = function (meta, snap) {
    const raw = JSON.stringify(snap);
    let ok = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      try { localStorage.setItem(this.saveKey(meta.id), raw); ok = true; break; }
      catch (e) { if (!this._pruneOldAutoSaves(meta.id)) break; }
    }
    if (!ok) return false;
    const list = this._readSaveIndex().filter(function (m) { return m.id !== meta.id; });
    list.push(meta);
    if (!this._writeSaveIndex(list)) {
      for (let i = 0; i < 30 && !this._writeSaveIndex(list); i++) this._pruneOldAutoSaves(meta.id);
    }
    return true;
  };
  // 新建一个存档（永不覆盖已有存档）；name 为空时按“手动存档/自动存档 + 时间”自动命名
  Game.prototype.createSave = function (name, opts) {
    opts = opts || {};
    const now = Date.now();
    const auto = !!opts.auto;
    let nm = String(name || '').trim().slice(0, 40);
    if (!nm) nm = (auto ? '自动存档 ' : '手动存档 ') + this._stampShort(now);
    const used = {};
    this._readSaveIndex().forEach(function (m) { used[m.name] = true; });
    let base = nm, n = 2;
    while (used[nm]) { nm = base + ' #' + (n++); }
    const snap = this.snapshot();
    snap.name = nm;
    const meta = { id: this.newSaveId(), name: nm, savedAt: now, auto: auto };
    this._fillMeta(meta, snap);
    if (!this._storeSave(meta, snap)) return null;
    return meta;
  };
  // 玩家点「保存」：新建一个存档并设为当前存档
  Game.prototype.saveNew = function (name) {
    const meta = this.createSave(name, { auto: false });
    if (!meta) { U.toast('存档失败：本地存储空间不足，可删除部分旧存档后重试', 'warn'); return null; }
    this.currentSaveId = meta.id;
    this._lastSaveId = meta.id;
    this._dirty = false;
    this._autoSaveAt = Date.now();
    this.saveSettings();
    this.log('已新建存档「' + meta.name + '」', 'good');
    U.toast('已新建存档「' + meta.name + '」', 'good');
    if (this.ui && this.ui.renderSlots) this.ui.renderSlots();
    return meta;
  };
  Game.prototype.loadSave = function (id) {
    const d = this.readSave(id);
    if (!d) { U.toast('该存档不存在或已损坏', 'warn'); return false; }
    if (!this.applySnapshot(d, false)) { U.toast('存档损坏，无法读取', 'warn'); return false; }
    const meta = this.saveMeta(id);
    this.currentSaveId = id;
    this._lastSaveId = id;
    this._autoSaveAt = Date.now();
    this._dirty = false;
    this.saveSettings();
    const nm = meta ? meta.name : '存档';
    this.log('已读取存档「' + nm + '」', 'good');
    U.toast('已读取存档「' + nm + '」', 'good');
    if (this.ui && this.ui.renderSlots) this.ui.renderSlots();
    return true;
  };
  // 复制存档：新增一份独立副本，原存档保持不变
  Game.prototype.duplicateSave = function (id) {
    const d = this.readSave(id);
    if (!d) { U.toast('要复制的存档不存在', 'warn'); return null; }
    const meta = this.saveMeta(id);
    const now = Date.now();
    let nm = ((meta && meta.name) || '存档') + ' 副本';
    const used = {};
    this._readSaveIndex().forEach(function (m) { used[m.name] = true; });
    let base = nm, n = 2;
    while (used[nm]) { nm = base + ' #' + (n++); }
    const copy = JSON.parse(JSON.stringify(d));
    copy.savedAt = now; copy.name = nm;
    const nmMeta = { id: this.newSaveId(), name: nm, savedAt: now, auto: false };
    this._fillMeta(nmMeta, copy);
    if (!this._storeSave(nmMeta, copy)) { U.toast('复制失败：本地存储空间不足', 'warn'); return null; }
    this.log('已复制存档「' + ((meta && meta.name) || id) + '」→「' + nm + '」', 'good');
    U.toast('已新增存档副本「' + nm + '」', 'good');
    if (this.ui && this.ui.renderSlots) this.ui.renderSlots();
    return nmMeta;
  };
  Game.prototype.deleteSave = function (id) {
    const meta = this.saveMeta(id);
    try { localStorage.removeItem(this.saveKey(id)); } catch (e) {}
    this._writeSaveIndex(this._readSaveIndex().filter(function (m) { return m.id !== id; }));
    if (this.currentSaveId === id) this.currentSaveId = null;
    this.log('已删除存档「' + (meta ? meta.name : id) + '」', 'info');
    if (this.ui && this.ui.renderSlots) this.ui.renderSlots();
    return true;
  };
  // 自动存档开关
  Game.prototype.setAutoSave = function (on, silent) {
    this.autoSaveEnabled = !!on;
    this._autoSaveAt = Date.now();
    if (!silent) {
      this.saveSettings();
      const txt = this.autoSaveEnabled ? '自动存档已开启：每 3 秒新建一个存档（不覆盖旧存档）' : '自动存档已关闭：改为手动存档，点「存档」新建存档';
      this.log(txt, 'info');
      if (U.toast) U.toast(txt);
      if (this.ui && this.ui.syncAutoSave) this.ui.syncAutoSave();
    }
    return this.autoSaveEnabled;
  };
  // 主循环每帧调用：自动存档开启时每 3 秒新建一个存档
  Game.prototype.autoSaveTick = function (now) {
    now = now || Date.now();
    if (!this.autoSaveEnabled) { this._autoSaveAt = now; return null; }
    if (this.paused || this.gameOver) { this._autoSaveAt = now; return null; }
    if (now - this._autoSaveAt < AUTO_SAVE_INTERVAL) return null;
    this._autoSaveAt = now;
    const meta = this.createSave('', { auto: true });
    if (!meta) {
      if (!this._autoWarned) {
        this._autoWarned = true;
        this.log('自动存档失败：本地存储空间不足（可在存档面板删除旧存档，或关闭自动存档改为手动存档）', 'warn');
      }
      return null;
    }
    this._autoWarned = false;
    this._dirty = false;
    if (this.ui && this.ui.renderSlots && this.ui.$ && this.ui.$('dlg-save') && this.ui.$('dlg-save').style.display !== 'none') this.ui.renderSlots();
    return meta;
  };
  // 把旧版（v0.5/v0.6/v0.7）的自动存档与栏位迁移为 v0.8 的独立存档（仅在尚无 v0.8 存档时执行一次，不删除旧数据）
  Game.prototype._migrateLegacySaves = function () {
    try {
      if (this._readSaveIndex().length) return 0;
      let n = 0;
      const self = this;
      const add = function (raw, name, auto) {
        if (!raw) return;
        let d; try { d = JSON.parse(raw); } catch (e) { return; }
        if (!d || typeof d !== 'object' || !d.mapsData) return;
        const ts = (typeof d.savedAt === 'number' && d.savedAt > 0) ? d.savedAt : Date.now();
        d.name = name;
        const meta = { id: self.newSaveId(), name: name, savedAt: ts, auto: !!auto };
        self._fillMeta(meta, d);
        if (self._storeSave(meta, d)) n++;
      };
      add(localStorage.getItem(LEGACY_SAVE_KEY), 'v0.7 自动存档', true);
      for (let i = 0; i < LEGACY_SLOT_COUNT; i++) add(localStorage.getItem(LEGACY_SLOT_PREFIX + i), 'v0.7 栏位 ' + (i + 1), false);
      const legacyNames = ['v0.6', 'v0.5'];
      for (let k = 0; k < LEGACY_KEYS.length; k++) add(localStorage.getItem(LEGACY_KEYS[k]), legacyNames[k] + ' 自动存档', true);
      for (let k = 0; k < LEGACY_SLOT_PREFIXES.length; k++) {
        for (let i = 0; i < LEGACY_SLOT_COUNT; i++) add(localStorage.getItem(LEGACY_SLOT_PREFIXES[k] + i), legacyNames[k] + ' 栏位 ' + (i + 1), false);
      }
      return n;
    } catch (e) { return 0; }
  };
  // 启动时读档：优先上次读取/保存的存档，其次最新存档；没有存档则新开一局
  Game.prototype.load = function () {
    try {
      this._migrateLegacySaves();
      const list = this.listSaves();
      if (!list.length) return;
      let target = null;
      const last = this._lastSaveId || this.currentSaveId;
      if (last) target = list.find(function (m) { return m.id === last; }) || null;
      if (!target) target = list[0];
      const d = this.readSave(target.id);
      if (d && this.applySnapshot(d, true)) {
        this.currentSaveId = target.id;
        this._lastSaveId = target.id;
      }
    } catch (e) {}
  };
  Game.prototype.slotSummary = function (d) {
    if (!d || typeof d !== 'object') return null;
    const map = Maps.get(d.currentMapId);
    let bCount = 0, rCount = 0, brCount = 0, mmCount = 0;
    Object.keys(d.mapsData || {}).forEach(function (k) {
      const m = d.mapsData[k] || {};
      bCount += (m.buildings || []).length;
      rCount += (m.roads || []).length;
      brCount += (m.bridges || []).length;
      if (Array.isArray(m.mianmians)) mmCount += m.mianmians.length;
    });
    return {
      savedAt: d.savedAt || 0, silver: Math.floor(d.silver || 0), mapName: map ? map.name : '江南水乡',
      day: 1 + Math.floor((d.elapsed || 0) / 60), buildings: bCount, roads: rCount, bridges: brCount,
      unlocked: Object.keys(d.unlocked || {}).length, quest: d.quest ? d.quest.title : '',
      mianmians: mmCount
    };
  };
  Game.prototype.exportSaveFile = function () {
    try {
      const snap = this.snapshot();
      const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      const d = new Date();
      const pad = function (n) { return (n < 10 ? '0' : '') + n; };
      a.href = URL.createObjectURL(blob);
      a.download = 'MC龙之崛起存档-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.json';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); if (a.parentNode) a.parentNode.removeChild(a); }, 500);
      this.log('已导出存档文件', 'good');
      U.toast('已导出存档文件', 'good');
      return true;
    } catch (e) { U.toast('导出失败：' + (e && e.message || e), 'warn'); return false; }
  };
  Game.prototype.importSaveFile = function (text) {
    try {
      const d = JSON.parse(text);
      if (!d || typeof d !== 'object' || !d.mapsData) throw new Error('存档内容无效');
      if (!this.applySnapshot(d, false)) throw new Error('存档内容无效');
      // 导入不覆盖任何已有存档：新增一份独立存档
      const meta = this.createSave((d.name ? d.name + '（导入）' : '导入存档'), { auto: false });
      if (meta) { this.currentSaveId = meta.id; this._lastSaveId = meta.id; this.saveSettings(); }
      this.log('已导入存档文件' + (meta ? '，新建存档「' + meta.name + '」' : ''), 'good');
      U.toast('已导入存档' + (meta ? '「' + meta.name + '」' : ''), 'good');
      if (this.ui && this.ui.renderSlots) this.ui.renderSlots();
      return true;
    } catch (e) { U.toast('导入失败：' + (e && e.message || e), 'warn'); return false; }
  };
  Game.prototype.exportState = function () {
    return { mapsData: this.mapsData, unlocked: this.unlocked };
  };
  // 合并地图数据：保留双方已有的棉绵（按 id 去重），避免读入房主布局时把自己的棉绵弄丢
  Game.prototype._mergeMianmians = function (target, source) {
    if (!Array.isArray(source)) return;
    if (!Array.isArray(target.mianmians)) target.mianmians = [];
    source.forEach(function (r) {
      if (!r || typeof r.x !== 'number' || typeof r.z !== 'number') return;
      if (!target.mianmians.some(function (x) { return x && ((r.id && x.id === r.id) || (x.x === r.x && x.z === r.z)); })) {
        target.mianmians.push(r);
      }
    });
  };
  Game.prototype.importState = function (data) {
    if (!data || !data.mapsData) return;
    // 仅在本地尚无建造时接受房主同步（共建城市）；参观模式由 importVisitState 处理
    let hasAny = false;
    Object.keys(this.mapsData).forEach(function (k) {
      const m = this.mapsData[k];
      if ((m.buildings && m.buildings.length) || (m.roads && m.roads.length) || (m.bridges && m.bridges.length)) hasAny = true;
    }.bind(this));
    if (hasAny) return;
    // 记住自己原有的棉绵，合并进房主布局，绝不丢失
    const own = {};
    const self = this;
    Object.keys(this.mapsData).forEach(function (k) { own[k] = (self.mapsData[k] && self.mapsData[k].mianmians) || []; });
    this.mapsData = JSON.parse(JSON.stringify(data.mapsData));
    Object.keys(own).forEach(function (k) {
      if (own[k].length) self._mergeMianmians(self.mapData(k), own[k]);
    });
    if (data.unlocked) this.unlocked = data.unlocked;
    this._idxCache = {};
    this.world.loadMap(this.currentMapId, this.mapData(this.currentMapId), (id) => this.isUnlocked(id));
    this.recomputeConnectivity(this.currentMapId, false);
    this.ui.mapList(); this.ui.updateStats();
    this.log('已同步房主的城镇布局', 'info');
  };

  /* ---------- 日志 ---------- */
  Game.prototype.clockStr = function () {
    const day = 1 + Math.floor(this.elapsed / 60);
    const idx = Math.floor((this.elapsed % 60) / 5) % 12;
    return '第' + day + '日·' + SHICHEN[idx] + '时';
  };
  Game.prototype.log = function (text, kind) {
    const entry = { t: this.clockStr(), text: text, kind: kind || 'info' };
    this.logEntries.push(entry);
    if (this.logEntries.length > 160) this.logEntries.shift();
    if (this.ui) this.ui.appendLog(entry);
  };

  /* ---------- 地图数据与索引 ---------- */
  Game.prototype.mapData = function (mapId) {
    if (!this.mapsData[mapId]) this.mapsData[mapId] = { buildings: [], roads: [], bridges: [] };
    const d = this.mapsData[mapId];
    if (!d.buildings) d.buildings = [];
    if (!d.roads) d.roads = [];
    if (!d.bridges) d.bridges = [];
    return d;
  };
  Game.prototype.invalidateIndex = function (mapId) { delete this._idxCache[mapId]; };
  Game.prototype.buildIndex = function (mapId) {
    if (this._idxCache[mapId]) return this._idxCache[mapId];
    const d = this.mapData(mapId);
    const idx = { roads: new Set(), bridges: new Set(), cells: new Map() };
    d.roads.forEach(function (r) { idx.roads.add(r[0] + ',' + r[1]); });
    d.bridges.forEach(function (b) { idx.bridges.add(b[0] + ',' + b[1]); });
    d.buildings.forEach(function (b) {
      for (let x = b.x0; x <= b.x1; x++) {
        for (let z = b.z0; z <= b.z1; z++) idx.cells.set(x + ',' + z, b);
      }
    });
    this._idxCache[mapId] = idx;
    return idx;
  };
  Game.prototype.isUnlocked = function (id) { return !!this.unlocked[id]; };

  /* ---------- 经济 ---------- */
  Game.prototype.hasBuilding = function (type) {
    // 全城统计（含其他舆图）：医馆/钱庄等条件不应因建在别的舆图而失效
    let found = false;
    Object.keys(this.mapsData).forEach(function (mid) {
      if (this.mapData(mid).buildings.some(function (b) { return b.type === type && b.on; })) found = true;
    }.bind(this));
    return found;
  };
  Game.prototype.mapStats = function (mapId) {
    const d = this.mapData(mapId);
    let gp = 0;
    d.buildings.forEach(function (b) { if (b.on && (b.type === 'garden' || b.type === 'park')) gp++; });
    const globalMult = 1 + 0.05 * Math.min(3, gp);
    const mills = [], teas = [];
    d.buildings.forEach(function (b) {
      if (!b.on) return;
      if (b.type === 'mill') mills.push([b.x, b.z]);
      if (b.type === 'teahouse') teas.push([b.x, b.z]);
    });
    const self = this;
    let income = 0, pop = 0;
    d.buildings.forEach(function (b) {
      if (!b.on) return;
      const def = B.get(b.type); if (!def) return;
      if (def.wonder && !b.done) return;
      let v = def.silver || 0;
      if (b.level > 1) v *= (1 + 0.5 * (b.level - 1));
      if (b.type === 'farm' && mills.some(function (m) { return Math.hypot(m[0] - b.x, m[1] - b.z) <= 8; })) v *= 1.5;
      if (b.type === 'shop' && teas.some(function (t) { return Math.hypot(t[0] - b.x, t[1] - b.z) <= 6; })) v *= 1.2;
      v *= globalMult;
      self.mods.forEach(function (mod) { if (mod.cat === 'all' || mod.cat === b.type) v *= mod.mult; });
      income += v;
      if (b.type === 'house') {
        // 民居按等级提供人口：1 级 4 人、2 级 6 人、3 级 8 人
        const lv = Math.max(1, Math.min(HOUSE_MAX_LEVEL, b.level || 1));
        pop += HOUSE_POP[lv] || def.pop || 0;
      } else {
        pop += def.pop || 0;
      }
    });
    return { income: income, pop: pop, globalMult: globalMult };
  };
  // 民居人口（按等级）
  Game.prototype.housePop = function (rec) {
    const lv = Math.max(1, Math.min(HOUSE_MAX_LEVEL, (rec && rec.level) || 1));
    return HOUSE_POP[lv] || 4;
  };
  Game.prototype.rawPop = function () {
    let p = 0;
    Object.keys(this.mapsData).forEach(function (mid) { p += this.mapStats(mid).pop; }.bind(this));
    return p;
  };
  Game.prototype.needsInfo = function () { return Needs.calculate(this); };
  Game.prototype.totalPop = function () {
    const raw = this.rawPop();
    if (!raw) return 0;
    return Math.min(raw, Needs.popCap(this.needsInfo().happy));
  };
  Game.prototype.totalIncome = function () {
    let v = 0;
    Object.keys(this.mapsData).forEach(function (mid) { v += this.mapStats(mid).income; }.bind(this));
    const taxId = this.tax;
    const tax = TAXES.find(function (t) { return t.id === taxId; });
    const mult = (tax ? tax.mult : 1) * Needs.incomeMult(this.needsInfo().happy);
    return v * mult;
  };

  Game.prototype.addMod = function (id, label, cat, mult, duration) {
    const ex = this.mods.find(function (m) { return m.id === id; });
    if (ex) { ex.remain = duration; ex.duration = duration; return; }
    this.mods.push({ id: id, label: label, cat: cat, mult: mult, remain: duration, duration: duration });
  };

  Game.prototype.triggerEvent = function () {
    const pool = [];
    let total = 0;
    const self = this;
    EVENTS.forEach(function (ev) {
      if (ev.cond && !ev.cond(self)) return;
      pool.push(ev); total += ev.w;
    });
    if (!pool.length) return;
    let r = Math.random() * total, pick = pool[0];
    for (let i = 0; i < pool.length; i++) { r -= pool[i].w; if (r <= 0) { pick = pool[i]; break; } }
    const res = pick.run(this);
    this.log('【' + pickTitle(pick.id) + '】' + res.text, res.kind);
    if (res.kind === 'warn') U.toast(res.text, 'warn');
    if (this.ui) { this.ui.updateStats(); this.ui.renderBuffs(this.mods); }
  };
  function pickTitle(id) {
    const map = {
      weather: '风调雨顺', caravan: '商旅云集', fair: '庙会盛况', market: '集市开张', locust: '蝗灾',
      plague: '时疫', reward: '朝廷嘉奖', refugee: '流民来投', bandit: '盗贼', scholar: '名士到访',
      drought: '旱灾', flood: '水患', snow: '瑞雪', harmony: '河清海晏', kids: '市井'
    };
    return map[id] || '事件';
  }

  /* ---------- 突发任务 ---------- */
  Game.prototype.offerQuest = function () {
    if (this.activeQuest || this.pendingQuest) return;
    const tpl = Quests.pick(this, this.recentQuests);
    if (!tpl) { this.questTimer = 25; return; }
    const q = Quests.make(tpl, this);
    this.pendingQuest = q;
    this.log('城中传来消息：' + q.title + ' —— ' + q.desc, 'event');
    U.toast('突发任务：' + q.title, 'good');
    if (this.ui) this.ui.showQuestOffer(q);
  };
  Game.prototype.acceptQuest = function () {
    const q = this.pendingQuest;
    this.pendingQuest = null;
    if (this.ui) this.ui.hide('dlg-quest');
    if (!q) return;
    q.progress = Quests.currentProgress(q, this);
    this.activeQuest = q;
    this.log('【任务】接下「' + q.title + '」：' + Quests.objectiveText(q) + ' ' + Quests.progressText(q) + '，限时 ' + Math.round(q.remain) + ' 秒', 'event');
    U.toast('已接受任务「' + q.title + '」', 'good');
    if (this.ui) this.ui.renderQuest(true);
    this.save();
    if (q.progress >= q.need) this.completeQuest();
  };
  Game.prototype.declineQuest = function () {
    const q = this.pendingQuest;
    this.pendingQuest = null;
    if (this.ui) this.ui.hide('dlg-quest');
    if (q) this.log('婉拒了「' + q.title + '」的委托，静候下次消息', 'info');
    this.questTimer = U.rand(16, 26);
    if (this.ui) this.ui.renderQuest(true);
  };
  Game.prototype.abandonQuest = function () {
    const q = this.activeQuest;
    if (!q) return;
    this.activeQuest = null;
    this.log('放弃了任务「' + q.title + '」', 'warn');
    U.toast('已放弃任务「' + q.title + '」', 'warn');
    this.questTimer = U.rand(24, 40);
    if (this.ui) this.ui.renderQuest(true);
    this.save();
  };
  // 建造/铺路/解锁等动作推进任务
  Game.prototype.questEvent = function (kind, detail) {
    const q = this.activeQuest;
    if (!q) return;
    let hit = false;
    if (kind === 'build') {
      if (q.kind === 'build' && q.type === detail) hit = true;
      else if (q.kind === 'buildAny') hit = true;
    } else if (kind === 'road' && q.kind === 'road') hit = true;
    else if (kind === 'bridge' && q.kind === 'bridge') hit = true;
    else if (kind === 'unlock' && q.kind === 'unlock') hit = true;
    if (!hit) return;
    q.progress = Math.min(q.need, (q.progress || 0) + 1);
    if (q.progress >= q.need) this.completeQuest();
    else if (this.ui) this.ui.renderQuest(true);
  };
  Game.prototype.checkQuest = function () {
    const q = this.activeQuest;
    if (!q) return;
    if (q.kind === 'pop' || q.kind === 'income' || q.kind === 'silver') {
      q.progress = Quests.currentProgress(q, this);
      if (q.progress >= q.need) this.completeQuest();
    }
  };
  Game.prototype.completeQuest = function () {
    const q = this.activeQuest;
    if (!q) return;
    this.activeQuest = null;
    this.silver += q.reward;
    if (this.recentQuests.indexOf(q.tplId) < 0) this.recentQuests.push(q.tplId);
    while (this.recentQuests.length > 4) this.recentQuests.shift();
    this.questTimer = U.rand(30, 50);
    this.log('【任务完成】「' + q.title + '」—— 赏银 ' + q.reward + ' 两已入账', 'good');
    U.toast('任务完成：' + q.title + '，赏银 ' + q.reward + ' 两', 'good');
    if (this.ui) { this.ui.renderQuest(true); this.ui.updateStats(); }
    this.save();
  };
  Game.prototype.failQuest = function () {
    const q = this.activeQuest;
    if (!q) return;
    this.activeQuest = null;
    if (this.recentQuests.indexOf(q.tplId) < 0) this.recentQuests.push(q.tplId);
    while (this.recentQuests.length > 4) this.recentQuests.shift();
    this.questTimer = U.rand(26, 44);
    this.log('【任务逾期】「' + q.title + '」未在限时内完成，委托作罢', 'warn');
    U.toast('任务逾期：' + q.title, 'warn');
    if (this.ui) this.ui.renderQuest(true);
    this.save();
  };
  Game.prototype.tickQuest = function (dt) {
    if (this.activeQuest) {
      const q = this.activeQuest;
      q.remain -= dt;
      if (q.kind === 'pop' || q.kind === 'income' || q.kind === 'silver') {
        const p = Quests.currentProgress(q, this);
        if (p > q.progress) q.progress = p;
        if (q.progress >= q.need) { this.completeQuest(); return; }
      }
      if (q.remain <= 0) { this.failQuest(); return; }
      if (Date.now() - this._questSaveAt > 5000) { this._questSaveAt = Date.now(); this.save(); }
    } else if (!this.pendingQuest) {
      this.questTimer -= dt;
      if (this.questTimer <= 0) this.offerQuest();
    }
    if (this.ui) this.ui.updateQuestTimer();
  };

  /* ---------- v0.6：目标 / 奇迹 / 税收 / 暂停 / 登录 / OTA / 交换会 ---------- */
  Game.prototype.countBuildings = function (type) {
    let n = 0;
    Object.keys(this.mapsData).forEach(function (mid) {
      this.mapData(mid).buildings.forEach(function (b) { if (!type || b.type === type) n++; });
    }.bind(this));
    return n;
  };
  // 只统计已竣工的建筑（施工中的奇迹 done=false 不算建成）
  Game.prototype.countDoneBuildings = function (type) {
    let n = 0;
    Object.keys(this.mapsData).forEach(function (mid) {
      this.mapData(mid).buildings.forEach(function (b) {
        if ((!type || b.type === type) && b.done !== false) n++;
      });
    }.bind(this));
    return n;
  };
  Game.prototype.countTiles = function (type) {
    let n = 0;
    Object.keys(this.mapsData).forEach(function (mid) {
      const d = this.mapData(mid);
      n += ((type === 'road' ? d.roads : type === 'bridge' ? d.bridges : []) || []).length;
    }.bind(this));
    return n;
  };

  Game.prototype.checkGoals = function () {
    const done = this.goals.check();
    const self = this;
    done.forEach(function (goal) {
      self.silver += goal.reward;
      self.log('【目标🎯达成】' + goal.name + '——' + goal.desc + '，赏银 ' + goal.reward + ' 两', 'good');
      U.toast('目标达成：' + goal.name + '！赏银 ' + goal.reward + ' 两', 'good');
    });
    if (done.length && this.ui) { this.ui.renderGoals(); this.ui.updateStats(); this.save(); }
    if (this.goals.allDone() && !this.victory) {
      this.victory = true;
      this.log('【恭喜达成目标】十项目标全部完成，龙之崛起！', 'good');
      if (this.ui) this.ui.showEnd(true);
      this.save();
    }
  };

  Game.prototype.checkGameOver = function () {
    if (this.gameOver || this.victory) return;
    if (this.hadPop && this.rawPop() === 0 && this.countBuildings('house') === 0) {
      this.gameOver = true;
      this.log('【哦不！】全城居民都不在了，城镇化为废墟……可读取存档重来', 'warn');
      if (this.ui) this.ui.showEnd(false);
      this.save();
    }
  };

  Game.prototype.setTax = function (id) {
    const t = TAXES.find(function (x) { return x.id === id; });
    if (!t) return false;
    this.tax = id;
    this.log('税赋改为「' + t.name + '」：' + t.desc, 'info');
    U.toast('已设为' + t.name, 'good');
    if (this.ui) { this.ui.updateStats(); this.ui.renderTax(); }
    this.save();
    return true;
  };

  Game.prototype.togglePause = function () {
    this.paused = !this.paused;
    this.log(this.paused ? '游戏已暂停（时间、经济、事件与案件均停止）' : '游戏继续', 'info');
    if (this.ui) this.ui.renderPause();
    this.save();
  };

  Game.prototype.login = function (name) {
    name = String(name || '').trim().slice(0, 12) || '东家';
    this.playerName = name;
    this.net.name = name;
    try { localStorage.setItem(PLAYER_KEY, name); } catch (e) {}
    this.log('已登录：' + name, 'good');
    if (this.ui) { this.ui.updateStats(); this.ui.renderLogin(); }
    if (this.net.connected) { this.net.hello(); this.net.sendChat('我以「' + name + '」的身份进入交换会'); }
    return true;
  };

  Game.prototype.autoCheckOTA = function () {
    // 浏览器预览模式不做网络请求；打包应用中由主进程静默检查
    if (!(window.mcDesktop && window.mcDesktop.otaCheck)) return;
    this.checkOTA(true).catch(function () {});
  };
  Game.prototype.checkOTA = function (silent) {
    const self = this;
    const done = function (info) {
      self.otaInfo = info;
      if (self.ui) self.ui.renderOTA(info, silent);
      if (!silent) {
        if (info && info.available) U.toast('发现新版本 ' + info.version + '，可点击下载', 'good');
        else U.toast(info && info.error ? '暂时无法连接 GitHub，稍后再试' : '当前已是最新版本' + (info && info.latestVersion ? '（' + info.latestVersion + '）' : ''));
      }
      return info;
    };
    if (window.mcDesktop && window.mcDesktop.otaCheck) {
      return window.mcDesktop.otaCheck().then(done, function (e) { return done({ available: false, error: String(e && e.message || e) }); });
    }
    // 浏览器预览：列出游戏 Release（标签 game-vX.Y[.Z]）并与当前版本比较
    const parseVer = function (t) {
      const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(t || '').replace(/^game-v/i, '').replace(/^v/i, ''));
      return m ? [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)] : null;
    };
    const cur = parseVer((window.MC_VERSION || '0.8.0'));
    return fetch('https://api.github.com/repos/xiaobai-win95/win95-linux/releases?per_page=50')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (list) {
        if (!Array.isArray(list)) return done({ available: false, noRelease: true });
        let best = null, bestVer = null;
        list.forEach(function (r) {
          const m = /^game-v(\d+\.\d+(?:\.\d+)?)$/i.exec(String(r && r.tag_name || ''));
          if (!m) return;
          const v = parseVer(m[1]);
          if (!v) return;
          let newer = !bestVer;
          if (bestVer) { for (let i = 0; i < 3; i++) { if (v[i] !== bestVer[i]) { newer = v[i] > bestVer[i]; break; } } }
          if (newer) { best = r; bestVer = v; }
        });
        if (!best) return done({ available: false, noRelease: true });
        let avail = false;
        if (cur) { for (let i = 0; i < 3; i++) { if (bestVer[i] !== cur[i]) { avail = bestVer[i] > cur[i]; break; } } }
        const assets = (best.assets || []).filter(function (a) { return !/\.blockmap$/i.test(a.name || ''); })
          .map(function (a) { return { name: a.name, url: a.browser_download_url, size: a.size }; });
        return done({ available: avail, version: 'v' + bestVer.join('.'), latestVersion: 'v' + bestVer.join('.'), tag: best.tag_name, notes: best.body || '', assets: assets });
      })
      .catch(function (e) { return done({ available: false, error: String(e && e.message || e) }); });
  };
  Game.prototype.downloadOTA = function () {
    const info = this.otaInfo;
    if (!info || !info.available || !info.assets || !info.assets.length) { U.toast('暂无可下载的更新包', 'warn'); return; }
    const asset = info.assets[0];
    if (window.mcDesktop && window.mcDesktop.otaDownload) {
      U.toast('正在从 GitHub 下载 ' + asset.name + ' …');
      window.mcDesktop.otaDownload(asset.url, asset.name).then(function (r) {
        if (r && r.ok) { U.toast('已下载到：' + r.path, 'good'); }
        else U.toast('下载失败：' + (r && r.error || '未知错误'), 'warn');
      });
    } else {
      window.open(asset.url, '_blank');
      U.toast('已在浏览器打开下载链接');
    }
  };

  Game.prototype.tickConstruction = function (dt) {
    if (this.paused) return;
    let changed = false;
    Object.keys(this.mapsData).forEach(function (mid) {
      const d = this.mapData(mid);
      d.buildings.forEach(function (b) {
        if (!b.buildLeft || b.done) return;
        b.buildLeft -= dt;
        if (b.buildLeft <= 0) {
          b.buildLeft = 0; b.done = true;
          if (mid === this.currentMapId) this.world.refreshBuilding(b);
          const def = B.get(b.type);
          this.log('【营造告成】' + (def ? def.name : b.type) + '竣工，开始营业', 'good');
          U.toast((def ? def.name : '建筑') + '已竣工！', 'good');
          changed = true;
        } else if (mid === this.currentMapId) this.world.updateConstruction(b);
      }.bind(this));
    }.bind(this));
    if (changed) { this.recomputeConnectivity(this.currentMapId, false); this.ui.updateStats(); this.ui.renderWonders(); this.save(); }
  };

  Game.prototype.wonderUpgradeInfo = function (rec) {
    const def = rec && B.get(rec.type);
    if (!def || !def.wonder) return null;
    const lv = rec.level || 1;
    if (lv >= 3) return { max: true, text: '已达最高等级' };
    const needSilver = Math.round(def.cost * (lv === 1 ? 0.5 : 1));
    const conds = [];
    if (lv === 1) conds.push({ ok: this.rawPop() >= 20, text: '人口 ≥ 20' }, { ok: this.hasBuilding('clinic'), text: '建有医馆' });
    else conds.push({ ok: this.rawPop() >= 40, text: '人口 ≥ 40' }, { ok: this.hasBuilding('bank'), text: '建有钱庄' });
    conds.push({ ok: this.silver >= needSilver, text: '银两 ≥ ' + needSilver });
    return { max: false, cost: needSilver, conds: conds, can: conds.every(function (c) { return c.ok; }) };
  };
  // v0.8：奇迹建筑可能建在任意舆图上 —— 跨舆图查找（优先当前舆图），避免“建在别处却提示没建”
  Game.prototype.findWonder = function (type) {
    let found = null;
    Object.keys(this.mapsData).forEach(function (mid) {
      const rec = (this.mapData(mid).buildings || []).find(function (b) { return b.type === type; });
      if (!rec) return;
      if (!found || mid === this.currentMapId) found = { rec: rec, mapId: mid, def: B.get(type) };
    }.bind(this));
    return found;
  };
  // 兼容旧存档：奇迹建筑没有 done 字段时，按是否仍在施工（buildLeft > 0）判断
  Game.prototype.wonderIsDone = function (rec) {
    if (!rec) return false;
    if (rec.done === false) return false;
    if (rec.done === true) return true;
    return !(rec.buildLeft > 0);
  };
  Game.prototype.upgradeWonder = function (type) {
    const hit = this.findWonder(type);
    const def = B.get(type);
    if (!hit) { U.toast('尚未建造「' + (def ? def.name : type) + '」', 'warn'); return false; }
    const rec = hit.rec;
    if (!this.wonderIsDone(rec)) {
      U.toast('「' + def.name + '」尚在营造中（还需 ' + Math.ceil(rec.buildLeft || 0) + ' 秒），竣工后才能升级', 'warn');
      return false;
    }
    rec.done = true;
    const info = this.wonderUpgradeInfo(rec);
    if (!info || info.max) { U.toast(info ? info.text : '无法升级', 'warn'); return false; }
    if (!info.can) { U.toast('升级条件未满足', 'warn'); return false; }
    this.silver -= info.cost;
    rec.level = (rec.level || 1) + 1;
    if (hit.mapId === this.currentMapId) this.world.refreshBuilding(rec);
    this.log('【奇迹升级】「' + def.name + '」升至 ' + rec.level + ' 级，花费 ' + info.cost + ' 两', 'good');
    U.toast(def.name + '升至 ' + rec.level + ' 级！', 'good');
    this.ui.updateStats(); this.ui.renderWonders(); this.save();
    return true;
  };
  Game.prototype.browseWonder = function (type) {
    const hit = this.findWonder(type);
    const def = B.get(type);
    if (!hit) { U.toast('尚未建造「' + (def ? def.name : type) + '」', 'warn'); return false; }
    const rec = hit.rec;
    if (!this.wonderIsDone(rec)) {
      U.toast('「' + def.name + '」尚在营造中（还需 ' + Math.ceil(rec.buildLeft || 0) + ' 秒），竣工后可游览', 'warn');
      return false;
    }
    rec.done = true;
    if (hit.mapId !== this.currentMapId) {
      if (!this.isUnlocked(hit.mapId)) { U.toast('该奇迹位于「' + Maps.get(hit.mapId).name + '」，请先解锁该舆图', 'warn'); return false; }
      this.teleportTo(hit.mapId);
    }
    this.camTarget.set(rec.x, this.world.terrain.heightAt(rec.x, rec.z) + 2.5, rec.z);
    this.camDist = 20; this.camPitch = 0.48; this.camYaw = 0.55;
    this.updateCamera(0);
    U.toast('近距离浏览「' + def.name + '」：拖拽可绕行观赏', 'good');
    return true;
  };

  Game.prototype.choosePortalDestination = function (rec) {
    if (this.ui) this.ui.choosePortalTarget(rec);
  };
  Game.prototype.setPortalTarget = function (rec, to) {
    const dest = Maps.get(to);
    if (!rec || !dest) return false;
    if (this.currentMapId === dest.id) { U.toast('需选择另一张舆图', 'warn'); return false; }
    if (!this.isUnlocked(to)) { this.ui.confirmUnlock(dest); return false; }
    rec.to = to;
    if (this.currentMapId === rec.mapId) {
      this.world.refreshBuilding(rec);
      this.world.syncPlayerPortals();
    }
    this.log('自建传送门指向「' + dest.name + '」，小人们可以穿行了', 'good');
    U.toast('传送门已连接「' + dest.name + '」', 'good');
    this.save();
    return true;
  };
  Game.prototype.npcTravel = function (npc, portal) {
    const dest = (portal.userPortal.def && portal.userPortal.def.to) || Maps.all[0].id;
    if (!this.isUnlocked(dest) || dest === this.currentMapId) return false;
    this.world.npc.remove(npc);
    this.travelers = this.travelers || {};
    this.travelers[dest] = (this.travelers[dest] || 0) + 1;
    this.log('一位小人走进传送门，前往「' + Maps.get(dest).name + '」', 'info');
    return true;
  };

  Game.prototype.sendTrade = function (give, want) {
    if (!this.net.connected) { U.toast('请先联机并加入交换会', 'warn'); return false; }
    const gi = give && (give.item || give.id), wi = want && (want.item || want.id);
    if (!give || !want || !gi || !wi) return false;
    const gc = Math.max(1, Math.floor(give.count || 1)), wc = Math.max(1, Math.floor(want.count || 1));
    if ((this.inventory[gi] || 0) < gc) { U.toast('库存不足，无法发布交换', 'warn'); return false; }
    // 发布时先把给出的物品托管扣除，避免同一批货重复挂牌
    this.inventory[gi] -= gc;
    const offer = {
      id: 'T' + Date.now() + Math.floor(Math.random() * 1000),
      from: this.net.name, fromId: this.net.id || null,
      give: { id: gi, name: give.name || gi, count: gc },
      want: { id: wi, name: want.name || wi, count: wc },
      at: Date.now()
    };
    this.tradeOffers.unshift(offer);
    this.tradeOffers = this.tradeOffers.slice(0, 12);
    this.net.send({ t: 'trade', offer: offer });
    this.log('【交换会】发布物品：' + offer.give.name + ' ×' + gc + ' 换 ' + offer.want.name + ' ×' + wc, 'info');
    if (this.ui) { this.ui.renderTrade(); this.ui.updateStats(); }
    this.save();
    return true;
  };
  Game.prototype.acceptTrade = function (id) {
    const offer = this.tradeOffers.find(function (o) { return o.id === id; });
    if (!offer) return false;
    // 不能接受自己发布的交换
    const mine = (offer.fromId && this.net.id && offer.fromId === this.net.id) || (!offer.fromId && offer.from === this.net.name);
    if (mine) { U.toast('不能接受自己发布的交换', 'warn'); return false; }
    const need = Math.max(0, offer.want.count || 0);
    if ((this.inventory[offer.want.id] || 0) < need) { U.toast('你没有足够的' + (offer.want.name || offer.want.id), 'warn'); return false; }
    this.inventory[offer.want.id] -= need;
    this.inventory[offer.give.id] = (this.inventory[offer.give.id] || 0) + (offer.give.count || 0);
    // 只通知交换发布者结算：accept 广播给所有人，但只有发布者会扣自己的托管并收下换来的物品
    this.net.send({ t: 'trade:accept', id: id, by: this.net.name, byId: this.net.id || null, fromId: offer.fromId || null });
    this.log('【交换会】与 ' + offer.from + ' 完成交换：换得 ' + (offer.give.name || offer.give.id) + ' ×' + offer.give.count, 'good');
    U.toast('交换成功！', 'good');
    this.tradeOffers = this.tradeOffers.filter(function (o) { return o.id !== id; });
    if (this.ui) { this.ui.renderTrade(); this.ui.updateStats(); }
    this.save();
    return true;
  };
  Game.prototype.onPeerTrade = function (m) {
    if (!m) return;
    if (m.t === 'trade' && m.offer) {
      const o = m.offer;
      if (!o.id || !o.give || !o.want || !o.give.id || !o.want.id) return;
      const mine = (o.fromId && this.net.id && o.fromId === this.net.id) || (!o.fromId && o.from === this.net.name);
      if (mine) return; // 自己发布的交换已在本地
      if (this.tradeOffers.some(function (x) { return x.id === o.id; })) return;
      this.tradeOffers.unshift(o);
      this.tradeOffers = this.tradeOffers.slice(0, 12);
      this.log('【交换会】' + (o.from || '侠客') + ' 发布了交换物品', 'info');
      if (this.ui) this.ui.renderTrade();
    } else if (m.t === 'trade:accept') {
      const accepted = this.tradeOffers.find(function (o) { return o.id === m.id; });
      if (!accepted) return;
      // 只有发布者本人结算：托管扣掉的 give 已扣，这里收下对方的 want
      const ownerById = accepted.fromId && this.net.id && accepted.fromId === this.net.id;
      const ownerByName = !accepted.fromId && accepted.from === this.net.name;
      const isOwner = ownerById || ownerByName;
      const selfAccept = (m.byId && this.net.id && m.byId === this.net.id) || (!m.byId && m.by === this.net.name);
      this.tradeOffers = this.tradeOffers.filter(function (o) { return o.id !== m.id; });
      if (isOwner && !selfAccept) {
        this.inventory[accepted.want.id] = (this.inventory[accepted.want.id] || 0) + (accepted.want.count || 0);
        this.log('【交换会】' + (m.by || '侠客') + ' 接受了你的交换，换得 ' + (accepted.want.name || accepted.want.id) + ' ×' + accepted.want.count, 'good');
        U.toast('交换会：' + (m.by || '侠客') + ' 接受了你的交换', 'good');
        this.save();
      }
      if (this.ui) { this.ui.renderTrade(); this.ui.updateStats(); }
    }
  };

  /* ---------- 建造校验 ---------- */
  Game.prototype.placeRect = function (def, mx, mz, rot) {
    const rot90 = Math.abs(Math.sin(rot || 0)) > 0.5;
    const w = rot90 ? def.d : def.w, d = rot90 ? def.w : def.d;
    const x0 = mx - Math.floor(w / 2), z0 = mz - Math.floor(d / 2);
    const x1 = x0 + w - 1, z1 = z0 + d - 1;
    return { cx: mx, cz: mz, rot: rot || 0, w: w, d: d, x0: x0, x1: x1, z0: z0, z1: z1, x: (x0 + x1) / 2, z: (z0 + z1) / 2 };
  };

  Game.prototype.validateBuilding = function (type, mx, mz, rot, mapId) {
    const def = B.get(type);
    const rect = this.placeRect(def, mx, mz, rot);
    const terrain = Maps.terrain(mapId || this.currentMapId);
    const idx = this.buildIndex(mapId || this.currentMapId);
    if (rect.x0 < -78 || rect.x1 > 78 || rect.z0 < -78 || rect.z1 > 78) return { ok: false, reason: '超出地界' };
    let minH = 99, maxH = -99;
    for (let x = rect.x0; x <= rect.x1; x++) {
      for (let z = rect.z0; z <= rect.z1; z++) {
        const h = terrain.heightAt(x, z);
        if (h < 0.5) return { ok: false, reason: '不可建在水面或河岸' };
        if (h > 3.0) return { ok: false, reason: '山石陡峭，无法营造' };
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
        const key = x + ',' + z;
        if (idx.cells.has(key)) return { ok: false, reason: '与已有建筑重叠' };
        if (idx.roads.has(key)) return { ok: false, reason: '此处已有道路' };
        if (idx.bridges.has(key)) return { ok: false, reason: '此处已有桥梁' };
      }
    }
    if (maxH - minH > 1.05) return { ok: false, reason: '地势起伏过大' };
    // 传送门/地标禁建区
    const rMinX = rect.x0 - 0.5, rMaxX = rect.x1 + 0.5, rMinZ = rect.z0 - 0.5, rMaxZ = rect.z1 + 0.5;
    const kos = this.world.keepOuts;
    for (let i = 0; i < kos.length; i++) {
      const k = kos[i];
      if (rMinX < k.x + k.hw && rMaxX > k.x - k.hw && rMinZ < k.z + k.hd && rMaxZ > k.z - k.hd) {
        return { ok: false, reason: '靠近传送门或地标，不可占用' };
      }
    }
    // 树木阻挡
    const obs = this.world.obstacles;
    for (let i = 0; i < obs.length; i++) {
      const o = obs[i];
      if (o.x > rMinX - o.r && o.x < rMaxX + o.r && o.z > rMinZ - o.r && o.z < rMaxZ + o.r) {
        return { ok: false, reason: '此处有树木阻挡' };
      }
    }
    // 道路连通：占地四邻有道路或桥梁
    let connected = false;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let x = rect.x0; x <= rect.x1 && !connected; x++) {
      for (let z = rect.z0; z <= rect.z1 && !connected; z++) {
        for (let k = 0; k < 4; k++) {
          const nx = x + dirs[k][0], nz = z + dirs[k][1];
          const nk = nx + ',' + nz;
          if (idx.roads.has(nk) || idx.bridges.has(nk)) { connected = true; break; }
        }
      }
    }
    return { ok: true, connected: connected, rect: rect };
  };

  Game.prototype.validateTile = function (type, cx, cz, mapId) {
    const terrain = Maps.terrain(mapId || this.currentMapId);
    const idx = this.buildIndex(mapId || this.currentMapId);
    if (cx < -78 || cx > 78 || cz < -78 || cz > 78) return { ok: false, reason: '超出地界' };
    const key = cx + ',' + cz;
    const h = terrain.heightAt(cx, cz);
    const wl = terrain.waterLevel;
    if (type === 'road') {
      if (idx.roads.has(key)) return { ok: false, reason: '已有道路', silent: true };
      if (idx.bridges.has(key)) return { ok: false, reason: '此处已有桥梁', silent: true };
      if (h < 0.5) return { ok: false, reason: '道路不可修在水面/河岸，请先架桥' };
      if (h > 3.0) return { ok: false, reason: '山石陡峭，无法修路' };
    } else {
      if (idx.bridges.has(key)) return { ok: false, reason: '已有桥梁', silent: true };
      if (h >= wl + 0.02) return { ok: false, reason: '桥梁只能架在河面上' };
    }
    if (idx.cells.has(key)) return { ok: false, reason: '此处有建筑' };
    const kos = this.world.keepOuts;
    for (let i = 0; i < kos.length; i++) {
      const k = kos[i];
      if (Math.abs(cx - k.x) <= k.hw + 0.49 && Math.abs(cz - k.z) <= k.hd + 0.49) return { ok: false, reason: '靠近传送门或地标，不可占用' };
    }
    const obs = this.world.obstacles;
    for (let i = 0; i < obs.length; i++) {
      const o = obs[i];
      if (Math.abs(o.x - cx) < 0.5 + o.r && Math.abs(o.z - cz) < 0.5 + o.r) return { ok: false, reason: '此处有树木阻挡' };
    }
    return { ok: true };
  };

  Game.prototype.isConnected = function (rec, idx) {
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let x = rec.x0; x <= rec.x1; x++) {
      for (let z = rec.z0; z <= rec.z1; z++) {
        for (let k = 0; k < 4; k++) {
          const nk = (x + dirs[k][0]) + ',' + (z + dirs[k][1]);
          if (idx.roads.has(nk) || idx.bridges.has(nk)) return true;
        }
      }
    }
    return false;
  };

  Game.prototype.recomputeConnectivity = function (mapId, logChanges) {
    this.invalidateIndex(mapId);
    const idx = this.buildIndex(mapId);
    const d = this.mapData(mapId);
    let changed = false;
    d.buildings.forEach(function (b) {
      const on = this.isConnected(b, idx);
      if (logChanges && !!b.on !== on) {
        const def = B.get(b.type);
        this.log('「' + (def ? def.name : b.type) + '」' + (on ? '已连通道路，恢复营业' : '与道路断开，暂停营业'), on ? 'good' : 'warn');
        changed = true;
      }
      b.on = on;
    }.bind(this));
    if (changed) { this.save(); }
    this.refreshNpc();
    if (this.ui) this.ui.updateStats();
  };

  Game.prototype.refreshNpc = function () {
    const st = this.mapStats(this.currentMapId);
    this.world.npc.setPopulation(this.totalPop());
    this.refreshNpcPortals();
  };
  Game.prototype.refreshNpcPortals = function () {
    if (!this.world || !this.world.npc) return;
    this.world.npc.setPortals(this.world.portals || [], (npc, portal) => this.npcTravel(npc, portal));
  };

  /* ---------- 工具选择 ---------- */
  Game.prototype.selectTool = function (id) {
    if (id === 'remove') {
      this.selected = this.selected === 'remove' ? null : 'remove';
    } else {
      this.selected = this.selected === id ? null : id;
      if (this.selected) this.ghostRot = 0;
    }
    this._lastRemoveKey = null;
    this.world.setGhost(this.selected && this.selected !== 'remove' ? this.selected : null, this.ghostRot);
    if (this.selected === 'remove') {
      U.toast('拆除工具：点击建筑/道路/桥梁即可拆除（右键取消）');
    } else if (this.selected === 'mianmian') {
      U.toast('已选「棉绵」：点击陆地或道路放置（' + MIANMIAN_COST + ' 两/只，' + this.mianmianLimitText() + '）；点击棉绵可拍它，右键取消');
    } else if (this.selected) {
      const def = B.get(this.selected);
      if (def.tile) U.toast('已选「' + def.name + '」：点击或按住拖动铺设（R 旋转不适用，右键取消）');
      else U.toast('已选「' + def.name + '」：移动到地面预放置，左键放置，R 旋转，右键取消');
    }
    if (this.ui) { this.ui.buildList(); this.ui.updateCursorHint(); }
  };
  Game.prototype.cancelTool = function () {
    this.selected = null;
    this._lastRemoveKey = null;
    this.world.setGhost(null, 0);
    if (this.ui) { this.ui.buildList(); this.ui.updateCursorHint(); }
  };
  Game.prototype.rotateGhost = function (dir) {
    if (!this.selected || this.selected === 'remove' || this.selected === 'mianmian') return;
    const def = B.get(this.selected);
    if (def.tile) return;
    this.ghostRot = (this.ghostRot + (dir || 1) * Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
    this.world.setGhost(this.selected, this.ghostRot);
    if (this.ui) this.ui.updateCursorHint();
    if (this.mouse.x != null) this.updateHover(this.mouse.x, this.mouse.y);
  };

  /* ---------- 放置 / 拆除 ---------- */
  Game.prototype.attemptPlace = function (mx, mz) {
    if (!this.selected || this.selected === 'remove') return;
    if (!this.canBuildNow()) { U.toast('正在参观对方城市，需房主同意协助建造后才能动工', 'warn'); return; }
    if (this.selected === 'mianmian') return this.placeMianmian(mx, mz);
    const def = B.get(this.selected);
    const mapId = this.currentMapId;
    const v = this.validateBuilding(def.id, mx, mz, this.ghostRot, mapId);
    if (!v.ok) { U.toast(v.reason, 'warn'); return; }
    if (this.silver < def.cost) { U.toast('银两不足，需 ' + def.cost + ' 两', 'warn'); return; }
    this.silver -= def.cost;
    const rect = v.rect;
    const rec = {
      type: def.id, cx: rect.cx, cz: rect.cz, rot: rect.rot, w: rect.w, d: rect.d,
      x0: rect.x0, x1: rect.x1, z0: rect.z0, z1: rect.z1, x: rect.x, z: rect.z, on: v.connected,
      mapId: mapId, done: !def.wonder, buildLeft: def.wonder ? def.buildTime : 0, level: 1
    };
    this.mapData(mapId).buildings.push(rec);
    this.invalidateIndex(mapId);
    this.world.addBuildingMesh(rec);
    if (v.connected) {
      this.log('建成「' + def.name + '」，花费 ' + def.cost + ' 两', 'good');
    } else {
      this.log('建成「' + def.name + '」，花费 ' + def.cost + ' 两；尚未连通道路，暂不产出', 'warn');
      U.toast('尚未连通道路，建筑暂不产出', 'warn');
    }
    this.net.sendOp({ op: 'build', map: mapId, rec: rec });
    this.recomputeConnectivity(mapId, false);
    this.questEvent('build', def.id);
    if (def.wonder) this.log('「' + def.name + '」开始营造，需 ' + def.buildTime + ' 秒方可竣工', 'info');
    if (def.id === 'portal') {
      this.log('传送门已建成，请选择要通往的舆图', 'good');
      this.ui.choosePortalTarget(rec);
    }
    this.checkGoals();
    this.save();
    this.ui.updateStats();
  };

  Game.prototype.placeTile = function (type, cx, cz) {
    if (!this.canBuildNow()) { if (!this._paintStop) { U.toast('正在参观对方城市，需房主同意协助建造后才能动工', 'warn'); this._paintStop = true; } return false; }
    const mapId = this.currentMapId;
    const def = B.get(type);
    const v = this.validateTile(type, cx, cz, mapId);
    if (!v.ok) {
      if (!v.silent && !this._paintStop) { U.toast(v.reason, 'warn'); this._paintStop = true; }
      return false;
    }
    if (this.silver < def.cost) {
      if (!this._paintStop) { U.toast('银两不足，' + def.name + '每格 ' + def.cost + ' 两', 'warn'); this._paintStop = true; }
      return false;
    }
    this.silver -= def.cost;
    const d = this.mapData(mapId);
    if (type === 'road') {
      d.roads.push([cx, cz]);
      this.world.addRoadMesh(cx, cz);
    } else {
      d.bridges.push([cx, cz]);
      this.world.addBridgeMesh(cx, cz);
      this.world.refreshBridgeEdges();
    }
    this.invalidateIndex(mapId);
    this.world.updateRoadGraph();
    this.recomputeConnectivity(mapId, true);
    this.net.sendOp({ op: type, map: mapId, cx: cx, cz: cz });
    if (!this._paintLogAt || Date.now() - this._paintLogAt > 3000) {
      this._paintLogAt = Date.now();
      this.log((type === 'road' ? '铺设道路' : '架设桥梁') + '（' + def.cost + ' 两/格）', 'info');
    }
    this.questEvent(type, null);
    this.checkGoals();
    this.save();
    this.ui.updateStats();
    return true;
  };

  Game.prototype.removeHit = function (hit) {
    if (!hit) return;
    if (!this.canBuildNow()) { U.toast('正在参观对方城市，需房主同意协助建造后才能拆除', 'warn'); return; }
    const mapId = this.currentMapId;
    const d = this.mapData(mapId);
    if (hit.kind === 'building') {
      const rec = hit.rec;
      const i = d.buildings.indexOf(rec);
      if (i < 0) return;
      const def = B.get(rec.type);
      const refund = Math.floor((def.cost || 0) * 0.5);
      d.buildings.splice(i, 1);
      this.world.removeBuildingMesh(rec);
      this.silver += refund;
      this.invalidateIndex(mapId);
      this.recomputeConnectivity(mapId, true);
      this.log('已拆除「' + def.name + '」，返还 ' + refund + ' 两', 'info');
      this.net.sendOp({ op: 'unbuild', map: mapId, rec: { type: rec.type, cx: rec.cx, cz: rec.cz, rot: rec.rot } });
    } else if (hit.kind === 'road') {
      const i = d.roads.findIndex(function (r) { return r[0] === hit.cx && r[1] === hit.cz; });
      if (i < 0) return;
      d.roads.splice(i, 1);
      this.world.removeRoadMesh(hit.cx, hit.cz);
      this.silver += 1;
      this.invalidateIndex(mapId);
      this.world.updateRoadGraph();
      this.recomputeConnectivity(mapId, true);
      this.log('道路已拆除', 'info');
      this.net.sendOp({ op: 'unroad', map: mapId, cx: hit.cx, cz: hit.cz });
    } else if (hit.kind === 'bridge') {
      const i = d.bridges.findIndex(function (b) { return b[0] === hit.cx && b[1] === hit.cz; });
      if (i < 0) return;
      d.bridges.splice(i, 1);
      this.world.removeBridgeMesh(hit.cx, hit.cz);
      this.world.refreshBridgeEdges();
      this.silver += 6;
      this.invalidateIndex(mapId);
      this.world.updateRoadGraph();
      this.recomputeConnectivity(mapId, true);
      this.log('桥梁已拆除，返还 6 两', 'info');
      this.net.sendOp({ op: 'unbridge', map: mapId, cx: hit.cx, cz: hit.cz });
    }
    this._lastRemoveKey = null;
    this.save();
    this.ui.updateStats();
  };

  /* ---------- 玩家设置（棉绵数量上限、自动存档开关、上次存档） ---------- */
  Game.prototype.mianmianLimitText = function () {
    const n = this.mianmianLimit;
    return (n > 0) ? ('每图至多 ' + n + ' 只') : '每图不限数量';
  };
  Game.prototype.loadSettings = function () {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return;
      const s = JSON.parse(raw);
      if (s && typeof s.mianmianLimit !== 'undefined') {
        const v = Number(s.mianmianLimit);
        if (Number.isFinite(v) && v >= 0) this.mianmianLimit = Math.floor(v);
      }
      if (s && typeof s.autoSaveEnabled === 'boolean') this.autoSaveEnabled = s.autoSaveEnabled;
      if (s && s.lastSaveId) this._lastSaveId = String(s.lastSaveId);
    } catch (e) { /* 忽略损坏的设置 */ }
  };
  Game.prototype.saveSettings = function () {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        mianmianLimit: this.mianmianLimit,
        autoSaveEnabled: this.autoSaveEnabled,
        lastSaveId: this.currentSaveId || this._lastSaveId || null
      }));
    } catch (e) {}
  };
  // 设置棉绵数量上限：正数为每图最多几只，0 表示不限；玩家设置保存在本地，跨存档生效
  Game.prototype.setMianmianLimit = function (n, silent) {
    const v = Number(n);
    if (!Number.isFinite(v) || v < 0) return false;
    this.mianmianLimit = Math.floor(v);
    if (!silent) {
      this.saveSettings();
      const txt = this.mianmianLimit > 0 ? ('棉绵数量上限已设为每图 ' + this.mianmianLimit + ' 只') : '棉绵数量上限已设为不限';
      this.log(txt, 'info');
      if (U.toast) U.toast(txt);
      if (this.ui) {
        if (this.ui.updateCursorHint) this.ui.updateCursorHint();
        if (this.ui.syncMianmianLimit) this.ui.syncMianmianLimit();
        if (this.ui.buildList) this.ui.buildList();
      }
    }
    return true;
  };

  /* ---------- v0.7：棉绵创建与拍打 ---------- */
  Game.prototype.validateMianmian = function (mx, mz) {
    const x = Math.round(mx), z = Math.round(mz);
    const mapId = this.currentMapId;
    const terrain = Maps.terrain(mapId);
    const idx = this.buildIndex(mapId);
    const d = this.mapData(mapId);
    const list = Array.isArray(d.mianmians) ? d.mianmians : [];
    if (x < -76 || x > 76 || z < -76 || z > 76) return { ok: false, reason: '超出地界', x: x, z: z };
    const h = terrain.heightAt(x, z);
    if (h < 0.5) return { ok: false, reason: '棉绵不能放在水面或河岸', x: x, z: z };
    if (h > 3.0) return { ok: false, reason: '山石陡峭，棉绵趴不稳', x: x, z: z };
    const key = x + ',' + z;
    if (idx.cells.has(key)) return { ok: false, reason: '此处有建筑', x: x, z: z };
    // v0.8：棉绵可以趴在道路上（也可以在桥头），不再拒绝道路/桥梁格
    const kos = this.world.keepOuts;
    for (let i = 0; i < kos.length; i++) {
      const k = kos[i];
      if (Math.abs(x - k.x) <= k.hw + 0.3 && Math.abs(z - k.z) <= k.hd + 0.3) return { ok: false, reason: '靠近传送门或地标，不可占用', x: x, z: z };
    }
    const obs = this.world.obstacles;
    for (let i = 0; i < obs.length; i++) {
      const o = obs[i];
      if (Math.abs(o.x - x) < 0.5 + o.r && Math.abs(o.z - z) < 0.5 + o.r) return { ok: false, reason: '此处有树木阻挡', x: x, z: z };
    }
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (r && Math.hypot((r.x || 0) - x, (r.z || 0) - z) < 1.6) return { ok: false, reason: '离别的棉绵太近', x: x, z: z };
    }
    const mmLimit = this.mianmianLimit;
    if (mmLimit > 0 && list.length >= mmLimit) return { ok: false, reason: '每张舆图最多 ' + mmLimit + ' 只棉绵（可在菜单中调整上限）', x: x, z: z };
    if (this.silver < MIANMIAN_COST) return { ok: false, reason: '银两不足，需 ' + MIANMIAN_COST + ' 两', x: x, z: z };
    return { ok: true, x: x, z: z };
  };

  Game.prototype.placeMianmian = function (mx, mz) {
    if (!this.canBuildNow()) { U.toast('正在参观对方城市，需房主同意协助建造后才能放置棉绵', 'warn'); return false; }
    const v = this.validateMianmian(mx, mz);
    if (!v.ok) { U.toast(v.reason, 'warn'); return false; }
    const mapId = this.currentMapId;
    const d = this.mapData(mapId);
    if (!Array.isArray(d.mianmians)) d.mianmians = [];
    this.silver -= MIANMIAN_COST;
    const lucky = Math.random() < MIANMIAN_LUCKY_RATE;
    const rec = { id: 'M' + Date.now() + Math.floor(Math.random() * 1000), x: v.x, z: v.z, lucky: lucky };
    d.mianmians.push(rec);
    if (this.world && this.world.addMianmian) this.world.addMianmian(rec);
    if (lucky) {
      this.log('花费 ' + MIANMIAN_COST + ' 两创建棉绵——金光一闪，竟是万里挑一的幸运棉绵！', 'good');
      U.toast('哇！这只棉绵浑身金光，是幸运棉绵！拍它爆银两！', 'good');
    } else {
      this.log('花费 ' + MIANMIAN_COST + ' 两创建了一只棉绵，它懒洋洋地趴下了', 'info');
      U.toast('棉绵已趴下（点击它可拍它）');
    }
    this.net.sendOp({ op: 'mianmian', map: mapId, rec: rec });
    this.save();
    if (this.ui) this.ui.updateStats();
    return true;
  };

  Game.prototype.mianmianAt = function (cx, cy) {
    this.setRay(cx, cy);
    return this.world.raycastMianmian(this.raycaster);
  };

  // 打棉绵：受惊跳起、抖毛、冒棉絮并逃开；普通棉绵可能掉 1~3 两，幸运棉绵疯狂爆银两
  Game.prototype.hitMianmian = function (entry) {
    if (!entry || !entry.state) return false;
    if (this.paused || this.gameOver) { U.toast('游戏暂停中，棉绵正在打盹', 'warn'); return false; }
    const st = entry.state;
    if (st.hitCd > 0) return false;
    st.hitCd = 0.9;
    const lucky = !!(entry.rec && entry.rec.lucky) || !!(entry.group && entry.group.userData.mianmian && entry.group.userData.mianmian.lucky);
    this.mianmianHits = (this.mianmianHits || 0) + 1;
    if (lucky) this.mianmianLuckyHits = (this.mianmianLuckyHits || 0) + 1;
    if (global.MCMianmian && global.MCMianmian.hit) global.MCMianmian.hit(entry.group);
    const px = entry.group.position.x, pz = entry.group.position.z, py = entry.group.position.y;
    const fled = this.world.fleeMianmian(entry);
    this.world.spawnPuff(px, py + 0.7, pz, lucky);
    let drop = 0;
    if (lucky) {
      drop = 10 + Math.floor(Math.random() * 21); // 10~30 两，疯狂爆银两
    } else if (Math.random() < 0.55) {
      drop = 1 + Math.floor(Math.random() * 3);  // 1~3 两
    }
    if (drop > 0) this.silver += drop;
    if (lucky) {
      this.log('打棉绵：幸运棉绵吓得蹦起来，哗啦啦爆出 ' + drop + ' 两银子！（累计拍打 ' + this.mianmianHits + ' 次）', 'good');
      U.toast('幸运棉绵爆出 ' + drop + ' 两银子！', 'good');
    } else if (drop > 0) {
      this.log('打棉绵：棉绵受惊跳开，掉下 ' + drop + ' 两银子（累计拍打 ' + this.mianmianHits + ' 次）', 'good');
      U.toast('打棉绵：棉绵吓跑了，掉下 ' + drop + ' 两银子', 'good');
    } else {
      this.log('打棉绵：棉绵吓得一蹦，' + (fled ? '一溜烟躲到一边去了' : '在原地抖了抖毛') + '（累计拍打 ' + this.mianmianHits + ' 次）', 'info');
      U.toast('打棉绵：棉绵受惊跳开了', 'info');
    }
    this.checkGoals();
    this.save();
    if (this.ui) this.ui.updateStats();
    return true;
  };

  /* ---------- v0.7：房屋升级（有条件） ---------- */
  Game.prototype.houseUpgradeInfo = function (rec) {
    if (!rec || rec.type !== 'house') return null;
    const level = Math.max(1, Math.min(HOUSE_MAX_LEVEL, rec.level || 1));
    if (level >= HOUSE_MAX_LEVEL) {
      return { level: level, maxLevel: HOUSE_MAX_LEVEL, maxed: true, cost: 0, pop: HOUSE_POP[level], nextPop: HOUSE_POP[level], reqs: [], can: false, reason: '已是最高等级' };
    }
    const next = level + 1;
    const cost = HOUSE_UPGRADE_COST[next] || 0;
    const info = this.needsInfo();
    const happy = info.satisfaction;
    const wells = this.countBuildings('well');
    const clinics = this.countBuildings('clinic');
    const clothiers = this.countBuildings('clothier');
    const reqs = [];
    reqs.push({ label: '民居已连通道路', ok: !!rec.on });
    if (next === 2) {
      reqs.push({ label: '全城满足度 ≥ 55%（现 ' + happy + '%）', ok: happy >= 55 });
      reqs.push({ label: '已建水井 ≥ 1（现 ' + wells + '）', ok: wells >= 1 });
    } else {
      reqs.push({ label: '全城满足度 ≥ 75%（现 ' + happy + '%）', ok: happy >= 75 });
      reqs.push({ label: '已建医馆 ≥ 1（现 ' + clinics + '）', ok: clinics >= 1 });
      reqs.push({ label: '已建布庄 ≥ 1（现 ' + clothiers + '）', ok: clothiers >= 1 });
    }
    reqs.push({ label: '银两 ≥ ' + cost + '（现 ' + Math.floor(this.silver) + '）', ok: this.silver >= cost });
    const bad = reqs.filter(function (r) { return !r.ok; });
    return {
      level: level, maxLevel: HOUSE_MAX_LEVEL, maxed: false, nextLevel: next, cost: cost,
      pop: HOUSE_POP[level], nextPop: HOUSE_POP[next], reqs: reqs, can: bad.length === 0,
      reason: bad.length ? bad[0].label.replace(/（.*$/, '') : ''
    };
  };

  Game.prototype.upgradeHouse = function (rec) {
    if (!this.canBuildNow()) { U.toast('正在参观对方城市，需房主同意协助建造后才能升级', 'warn'); return false; }
    const info = this.houseUpgradeInfo(rec);
    if (!info) return false;
    if (info.maxed) { U.toast('这座民居已是最高等级', 'warn'); return false; }
    if (!info.can) { U.toast('升级条件未满足：' + info.reason, 'warn'); return false; }
    if (this.silver < info.cost) { U.toast('银两不足，需 ' + info.cost + ' 两', 'warn'); return false; }
    const mapId = this.currentMapId;
    this.silver -= info.cost;
    rec.level = info.nextLevel;
    this.invalidateIndex(mapId);
    if (this.world && this.world.refreshBuilding) this.world.refreshBuilding(rec);
    this.recomputeConnectivity(mapId, false);
    this.log('民居升为 ' + rec.level + ' 级（可住 ' + info.nextPop + ' 人），花费 ' + info.cost + ' 两', 'good');
    U.toast('民居升到 ' + rec.level + ' 级！可住 ' + info.nextPop + ' 人', 'good');
    this.net.sendOp({ op: 'house-level', map: mapId, rec: { type: 'house', cx: rec.cx, cz: rec.cz, level: rec.level } });
    this.checkGoals();
    this.save();
    if (this.ui) {
      this.ui.updateStats();
      this.ui.openHouseUpgrade(rec, true);
    }
    return true;
  };

  Game.prototype.countUpgradedHouses = function () {
    let n = 0;
    const self = this;
    Object.keys(this.mapsData).forEach(function (mid) {
      self.mapData(mid).buildings.forEach(function (b) { if (b.type === 'house' && (b.level || 1) > 1) n++; });
    });
    return n;
  };

  Game.prototype.houseAt = function (cx, cy) {
    const hit = this.removeHitAt(cx, cy);
    if (hit && hit.kind === 'building' && hit.rec && hit.rec.type === 'house') return hit.rec;
    return null;
  };

  /* ---------- v0.8：物资产出、钓鱼老头、洞穴探险、外贸建交、商队 ---------- */
  // 伐木场/煤矿厂/铁矿厂/布庄/农田按连通状态持续产出物资到库存
  Game.prototype.tickGoods = function (dt) {
    const self = this;
    const counts = {};
    Object.keys(this.mapsData).forEach(function (mid) {
      const d = self.mapData(mid);
      d.buildings.forEach(function (b) {
        if (!b.on || b.done === false) return;
        if (GOODS_PRODUCTION[b.type]) counts[b.type] = (counts[b.type] || 0) + (b.level || 1);
      });
    });
    let changed = false;
    Object.keys(GOODS_PRODUCTION).forEach(function (type) {
      const n = counts[type] || 0;
      if (!n) return;
      const p = GOODS_PRODUCTION[type];
      const acc = (self.goodAcc[type] || 0) + p.rate * n * dt;
      const whole = Math.floor(acc);
      if (whole > 0) {
        self.inventory[p.good] = (self.inventory[p.good] || 0) + whole;
        self.goodAcc[type] = acc - whole;
        changed = true;
      } else {
        self.goodAcc[type] = acc;
      }
    });
    if (changed && this.ui) this.ui.updateStats();
    return changed;
  };
  // 河边钓鱼老头定时送来鱼干
  Game.prototype.tickFishing = function (dt) {
    if (!this.world || !this.world.fisher) return;
    this.fishTimer -= dt;
    if (this.fishTimer > 0) return;
    this.fishTimer = FISH_INTERVAL;
    this.inventory.fish = (this.inventory.fish || 0) + 1;
    this.log('河边的钓鱼老头递来一条晒好的鱼干（鱼干 +1）', 'info');
    if (this.ui) this.ui.updateStats();
  };
  // 棉绵跳进河里被钓鱼老头钓起：从存档数据里移除这只棉绵并给玩家鱼干
  Game.prototype.onMianmianCaught = function (entry) {
    if (!entry || !entry.rec) return;
    const rec = entry.rec;
    const mapId = this.currentMapId;
    const d = this.mapData(mapId);
    if (Array.isArray(d.mianmians)) {
      let i = d.mianmians.indexOf(rec);
      if (i < 0) i = d.mianmians.findIndex(function (r) { return r && r.id === rec.id; });
      if (i >= 0) d.mianmians.splice(i, 1);
    }
    this.inventory.fish = (this.inventory.fish || 0) + 2;
    this.log('棉绵跳进河里戏水，竟被河边的钓鱼老头钓了起来！鱼干 +2', 'event');
    U.toast('钓鱼老头把跳水的棉绵钓上来了！鱼干 +2', 'good');
    if (this.ui) this.ui.updateStats();
    this.save();
  };

  // 洞穴：当前舆图上的洞穴列表
  Game.prototype.cavesForMap = function (mapId) {
    return Maps.caves ? Maps.caves(mapId || this.currentMapId) : [];
  };
  Game.prototype.caveStateKey = function (mapId, idx) { return mapId + ':' + idx; };
  Game.prototype.caveCooldown = function (mapId, idx) {
    return Math.max(0, this.caveRuns[this.caveStateKey(mapId, idx)] || 0);
  };
  Game.prototype.tickCaves = function (dt) {
    const self = this;
    Object.keys(this.caveRuns).forEach(function (k) {
      self.caveRuns[k] -= dt;
      if (self.caveRuns[k] <= 0) delete self.caveRuns[k];
    });
  };
  // 派出洞穴探险小队：需建有探险营地（且已连通道路），消耗 20 两，冷却 25 秒
  Game.prototype.dispatchCaveTeam = function (mapId, idx) {
    mapId = mapId || this.currentMapId;
    const caves = this.cavesForMap(mapId);
    const cave = caves[idx];
    if (!cave) return { ok: false, reason: '此处没有洞穴' };
    if (!this.hasBuilding('cavepost')) return { ok: false, reason: '需先建造「探险营地」并连通道路，才能派出探险小队' };
    const cd = this.caveCooldown(mapId, idx);
    if (cd > 0) return { ok: false, reason: '探险小队尚未归来（还需 ' + Math.ceil(cd) + ' 秒）' };
    if (this.silver < CAVE_TEAM_COST) return { ok: false, reason: '银两不足，派队需 ' + CAVE_TEAM_COST + ' 两' };
    this.silver -= CAVE_TEAM_COST;
    this.caveRuns[this.caveStateKey(mapId, idx)] = CAVE_COOLDOWN;
    const r = Math.random();
    let res;
    if (r < 0.35) {
      res = { ok: true, outcome: 'nothing', text: '探险小队举着火把深入洞穴，转了一圈却一无所获，只好空手而归。' };
    } else if (r < 0.82) {
      const pool = ['wood', 'stone', 'coal', 'iron', 'cloth', 'fish', 'grain'];
      const good = pool[Math.floor(Math.random() * pool.length)];
      const count = 3 + Math.floor(Math.random() * 6);
      this.inventory[good] = (this.inventory[good] || 0) + count;
      res = { ok: true, outcome: 'goods', good: good, count: count, text: '探险小队在洞穴深处找到' + (GOODS_NAMES[good] || good) + ' ×' + count + '！' };
    } else {
      const count = 1 + Math.floor(Math.random() * 3);
      this.inventory.gem = (this.inventory.gem || 0) + count;
      res = { ok: true, outcome: 'gem', good: 'gem', count: count, text: '运气爆棚！探险小队在洞穴最深处挖到了钻石 ×' + count + '！' };
    }
    this.log('【洞穴探险】' + res.text, res.outcome === 'gem' ? 'good' : 'info');
    U.toast(res.text, res.outcome === 'gem' ? 'good' : undefined);
    this.save();
    if (this.ui) { this.ui.renderCaves && this.ui.renderCaves(); this.ui.updateStats(); }
    return res;
  };

  // 外贸：城市状态与送礼
  Game.prototype.foreignCities = function () { return FOREIGN_CITIES; };
  Game.prototype.cityState = function (cityId) {
    if (!this.diplomacy[cityId]) this.diplomacy[cityId] = { relation: 0, established: false, gifts: 0 };
    return this.diplomacy[cityId];
  };
  Game.prototype.establishedCities = function () {
    const self = this;
    return FOREIGN_CITIES.filter(function (c) { return self.cityState(c.id).established; });
  };
  Game.prototype.giftCity = function (cityId, good, count) {
    const city = FOREIGN_CITIES.find(function (c) { return c.id === cityId; });
    if (!city) return { ok: false, reason: '没有这座城市' };
    const st = this.cityState(cityId);
    const n = Math.max(1, Math.floor(Number(count) || 1));
    const gname = GOODS_NAMES[good] || good;
    if ((this.inventory[good] || 0) < n) return { ok: false, reason: '库存不足，需要 ' + n + ' 份' + gname };
    this.inventory[good] -= n;
    const liked = city.likes.indexOf(good) >= 0;
    const want = (liked ? 12 : 5) + Math.min(6, Math.floor((n - 1) / 2) * 2);
    const wasEstablished = !!st.established;
    const before = st.relation;
    st.gifts = (st.gifts || 0) + 1;
    st.relation = Math.min(100, st.relation + want);
    const gain = st.relation - before;
    let established = false;
    if (!st.established && st.relation >= 60) {
      const chance = Math.min(1, (st.relation - 50) / 40);
      if (Math.random() < chance) { st.established = true; established = true; }
    }
    if (established) {
      this.log('【外贸建交】「' + city.name + '」收下' + gname + ' ×' + n + '，愿与我国通商建交！商队将往来贸易站', 'good');
      U.toast('与「' + city.name + '」成功建交！', 'good');
    } else if (wasEstablished) {
      this.log('【外贸】向已建交的「' + city.name + '」再赠' + gname + ' ×' + n + '，关系 +' + gain + '（现 ' + st.relation + '/100）' + (gain === 0 ? '，关系已满，对方仍欣然收下' : (liked ? '，对方甚是喜欢' : '')), 'info');
      U.toast(gain > 0 ? '「' + city.name + '」关系 +' + gain + '（' + st.relation + '/100）' : '「' + city.name + '」关系已满（100/100）', 'good');
    } else {
      this.log('【外贸】向「' + city.name + '」赠送' + gname + ' ×' + n + '，关系 +' + gain + '（现 ' + st.relation + '/100）' + (liked ? '，对方甚是喜欢' : ''), 'info');
      U.toast('「' + city.name + '」关系 +' + gain + '（' + st.relation + '/100）', 'good');
    }
    this.save();
    if (this.ui) { if (this.ui.renderDiplomacy) this.ui.renderDiplomacy(); this.ui.updateStats(); }
    return { ok: true, relation: st.relation, gain: gain, established: established, liked: liked, wasEstablished: wasEstablished };
  };
  // 送礼（银两）：每 10 两提升 1 点关系；建交后仍可继续送礼
  Game.prototype.giftSilver = function (cityId, amount) {
    const city = FOREIGN_CITIES.find(function (c) { return c.id === cityId; });
    if (!city) return { ok: false, reason: '没有这座城市' };
    const st = this.cityState(cityId);
    const amt = Math.max(10, Math.floor(Number(amount) || 10));
    if (this.silver < amt) return { ok: false, reason: '银两不足，需 ' + amt + ' 两' };
    this.silver -= amt;
    const want = Math.max(1, Math.floor(amt / 10));
    const wasEstablished = !!st.established;
    const before = st.relation;
    st.gifts = (st.gifts || 0) + 1;
    st.relation = Math.min(100, st.relation + want);
    const gain = st.relation - before;
    let established = false;
    if (!st.established && st.relation >= 60) {
      const chance = Math.min(1, (st.relation - 50) / 40);
      if (Math.random() < chance) { st.established = true; established = true; }
    }
    if (established) {
      this.log('【外贸建交】「' + city.name + '」收下 ' + amt + ' 两厚礼，愿与我国通商建交！', 'good');
      U.toast('与「' + city.name + '」成功建交！', 'good');
    } else if (wasEstablished) {
      this.log('【外贸】向已建交的「' + city.name + '」再赠银两 ' + amt + ' 两，关系 +' + gain + '（现 ' + st.relation + '/100）' + (gain === 0 ? '，关系已满，对方仍欣然收下' : ''), 'info');
      U.toast(gain > 0 ? '「' + city.name + '」关系 +' + gain + '（' + st.relation + '/100）' : '「' + city.name + '」关系已满（100/100）', 'good');
    } else {
      this.log('【外贸】向「' + city.name + '」赠送银两 ' + amt + ' 两，关系 +' + gain + '（现 ' + st.relation + '/100）', 'info');
      U.toast('「' + city.name + '」关系 +' + gain + '（' + st.relation + '/100）', 'good');
    }
    this.save();
    if (this.ui) { if (this.ui.renderDiplomacy) this.ui.renderDiplomacy(); this.ui.updateStats(); }
    return { ok: true, relation: st.relation, gain: gain, established: established, wasEstablished: wasEstablished };
  };
  // v0.8.2：建交城市也会遣使回礼——每隔一段时间送来银两或特产，并提升关系
  Game.prototype.tickCityGifts = function (dt) {
    const est = this.establishedCities();
    if (!est.length) { this.cityGiftTimer = Math.min(this.cityGiftTimer, 15); return; }
    this.cityGiftTimer -= dt;
    if (this.cityGiftTimer > 0) return;
    this.cityGiftTimer = CITY_GIFT_INTERVAL;
    this.receiveCityGift();
  };
  Game.prototype.receiveCityGift = function (cityId) {
    const est = this.establishedCities();
    if (!est.length) return null;
    let city = null;
    if (cityId) city = est.find(function (c) { return c.id === cityId; }) || null;
    if (!city) city = est[Math.floor(Math.random() * est.length)];
    const st = this.cityState(city.id);
    const before = st.relation;
    st.relation = Math.min(100, st.relation + 2);
    const gain = st.relation - before;
    const res = { ok: true, cityId: city.id, cityName: city.name, silver: 0, good: null, count: 0, gain: gain };
    let text;
    if (Math.random() < 0.4) {
      const amt = 20 + Math.floor(Math.random() * 4) * 10;   // 20 / 30 / 40 / 50 两
      this.silver += amt;
      res.silver = amt;
      text = '「' + city.name + '」遣使送来银两 ' + amt + ' 两';
    } else {
      const pool = [city.specialty].concat(city.likes || []);
      const good = pool[Math.floor(Math.random() * pool.length)];
      const count = 2 + Math.floor(Math.random() * 3);       // 2~4 份
      this.inventory[good] = (this.inventory[good] || 0) + count;
      res.good = good; res.count = count;
      text = '「' + city.name + '」遣使送来' + (GOODS_NAMES[good] || good) + ' ×' + count;
    }
    this.log('【外贸】' + text + '，关系 +' + gain + '（现 ' + st.relation + '/100）', 'good');
    U.toast(text + '（关系 +' + gain + '）', 'good');
    this.save();
    if (this.ui) { if (this.ui.renderDiplomacy) this.ui.renderDiplomacy(); this.ui.updateStats(); }
    return res;
  };
  // 建交城市的商队定期抵达贸易站
  Game.prototype.tickCaravans = function (dt) {
    for (let i = this.caravans.length - 1; i >= 0; i--) {
      this.caravans[i].ttl = (this.caravans[i].ttl || 0) - dt;
      if (this.caravans[i].ttl <= 0) this.caravans.splice(i, 1);
    }
    const est = this.establishedCities();
    if (!est.length || !this.hasBuilding('tradeStation')) { this.caravanTimer = Math.min(this.caravanTimer, 15); return; }
    this.caravanTimer -= dt;
    if (this.caravanTimer > 0) return;
    this.caravanTimer = CARAVAN_INTERVAL;
    if (this.caravans.length >= 5) return;
    const city = est[Math.floor(Math.random() * est.length)];
    const good = city.specialty;
    const count = 2 + Math.floor(Math.random() * 3);
    const wantSilver = 10 + count * 6;
    const cv = {
      id: 'C' + Date.now() + Math.floor(Math.random() * 1000),
      cityId: city.id, cityName: city.name, good: good, count: count, wantSilver: wantSilver, ttl: CARAVAN_TTL
    };
    this.caravans.push(cv);
    this.log('【商队】「' + city.name + '」的商队抵达贸易站，带来' + (GOODS_NAMES[good] || good) + ' ×' + count + '，开价 ' + wantSilver + ' 两', 'event');
    U.toast('「' + city.name + '」商队抵达贸易站！', 'good');
    if (this.ui && this.ui.renderDiplomacy) this.ui.renderDiplomacy();
  };
  Game.prototype.acceptCaravan = function (id) {
    const i = this.caravans.findIndex(function (c) { return c.id === id; });
    if (i < 0) return false;
    const cv = this.caravans[i];
    if (this.silver < cv.wantSilver) { U.toast('银两不足，需 ' + cv.wantSilver + ' 两', 'warn'); return false; }
    this.silver -= cv.wantSilver;
    this.inventory[cv.good] = (this.inventory[cv.good] || 0) + cv.count;
    this.caravans.splice(i, 1);
    this.log('【商队】与「' + cv.cityName + '」成交：花费 ' + cv.wantSilver + ' 两，购得' + (GOODS_NAMES[cv.good] || cv.good) + ' ×' + cv.count, 'good');
    U.toast('与「' + cv.cityName + '」商队成交！', 'good');
    this.save();
    if (this.ui) { if (this.ui.renderDiplomacy) this.ui.renderDiplomacy(); this.ui.updateStats(); }
    return true;
  };

  /* ---------- v0.8：联机互访与协助建造 ---------- */
  Game.prototype.canBuildNow = function () {
    if (this.visit && this.visit.active && !this.visit.canHelp) return false;
    return true;
  };
  // 进入参观模式：暂存自己的城市，载入对方城市（只读；房主同意后可协助建造）
  Game.prototype.enterVisit = function (hostName, hostId, data) {
    if (!data || !data.mapsData) return false;
    if (!this.visit || !this.visit.active) {
      this.visit = {
        hostName: hostName || '房主', hostId: hostId || null, active: true, canHelp: false,
        own: {
          mapsData: JSON.parse(JSON.stringify(this.mapsData)),
          unlocked: JSON.parse(JSON.stringify(this.unlocked)),
          currentMapId: this.currentMapId,
          silver: this.silver,
          inventory: JSON.parse(JSON.stringify(this.inventory))
        }
      };
    }
    this.visit.hostName = hostName || this.visit.hostName;
    this.visit.active = true;
    this.mapsData = JSON.parse(JSON.stringify(data.mapsData));
    if (data.unlocked) this.unlocked = data.unlocked;
    this._idxCache = {};
    this.cancelTool();
    this.world.loadMap(this.currentMapId, this.mapData(this.currentMapId), (id) => this.isUnlocked(id));
    this.refreshNpcPortals();
    this.recomputeConnectivity(this.currentMapId, false);
    this.applyMapView(this.currentMapId, true);
    this.updateCamera(0);
    if (this.ui) { this.ui.mapList(); this.ui.updateStats(); if (this.ui.updateVisitBar) this.ui.updateVisitBar(); }
    this.log('正在参观「' + this.visit.hostName + '」的城市' + (this.visit.canHelp ? '（可协助建造）' : '（只读参观）'), 'info');
    return true;
  };
  Game.prototype.leaveVisit = function (silent) {
    const v = this.visit;
    if (!v || !v.active) return false;
    this.visit = null;
    this.mapsData = v.own.mapsData;
    this.unlocked = v.own.unlocked;
    this.currentMapId = v.own.currentMapId;
    this._idxCache = {};
    this.cancelTool();
    this.world.loadMap(this.currentMapId, this.mapData(this.currentMapId), (id) => this.isUnlocked(id));
    this.refreshNpcPortals();
    this.recomputeConnectivity(this.currentMapId, false);
    this.applyMapView(this.currentMapId, true);
    this.updateCamera(0);
    if (this.ui) { this.ui.mapList(); this.ui.updateStats(); if (this.ui.updateVisitBar) this.ui.updateVisitBar(); }
    if (!silent) this.log('已离开参观，回到自己的城市', 'info');
    return true;
  };
  Game.prototype.requestVisit = function () {
    if (!this.net.connected) { U.toast('请先联机', 'warn'); return false; }
    this.net.send({ t: 'visit:request', name: this.net.name });
    this.log('已发出参观请求，等待房主分享城市…', 'info');
    U.toast('正在请求参观对方城市…');
    return true;
  };
  Game.prototype.requestHelp = function () {
    if (!this.net.connected) { U.toast('请先联机', 'warn'); return false; }
    if (!this.visit || !this.visit.active) { U.toast('请先参观对方的城市，再申请协助建造', 'warn'); return false; }
    if (this.visit.canHelp) { U.toast('房主已同意你协助建造', 'info'); return true; }
    this.net.send({ t: 'help:request', name: this.net.name });
    this.log('已向「' + this.visit.hostName + '」申请协助建造，等待同意…', 'info');
    U.toast('已申请协助建造，等待房主同意');
    return true;
  };
  Game.prototype.onVisitRequest = function (name, peerId) {
    // 房主收到参观请求：把自己的城市布局分享给对方（参观默认允许）
    this.net.send({ t: 'visit:state', to: peerId || null, name: this.net.name, data: this.exportState() });
    this.log('【联机】' + (name || '访客') + ' 前来参观你的城市', 'info');
    U.toast((name || '访客') + ' 正在参观你的城市', 'info');
  };
  Game.prototype.onVisitState = function (m) {
    if (!m || !m.data) return;
    if (m.to && this.net.id && m.to !== this.net.id) return;
    this.enterVisit(m.name || '房主', m.id || null, m.data);
    U.toast('正在参观「' + (m.name || '房主') + '」的城市', 'good');
  };
  Game.prototype.onHelpRequest = function (name, peerId) {
    this.helpRequests.push({ name: name || '访客', peerId: peerId || null, at: Date.now() });
    this.log('【联机】' + (name || '访客') + ' 请求协助建造你的城市', 'event');
    U.toast((name || '访客') + ' 请求协助建造，请到联机面板处理', 'good');
    if (this.ui && this.ui.openHelpRequest) this.ui.openHelpRequest();
  };
  Game.prototype.answerHelpRequest = function (peerId, accept) {
    let i = this.helpRequests.findIndex(function (r) { return peerId && r.peerId === peerId; });
    if (i < 0) i = 0;
    if (!this.helpRequests.length) return false;
    const req = this.helpRequests.splice(i, 1)[0];
    if (accept) {
      this.net.send({ t: 'help:accept', to: req.peerId, name: this.net.name });
      this.log('已同意「' + req.name + '」协助建造你的城市', 'good');
      U.toast('已同意 ' + req.name + ' 协助建造', 'good');
    } else {
      this.net.send({ t: 'help:deny', to: req.peerId, name: this.net.name });
      this.log('已婉拒「' + req.name + '」的协助建造请求', 'info');
      U.toast('已婉拒 ' + req.name, 'info');
    }
    if (this.ui && this.ui.openHelpRequest) this.ui.openHelpRequest();
    return true;
  };
  Game.prototype.revokeHelp = function () {
    if (this.net.connected) this.net.send({ t: 'help:revoke', name: this.net.name });
    if (this.visit) this.visit.canHelp = false;
    this.log('已收回协助建造权限', 'info');
    if (this.ui && this.ui.updateVisitBar) this.ui.updateVisitBar();
    return true;
  };
  Game.prototype.onHelpAnswer = function (m) {
    if (m.to && this.net.id && m.to !== this.net.id) return;
    if (!this.visit || !this.visit.active) return;
    if (m.t === 'help:accept') {
      this.visit.canHelp = true;
      this.log('【联机】「' + (m.name || this.visit.hostName) + '」同意了你的协助建造请求，现在可以帮 TA 建造了', 'good');
      U.toast('房主同意你协助建造！', 'good');
    } else if (m.t === 'help:deny') {
      this.visit.canHelp = false;
      this.log('【联机】「' + (m.name || this.visit.hostName) + '」婉拒了协助建造请求', 'info');
      U.toast('房主婉拒了协助建造请求', 'warn');
    } else if (m.t === 'help:revoke') {
      this.visit.canHelp = false;
      this.log('【联机】房主收回了协助建造权限', 'warn');
      U.toast('房主收回了协助建造权限', 'warn');
    }
    if (this.ui && this.ui.updateVisitBar) this.ui.updateVisitBar();
  };

  /* ---------- 传送 / 解锁 ---------- */
  Game.prototype.tryUnlock = function (id) {
    const m = Maps.get(id);
    if (this.isUnlocked(id)) { this.teleportTo(id); return; }
    const cost = Maps.PORTAL_COST;
    if (this.silver < cost) {
      U.toast('银两不足，解锁传送门尚差 ' + U.fmt(cost - this.silver) + ' 两', 'warn');
      this.log('银两不足，无法解锁传送门「' + m.name + '」（需 ' + cost + ' 两）', 'warn');
      return;
    }
    this.silver -= cost;
    this.unlocked[id] = true;
    this.log('花费 ' + cost + ' 两解锁传送门，通往「' + m.name + '」', 'good');
    U.toast('已解锁传送门「' + m.name + '」！', 'good');
    this.questEvent('unlock', id);
    this.save();
    this.ui.mapList();
    this.ui.updateStats();
    this.teleportTo(id);
  };

  Game.prototype.applyMapView = function (mapId, reset) {
    const map = Maps.get(mapId);
    const v = map.view || { x: 0, z: 0, yaw: 0.5, dist: 48, pitch: 0.75 };
    if (reset) {
      this.camYaw = v.yaw; this.camDist = v.dist; this.camPitch = v.pitch;
      this.camTarget.set(v.x, this.world.terrain.heightAt(v.x, v.z) + 1, v.z);
    }
  };

  Game.prototype.teleportTo = function (mapId) {
    if (!this.isUnlocked(mapId)) {
      const m = Maps.get(mapId);
      if (this.ui) this.ui.confirmUnlock(m);
      return;
    }
    if (mapId === this.currentMapId) return;
    this.save();
    this.currentMapId = mapId;
    this._lastRemoveKey = null;
    this.hover = null;
    this.world.loadMap(mapId, this.mapData(mapId), (id) => this.isUnlocked(id));
    this.refreshNpcPortals();
    const map = Maps.get(mapId);
    this.applyMapView(mapId, true);
    this.updateCamera(0);
    this.world.setSunTarget(this.camTarget.x, this.camTarget.z);
    this.recomputeConnectivity(mapId, false);
    this.cases.clear();
    const travelers = (this.travelers && this.travelers[mapId]) || 0;
    if (travelers) {
      this.world.npc.setPopulation(this.totalPop() + travelers);
      this.log(travelers + ' 位小人从传送门抵达「' + map.name + '」', 'info');
      this.travelers[mapId] = 0;
    }
    this.ui.mapList();
    this.ui.updateStats();
    this.log('穿过传送门，抵达「' + map.name + '」', 'good');
    this.net.sendOp({ op: 'presence', map: mapId });
    if (this.selected) { this.world.setGhost(this.selected === 'remove' ? null : this.selected, this.ghostRot); }
  };

  /* ---------- 联机回调 ---------- */
  Game.prototype.onNetworkChange = function (connected, reconnected) {
    if (this.ui) this.ui.updateStats();
    if (connected) {
      this.log(reconnected ? '已重新连接联机服务器，继续与其他东家同步营造' : '已连接联机服务器，可与其他东家聊天、共建城市或互访参观', 'info');
      // v0.8：以「互访参观」模式加入时，连上即发出参观请求
      if (!this.net.isHost && this.netMode === 'visit') this.requestVisit();
    } else {
      if (this.visit && this.visit.active) this.leaveVisit(true);
      this.helpRequests = [];
      if (this.ui && this.ui.updateVisitBar) this.ui.updateVisitBar();
      if (this.net && this.net.reconnecting) this.log('与联机服务器断开连接，正在自动重连…', 'warn');
    }
  };
  Game.prototype.sendChat = function (text) {
    text = String(text || '').trim().slice(0, 120);
    if (!text) return;
    const name = this.net.connected ? this.net.name : '我';
    if (this.net.connected) this.net.sendChat(text);
    if (this.ui) this.ui.addChat(name, text, true);
  };
  Game.prototype.onPeerChat = function (name, text) {
    if (this.ui) this.ui.addChat(name, text, false);
  };
  Game.prototype.onPeerOp = function (m) {
    if (!m || !m.map) return;
    const mapId = m.map;
    const d = this.mapData(mapId);
    const cur = mapId === this.currentMapId;
    if (m.op === 'build' && m.rec) {
      const r = m.rec;
      if (d.buildings.some(function (b) { return b.cx === r.cx && b.cz === r.cz && b.type === r.type; })) return;
      const rec = Object.assign({}, r);
      const idx = this.buildIndex(mapId);
      rec.on = this.isConnected(rec, idx);
      d.buildings.push(rec);
      if (cur) { this.invalidateIndex(mapId); this.world.addBuildingMesh(rec); this.recomputeConnectivity(mapId, false); }
      else this.invalidateIndex(mapId);
      this.ui.updateStats();
    } else if (m.op === 'road' || m.op === 'bridge') {
      const arr = m.op === 'road' ? d.roads : d.bridges;
      if (arr.some(function (p) { return p[0] === m.cx && p[1] === m.cz; })) return;
      arr.push([m.cx, m.cz]);
      if (cur) {
        if (m.op === 'road') this.world.addRoadMesh(m.cx, m.cz);
        else { this.world.addBridgeMesh(m.cx, m.cz); this.world.refreshBridgeEdges(); }
        this.invalidateIndex(mapId);
        this.world.updateRoadGraph();
        this.recomputeConnectivity(mapId, false);
      } else this.invalidateIndex(mapId);
      this.ui.updateStats();
    } else if (m.op === 'unbuild' && m.rec) {
      const r = m.rec;
      const i = d.buildings.findIndex(function (b) { return b.type === r.type && b.cx === r.cx && b.cz === r.cz; });
      if (i >= 0) {
        const rec = d.buildings[i];
        d.buildings.splice(i, 1);
        if (cur) { this.world.removeBuildingMesh(rec); this.recomputeConnectivity(mapId, false); }
        else this.invalidateIndex(mapId);
        this.ui.updateStats();
      }
    } else if (m.op === 'unroad') {
      const i = d.roads.findIndex(function (p) { return p[0] === m.cx && p[1] === m.cz; });
      if (i >= 0) {
        d.roads.splice(i, 1);
        if (cur) { this.world.removeRoadMesh(m.cx, m.cz); this.invalidateIndex(mapId); this.world.updateRoadGraph(); this.recomputeConnectivity(mapId, false); }
        else this.invalidateIndex(mapId);
        this.ui.updateStats();
      }
    } else if (m.op === 'unbridge') {
      const i = d.bridges.findIndex(function (p) { return p[0] === m.cx && p[1] === m.cz; });
      if (i >= 0) {
        d.bridges.splice(i, 1);
        if (cur) { this.world.removeBridgeMesh(m.cx, m.cz); this.world.refreshBridgeEdges(); this.invalidateIndex(mapId); this.world.updateRoadGraph(); this.recomputeConnectivity(mapId, false); }
        else this.invalidateIndex(mapId);
        this.ui.updateStats();
      }
    } else if (m.op === 'mianmian' && m.rec) {
      if (!Array.isArray(d.mianmians)) d.mianmians = [];
      if (!d.mianmians.some(function (r) { return r && r.id === m.rec.id; })) {
        d.mianmians.push(m.rec);
        if (cur && this.world && this.world.addMianmian) this.world.addMianmian(m.rec);
        if (cur && m.rec.lucky) this.log('【联机】对方创建了一只幸运棉绵！', 'good');
      }
    } else if (m.op === 'house-level' && m.rec) {
      const i = d.buildings.findIndex(function (b) { return b.type === 'house' && b.cx === m.rec.cx && b.cz === m.rec.cz; });
      if (i >= 0) {
        const rec = d.buildings[i];
        rec.level = Math.max(1, Math.min(HOUSE_MAX_LEVEL, m.rec.level || 1));
        if (cur) this.world.refreshBuilding(rec);
        this.invalidateIndex(mapId);
        if (cur) this.recomputeConnectivity(mapId, false);
        this.ui.updateStats();
      }
    }
  };

  /* ---------- 输入 ---------- */
  Game.prototype.bindInput = function () {
    const self = this;
    const dom = this.world.renderer.domElement;

    window.addEventListener('keydown', function (e) {
      self.userInteracted = true;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      self.keys[k] = true;
      if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); if (self.ui) self.ui.openSave(); return; }
      if (e.key >= '1' && e.key <= '9') {
        const def = B.DEFS[parseInt(e.key, 10) - 1];
        if (def) { self.selected = null; self.selectTool(def.id); }
        e.preventDefault();
        return;
      }
      if (k === 'r') { self.rotateGhost(e.shiftKey ? -1 : 1); e.preventDefault(); }
      else if (k === 'p' || e.key === 'Pause') { self.togglePause(); e.preventDefault(); }
      else if (k === 'x') self.selectTool('remove');
      else if (k === 'b') { const p = document.getElementById('buildpanel'); p.classList.toggle('collapsed'); }
      else if (k === 'm') { const p = document.getElementById('mappanel'); p.classList.toggle('collapsed'); }
      else if (k === 'l') { const p = document.getElementById('logpanel'); p.classList.toggle('collapsed'); }
      else if (e.key === 'Escape') self.cancelTool();
      else if (e.key === 'Enter') {
        const ci = document.getElementById('chat-input');
        if (ci) { ci.focus(); e.preventDefault(); }
      }
      else if (e.key === 'F5') e.preventDefault();
      else if (k === 'q') { self.camYaw += 0.08; }
      else if (k === 'e') { self.camYaw -= 0.08; }
    });
    window.addEventListener('keyup', function (e) { self.keys[e.key.toLowerCase()] = false; });
    window.addEventListener('blur', function () { self.keys = {}; self.mouse.down = false; self.mouse.dragMode = null; self.mouse.painting = false; });

    dom.addEventListener('pointerdown', function (e) {
      self.userInteracted = true;
      self.mouse.down = true; self.mouse.button = e.button;
      self.mouse.x = e.clientX; self.mouse.y = e.clientY;
      self.mouse.sx = e.clientX; self.mouse.sy = e.clientY;
      self.mouse.moved = false; self.mouse.painting = false; self.mouse.dragMode = null; self.mouse.lastCell = null;
      self._paintStop = false;
      if (e.button === 1) { self.mouse.dragMode = 'pan'; e.preventDefault(); return; }
      if (e.button === 0) {
        // 点到棉绵：拍它一下（无论当前是否选了工具），且不触发放置/拆除/传送
        const mm = self.mianmianAt(e.clientX, e.clientY);
        if (mm) {
          self._mmHitAtDown = true;
          self.hitMianmian(mm);
          return;
        }
        if (self.selected && self.selected !== 'remove') {
          if (self.selected === 'mianmian') {
            const cell = self.cellAt(e.clientX, e.clientY);
            if (cell) self.placeMianmian(cell[0], cell[1]);
          } else {
            const def = B.get(self.selected);
            if (def.tile) {
              self.mouse.painting = true;
              const cell = self.cellAt(e.clientX, e.clientY);
              if (cell) { self.mouse.lastCell = cell; self.placeTile(def.id, cell[0], cell[1]); }
            } else {
              const cell = self.cellAt(e.clientX, e.clientY);
              if (cell) self.attemptPlace(cell[0], cell[1]);
            }
          }
        } else if (self.selected === 'remove') {
          self.mouse.painting = true;
          const hit = self.removeHitAt(e.clientX, e.clientY);
          if (hit) self.removeHit(hit);
        } else {
          self.mouse.dragMode = 'rotate';
        }
      }
    });
    window.addEventListener('pointermove', function (e) {
      if (self.mouse.down) {
        const dx = e.clientX - self.mouse.x, dy = e.clientY - self.mouse.y;
        if (Math.abs(e.clientX - self.mouse.sx) + Math.abs(e.clientY - self.mouse.sy) > 5) self.mouse.moved = true;
        if (self.mouse.dragMode === 'rotate') {
          self.camYaw -= dx * 0.006;
          self.camPitch = U.clamp(self.camPitch + dy * 0.004, 0.45, 1.32);
        } else if (self.mouse.dragMode === 'pan') {
          const sp = self.camDist * 0.0016;
          const rightX = Math.cos(self.camYaw), rightZ = -Math.sin(self.camYaw);
          const fwdX = -Math.sin(self.camYaw), fwdZ = -Math.cos(self.camYaw);
          self.camTarget.x = U.clamp(self.camTarget.x - rightX * dx * sp + fwdX * dy * sp, -74, 74);
          self.camTarget.z = U.clamp(self.camTarget.z - rightZ * dx * sp + fwdZ * dy * sp, -74, 74);
        } else if (self.mouse.painting) {
          if (self.selected === 'remove') {
            const hit = self.removeHitAt(e.clientX, e.clientY);
            if (hit) self.removeHit(hit);
          } else if (self.selected) {
            const def = B.get(self.selected);
            if (def.tile) {
              const cell = self.cellAt(e.clientX, e.clientY);
              if (cell && !self._paintStop) {
                const last = self.mouse.lastCell || cell;
                const line = self.lineCells(last[0], last[1], cell[0], cell[1]);
                for (let i = 0; i < line.length; i++) {
                  if (self._paintStop) break;
                  self.placeTile(def.id, line[i][0], line[i][1]);
                }
                self.mouse.lastCell = cell;
              }
            }
          }
        }
        self.mouse.x = e.clientX; self.mouse.y = e.clientY;
      }
      if (e.target === dom || self.mouse.down) self.updateHover(e.clientX, e.clientY);
    });
    window.addEventListener('pointerup', function (e) {
      if (!self.mouse.down) return;
      const wasPainting = self.mouse.painting;
      const drag = self.mouse.dragMode;
      const hitMm = self._mmHitAtDown;
      self._mmHitAtDown = false;
      self.mouse.down = false; self.mouse.painting = false; self.mouse.dragMode = null;
      if (hitMm) return;
      if (!self.mouse.moved && e.target === dom && e.button === 0 && !wasPainting && drag !== 'pan') {
        // 无工具（或仅按下未拖动）时点击：传送门 / 民居升级
        const portal = self.portalAt(e.clientX, e.clientY);
        if (portal) {
          const def = portal.userPortal.def;
          if (self.isUnlocked(def.to)) self.teleportTo(def.to);
          else self.ui.confirmUnlock(Maps.get(def.to));
          return;
        }
        const house = self.houseAt(e.clientX, e.clientY);
        if (house) self.ui.openHouseUpgrade(house);
      }
    });
    dom.addEventListener('wheel', function (e) {
      e.preventDefault();
      self.camDist = U.clamp(self.camDist + Math.sign(e.deltaY) * 3.5, 16, 88);
    }, { passive: false });
    dom.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      if (self.selected) { self.cancelTool(); U.toast('已取消'); }
    });
    dom.addEventListener('pointerleave', function () {
      if (!self.mouse.down) { self.hover = null; self.world.hideGhost(); }
    });
  };

  Game.prototype.lineCells = function (x0, z0, x1, z1) {
    const out = [];
    let dx = Math.abs(x1 - x0), dz = Math.abs(z1 - z0);
    const sx = x0 < x1 ? 1 : -1, sz = z0 < z1 ? 1 : -1;
    let err = dx - dz, x = x0, z = z0;
    for (let guard = 0; guard < 200; guard++) {
      out.push([x, z]);
      if (x === x1 && z === z1) break;
      const e2 = 2 * err;
      if (e2 > -dz) { err -= dz; x += sx; }
      if (e2 < dx) { err += dx; z += sz; }
    }
    return out;
  };

  Game.prototype.setRay = function (cx, cy) {
    const dom = this.world.renderer.domElement;
    const rect = dom.getBoundingClientRect();
    this.ndc.x = ((cx - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((cy - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.world.camera);
  };
  Game.prototype.cellAt = function (cx, cy) {
    this.setRay(cx, cy);
    const g = this.world.raycastGround(this.raycaster);
    if (!g) return null;
    return [Math.round(g.x), Math.round(g.z)];
  };
  Game.prototype.portalAt = function (cx, cy) {
    this.setRay(cx, cy);
    return this.world.raycastPortal(this.raycaster);
  };
  Game.prototype.removeHitAt = function (cx, cy) {
    this.setRay(cx, cy);
    return this.world.raycastRemovable(this.raycaster);
  };

  Game.prototype.updateHover = function (clientX, clientY) {
    const world = this.world;
    const cell = this.cellAt(clientX, clientY);
    this.hover = cell;
    if (!this.selected) { world.hideGhost(); return; }
    if (this.selected === 'remove') {
      const hit = this.removeHitAt(clientX, clientY);
      if (!hit) { this._lastRemoveKey = null; world.hideGhost(); return; }
      const key = hit.kind === 'building' ? ('b' + hit.rec.cx + ',' + hit.rec.cz) : (hit.kind + hit.cx + ',' + hit.cz);
      if (key !== this._lastRemoveKey) {
        this._lastRemoveKey = key;
        world.showRemoveMarker(hit);
      }
      return;
    }
    if (!cell) { world.hideGhost(); return; }
    if (this.selected === 'mianmian') {
      const v = this.validateMianmian(cell[0], cell[1]);
      world.updateGhost({
        show: true, valid: v.ok, connected: true,
        x: v.x, z: v.z, y: world.terrain.heightAt(v.x, v.z) + 0.02
      });
      return;
    }
    const def = B.get(this.selected);
    if (def.tile) {
      const v = this.validateTile(def.id, cell[0], cell[1], this.currentMapId);
      world.updateGhost({
        show: true, valid: v.ok, connected: true, x: cell[0], z: cell[1],
        y: def.id === 'bridge' ? 0 : world.terrain.heightAt(cell[0], cell[1])
      });
    } else {
      const v = this.validateBuilding(def.id, cell[0], cell[1], this.ghostRot, this.currentMapId);
      const rect = this.placeRect(def, cell[0], cell[1], this.ghostRot);
      world.updateGhost({
        show: true, valid: v.ok, connected: v.ok ? v.connected : false,
        x: rect.x, z: rect.z, y: world.terrain.heightAt(rect.x, rect.z)
      });
    }
  };

  /* ---------- 相机 ---------- */
  Game.prototype.updateCamera = function (dt) {
    const k = this.keys;
    const speed = 24 * (this.camDist / 46) * dt;
    let mx = 0, mz = 0;
    if (k['w'] || k['arrowup']) mz += 1;
    if (k['s'] || k['arrowdown']) mz -= 1;
    if (k['a'] || k['arrowleft']) mx -= 1;
    if (k['d'] || k['arrowright']) mx += 1;
    if (mx || mz) {
      const len = Math.hypot(mx, mz); mx /= len; mz /= len;
      const fwdX = -Math.sin(this.camYaw), fwdZ = -Math.cos(this.camYaw);
      const rightX = Math.cos(this.camYaw), rightZ = -Math.sin(this.camYaw);
      this.camTarget.x = U.clamp(this.camTarget.x + (fwdX * mz + rightX * mx) * speed, -74, 74);
      this.camTarget.z = U.clamp(this.camTarget.z + (fwdZ * mz + rightZ * mx) * speed, -74, 74);
    }
    const th = this.world.terrain ? this.world.terrain.heightAt(this.camTarget.x, this.camTarget.z) + 1.0 : 1.0;
    this.camTarget.y += (th - this.camTarget.y) * Math.min(1, dt * 3);
    const cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
    this.world.camera.position.set(
      this.camTarget.x + Math.sin(this.camYaw) * cp * this.camDist,
      this.camTarget.y + sp * this.camDist,
      this.camTarget.z + Math.cos(this.camYaw) * cp * this.camDist
    );
    this.world.camera.lookAt(this.camTarget.x, this.camTarget.y, this.camTarget.z);
    if (this.world.terrain) this.world.setSunTarget(this.camTarget.x, this.camTarget.z);
  };

  /* ---------- 主循环 ---------- */
  Game.prototype.loop = function (t) {
    const self = this;
    let dt = (t - this.lastFrame) / 1000;
    this.lastFrame = t;
    if (dt > 0.1) dt = 0.1;
    if (dt < 0) dt = 0;
    if (!this.paused && !this.gameOver) this.elapsed += dt;
    const simDt = (this.paused || this.gameOver) ? 0 : dt;

    this.updateCamera(dt);
    this.world.update(simDt);
    this.net.update(dt);
    if (simDt > 0) {
      this.tickConstruction(simDt);
      this.tickGoods(simDt);
      this.tickFishing(simDt);
      this.tickCaves(simDt);
      this.tickCaravans(simDt);
      this.tickCityGifts(simDt);
      this.cases.update(simDt);
      this.checkGoals();
      if (!this.hadPop && this.rawPop() > 0) this.hadPop = true;
      this.checkGameOver();
    }

    // 银两产出（暂停/结算冻结时不累积也不结算）
    const income = this.totalIncome();
    if (simDt > 0) {
      this.accSilver += simDt;
      if (this.accSilver >= 0.5) {
        if (income > 0) this.silver += income * this.accSilver;
        this.accSilver = 0;
        this.ui.updateStats();
      }
    }
    // v0.8：自动存档 —— 开启时每 3 秒新建一个存档（不覆盖旧存档）；关闭时由玩家手动保存
    this.autoSaveTick();

    // 事件计时与增益倒计时
    this.eventTimer -= simDt;
    if (this.eventTimer <= 0) {
      this.eventTimer = U.rand(24, 40);
      this.triggerEvent();
    }
    if (this.mods.length) {
      let changed = false;
      for (let i = this.mods.length - 1; i >= 0; i--) {
        this.mods[i].remain -= simDt;
        if (this.mods[i].remain <= 0) {
          this.log('【' + this.mods[i].label + '】影响已消退', 'info');
          this.mods.splice(i, 1);
          changed = true;
        }
      }
      const sig = this.mods.map(function (m) { return m.id + Math.ceil(m.remain); }).join('|');
      if (sig !== this._modsSig) { this._modsSig = sig; this.ui.renderBuffs(this.mods); }
      if (changed) this.ui.updateStats();
    }

    // 突发任务计时与进度
    this.tickQuest(simDt);
    if (simDt > 0 && (Date.now() - (this._needCheckAt || 0) > 2000)) {
      this._needCheckAt = Date.now();
      this.ui.renderNeeds();
      const ninfo = this.needsInfo();
      this.world.npc.setPopulation(this.totalPop());
      if (ninfo.happy < 0.55 && Math.random() < 0.02) {
        this.log('居民不满：' + ninfo.categories.filter(function (c) { return !c.ok; }).map(function (c) { return c.full; }).join('、') + '不足，人口与进项下滑', 'warn');
      }
    }

    this.world.render();
    requestAnimationFrame(function (nt) { self.loop(nt); });
  };

  // 启动
  window.addEventListener('DOMContentLoaded', function () {
    const game = new Game();
    global.MCGame = game;
    game.init();
  });
})(window);
