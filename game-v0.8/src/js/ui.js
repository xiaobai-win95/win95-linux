/* UI 层（v0.8）：HUD、营造分类、目标🎯、居民需求、奇迹、案件、无限存档、税收、交换会、联机（共建/互访）、棉绵、房屋升级、外贸建交、洞穴探险 */
(function (global) {
  'use strict';
  const U = global.MCU;
  const Maps = global.MCMaps;
  const B = global.MCBuildings;
  const Quests = global.MCQuests;
  const Goals = global.MCGoals;
  const Needs = global.MCNeeds;
  const TAXES = [
    { id: 'light', name: '轻税' }, { id: 'mid', name: '中税' }, { id: 'heavy', name: '重税' }
  ];
  const GOODS = { grain: '粮食', wood: '木材', stone: '石料', cloth: '布匹', fish: '鱼干', coal: '煤', iron: '铁', gem: '钻石' };

  // v0.7：字节数转友好大小（用于「打开 Minecraft」）
  function mcSize(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(n >= 100 * 1024 * 1024 ? 0 : 1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }

  function UI(game) {
    this.game = game;
    this.$ = function (id) { return document.getElementById(id); };
    this.bindGeneral();
    this.bindNet();
    this.bindV06();
    this.bindV08();
    this.bindDialogs();
    this.bindMinecraft();
    this.updateCursorHint();
    this.updateVisitBar();
  }

  UI.prototype.bindGeneral = function () {
    const g = this.game, self = this;
    document.querySelectorAll('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () { self.hide(btn.getAttribute('data-close')); });
    });
    this.$('btn-help').addEventListener('click', () => this.show('dlg-help'));
    this.$('btn-about').addEventListener('click', () => this.show('dlg-about'));
    this.$('btn-net').addEventListener('click', () => this.show('dlg-net'));
    this.$('btn-save').addEventListener('click', () => this.openSave());
    if (this.$('btn-diplomacy')) this.$('btn-diplomacy').addEventListener('click', () => this.openDiplomacy());
    if (this.$('btn-cave')) this.$('btn-cave').addEventListener('click', () => this.openCaves());
    this.$('btn-menu').addEventListener('click', () => this.show('dlg-menu'));
    this.$('btn-pause').addEventListener('click', () => g.togglePause());
    this.$('btn-remove').addEventListener('click', () => g.selectTool('remove'));
    const clr = this.$('log-clear');
    if (clr) clr.addEventListener('click', function () { g.logEntries = []; self.renderLogAll(); });
    window.addEventListener('resize', () => g.world.resize());
    // 聊天
    this.$('chat-send').addEventListener('click', () => self.sendChat());
    const ci = this.$('chat-input');
    ci.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') { self.sendChat(); }
      if (e.key === 'Escape') { ci.blur(); }
    });
    // 菜单转发
    if (window.mcDesktop && window.mcDesktop.isElectron && window.mcDesktop.onMenuAbout) {
      window.mcDesktop.onMenuAbout(() => this.show('dlg-about'));
      if (window.mcDesktop.onMenuOpen) window.mcDesktop.onMenuOpen(() => this.show('dlg-menu'));
      if (window.mcDesktop.onMenuPause) window.mcDesktop.onMenuPause(() => g.togglePause());
      if (window.mcDesktop.onMenuOTA) window.mcDesktop.onMenuOTA(() => g.checkOTA(false));
    }
  };

  UI.prototype.sendChat = function () {
    const inp = this.$('chat-input');
    const text = inp.value.trim();
    if (!text) return;
    inp.value = '';
    this.game.sendChat(text);
  };

  UI.prototype.bindNet = function () {
    const g = this.game, self = this;
    const tabs = document.querySelectorAll('#dlg-net .tab');
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        tabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        const which = tab.getAttribute('data-tab');
        self.$('pane-host').style.display = which === 'host' ? '' : 'none';
        self.$('pane-join').style.display = which === 'join' ? '' : 'none';
      });
    });
    this.$('net-start').addEventListener('click', async function () {
      const port = self.$('net-port').value || '44595';
      const bind = self.$('net-bind').value;
      self.netError('');
      if (window.mcDesktop && window.mcDesktop.isElectron) {
        const r = await window.mcDesktop.hostStart(port, bind);
        if (!r.ok) {
          const msg = '开房失败：' + r.error + (String(r.error).indexOf('EADDRINUSE') >= 0 ? '（端口被占用，请更换端口）' : '');
          self.netError(msg); U.toast(msg, 'warn'); return;
        }
        U.toast('房间已开启，端口 ' + r.port, 'good');
        self.$('net-myaddr').innerHTML = r.urls.map(function (u) {
          return '<span class="addrline" title="点击复制" data-addr="' + U.escapeHtml(u.split('  ')[0]) + '">' + U.escapeHtml(u) + '</span>';
        }).join('<br>');
        self.$('net-myaddr').querySelectorAll('.addrline').forEach(function (el) {
          el.addEventListener('click', function () {
            const txt = el.getAttribute('data-addr');
            try { navigator.clipboard.writeText(txt); U.toast('已复制 ' + txt, 'good'); }
            catch (e) { U.toast('复制失败，请手动选择', 'warn'); }
          });
        });
        g.netMode = 'coop';
        g.net.connect('127.0.0.1', r.port, self.$('net-name').value || '房主', true);
        g.log('已开启联机房间，端口 ' + r.port + '，可复制地址给好友', 'good');
        self.renderNetPeers();
      } else {
        const msg = '浏览器预览模式无法开房：请在打包后的应用中开房，或另行启动 node server/server.js';
        self.netError(msg); U.toast(msg, 'warn');
      }
    });
    this.$('net-connect').addEventListener('click', function () {
      const host = self.$('net-host').value.trim();
      const port = self.$('net-port2').value || '44595';
      const name = (self.$('net-name2').value || self.$('net-name').value || '侠客').trim();
      if (!host) { U.toast('请填写主机 IP', 'warn'); return; }
      self.netError('');
      const modeEl = self.$('net-mode');
      g.netMode = modeEl ? modeEl.value : 'coop';
      g.net.connect(host, port, name, false);
      self.hide('dlg-net');
    });
    const visitBtn = this.$('net-visit');
    if (visitBtn) visitBtn.addEventListener('click', function () {
      if (!g.net.connected) { U.toast('请先加入房间', 'warn'); return; }
      g.requestVisit();
    });
    const helpBtn = this.$('net-help');
    if (helpBtn) helpBtn.addEventListener('click', function () {
      if (!g.net.connected) { U.toast('请先加入房间', 'warn'); return; }
      g.requestHelp();
    });
    const stopBtn = this.$('net-stop');
    if (stopBtn) stopBtn.addEventListener('click', function () {
      g.net.disconnect();
      if (window.mcDesktop && window.mcDesktop.isElectron && window.mcDesktop.hostStop) {
        try { window.mcDesktop.hostStop(); } catch (e) {}
      }
      U.toast('已断开联机', 'info');
      self.renderNetPeers();
    });
  };

  // v0.8：联机面板的在线玩家与互访按钮
  UI.prototype.renderNetPeers = function () {
    const g = this.game, self = this;
    const box = this.$('net-peers');
    if (box) {
      box.innerHTML = '';
      if (!g.net.connected) box.appendChild(U.el('div', 'note', '尚未联机'));
      else {
        const ids = Object.keys(g.net.peers || {});
        const names = ids.map(function (id) { return g.net.peers[id].name || '侠客'; });
        box.appendChild(U.el('div', 'note', '在线：' + (g.net.name || '我') + (names.length ? '、' + names.join('、') : '') + '（' + g.net.peersCount() + ' 人）'));
      }
    }
    if (this.$('net-visit')) this.$('net-visit').disabled = !g.net.connected;
    if (this.$('net-help')) this.$('net-help').disabled = !g.net.connected;
  };

  UI.prototype.bindDialogs = function () {
    const self = this, g = this.game;
    this.$('unlock-yes').addEventListener('click', function () {
      const id = self._unlockId;
      self.hide('dlg-unlock');
      if (id) g.tryUnlock(id);
    });
    // 突发任务弹窗
    this.$('quest-accept').addEventListener('click', function () { g.acceptQuest(); });
    this.$('quest-decline').addEventListener('click', function () { g.declineQuest(); });
    // 存档 / 读档
    this.$('save-export').addEventListener('click', function () { g.exportSaveFile(); });
    this.$('save-import-btn').addEventListener('click', function () { self.$('save-import').click(); });
    this.$('save-import').addEventListener('change', function (e) {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = function () { g.importSaveFile(String(reader.result || '')); self.renderSlots(); };
      reader.onerror = function () { U.toast('读取文件失败', 'warn'); };
      reader.readAsText(f);
      e.target.value = '';
    });
  };

  /* ---------- 存档 / 读档（v0.8：无限存档列表，永不覆盖） ---------- */
  UI.prototype.openSave = function () {
    this.renderSlots();
    this.show('dlg-save');
  };
  UI.prototype.fmtStamp = function (ts) {
    const d = new Date(ts || 0);
    const pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  };
  UI.prototype.syncAutoSave = function () {
    const g = this.game;
    const cb = this.$('autosave-toggle');
    if (cb) cb.checked = !!g.autoSaveEnabled;
    const txt = this.$('autosave-state');
    if (txt) txt.textContent = g.autoSaveEnabled ? '自动存档：开（每 3 秒新建一个存档，不覆盖旧存档）' : '自动存档：关（手动存档模式：点「保存」新建存档）';
  };
  UI.prototype.renderSlots = function () {
    const g = this.game, self = this;
    const box = this.$('slotlist');
    if (!box) return;
    this.syncAutoSave();
    box.innerHTML = '';
    const list = g.listSaves();
    const cur = this.$('save-current');
    if (cur) {
      const meta = g.currentSaveId ? g.saveMeta(g.currentSaveId) : null;
      cur.textContent = meta ? ('当前存档：' + meta.name) : '当前：未保存的新游戏';
    }
    const total = this.$('save-count');
    if (total) total.textContent = '共 ' + list.length + ' 个存档';
    if (!list.length) {
      box.appendChild(U.el('div', 'case-empty', '还没有存档：点上方「保存」新建第一个存档，或开启自动存档（每 3 秒自动新建一个存档）'));
      return;
    }
    list.forEach(function (m) {
      const isCur = m.id === g.currentSaveId;
      const item = U.el('div', 'slot-item' + (m.auto ? ' auto' : '') + (isCur ? ' current' : ''));
      const info = U.el('div', 'slot-info');
      info.appendChild(U.el('b', null, (m.auto ? '⏱ ' : '') + m.name + (isCur ? '（当前）' : '')));
      info.appendChild(U.el('small', null, (m.mapName || '江南水乡') + ' · 第 ' + (m.day || 1) + ' 日 · ' + U.fmt(m.silver || 0) + ' 两'));
      info.appendChild(U.el('small', null, '建筑 ' + (m.buildings || 0) + ' · 道路 ' + (m.roads || 0) + ' · 桥 ' + (m.bridges || 0) + ' · 棉绵 ' + (m.mianmians || 0) + ' · 舆图 ' + (m.unlocked || 1) + '/' + Maps.all.length));
      info.appendChild(U.el('small', 'slot-time', self.fmtStamp(m.savedAt)));
      item.appendChild(info);
      const btns = U.el('div', 'slot-btns');
      const bLoad = U.el('button', 'sbtn load', '读取');
      bLoad.addEventListener('click', function () { if (g.loadSave(m.id)) self.renderSlots(); });
      btns.appendChild(bLoad);
      const bCopy = U.el('button', 'sbtn', '复制');
      bCopy.title = '复制为一份新的独立存档（原存档保持不变）';
      bCopy.addEventListener('click', function () { g.duplicateSave(m.id); self.renderSlots(); });
      btns.appendChild(bCopy);
      const bDel = U.el('button', 'sbtn del', '删除');
      bDel.addEventListener('click', function () { g.deleteSave(m.id); self.renderSlots(); });
      btns.appendChild(bDel);
      item.appendChild(btns);
      box.appendChild(item);
    });
  };

  /* ---------- 城中任务 ---------- */
  UI.prototype.showQuestOffer = function (q) {
    const box = this.$('quest-offer');
    if (!box) return;
    box.innerHTML = '<h3 class="q-offer-title kai">' + U.escapeHtml(q.title) + '</h3>' +
      '<p class="q-offer-desc fang">' + U.escapeHtml(q.desc) + '</p>' +
      '<p class="q-offer-line">目标：' + U.escapeHtml(Quests.objectiveText(q)) + ' ' + U.escapeHtml(Quests.progressText(q)) + '</p>' +
      '<p class="q-offer-line">限时：' + q.time + ' 秒 · 赏银：<b>' + q.reward + ' 两</b></p>';
    this.show('dlg-quest');
  };
  UI.prototype.renderQuest = function () {
    const g = this.game, box = this.$('questbox');
    if (!box) return;
    const q = g.activeQuest;
    if (!q) {
      box.innerHTML = '<div class="quest-empty">暂无任务，静候城中消息…<br><small>下一桩委托约 <b id="q-next">' + Math.max(1, Math.ceil(g.questTimer)) + '</b> 秒后到来</small></div>';
      return;
    }
    const pct = Math.max(0, Math.min(100, q.progress / q.need * 100));
    box.innerHTML = '<div class="quest-item">' +
      '<div class="q-title">' + U.escapeHtml(q.title) + '<span class="q-reward">赏 ' + q.reward + ' 两</span></div>' +
      '<div class="q-desc">' + U.escapeHtml(q.desc) + '</div>' +
      '<div class="q-obj"><span id="q-obj-text">' + U.escapeHtml(Quests.objectiveText(q)) + ' ' + U.escapeHtml(Quests.progressText(q)) + '</span></div>' +
      '<div class="q-bar"><i id="q-bar" style="width:' + pct.toFixed(1) + '%"></i></div>' +
      '<div class="q-foot"><span>剩余 <b id="q-remain">' + Math.max(0, Math.ceil(q.remain)) + '</b> 秒</span><button id="q-abandon">放弃</button></div>' +
      '</div>';
    const ab = this.$('q-abandon');
    if (ab) ab.addEventListener('click', function () { g.abandonQuest(); });
  };
  UI.prototype.updateQuestTimer = function () {
    const now = Date.now();
    if (now - (this._qTickAt || 0) < 200) return;
    this._qTickAt = now;
    const g = this.game, q = g.activeQuest;
    if (!q) {
      const nx = this.$('q-next');
      if (nx) nx.textContent = Math.max(1, Math.ceil(g.questTimer));
      return;
    }
    const rem = this.$('q-remain');
    if (rem) rem.textContent = Math.max(0, Math.ceil(q.remain));
    if (q.kind === 'pop' || q.kind === 'income' || q.kind === 'silver') {
      const ot = this.$('q-obj-text');
      if (ot) ot.textContent = Quests.objectiveText(q) + ' ' + Quests.progressText(q);
      const bar = this.$('q-bar');
      if (bar) bar.style.width = Math.max(0, Math.min(100, q.progress / q.need * 100)).toFixed(1) + '%';
    }
  };

  UI.prototype.show = function (id) {
    if (id === 'dlg-menu' && this.syncMianmianLimit) this.syncMianmianLimit();
    if (id === 'dlg-save' && this.renderSlots) this.renderSlots();
    if (id === 'dlg-diplomacy' && this.renderDiplomacy) this.renderDiplomacy();
    if (id === 'dlg-cave' && this.renderCaves) this.renderCaves();
    if (id === 'dlg-net' && this.renderNetPeers) this.renderNetPeers();
    this.$(id).style.display = 'flex';
  };
  UI.prototype.hide = function (id) { this.$(id).style.display = 'none'; };

  UI.prototype.netError = function (text) {
    const box = this.$('net-error');
    if (box) box.textContent = text || '';
  };

  const CATS = [
    { id: 'all', name: '全部' }, { id: 'basic', name: '基础' }, { id: 'life', name: '民生' },
    { id: 'fun', name: '文娱' }, { id: 'wonder', name: '奇迹' }, { id: 'special', name: '特殊' }
  ];
  function catOf(d) {
    if (d.cat) return d.cat;
    if (d.tile) return 'basic';
    if (['farm', 'house', 'clinic', 'bank', 'mill'].indexOf(d.id) >= 0) return 'life';
    if (['pavilion', 'teahouse', 'garden', 'park', 'attic', 'gate'].indexOf(d.id) >= 0) return 'fun';
    return 'basic';
  }
  UI.prototype.buildList = function () {
    const g = this.game, self = this;
    const box = this.$('buildlist');
    const cats = this.$('buildcats');
    if (!box) return;
    if (cats && !cats.children.length) {
      CATS.forEach(function (c) {
        const b = U.el('button', 'catbtn' + (c.id === (self._cat || 'all') ? ' active' : ''), c.name);
        b.addEventListener('click', function () { self._cat = c.id; self.buildList(); });
        cats.appendChild(b);
      });
    } else if (cats) {
      Array.prototype.forEach.call(cats.children, function (b, i) { b.classList.toggle('active', CATS[i].id === (self._cat || 'all')); });
    }
    box.innerHTML = '';
    B.DEFS.forEach(function (d, i) {
      if ((self._cat || 'all') !== 'all' && catOf(d) !== self._cat) return;
      const item = U.el('div', 'bitem' + (g.selected === d.id ? ' sel' : ''));
      const icon = U.el('div', 'bi', d.icon || d.name[0]);
      icon.classList.add('cat-' + catOf(d));
      const txt = U.el('div', 'txt');
      txt.appendChild(U.el('b', null, d.name));
      txt.appendChild(U.el('small', null, d.cost + ' 两 · ' + d.desc));
      item.appendChild(icon); item.appendChild(txt);
      if (d.wonder) item.appendChild(U.el('span', 'btag', d.buildTime + '秒'));
      else if (!d.tile) item.appendChild(U.el('span', 'btag', '需通路'));
      item.title = (d.tile ? '拖动铺设' : '') + (d.silver > 0 ? ' +' + d.silver + '/秒' : '');
      item.addEventListener('click', function () { g.selectTool(d.id); });
      box.appendChild(item);
    });
    // v0.7：棉绵（特殊分类，100 两/只）
    if ((self._cat || 'all') === 'all' || self._cat === 'special') {
      const cost = g.MIANMIAN_COST || 100;
      const limTxt = g.mianmianLimitText ? g.mianmianLimitText() : ('每图至多 ' + (g.MIANMIAN_MAX || 10) + ' 只');
      const item = U.el('div', 'bitem' + (g.selected === 'mianmian' ? ' sel' : ''));
      const icon = U.el('div', 'bi', '绵');
      icon.classList.add('cat-special');
      const txt = U.el('div', 'txt');
      txt.appendChild(U.el('b', null, '棉绵'));
      txt.appendChild(U.el('small', null, cost + ' 两 · ' + limTxt + ' · 点击可拍；1/10 概率是幸运棉绵'));
      item.appendChild(icon); item.appendChild(txt);
      item.appendChild(U.el('span', 'btag', '特殊'));
      item.title = '点击陆地放置；点击棉绵可拍它，受惊会跑还可能掉银两';
      item.addEventListener('click', function () { g.selectTool('mianmian'); });
      box.appendChild(item);
    }
    const rm = this.$('btn-remove');
    if (rm) rm.classList.toggle('sel', g.selected === 'remove');
  };

  UI.prototype.mapList = function () {
    const g = this.game, self = this;
    const box = this.$('maplist');
    box.innerHTML = '';
    Maps.all.forEach(function (m) {
      const unlocked = g.isUnlocked(m.id);
      const current = g.currentMapId === m.id;
      const item = U.el('div', 'mitem' + (unlocked ? '' : ' locked') + (current ? ' current' : ''));
      const mi = U.el('div', 'mi', unlocked ? '门' : '锁');
      const txt = U.el('div', 'txt');
      txt.appendChild(U.el('b', null, m.name));
      txt.appendChild(U.el('small', null, m.desc));
      item.appendChild(mi); item.appendChild(txt);
      if (unlocked) {
        if (!current) item.appendChild(U.el('span', 'mtag', '可传送'));
      } else {
        item.appendChild(U.el('span', 'cost', Maps.PORTAL_COST + ' 两'));
      }
      item.addEventListener('click', function () {
        if (!unlocked) { self.confirmUnlock(m); return; }
        if (!current) g.teleportTo(m.id);
      });
      box.appendChild(item);
    });
  };

  UI.prototype.confirmUnlock = function (m) {
    const g = this.game;
    const title = this.$('unlock-title'); if (title) title.textContent = '解锁传送门';
    const yes = this.$('unlock-yes'); if (yes) yes.style.display = '';
    this._unlockId = m.id;
    this._portalRec = null;
    const body = this.$('unlock-body');
    body.innerHTML = '';
    const p = U.el('p', null, '解锁传送门「' + m.name + '」需花费 ' + U.fmt(Maps.PORTAL_COST) + ' 两银子。');
    p.style.cssText = 'font-family:var(--fang);font-size:15px;line-height:1.8;margin-bottom:8px';
    const p2 = U.el('p', null, '你现有 ' + U.fmt(g.silver) + ' 两。' + (g.silver >= Maps.PORTAL_COST ? '资财充足，可即解锁。' : '银两不足，尚需经营一阵。'));
    p2.style.cssText = 'font-family:var(--song);font-size:12px;color:#6b5836';
    const p3 = U.el('p', null, '解锁后可直接穿过牌坊前往「' + m.name + '」。');
    p3.style.cssText = 'font-family:var(--song);font-size:12px;color:#6b5836;margin-top:4px';
    body.appendChild(p); body.appendChild(p2); body.appendChild(p3);
    this.show('dlg-unlock');
  };

  UI.prototype.updateStats = function () {
    const g = this.game;
    this.$('stat-silver').textContent = U.fmt(g.silver);
    const inc = g.totalIncome();
    this.$('stat-income').textContent = '+' + (Math.round(inc * 10) / 10) + '/秒';
    this.$('stat-pop').textContent = U.fmt(g.totalPop());
    this.$('stat-map').textContent = Maps.get(g.currentMapId).name;
    const net = this.$('stat-net');
    net.textContent = g.net.connected
      ? (g.net.isHost ? '房主 · ' + g.net.peersCount() + '人' : '在线 · ' + g.net.peersCount() + '人')
      : (g.net.reconnecting ? '重连中…' : '离线');
    const cs = this.$('chat-status');
    if (cs) cs.textContent = g.net.connected ? ('联机中 · ' + g.net.peersCount() + ' 人在线') : (g.net.reconnecting ? '断线重连中…' : '离线（消息仅本地显示）');
    const tx = this.$('stat-tax');
    if (tx) { const t = TAXES.find(function (x) { return x.id === g.tax; }); tx.textContent = t ? t.name : '中税'; }
    const hp = this.$('stat-happy');
    if (hp) hp.textContent = g.needsInfo().satisfaction + '%';
    const pb = this.$('btn-pause');
    if (pb) pb.textContent = g.paused ? '继续' : '暂停';
  };

  UI.prototype.updateCursorHint = function () {
    const g = this.game;
    const el = this.$('hint');
    if (!el) return;
    if (!g.selected) {
      el.textContent = 'WASD 平移 · Q/E 或左键拖拽旋转视角 · 滚轮缩放 · 1-9 选建筑 · X 拆除 · 点击牌坊传送 · 点击棉绵拍它 · 点击民居升级';
    } else if (g.selected === 'remove') {
      el.textContent = '拆除工具：点击建筑 / 道路 / 桥梁拆除（返还一半造价）· 右键取消';
    } else if (g.selected === 'mianmian') {
      const limTxt = g.mianmianLimitText ? g.mianmianLimitText() : ('每图至多 ' + (g.MIANMIAN_MAX || 10) + ' 只');
      el.textContent = '正在放置「棉绵」：点击陆地或道路放置（' + (g.MIANMIAN_COST || 100) + ' 两/只，' + limTxt + '）· 点击已有棉绵可拍它 · 右键取消';
    } else {
      const def = B.get(g.selected);
      if (def.tile) {
        el.textContent = '正在铺设「' + def.name + '」：点击或按住拖动（每格 ' + def.cost + ' 两）· 右键取消';
      } else {
        const deg = Math.round((g.ghostRot || 0) * 180 / Math.PI) % 360;
        el.textContent = '正在放置「' + def.name + '」（' + def.w + '×' + def.d + ' 格，朝向 ' + deg + '°）· 左键放置 · R 旋转 · 右键取消';
      }
    }
  };

  /* ---------- v0.7：棉绵数量上限设置（游戏菜单） ---------- */
  UI.prototype.syncMianmianLimit = function () {
    const g = this.game, self = this;
    const box = this.$('menu-mm-opts');
    const cur = this.$('menu-mm-cur');
    const inp = this.$('menu-mm-input');
    if (!box) return;
    const now = (g && typeof g.mianmianLimit === 'number') ? g.mianmianLimit : 10;
    if (cur) cur.textContent = (g && g.mianmianLimitText) ? g.mianmianLimitText() : ('每图至多 ' + now + ' 只');
    const presets = (g && Array.isArray(g.MIANMIAN_MAX_PRESETS)) ? g.MIANMIAN_MAX_PRESETS.slice() : [10, 20, 50, 100];
    box.innerHTML = '';
    presets.concat([0]).forEach(function (n) {
      const b = U.el('button', 'sbtn mm-opt' + (now === n ? ' active' : ''), n > 0 ? (n + ' 只') : '不限');
      b.title = n > 0 ? ('每张舆图至多 ' + n + ' 只棉绵') : '不限制每张舆图的棉绵数量';
      b.addEventListener('click', function () {
        if (!g.setMianmianLimit(n)) return;
        self.syncMianmianLimit();
      });
      box.appendChild(b);
    });
    if (inp) inp.value = now > 0 ? String(now) : '';
  };

  UI.prototype.applyMianmianLimitInput = function () {
    const g = this.game;
    const inp = this.$('menu-mm-input');
    const raw = String(inp ? inp.value : '').trim();
    if (!raw) { U.toast('请输入上限只数，或直接点「不限」', 'warn'); return; }
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0 || Math.floor(v) !== v) { U.toast('请输入不小于 0 的整数（0 表示不限）', 'warn'); return; }
    if (!g.setMianmianLimit(v)) { U.toast('上限设置失败，请重试', 'warn'); return; }
    this.syncMianmianLimit();
  };

  UI.prototype.appendLog = function (entry) {
    const box = this.$('loglist');
    if (!box) return;
    const line = U.el('div', 'log-line ' + entry.kind);
    line.innerHTML = '<span class="lt">' + U.escapeHtml(entry.t) + '</span><span class="lx">' + U.escapeHtml(entry.text) + '</span>';
    box.appendChild(line);
    while (box.children.length > 160) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  };

  UI.prototype.renderLogAll = function () {
    const box = this.$('loglist');
    if (!box) return;
    box.innerHTML = '';
    const self = this;
    this.game.logEntries.forEach(function (e) { self.appendLog(e); });
  };

  UI.prototype.renderBuffs = function (mods) {
    const box = this.$('buffs');
    if (!box) return;
    box.innerHTML = '';
    mods.forEach(function (m) {
      if (m.mult === 1) return;
      const el = U.el('span', 'buff ' + (m.mult > 1 ? 'good' : 'bad'), m.label + ' ×' + m.mult + ' ' + Math.ceil(m.remain) + '秒');
      box.appendChild(el);
    });
  };

  UI.prototype.addChat = function (name, text, isSelf) {
    const box = this.$('chatlog');
    if (!box) return;
    const line = U.el('div', 'chat-line' + (isSelf ? ' self' : ''));
    line.innerHTML = '<b>' + U.escapeHtml(name) + '</b>：' + U.escapeHtml(text);
    box.appendChild(line);
    while (box.children.length > 80) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  };

  UI.prototype.chatBubble = function (name, text) { this.addChat(name, text, false); };
  UI.prototype.setChatVisible = function () { this.updateStats(); };

  /* ---------- v0.6 面板 ---------- */
  UI.prototype.bindV06 = function () {
    const self = this, g = this.game;
    const bind = function (id, fn) { const e = self.$(id); if (e) e.addEventListener('click', fn); };
    bind('menu-pause', function () { g.togglePause(); self.hide('dlg-menu'); });
    bind('menu-goals', function () {
      self.hide('dlg-menu');
      const gp = self.$('goalpanel');
      if (gp && gp.scrollIntoView) { try { gp.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { gp.scrollIntoView(); } }
    });
    bind('menu-tax', function () { self.hide('dlg-menu'); self.openTax(); });
    bind('menu-save', function () { self.hide('dlg-menu'); self.openSave(); });
    bind('menu-trade', function () { self.hide('dlg-menu'); self.openTrade(); });
    bind('menu-login', function () { self.hide('dlg-menu'); self.openLogin(); });
    bind('menu-ota', function () { self.hide('dlg-menu'); g.checkOTA(false); });
    bind('menu-share', function () { self.hide('dlg-menu'); g.goals.share(); });
    bind('menu-help', function () { self.hide('dlg-menu'); self.show('dlg-help'); });
    bind('menu-about', function () { self.hide('dlg-menu'); self.show('dlg-about'); });
    bind('menu-mm-apply', function () { self.applyMianmianLimitInput(); });
    const mmInp = self.$('menu-mm-input');
    if (mmInp) mmInp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); self.applyMianmianLimitInput(); } });
    bind('login-yes', function () {
      const name = self.$('login-name').value;
      const pass = self.$('login-pass').value;
      if (!String(name).trim()) { U.toast('请输入昵称', 'warn'); return; }
      if (pass) U.toast('本地登录不会保存口令');
      g.login(name); self.hide('dlg-login');
    });
    bind('tax-close', function () { self.hide('dlg-tax'); });
    bind('trade-post', function () {
      const gi = self.$('trade-give'), wi = self.$('trade-want');
      if (!gi || !wi) return;
      const gn = Math.max(1, Math.min(99, parseInt(self.$('trade-give-n').value, 10) || 1));
      const wn = Math.max(1, Math.min(99, parseInt(self.$('trade-want-n').value, 10) || 1));
      // 库存校验与托管扣除统一由 g.sendTrade 处理，避免重复扣减
      if (g.sendTrade({ id: gi.value, name: GOODS[gi.value] || gi.value, count: gn }, { id: wi.value, name: GOODS[wi.value] || wi.value, count: wn })) {
        self.renderTrade(); g.save();
      }
    });
    bind('end-save', function () { g.save(); U.toast('已存档', 'good'); });
    bind('end-load', function () { self.openSave(); });
    bind('end-continue', function () {
      // 失败结算后继续经营：解除冻结，并重置“曾经有过人口”的判定，避免下一帧立刻再次判负
      g.gameOver = false;
      g.paused = false;
      g.hadPop = false;
      self.hide('dlg-end');
      self.renderPause();
      U.toast('继续经营城镇：重建民居即可恢复人口', 'good');
      g.save();
    });
    bind('end-share', function () { g.goals.share(); });
  };

  /* ---------- v0.8：存档开关、外贸建交、洞穴探险、互访协助 ---------- */
  UI.prototype.bindV08 = function () {
    const self = this, g = this.game;
    const bind = function (id, fn) { const e = self.$(id); if (e) e.addEventListener('click', fn); };
    bind('save-new', function () {
      const inp = self.$('save-name');
      const meta = g.saveNew(inp ? inp.value : '');
      if (meta && inp) inp.value = '';
      self.renderSlots();
    });
    const sn = self.$('save-name');
    if (sn) sn.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); const b = self.$('save-new'); if (b) b.click(); }
    });
    const cb = self.$('autosave-toggle');
    if (cb) cb.addEventListener('change', function () { g.setAutoSave(cb.checked); self.syncAutoSave(); });
    // 菜单里的外贸/探险入口
    bind('menu-diplomacy', function () { self.hide('dlg-menu'); self.openDiplomacy(); });
    bind('menu-cave', function () { self.hide('dlg-menu'); self.openCaves(); });
    // 参观浮条
    bind('visit-help', function () { g.requestHelp(); });
    bind('visit-leave', function () { g.leaveVisit(); });
    bind('visit-revoke', function () { g.revokeHelp(); });
    // 协助请求弹窗
    bind('help-accept', function () { g.answerHelpRequest(self._helpPeer, true); self.openHelpRequest(); });
    bind('help-deny', function () { g.answerHelpRequest(self._helpPeer, false); self.openHelpRequest(); });
  };
  UI.prototype.updateVisitBar = function () {
    const g = this.game;
    const bar = this.$('visitbar');
    if (!bar) return;
    const v = g.visit;
    if (!v || !v.active) { bar.style.display = 'none'; return; }
    bar.style.display = '';
    const txt = this.$('visit-text');
    if (txt) txt.textContent = '正在参观「' + v.hostName + '」的城市 · ' + (v.canHelp ? '已获准协助建造' : '只读参观');
    if (this.$('visit-help')) {
      this.$('visit-help').disabled = !!v.canHelp;
      this.$('visit-help').textContent = v.canHelp ? '已获准协助建造' : '申请协助建造';
    }
    if (this.$('visit-revoke')) this.$('visit-revoke').style.display = v.canHelp ? '' : 'none';
  };
  UI.prototype.openHelpRequest = function () {
    const g = this.game, box = this.$('help-req-list');
    if (!box) return;
    box.innerHTML = '';
    if (!g.helpRequests.length) { this.hide('dlg-help-req'); return; }
    const self = this;
    g.helpRequests.forEach(function (r) {
      const row = U.el('div', 'slot-item');
      const info = U.el('div', 'slot-info');
      info.appendChild(U.el('b', null, r.name + ' 请求协助建造你的城市'));
      info.appendChild(U.el('small', null, '同意后，对方可在参观你的城市时帮你铺路、建楼、放置棉绵；可随时收回权限。'));
      row.appendChild(info);
      const btns = U.el('div', 'slot-btns');
      const ok = U.el('button', 'sbtn load', '同意');
      ok.addEventListener('click', function () { self._helpPeer = r.peerId; g.answerHelpRequest(r.peerId, true); self.openHelpRequest(); });
      const no = U.el('button', 'sbtn del', '拒绝');
      no.addEventListener('click', function () { self._helpPeer = r.peerId; g.answerHelpRequest(r.peerId, false); self.openHelpRequest(); });
      btns.appendChild(ok); btns.appendChild(no);
      row.appendChild(btns);
      box.appendChild(row);
    });
    this.show('dlg-help-req');
  };

  UI.prototype.openDiplomacy = function () {
    this.renderDiplomacy();
    this.show('dlg-diplomacy');
  };
  UI.prototype.renderDiplomacy = function () {
    const g = this.game, self = this;
    const goods = this.$('diplo-goods');
    if (goods) {
      goods.innerHTML = '';
      Object.keys(GOODS).forEach(function (k) { goods.appendChild(U.el('span', 'good-chip', GOODS[k] + ' ' + (g.inventory[k] || 0))); });
    }
    const list = this.$('citylist');
    if (list) {
      list.innerHTML = '';
      const FOREIGN = g.foreignCities ? g.foreignCities() : [];
      FOREIGN.forEach(function (c) {
        const st = g.cityState(c.id);
        const row = U.el('div', 'city-item' + (st.established ? ' done' : ''));
        const head = U.el('div', 'city-head');
        head.appendChild(U.el('b', null, c.name + (st.established ? ' · 已建交' : '')));
        head.appendChild(U.el('span', 'city-rel', '关系 ' + st.relation + '/100'));
        row.appendChild(head);
        row.appendChild(U.el('small', null, c.desc + ' · 特产：' + (GOODS[c.specialty] || c.specialty) + ' · 喜好：' + c.likes.map(function (k) { return GOODS[k] || k; }).join('、') + (st.established ? ' · 已建交：仍可继续送礼，对方也会遣使回礼' : '')));
        const bar = U.el('div', 'nb'); bar.appendChild(U.el('i', null, '')); bar.firstChild.style.width = st.relation + '%'; row.appendChild(bar);
        // v0.8.2：建交后也保留送礼表单，可继续送礼提升关系；对方也会遣使回礼
        const form = U.el('div', 'gift-form');
        const sel = document.createElement('select');
        sel.className = 'gift-good';
        Object.keys(GOODS).forEach(function (k) {
          const o = document.createElement('option'); o.value = k;
          o.textContent = GOODS[k] + '（库存 ' + (g.inventory[k] || 0) + '）' + (c.likes.indexOf(k) >= 0 ? ' ★喜爱' : '');
          sel.appendChild(o);
        });
        const inp = document.createElement('input');
        inp.type = 'number'; inp.min = '1'; inp.max = '99'; inp.value = '2'; inp.className = 'gift-n';
        const btn = U.el('button', 'sbtn load', st.established ? '再送礼' : '送礼');
        btn.addEventListener('click', function () {
          const n = Math.max(1, Math.min(99, parseInt(inp.value, 10) || 1));
          const res = g.giftCity(c.id, sel.value, n);
          if (!res.ok) U.toast(res.reason || '送礼失败', 'warn');
          self.renderDiplomacy();
        });
        const sbtn = U.el('button', 'sbtn', '送银 50 两');
        sbtn.addEventListener('click', function () {
          const res = g.giftSilver(c.id, 50);
          if (!res.ok) U.toast(res.reason || '送礼失败', 'warn');
          self.renderDiplomacy();
        });
        form.appendChild(sel); form.appendChild(inp); form.appendChild(btn); form.appendChild(sbtn);
        row.appendChild(form);
        list.appendChild(row);
      });
    }
    const cv = this.$('caravanlist');
    if (cv) {
      cv.innerHTML = '';
      if (!g.hasBuilding('tradeStation')) cv.appendChild(U.el('div', 'case-empty', '尚未建造「贸易站」：建交后的商队需要贸易站才会来访'));
      else if (!g.establishedCities().length) cv.appendChild(U.el('div', 'case-empty', '尚未与任何城市建交：先送礼提升关系，关系 ≥ 60 即有机会建交'));
      else if (!g.caravans.length) cv.appendChild(U.el('div', 'case-empty', '商队还在路上，稍候片刻…'));
      g.caravans.forEach(function (c) {
        const row = U.el('div', 'trade-item');
        row.appendChild(U.el('b', null, '「' + c.cityName + '」商队：' + (GOODS[c.good] || c.good) + ' ×' + c.count));
        row.appendChild(U.el('small', null, '开价 ' + c.wantSilver + ' 两 · 停留 ' + Math.max(0, Math.ceil(c.ttl)) + ' 秒'));
        const b = U.el('button', 'sbtn load', '成交');
        b.addEventListener('click', function () { g.acceptCaravan(c.id); });
        row.appendChild(b);
        cv.appendChild(row);
      });
    }
  };

  UI.prototype.openCaves = function () {
    this.renderCaves();
    this.show('dlg-cave');
  };
  UI.prototype.renderCaves = function () {
    const g = this.game, self = this;
    const box = this.$('cavelist');
    if (!box) return;
    box.innerHTML = '';
    const mapId = g.currentMapId;
    const caves = g.cavesForMap(mapId);
    const hasCamp = g.hasBuilding('cavepost');
    const tip = this.$('cave-tip');
    if (tip) tip.textContent = hasCamp ? '已建探险营地：可派小队进入洞穴（每次 20 两，冷却 25 秒）' : '尚未建造「探险营地」：建造并连通道路后才能派出探险小队';
    caves.forEach(function (c, idx) {
      const cd = g.caveCooldown(mapId, idx);
      const row = U.el('div', 'slot-item');
      const info = U.el('div', 'slot-info');
      info.appendChild(U.el('b', null, '洞穴 ' + (idx + 1) + '（坐标 ' + c.x + ', ' + c.z + '）'));
      info.appendChild(U.el('small', null, cd > 0 ? ('小队尚未归来（还需 ' + Math.ceil(cd) + ' 秒）') : '可以派队探索：可能一无所获、找到物资，或运气好找到钻石'));
      row.appendChild(info);
      const btns = U.el('div', 'slot-btns');
      const b = U.el('button', 'sbtn load', '派遣小队（20两）');
      b.disabled = !hasCamp || cd > 0 || g.silver < 20;
      b.addEventListener('click', function () { g.dispatchCaveTeam(mapId, idx); self.renderCaves(); });
      btns.appendChild(b);
      row.appendChild(btns);
      box.appendChild(row);
    });
  };

  UI.prototype.openTax = function () {
    const self = this, g = this.game;
    const box = this.$('taxlist');
    if (!box) return;
    box.innerHTML = '';
    if (!g.tax) g.tax = 'mid';
    const taxes = [
      { id: 'light', name: '轻税', desc: '收入 ×0.75，居民满足度 +12%' },
      { id: 'mid', name: '中税', desc: '收入 ×1，收支平衡' },
      { id: 'heavy', name: '重税', desc: '收入 ×1.4，居民满足度 -18%' }
    ];
    taxes.forEach(function (t) {
      const row = U.el('div', 'tax-item' + (g.tax === t.id ? ' active' : ''));
      const b = U.el('button', 'sbtn', g.tax === t.id ? '当前政策' : '选择');
      b.addEventListener('click', function () { g.setTax(t.id); self.renderTax(); self.openTax(); });
      row.appendChild(U.el('b', null, t.name));
      row.appendChild(U.el('small', null, t.desc));
      row.appendChild(b);
      box.appendChild(row);
    });
    this.show('dlg-tax');
  };
  UI.prototype.renderTax = function () {
    const tx = this.$('stat-tax');
    if (tx) { const g = this.game; const names = { light: '轻税', mid: '中税', heavy: '重税' }; tx.textContent = names[g.tax] || '中税'; }
  };
  UI.prototype.renderPause = function () {
    const pb = this.$('btn-pause');
    if (pb) pb.textContent = this.game.paused ? '继续' : '暂停';
  };
  UI.prototype.renderLogin = function () {
    const e = this.$('menu-player');
    if (e) e.textContent = this.game.playerName ? ('已登录 · ' + this.game.playerName) : '未登录 · 访客';
    const n = this.$('net-name2'), n1 = this.$('net-name');
    if (n && this.game.playerName) n.value = this.game.playerName;
    if (n1 && this.game.playerName) n1.value = this.game.playerName;
  };
  UI.prototype.openLogin = function () {
    const n = this.$('login-name');
    if (n) n.value = this.game.playerName || '';
    this.show('dlg-login');
  };
  UI.prototype.renderOTA = function (info, silent) {
    const e = this.$('menu-ota-info');
    if (!e) return;
    if (!info) return;
    if (info.available) {
      const asset = info.matchedAsset || (info.assets && info.assets[0] && info.assets[0].name) || '';
      e.innerHTML = '发现新版本 <b>' + U.escapeHtml(info.version) + '</b>' +
        (asset ? '<br><span class="dim">下载包：' + U.escapeHtml(asset) + '</span>' : '') +
        '　<button class="sbtn" id="ota-dl">从 GitHub 下载</button>';
      const b = this.$('ota-dl');
      if (b) b.addEventListener('click', function () { window.MCGame.downloadOTA(); });
      if (!silent) this.show('dlg-menu');
    } else if (info.noRelease) {
      e.textContent = 'OTA：GitHub 仓库（' + (info.repo || 'xiaobai-win95/win95-linux') + '）尚未找到 game-v* 游戏发布版本，当前已是本地最新。';
    } else if (info.error) {
      e.textContent = 'OTA：连接 GitHub 失败（' + info.error + '），稍后自动重试。';
    } else {
      e.textContent = 'OTA：当前已是最新版本（' + (info.latestVersion || info.currentVersion || '') + '，来源 ' + (info.repo || 'xiaobai-win95/win95-linux') + '）。';
    }
  };
  UI.prototype.renderGoals = function () {
    const g = this.game, box = this.$('goallist');
    if (!box) return;
    const list = g.goals.summary();
    const count = this.$('goal-count');
    if (count) count.textContent = list.filter(function (x) { return x.done; }).length + '/' + list.length;
    box.innerHTML = '';
    list.forEach(function (item) {
      const row = U.el('div', 'goal-item' + (item.done ? ' done' : ''));
      row.appendChild(U.el('span', 'gi', item.done ? '✓' : item.icon));
      const txt = U.el('div', 'txt');
      txt.appendChild(U.el('b', null, item.name));
      txt.appendChild(U.el('small', null, item.desc + ' · 赏 ' + item.reward + ' 两'));
      row.appendChild(txt);
      row.appendChild(U.el('span', 'gval', item.done ? '达成' : item.label));
      box.appendChild(row);
    });
  };
  UI.prototype.renderNeeds = function () {
    const g = this.game, box = this.$('needlist');
    if (!box) return;
    const info = g.needsInfo();
    box.innerHTML = '';
    info.categories.forEach(function (c) {
      const row = U.el('div', 'need-item' + (c.ok ? '' : ' bad'));
      row.appendChild(U.el('b', 'ni', c.name));
      row.appendChild(U.el('small', 'nd', c.full + ' ' + c.supply + '/' + c.need));
      const bar = U.el('div', 'nb'); bar.appendChild(U.el('i', null, ''));
      bar.firstChild.style.width = Math.round(c.ratio * 100) + '%';
      row.appendChild(bar);
      row.title = c.full + '：' + Needs.advice(c);
      box.appendChild(row);
    });
    const hp = this.$('stat-happy');
    if (hp) hp.textContent = info.satisfaction + '%';
  };
  UI.prototype.renderWonders = function () {
    const g = this.game, box = this.$('wonderlist');
    if (!box) return;
    box.innerHTML = '';
    ['huanghelou', 'zijincheng', 'yiheyuan'].forEach(function (id) {
      const def = B.get(id);
      // v0.8：跨舆图查找奇迹，建在任何一张舆图都算“已建造”
      const hit = g.findWonder ? g.findWonder(id) : null;
      const rec = hit && hit.rec;
      const done = rec && (g.wonderIsDone ? g.wonderIsDone(rec) : !!rec.done);
      const mapName = hit ? ((Maps.get(hit.mapId) || {}).name || hit.mapId) : '';
      const other = !!(hit && hit.mapId !== g.currentMapId);
      const row = U.el('div', 'wonder-item' + (rec ? (done ? ' done' : ' building') : ''));
      const name = U.el('b', null, def.name);
      const info = U.el('small', null, !rec ? '未建造 · ' + def.cost + ' 两 / ' + def.buildTime + ' 秒'
        : (!done ? '营造中 ' + Math.ceil(rec.buildLeft || 0) + ' 秒' + (other ? ' · 位于「' + mapName + '」' : '')
          : (rec.level || 1) + ' 级 · +' + (def.silver * (1 + 0.5 * ((rec.level || 1) - 1))).toFixed(1) + '/秒' + (other ? ' · 位于「' + mapName + '」' : '')));
      row.appendChild(name); row.appendChild(info);
      if (done) {
        const b1 = U.el('button', 'sbtn load', '游览');
        b1.addEventListener('click', function () { g.browseWonder(id); });
        const b2 = U.el('button', 'sbtn', '升级');
        const wi = g.wonderUpgradeInfo(rec);
        b2.disabled = !wi || wi.max || !wi.can;
        b2.title = wi && wi.conds ? wi.conds.map(function (c) { return (c.ok ? '✓' : '✗') + c.text; }).join('；') : (wi ? wi.text : '');
        b2.addEventListener('click', function () { g.upgradeWonder(id); });
        row.appendChild(b1); row.appendChild(b2);
      }
      box.appendChild(row);
    });
  };
  UI.prototype.renderCases = function () {
    const g = this.game, box = this.$('caselist');
    if (!box) return;
    box.innerHTML = '';
    const recs = g.cases.records.slice(0, 6);
    if (!recs.length) box.appendChild(U.el('div', 'case-empty', '城中太平，暂无案件'));
    recs.forEach(function (r) {
      const row = U.el('div', 'case-item ' + r.status);
      const t = U.el('b', null, '【' + r.id + '】' + r.title);
      const st = { pending: '待处理', acting: '铲除中', solved: '已结案', exploded: '爆炸惨案' };
      row.appendChild(t);
      row.appendChild(U.el('small', null, r.text + ' · ' + (st[r.status] || r.status)));
      const isCreeper = r.kind === 'creeper' || r.title === '苦力怕潜入';
      const btn = U.el('button', 'sbtn', r.status === 'pending' && isCreeper ? '派铲除者(100两)' : '处理');
      btn.disabled = r.status !== 'pending';
      btn.addEventListener('click', function () {
        if (isCreeper) g.cases.dispatch(r.id);
        else g.cases.resolve(r.id);
      });
      row.appendChild(btn);
      box.appendChild(row);
    });
  };
  UI.prototype.openTrade = function () {
    this.renderTrade();
    this.show('dlg-trade');
  };
  UI.prototype.renderTrade = function () {
    const g = this.game, st = this.$('trade-status'), goods = this.$('my-goods');
    if (st) st.textContent = g.net.connected ? ('交换会在线 · ' + g.net.peersCount() + ' 人 · ' + (g.net.name || g.playerName || '侠客')) : '尚未联机：请先点右上「联机」连接同一 IP 的房间。';
    if (goods) {
      goods.innerHTML = '';
      Object.keys(GOODS).forEach(function (k) {
        goods.appendChild(U.el('span', 'good-chip', GOODS[k] + ' ' + (g.inventory[k] || 0)));
      });
    }
    const give = this.$('trade-give'), want = this.$('trade-want');
    [[give, 'grain'], [want, 'wood']].forEach(function (pair) {
      const sel = pair[0];
      if (!sel || sel.children.length) return;
      Object.keys(GOODS).forEach(function (k) {
        const o = document.createElement('option'); o.value = k; o.textContent = GOODS[k]; sel.appendChild(o);
      });
    });
    const pool = this.$('tradepool');
    if (pool) {
      pool.innerHTML = '';
      if (!g.tradeOffers.length) pool.appendChild(U.el('div', 'case-empty', '暂无交换信息'));
      g.tradeOffers.forEach(function (o) {
        const row = U.el('div', 'trade-item');
        row.appendChild(U.el('b', null, o.from + '：' + (o.give.name || GOODS[o.give.id]) + '×' + o.give.count));
        row.appendChild(U.el('small', null, '求 ' + (o.want.name || GOODS[o.want.id]) + '×' + o.want.count));
        const mine = (o.fromId && g.net.id && o.fromId === g.net.id) || (!o.fromId && o.from === g.net.name);
        const b = U.el('button', 'sbtn load', mine ? '我的发布' : '交换');
        b.disabled = !!mine;
        b.addEventListener('click', function () { g.acceptTrade(o.id); });
        row.appendChild(b);
        pool.appendChild(row);
      });
    }
  };
  UI.prototype.choosePortalTarget = function (rec) {
    const g = this.game, self = this;
    self._portalRec = rec;
    self._unlockId = null;
    // 复用解锁弹窗：这是「选目的地」而不是「解锁」，隐藏确认花费按钮并改标题
    const title = this.$('unlock-title'); if (title) title.textContent = '选择传送目的地';
    const yes = this.$('unlock-yes'); if (yes) yes.style.display = 'none';
    const body = this.$('unlock-body');
    if (!body) return;
    body.innerHTML = '';
    const p = U.el('p', null, '自建传送门已落位：请选择要通往的舆图（需已解锁）。');
    p.style.cssText = 'font-family:var(--fang);font-size:15px;line-height:1.8;margin-bottom:8px';
    body.appendChild(p);
    let count = 0;
    Maps.all.forEach(function (m) {
      if (!g.isUnlocked(m.id) || m.id === g.currentMapId) return;
      count++;
      const b = U.el('button', 'sbtn', '通往「' + m.name + '」');
      b.style.cssText = 'display:block;width:100%;margin:6px 0';
      b.addEventListener('click', function () { self.hide('dlg-unlock'); g.setPortalTarget(rec, m.id); });
      body.appendChild(b);
    });
    if (!count) {
      const tip = U.el('p', null, '尚无其他已解锁的舆图：请先在地图列表或牌坊处解锁新的舆图，再点击传送门选择目的地。');
      tip.style.cssText = 'font-family:var(--song);font-size:12px;color:#6b5836';
      body.appendChild(tip);
    }
    this.show('dlg-unlock');
  };
  // v0.7：民居升级弹窗（显示等级、人口、逐条升级条件与花费）
  UI.prototype.openHouseUpgrade = function (rec) {
    const g = this.game;
    const info = g.houseUpgradeInfo(rec);
    if (!info) return;
    this._houseRec = rec;
    const title = this.$('house-title');
    if (title) title.textContent = '民居 · ' + info.level + ' 级' + (info.maxed ? '（已满级）' : '');
    const body = this.$('house-body');
    if (!body) return;
    body.innerHTML = '';
    const p = U.el('p', null, '现可住 ' + info.pop + ' 人' + (info.maxed ? '，已是最高等级。' : '；升到 ' + info.nextLevel + ' 级后可住 ' + info.nextPop + ' 人，花费 ' + info.cost + ' 两。'));
    p.style.cssText = 'font-family:var(--fang);font-size:15px;line-height:1.8;margin-bottom:8px';
    body.appendChild(p);
    if (!info.maxed) {
      const tip = U.el('p', null, '升级条件（须全部满足）：');
      tip.style.cssText = 'font-family:var(--song);font-size:12px;color:#6b5836;margin-bottom:4px';
      body.appendChild(tip);
      info.reqs.forEach(function (r) {
        const row = U.el('div', null, (r.ok ? '✓ ' : '✗ ') + r.label);
        row.style.cssText = 'font-family:var(--song);font-size:13px;line-height:1.9;color:' + (r.ok ? '#2f6b3a' : '#a33a2a');
        body.appendChild(row);
      });
    }
    const btn = this.$('house-upgrade');
    if (btn) {
      btn.style.display = info.maxed ? 'none' : '';
      btn.disabled = !info.can;
      btn.textContent = info.maxed ? '已满级' : ('升级（' + info.cost + ' 两）');
      btn.onclick = function () { g.upgradeHouse(rec); };
    }
    this.show('dlg-house');
  };
  /* ---------- v0.7：打开 Minecraft（检测本机安装、选择版本并启动） ---------- */
  UI.prototype.bindMinecraft = function () {
    const self = this;
    this._mcInfo = null;
    this._mcVersions = {};
    this._mcBusy = false;
    const btn = this.$('btn-mc');
    if (btn) btn.addEventListener('click', function () { self.openMinecraft(); });
    const mb = this.$('menu-mc');
    if (mb) mb.addEventListener('click', function () { self.hide('dlg-menu'); self.openMinecraft(); });
    const refresh = this.$('mc-refresh');
    if (refresh) refresh.addEventListener('click', function () { self.refreshMinecraft(true); });
    const launch = this.$('mc-launch');
    if (launch) launch.addEventListener('click', function () { self.launchMinecraft('java'); });
    const ol = this.$('mc-open-launcher');
    if (ol) ol.addEventListener('click', function () { self.launchMinecraft('launcher'); });
    if (window.mcDesktop && window.mcDesktop.isElectron) {
      if (window.mcDesktop.onMenuMc) window.mcDesktop.onMenuMc(function () { self.openMinecraft(); });
      if (window.mcDesktop.onMcProgress) window.mcDesktop.onMcProgress(function (p) { self.onMcProgress(p); });
    }
  };

  UI.prototype.openMinecraft = function () {
    this.show('dlg-mc');
    this.refreshMinecraft();
  };

  UI.prototype.setMcStatus = function (text, isErr, isGood) {
    const el = this.$('mc-status');
    if (!el) return;
    el.textContent = text;
    el.className = 'mc-status' + (isErr ? ' err' : (isGood ? ' ok' : ''));
  };

  UI.prototype.setMcBusy = function (busy) {
    const self = this;
    ['mc-launch', 'mc-open-launcher', 'mc-refresh'].forEach(function (id) {
      const b = self.$(id); if (!b) return;
      if (id === 'mc-open-launcher') b.disabled = busy || !(self._mcInfo && self._mcInfo.java && self._mcInfo.java.launcher);
      else b.disabled = busy;
    });
    const bl = this.$('mc-bedrock-launch');
    if (bl) bl.disabled = busy;
  };

  UI.prototype.refreshMinecraft = function () {
    const self = this;
    const body = this.$('mc-body');
    const prog = this.$('mc-progress');
    if (prog) prog.style.display = 'none';
    if (!(window.mcDesktop && window.mcDesktop.isElectron && window.mcDesktop.mcDetect)) {
      this._mcInfo = null;
      this.renderMinecraftBrowser();
      return;
    }
    this.setMcStatus('正在检测本机 Minecraft…');
    if (body) body.innerHTML = '';
    this._mcBusy = false;
    this.setMcBusy(false);
    Promise.resolve(window.mcDesktop.mcDetect()).then(function (info) {
      self.renderMinecraft(info);
    }).catch(function (err) {
      self.setMcStatus('检测失败：' + ((err && err.message) || err), true);
    });
  };

  UI.prototype.renderMinecraftBrowser = function () {
    this.setMcStatus('浏览器预览模式：无法检测本机安装的 Minecraft。', true);
    const body = this.$('mc-body');
    if (body) {
      body.innerHTML = '<div class="mc-sec"><div class="mc-sec-title">需要桌面应用</div>' +
        '<p class="mc-hint">在浏览器预览中无法读取本机安装的 Minecraft。请在打包后的「MC龙之崛起」桌面应用里使用本功能：可检测 Java 版启动器、游戏目录与全部已安装版本（如 26.4、26.3 等）以及基岩版，让玩家从检测到的版本中选择启动。</p>' +
        '<div class="mc-actions"><button class="sbtn" id="mc-browser-site">打开 Minecraft 官网</button></div></div>';
      const b = this.$('mc-browser-site');
      if (b) b.addEventListener('click', function () { window.open('https://www.minecraft.net/download', '_blank', 'noopener'); });
    }
    const btn = this.$('mc-launch'); if (btn) { btn.disabled = true; btn.textContent = '启动'; }
    const ol = this.$('mc-open-launcher'); if (ol) ol.disabled = true;
    const note = this.$('mc-note'); if (note) note.textContent = '提示：打包后的桌面应用会通过主进程读取本机 Minecraft 安装信息并启动。';
  };

  UI.prototype.buildVersionOptions = function (j) {
    const groups = [
      { name: '正式版', list: (j.versions || []).filter(function (v) { return v.type === 'release'; }) },
      { name: '快照 / 预览版', list: (j.versions || []).filter(function (v) { return v.type === 'snapshot'; }) },
      { name: '旧版 / 其他', list: (j.versions || []).filter(function (v) { return v.type !== 'release' && v.type !== 'snapshot'; }) }
    ];
    const label = function (v) {
      let tag = '';
      if (v.id === j.latestRelease) tag += '（最新正式版）';
      else if (v.id === j.latestSnapshot) tag += '（最新快照）';
      if (v.state === 'ready') tag += ' · 可直接启动';
      else if (v.state === 'downloadable') tag += ' · 首次需下载 ' + mcSize(v.downloadBytes);
      else tag += ' · 需启动器';
      return U.escapeHtml(v.id + tag);
    };
    let out = '';
    groups.forEach(function (g) {
      if (!g.list.length) return;
      out += '<optgroup label="' + U.escapeHtml(g.name + '（' + g.list.length + '）') + '">';
      g.list.forEach(function (v) { out += '<option value="' + U.escapeHtml(v.id) + '">' + label(v) + '</option>'; });
      out += '</optgroup>';
    });
    return out;
  };

  UI.prototype.renderMinecraft = function (info) {
    const self = this;
    if (!info || info.error) {
      this.setMcStatus('检测失败：' + ((info && info.error) || '未知错误'), true);
      return;
    }
    const j = info.java || {}, b = info.bedrock || {};
    this._mcInfo = info;
    this._mcVersions = {};
    (j.versions || []).forEach(function (v) { self._mcVersions[v.id] = v; });

    const rel = (j.versions || []).filter(function (v) { return v.type === 'release'; }).length;
    const snap = (j.versions || []).filter(function (v) { return v.type === 'snapshot'; }).length;
    if (j.found) {
      this.setMcStatus('检测完成：' + (j.launcher ? '已找到 Java 版启动器' : '已找到 Java 版游戏目录') + '，共 ' + j.versionCount + ' 个已安装版本' +
        (j.latestRelease ? '，最新正式版 ' + j.latestRelease : '') + '；' + (b.found ? '已检测到基岩版' : '未检测到基岩版') + '。请选择要打开的版本。');
    } else {
      this.setMcStatus('未检测到本机安装的 Minecraft。', true);
    }

    const html = [];
    html.push('<div class="mc-os">系统：' + U.escapeHtml(info.platformName) + '（' + U.escapeHtml(info.arch) + '）' +
      (j.launcher ? ' · 启动器 ' + U.escapeHtml(j.launcher.path) : '') + '</div>');

    if (!j.found) {
      html.push('<div class="mc-sec"><div class="mc-sec-title">Java 版 <span class="mc-badge off">未检测到</span></div>' +
        '<p class="mc-hint">' + U.escapeHtml(j.hint || '未检测到 Java 版 Minecraft。') + '</p></div>');
    } else {
      html.push('<div class="mc-sec"><div class="mc-sec-title">Java 版 <span class="mc-badge on">已安装</span></div>');
      html.push('<div class="mc-row"><span>启动器</span><b>' + (j.launcher
        ? U.escapeHtml(j.launcher.name + (j.launcher.version ? ' ' + j.launcher.version : '') + ' · ' + j.launcher.path)
        : '未找到官方启动器（仍可直接启动已就绪的版本）') + '</b></div>');
      html.push('<div class="mc-row"><span>游戏目录</span><b>' + U.escapeHtml(j.gameDir) + '</b></div>');
      html.push('<div class="mc-row"><span>已装版本</span><b>' + j.versionCount + ' 个（正式版 ' + rel + ' · 快照/预览 ' + snap + '）' +
        (j.accountName ? ' · 启动器账户 ' + U.escapeHtml(j.accountName) : '') + '</b></div>');
      if (j.versionCount) {
        html.push('<label class="mc-field"><span>选择版本</span><select id="mc-java-version">' + this.buildVersionOptions(j) + '</select></label>');
        html.push('<div class="mc-row"><span>启动方式</span><b id="mc-mode-text"></b></div>');
        html.push('<label class="mc-field"><span>离线昵称</span><input id="mc-username" type="text" maxlength="16" value="Player" title="直接启动使用离线模式；昵称 3~16 位字母、数字或下划线"></label>');
        html.push('<p class="mc-tip" id="mc-version-tip"></p>');
      } else {
        html.push('<p class="mc-hint">游戏目录里还没有安装任何版本，请先打开官方启动器安装一个版本。</p>');
      }
      html.push('</div>');
    }

    html.push('<div class="mc-sec"><div class="mc-sec-title">基岩版 <span class="mc-badge ' + (b.found ? 'on' : 'off') + '">' + (b.found ? '已安装' : '未检测到') + '</span></div>');
    if (b.found) {
      html.push('<div class="mc-bedrock-item"><select id="mc-bedrock-install">');
      (b.installs || []).forEach(function (it) {
        html.push('<option value="' + U.escapeHtml(it.id) + '">' + U.escapeHtml(it.name) + ' · ' + U.escapeHtml(it.path) + '</option>');
      });
      html.push('</select><button class="sbtn load" id="mc-bedrock-launch">启动基岩版</button></div>');
    } else {
      html.push('<p class="mc-hint">' + U.escapeHtml(b.hint || '未检测到基岩版。') + '</p>');
    }
    html.push('</div>');

    html.push('<div class="mc-actions"><button class="sbtn" id="mc-open-folder">打开游戏目录</button><button class="sbtn" id="mc-open-site">Minecraft 官网下载</button></div>');

    const body = this.$('mc-body');
    if (body) body.innerHTML = html.join('');

    const sel = this.$('mc-java-version');
    if (sel) {
      sel.value = j.defaultVersion || (j.versions[0] && j.versions[0].id) || '';
      sel.addEventListener('change', function () { self.updateMcSelection(); });
    }
    const bl = this.$('mc-bedrock-launch');
    if (bl) bl.addEventListener('click', function () { self.launchMinecraft('bedrock'); });
    const of = this.$('mc-open-folder');
    if (of) of.addEventListener('click', function () {
      Promise.resolve(window.mcDesktop.mcOpenFolder('gameDir')).then(function (r) {
        if (r && !r.ok) U.toast('打开目录失败：' + (r.error || ''), 'warn');
      });
    });
    const os = this.$('mc-open-site');
    if (os) os.addEventListener('click', function () {
      Promise.resolve(window.mcDesktop.mcOpenSite()).then(function (r) {
        if (r && !r.ok) U.toast('打开官网失败：' + (r.error || ''), 'warn');
      });
    });
    const ol = this.$('mc-open-launcher');
    if (ol) {
      ol.disabled = !j.launcher;
      ol.title = j.launcher ? '打开官方 Minecraft 启动器' : '未检测到官方启动器';
    }
    const note = this.$('mc-note');
    if (note) note.textContent = 'Java 版「直接启动」使用离线模式（不登录微软账号），与启动器登录角色的存档数据可能分开；如需登录账号或管理模组，请点「打开官方启动器」。';
    this.updateMcSelection();
  };

  UI.prototype.updateMcSelection = function () {
    const info = this._mcInfo;
    if (!info) return;
    const sel = this.$('mc-java-version');
    const btn = this.$('mc-launch');
    const modeEl = this.$('mc-mode-text');
    const tipEl = this.$('mc-version-tip');
    if (!sel || !btn) return;
    const id = sel.value;
    const v = (this._mcVersions || {})[id] || null;
    if (!v) { btn.disabled = true; btn.textContent = '启动'; return; }
    if (v.state === 'ready') {
      btn.disabled = false; btn.textContent = '直接启动 ' + id;
      if (modeEl) modeEl.textContent = '直接启动（离线模式，使用本机 Java 运行时）';
      if (tipEl) tipEl.textContent = '将直接打开 Minecraft ' + id + '，无需先打开启动器。';
    } else if (v.state === 'downloadable') {
      btn.disabled = false; btn.textContent = '下载并启动 ' + id + '（' + mcSize(v.downloadBytes) + '）';
      if (modeEl) modeEl.textContent = '首次直接启动前需从 Mojang 官方下载并校验 ' + v.missingCount + ' 个缺失文件（约 ' + mcSize(v.downloadBytes) + '）';
      if (tipEl) tipEl.textContent = v.reason || '';
    } else {
      const hasLauncher = !!(info.java && info.java.launcher);
      btn.disabled = !hasLauncher; btn.textContent = hasLauncher ? '用启动器打开' : '需官方启动器';
      if (modeEl) modeEl.textContent = '此版本需通过官方启动器启动：' + (v.reason || '');
      if (tipEl) tipEl.textContent = hasLauncher ? ('点击「用启动器打开」后，请在启动器中选择 ' + id + ' 启动。') : '未检测到官方启动器。';
    }
    if (this._mcBusy) btn.disabled = true;
  };

  UI.prototype.launchMinecraft = function (kind) {
    const self = this, g = this.game;
    if (this._mcBusy) return;
    if (!(window.mcDesktop && window.mcDesktop.isElectron && window.mcDesktop.mcLaunch)) {
      U.toast('浏览器预览模式无法启动 Minecraft，请在桌面应用中使用', 'warn');
      return;
    }
    const info = this._mcInfo;
    let req = null;
    if (kind === 'bedrock') {
      const bsel = this.$('mc-bedrock-install');
      req = { edition: 'bedrock', installId: bsel ? bsel.value : '' };
    } else if (kind === 'launcher') {
      req = { edition: 'java', mode: 'launcher' };
    } else {
      if (!info) return;
      const sel = this.$('mc-java-version');
      if (!sel || !sel.value) { U.toast('请先选择要打开的版本', 'warn'); return; }
      const id = sel.value;
      const meta = (this._mcVersions || {})[id] || {};
      if (meta.state === 'launcher-only') {
        req = { edition: 'java', mode: 'launcher' };
      } else {
        const uname = (this.$('mc-username') && this.$('mc-username').value) || 'Player';
        req = { edition: 'java', version: id, username: uname, allowDownload: meta.state === 'downloadable' };
      }
    }
    this._mcBusy = true;
    this.setMcBusy(true);
    const prog = this.$('mc-progress');
    if (prog) prog.style.display = 'none';
    if (req.mode === 'launcher') this.setMcStatus('正在打开 Minecraft 启动器…');
    else if (req.edition === 'bedrock') this.setMcStatus('正在启动基岩版…');
    else this.setMcStatus('正在启动 Minecraft ' + (req.version || '') + '…');
    Promise.resolve(window.mcDesktop.mcLaunch(req)).then(function (res) {
      self._mcBusy = false;
      self.setMcBusy(false);
      if (prog) prog.style.display = 'none';
      if (res && res.ok) {
        self.setMcStatus(res.message || '已启动 Minecraft', false, true);
        U.toast(res.message || '已启动 Minecraft', 'good');
        g.log('已通过「打开 Minecraft」启动：' + (res.message || '') + (res.logFile ? '（日志：' + res.logFile + '）' : ''), 'good');
      } else {
        const msg = (res && res.error) || '启动失败';
        self.setMcStatus('启动失败：' + msg, true);
        U.toast('Minecraft 启动失败：' + msg, 'warn');
        g.log('启动 Minecraft 失败：' + msg, 'warn');
      }
      self.updateMcSelection();
    }).catch(function (err) {
      self._mcBusy = false;
      self.setMcBusy(false);
      if (prog) prog.style.display = 'none';
      const msg = (err && err.message) || String(err);
      self.setMcStatus('启动失败：' + msg, true);
      U.toast('Minecraft 启动失败：' + msg, 'warn');
      self.updateMcSelection();
    });
  };

  UI.prototype.onMcProgress = function (p) {
    const box = this.$('mc-progress');
    const bar = box && box.querySelector('i');
    const txt = this.$('mc-progress-text');
    if (!box) return;
    if (!p) { box.style.display = 'none'; return; }
    box.style.display = '';
    if (p.phase === 'download') {
      if (bar) bar.style.width = Math.max(0, Math.min(100, p.percent || 0)) + '%';
      if (txt) txt.textContent = '正在从 Mojang 官方下载：' + (p.file || '') + ' · ' + Math.round(p.percent || 0) + '%（' + mcSize(p.done) + ' / ' + mcSize(p.total) + '）';
    } else if (p.phase === 'extract') {
      if (bar) bar.style.width = '100%';
      if (txt) txt.textContent = '正在准备运行文件（解压原生库）…';
    } else if (p.phase === 'launch') {
      if (bar) bar.style.width = '100%';
      if (txt) txt.textContent = '正在启动 Minecraft…';
    } else if (p.phase === 'prepare') {
      if (bar) bar.style.width = '0%';
      if (txt) txt.textContent = '正在准备下载缺失文件…';
    }
  };

  UI.prototype.showEnd = function (win) {
    const title = this.$('end-title'), body = this.$('end-body');
    const g = this.game;
    if (title) title.textContent = win ? '恭喜达成目标' : '哦不哦吼了全都死光光';
    if (body) body.innerHTML = win
      ? '全部目标 🎯 完成，城镇繁荣昌盛！<br>银两 ' + U.fmt(g.silver) + ' · 人口 ' + g.totalPop() + ' · 第 ' + (1 + Math.floor(g.elapsed / 60)) + ' 日。<br>点「晒一晒」生成战绩图，或继续经营。'
      : '居民或建筑在苦力怕的爆炸与灾祸中损失殆尽，城镇已成废墟。<br>可读取存档重来，或继续收拾残局。';
    this.show('dlg-end');
  };

  global.MCUI = UI;
})(window);
