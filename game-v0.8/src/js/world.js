/* 世界：场景、地形（高度场 + 自然河流）、MC 贴图装饰、建筑/道路/桥梁网格、预放置幽灵、镇民 */
(function (global) {
  'use strict';
  const T = global.THREE;
  const U = global.MCU;
  const Maps = global.MCMaps;

  const LM_FP = {
    house: [3, 3], teahouse: [4, 4], pavilion: [2, 2], shop: [4, 4], attic: [5, 5],
    gate: [5, 2], citygate: [13, 3], templehall: [9, 6], palace: [10, 7]
  };
  const TREE_KINDS = ['oak_leaves', 'oak_leaves', 'dark_oak_leaves', 'spruce_leaves', 'azalea_leaves'];

  function World() {
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(46, 1, 0.1, 600);
    this.renderer = null;
    this.mapGroup = new T.Group();
    this.scene.add(this.mapGroup);
    this.ghostGroup = new T.Group();
    this.ghostGroup.visible = false;
    this.scene.add(this.ghostGroup);

    this.portals = [];
    this.portalHits = [];
    this.buildingMeshes = [];
    this.roads = new Map();     // key -> {mesh, cx, cz}
    this.bridges = new Map();   // key -> {group, cx, cz}
    this.obstacles = [];        // 树木 {x,z,r}
    this.keepOuts = [];         // 传送门/地标 {x,z,hw,hd}
    this.spinners = [];
    this.waterMeshes = [];
    this.waterTex = null;
    this.mianmians = [];        // 棉绵列表 { rec, group, state }
    this.mianmian = null;       // 兼容别名：第一只棉绵
    this.mianState = null;
    this.puffs = [];            // 打棉绵时的棉絮粒子
    this.currentMapId = null;
    this.map = null;
    this.terrain = null;
    this.unlockedGetter = null;
    this.ghost = { type: null, rot: 0, def: null, mesh: null, outline: null, plane: null, box: null, mats: [] };
    this.treeProtos = null;
    this.npc = new global.MCNPC(this);

    this._setupLights();
  }

  World.prototype._setupLights = function () {
    this.hemi = new T.HemisphereLight(0xffffff, 0x5a4c38, 0.8);
    this.scene.add(this.hemi);
    this.ambient = new T.AmbientLight(0xffffff, 0.28);
    this.scene.add(this.ambient);
    this.sun = new T.DirectionalLight(0xfff0d0, 1.05);
    this.sun.position.set(40, 70, 25);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const d = 46;
    this.sun.shadow.camera.left = -d; this.sun.shadow.camera.right = d;
    this.sun.shadow.camera.top = d; this.sun.shadow.camera.bottom = -d;
    this.sun.shadow.camera.near = 1; this.sun.shadow.camera.far = 220;
    this.sun.shadow.bias = -0.0006;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
  };

  World.prototype.initRenderer = function (container) {
    try {
      this.renderer = new T.WebGLRenderer({
        antialias: false,
        failIfMajorPerformanceCaveat: false,
        powerPreference: 'default'
      });
    } catch (e) {
      const box = document.createElement('div');
      box.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;'
        + 'background:#120c06;color:#e8d9a8;font-family:"KaiTi","SimSun",serif;text-align:center;padding:40px;line-height:2;z-index:100';
      box.innerHTML = '<div><h1 style="color:#d9b45b;font-size:30px">需要 OpenGL / WebGL</h1>'
        + '<p>本机的 3D 加速未启用，无法进入场景。请开启显卡硬件加速，或在支持 WebGL2 的浏览器中打开。</p>'
        + '<p style="font-size:13px;color:#a99a78">' + String(e && e.message || e) + '</p></div>';
      container.appendChild(box);
      const err = new Error('WEBGL_UNAVAILABLE');
      err.webglUnavailable = true;
      throw err;
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = T.PCFSoftShadowMap;
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);
    this.resize();
  };

  World.prototype.resize = function () {
    if (!this.renderer) return;
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  World.prototype.setUnlockedGetter = function (fn) { this.unlockedGetter = fn; };

  World.prototype.setSunTarget = function (x, z) {
    this.sun.target.position.set(x, 0, z);
    this.sun.position.set(x + 38, 68, z + 26);
    this.sun.target.updateMatrixWorld();
  };

  World.prototype._disposeGroup = function (grp) {
    const geos = new Set();
    grp.traverse(function (o) { if (o.geometry) geos.add(o.geometry); });
    geos.forEach(function (g) { try { g.dispose(); } catch (e) {} });
    while (grp.children.length) grp.remove(grp.children[0]);
  };

  World.prototype._croppedTex = function (name, sw, sh) {
    const X = global.MCTex;
    const raw = X.raw(name);
    const img = raw && raw.image;
    if (!img || !img.width) return raw;
    const cv = document.createElement('canvas'); cv.width = sw; cv.height = sh;
    cv.getContext('2d').drawImage(img, 0, 0, sw, sh, 0, 0, sw, sh);
    const tex = new T.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.magFilter = T.NearestFilter;
    tex.minFilter = T.NearestMipmapNearestFilter;
    tex.colorSpace = T.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  /* ---------- 载入地图 ---------- */
  World.prototype.loadMap = function (mapId, state, unlockedFn) {
    state = state || { buildings: [], roads: [], bridges: [] };
    this.currentMapId = mapId;
    this.unlockedGetter = unlockedFn || this.unlockedGetter;
    const map = Maps.get(mapId);
    this.map = map;
    const terrain = Maps.terrain(map);
    this.terrain = terrain;

    this._disposeGroup(this.mapGroup);
    this.npc.clear();
    this.portals = []; this.portalHits = []; this.buildingMeshes = [];
    this.roads = new Map(); this.bridges = new Map();
    this.obstacles = []; this.keepOuts = []; this.spinners = []; this.waterMeshes = [];
    this.waterTex = null;
    this.mianmians = []; this.mianmian = null; this.mianState = null; this.puffs = [];
    this.caves = []; this.fisher = null;
    this.ghost.type = null; this.ghostGroup.visible = false;

    this.scene.background = new T.Color(map.sky);
    this.scene.fog = new T.Fog(map.fog, 110, 260);
    this.hemi.color.setHex(map.sky);
    this.hemi.groundColor.setHex(0x5a4c38);

    this._buildTerrain(map, terrain);
    this._buildWater(map, terrain);
    this._buildKeepOuts(map);
    this._buildDecorations(map, terrain);
    this._buildLandmarks(map);
    this._buildPortals(map);
    this._buildCaves(map, terrain);
    this._buildFisher(map, terrain);

    // 恢复已有建造
    (state.roads || []).forEach(r => this.addRoadMesh(r[0], r[1], true));
    (state.bridges || []).forEach(b => this.addBridgeMesh(b[0], b[1], true));
    (state.buildings || []).forEach(rec => this.addBuildingMesh(rec));
    this.refreshBridgeEdges();
    this.syncPlayerPortals();
    this.npc.setRoadGraph(this._walkSet(), this._roadList());
    this._initMianmians(state);
  };

  World.prototype._buildTerrain = function (map, terrain) {
    const X = global.MCTex;
    const size = terrain.size, seg = 160;
    const geo = new T.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const tint = new T.Color(map.tint), sand = new T.Color(map.sand), rock = new T.Color(map.rock);
    const bed = new T.Color(0x33443c);
    const tmp = new T.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = terrain.heightAt(x, z);
      pos.setY(i, h);
      const wl = terrain.waterLevel;
      if (h < wl - 0.12) tmp.copy(bed);
      else if (h < 0.62) tmp.copy(sand).lerp(new T.Color(0x8a7f62), 0.22);
      else {
        const n = U.fbm(x * 0.11, z * 0.11, map.seed + 3, 2);
        tmp.copy(tint).multiplyScalar(0.86 + n * 0.28);
        const tRock = U.smoothstep(2.3, 5.8, h);
        if (tRock > 0) tmp.lerp(rock, tRock);
        const tSand = 1 - U.smoothstep(0.62, 1.0, h);
        if (tSand > 0) tmp.lerp(sand, tSand * 0.72);
      }
      colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new T.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const gt = X.raw('grass_block_top').clone();
    gt.wrapS = gt.wrapT = T.RepeatWrapping;
    gt.repeat.set(size / 2, size / 2);
    gt.needsUpdate = true;
    const mat = new T.MeshLambertMaterial({ map: gt, vertexColors: true });
    const mesh = new T.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'terrain';
    this.terrainMesh = mesh;
    this.mapGroup.add(mesh);
  };

  World.prototype._buildWater = function (map, terrain) {
    if (!map.river) return;
    const X = global.MCTex;
    const tex = this._croppedTex('water_still', 16, 16);
    tex.repeat.set(terrain.size / 3.2, terrain.size / 3.2);
    this.waterTex = tex;
    const mat = new T.MeshLambertMaterial({
      map: tex, color: 0x63b4e8, transparent: true, opacity: 0.84, depthWrite: false
    });
    const water = new T.Mesh(new T.PlaneGeometry(terrain.size, terrain.size), mat);
    water.rotation.x = -Math.PI / 2;
    water.position.y = terrain.waterLevel;
    water.receiveShadow = true;
    water.renderOrder = 2;
    this.mapGroup.add(water);
    this.waterMeshes.push(water);
  };

  World.prototype._buildKeepOuts = function (map) {
    map.portals.forEach(p => {
      this.keepOuts.push({ x: p.x, z: p.z, hw: 2.9, hd: 1.7 });
    });
    (map.landmarks || []).forEach(l => {
      const fp = LM_FP[l.type] || [3, 3];
      const s = l.scale || 1;
      const rot90 = Math.abs(Math.sin(l.rot || 0)) > 0.5;
      const w = (rot90 ? fp[1] : fp[0]) * s, d = (rot90 ? fp[0] : fp[1]) * s;
      this.keepOuts.push({ x: l.x, z: l.z, hw: w / 2 + 0.3, hd: d / 2 + 0.3 });
    });
    // v0.8：洞穴入口周围不可建造/种树
    (Maps.caves ? Maps.caves(map.id) : []).forEach(c => {
      this.keepOuts.push({ x: c.x, z: c.z, hw: 1.9, hd: 1.9 });
    });
  };

  World.prototype._makeTreeProtos = function () {
    const X = global.MCTex;
    const protos = {};
    TREE_KINDS.forEach(function (leaf) {
      if (protos[leaf]) return;
      const g = new T.Group();
      const trunk = new T.Mesh(new T.BoxGeometry(0.46, 2.5, 0.46), X.mat('oak_log'));
      scaleBoxUVLocal(trunk.geometry, 0.46, 2.5, 0.46, 0.9);
      trunk.position.y = 1.25; trunk.castShadow = true; trunk.receiveShadow = true; g.add(trunk);
      const blocks = [
        [1.75, 1.3, 1.75, 0, 3.1, 0], [1.35, 0.95, 1.35, 0, 4.05, 0],
        [1.15, 0.85, 1.15, 0.78, 3.15, 0.4], [1.1, 0.85, 1.1, -0.72, 3.1, -0.32],
        [1.0, 0.8, 1.0, 0.15, 3.2, 0.82], [0.95, 0.8, 0.95, -0.2, 3.3, -0.8]
      ];
      blocks.forEach(function (b) {
        const geo = new T.BoxGeometry(b[0], b[1], b[2]);
        scaleBoxUVLocal(geo, b[0], b[1], b[2], 1.15);
        const m = new T.Mesh(geo, X.mat(leaf));
        m.position.set(b[3], b[4], b[5]);
        m.castShadow = true; m.receiveShadow = true;
        g.add(m);
      });
      protos[leaf] = g;
    });
    return protos;
  };

  function scaleBoxUVLocal(geo, w, h, d, tile) {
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
  }

  World.prototype._blockedByKeepOut = function (x, z, margin) {
    margin = margin || 0;
    for (let i = 0; i < this.keepOuts.length; i++) {
      const r = this.keepOuts[i];
      if (Math.abs(x - r.x) < r.hw + margin && Math.abs(z - r.z) < r.hd + margin) return true;
    }
    return false;
  };

  World.prototype._buildDecorations = function (map, terrain) {
    const X = global.MCTex;
    this.treeProtos = this._makeTreeProtos();
    const rnd = U.seeded(map.seed * 7 + 3);
    const half = terrain.half;
    let placed = 0, attempts = 0;
    while (placed < 78 && attempts < 1200) {
      attempts++;
      const x = U.lerp(-half + 5, half - 5, rnd());
      const z = U.lerp(-half + 5, half - 5, rnd());
      const h = terrain.heightAt(x, z);
      if (h < 0.66 || h > 5.0) continue;
      const inCore = Math.abs(x) < 41 && Math.abs(z) < 41;
      let nearRiver = false;
      if (map.river) {
        const d = Math.abs(x - terrain.riverCenter(z));
        const hw = terrain.riverHalfWidth(z);
        nearRiver = d > hw + 3.2 && d < hw + 8.5;
      }
      if (inCore && !nearRiver) continue;
      if (this._blockedByKeepOut(x, z, 2.6)) continue;
      if (nearRiver && Math.abs(x) < 8 && Math.abs(z) < 8) continue;
      let tooClose = false;
      for (let i = 0; i < this.obstacles.length; i++) {
        const o = this.obstacles[i];
        if (Math.hypot(o.x - x, o.z - z) < 2.6) { tooClose = true; break; }
      }
      if (tooClose) continue;
      const kind = TREE_KINDS[Math.floor(rnd() * TREE_KINDS.length)];
      const proto = this.treeProtos[kind];
      const t = proto.clone(true);
      const s = U.lerp(0.82, 1.35, rnd());
      t.position.set(x, h, z);
      t.rotation.y = rnd() * Math.PI * 2;
      t.scale.setScalar(s);
      this.mapGroup.add(t);
      this.obstacles.push({ x: x, z: z, r: 0.95 * s });
      placed++;
    }
    // 石头
    for (let i = 0; i < 26; i++) {
      const x = U.lerp(-half + 6, half - 6, rnd()), z = U.lerp(-half + 6, half - 6, rnd());
      const h = terrain.heightAt(x, z);
      if (h < 0.7) continue;
      if (Math.abs(x) < 42 && Math.abs(z) < 42) continue;
      if (this._blockedByKeepOut(x, z, 1)) continue;
      const geo = new T.BoxGeometry(U.lerp(0.4, 0.85, rnd()), U.lerp(0.35, 0.7, rnd()), U.lerp(0.4, 0.85, rnd()));
      scaleBoxUVLocal(geo, 1, 1, 1, 0.7);
      const m = new T.Mesh(geo, X.mat(rnd() < 0.5 ? 'cobblestone' : 'mossy_cobblestone'));
      m.position.set(x, h + 0.18, z);
      m.rotation.y = rnd() * 3;
      m.castShadow = true; m.receiveShadow = true;
      this.mapGroup.add(m);
    }
    // 野花
    const flowerTex = ['poppy', 'dandelion', 'cornflower', 'oxeye_daisy', 'pink_tulip'];
    for (let i = 0; i < 70; i++) {
      const x = U.lerp(-half + 6, half - 6, rnd()), z = U.lerp(-half + 6, half - 6, rnd());
      const h = terrain.heightAt(x, z);
      if (h < 0.68 || h > 2.4) continue;
      const inCore = Math.abs(x) < 40 && Math.abs(z) < 40;
      if (inCore && rnd() < 0.75) continue;
      if (this._blockedByKeepOut(x, z, 1)) continue;
      const tex = flowerTex[Math.floor(rnd() * flowerTex.length)];
      const mat = X.plantMat(tex);
      const s = U.lerp(0.8, 1.25, rnd());
      const geo = new T.PlaneGeometry(0.55 * s, 0.62 * s);
      const a = new T.Mesh(geo, mat); a.position.set(x, h + 0.3 * s, z);
      const b = new T.Mesh(geo, mat); b.position.set(x, h + 0.3 * s, z); b.rotation.y = Math.PI / 2;
      this.mapGroup.add(a, b);
    }
  };

  World.prototype._buildLandmarks = function (map) {
    const B = global.MCBuildings;
    (map.landmarks || []).forEach(l => {
      const g = B.build(l.type);
      g.position.set(l.x, 0.85, l.z);
      g.rotation.y = l.rot || 0;
      g.scale.setScalar(l.scale || 1);
      g.userData.landmark = true;
      this.mapGroup.add(g);
    });
  };

  World.prototype._buildPortals = function (map) {
    const Portal = global.MCPortal;
    const self = this;
    map.portals.forEach(p => {
      const pg = Portal.make(p, function () { return self.unlockedGetter ? self.unlockedGetter(p.to) : true; }, 0.85);
      this.mapGroup.add(pg);
      this.portals.push(pg);
      this.portalHits.push(pg.userPortal.hit);
    });
  };

  // v0.8：地图上的洞穴入口（岩山 + 黑洞口 + 木框 + 「洞穴」木牌）
  World.prototype._buildCaves = function (map, terrain) {
    const B = global.MCBuildings, C = B.colors;
    this.caves = [];
    const self = this;
    (Maps.caves ? Maps.caves(map.id) : []).forEach(function (c, idx) {
      const g = new T.Group();
      const y = terrain.heightAt(c.x, c.z);
      g.position.set(c.x, y, c.z);
      const rock = new T.Mesh(new T.DodecahedronGeometry(2.3, 0), B.CM(0x6f6a60));
      rock.position.set(0, 1.25, -0.55); rock.scale.set(1.15, 1.0, 0.95);
      rock.castShadow = true; rock.receiveShadow = true; g.add(rock);
      const rock2 = new T.Mesh(new T.DodecahedronGeometry(1.35, 0), B.CM(0x5d594f));
      rock2.position.set(1.45, 0.7, 0.35); rock2.castShadow = true; g.add(rock2);
      const hole = new T.Mesh(new T.CircleGeometry(0.74, 14), new T.MeshBasicMaterial({ color: 0x0a0806 }));
      hole.position.set(0, 0.8, 1.3); g.add(hole);
      g.add(B.box(0.16, 1.7, 0.16, C.woodDk, -0.85, 0.85, 1.36));
      g.add(B.box(0.16, 1.7, 0.16, C.woodDk, 0.85, 0.85, 1.36));
      g.add(B.box(2.0, 0.16, 0.18, C.woodDk, 0, 1.76, 1.36));
      B.plaque(g, '洞穴', 0.9, 0.32, 0, 2.0, 1.38, { wood: true });
      g.userData.caveIndex = idx;
      self.mapGroup.add(g);
      self.caves.push({ x: c.x, z: c.z, idx: idx, group: g });
    });
  };

  // v0.8：河边的钓鱼老头（戴斗笠、持鱼竿、拎鱼篓）
  World.prototype._buildFisher = function (map, terrain) {
    const B = global.MCBuildings, C = B.colors;
    this.fisher = null;
    if (!map.river) return;
    const sv = map.startView || { x: 22, z: 12 };
    let best = null, bd = 1e9;
    for (let z = -56; z <= 56; z += 2) {
      const rc = terrain.riverCenter(z), hw = terrain.riverHalfWidth(z);
      [-1, 1].forEach(function (side) {
        const x = Math.round(rc + side * (hw + 1.9));
        const h = terrain.heightAt(x, z);
        if (h < 0.55 || h > 2.2) return;
        if (Math.abs(x) > 72 || Math.abs(z) > 72) return;
        const d = Math.hypot(x - sv.x, z - sv.z);
        if (d < bd) { bd = d; best = { x: x, z: z, side: side }; }
      });
    }
    if (!best) return;
    const g = new T.Group();
    g.position.set(best.x, terrain.heightAt(best.x, best.z), best.z);
    g.rotation.y = best.side > 0 ? -Math.PI / 2 : Math.PI / 2;
    g.add(B.cyl(0.22, 0.3, 0.95, 8, C.stone, 0, 0.62, 0));
    const head = new T.Mesh(new T.SphereGeometry(0.2, 8, 7), B.CM(0xd9b48a));
    head.position.set(0, 1.28, 0); head.castShadow = true; g.add(head);
    const hat = new T.Mesh(new T.ConeGeometry(0.42, 0.22, 12), B.CM(0xc9a75c));
    hat.position.set(0, 1.52, 0); g.add(hat);
    g.add(B.box(0.04, 0.04, 2.2, C.woodDk, 0.18, 1.1, 1.0, { rotX: -0.45 }));
    g.add(B.cyl(0.2, 0.16, 0.34, 8, C.wood, -0.45, 0.18, 0.25));
    B.plaque(g, '钓鱼', 0.62, 0.26, 0, 1.9, 0.12, { wood: true });
    g.userData.fisher = true;
    this.mapGroup.add(g);
    this.fisher = { x: best.x, z: best.z, group: g };
  };

  /* ---------- 道路 / 桥梁 ---------- */
  World.prototype.cellWalkY = function (cx, cz) {
    const b = this.bridges.get(cx + ',' + cz);
    if (b) return 1.06;
    return this.terrain ? this.terrain.heightAt(cx, cz) : 0;
  };

  World.prototype._roadList = function () {
    const arr = [];
    this.roads.forEach(function (r) { arr.push([r.cx, r.cz]); });
    this.bridges.forEach(function (b) { arr.push([b.cx, b.cz]); });
    return arr;
  };

  // 可通行格集合：道路 + 桥梁（桥格也必须能被镇民/棉绵当作路走）
  World.prototype._walkSet = function () {
    const set = new Set();
    this._roadList().forEach(function (c) { set.add(c[0] + ',' + c[1]); });
    return set;
  };
  World.prototype._walkNeighbors = function (set, cx, cz) {
    const out = [], dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let i = 0; i < 4; i++) {
      const nx = cx + dirs[i][0], nz = cz + dirs[i][1];
      if (set.has(nx + ',' + nz)) out.push([nx, nz]);
    }
    return out;
  };

  World.prototype.updateRoadGraph = function () {
    this.npc.setRoadGraph(this._walkSet(), this._roadList());
  };

  World.prototype.addRoadMesh = function (cx, cz, silent) {
    const key = cx + ',' + cz;
    if (this.roads.has(key)) return false;
    const X = global.MCTex;
    const geo = new T.PlaneGeometry(1.0, 1.0);
    geo.rotateX(-Math.PI / 2);
    const mesh = new T.Mesh(geo, X.mat('dirt_path_top'));
    mesh.position.set(cx, this.terrain.heightAt(cx, cz) + 0.05, cz);
    mesh.rotation.y = Math.floor(U.hash2(cx, cz, 7) * 4) * Math.PI / 2;
    mesh.receiveShadow = true;
    mesh.userData = { kind: 'road', cx: cx, cz: cz };
    this.mapGroup.add(mesh);
    this.roads.set(key, { mesh: mesh, cx: cx, cz: cz });
    return true;
  };

  World.prototype.removeRoadMesh = function (cx, cz) {
    const key = cx + ',' + cz;
    const r = this.roads.get(key);
    if (!r) return false;
    if (r.mesh.parent) r.mesh.parent.remove(r.mesh);
    r.mesh.geometry.dispose();
    this.roads.delete(key);
    return true;
  };

  World.prototype.addBridgeMesh = function (cx, cz, silent) {
    const key = cx + ',' + cz;
    if (this.bridges.has(key)) return false;
    const grp = this._buildBridge(cx, cz);
    this.mapGroup.add(grp);
    this.bridges.set(key, { group: grp, cx: cx, cz: cz });
    return true;
  };

  World.prototype.removeBridgeMesh = function (cx, cz) {
    const key = cx + ',' + cz;
    const b = this.bridges.get(key);
    if (!b) return false;
    if (b.group.parent) b.group.parent.remove(b.group);
    b.group.traverse(function (o) { if (o.geometry) o.geometry.dispose(); });
    this.bridges.delete(key);
    return true;
  };

  // 根据相邻格是否为水面决定桥栏（防止走在桥边掉下去；连着岸/桥的一侧敞开）
  World.prototype._isOpenWater = function (cx, cz) {
    if (this.bridges.has(cx + ',' + cz)) return false;
    const h = this.terrain.heightAt(cx, cz);
    return h < this.terrain.waterLevel + 0.08;
  };

  World.prototype._buildBridge = function (cx, cz) {
    const B = global.MCBuildings, C = B.colors;
    const X = global.MCTex;
    const grp = new T.Group();
    grp.position.set(cx, 0, cz);
    // 桥面木板（水平铺设，禁止竖立/穿模）
    const deck = B.tbox(1.04, 0.14, 1.04, 'oak_planks', 0, 0.93, 0, { tile: 0.55 });
    grp.add(deck);
    // 桥面边梁
    grp.add(B.box(0.16, 0.18, 1.04, C.woodDk, -0.42, 0.8, 0));
    grp.add(B.box(0.16, 0.18, 1.04, C.woodDk, 0.42, 0.8, 0));
    // 四角桥桩直插河床
    [[-0.46, -0.46], [0.46, -0.46], [-0.46, 0.46], [0.46, 0.46]].forEach(function (c) {
      grp.add(B.box(0.16, 4.2, 0.16, C.woodDk, c[0], -0.85, c[1]));
    });
    // 栏杆：仅水面一侧
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let i = 0; i < 4; i++) {
      const dx = dirs[i][0], dz = dirs[i][1];
      if (!this._isOpenWater(cx + dx, cz + dz)) continue;
      if (dx !== 0) {
        grp.add(B.box(0.08, 0.08, 1.04, C.red, dx * 0.46, 1.5, 0));
        grp.add(B.box(0.06, 0.06, 1.04, C.redDk, dx * 0.46, 1.26, 0));
        for (let k = -1; k <= 1; k++) grp.add(B.box(0.07, 0.48, 0.07, C.red, dx * 0.46, 1.25, k * 0.34));
      } else {
        grp.add(B.box(1.04, 0.08, 0.08, C.red, 0, 1.5, dz * 0.46));
        grp.add(B.box(1.04, 0.06, 0.06, C.redDk, 0, 1.26, dz * 0.46));
        for (let k = -1; k <= 1; k++) grp.add(B.box(0.07, 0.48, 0.07, C.red, k * 0.34, 1.25, dz * 0.46));
      }
    }
    // 连接陆地的坡道
    for (let i = 0; i < 4; i++) {
      const dx = dirs[i][0], dz = dirs[i][1];
      const nx = cx + dx, nz = cz + dz;
      if (this.bridges.has(nx + ',' + nz)) continue;
      const hN = this.terrain.heightAt(nx, nz);
      if (hN < this.terrain.waterLevel + 0.08) continue; // 仍是水面
      const diff = 1.0 - hN;
      if (diff < 0.06) continue;
      const ang = Math.atan2(diff, 0.56);
      let ramp;
      if (dx !== 0) {
        ramp = B.box(0.56, 0.09, 0.88, C.wood, dx * 0.78, (1.0 + hN) / 2 - 0.02, 0);
        ramp.rotation.z = -dx * ang;
      } else {
        ramp = B.box(0.88, 0.09, 0.56, C.wood, 0, (1.0 + hN) / 2 - 0.02, dz * 0.78);
        ramp.rotation.x = dz * ang;
      }
      grp.add(ramp);
    }
    grp.userData = { kind: 'bridge', cx: cx, cz: cz };
    grp.traverse(function (o) { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return grp;
  };

  World.prototype.refreshBridgeEdges = function () {
    const self = this;
    const keys = Array.from(this.bridges.keys());
    keys.forEach(function (k) {
      const b = self.bridges.get(k);
      const nbrs = [[b.cx + 1, b.cz], [b.cx - 1, b.cz], [b.cx, b.cz + 1], [b.cx, b.cz - 1]];
      let need = false;
      nbrs.forEach(function (n) {
        if (self.bridges.has(n[0] + ',' + n[1])) need = true;
        const h = self.terrain.heightAt(n[0], n[1]);
        if (h >= self.terrain.waterLevel + 0.08) need = true; // 邻格是岸：可能需要坡道
      });
      if (need) {
        if (b.group.parent) b.group.parent.remove(b.group);
        b.group.traverse(function (o) { if (o.geometry) o.geometry.dispose(); });
        const ng = self._buildBridge(b.cx, b.cz);
        self.mapGroup.add(ng);
        b.group = ng;
      }
    });
  };

  /* ---------- 自建传送门 ---------- */
  World.prototype.syncPlayerPortals = function () {
    const self = this;
    // 清掉旧的玩家传送门（地图自带传送门在 portals 前段，用 userPortal.built 区分）
    this.portals = this.portals.filter(function (p) {
      if (p.userPortal && p.userPortal.built) {
        const i = self.portalHits.indexOf(p.userPortal.hit);
        if (i >= 0) self.portalHits.splice(i, 1);
        if (p.parent) p.parent.remove(p);
        return false;
      }
      return true;
    });
    this.buildingMeshes.forEach(function (entry) {
      const rec = entry.rec;
      if (!rec || rec.type !== 'portal' || !rec.to) return;
      const map = Maps.get(rec.to);
      const def = { x: rec.x, z: rec.z, to: rec.to, label: map ? map.name : '远方' };
      const pg = global.MCPortal.make(def, function () { return true; }, self.terrain.heightAt(rec.x, rec.z) + 0.6);
      pg.userPortal.built = true; pg.userPortal.rec = rec;
      // 让拆除工具也能选中自建传送门的牌坊
      pg.userData.kind = 'building'; pg.userData.rec = rec;
      self.mapGroup.add(pg);
      self.portals.push(pg);
      self.portalHits.push(pg.userPortal.hit);
    });
  };

  /* ---------- 棉绵 ---------- */
  // 每张地图首次载入时自带一只初始棉绵（1/10 概率是幸运棉绵）；旧存档没有 mianmians 字段时自动补上
  World.prototype._initMianmians = function (state) {
    const M = global.MCMianmian;
    if (!M) return;
    if (!state) state = {};
    if (!Array.isArray(state.mianmians)) {
      const list = this._roadList();
      const sv = (this.map && this.map.startView) || { x: 22, z: 12 };
      let x = sv.x, z = sv.z;
      if (list.length) {
        let best = list[0], bd = 1e9;
        for (let i = 0; i < list.length; i++) {
          const d = Math.hypot(list[i][0] - sv.x, list[i][1] - sv.z);
          if (d < bd) { bd = d; best = list[i]; }
        }
        x = best[0]; z = best[1];
      }
      state.mianmians = [{ id: 'M0', x: x, z: z, lucky: Math.random() < 0.1 }];
    }
    const self = this;
    state.mianmians.forEach(function (rec) {
      if (rec && typeof rec.x === 'number' && typeof rec.z === 'number') self.addMianmian(rec, true);
    });
  };

  // 在场景里生成一只棉绵；rec = { id, x, z, lucky }
  World.prototype.addMianmian = function (rec) {
    const M = global.MCMianmian;
    if (!M || !rec) return null;
    for (let i = 0; i < this.mianmians.length; i++) {
      const e = this.mianmians[i];
      if ((rec.id && e.rec.id === rec.id) || (e.state.cx === rec.x && e.state.cz === rec.z)) return e;
    }
    const g = M.make(!!rec.lucky);
    const x = rec.x, z = rec.z;
    g.position.set(x, this.cellWalkY(x, z), z);
    g.rotation.y = 0;
    this.mapGroup.add(g);
    const entry = {
      rec: rec, group: g,
      // 状态机：平时 idle 懒洋洋趴在地上；隔一阵子才 hop 起身轻跳 1-3 格；被打后 flee 受惊急跳逃走
      state: {
        cx: x, cz: z, mode: 'idle',
        idle: 5 + Math.random() * 6,
        path: [], segFrom: null, segTo: null, segT: 0,
        lastX: null, lastZ: null, speed: 1.7, hitCd: 0,
        swimT: 0, swimUntil: 0
      }
    };
    g.userData.mianmianEntry = entry;
    g.traverse(function (o) { if (o.isMesh) o.userData.mianmianEntry = entry; });
    if (g.userData.mianmian) { g.userData.mianmian.mode = 'idle'; g.userData.mianmian.air = 0; }
    this.mianmians.push(entry);
    if (!this.mianmian) { this.mianmian = g; this.mianState = entry.state; }
    return entry;
  };

  // 陆地站立校验：非水面/非陡坡、不占建筑/地标/树木，且与其他棉绵保持距离
  World.prototype._mianmianCanStand = function (x, z, selfEntry) {
    if (x < -76 || x > 76 || z < -76 || z > 76) return false;
    if (!this.terrain) return false;
    const h = this.terrain.heightAt(x, z);
    if (h < 0.5 || h > 3.0) return false;
    for (let i = 0; i < this.buildingMeshes.length; i++) {
      const r = this.buildingMeshes[i].rec;
      if (r && x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return false;
    }
    for (let i = 0; i < this.keepOuts.length; i++) {
      const k = this.keepOuts[i];
      if (Math.abs(x - k.x) <= k.hw + 0.3 && Math.abs(z - k.z) <= k.hd + 0.3) return false;
    }
    for (let i = 0; i < this.obstacles.length; i++) {
      const o = this.obstacles[i];
      if (Math.abs(o.x - x) < 0.5 + o.r && Math.abs(o.z - z) < 0.5 + o.r) return false;
    }
    for (let i = 0; i < this.mianmians.length; i++) {
      const e = this.mianmians[i];
      if (e === selfEntry) continue;
      if (Math.hypot(e.state.cx - x, e.state.cz - z) < 1.5) return false;
    }
    return true;
  };

  // 被打后受惊逃跑：优先沿道路/桥急跳 2~4 格，没路就往附近陆地空处跳
  World.prototype.fleeMianmian = function (entry) {
    if (!entry || !entry.state) return false;
    const st = entry.state;
    let cx = st.cx, cz = st.cz;
    if (st.mode !== 'idle' && st.segTo && st.segT > 0.5) { cx = st.segTo[0]; cz = st.segTo[1]; }
    st.cx = cx; st.cz = cz;
    const set = this._walkSet();
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    function shuffle(arr) {
      for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = arr[i]; arr[i] = arr[j]; arr[j] = t; }
      return arr;
    }
    const self = this;
    function neighbors(x, z, onWalk) {
      const out = [];
      const ds = shuffle(dirs.slice());
      for (let i = 0; i < ds.length; i++) {
        const nx = x + ds[i][0], nz = z + ds[i][1];
        if (onWalk) { if (set.has(nx + ',' + nz)) out.push([nx, nz]); }
        else if (self._mianmianCanStand(nx, nz, entry)) out.push([nx, nz]);
      }
      return out;
    }
    let useWalk = set.has(cx + ',' + cz) && neighbors(cx, cz, true).length > 0;
    const want = useWalk ? 2 + Math.floor(Math.random() * 3) : 2 + Math.floor(Math.random() * 2);
    const path = [];
    let lx = st.lastX, lz = st.lastZ;
    for (let step = 0; step < want; step++) {
      let pool = neighbors(cx, cz, useWalk).filter(function (n) { return !(n[0] === lx && n[1] === lz); });
      if (!pool.length) {
        if (useWalk) {
          useWalk = false;
          pool = neighbors(cx, cz, false).filter(function (n) { return !(n[0] === lx && n[1] === lz); });
        }
        if (!pool.length) break;
      }
      const pick = pool[0];
      path.push(pick);
      lx = cx; lz = cz; cx = pick[0]; cz = pick[1];
    }
    if (!path.length) {
      if (entry.group.userData.mianmian) entry.group.userData.mianmian.air = 0.6;
      return false;
    }
    st.lastX = st.cx; st.lastZ = st.cz;
    st.mode = 'flee';
    st.path = path;
    st.segFrom = [st.cx, st.cz];
    st.segTo = st.path.shift();
    st.segT = 0;
    if (entry.group.userData.mianmian) entry.group.userData.mianmian.mode = 'flee';
    return true;
  };

  // 打棉绵时冒出的棉絮粒子（幸运棉绵是金色粒子，更多）
  World.prototype.spawnPuff = function (x, y, z, lucky) {
    if (!this._puffGeo) {
      this._puffGeo = new T.SphereGeometry(0.09, 6, 5);
      this._puffMat = new T.MeshBasicMaterial({ color: 0xfffaf0, transparent: true, opacity: 0.9 });
      this._puffGold = new T.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.95 });
    }
    const n = lucky ? 14 : 7;
    for (let i = 0; i < n; i++) {
      const m = new T.Mesh(this._puffGeo, lucky ? this._puffGold : this._puffMat);
      m.position.set(x + (Math.random() - 0.5) * 0.5, y + (Math.random() - 0.5) * 0.3, z + (Math.random() - 0.5) * 0.5);
      const a = Math.random() * Math.PI * 2, sp = 0.8 + Math.random() * 1.8;
      this.mapGroup.add(m);
      this.puffs.push({ mesh: m, vx: Math.cos(a) * sp, vy: 1.6 + Math.random() * 1.8, vz: Math.sin(a) * sp, life: 0.55 + Math.random() * 0.35, max: 0.9 });
    }
  };

  World.prototype.raycastMianmian = function (raycaster) {
    if (!this.mianmians.length) return null;
    const list = this.mianmians.map(function (e) { return e.group; });
    const hits = raycaster.intersectObjects(list, true);
    if (!hits.length) return null;
    let o = hits[0].object;
    while (o) {
      if (o.userData && o.userData.mianmianEntry) return o.userData.mianmianEntry;
      o = o.parent;
    }
    return null;
  };
  // v0.8：附近可跳进去戏水的水格 / 可游回岸边的陆格
  World.prototype._waterNeighbor = function (cx, cz) {
    if (!this.terrain) return null;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const pool = [];
    for (let i = 0; i < 4; i++) {
      const nx = cx + dirs[i][0], nz = cz + dirs[i][1];
      if (Math.abs(nx) > 76 || Math.abs(nz) > 76) continue;
      const h = this.terrain.heightAt(nx, nz);
      if (h < this.terrain.waterLevel - 0.05) pool.push([nx, nz]);
    }
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  };
  World.prototype._landNeighbor = function (cx, cz) {
    if (!this.terrain) return null;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const pool = [];
    for (let i = 0; i < 4; i++) {
      const nx = cx + dirs[i][0], nz = cz + dirs[i][1];
      const h = this.terrain.heightAt(nx, nz);
      if (h >= 0.5 && h <= 3.0) pool.push([nx, nz]);
    }
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  };
  // 移除一只棉绵（被钓鱼老头钓起时调用）
  World.prototype.removeMianmian = function (entry) {
    const i = this.mianmians.indexOf(entry);
    if (i < 0) return false;
    if (entry.group && entry.group.parent) entry.group.parent.remove(entry.group);
    this.mianmians.splice(i, 1);
    if (this.mianmian === entry.group) {
      this.mianmian = this.mianmians.length ? this.mianmians[0].group : null;
      this.mianState = this.mianmians.length ? this.mianmians[0].state : null;
    }
    return true;
  };

  World.prototype._updateMianmians = function (dt) {
    const M = global.MCMianmian;
    for (let i = 0; i < this.mianmians.length; i++) {
      const entry = this.mianmians[i];
      const st = entry.state, g = entry.group, u = g.userData.mianmian;
      if (dt > 0) {
        if (st.hitCd > 0) st.hitCd = Math.max(0, st.hitCd - dt);
        if (st.mode === 'idle') {
          st.idle -= dt;
          if (u) u.air = 0;
          g.position.set(st.cx, this.cellWalkY(st.cx, st.cz), st.cz);
          if (entry.rec) { entry.rec.x = st.cx; entry.rec.z = st.cz; }
          if (st.idle <= 0) {
            // v0.8：偶尔跳进旁边的河里戏水（之后有概率被钓鱼老头钓起）
            const water = Math.random() < 0.16 ? this._waterNeighbor(st.cx, st.cz) : null;
            if (water) {
              st.lastX = st.cx; st.lastZ = st.cz;
              st.mode = 'swim';
              st.path = [];
              st.segFrom = [st.cx, st.cz];
              st.segTo = water;
              st.segT = 0;
              st.swimT = 0;
              st.swimUntil = 5 + Math.random() * 4;
              if (u) { u.mode = 'swim'; u.air = 0; }
            } else {
              const set = this._walkSet();
              const nbrs = this._walkNeighbors(set, st.cx, st.cz);
              if (nbrs.length) {
                const path = [];
                let cx = st.cx, cz = st.cz, lx = st.lastX, lz = st.lastZ;
                const steps = 1 + Math.floor(Math.random() * 3);
                for (let k = 0; k < steps; k++) {
                  const ns = this._walkNeighbors(set, cx, cz).filter(function (n) { return !(n[0] === lx && n[1] === lz); });
                  const pool = ns.length ? ns : this._walkNeighbors(set, cx, cz);
                  if (!pool.length) break;
                  const pick = pool[Math.floor(Math.random() * pool.length)];
                  path.push(pick);
                  lx = cx; lz = cz; cx = pick[0]; cz = pick[1];
                }
                if (path.length) {
                  st.lastX = st.cx; st.lastZ = st.cz;
                  st.mode = 'hop';
                  st.path = path;
                  st.segFrom = [st.cx, st.cz];
                  st.segTo = st.path.shift();
                  st.segT = 0;
                  if (u) u.mode = 'hop';
                } else st.idle = 8 + Math.random() * 10;
              } else {
                // 附近没有可走的路格：继续趴着，过一会儿再张望
                st.idle = 8 + Math.random() * 10;
              }
            }
          }
        } else if (st.mode === 'swim' && st.segT >= 1 && (!st.path || !st.path.length)) {
          // 在水里漂浮：等 swimT 计时结束，有概率被钓鱼老头钓起，否则游回岸边
          st.swimT = (st.swimT || 0) + dt;
          const bob = Math.sin((u ? u.phase : 0) * 2) * 0.05;
          g.position.set(st.cx, this.terrain.waterLevel + 0.08 + bob, st.cz);
          if (u) { u.air = 0; u.mode = 'swim'; }
          if (st.swimT >= (st.swimUntil || 6)) {
            if (this.onMianmianCaught && Math.random() < 0.45) {
              this.onMianmianCaught(entry);
              this.removeMianmian(entry);
              return;
            }
            const land = this._landNeighbor(st.cx, st.cz);
            if (land) {
              st.mode = 'hop';
              st.segFrom = [st.cx, st.cz];
              st.segTo = land;
              st.path = [];
              st.segT = 0;
              if (u) u.mode = 'hop';
            } else {
              st.mode = 'idle';
              st.idle = 6 + Math.random() * 6;
              if (u) { u.mode = 'idle'; u.air = 0; }
            }
          }
        } else {
          const fleeing = st.mode === 'flee';
          const swimming = st.mode === 'swim';
          st.segT += dt * (swimming ? 1.6 : (fleeing ? 3.2 : st.speed));
          const t = Math.min(1, st.segT);
          const a = st.segFrom, b = st.segTo;
          if (!a || !b) {
            st.mode = 'idle'; st.idle = 6 + Math.random() * 6;
            if (u) { u.mode = 'idle'; u.air = 0; }
          } else {
            const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
            const y0 = this.cellWalkY(a[0], a[1]), y1 = this.cellWalkY(b[0], b[1]);
            const bounce = Math.abs(Math.sin(t * Math.PI));
            if (swimming) {
              // 跳入/游动时露出水面
              const wy = this.terrain.waterLevel + 0.08;
              const sy0 = Math.max(y0, wy), sy1 = Math.max(y1, wy);
              g.position.set(x, sy0 + (sy1 - sy0) * t + bounce * 0.3, z);
              if (u) u.air = bounce * 0.5;
            } else {
              g.position.set(x, y0 + (y1 - y0) * t + bounce * (fleeing ? 0.42 : 0.32), z);
              if (u) u.air = bounce;
            }
            if (a[0] !== b[0] || a[1] !== b[1]) g.rotation.y = Math.atan2(b[0] - a[0], b[1] - a[1]);
            if (t >= 1) {
              st.cx = b[0]; st.cz = b[1];
              if (entry.rec) { entry.rec.x = st.cx; entry.rec.z = st.cz; }
              if (st.path.length) {
                st.segFrom = [st.cx, st.cz];
                st.segTo = st.path.shift();
                st.segT = 0;
              } else if (swimming) {
                // 留在水里漂浮，交由上面的 swim 分支处理
                st.segT = 1;
              } else {
                st.mode = 'idle';
                st.idle = fleeing ? (4 + Math.random() * 5) : (9 + Math.random() * 11);
                if (u) { u.mode = 'idle'; u.air = 0; }
                g.position.set(st.cx, this.cellWalkY(st.cx, st.cz), st.cz);
              }
            }
          }
        }
      }
      if (M) M.animate(g, dt);
    }
  };

  /* ---------- 施工脚手架 ---------- */
  World.prototype._constructionMesh = function (rec) {
    const B = global.MCBuildings;
    const g = new T.Group();
    const w = Math.min(rec.w, 9), d = Math.min(rec.d, 9);
    [[-w/2, -d/2], [w/2, -d/2], [-w/2, d/2], [w/2, d/2], [0, -d/2], [0, d/2], [-w/2, 0], [w/2, 0]].forEach(function (p) {
      g.add(B.box(0.14, 3.6, 0.14, B.colors.wood, p[0], 1.8, p[1]));
    });
    g.add(B.box(w + 0.3, 0.12, 0.14, B.colors.wood, 0, 3.5, -d / 2));
    g.add(B.box(w + 0.3, 0.12, 0.14, B.colors.wood, 0, 3.5, d / 2));
    g.add(B.box(0.14, 0.12, d + 0.3, B.colors.wood, -w / 2, 3.5, 0));
    g.add(B.box(0.14, 0.12, d + 0.3, B.colors.wood, w / 2, 3.5, 0));
    const sign = new T.Mesh(new T.PlaneGeometry(2.4, 0.55), new T.MeshBasicMaterial({ color: 0x5a2a1a, side: T.DoubleSide }));
    sign.position.set(0, 2.6, d / 2 + 0.1); g.add(sign);
    B.plaque(g, '营造中', 2.1, 0.5, 0, 2.6, d / 2 + 0.13, { wood: false, fs: 52 });
    const bar = new T.Mesh(new T.PlaneGeometry(2.4, 0.16), new T.MeshBasicMaterial({ color: 0xffe08a, side: T.DoubleSide }));
    bar.position.set(0, 2.15, d / 2 + 0.12); g.add(bar);
    g.userData.progressBar = bar;
    return g;
  };
  World.prototype.updateConstruction = function (rec) {
    const entry = this.buildingMeshes.find(function (e) { return e.rec === rec; });
    if (!entry || !entry.mesh || !entry.mesh.userData.progressBar) return;
    const def = global.MCBuildings.get(rec.type);
    const ratio = def && def.buildTime ? 1 - (rec.buildLeft || 0) / def.buildTime : 1;
    const bar = entry.mesh.userData.progressBar;
    bar.scale.x = Math.max(0.01, Math.min(1, ratio));
    bar.position.x = -1.2 * (1 - bar.scale.x);
  };
  World.prototype.refreshBuilding = function (rec) {
    this.removeBuildingMesh(rec);
    this.addBuildingMesh(rec);
    this.syncPlayerPortals();
  };

  /* ---------- 建筑 ---------- */
  World.prototype.addBuildingMesh = function (rec) {
    const B = global.MCBuildings;
    const def = B.get(rec.type);
    if (!def) return null;
    const defWonder = def && def.wonder;
    // 自建传送门由 syncPlayerPortals 生成牌坊+光环，这里避免重复建模
    const g = rec.type === 'portal' ? new T.Group()
      : (defWonder && (rec.done === false || (rec.done === undefined && rec.buildLeft > 0)))
        ? this._constructionMesh(rec) : B.build(rec.type, { level: rec.level || 1 });
    const y = this.terrain.heightAt(rec.cx, rec.cz);
    g.position.set(rec.cx, y, rec.cz);
    g.rotation.y = rec.rot || 0;
    // 地基裙边：遮住地形起伏造成的缝隙
    const fw = (rec.rot && Math.abs(Math.sin(rec.rot)) > 0.5) ? rec.d : rec.w;
    const fd = (rec.rot && Math.abs(Math.sin(rec.rot)) > 0.5) ? rec.w : rec.d;
    const found = B.tbox(def.w + 0.1, 1.8, def.d + 0.1, 'stone_bricks', 0, -0.9, 0, { tile: 1.0 });
    found.castShadow = false;
    g.add(found);
    g.userData.rec = rec;
    g.userData.kind = 'building';
    this.mapGroup.add(g);
    const entry = { rec: rec, mesh: g };
    this.buildingMeshes.push(entry);
    if (rec.type === 'portal' && rec.to) this.syncPlayerPortals();
    // 收集可旋转部件（磨坊水车）
    g.traverse(function (o) {
      if (o.userData && o.userData.spin) this.spinners.push({ obj: o, speed: o.userData.spin });
    }.bind(this));
    return entry;
  };

  World.prototype.removeBuildingMesh = function (rec) {
    for (let i = 0; i < this.buildingMeshes.length; i++) {
      const e = this.buildingMeshes[i];
      if (e.rec === rec) {
        const gone = [];
        e.mesh.traverse(function (o) { if (o.userData && o.userData.spin) gone.push(o); });
        if (gone.length) this.spinners = this.spinners.filter(function (s) { return gone.indexOf(s.obj) < 0; });
        if (e.mesh.parent) e.mesh.parent.remove(e.mesh);
        e.mesh.traverse(function (o) { if (o.geometry) o.geometry.dispose(); });
        this.buildingMeshes.splice(i, 1);
        if (rec.type === 'portal') this.syncPlayerPortals();
        return true;
      }
    }
    return false;
  };

  /* ---------- 预放置幽灵 ---------- */
  World.prototype.setGhost = function (type, rot) {
    const B = global.MCBuildings;
    const X = global.MCTex;
    this._clearGhost();
    this.ghost.type = type || null;
    this.ghost.rot = rot || 0;
    if (!type) { this.ghostGroup.visible = false; return; }
    if (type === 'mianmian') {
      // 棉绵预览：地面上的圆环标记
      this.ghost.def = { id: 'mianmian', name: '棉绵', tile: false, creature: true };
      const mat = new T.MeshBasicMaterial({ color: 0x4fd18b, transparent: true, opacity: 0.65, depthWrite: false, side: T.DoubleSide });
      this.ghost.mats.push(mat);
      const ring = new T.Mesh(new T.RingGeometry(0.5, 0.68, 28), mat);
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.08;
      this.ghostGroup.add(ring);
      this.ghost.outlineMat = null; this.ghost.edgeMat = null;
      this.ghostGroup.visible = false;
      return;
    }
    const def = B.get(type);
    if (!def) { this.ghostGroup.visible = false; return; }
    this.ghost.def = def;
    this.ghostGroup.rotation.y = 0;

    if (def.tile) {
      // 道路 / 桥：地面格高亮 + 预览
      const col = 0x4fd18b;
      const mat = new T.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.55, depthWrite: false });
      this.ghost.mats.push(mat);
      if (type === 'bridge') {
        const deck = new T.Mesh(new T.BoxGeometry(1.02, 0.12, 1.02), mat);
        deck.position.y = 0.93; this.ghostGroup.add(deck);
        const m2 = new T.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.3, depthWrite: false });
        this.ghost.mats.push(m2);
        const body = new T.Mesh(new T.BoxGeometry(0.9, 0.9, 0.9), m2);
        body.position.y = 0.45; this.ghostGroup.add(body);
      } else {
        const plane = new T.Mesh(new T.PlaneGeometry(1.0, 1.0), mat);
        plane.rotation.x = -Math.PI / 2; plane.position.y = 0.09;
        this.ghostGroup.add(plane);
      }
      this.ghost.mesh = null;
    } else {
      const g = B.build(type);
      const mats = [];
      g.traverse(function (o) {
        if (o.isMesh) {
          const m = o.material.clone();
          m.transparent = true; m.opacity = 0.6; m.depthWrite = false;
          o.material = m; o.castShadow = false;
          mats.push(m);
        }
      });
      this.ghostGroup.add(g);
      this.ghost.mesh = g;
      this.ghost.mats = mats;
      // 占地范围高亮
      const w = def.w, d = def.d;
      const outlineMat = new T.MeshBasicMaterial({ color: 0x4fd18b, transparent: true, opacity: 0.3, depthWrite: false, side: T.DoubleSide });
      this.ghost.mats.push(outlineMat);
      const plane = new T.Mesh(new T.PlaneGeometry(w, d), outlineMat);
      plane.rotation.x = -Math.PI / 2; plane.position.y = 0.07;
      this.ghostGroup.add(plane);
      const edgeMat = new T.LineBasicMaterial({ color: 0x9dffc4 });
      this.ghost.mats.push(edgeMat);
      const edges = new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry(w, 0.08, d)), edgeMat);
      edges.position.y = 0.1;
      this.ghostGroup.add(edges);
      this.ghost.edgeMat = edgeMat;
      this.ghost.outlineMat = outlineMat;
    }
    this.ghostGroup.visible = false;
  };

  World.prototype._clearGhost = function () {
    const geos = new Set();
    this.ghostGroup.traverse(function (o) { if (o.geometry) geos.add(o.geometry); });
    geos.forEach(function (g) { try { g.dispose(); } catch (e) {} });
    while (this.ghostGroup.children.length) this.ghostGroup.remove(this.ghostGroup.children[0]);
    this.ghost.mats.forEach(function (m) { try { m.dispose(); } catch (e) {} });
    this.ghost.mats = [];
    this.ghost.mesh = null; this.ghost.plane = null; this.ghost.box = null;
  };

  // state: {show, valid, connected, x, z}
  World.prototype.updateGhost = function (st) {
    if (!this.ghost.type || !st || !st.show) { this.ghostGroup.visible = false; return; }
    const def = this.ghost.def;
    const col = !st.valid ? 0xff4d4d : (st.connected === false ? 0xffb347 : 0x4fd18b);
    const colHex = col;
    this.ghostGroup.visible = true;
    this.ghostGroup.position.set(st.x, st.y != null ? st.y : 0, st.z);
    this.ghostGroup.rotation.y = def.tile ? 0 : (this.ghost.rot || 0);
    if (def.creature) {
      this.ghostGroup.rotation.y = 0;
      this.ghost.mats.forEach(function (m) { m.color.setHex(colHex); });
      return;
    }
    if (def.tile) {
      this.ghostGroup.rotation.y = 0;
      this.ghost.mats.forEach(function (m) { m.color.setHex(colHex); });
    } else {
      if (this.ghost.outlineMat) this.ghost.outlineMat.color.setHex(colHex);
      if (this.ghost.edgeMat) this.ghost.edgeMat.color.setHex(st.valid && st.connected !== false ? 0x9dffc4 : 0xffb0a0);
    }
  };

  World.prototype.hideGhost = function () { this.ghostGroup.visible = false; };

  // 拆除工具悬停高亮（红色框）
  World.prototype.showRemoveMarker = function (hit) {
    this._clearGhost();
    this.ghost.type = null;
    let w = 1, h = 0.3, d = 1, x = 0, y = 0, z = 0;
    if (hit.kind === 'building') {
      const rec = hit.rec;
      w = rec.w; d = rec.d; x = rec.x; z = rec.z;
      y = this.terrain.heightAt(x, z) + 1.4; h = 2.8;
    } else if (hit.kind === 'road') {
      x = hit.cx; z = hit.cz; y = this.terrain.heightAt(x, z) + 0.15; h = 0.25;
    } else {
      x = hit.cx; z = hit.cz; y = 1.0; h = 0.8;
    }
    const mat = new T.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.4, depthWrite: false });
    this.ghost.mats.push(mat);
    const box = new T.Mesh(new T.BoxGeometry(w + 0.1, h, d + 0.1), mat);
    this.ghostGroup.add(box);
    const em = new T.LineBasicMaterial({ color: 0xff8a80 });
    this.ghost.mats.push(em);
    const edges = new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry(w + 0.12, h + 0.02, d + 0.12)), em);
    this.ghostGroup.add(edges);
    this.ghostGroup.visible = true;
    this.ghostGroup.rotation.y = 0;
    this.ghostGroup.position.set(x, y, z);
  };

  /* ---------- 射线检测 ---------- */
  World.prototype.raycastGround = function (raycaster) {
    if (!this.terrainMesh) return null;
    const hits = raycaster.intersectObject(this.terrainMesh, false);
    if (!hits.length) return null;
    return { x: hits[0].point.x, z: hits[0].point.z, y: hits[0].point.y };
  };

  World.prototype.raycastPortal = function (raycaster) {
    if (!this.portalHits.length) return null;
    const hits = raycaster.intersectObjects(this.portalHits, false);
    if (!hits.length) return null;
    return hits[0].object.userData.portal;
  };

  // 拆除工具：返回命中的建筑/道路/桥梁
  World.prototype.raycastRemovable = function (raycaster) {
    const list = [];
    this.buildingMeshes.forEach(function (e) { list.push(e.mesh); });
    // 自建传送门的牌坊不在 buildingMeshes 的可视网格里，单独加进来才能被拆除
    this.portals.forEach(function (p) { if (p.userPortal && p.userPortal.built) list.push(p); });
    this.roads.forEach(function (r) { list.push(r.mesh); });
    this.bridges.forEach(function (b) { list.push(b.group); });
    const hits = raycaster.intersectObjects(list, true);
    for (let i = 0; i < hits.length; i++) {
      let o = hits[i].object;
      while (o) {
        if (o.userData && o.userData.kind === 'building' && o.userData.rec) {
          return { kind: 'building', rec: o.userData.rec, mesh: o, point: hits[i].point };
        }
        if (o.userData && o.userData.kind === 'road') {
          return { kind: 'road', cx: o.userData.cx, cz: o.userData.cz, mesh: o, point: hits[i].point };
        }
        if (o.userData && o.userData.kind === 'bridge') {
          return { kind: 'bridge', cx: o.userData.cx, cz: o.userData.cz, group: o, point: hits[i].point };
        }
        o = o.parent;
      }
    }
    return null;
  };

  /* ---------- 每帧更新 ---------- */
  World.prototype.update = function (dt) {
    const self = this;
    this.portals.forEach(function (p) {
      const unlocked = self.unlockedGetter ? self.unlockedGetter(p.userPortal.def.to) : true;
      global.MCPortal.animate(p, dt, unlocked);
    });
    if (this.waterTex) {
      this.waterTex.offset.x = (this.waterTex.offset.x + dt * 0.025) % 1;
      this.waterTex.offset.y = (this.waterTex.offset.y + dt * 0.01) % 1;
    }
    this.spinners.forEach(function (s) { s.obj.rotation.z += dt * s.speed; });
    this.npc.update(dt);
    this._updateMianmians(dt);
    if (dt > 0 && this.puffs.length) {
      for (let i = this.puffs.length - 1; i >= 0; i--) {
        const p = this.puffs[i];
        p.life -= dt;
        if (p.life <= 0) {
          if (p.mesh.parent) p.mesh.parent.remove(p.mesh);
          this.puffs.splice(i, 1);
          continue;
        }
        p.vy -= 3.2 * dt;
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        const s = Math.max(0.05, p.life / p.max);
        p.mesh.scale.set(s, s, s);
      }
    }
  };

  World.prototype.render = function () {
    if (this.renderer) this.renderer.render(this.scene, this.camera);
  };

  global.MCWorld = World;
})(window);
