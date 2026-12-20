/* 案件：苦力怕潜入、苦力怕铲除者、爆炸惨案与其他城镇案件 */
(function (global) {
  'use strict';
  const T = global.THREE;
  const U = global.MCU;

  function makeCreeper() {
    const g = new T.Group();
    const green = new T.MeshLambertMaterial({ color: 0x5a9c4a });
    const dark = new T.MeshLambertMaterial({ color: 0x2f5d2a });
    const face = new T.MeshBasicMaterial({ color: 0x121a10 });
    const body = new T.Mesh(new T.BoxGeometry(0.62, 0.78, 0.38), green); body.position.y = 0.62; g.add(body);
    const head = new T.Mesh(new T.BoxGeometry(0.56, 0.55, 0.52), green); head.position.y = 1.29; g.add(head);
    // 苦力怕的脸
    [-0.14, 0.14].forEach(function (x) {
      const e = new T.Mesh(new T.PlaneGeometry(0.11, 0.13), face);
      e.position.set(x, 1.36, 0.265); g.add(e);
    });
    const mouth = new T.Mesh(new T.PlaneGeometry(0.25, 0.22), face);
    mouth.position.set(0, 1.12, 0.267); g.add(mouth);
    const nose = new T.Mesh(new T.PlaneGeometry(0.09, 0.11), face);
    nose.position.set(0, 1.2, 0.27); g.add(nose);
    // 四只小脚
    [[-0.18, -0.12], [0.18, -0.12], [-0.18, 0.12], [0.18, 0.12]].forEach(function (p) {
      const leg = new T.Mesh(new T.BoxGeometry(0.19, 0.24, 0.2), dark);
      leg.position.set(p[0], 0.13, p[1]); g.add(leg);
    });
    g.userData.creeper = true;
    g.traverse(function (o) { if (o.isMesh) { o.castShadow = true; } });
    return g;
  }

  function makeExterminator() {
    const g = new T.Group();
    const cloth = new T.MeshLambertMaterial({ color: 0x2f6fa8 });
    const skin = new T.MeshLambertMaterial({ color: 0xe7bd8e });
    const g1 = new T.Mesh(new T.CylinderGeometry(0.23, 0.3, 0.72, 8), cloth); g1.position.y = 0.55; g.add(g1);
    const h = new T.Mesh(new T.SphereGeometry(0.22, 9, 7), skin); h.position.y = 1.08; g.add(h);
    const hat = new T.Mesh(new T.ConeGeometry(0.34, 0.2, 10), new T.MeshLambertMaterial({ color: 0x1d4b78 }));
    hat.position.y = 1.28; g.add(hat);
    // 捕叉
    const pole = new T.Mesh(new T.CylinderGeometry(0.035, 0.035, 1.25, 6), new T.MeshLambertMaterial({ color: 0x7a5230 }));
    pole.position.set(0.34, 0.78, 0); pole.rotation.z = -0.25; g.add(pole);
    const fork = new T.Mesh(new T.TorusGeometry(0.14, 0.03, 6, 12, Math.PI), new T.MeshLambertMaterial({ color: 0x9a9282 }));
    fork.position.set(0.5, 1.38, 0); g.add(fork);
    g.traverse(function (o) { if (o.isMesh) o.castShadow = true; });
    return g;
  }

  function Cases(game) {
    this.game = game;
    this.creepers = [];
    this.defenders = [];
    this.records = [];
    this.timer = U.rand(50, 90);
    this.count = 0;
    this.nextId = 1;
  }

  Cases.prototype.spawn = function () {
    const g = this.game, d = g.mapData(g.currentMapId);
    if (!d.roads.length) return false;
    // 在远离市中心的路格出现
    let cell = d.roads[Math.floor(Math.random() * d.roads.length)];
    for (let i = 0; i < 8; i++) {
      const c = d.roads[Math.floor(Math.random() * d.roads.length)];
      if (Math.hypot(c[0], c[1]) > Math.hypot(cell[0], cell[1])) cell = c;
    }
    const mesh = makeCreeper();
    const y = g.world.cellWalkY(cell[0], cell[1]);
    mesh.position.set(cell[0], y, cell[1]);
    g.world.mapGroup.add(mesh);
    const caseId = 'C' + (this.nextId++);
    const c = { id: caseId, mesh: mesh, cx: cell[0], cz: cell[1], tx: cell[0], tz: cell[1], t: 1, speed: 0.85, hit: false, def: null, born: Date.now() };
    this.creepers.push(c);
    this.records.unshift({ id: caseId, kind: 'creeper', title: '苦力怕潜入', text: '街坊报称有苦力怕在道路上游荡，恐伤民居。', status: 'pending', at: Date.now() });
    g.log('【案件 ' + caseId + '】有苦力怕出现在道路上！可派苦力怕铲除者', 'warn');
    U.toast('案件：苦力怕潜入', 'warn');
    if (g.ui) g.ui.renderCases();
    return true;
  };

  Cases.prototype.dispatch = function (caseId) {
    const g = this.game, c = this.creepers.find(function (x) { return x.id === caseId; });
    if (!c) return false;
    if (g.silver < 100) { U.toast('派遣铲除者需 100 两', 'warn'); return false; }
    g.silver -= 100;
    const mesh = makeExterminator();
    const cell = g.mapData(g.currentMapId).roads[0] || [c.cx, c.cz];
    mesh.position.set(cell[0], g.world.cellWalkY(cell[0], cell[1]), cell[1]);
    g.world.mapGroup.add(mesh);
    const d = { id: caseId, mesh: mesh, cx: cell[0], cz: cell[1], tx: cell[0], tz: cell[1], t: 1, speed: 1.4 };
    this.defenders.push(d); c.def = d;
    const rec = this.records.find(function (r) { return r.id === caseId; });
    if (rec) rec.status = 'acting';
    g.log('【案件 ' + caseId + '】派出苦力怕铲除者，花费 100 两', 'info');
    if (g.ui) { g.ui.updateStats(); g.ui.renderCases(); }
    return true;
  };

  Cases.prototype._nearestHouse = function (c) {
    const d = this.game.mapData(this.game.currentMapId);
    let best = null, bd = 1e9;
    d.buildings.forEach(function (b) {
      if (b.type !== 'house' && b.type !== 'clothier' && b.type !== 'theater') return;
      const dist = Math.hypot(b.cx - c.cx, b.cz - c.cz);
      if (dist < bd) { bd = dist; best = b; }
    });
    return best;
  };

  Cases.prototype._explode = function (c) {
    const g = this.game, house = this._nearestHouse(c);
    const d = g.mapData(g.currentMapId);
    let blownName = '';
    if (house) {
      const idx = d.buildings.indexOf(house);
      if (idx >= 0) d.buildings.splice(idx, 1);
      g.world.removeBuildingMesh(house);
      g.invalidateIndex(g.currentMapId);
      g.recomputeConnectivity(g.currentMapId, false);
      const hdef = global.MCBuildings.get(house.type);
      blownName = hdef ? hdef.name : '民居';
      g.log('【案件 ' + c.id + '】苦力怕到达小屋，屋里小人开门——轰！「' + blownName + '」被炸毁', 'warn');
    } else {
      g.log('【案件 ' + c.id + '】苦力怕在空巷中爆炸，所幸无人受伤', 'warn');
    }
    g.silver = Math.max(0, g.silver - 50);
    const rec = this.records.find(function (r) { return r.id === c.id; });
    if (rec) { rec.status = 'exploded'; rec.text = house ? ('苦力怕在小屋门前爆炸，' + blownName + '被毁。') : '苦力怕在空巷中爆炸。'; }
    this._removeCreeper(c);
    g.checkGameOver();
    if (g.ui) { g.ui.updateStats(); g.ui.renderCases(); }
  };

  Cases.prototype._removeCreeper = function (c) {
    const i = this.creepers.indexOf(c);
    if (i >= 0) this.creepers.splice(i, 1);
    if (c.mesh && c.mesh.parent) c.mesh.parent.remove(c.mesh);
    if (c.def) {
      const j = this.defenders.indexOf(c.def);
      if (j >= 0) this.defenders.splice(j, 1);
      if (c.def.mesh && c.def.mesh.parent) c.def.mesh.parent.remove(c.def.mesh);
    }
  };

  Cases.prototype._step = function (e, dt, target) {
    if (!target) return false;
    const dx = target[0] - e.cx, dz = target[1] - e.cz;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) return true;
    const step = Math.min(1, e.speed * dt / dist);
    e.tx = target[0]; e.tz = target[1]; e.t += 0; // 供界面读取
    const nx = e.cx + dx * step, nz = e.cz + dz * step;
    e.cx = nx; e.cz = nz;
    e.mesh.position.set(nx, this.game.world.cellWalkY(Math.round(nx), Math.round(nz)) + Math.abs(Math.sin(performance.now() / 130)) * 0.06, nz);
    e.mesh.rotation.y = Math.atan2(dx, dz);
    return dist <= e.speed * dt + 0.12;
  };

  Cases.prototype.update = function (dt) {
    const g = this.game;
    if (!g.currentMapId) return;
    this.timer -= dt;
    if (this.timer <= 0 && this.creepers.length < 2) {
      this.timer = U.rand(70, 120);
      if (g.totalPop() > 0) this.spawn();
    }
    const self = this;
    this.creepers.slice().forEach(function (c) {
      const house = self._nearestHouse(c);
      const target = house ? [house.cx, house.cz] : (g.mapData(g.currentMapId).roads[0] || [c.cx, c.cz]);
      const arrived = self._step(c, dt, target);
      if (arrived && house) {
        if (c.def) {
          self._removeCreeper(c);
          const rec = self.records.find(function (r) { return r.id === c.id; });
          if (rec) { rec.status = 'solved'; rec.text = '苦力怕铲除者及时赶到，危机解除。'; }
          g.log('【案件 ' + c.id + '】苦力怕铲除者逮住了苦力怕，化险为夷', 'good');
          U.toast('案件已解决：苦力怕被铲除', 'good');
          if (g.ui) g.ui.renderCases();
        } else {
          self._explode(c);
        }
      }
    });
    this.defenders.slice().forEach(function (d) {
      const c = self.creepers.find(function (x) { return x.id === d.id; });
      if (!c) {
        if (d.mesh && d.mesh.parent) d.mesh.parent.remove(d.mesh);
        self.defenders.splice(self.defenders.indexOf(d), 1);
        return;
      }
      self._step(d, dt, [c.cx, c.cz]);
    });
    // 其他城镇小案件：定期生成，点击“妥善处理”即可结案
    if (Math.random() < dt * 0.006 && this.records.length < 12) {
      const others = [
        ['邻里争执', '两户居民为一株桃树争执不下。', 20],
        ['走失孩童', '有孩童在集市走失，家人四处寻找。', 30],
        ['米铺缺货', '米铺告急，居民口粮恐不继。', 40],
        ['桥栏松动', '镇民报称桥栏松动，恐有跌落之虞。', 25]
      ];
      const o = others[Math.floor(Math.random() * others.length)];
      const id = 'C' + (this.nextId++);
      this.records.unshift({ id: id, title: o[0], text: o[1], status: 'pending', reward: o[2], at: Date.now() });
      g.log('【案件 ' + id + '】' + o[0] + '：' + o[1], 'info');
      if (g.ui) g.ui.renderCases();
    }
  };

  Cases.prototype.resolve = function (caseId) {
    const rec = this.records.find(function (r) { return r.id === caseId; });
    if (!rec || rec.status !== 'pending') return false;
    rec.status = 'solved';
    this.game.silver += rec.reward || 20;
    this.game.log('【案件 ' + rec.id + '】' + rec.title + '已妥善处理，赏银 ' + (rec.reward || 20) + ' 两', 'good');
    U.toast('案件已结：' + rec.title, 'good');
    if (this.game.ui) { this.game.ui.updateStats(); this.game.ui.renderCases(); }
    return true;
  };

  Cases.prototype.clear = function () {
    this.creepers.slice().forEach(function (c) { if (c.mesh && c.mesh.parent) c.mesh.parent.remove(c.mesh); });
    this.defenders.slice().forEach(function (d) { if (d.mesh && d.mesh.parent) d.mesh.parent.remove(d.mesh); });
    this.creepers = []; this.defenders = [];
  };

  global.MCCases = { Class: Cases, makeCreeper: makeCreeper, makeExterminator: makeExterminator };
})(window);
