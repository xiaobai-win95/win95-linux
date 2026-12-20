/* 建筑数据与中式 3D 建模（本机 MC 贴图 + 程序化屋顶/匾额文字） */
(function (global) {
  'use strict';
  const T = global.THREE;

  // 建筑定义：id / 名称 / 造价 / 每秒银两 / 人口 / 图标 / 占地(w×d 格) / 说明
  const DEFS = [
    { id: 'road',     name: '道路', cost: 2,    silver: 0,    pop: 0, icon: '路', w: 1, d: 1, tile: true, desc: '连通建筑，每格 2 两，按住拖动铺路' },
    { id: 'bridge',   name: '桥梁', cost: 12,   silver: 0,    pop: 0, icon: '桥', w: 1, d: 1, tile: true, desc: '架于河面，每格 12 两，按住拖动连成桥' },
    { id: 'farm',     name: '农田', cost: 30,   silver: 0.8,  pop: 0, icon: '田', w: 5, d: 5, sign: '农田', desc: '岁岁丰登，银两 +0.8/秒' },
    { id: 'house',    name: '民居', cost: 70,   silver: 0.2,  pop: 4, icon: '宅', w: 3, d: 3, sign: '民居', desc: '安居乐业，人口 +4，银两 +0.2/秒' },
    { id: 'pavilion', name: '凉亭', cost: 80,   silver: 0.4,  pop: 1, icon: '亭', w: 2, d: 2, sign: '凉亭', desc: '歇脚赏景，人口 +1，银两 +0.4/秒' },
    { id: 'teahouse', name: '茶馆', cost: 120,  silver: 2.4,  pop: 0, icon: '茶', w: 4, d: 4, sign: '茶馆', desc: '宾客盈门，银两 +2.4/秒' },
    { id: 'mill',     name: '磨坊', cost: 140,  silver: 1.8,  pop: 0, icon: '磨', w: 4, d: 4, sign: '磨坊', desc: '磨面碾谷，8 格内农田 +50%' },
    { id: 'shop',     name: '商铺', cost: 160,  silver: 3.2,  pop: 0, icon: '铺', w: 4, d: 4, sign: '商铺', desc: '生意兴隆，银两 +3.2/秒' },
    { id: 'garden',   name: '花园', cost: 200,  silver: 1.0,  pop: 4, icon: '园', w: 4, d: 4, sign: '花园', desc: '曲径花木，全城收入 +5%（至多 3 座），人口 +4' },
    { id: 'clinic',   name: '医馆', cost: 260,  silver: 1.2,  pop: 0, icon: '医', w: 4, d: 4, sign: '医馆', desc: '悬壶济世，瘟疫时疫可免，银两 +1.2/秒' },
    { id: 'bank',     name: '钱庄', cost: 320,  silver: 6.5,  pop: 0, icon: '银', w: 5, d: 5, sign: '钱庄', desc: '汇通天下，银两 +6.5/秒' },
    { id: 'park',     name: '公园', cost: 360,  silver: 2.4,  pop: 8, icon: '公', w: 6, d: 6, sign: '公园', desc: '假山池沼，全城收入 +5%，人口 +8' },
    { id: 'attic',    name: '阁楼', cost: 1600, silver: 16,   pop: 6, icon: '阁', w: 5, d: 5, sign: '阁楼', desc: '重檐高阁，日进斗金，银两 +16/秒' },
    { id: 'gate',     name: '牌坊', cost: 140,  silver: 0.5,  pop: 0, icon: '坊', w: 5, d: 2, sign: '牌坊', desc: '彰表门第，银两 +0.5/秒' },
    { id: 'well',     name: '水井', cost: 40,   silver: 0,    pop: 0, icon: '井', w: 2, d: 2, sign: '水井', cat: 'life', desc: '居民用水，8 人/井' },
    { id: 'clothier', name: '布庄', cost: 190,  silver: 2.0,  pop: 0, icon: '布', w: 4, d: 4, sign: '布庄', cat: 'life', desc: '织布成衣，居民衣物 +1' },
    { id: 'theater',  name: '戏台', cost: 280,  silver: 1.2,  pop: 2, icon: '戏', w: 5, d: 4, sign: '戏台', cat: 'fun', desc: '锣鼓喧天，居民玩乐 +1' },
    { id: 'portal',   name: '传送门', cost: 500, silver: 0,   pop: 0, icon: '传', w: 5, d: 2, sign: '传送门', cat: 'special', desc: '自行建造，小人也能穿行；放置后选择目的地' },
    { id: 'huanghelou', name: '黄鹤楼', cost: 3000, silver: 24, pop: 6, icon: '鹤', w: 9, d: 9, sign: '黄鹤楼', cat: 'wonder', wonder: true, buildTime: 120, desc: '江南第一名楼，营造 120 秒，可升级' },
    { id: 'zijincheng', name: '紫禁城', cost: 6000, silver: 48, pop: 10, icon: '紫', w: 13, d: 11, sign: '紫禁城', cat: 'wonder', wonder: true, buildTime: 240, desc: '九重宫阙，营造 240 秒，可升级' },
    { id: 'yiheyuan',   name: '颐和园', cost: 4500, silver: 32, pop: 8, icon: '颐', w: 12, d: 10, sign: '颐和园', cat: 'wonder', wonder: true, buildTime: 180, desc: '皇家园林，营造 180 秒，可升级' }
  ];
  const byId = {};
  DEFS.forEach(d => byId[d.id] = d);

  /* ---------- 材质与几何小工具 ---------- */
  const cmCache = {};
  function CM(color, opts) {
    const key = color + '|' + JSON.stringify(opts || {});
    if (cmCache[key]) return cmCache[key];
    return (cmCache[key] = new T.MeshLambertMaterial(Object.assign({ color: color }, opts || {})));
  }
  const C = {
    red: 0x9c2b20, redDk: 0x6e1d15, wood: 0x7a5230, woodDk: 0x4a2e18, woodLt: 0xa9793f,
    gold: 0xd9b45b, goldDk: 0xa9822c, stone: 0x9a9282, stoneDk: 0x6f6a5e, ink: 0x2a1f16,
    teal: 0x2e6b5e, orange: 0xd98a2b, paper: 0xf3e3b5, white: 0xf2ead8, black: 0x1a1410
  };

  function X() { return global.MCTex; }

  function scaleBoxUV(geo, w, h, d, tile) {
    tile = tile || 1.2;
    const uv = geo.attributes.uv;
    const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) {
      for (let i = 0; i < 4; i++) {
        const idx = f * 4 + i;
        uv.setXY(idx, uv.getX(idx) * dims[f][0] / tile, uv.getY(idx) * dims[f][1] / tile);
      }
    }
    uv.needsUpdate = true;
    return geo;
  }

  function mesh(geo, mat, x, y, z, opts) {
    const m = new T.Mesh(geo, mat);
    m.position.set(x || 0, y || 0, z || 0);
    m.castShadow = true; m.receiveShadow = true;
    if (opts && opts.rotY) m.rotation.y = opts.rotY;
    if (opts && opts.rotX) m.rotation.x = opts.rotX;
    if (opts && opts.rotZ) m.rotation.z = opts.rotZ;
    if (opts && opts.noShadow) { m.castShadow = false; }
    return m;
  }

  // 纯色盒
  function box(w, h, d, color, x, y, z, opts) {
    return mesh(new T.BoxGeometry(w, h, d), color && color.isMaterial ? color : CM(color), x, y, z, opts);
  }
  // 贴图盒（MC 贴图，UV 按尺寸平铺）
  function tbox(w, h, d, texName, x, y, z, opts) {
    opts = opts || {};
    const geo = scaleBoxUV(new T.BoxGeometry(w, h, d), w, h, d, opts.tile || 1.2);
    return mesh(geo, X().mat(texName, opts.mat), x, y, z, opts);
  }
  // 粉墙盒
  function pbox(w, h, d, x, y, z, tile) {
    const geo = scaleBoxUV(new T.BoxGeometry(w, h, d), w, h, d, tile || 2.0);
    return mesh(geo, X().plasterMat(), x, y, z);
  }
  function cyl(rt, rb, h, seg, color, x, y, z, opts) {
    return mesh(new T.CylinderGeometry(rt, rb, h, seg || 8), color && color.isMaterial ? color : CM(color), x, y, z, opts);
  }

  // 中式庑殿顶（带正脊、翘角飞檐），w 沿 X，d 沿 Z，檐口在 y=0，正脊在 y=h
  function hipRoofGeo(w, d, h, tile) {
    tile = tile || 1.3;
    const hw = w / 2, hd = d / 2;
    const rw = Math.max(0, w - d);
    const hr = rw / 2;
    const A = [-hw, 0, hd], B = [hw, 0, hd], Cc = [hw, 0, -hd], D = [-hw, 0, -hd];
    const R1 = [-hr, h, 0], R2 = [hr, h, 0];
    const pos = [], uvs = [];
    function tri(p1, p2, p3, u1, u2, u3) {
      pos.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]);
      uvs.push(u1[0], u1[1], u2[0], u2[1], u3[0], u3[1]);
    }
    const slopeF = Math.hypot(hd, h) / tile;
    const slopeS = Math.hypot(hw, h) / tile;
    if (rw > 0.001) {
      tri(A, B, R2, [-hw / tile, 0], [hw / tile, 0], [hr / tile, slopeF]);
      tri(A, R2, R1, [-hw / tile, 0], [hr / tile, slopeF], [-hr / tile, slopeF]);
      tri(Cc, D, R1, [-hw / tile, 0], [hw / tile, 0], [-hr / tile, slopeF]);
      tri(Cc, R1, R2, [-hw / tile, 0], [-hr / tile, slopeF], [hr / tile, slopeF]);
    } else {
      tri(A, B, R2, [-hw / tile, 0], [hw / tile, 0], [0, slopeF]);
      tri(Cc, D, R1, [-hw / tile, 0], [hw / tile, 0], [0, slopeF]);
    }
    tri(D, A, R1, [-hd / tile, 0], [hd / tile, 0], [0, slopeS]);
    tri(B, Cc, R2, [hd / tile, 0], [-hd / tile, 0], [0, slopeS]);
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }

  // 给建筑组添加屋顶：kind 瓦色，y 檐口高度
  function addRoof(g, w, d, h, kind, y, opts) {
    opts = opts || {};
    const roof = new T.Mesh(hipRoofGeo(w, d, h), X().roofMat(kind || 'grey'));
    roof.position.y = y;
    roof.castShadow = true; roof.receiveShadow = true;
    g.add(roof);
    const ridgeMat = CM(opts.ridge || C.woodDk);
    const rw = Math.max(0.35, w - d);
    // 正脊
    g.add(box(rw + 0.5, 0.16, 0.2, ridgeMat, 0, y + h + 0.04, 0));
    // 脊端吻兽
    [-1, 1].forEach(function (s) {
      const ox = s * (rw / 2 + 0.18);
      g.add(box(0.24, 0.34, 0.24, ridgeMat, ox, y + h + 0.2, 0));
      g.add(box(0.14, 0.22, 0.14, CM(opts.ridge || C.gold), ox + s * 0.08, y + h + 0.42, 0, { rotZ: -s * 0.35 }));
    });
    // 翘角飞檐
    const eaveMat = CM(opts.eave || C.woodDk);
    const hw = w / 2, hd = d / 2;
    [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(function (c) {
      const sx = c[0], sz = c[1];
      const grp = new T.Group();
      grp.position.set(sx * hw, y, sz * hd);
      grp.rotation.y = Math.atan2(-sz, sx);
      const arm = box(0.72, 0.13, 0.2, eaveMat, 0.26, 0.06, 0);
      arm.rotation.z = 0.5;
      grp.add(arm);
      const tip = box(0.2, 0.16, 0.2, CM(opts.ridge || C.gold), 0.56, 0.33, 0);
      tip.rotation.z = 0.5;
      grp.add(tip);
      g.add(grp);
    });
    // 檐下封檐板
    const fy = y - 0.05;
    g.add(box(w + 0.04, 0.12, 0.12, eaveMat, 0, fy, hd));
    g.add(box(w + 0.04, 0.12, 0.12, eaveMat, 0, fy, -hd));
    g.add(box(0.12, 0.12, d + 0.04, eaveMat, hw, fy, 0));
    g.add(box(0.12, 0.12, d + 0.04, eaveMat, -hw, fy, 0));
    return roof;
  }

  // 匾额（横/竖）
  function plaque(g, text, w, h, x, y, z, opts) {
    opts = opts || {};
    const mat = X().plaqueMat(text, opts);
    const m = new T.Mesh(new T.PlaneGeometry(w, h), mat);
    m.position.set(x, y, z);
    if (opts.rotY) m.rotation.y = opts.rotY;
    g.add(m);
    // 匾托（木框）
    const back = box(w + 0.1, h + 0.1, 0.07, C.woodDk, x, y, z, { rotY: opts.rotY || 0 });
    if (opts.rotY) { back.position.x = x - Math.sin(opts.rotY) * 0.05; back.position.z = z - Math.cos(opts.rotY) * 0.05; }
    else back.position.z = z - 0.05;
    g.add(back);
    return m;
  }

  // 布幌/竖幅
  function banner(g, text, w, h, x, y, z, opts) {
    opts = opts || {};
    const mat = X().bannerMat(text, opts.bg, opts.fg);
    const m = new T.Mesh(new T.PlaneGeometry(w, h), mat);
    m.position.set(x, y, z);
    if (opts.rotY) m.rotation.y = opts.rotY;
    m.castShadow = true;
    g.add(m);
    // 上下木轴
    const rod = box(w + 0.12, 0.06, 0.06, C.woodDk, x, y + h / 2 + 0.03, z, { rotY: opts.rotY || 0 });
    g.add(rod);
    const rod2 = box(w + 0.12, 0.06, 0.06, C.woodDk, x, y - h / 2 - 0.03, z, { rotY: opts.rotY || 0 });
    g.add(rod2);
    return m;
  }

  function windowPane(g, w, h, x, y, z, opts) {
    opts = opts || {};
    const mat = X().latticeMat(opts.lit !== false);
    const m = new T.Mesh(new T.PlaneGeometry(w, h), mat);
    m.position.set(x, y, z);
    if (opts.rotY) m.rotation.y = opts.rotY;
    g.add(m);
    return m;
  }

  function door(g, w, h, x, yBase, z, opts) {
    opts = opts || {};
    const frame = CM(opts.frame || C.woodDk);
    const leaf = CM(opts.leaf || C.wood);
    // 门框
    g.add(box(0.12, h + 0.12, 0.16, frame, x - w / 2 - 0.05, yBase + h / 2, z));
    g.add(box(0.12, h + 0.12, 0.16, frame, x + w / 2 + 0.05, yBase + h / 2, z));
    g.add(box(w + 0.34, 0.14, 0.18, frame, x, yBase + h + 0.07, z));
    // 两扇门
    g.add(box(w * 0.46, h, 0.08, leaf, x - w * 0.245, yBase + h / 2, z + 0.02));
    g.add(box(w * 0.46, h, 0.08, leaf, x + w * 0.245, yBase + h / 2, z + 0.02));
    // 门钉
    const stud = CM(opts.stud || C.gold);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 2; c++) {
        const sx = x + (c === 0 ? -1 : 1) * w * 0.32;
        const sy = yBase + h * (0.3 + r * 0.22);
        g.add(box(0.05, 0.05, 0.04, stud, sx, sy, z + 0.07));
      }
    }
    // 门槛石
    g.add(box(w + 0.4, 0.1, 0.36, CM(C.stone), x, 0.05, z + 0.1));
  }

  function lantern(g, x, y, z, s) {
    s = s || 1;
    const grp = new T.Group();
    grp.position.set(x, y, z);
    grp.add(cyl(0.018 * s, 0.018 * s, 0.36 * s, 5, C.ink, 0, 0.42 * s, 0));
    grp.add(cyl(0.16 * s, 0.16 * s, 0.06 * s, 8, C.gold, 0, 0.22 * s, 0));
    const body = mesh(new T.SphereGeometry(0.22 * s, 9, 7), CM(0xc0392b, { emissive: 0x5a140c }), 0, 0, 0);
    body.scale.y = 1.2;
    grp.add(body);
    grp.add(cyl(0.16 * s, 0.16 * s, 0.06 * s, 8, C.gold, 0, -0.22 * s, 0));
    grp.add(cyl(0.04 * s, 0.02 * s, 0.26 * s, 5, 0xc0392b, 0, -0.38 * s, 0));
    g.add(grp);
    return grp;
  }

  // 木栅栏（沿 x 或 z 方向），从 (x1,z1) 到 (x2,z2)
  function fence(g, x1, z1, x2, z2, h, color) {
    const mat = CM(color || C.wood);
    const dx = x2 - x1, dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const n = Math.max(1, Math.round(len / 1.1));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      g.add(box(0.1, h, 0.1, mat, x1 + dx * t, h / 2, z1 + dz * t));
    }
    const ang = Math.atan2(dx, dz);
    [0.3, 0.55].forEach(function (f) {
      const rail = box(0.06, 0.08, len, mat, (x1 + x2) / 2, h * f + 0.12, (z1 + z2) / 2);
      rail.rotation.y = ang;
      g.add(rail);
    });
  }

  // 小型 MC 树（用于花园/公园内）
  function miniTree(g, x, z, kind, s) {
    s = s || 1;
    const trunk = tbox(0.34 * s, 1.7 * s, 0.34 * s, 'oak_log', x, 0.85 * s, z, { tile: 0.9 });
    g.add(trunk);
    const leafTex = kind || 'oak_leaves';
    const lm = { tile: 1.1 };
    g.add(tbox(1.3 * s, 1.0 * s, 1.3 * s, leafTex, x, 2.1 * s, z, lm));
    g.add(tbox(1.0 * s, 0.75 * s, 1.0 * s, leafTex, x, 2.85 * s, z, lm));
    g.add(tbox(0.7 * s, 0.5 * s, 0.7 * s, leafTex, x, 3.4 * s, z, lm));
    g.add(tbox(0.9 * s, 0.6 * s, 0.9 * s, leafTex, x + 0.55 * s, 2.35 * s, z + 0.3 * s, lm));
    g.add(tbox(0.85 * s, 0.6 * s, 0.85 * s, leafTex, x - 0.5 * s, 2.3 * s, z - 0.25 * s, lm));
  }

  // MC 花草（十字面片）
  function flower(g, texName, x, z, s, yBase) {
    s = s || 1;
    const mat = X().plantMat(texName);
    const y = (yBase || 0) + 0.3 * s;
    const geo = new T.PlaneGeometry(0.55 * s, 0.62 * s);
    const a = new T.Mesh(geo, mat); a.position.set(x, y, z); a.castShadow = false;
    const b = new T.Mesh(geo, mat); b.position.set(x, y, z); b.rotation.y = Math.PI / 2; b.castShadow = false;
    g.add(a); g.add(b);
  }

  function stonePile(g, x, z, r, h) {
    const m = mesh(new T.DodecahedronGeometry(r, 0), CM(C.stone), x, h || r * 0.6, z);
    m.scale.set(1, 0.75, 1);
    m.rotation.y = Math.random() * 3;
    g.add(m);
  }

  /* ---------- 各建筑建模 ---------- */
  const BUILDERS = {};

  BUILDERS.farm = function (g) {
    // 田垄
    g.add(tbox(4.6, 0.16, 4.6, 'farmland', 0, 0.08, 0, { tile: 1.0 }));
    // 田埂
    g.add(tbox(4.9, 0.1, 0.28, 'dirt_path_top', 0, 0.12, 2.36, { tile: 1.0 }));
    g.add(tbox(4.9, 0.1, 0.28, 'dirt_path_top', 0, 0.12, -2.36, { tile: 1.0 }));
    g.add(tbox(0.28, 0.1, 4.9, 'dirt_path_top', 2.36, 0.12, 0, { tile: 1.0 }));
    g.add(tbox(0.28, 0.1, 4.9, 'dirt_path_top', -2.36, 0.12, 0, { tile: 1.0 }));
    // 麦子（MC 小麦贴图，横向平铺）
    const mat = X().plantMat('wheat_stage7');
    for (let r = 0; r < 4; r++) {
      const z = -1.65 + r * 1.1;
      const geo = new T.PlaneGeometry(4.2, 0.85);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 6);
      const a = new T.Mesh(geo, mat); a.position.set(0, 0.5, z); a.castShadow = false; g.add(a);
      const geo2 = new T.PlaneGeometry(0.85, 0.85);
      const uv2 = geo2.attributes.uv;
      for (let i = 0; i < uv2.count; i++) uv2.setX(i, uv2.getX(i) * 1.4);
      const b = new T.Mesh(geo2, mat); b.position.set(0, 0.5, z); b.rotation.y = Math.PI / 2; b.castShadow = false; g.add(b);
    }
    // 稻草人
    const sc = new T.Group(); sc.position.set(-1.85, 0, 1.85);
    sc.add(cyl(0.05, 0.06, 1.6, 5, C.woodDk, 0, 0.8, 0));
    sc.add(box(1.0, 0.07, 0.07, C.woodDk, 0, 1.15, 0));
    sc.add(mesh(new T.SphereGeometry(0.17, 8, 6), CM(0xd9c08a), 0, 1.42, 0));
    sc.add(mesh(new T.ConeGeometry(0.32, 0.2, 9), CM(0xc9a75c), 0, 1.62, 0));
    sc.add(box(0.5, 0.42, 0.16, CM(0x8f5a2a), 0, 1.0, 0));
    g.add(sc);
    // 木牌「农田」
    g.add(cyl(0.05, 0.05, 0.95, 5, C.woodDk, 0.0, 0.48, 2.55));
    plaque(g, '农田', 0.95, 0.34, 0, 0.98, 2.58, { wood: true });
    // 低矮木栏
    fence(g, -2.42, -2.42, 2.42, -2.42, 0.55, C.wood);
    fence(g, 2.42, -2.42, 2.42, 2.42, 0.55, C.wood);
    fence(g, -2.42, -2.42, -2.42, 2.42, 0.55, C.wood);
  };

  BUILDERS.house = function (g, opts) {
    const lv = Math.max(1, Math.min(3, (opts && opts.level) || 1));
    g.add(tbox(2.6, 0.22, 2.6, 'stone_bricks', 0, 0.11, 0, { tile: 1.0 }));
    g.add(pbox(2.2, 2.0, 2.2, 0, 1.22, 0, 2.0));
    // 木构架
    [[-1.05, -1.05], [1.05, -1.05], [-1.05, 1.05], [1.05, 1.05]].forEach(function (c) {
      g.add(box(0.15, 2.05, 0.15, C.woodDk, c[0], 1.24, c[1]));
    });
    g.add(box(2.34, 0.14, 2.34, C.woodDk, 0, 2.22, 0));
    g.add(box(2.3, 0.1, 0.12, C.woodDk, 0, 1.35, 1.12));
    g.add(box(0.12, 2.0, 0.12, C.woodDk, 0, 1.22, -1.1));
    // 门窗
    door(g, 0.78, 1.32, 0, 0.22, 1.12);
    windowPane(g, 0.5, 0.5, -0.68, 1.6, 1.13);
    windowPane(g, 0.5, 0.5, 0.68, 1.6, 1.13);
    windowPane(g, 0.62, 0.55, -1.13, 1.55, 0, { rotY: -Math.PI / 2 });
    windowPane(g, 0.62, 0.55, 1.13, 1.55, 0, { rotY: Math.PI / 2 });
    plaque(g, '民居', 0.82, 0.3, 0, 1.99, 1.14);
    if (lv <= 1) {
      addRoof(g, 3.05, 3.05, 1.35, 'grey', 2.24);
      lantern(g, -1.02, 1.86, 1.22, 0.55);
      lantern(g, 1.02, 1.86, 1.22, 0.55);
    } else {
      // 2 级：加盖一层小楼；3 级：绿琉璃瓦金脊 + 金色檐角 + 高挂红灯笼
      g.add(box(2.5, 0.16, 2.5, C.woodDk, 0, 2.3, 0));
      g.add(pbox(1.8, 1.3, 1.8, 0, 3.03, 0, 1.5));
      [[-0.86, -0.86], [0.86, -0.86], [-0.86, 0.86], [0.86, 0.86]].forEach(function (c) {
        g.add(box(0.12, 1.34, 0.12, C.woodDk, c[0], 3.04, c[1]));
      });
      windowPane(g, 0.46, 0.46, -0.5, 3.12, 0.92);
      windowPane(g, 0.46, 0.46, 0.5, 3.12, 0.92);
      windowPane(g, 0.5, 0.46, -0.92, 3.12, 0, { rotY: -Math.PI / 2 });
      windowPane(g, 0.5, 0.46, 0.92, 3.12, 0, { rotY: Math.PI / 2 });
      plaque(g, '二层民居', 0.9, 0.28, 0, 2.78, 0.93);
      if (lv >= 3) addRoof(g, 2.55, 2.55, 1.15, 'green', 3.7, { ridge: C.gold });
      else addRoof(g, 2.55, 2.55, 1.15, 'grey', 3.7);
      g.add(mesh(new T.SphereGeometry(0.12, 8, 6), CM(C.gold), 0, 4.9, 0));
      g.add(cyl(0.02, 0.06, 0.32, 6, C.gold, 0, 5.12, 0));
      if (lv >= 3) {
        [[-1.28, -1.28], [1.28, -1.28], [-1.28, 1.28], [1.28, 1.28]].forEach(function (c) {
          g.add(mesh(new T.SphereGeometry(0.09, 8, 6), CM(C.gold), c[0], 3.92, c[1]));
        });
        lantern(g, -1.22, 2.2, 1.22, 0.6);
        lantern(g, 1.22, 2.2, 1.22, 0.6);
      } else {
        lantern(g, -1.02, 1.86, 1.22, 0.55);
        lantern(g, 1.02, 1.86, 1.22, 0.55);
      }
    }
  };

  BUILDERS.pavilion = function (g) {
    g.add(tbox(1.85, 0.24, 1.85, 'stone_bricks', 0, 0.12, 0, { tile: 1.0 }));
    // 四柱
    [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]].forEach(function (c) {
      g.add(cyl(0.085, 0.095, 1.72, 8, C.red, c[0], 1.1, c[1]));
      g.add(tbox(0.26, 0.12, 0.26, 'stone_bricks', c[0], 0.3, c[1], { tile: 0.5 }));
    });
    // 额枋
    g.add(box(1.68, 0.13, 0.13, C.redDk, 0, 1.98, 0.7));
    g.add(box(1.68, 0.13, 0.13, C.redDk, 0, 1.98, -0.7));
    g.add(box(0.13, 0.13, 1.68, C.redDk, 0.7, 1.98, 0));
    g.add(box(0.13, 0.13, 1.68, C.redDk, -0.7, 1.98, 0));
    // 美人靠（三面矮栏）
    g.add(box(1.4, 0.08, 0.3, C.wood, 0, 0.72, -0.55));
    g.add(box(0.3, 0.08, 1.2, C.wood, -0.55, 0.72, 0));
    g.add(box(0.3, 0.08, 1.2, C.wood, 0.55, 0.72, 0));
    addRoof(g, 2.55, 2.55, 1.2, 'green', 2.04);
    // 宝顶
    g.add(mesh(new T.SphereGeometry(0.13, 8, 6), CM(C.gold), 0, 3.38, 0));
    g.add(cyl(0.02, 0.07, 0.35, 6, C.gold, 0, 3.62, 0));
    plaque(g, '凉亭', 0.8, 0.28, 0, 1.74, 0.82);
    lantern(g, 0, 1.78, 0, 0.6);
  };

  BUILDERS.teahouse = function (g) {
    g.add(tbox(3.5, 0.24, 3.5, 'stone_bricks', 0, 0.12, 0, { tile: 1.0 }));
    // 一层
    g.add(pbox(3.0, 2.1, 3.0, 0, 1.29, 0, 2.0));
    [[-1.42, -1.42], [1.42, -1.42], [-1.42, 1.42], [1.42, 1.42], [-0.55, 1.42], [0.55, 1.42]].forEach(function (c) {
      g.add(box(0.16, 2.12, 0.16, C.woodDk, c[0], 1.3, c[1]));
    });
    g.add(box(3.1, 0.14, 0.14, C.woodDk, 0, 2.32, 1.46));
    door(g, 0.95, 1.42, 0, 0.24, 1.5, { frame: C.redDk });
    windowPane(g, 0.62, 0.68, -1.02, 1.52, 1.51);
    windowPane(g, 0.62, 0.68, 1.02, 1.52, 1.51);
    windowPane(g, 0.8, 0.62, -1.52, 1.52, 0, { rotY: -Math.PI / 2 });
    windowPane(g, 0.8, 0.62, 1.52, 1.52, 0, { rotY: Math.PI / 2 });
    // 雨棚
    g.add(box(3.4, 0.09, 0.62, C.woodDk, 0, 2.44, 1.72));
    lantern(g, -1.25, 2.22, 1.86, 0.62);
    lantern(g, 1.25, 2.22, 1.86, 0.62);
    plaque(g, '茶馆', 1.2, 0.4, 0, 2.06, 1.53);
    // 二层楼板 + 回廊栏杆
    g.add(box(3.3, 0.16, 3.3, C.woodDk, 0, 2.44, 0));
    g.add(box(3.2, 0.07, 0.07, C.red, 0, 2.96, 1.66));
    for (let i = -4; i <= 4; i++) g.add(box(0.06, 0.38, 0.06, C.red, i * 0.38, 2.72, 1.66));
    g.add(box(0.07, 0.07, 3.2, C.red, -1.66, 2.96, 0));
    g.add(box(0.07, 0.07, 3.2, C.red, 1.66, 2.96, 0));
    // 二层
    g.add(pbox(2.4, 1.35, 2.4, 0, 3.21, 0, 1.8));
    [[-1.16, -1.16], [1.16, -1.16], [-1.16, 1.16], [1.16, 1.16]].forEach(function (c) {
      g.add(box(0.13, 1.35, 0.13, C.woodDk, c[0], 3.21, c[1]));
    });
    windowPane(g, 0.52, 0.62, -0.72, 3.24, 1.21);
    windowPane(g, 0.52, 0.62, 0, 3.24, 1.21);
    windowPane(g, 0.52, 0.62, 0.72, 3.24, 1.21);
    addRoof(g, 3.65, 3.65, 1.5, 'green', 3.92);
    // 茶幌
    g.add(cyl(0.045, 0.045, 3.1, 5, C.woodDk, 1.78, 1.7, 1.78));
    g.add(box(0.5, 0.05, 0.05, C.woodDk, 1.56, 3.18, 1.78));
    banner(g, '茶', 0.42, 0.86, 1.42, 2.7, 1.78, { bg: '#8f2318', fg: '#f6d98a' });
  };

  BUILDERS.mill = function (g) {
    g.add(tbox(3.6, 0.22, 3.5, 'cobblestone', 0, 0.11, 0, { tile: 1.0 }));
    // 石基 + 木板墙
    g.add(tbox(3.06, 0.55, 2.86, 'cobblestone', 0, 0.48, 0, { tile: 1.0 }));
    g.add(tbox(3.0, 1.75, 2.8, 'spruce_planks', 0, 1.63, 0, { tile: 1.2 }));
    // 木构
    [[-1.45, -1.36], [1.45, -1.36], [-1.45, 1.36], [1.45, 1.36]].forEach(function (c) {
      g.add(box(0.15, 2.25, 0.15, C.woodDk, c[0], 1.34, c[1]));
    });
    g.add(box(3.1, 0.14, 2.9, C.woodDk, 0, 2.5, 0));
    door(g, 0.85, 1.38, -0.55, 0.24, 1.42);
    windowPane(g, 0.52, 0.52, 0.75, 1.62, 1.42);
    windowPane(g, 0.62, 0.55, 1.52, 1.62, 0, { rotY: Math.PI / 2 });
    plaque(g, '磨坊', 1.05, 0.36, 0, 2.06, 1.44);
    addRoof(g, 3.65, 3.45, 1.5, 'grey', 2.56);
    lantern(g, -1.3, 2.22, 1.55, 0.58);
    // 水车/风轮（会转动）
    const wheel = new T.Group();
    wheel.position.set(1.72, 1.45, 0.1);
    wheel.rotation.y = Math.PI / 2;
    const woodM = CM(C.woodDk), woodL = CM(C.wood);
    wheel.add(mesh(new T.TorusGeometry(0.78, 0.075, 6, 18), woodM, 0, 0, 0));
    wheel.add(mesh(new T.TorusGeometry(0.42, 0.05, 6, 14), woodL, 0, 0, 0));
    for (let i = 0; i < 4; i++) {
      const sp = box(1.56, 0.08, 0.07, woodL, 0, 0, 0);
      sp.rotation.z = (i / 4) * Math.PI;
      wheel.add(sp);
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const pad = box(0.28, 0.08, 0.34, woodM, Math.cos(a) * 0.8, Math.sin(a) * 0.8, 0);
      pad.rotation.z = a;
      wheel.add(pad);
    }
    wheel.add(cyl(0.11, 0.11, 0.3, 8, C.woodDk, 0, 0, 0, { rotX: Math.PI / 2 }));
    wheel.userData.spin = 0.9;
    g.add(wheel);
    // 粮袋
    g.add(tbox(0.46, 0.4, 0.46, 'hay_block_side', -1.3, 0.42, 1.62, { tile: 0.6 }));
    g.add(tbox(0.42, 0.36, 0.42, 'hay_block_side', -0.86, 0.4, 1.66, { tile: 0.6 }));
    g.add(tbox(0.42, 0.38, 0.42, 'hay_block_side', -1.15, 0.82, 1.62, { tile: 0.6 }));
  };

  BUILDERS.shop = function (g) {
    g.add(tbox(3.5, 0.22, 3.5, 'stone_bricks', 0, 0.11, 0, { tile: 1.0 }));
    // 一层木墙
    g.add(tbox(3.0, 2.1, 3.0, 'oak_planks', 0, 1.29, 0, { tile: 1.3 }));
    // 铺面开口
    g.add(box(1.9, 1.15, 0.08, C.ink, 0, 1.25, 1.53));
    g.add(box(2.1, 0.12, 0.5, C.wood, 0, 0.86, 1.72));
    // 柜台货物
    g.add(box(0.26, 0.24, 0.26, 0xa02a20, -0.62, 1.05, 1.74));
    g.add(box(0.24, 0.2, 0.24, 0xf0c83c, -0.2, 1.03, 1.74));
    g.add(box(0.26, 0.22, 0.26, 0xeeeae0, 0.22, 1.04, 1.74));
    g.add(box(0.22, 0.3, 0.22, 0x3b5a8c, 0.62, 1.08, 1.74));
    // 遮阳布棚
    const awning = box(3.3, 0.08, 0.85, 0x8f2318, 0, 2.42, 1.86);
    awning.rotation.x = 0.2; g.add(awning);
    g.add(cyl(0.045, 0.045, 2.2, 5, C.woodDk, -1.5, 1.25, 2.02));
    g.add(cyl(0.045, 0.045, 2.2, 5, C.woodDk, 1.5, 1.25, 2.02));
    [[-1.45, 1.53], [1.45, 1.53]].forEach(function (c) {
      g.add(box(0.15, 2.1, 0.15, C.woodDk, c[0], 1.3, c[1]));
    });
    plaque(g, '商铺', 1.15, 0.4, 0, 2.05, 1.56);
    lantern(g, -1.3, 2.16, 1.95, 0.6);
    lantern(g, 1.3, 2.16, 1.95, 0.6);
    // 二层
    g.add(box(3.3, 0.16, 3.3, C.woodDk, 0, 2.42, 0));
    g.add(pbox(2.5, 1.15, 2.5, 0, 3.06, 0, 1.8));
    windowPane(g, 0.52, 0.56, -0.62, 3.08, 1.26);
    windowPane(g, 0.52, 0.56, 0.62, 3.08, 1.26);
    [[-1.21, -1.21], [1.21, -1.21], [-1.21, 1.21], [1.21, 1.21]].forEach(function (c) {
      g.add(box(0.13, 1.15, 0.13, C.woodDk, c[0], 3.06, c[1]));
    });
    addRoof(g, 3.65, 3.65, 1.4, 'grey', 3.64);
  };

  BUILDERS.garden = function (g) {
    g.add(tbox(3.92, 0.12, 3.92, 'moss_block', 0, 0.06, 0, { tile: 1.4 }));
    // 十字石径
    g.add(tbox(3.8, 0.09, 0.62, 'stone_bricks', 0, 0.14, 0, { tile: 1.0 }));
    g.add(tbox(0.62, 0.09, 3.8, 'stone_bricks', 0, 0.14, 0, { tile: 1.0 }));
    // 小池
    const pond = mesh(new T.CircleGeometry(0.78, 20), X().mat('water_still', { transparent: true, opacity: 0.86, tint: 0x4f9fd8 }), -1.0, 0.18, -1.0, { rotX: -Math.PI / 2, noShadow: true });
    g.add(pond);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      stonePile(g, -1.0 + Math.cos(a) * 0.86, -1.0 + Math.sin(a) * 0.86, 0.16, 0.22);
    }
    g.add(tbox(0.32, 0.04, 0.32, 'lily_pad', -0.9, 0.21, -0.85, { tile: 0.4, mat: { transparent: true, alphaTest: 0.4, side: T.DoubleSide }, noShadow: true }));
    g.add(tbox(0.26, 0.04, 0.26, 'lily_pad', -1.2, 0.21, -1.15, { tile: 0.4, mat: { transparent: true, alphaTest: 0.4, side: T.DoubleSide }, noShadow: true }));
    // 花圃
    const flowers = ['poppy', 'dandelion', 'cornflower', 'oxeye_daisy', 'pink_tulip'];
    for (let i = 0; i < 5; i++) {
      flower(g, flowers[i], 0.85 + (i % 2) * 0.42, -1.3 + Math.floor(i / 2) * 0.55, 0.9, 0.1);
      flower(g, flowers[(i + 2) % 5], -1.4 + (i % 2) * 0.45, 0.75 + Math.floor(i / 2) * 0.5, 0.9, 0.1);
    }
    // 灌木
    g.add(tbox(0.62, 0.55, 0.62, 'oak_leaves', 1.25, 0.42, 1.25, { tile: 0.8 }));
    g.add(tbox(0.5, 0.45, 0.5, 'azalea_leaves', 0.62, 0.36, 1.45, { tile: 0.8 }));
    // 小树
    miniTree(g, 1.15, 0.15, 'oak_leaves', 0.82);
    // 山石
    stonePile(g, 1.2, -1.25, 0.42, 0.36);
    stonePile(g, 1.5, -0.95, 0.28, 0.26);
    // 木牌
    g.add(cyl(0.05, 0.05, 1.0, 5, C.woodDk, 0, 0.5, 1.72));
    plaque(g, '花园', 0.95, 0.34, 0, 1.0, 1.75, { wood: true });
    lantern(g, -1.55, 0.92, 1.55, 0.5);
    g.add(cyl(0.04, 0.04, 0.9, 5, C.woodDk, -1.55, 0.45, 1.55));
  };

  BUILDERS.clinic = function (g) {
    g.add(tbox(3.5, 0.22, 3.5, 'stone_bricks', 0, 0.11, 0, { tile: 1.0 }));
    g.add(pbox(3.0, 2.2, 3.0, 0, 1.34, 0, 2.0));
    // 青绿腰线
    g.add(box(3.04, 0.12, 3.04, C.teal, 0, 0.72, 0));
    [[-1.44, -1.44], [1.44, -1.44], [-1.44, 1.44], [1.44, 1.44]].forEach(function (c) {
      g.add(box(0.16, 2.22, 0.16, C.teal, c[0], 1.35, c[1]));
    });
    g.add(box(3.1, 0.14, 0.14, C.teal, 0, 2.44, 1.48));
    door(g, 1.05, 1.5, 0, 0.24, 1.5, { frame: C.teal, leaf: 0x5a3a22, stud: C.gold });
    windowPane(g, 0.58, 0.68, -1.08, 1.6, 1.51);
    windowPane(g, 0.58, 0.68, 1.08, 1.6, 1.51);
    windowPane(g, 0.78, 0.62, -1.52, 1.58, 0, { rotY: -Math.PI / 2 });
    windowPane(g, 0.78, 0.62, 1.52, 1.58, 0, { rotY: Math.PI / 2 });
    plaque(g, '医馆', 1.12, 0.42, 0, 2.12, 1.53);
    // 竖幅：救死扶伤
    banner(g, '救死扶伤', 0.36, 1.3, -1.36, 1.45, 1.54, { bg: '#8f2318', fg: '#f6d98a' });
    banner(g, '救死扶伤', 0.36, 1.3, 1.36, 1.45, 1.54, { bg: '#8f2318', fg: '#f6d98a' });
    addRoof(g, 3.65, 3.65, 1.45, 'green', 2.48);
    // 悬壶（葫芦）
    const gourd = new T.Group(); gourd.position.set(-1.42, 2.12, 1.68);
    gourd.add(cyl(0.015, 0.015, 0.3, 4, C.ink, 0, 0.3, 0));
    gourd.add(mesh(new T.SphereGeometry(0.13, 8, 6), CM(C.orange), 0, 0.05, 0));
    gourd.add(mesh(new T.SphereGeometry(0.09, 8, 6), CM(C.orange), 0, -0.12, 0));
    g.add(gourd);
    // 晾药架
    const rack = new T.Group(); rack.position.set(1.22, 0, 1.66);
    rack.add(cyl(0.03, 0.03, 0.95, 4, C.woodDk, -0.3, 0.48, 0));
    rack.add(cyl(0.03, 0.03, 0.95, 4, C.woodDk, 0.3, 0.48, 0));
    rack.add(box(0.72, 0.05, 0.05, C.woodDk, 0, 0.9, 0));
    rack.add(box(0.72, 0.05, 0.05, C.woodDk, 0, 0.62, 0));
    ['#5a8f3a', '#7a9a3a', '#4f7f3a'].forEach(function (c, i) {
      rack.add(box(0.14, 0.16, 0.1, c, -0.22 + i * 0.22, 0.82, 0));
    });
    g.add(rack);
    lantern(g, 1.35, 2.24, 1.72, 0.58);
  };

  BUILDERS.bank = function (g) {
    g.add(tbox(4.4, 0.26, 4.4, 'stone_bricks', 0, 0.13, 0, { tile: 1.0 }));
    g.add(tbox(4.0, 0.22, 4.0, 'smooth_stone', 0, 0.37, 0, { tile: 1.2 }));
    g.add(pbox(3.6, 2.4, 3.4, 0, 1.68, 0, 2.0));
    // 红漆柱
    [[-1.78, -1.68], [1.78, -1.68], [-1.78, 1.68], [1.78, 1.68], [-1.1, 1.76], [1.1, 1.76]].forEach(function (c) {
      g.add(cyl(0.14, 0.15, 2.42, 8, C.red, c[0], 1.7, c[1]));
      g.add(tbox(0.4, 0.18, 0.4, 'stone_bricks', c[0], 0.56, c[1], { tile: 0.5 }));
    });
    g.add(box(3.76, 0.18, 0.18, C.redDk, 0, 2.88, 1.72));
    door(g, 1.25, 1.68, 0, 0.48, 1.72, { frame: C.redDk, leaf: 0x5a2a1a, stud: C.gold });
    windowPane(g, 0.52, 0.62, -1.42, 2.02, 1.73);
    windowPane(g, 0.52, 0.62, 1.42, 2.02, 1.73);
    windowPane(g, 0.9, 0.62, -1.82, 2.0, 0, { rotY: -Math.PI / 2 });
    windowPane(g, 0.9, 0.62, 1.82, 2.0, 0, { rotY: Math.PI / 2 });
    plaque(g, '钱庄', 1.28, 0.46, 0, 2.48, 1.74);
    // 下层腰檐
    addRoof(g, 4.7, 4.5, 0.85, 'grey', 2.92, { ridge: C.gold });
    // 二层
    g.add(box(3.1, 0.16, 3.1, C.redDk, 0, 3.5, 0));
    g.add(pbox(2.5, 1.05, 2.5, 0, 4.1, 0, 1.8));
    [[-1.24, -1.24], [1.24, -1.24], [-1.24, 1.24], [1.24, 1.24]].forEach(function (c) {
      g.add(cyl(0.09, 0.1, 1.05, 6, C.red, c[0], 4.1, c[1]));
    });
    windowPane(g, 0.5, 0.55, -0.58, 4.12, 1.26);
    windowPane(g, 0.5, 0.55, 0.58, 4.12, 1.26);
    addRoof(g, 3.5, 3.5, 1.55, 'grey', 4.62, { ridge: C.gold });
    // 石狮一对
    [[-1.92, 2.02], [1.92, 2.02]].forEach(function (c) {
      const s = new T.Group(); s.position.set(c[0], 0, c[1]);
      s.add(tbox(0.52, 0.4, 0.62, 'stone_bricks', 0, 0.2, 0, { tile: 0.6 }));
      s.add(box(0.34, 0.46, 0.46, C.stone, 0, 0.63, 0));
      s.add(mesh(new T.SphereGeometry(0.22, 8, 6), CM(C.stone), 0, 0.98, 0.1));
      s.add(box(0.4, 0.18, 0.3, C.stoneDk, 0, 0.78, 0.24));
      s.add(mesh(new T.SphereGeometry(0.1, 6, 5), CM(C.stoneDk), 0, 1.12, 0.02));
      g.add(s);
    });
    lantern(g, -1.6, 2.62, 1.92, 0.6);
    lantern(g, 1.6, 2.62, 1.92, 0.6);
  };

  BUILDERS.park = function (g) {
    // 草地基底与石径
    g.add(tbox(5.85, 0.1, 5.85, 'moss_block', 0, 0.05, 0, { tile: 1.6 }));
    g.add(tbox(1.1, 0.09, 2.6, 'stone_bricks', 0, 0.13, 1.4, { tile: 1.0 }));
    g.add(tbox(3.4, 0.09, 1.1, 'stone_bricks', -0.9, 0.13, 0.1, { tile: 1.0 }));
    // 池塘
    const pond = mesh(new T.CircleGeometry(1.25, 22), X().mat('water_still', { transparent: true, opacity: 0.86, tint: 0x4f9fd8 }), -1.55, 0.17, 1.35, { rotX: -Math.PI / 2, noShadow: true });
    pond.scale.set(1.15, 0.95, 1);
    g.add(pond);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      stonePile(g, -1.55 + Math.cos(a) * 1.42, 1.35 + Math.sin(a) * 1.14, 0.17, 0.2);
    }
    g.add(tbox(0.34, 0.04, 0.34, 'lily_pad', -1.7, 0.2, 1.25, { tile: 0.4, mat: { transparent: true, alphaTest: 0.4, side: T.DoubleSide }, noShadow: true }));
    g.add(tbox(0.28, 0.04, 0.28, 'lily_pad', -1.2, 0.2, 1.6, { tile: 0.4, mat: { transparent: true, alphaTest: 0.4, side: T.DoubleSide }, noShadow: true }));
    // 假山
    stonePile(g, 1.7, -1.5, 0.85, 0.62);
    stonePile(g, 1.15, -1.15, 0.55, 0.42);
    stonePile(g, 2.05, -0.85, 0.5, 0.38);
    stonePile(g, 1.6, -1.55, 0.42, 1.05);
    // 小凉亭（后排左侧）
    const pv = new T.Group(); pv.position.set(-1.6, 0, -1.6); pv.scale.setScalar(0.78);
    pv.add(tbox(1.8, 0.2, 1.8, 'stone_bricks', 0, 0.1, 0, { tile: 1.0 }));
    [[-0.65, -0.65], [0.65, -0.65], [-0.65, 0.65], [0.65, 0.65]].forEach(function (c) {
      pv.add(cyl(0.08, 0.09, 1.6, 7, C.red, c[0], 1.0, c[1]));
    });
    pv.add(box(1.56, 0.12, 0.12, C.redDk, 0, 1.82, 0.65));
    pv.add(box(1.56, 0.12, 0.12, C.redDk, 0, 1.82, -0.65));
    pv.add(box(0.12, 0.12, 1.56, C.redDk, 0.65, 1.82, 0));
    pv.add(box(0.12, 0.12, 1.56, C.redDk, -0.65, 1.82, 0));
    addRoof(pv, 2.4, 2.4, 1.05, 'green', 1.88);
    pv.add(mesh(new T.SphereGeometry(0.1, 7, 5), CM(C.gold), 0, 3.05, 0));
    g.add(pv);
    // 树
    miniTree(g, 1.7, 1.5, 'oak_leaves', 1.0);
    miniTree(g, 0.3, -1.95, 'dark_oak_leaves', 0.95);
    miniTree(g, 2.25, 0.15, 'azalea_leaves', 0.85);
    // 花丛
    const fl = ['poppy', 'dandelion', 'cornflower', 'oxeye_daisy', 'pink_tulip', 'poppy', 'dandelion', 'cornflower'];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.4;
      flower(g, fl[i], -1.55 + Math.cos(a) * 1.85, 1.35 + Math.sin(a) * 1.55, 0.85, 0.08);
    }
    flower(g, 'poppy', 0.7, 1.9, 0.9, 0.08);
    flower(g, 'cornflower', 1.05, 1.85, 0.9, 0.08);
    flower(g, 'dandelion', -0.45, 1.95, 0.9, 0.08);
    // 长椅
    [[-0.2, 0.95, 0], [0.55, 0.95, 0]].forEach(function (c) {
      const b = new T.Group(); b.position.set(c[0], 0, c[1]);
      b.add(box(0.9, 0.08, 0.32, C.wood, 0, 0.36, 0));
      b.add(box(0.9, 0.34, 0.06, C.wood, 0, 0.58, -0.16));
      b.add(box(0.08, 0.36, 0.3, C.woodDk, -0.36, 0.18, 0));
      b.add(box(0.08, 0.36, 0.3, C.woodDk, 0.36, 0.18, 0));
      g.add(b);
    });
    // 木牌
    g.add(cyl(0.055, 0.055, 1.05, 5, C.woodDk, 0, 0.52, 2.55));
    plaque(g, '公园', 0.95, 0.34, 0, 1.05, 2.58, { wood: true });
  };

  BUILDERS.attic = function (g) {
    g.add(tbox(4.4, 0.3, 4.4, 'stone_bricks', 0, 0.15, 0, { tile: 1.0 }));
    g.add(tbox(4.0, 0.24, 4.0, 'smooth_stone', 0, 0.42, 0, { tile: 1.2 }));
    // 一层
    g.add(pbox(3.6, 2.4, 3.6, 0, 1.74, 0, 2.2));
    [[-1.75, -1.75], [1.75, -1.75], [-1.75, 1.75], [1.75, 1.75]].forEach(function (c) {
      g.add(cyl(0.15, 0.16, 2.44, 8, C.red, c[0], 1.76, c[1]));
      g.add(tbox(0.42, 0.2, 0.42, 'stone_bricks', c[0], 0.64, c[1], { tile: 0.5 }));
    });
    g.add(box(3.8, 0.2, 0.2, C.redDk, 0, 2.94, 1.8));
    door(g, 1.2, 1.7, 0, 0.54, 1.82, { frame: C.redDk, leaf: 0x5a2a1a, stud: C.gold });
    windowPane(g, 0.55, 0.65, -1.25, 2.1, 1.83);
    windowPane(g, 0.55, 0.65, 1.25, 2.1, 1.83);
    windowPane(g, 0.9, 0.62, -1.83, 2.05, 0, { rotY: -Math.PI / 2 });
    windowPane(g, 0.9, 0.62, 1.83, 2.05, 0, { rotY: Math.PI / 2 });
    plaque(g, '阁楼', 1.45, 0.52, 0, 2.6, 1.84);
    addRoof(g, 4.95, 4.95, 1.0, 'green', 2.98, { ridge: C.gold });
    // 二层
    g.add(box(3.1, 0.16, 3.1, C.redDk, 0, 3.56, 0));
    // 回廊栏杆
    [[0, 1.62, 3.2, 0.07], [0, -1.62, 3.2, 0.07]].forEach(function (r) {
      g.add(box(r[2], 0.07, 0.07, C.red, r[0], 4.06, r[1]));
    });
    g.add(box(0.07, 0.07, 3.2, C.red, 1.62, 4.06, 0));
    g.add(box(0.07, 0.07, 3.2, C.red, -1.62, 4.06, 0));
    for (let i = -4; i <= 4; i++) {
      g.add(box(0.06, 0.42, 0.06, C.red, i * 0.38, 3.83, 1.62));
      g.add(box(0.06, 0.42, 0.06, C.red, i * 0.38, 3.83, -1.62));
      g.add(box(0.06, 0.42, 0.06, C.red, 1.62, 3.83, i * 0.38));
      g.add(box(0.06, 0.42, 0.06, C.red, -1.62, 3.83, i * 0.38));
    }
    g.add(pbox(2.6, 1.9, 2.6, 0, 4.6, 0, 2.0));
    [[-1.28, -1.28], [1.28, -1.28], [-1.28, 1.28], [1.28, 1.28]].forEach(function (c) {
      g.add(cyl(0.1, 0.11, 1.9, 7, C.red, c[0], 4.6, c[1]));
    });
    windowPane(g, 0.52, 0.68, -0.8, 4.7, 1.31);
    windowPane(g, 0.52, 0.68, 0, 4.7, 1.31);
    windowPane(g, 0.52, 0.68, 0.8, 4.7, 1.31);
    windowPane(g, 0.7, 0.62, -1.31, 4.65, 0, { rotY: -Math.PI / 2 });
    windowPane(g, 0.7, 0.62, 1.31, 4.65, 0, { rotY: Math.PI / 2 });
    addRoof(g, 3.95, 3.95, 0.95, 'green', 5.56, { ridge: C.gold });
    // 三层
    g.add(box(2.2, 0.14, 2.2, C.redDk, 0, 6.0, 0));
    g.add(pbox(1.9, 1.5, 1.9, 0, 6.8, 0, 1.6));
    [[-0.94, -0.94], [0.94, -0.94], [-0.94, 0.94], [0.94, 0.94]].forEach(function (c) {
      g.add(cyl(0.085, 0.09, 1.5, 6, C.red, c[0], 6.8, c[1]));
    });
    windowPane(g, 0.48, 0.6, -0.42, 6.86, 0.96);
    windowPane(g, 0.48, 0.6, 0.42, 6.86, 0.96);
    addRoof(g, 3.0, 3.0, 1.55, 'gold', 7.58, { ridge: C.gold, eave: C.redDk });
    // 宝顶
    g.add(mesh(new T.SphereGeometry(0.2, 9, 7), CM(C.gold), 0, 9.35, 0));
    g.add(cyl(0.02, 0.09, 0.5, 6, C.gold, 0, 9.72, 0));
    // 灯笼
    lantern(g, -1.9, 2.68, 1.95, 0.62);
    lantern(g, 1.9, 2.68, 1.95, 0.62);
    lantern(g, -1.5, 4.02, 1.76, 0.52);
    lantern(g, 1.5, 4.02, 1.76, 0.52);
  };

  BUILDERS.gate = function (g, opts) {
    const label = (opts && opts.label) || '牌坊';
    // 四柱三间
    [[-1.9, 3.2], [1.9, 3.2], [-0.95, 4.5], [0.95, 4.5]].forEach(function (c) {
      g.add(tbox(0.46, 0.36, 0.46, 'stone_bricks', c[0], 0.18, 0, { tile: 0.6 }));
      g.add(cyl(0.15, 0.16, c[1], 8, C.red, c[0], 0.36 + c[1] / 2, 0));
    });
    // 额枋
    g.add(box(4.3, 0.3, 0.34, C.redDk, 0, 3.35, 0));
    g.add(box(4.5, 0.1, 0.38, C.gold, 0, 3.54, 0));
    g.add(box(2.5, 0.3, 0.34, C.redDk, 0, 4.55, 0));
    g.add(box(2.7, 0.1, 0.38, C.gold, 0, 4.74, 0));
    g.add(box(1.5, 0.2, 0.26, C.redDk, -1.9, 2.95, 0));
    g.add(box(1.5, 0.2, 0.26, C.redDk, 1.9, 2.95, 0));
    // 雀替
    [-0.95, 0.95].forEach(function (x) {
      g.add(box(0.34, 0.22, 0.2, C.gold, x * 0.72, 3.12, 0));
    });
    // 三座小屋顶
    addRoof(g, 2.9, 1.3, 0.85, 'green', 4.78, { ridge: C.gold });
    [-1.9, 1.9].forEach(function (sx) {
      const side = new T.Group();
      side.position.x = sx;
      addRoof(side, 1.6, 1.15, 0.6, 'green', 3.62, { ridge: C.gold });
      g.add(side);
    });
    // 匾额
    plaque(g, label, 1.5, 0.5, 0, 3.96, 0.2);
    lantern(g, -0.95, 3.05, 0.28, 0.62);
    lantern(g, 0.95, 3.05, 0.28, 0.62);
  };

  // 地标：长安城门
  BUILDERS.citygate = function (g) {
    // 城墙
    g.add(tbox(13, 4.4, 2.2, 'bricks', 0, 2.2, 0, { tile: 1.5 }));
    // 城门洞
    g.add(box(2.8, 3.2, 2.3, C.ink, 0, 1.6, 0));
    // 垛口
    for (let i = -6; i <= 6; i++) {
      if (i % 2 === 0) g.add(box(0.7, 0.7, 2.2, 0x8a3a2a, i * 1.0, 4.75, 0));
    }
    g.add(box(13.4, 0.3, 2.6, C.redDk, 0, 4.5, 0));
    // 城楼
    g.add(tbox(6.4, 0.3, 2.4, 'smooth_stone', 0, 4.9, 0, { tile: 1.2 }));
    g.add(pbox(5.2, 2.2, 2.0, 0, 6.15, 0, 2.0));
    [-2.6, -1.2, 0, 1.2, 2.6].forEach(function (x) {
      g.add(cyl(0.13, 0.14, 2.3, 7, C.red, x, 6.2, 1.05));
    });
    door(g, 1.1, 1.5, 0, 5.05, 1.06, { frame: C.redDk });
    windowPane(g, 0.55, 0.6, -1.75, 6.5, 1.07);
    windowPane(g, 0.55, 0.6, 1.75, 6.5, 1.07);
    plaque(g, '长安', 1.9, 0.62, 0, 5.0 + 0.95, 1.3);
    addRoof(g, 7.4, 3.6, 1.7, 'green', 7.28, { ridge: C.gold });
    lantern(g, -2.4, 6.9, 1.4, 0.8);
    lantern(g, 2.4, 6.9, 1.4, 0.8);
  };

  BUILDERS.templehall = function (g) {
    g.add(tbox(8.4, 0.42, 5.6, 'stone_bricks', 0, 0.21, 0, { tile: 1.2 }));
    g.add(tbox(7.4, 0.3, 4.6, 'smooth_stone', 0, 0.57, 0, { tile: 1.2 }));
    g.add(pbox(6.2, 3.2, 3.8, 0, 2.32, 0, 2.2));
    [-3.1, -1.9, -0.65, 0.65, 1.9, 3.1].forEach(function (x) {
      [-1.95, 1.95].forEach(function (z) {
        g.add(cyl(0.16, 0.18, 3.25, 8, C.red, x, 2.35, z));
        g.add(tbox(0.46, 0.2, 0.46, 'stone_bricks', x, 0.82, z, { tile: 0.5 }));
      });
    });
    door(g, 1.6, 2.1, 0, 0.72, 1.94, { frame: C.redDk, leaf: 0x5a2a1a, stud: C.gold });
    [-2.2, 2.2].forEach(function (x) {
      windowPane(g, 0.9, 1.0, x, 2.4, 1.94);
    });
    plaque(g, '大雄宝殿', 2.6, 0.8, 0, 3.55, 2.02);
    addRoof(g, 9.4, 6.2, 2.5, 'grey', 4.0, { ridge: C.gold });
    // 香炉
    g.add(tbox(0.9, 0.7, 0.9, 'stone_bricks', 0, 0.55, 3.2, { tile: 0.6 }));
    g.add(cyl(0.5, 0.35, 0.3, 8, C.stoneDk, 0, 1.0, 3.2));
    lantern(g, -2.6, 3.9, 2.2, 0.9);
    lantern(g, 2.6, 3.9, 2.2, 0.9);
  };

  BUILDERS.palace = function (g) {
    g.add(tbox(9.4, 0.55, 6.2, 'stone_bricks', 0, 0.28, 0, { tile: 1.2 }));
    g.add(tbox(8.4, 0.35, 5.2, 'smooth_stone', 0, 0.72, 0, { tile: 1.2 }));
    g.add(tbox(7.0, 3.3, 4.4, 'red_wool', 0, 2.5, 0, { tile: 1.6 }));
    // 金柱
    [-3.4, -1.15, 1.15, 3.4].forEach(function (x) {
      [-2.2, 2.2].forEach(function (z) {
        g.add(cyl(0.17, 0.19, 3.4, 8, C.gold, x, 2.55, z));
      });
    });
    door(g, 1.7, 2.2, 0, 0.9, 2.24, { frame: C.goldDk, leaf: 0x7a1f16, stud: C.gold });
    [-2.3, 2.3].forEach(function (x) { windowPane(g, 0.9, 1.0, x, 2.5, 2.24); });
    plaque(g, '金銮殿', 2.8, 0.85, 0, 3.75, 2.3);
    addRoof(g, 10.4, 7.2, 1.7, 'gold', 4.2, { ridge: C.gold, eave: C.redDk });
    // 上层
    g.add(box(5.6, 0.2, 3.4, C.redDk, 0, 5.95, 0));
    g.add(tbox(4.8, 1.4, 2.8, 'red_wool', 0, 6.7, 0, { tile: 1.6 }));
    [-1.9, -0.65, 0.65, 1.9].forEach(function (x) {
      g.add(cyl(0.12, 0.13, 1.45, 7, C.gold, x, 6.72, 1.42));
    });
    windowPane(g, 0.55, 0.65, -1.2, 6.8, 1.42);
    windowPane(g, 0.55, 0.65, 0, 6.8, 1.42);
    windowPane(g, 0.55, 0.65, 1.2, 6.8, 1.42);
    addRoof(g, 7.4, 5.2, 1.9, 'gold', 7.42, { ridge: C.gold, eave: C.redDk });
    g.add(mesh(new T.SphereGeometry(0.24, 9, 7), CM(C.gold), 0, 9.55, 0));
    lantern(g, -3.0, 4.1, 2.6, 1.0);
    lantern(g, 3.0, 4.1, 2.6, 1.0);
  };

  BUILDERS.well = function (g) {
    g.add(tbox(1.8, 0.3, 1.8, 'stone_bricks', 0, 0.15, 0, { tile: 0.8 }));
    g.add(tbox(1.35, 0.14, 1.35, 'cobblestone', 0, 0.34, 0, { tile: 0.7 }));
    // 井口石圈
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2;
      g.add(tbox(0.34, 0.42, 0.34, 'stone_bricks', Math.cos(a) * 0.72, 0.53, Math.sin(a) * 0.72, { tile: 0.5 }));
    }
    // 木架与辘轳
    g.add(cyl(0.065, 0.07, 1.55, 6, C.woodDk, -0.78, 1.2, 0));
    g.add(cyl(0.065, 0.07, 1.55, 6, C.woodDk, 0.78, 1.2, 0));
    g.add(cyl(0.09, 0.09, 1.7, 8, C.wood, 0, 1.94, 0, { rotZ: Math.PI / 2 }));
    g.add(cyl(0.06, 0.06, 0.32, 6, C.woodDk, 0.92, 1.94, 0, { rotZ: Math.PI / 2 }));
    // 水桶
    g.add(cyl(0.22, 0.18, 0.3, 8, C.wood, 0, 0.96, 0));
    g.add(cyl(0.2, 0.2, 0.03, 8, CM(0x3b86b8), 0, 1.11, 0, { noShadow: true }));
    plaque(g, '井', 0.48, 0.3, 0, 1.6, 0.82);
  };

  BUILDERS.clothier = function (g) {
    g.add(tbox(3.9, 0.3, 3.9, 'stone_bricks', 0, 0.15, 0, { tile: 1.0 }));
    g.add(pbox(3.2, 2.2, 3.0, 0, 1.42, 0, 1.8));
    windowPane(g, 1.5, 1.2, 0, 1.65, 1.56);
    door(g, 0.9, 1.4, 0, 0.15, 1.56);
    // 晾布架
    g.add(cyl(0.05, 0.06, 1.5, 5, C.woodDk, -1.55, 0.9, 2.0));
    g.add(cyl(0.05, 0.06, 1.5, 5, C.woodDk, 1.55, 0.9, 2.0));
    g.add(box(3.3, 0.07, 0.07, C.wood, 0, 1.65, 2.0));
    [[-1.0, 0x7a3e78], [0, 0xc9b04e], [1.0, 0x3e7a68]].forEach(function (c) {
      g.add(box(0.75, 1.0, 0.04, CM(c[1]), c[0], 1.1, 2.0));
    });
    plaque(g, '布庄', 1.3, 0.42, 0, 2.35, 1.58);
    addRoof(g, 4.5, 4.1, 1.05, 'grey', 2.55, { ridge: C.woodDk });
  };

  BUILDERS.theater = function (g) {
    g.add(tbox(4.8, 0.4, 3.7, 'stone_bricks', 0, 0.2, 0, { tile: 1.0 }));
    // 戏台高台
    g.add(tbox(4.2, 0.8, 2.9, 'oak_planks', 0, 0.8, -0.35, { tile: 1.0 }));
    [-1.8, 1.8].forEach(function (x) { g.add(cyl(0.16, 0.18, 2.7, 8, C.red, x, 2.1, -1.5)); });
    addRoof(g, 5.0, 3.2, 1.15, 'green', 3.48, { ridge: C.gold });
    plaque(g, '戏台', 1.5, 0.46, 0, 3.0, -1.45);
    // 幕布与观众席
    g.add(box(3.4, 1.25, 0.06, CM(0xa92b20), 0, 1.75, -1.62));
    g.add(box(0.3, 1.25, 0.06, CM(C.gold), -1.5, 1.75, -1.58));
    g.add(box(0.3, 1.25, 0.06, CM(C.gold), 1.5, 1.75, -1.58));
    for (let i = 0; i < 3; i++) g.add(tbox(1.1, 0.16, 0.5, 'oak_planks', -1.3 + i * 1.3, 0.48, 1.2, { tile: 0.8 }));
    lantern(g, -2.0, 3.1, -1.35, 0.5);
    lantern(g, 2.0, 3.1, -1.35, 0.5);
  };

  BUILDERS.portal = function (g, opts) {
    const label = (opts && opts.label) || '远方';
    BUILDERS.gate(g, { label: label });
    const ringMat = new T.MeshBasicMaterial({ color: 0x66e0ff, transparent: true, opacity: 0.8, side: T.DoubleSide });
    const ring = new T.Mesh(new T.TorusGeometry(1.5, 0.1, 8, 26), ringMat);
    ring.position.set(0, 2.6, 0); ring.userData.spin = 0.85; g.add(ring);
    const veil = new T.Mesh(new T.PlaneGeometry(2.8, 3.2), new T.MeshBasicMaterial({ color: 0x8fe8ff, transparent: true, opacity: 0.25, side: T.DoubleSide, depthWrite: false }));
    veil.position.set(0, 2.25, 0.05); g.add(veil);
  };

  // 奇迹建筑：多层楼阁、皇家宫阙、山水园林；level 影响高度与装饰
  BUILDERS.huanghelou = function (g, opts) {
    const lv = (opts && opts.level) || 1;
    g.add(tbox(8.4, 0.6, 8.4, 'stone_bricks', 0, 0.3, 0, { tile: 1.2 }));
    g.add(tbox(7.6, 0.3, 7.6, 'smooth_stone', 0, 0.75, 0, { tile: 1.2 }));
    const tiers = Math.min(5, 3 + lv);
    for (let t = 0; t < tiers; t++) {
      const w = 6.6 - t * 0.85, d = 6.0 - t * 0.75, y = 0.9 + t * 2.05;
      g.add(pbox(w, 1.85, d, 0, y + 0.93, 0, 2.0));
      [-w / 2 + 0.25, w / 2 - 0.25].forEach(function (x) {
        [-d / 2 + 0.2, d / 2 - 0.2].forEach(function (z) {
          g.add(cyl(0.11, 0.12, 1.9, 7, C.red, x, y + 0.95, z));
        });
      });
      windowPane(g, 0.65, 0.7, -w / 4, y + 1.05, d / 2 + 0.02);
      windowPane(g, 0.65, 0.7, w / 4, y + 1.05, d / 2 + 0.02);
      addRoof(g, w + 1.0, d + 0.8, 1.0, t % 2 ? 'green' : 'gold', y + 2.0, { ridge: C.gold });
    }
    plaque(g, '黄鹤楼', 2.7, 0.78, 0, 2.3, 4.3);
    banner(g, '天下江山第一楼', -3.8, 2.0, -3.3);
    // 黄鹤雕塑
    const crane = new T.Group(); crane.position.set(4.0, 4.4 + lv * 0.7, 0);
    crane.add(mesh(new T.SphereGeometry(0.35, 9, 7), CM(0xf2d35c), 0, 0, 0));
    crane.add(mesh(new T.ConeGeometry(0.16, 0.7, 7), CM(C.gold), 0, 0.55, 0));
    crane.add(box(0.75, 0.06, 0.42, CM(0xf7e9a8), -0.5, -0.1, 0));
    crane.add(box(0.06, 0.5, 0.06, CM(C.ink), 0.25, -0.32, 0));
    g.add(crane);
    lantern(g, -3.5, 2.4, 4.0, 0.7);
    lantern(g, 3.5, 2.4, 4.0, 0.7);
  };

  BUILDERS.zijincheng = function (g, opts) {
    const lv = (opts && opts.level) || 1;
    g.add(tbox(12.8, 0.7, 10.6, 'stone_bricks', 0, 0.35, 0, { tile: 1.2 }));
    // 宫墙
    g.add(tbox(12.0, 3.6, 9.8, 'red_wool', 0, 2.5, 0, { tile: 1.6 }));
    g.add(tbox(12.6, 0.35, 10.4, CM(C.goldDk), 0, 4.45, 0));
    // 午门
    g.add(box(3.0, 3.4, 0.4, C.ink, 0, 1.7, 5.0));
    g.add(tbox(4.0, 3.3, 1.1, 'red_wool', 0, 2.55, 5.0, { tile: 1.2 }));
    plaque(g, '紫禁城', 2.2, 0.64, 0, 3.9, 5.62);
    addRoof(g, 5.0, 2.2, 1.1, 'gold', 4.25, { ridge: C.gold });
    // 三大殿
    [[-3.5, -2.5, '太和殿'], [0, -2.5, '中和殿'], [3.5, -2.5, '保和殿']].forEach(function (p) {
      g.add(pbox(3.0, 2.2, 2.2, p[0], 5.6, p[1], 1.8));
      addRoof(g, 4.0, 3.0, 0.95, 'gold', 6.75, { ridge: C.gold });
      plaque(g, p[2], 0.9, 0.3, p[0], 6.1, p[1] + 1.15);
    });
    // 角楼
    [[-5.4, -4.5], [5.4, -4.5], [-5.4, 4.2], [5.4, 4.2]].forEach(function (c) {
      g.add(cyl(0.14, 0.16, 2.3, 7, C.red, c[0], 5.6, c[1]));
      addRoof(g, 1.6, 1.6, 0.8, 'gold', 6.75);
    });
    if (lv >= 2) g.add(mesh(new T.SphereGeometry(0.34, 10, 8), CM(C.gold), 0, 7.9 + lv * 0.3, 0));
    lantern(g, -5.6, 4.8, 5.3, 0.72);
    lantern(g, 5.6, 4.8, 5.3, 0.72);
  };

  BUILDERS.yiheyuan = function (g, opts) {
    const lv = (opts && opts.level) || 1;
    g.add(tbox(11.5, 0.4, 9.5, 'grass_block_top', 0, 0.2, 0, { tile: 1.2 }));
    // 昆明湖
    g.add(tbox(5.0, 0.08, 4.0, 'water_still', -2.6, 0.42, -1.8, { tile: 1.4, mat: { tint: 0x63b4e8 } }));
    g.add(tbox(5.4, 0.16, 4.4, 'sand', -2.6, 0.34, -1.8, { tile: 1.0 }));
    // 十七孔桥
    for (let i = 0; i < 7; i++) {
      g.add(tbox(0.72, 0.14, 1.5, 'smooth_stone', -5.0 + i * 0.8, 0.66, -1.8, { tile: 0.7 }));
    }
    // 佛香阁
    g.add(tbox(3.6, 0.6, 3.6, 'stone_bricks', 3.2, 0.5, -2.0, { tile: 1.0 }));
    const tiers = 3 + Math.min(2, lv);
    for (let t = 0; t < tiers; t++) {
      const w = 2.8 - t * 0.3, y = 0.85 + t * 1.45;
      g.add(pbox(w, 1.25, w, 3.2, y + 0.65, -2.0, 1.6));
      addRoof(g, w + 0.6, w + 0.6, 0.75, 'green', y + 1.32, { ridge: C.gold });
    }
    plaque(g, '颐和园', 1.7, 0.52, 3.2, 1.7, -0.1);
    // 长廊
    for (let i = 0; i < 8; i++) {
      g.add(cyl(0.06, 0.07, 1.15, 6, C.red, -4.6 + i * 1.1, 1.05, 3.2));
    }
    addRoof(g, 8.8, 1.2, 0.7, 'green', 1.65);
    for (let i = 0; i < 5; i++) miniTree(g, 3.8 + (i % 2) * 1.2, 1.3 + i * 1.2, i % 2 ? 'oak_leaves' : 'azalea_leaves', 0.8);
    return g;
  };

  function build(id, opts) {
    const g = new T.Group();
    const fn = BUILDERS[id];
    if (fn) fn(g, opts || {});
    else {
      g.add(box(2, 1.6, 2, C.stone, 0, 0.8, 0));
    }
    g.traverse(function (o) {
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
    });
    g.userData.buildingId = id;
    return g;
  }

  global.MCBuildings = {
    DEFS: DEFS, defs: DEFS,
    get: function (id) { return byId[id]; },
    build: build,
    hipRoofGeo: hipRoofGeo,
    addRoof: addRoof,
    materials: C,
    colors: C,
    box: box, tbox: tbox, pbox: pbox, cyl: cyl, plaque: plaque, banner: banner, lantern: lantern, CM: CM
  };
})(window);
