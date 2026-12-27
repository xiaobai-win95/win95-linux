/* 舆图定义：更大、更自然的地形（丘陵 + 蜿蜒河流），传送门统一 750 两解锁 */
(function (global) {
  'use strict';
  const U = global.MCU;

  const SIZE = 160;          // 世界坐标 [-80, 80]
  const WATER_LEVEL = 0.2;   // 水面高度；地形低于此值即为河道
  const PORTAL_COST = 750;   // 传送门（解锁新舆图）统一价

  const MAPS = [
    {
      id: 'jiangnan', name: '江南水乡', cost: 0, seed: 11,
      desc: '小桥流水，白墙黛瓦，初立业之本。',
      sky: 0x9fc6d8, fog: 0xbcd6de, tint: 0x8fc06a, sand: 0xe2d4a2, rock: 0x8a867a,
      river: { base: -16, amp: 14, freq: 0.035, phase: 0.4, halfW: 6.5 },
      startView: { x: 24, z: 12 },
      view: { x: 28, z: -16, yaw: 0.35, dist: 54, pitch: 0.62 },
      portals: [
        { x: 58, z: 0, to: 'changan', label: '长安古城' },
        { x: 0, z: -58, to: 'shaolin', label: '嵩山少林' }
      ],
      landmarks: [
        { type: 'house', x: 36, z: -36, rot: 0, scale: 1.25 },
        { type: 'house', x: 43, z: -36, rot: Math.PI / 2, scale: 1.25 },
        { type: 'house', x: 36, z: -43, rot: Math.PI, scale: 1.25 },
        { type: 'teahouse', x: 44, z: -44, rot: -Math.PI / 2, scale: 1.15 },
        { type: 'pavilion', x: 30, z: 42, rot: 0, scale: 1.3 }
      ],
      caves: [
        { x: 52, z: 58 }, { x: 46, z: -58 }, { x: -60, z: 54 }
      ],
      flats: []
    },
    {
      id: 'changan', name: '长安古城', cost: PORTAL_COST, seed: 23,
      desc: '九街十二陌，繁华甲天下。',
      sky: 0xd8c39a, fog: 0xdccdaa, tint: 0xa8b06a, sand: 0xdccb9a, rock: 0x948a76,
      river: { base: 28, amp: 7, freq: 0.03, phase: 1.2, halfW: 4.0 },
      startView: { x: -8, z: 8 },
      view: { x: 0, z: -14, yaw: 0.12, dist: 50, pitch: 0.6 },
      portals: [
        { x: -58, z: 0, to: 'jiangnan', label: '江南水乡' },
        { x: 58, z: 0, to: 'forbidden', label: '紫禁皇城' },
        { x: 0, z: 58, to: 'shaolin', label: '嵩山少林' }
      ],
      landmarks: [
        { type: 'citygate', x: 0, z: -36, rot: 0, scale: 1.0 },
        { type: 'attic', x: -18, z: -38, rot: 0, scale: 0.9 },
        { type: 'shop', x: 18, z: -38, rot: 0, scale: 1.2 }
      ],
      caves: [
        { x: 60, z: -60 }, { x: -36, z: -60 }, { x: -60, z: 10 }
      ],
      flats: []
    },
    {
      id: 'shaolin', name: '嵩山少林', cost: PORTAL_COST, seed: 37,
      desc: '深山古刹，钟声悠远。',
      sky: 0xa9c4b0, fog: 0xbcd0bd, tint: 0x7fa862, sand: 0xd8cfa8, rock: 0x8c8a80,
      river: { base: 0, amp: 11, freq: 0.04, phase: 0, halfW: 3.2 },
      startView: { x: 18, z: 16 },
      view: { x: 4, z: -16, yaw: 0.1, dist: 52, pitch: 0.6 },
      portals: [
        { x: 58, z: 0, to: 'jiangnan', label: '江南水乡' },
        { x: 0, z: 58, to: 'changan', label: '长安古城' }
      ],
      landmarks: [
        { type: 'templehall', x: 0, z: -38, rot: 0, scale: 1.0 },
        { type: 'attic', x: 30, z: -40, rot: 0, scale: 0.85 },
        { type: 'gate', x: 0, z: -22, rot: 0, scale: 1.3 }
      ],
      caves: [
        { x: -58, z: -6 }, { x: 18, z: -60 }, { x: 58, z: 36 }
      ],
      flats: []
    },
    {
      id: 'forbidden', name: '紫禁皇城', cost: PORTAL_COST, seed: 59,
      desc: '红墙金瓦，天下之中。',
      sky: 0xd7b8a0, fog: 0xe0c8ae, tint: 0xa6b66e, sand: 0xe0d2a8, rock: 0x9a9082,
      river: { base: -30, amp: 5, freq: 0.03, phase: 0, halfW: 3.5 },
      startView: { x: 8, z: 12 },
      view: { x: 0, z: -16, yaw: 0.1, dist: 52, pitch: 0.58 },
      portals: [
        { x: -58, z: 0, to: 'changan', label: '长安古城' },
        { x: 0, z: 58, to: 'shaolin', label: '嵩山少林' }
      ],
      landmarks: [
        { type: 'palace', x: 0, z: -40, rot: 0, scale: 1.0 },
        { type: 'attic', x: 30, z: -42, rot: 0, scale: 1.0 },
        { type: 'attic', x: -30, z: -42, rot: 0, scale: 1.0 }
      ],
      caves: [
        { x: 56, z: -60 }, { x: 2, z: -58 }, { x: 24, z: 60 }
      ],
      flats: []
    }
  ];

  const byId = {};
  MAPS.forEach(m => byId[m.id] = m);

  // 根据地图定义生成地形函数（纯函数，测试与渲染共用）
  function makeTerrain(map) {
    const half = (map.size || SIZE) / 2;
    const seed = map.seed;
    const r = map.river;
    const waterLevel = WATER_LEVEL;

    function riverCenter(z) {
      if (!r) return 99999;
      return r.base
        + Math.sin(z * r.freq + r.phase) * r.amp
        + Math.sin(z * r.freq * 2.3 + r.phase * 1.7 + 0.8) * r.amp * 0.22
        + (U.valueNoise(z * 0.06, 5.5, seed) - 0.5) * r.amp * 0.45;
    }
    function riverHalfWidth(z) {
      if (!r) return 0;
      return r.halfW * (0.82 + 0.36 * U.valueNoise(z * 0.09, 2.2, seed + 7));
    }

    const flats = map.flats || [];

    function heightAt(x, z) {
      // 平原微起伏
      let h = 0.85 + (U.fbm(x * 0.03, z * 0.03, seed, 2) - 0.5) * 0.5;
      // 四周山丘
      const edge = Math.max(Math.abs(x), Math.abs(z));
      const t = U.smoothstep(half - 34, half - 4, edge);
      let riverProx = 0;
      let rv = null, hw = 0;
      if (r) {
        const rc = riverCenter(z);
        hw = riverHalfWidth(z);
        const d = Math.abs(x - rc);
        if (d < hw + 16) riverProx = U.smoothstep(hw + 16, hw + 1, d);
        if (d < hw + 4.5) {
          if (d < hw) rv = 0.05 - (1 - (d / hw) * (d / hw)) * 2.4;
          else rv = 0.05 + U.smoothstep(hw, hw + 4.5, d) * 0.95;
        }
      }
      h += t * t * (5 + U.fbm(x * 0.07, z * 0.07, seed + 11, 3) * 15) * (1 - riverProx);
      if (rv != null) {
        const w = U.smoothstep(hw + 4.5, hw + 0.5, Math.abs(x - riverCenter(z)));
        h = U.lerp(h, rv, w);
      }
      // 平整区（传送门、地标、初始视野）
      for (let i = 0; i < flats.length; i++) {
        const f = flats[i];
        const dx = x - f.x, dz = z - f.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < f.r * f.r) {
          const d = Math.sqrt(d2);
          const w = 1 - U.smoothstep(f.r * 0.5, f.r, d);
          h = U.lerp(h, f.h != null ? f.h : 0.85, w);
        }
      }
      return h;
    }

    function isWater(x, z) { return heightAt(x, z) < waterLevel + 0.02; }

    return {
      heightAt, riverCenter, riverHalfWidth, isWater, waterLevel,
      half, size: map.size || SIZE
    };
  }

  // 预计算平整区（传送门 / 地标 / 起始视野）
  const LANDMARK_R = {
    house: 2.4, teahouse: 2.8, pavilion: 1.7, shop: 2.8, attic: 3.2, gate: 2.8,
    citygate: 7, templehall: 7, palace: 8
  };
  MAPS.forEach(m => {
    const flats = [];
    const sv = m.startView || { x: 0, z: 0 };
    flats.push({ x: sv.x, z: sv.z, r: 10, h: 0.85 });
    m.portals.forEach(p => flats.push({ x: p.x, z: p.z, r: 7.5, h: 0.85 }));
    (m.landmarks || []).forEach(l => {
      const r = (LANDMARK_R[l.type] || 2.8) * (l.scale || 1) + 2;
      flats.push({ x: l.x, z: l.z, r: r, h: 0.85 });
    });
    m.flats = flats;
    m._terrain = makeTerrain(m);
  });

  global.MCMaps = {
    all: MAPS,
    get(id) { return byId[id] || MAPS[0]; },
    start: MAPS[0].id,
    PORTAL_COST,
    WATER_LEVEL,
    SIZE,
    terrain(mapOrId) {
      const m = typeof mapOrId === 'string' ? byId[mapOrId] : mapOrId;
      return (m || MAPS[0])._terrain;
    },
    // v0.8：地图上的洞穴点位（可派探险小队进入寻宝）
    caves(mapOrId) {
      const m = typeof mapOrId === 'string' ? byId[mapOrId] : mapOrId;
      return ((m || MAPS[0]).caves || []).slice();
    }
  };
})(window);
