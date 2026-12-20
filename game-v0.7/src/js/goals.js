/* 目标 🎯：阶段性经营目标、胜负判定与晒一晒分享卡片 */
(function (global) {
  'use strict';
  const U = global.MCU;

  // 每条 goal：id、名称、说明、need 目标值、value(g) 当前值、reward 赏银
  const GOALS = [
    { id: 'road20', name: '阡陌初成', icon: '路', desc: '铺设 20 格道路', need: 20, reward: 80,
      value: function (g) { return g.countTiles('road'); } },
    { id: 'house5', name: '安居乐业', icon: '宅', desc: '建成 5 座民居', need: 5, reward: 120,
      value: function (g) { return g.countBuildings('house'); } },
    { id: 'pop40', name: '人丁兴旺', icon: '人', desc: '全城人口达到 40', need: 40, reward: 200,
      value: function (g) { return g.totalPop(); } },
    { id: 'food', name: '仓廪充实', icon: '粮', desc: '建成 5 块农田与 2 座水井', need: 7, reward: 180,
      value: function (g) { return g.countBuildings('farm') + g.countBuildings('well'); } },
    { id: 'income25', name: '百业俱兴', icon: '银', desc: '进项达到 25 两/秒', need: 25, reward: 300,
      value: function (g) { return Math.floor(g.totalIncome()); } },
    { id: 'silver2000', name: '富甲一方', icon: '财', desc: '积累 2000 两银子', need: 2000, reward: 400,
      value: function (g) { return Math.floor(g.silver); } },
    { id: 'bridge3', name: '天堑通途', icon: '桥', desc: '架设 3 格桥梁', need: 3, reward: 150,
      value: function (g) { return g.countTiles('bridge'); } },
    { id: 'portal', name: '自建传送门', icon: '门', desc: '建造并启用 1 座传送门', need: 1, reward: 250,
      value: function (g) { return g.countBuildings('portal'); } },
    { id: 'wonder', name: '千古奇迹', icon: '奇', desc: '建成 1 座奇迹建筑', need: 1, reward: 600,
      value: function (g) {
        // 只统计已竣工的奇迹，施工中的脚手架不算「建成」
        if (g.countDoneBuildings) {
          return g.countDoneBuildings('huanghelou') + g.countDoneBuildings('zijincheng') + g.countDoneBuildings('yiheyuan');
        }
        return g.countBuildings('huanghelou') + g.countBuildings('zijincheng') + g.countBuildings('yiheyuan');
      } },
    { id: 'maps4', name: '踏遍山河', icon: '舆', desc: '解锁全部 4 张舆图', need: 4, reward: 500,
      value: function (g) { return Object.keys(g.unlocked).filter(function (k) { return g.unlocked[k]; }).length; } },
    { id: 'mianmian10', name: '棉绵拍拍乐', icon: '绵', desc: '打棉绵 10 次', need: 10, reward: 80,
      value: function (g) { return g.mianmianHits || 0; } },
    { id: 'lucky1', name: '幸运星', icon: '星', desc: '拍到幸运棉绵 1 次（1/10 概率出现，爆银两）', need: 1, reward: 188,
      value: function (g) { return g.mianmianLuckyHits || 0; } },
    { id: 'houseUp3', name: '广厦千万', icon: '厦', desc: '把 3 座民居升级到 2 级或以上', need: 3, reward: 200,
      value: function (g) { return g.countUpgradedHouses ? g.countUpgradedHouses() : 0; } }
  ];

  function Goals(game) { this.game = game; this.state = {}; }

  Goals.prototype.progress = function (goal) {
    try { return Math.max(0, Math.min(goal.need, Number(goal.value(this.game)) || 0)); } catch (e) { return 0; }
  };
  Goals.prototype.label = function (goal) {
    const v = this.progress(goal);
    if (goal.id === 'food') return v + '/7（田 ' + this.game.countBuildings('farm') + ' · 井 ' + this.game.countBuildings('well') + '）';
    return v + '/' + goal.need;
  };
  Goals.prototype.count = function () {
    const self = this;
    return GOALS.filter(function (goal) { return !!(self.state[goal.id] && self.state[goal.id].done); }).length;
  };
  // 返回本次新完成的目标
  Goals.prototype.check = function () {
    const self = this, done = [];
    GOALS.forEach(function (goal) {
      if (self.state[goal.id] && self.state[goal.id].done) return;
      if (self.progress(goal) >= goal.need) {
        self.state[goal.id] = { done: true, at: Date.now() };
        done.push(goal);
      }
    });
    return done;
  };
  Goals.prototype.allDone = function () { return this.count() === GOALS.length; };
  Goals.prototype.summary = function () {
    const self = this;
    return GOALS.map(function (g) {
      return { id: g.id, name: g.name, desc: g.desc, icon: g.icon, need: g.need,
               progress: self.progress(g), label: self.label(g), done: !!(self.state[g.id] && self.state[g.id].done), reward: g.reward };
    });
  };

  // 晒一晒：把城镇截图与战绩合成一张分享卡片（浏览器内生成 PNG）
  Goals.prototype.share = function () {
    const g = this.game, U2 = U;
    const W = 800, H = 580;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    c.fillStyle = '#f0dfb6'; c.fillRect(0, 0, W, H);
    c.fillStyle = '#7a1f16'; c.fillRect(0, 0, W, 74);
    c.fillStyle = '#ffe8a8'; c.font = 'bold 38px KaiTi, STKaiti, serif';
    c.textAlign = 'center'; c.fillText('MC龙之崛起 · 晒一晒', W / 2, 50);
    // 游戏画面
    try {
      const view = g.world.renderer && g.world.renderer.domElement;
      if (view) {
        g.world.render();
        c.drawImage(view, 24, 92, 752, 360);
      }
    } catch (e) { c.fillStyle = '#3b2a1a'; c.fillRect(24, 92, 752, 360); }
    c.strokeStyle = '#b08c4c'; c.lineWidth = 5; c.strokeRect(24, 92, 752, 360);
    const stats = [
      '第 ' + (1 + Math.floor(g.elapsed / 60)) + ' 日 · ' + MapsName(g),
      '银两 ' + U2.fmt(g.silver) + ' · 人口 ' + g.totalPop() + ' · 进项 ' + (Math.round(g.totalIncome() * 10) / 10) + '/秒',
      '目标 ' + this.count() + '/' + GOALS.length + ' · 建筑 ' + g.countBuildings() + ' · 道路 ' + g.countTiles('road')
    ];
    c.fillStyle = '#3b2a1a'; c.textAlign = 'left'; c.font = '20px FangSong, STFangsong, serif';
    stats.forEach(function (s, i) { c.fillText(s, 38, 492 + i * 28); });
    c.fillStyle = '#7a1f16'; c.font = 'bold 18px KaiTi, serif'; c.textAlign = 'right';
    c.fillText('目标🎯达成 · 龙之崛起', W - 34, 556);
    try {
      const a = document.createElement('a');
      a.download = 'MC龙之崛起-晒一晒-' + Date.now() + '.png';
      a.href = cv.toDataURL('image/png');
      document.body.appendChild(a); a.click();
      setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); }, 400);
      U2.toast('晒一晒图片已生成', 'good');
      return true;
    } catch (e) { U2.toast('分享图生成失败', 'warn'); return false; }
  };

  function MapsName(g) {
    try { return global.MCMaps.get(g.currentMapId).name; } catch (e) { return '江南水乡'; }
  }

  global.MCGoals = { GOALS: GOALS, Class: Goals, prototype: Goals.prototype };
})(window);
