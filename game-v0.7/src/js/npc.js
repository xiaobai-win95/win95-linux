/* 镇民 NPC：只在已铺设的道路与桥梁上行走（不是玩家角色） */
(function (global) {
  'use strict';
  const T = global.THREE;

  function NPCManager(world) {
    this.world = world;
    this.npcs = [];
    this.target = 0;
    this.roadSet = new Set();
    this.roadList = [];
    this.portals = [];
    this.onPortal = null;
    this.speedScale = 1;
  }

  NPCManager.prototype.setRoadGraph = function (roadSet, roadList) {
    this.roadSet = roadSet;
    this.roadList = roadList || [];
  };

  NPCManager.prototype.setPopulation = function (pop) {
    // 每 2 人口左右出现一位镇民，最多 26 位
    this.target = Math.min(26, Math.max(0, Math.floor(pop * 0.6)));
  };
  NPCManager.prototype.setPortals = function (portals, onPortal) {
    this.portals = portals || [];
    this.onPortal = onPortal || null;
  };
  NPCManager.prototype.remove = function (npc) {
    const i = this.npcs.indexOf(npc);
    if (i >= 0) this._removeAt(i);
  };

  NPCManager.prototype._key = function (cx, cz) { return cx + ',' + cz; };

  NPCManager.prototype._neighbors = function (cx, cz) {
    const out = [];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let i = 0; i < 4; i++) {
      const nx = cx + dirs[i][0], nz = cz + dirs[i][1];
      if (this.roadSet.has(nx + ',' + nz)) out.push([nx, nz]);
    }
    return out;
  };

  NPCManager.prototype._spawn = function () {
    if (!this.roadList.length) return false;
    // 随机挑一个至少有邻居的路格
    let start = null;
    for (let tries = 0; tries < 12; tries++) {
      const c = this.roadList[Math.floor(Math.random() * this.roadList.length)];
      if (this._neighbors(c[0], c[1]).length > 0) { start = c; break; }
    }
    if (!start) return false;
    const mesh = global.MCCharacter.make({});
    mesh.scale.setScalar(0.92);
    this.world.mapGroup.add(mesh);
    const npc = {
      mesh: mesh, cx: start[0], cz: start[1], tx: start[0], tz: start[1], t: 1,
      speed: (1.15 + Math.random() * 0.55), idle: Math.random() * 1.5, moving: false,
      px: 0, pz: 0, py: 0
    };
    this._place(npc, 0);
    this._chooseNext(npc);
    this.npcs.push(npc);
    return true;
  };

  NPCManager.prototype._place = function (npc, dt) {
    const w = this.world;
    const ax = npc.cx, az = npc.cz, bx = npc.tx, bz = npc.tz;
    const t = Math.min(1, npc.t);
    const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
    const y0 = w.cellWalkY(ax, az), y1 = w.cellWalkY(bx, bz);
    npc.px = x; npc.pz = z; npc.py = y0 + (y1 - y0) * t;
    npc.mesh.position.set(x, npc.py, z);
    if (ax !== bx || az !== bz) {
      const ang = Math.atan2(bx - ax, bz - az);
      npc.mesh.rotation.y = ang;
    }
  };

  NPCManager.prototype._chooseNext = function (npc) {
    const nbrs = this._neighbors(npc.cx, npc.cz);
    if (!nbrs.length) { npc.moving = false; return; }
    npc.trail = npc.trail || [];
    // 避免原路折返，但不强制直行：给每个候选随机权重，久未走过的路更有吸引力
    const self = this;
    let cands = nbrs.filter(n => !(n[0] === npc.tx && n[1] === npc.tz));
    if (!cands.length) cands = nbrs;
    let best = null, bestScore = -1e9;
    cands.forEach(function (c) {
      const key = c[0] + ',' + c[1];
      const last = npc.trail.lastIndexOf(key);
      let score = Math.random() * 2.2;
      if (last >= 0) score -= 1.5 / (npc.trail.length - last);
      if (npc.goal) score -= (Math.abs(c[0] - npc.goal[0]) + Math.abs(c[1] - npc.goal[1])) * 0.22;
      if (score > bestScore) { bestScore = score; best = c; }
    });
    // 偶尔设立一个随机目的地，走出「来回走」的观感
    if ((!npc.goal || (npc.cx === npc.goal[0] && npc.cz === npc.goal[1])) && this.roadList.length && Math.random() < 0.75) {
      const g = this.roadList[Math.floor(Math.random() * this.roadList.length)];
      npc.goal = [g[0], g[1]];
    }
    npc.tx = best[0]; npc.tz = best[1]; npc.t = 0; npc.moving = true;
    npc.trail.push(npc.cx + ',' + npc.cz);
    if (npc.trail.length > 14) npc.trail.shift();
    // 路过传送门时有机会穿行
    if (this.portals.length && this.onPortal && Math.random() < 0.06) {
      for (let i = 0; i < this.portals.length; i++) {
        const p = this.portals[i];
        if (!p.userPortal) continue;
        if (Math.abs(p.userPortal.def.x - best[0]) <= 1.2 && Math.abs(p.userPortal.def.z - best[1]) <= 1.2) {
          const npcRef = npc, portalRef = p;
          setTimeout(function () { self.onPortal && self.onPortal(npcRef, portalRef); }, 350);
          break;
        }
      }
    }
  };

  NPCManager.prototype._removeAt = function (i) {
    const npc = this.npcs[i];
    if (npc.mesh && npc.mesh.parent) npc.mesh.parent.remove(npc.mesh);
    this.npcs.splice(i, 1);
  };

  NPCManager.prototype.update = function (dt) {
    // 增删到目标人数
    if (this.npcs.length < this.target && this.roadList.length) {
      this._spawn();
    }
    while (this.npcs.length > this.target) this._removeAt(this.npcs.length - 1);

    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const npc = this.npcs[i];
      // 脚下的格子被拆掉了：走完这一步后离开
      if (npc.t >= 1 && !this.roadSet.has(npc.cx + ',' + npc.cz)) {
        this._removeAt(i);
        continue;
      }
      if (!npc.moving) {
        npc.idle -= dt;
        global.MCCharacter.animate(npc.mesh, dt, false);
        if (npc.idle <= 0) this._chooseNext(npc);
        continue;
      }
      // 目标格被拆：取消这一步，原地重选
      if (!this.roadSet.has(npc.tx + ',' + npc.tz)) {
        npc.tx = npc.cx; npc.tz = npc.cz; npc.t = 1; npc.moving = false; npc.idle = 0.2;
        global.MCCharacter.animate(npc.mesh, dt, false);
        this._place(npc, dt);
        continue;
      }
      npc.t += dt * npc.speed;
      if (npc.t >= 1) {
        npc.cx = npc.tx; npc.cz = npc.tz; npc.t = 1;
        this._place(npc, dt);
        this._chooseNext(npc);
        if (!npc.moving) npc.idle = 0.3 + Math.random() * 1.5;
      } else {
        this._place(npc, dt);
      }
      global.MCCharacter.animate(npc.mesh, dt, npc.moving);
    }
  };

  NPCManager.prototype.clear = function () {
    while (this.npcs.length) this._removeAt(this.npcs.length - 1);
  };

  global.MCNPC = NPCManager;
})(window);
