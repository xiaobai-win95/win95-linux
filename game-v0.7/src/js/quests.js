/* 突发任务系统（v0.5）：任务模板、目标描述与抽取逻辑 */
(function (global) {
  'use strict';
  const B = global.MCBuildings;
  const Maps = global.MCMaps;

  function costOf(type) { const d = B.get(type); return d ? d.cost : 0; }
  // 至少拿得出六成造价才派这类营造任务，避免开局给不可能完成的任务
  function afford(g, type, n) { return g.silver + g.totalIncome() * 40 >= costOf(type) * n * 0.6; }

  const TEMPLATES = [
    { id: 'build_house', title: '安置流民', desc: '一批流民涌入城中，需建成 2 座「民居」以作安置。', kind: 'build', type: 'house', need: 2, reward: 70, time: 150, weight: 9, cond: function (g) { return afford(g, 'house', 2); } },
    { id: 'build_farm', title: '屯田备荒', desc: '官府劝农，请建成 2 座「农田」，广积粮草。', kind: 'build', type: 'farm', need: 2, reward: 70, time: 140, weight: 8, cond: function (g) { return afford(g, 'farm', 2); } },
    { id: 'build_teahouse', title: '茶馆开张', desc: '几位茶商想寻一处临街铺面，请建成 1 座「茶馆」。', kind: 'build', type: 'teahouse', need: 1, reward: 90, time: 150, weight: 8, cond: function (g) { return afford(g, 'teahouse', 1); } },
    { id: 'build_pavilion', title: '修亭憩民', desc: '乡绅倡议在道旁修一座「凉亭」，供行人歇脚。', kind: 'build', type: 'pavilion', need: 1, reward: 50, time: 120, weight: 8, cond: function (g) { return afford(g, 'pavilion', 1); } },
    { id: 'build_mill', title: '磨坊碾谷', desc: '秋粮将熟，请建成 1 座「磨坊」以备碾磨。', kind: 'build', type: 'mill', need: 1, reward: 100, time: 160, weight: 6, cond: function (g) { return afford(g, 'mill', 1); } },
    { id: 'build_garden', title: '造园添景', desc: '请建成 1 座「花园」，为城镇添一处景致。', kind: 'build', type: 'garden', need: 1, reward: 130, time: 180, weight: 6, cond: function (g) { return afford(g, 'garden', 1); } },
    { id: 'build_clinic', title: '悬壶济世', desc: '城中疫气初现，请建成 1 座「医馆」以安民心。', kind: 'build', type: 'clinic', need: 1, reward: 220, time: 200, weight: 6, cond: function (g) { return afford(g, 'clinic', 1); } },
    { id: 'build_shop', title: '商铺林立', desc: '行商云集，请建成 2 座「商铺」，招徕四方客。', kind: 'build', type: 'shop', need: 2, reward: 180, time: 190, weight: 5, cond: function (g) { return afford(g, 'shop', 2); } },
    { id: 'build_any', title: '大兴土木', desc: '东家既要开基立业，请再建成 3 座任意建筑（道路与桥梁除外）。', kind: 'buildAny', need: 3, reward: 100, time: 200, weight: 8, cond: function (g) { return afford(g, 'farm', 3); } },
    { id: 'build_attic', title: '登阁望远', desc: '名士欲登高赋诗，请建成 1 座「阁楼」。', kind: 'build', type: 'attic', need: 1, reward: 400, time: 300, weight: 2, cond: function (g) { return afford(g, 'attic', 1); } },
    { id: 'road', title: '修桥铺路', desc: '乡间小道泥泞难行，请铺设 8 格「道路」。', kind: 'road', need: 8, reward: 40, time: 120, weight: 8, cond: function (g) { return g.silver >= 16; } },
    { id: 'bridge', title: '天堑通途', desc: '河上缺一座桥，请架设 2 格「桥梁」。', kind: 'bridge', need: 2, reward: 60, time: 140, weight: 6, cond: function (g) { return g.silver >= 24; } },
    { id: 'pop', title: '人丁兴旺', desc: '府衙考绩在即，请使全城人口达到 30 人。', kind: 'pop', need: 30, reward: 120, time: 240, weight: 6, cond: function (g) { const p = g.totalPop(); return p >= 4 && p < 28; } },
    { id: 'income', title: '百业俱兴', desc: '请使全城进项达到 +12 两/秒。', kind: 'income', need: 12, reward: 150, time: 240, weight: 5, cond: function (g) { const v = g.totalIncome(); return v >= 1.5 && v < 11; } },
    { id: 'silver', title: '积谷防饥', desc: '请积攒 800 两银子以备不时之需。', kind: 'silver', need: 800, reward: 100, time: 260, weight: 5, cond: function (g) { return g.silver < 760 && (g.silver >= 620 || g.silver + g.totalIncome() * 150 >= 800); } },
    { id: 'unlock', title: '开辟新图', desc: '远方的舆图尚在云雾之中，请解锁任意一张新舆图（传送门 750 两）。', kind: 'unlock', need: 1, reward: 260, time: 300, weight: 4, cond: function (g) { return Object.keys(g.unlocked).length < Maps.all.length && g.silver + g.totalIncome() * 60 >= 500; } }
  ];

  const byId = {};
  TEMPLATES.forEach(function (t) { byId[t.id] = t; });

  function pick(game, recent) {
    recent = recent || [];
    let pool = TEMPLATES.filter(function (t) {
      if (recent.indexOf(t.id) >= 0 && recent.length < TEMPLATES.length - 3) return false;
      if (t.cond && !t.cond(game)) return false;
      return true;
    });
    if (!pool.length) pool = TEMPLATES.filter(function (t) { return !t.cond || t.cond(game); });
    if (!pool.length) return null;
    let total = 0;
    pool.forEach(function (t) { total += t.weight; });
    let r = Math.random() * total;
    for (let i = 0; i < pool.length; i++) { r -= pool[i].weight; if (r <= 0) return pool[i]; }
    return pool[pool.length - 1];
  }

  // 由模板生成任务实例
  function make(tpl, game) {
    const q = {
      tplId: tpl.id, title: tpl.title, desc: tpl.desc, kind: tpl.kind, type: tpl.type || null,
      need: tpl.need, progress: 0, reward: tpl.reward, time: tpl.time, remain: tpl.time, done: false
    };
    q.progress = currentProgress(q, game);
    return q;
  }

  // 依赖当前城镇状态的目标（人口/进项/银两）
  function currentProgress(q, game) {
    if (q.kind === 'pop') return Math.min(q.need, Math.floor(game.totalPop()));
    if (q.kind === 'income') return Math.min(q.need, Math.round(game.totalIncome() * 10) / 10);
    if (q.kind === 'silver') return Math.min(q.need, Math.floor(game.silver));
    return q.progress || 0;
  }

  function unit(q) {
    if (q.kind === 'income') return ' 两/秒';
    if (q.kind === 'silver') return ' 两';
    if (q.kind === 'pop') return ' 人';
    if (q.kind === 'road') return ' 格';
    if (q.kind === 'bridge') return ' 格';
    if (q.kind === 'unlock') return ' 张';
    return ' 座';
  }

  function objectiveText(q) {
    const def = q.type ? B.get(q.type) : null;
    if (q.kind === 'build') return '建成「' + (def ? def.name : q.type) + '」';
    if (q.kind === 'buildAny') return '建成任意建筑';
    if (q.kind === 'road') return '铺设道路';
    if (q.kind === 'bridge') return '架设桥梁';
    if (q.kind === 'pop') return '全城人口达到';
    if (q.kind === 'income') return '全城进项达到';
    if (q.kind === 'silver') return '积攒银两';
    if (q.kind === 'unlock') return '解锁新舆图';
    return '完成任务';
  }

  function progressText(q) {
    const p = q.kind === 'income' ? (Math.round(q.progress * 10) / 10) : Math.floor(q.progress);
    const n = q.need;
    if (q.kind === 'pop' || q.kind === 'income' || q.kind === 'silver') {
      return p + '/' + n + unit(q);
    }
    return Math.floor(q.progress) + '/' + q.need + unit(q);
  }

  global.MCQuests = { TEMPLATES: TEMPLATES, get: function (id) { return byId[id]; }, pick: pick, make: make, currentProgress: currentProgress, objectiveText: objectiveText, progressText: progressText };
})(window);
