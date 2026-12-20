/* 居民需求：衣食住行玩乐 + 用水；满足度影响人口上限与收入 */
(function (global) {
  'use strict';
  const B = global.MCBuildings;
  const Maps = global.MCMaps;

  // 每类需求：图标、名称、每 4 人口需要的“供应点”、提供该需求的建筑
  const CATS = [
    { id: 'food',   name: '食', full: '粮食', types: ['farm', 'mill'], per: 6 },
    { id: 'cloth',  name: '衣', full: '衣物', types: ['shop', 'clothier'], per: 8 },
    { id: 'house',  name: '住', full: '居所', types: ['house'], per: 4 },
    { id: 'move',   name: '行', full: '道路', types: [], per: 10 },
    { id: 'water',  name: '水', full: '饮水', types: ['well'], per: 8 },
    { id: 'fun',    name: '乐', full: '玩乐', types: ['pavilion', 'garden', 'park', 'teahouse', 'theater'], per: 7 }
  ];

  function countBuildings(g, types) {
    let n = 0;
    Object.keys(g.mapsData).forEach(function (mid) {
      g.mapData(mid).buildings.forEach(function (b) {
        if (b.on && types.indexOf(b.type) >= 0) n += b.level || 1;
      });
    });
    return n;
  }
  function countPop(g) { return g.rawPop ? g.rawPop() : g.totalPop(); }

  function calculate(g) {
    const pop = Math.max(0, countPop(g));
    if (pop === 0) {
      return { categories: CATS.map(function (c) {
        return { id: c.id, name: c.name, full: c.full, supply: 0, need: 0, ratio: 1, ok: true };
      }), happy: 1, satisfaction: 100, pop: 0, empty: true };
    }
    const out = [];
    let sum = 0;
    CATS.forEach(function (cat) {
      let supply;
      if (cat.id === 'move') {
        let n = 0;
        Object.keys(g.mapsData).forEach(function (mid) {
          const d = g.mapData(mid); n += (d.roads || []).length + (d.bridges || []).length;
        });
        supply = n;
      } else if (cat.id === 'house') {
        // 民居本身既提供人口也提供居所，按实际人口衡量
        supply = countBuildings(g, cat.types) * 4;
      } else {
        supply = countBuildings(g, cat.types);
      }
      const need = cat.id === 'house' ? pop : Math.max(1, Math.ceil(pop / cat.per));
      const ratio = need <= 0 ? 1 : Math.min(1, supply / need);
      sum += ratio;
      out.push({ id: cat.id, name: cat.name, full: cat.full, supply: supply, need: need, ratio: ratio, ok: ratio >= 1 });
    });
    const happy = out.reduce(function (a, b) { return a + b.ratio; }, 0) / out.length;
    return { categories: out, happy: happy, satisfaction: Math.round(happy * 100), pop: pop };
  }

  // 满足度 → 收入系数（0.75~1.15）与人口增长上限
  // 满满足度可容纳 100 人；满足度不足时人口会流失，不再把上限卡在 10 人导致 40 人目标永远无法完成
  function incomeMult(happy) { return 0.75 + 0.4 * Math.max(0, Math.min(1, happy)); }
  function popCap(happy) { return Math.max(0, Math.round(Math.max(0, Math.min(1, happy)) * 100)); }

  global.MCNeeds = {
    CATS: CATS, calculate: calculate, incomeMult: incomeMult, popCap: popCap,
    // 供 UI 显示的建议
    advice: function (item) {
      if (item.ok) return '充足';
      const map = {
        food: '多建农田/磨坊', cloth: '多建商铺/布庄', house: '多建民居',
        move: '多铺道路/桥梁', water: '多挖水井', fun: '多建凉亭/花园/戏台'
      };
      return map[item.id] || '有待改善';
    }
  };
})(window);
