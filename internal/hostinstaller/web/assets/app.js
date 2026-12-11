(() => {
  'use strict';

  const TOKEN = document.querySelector('meta[name="win95-token"]').content;
  const APP_VERSION = document.querySelector('meta[name="win95-version"]').content;
  const I18N = window.WIN95_I18N || {};
  const $ = (id) => document.getElementById(id);

  const el = {
    langSelect: $('langSelect'),
    titleText: $('titleText'),
    helpBtn: $('helpBtn'),
    quitBtn: $('quitBtn'),
    tabWelcome: $('tabWelcome'),
    tabVersion: $('tabVersion'),
    tabDisk: $('tabDisk'),
    tabInstall: $('tabInstall'),
    updateBanner: $('updateBanner'),
    updateBannerTitle: $('updateBannerTitle'),
    updateBannerNotes: $('updateBannerNotes'),
    updateNowBtn: $('updateNowBtn'),
    hostSummary: $('hostSummary'),
    hostGrid: $('hostGrid'),
    hostBlocked: $('hostBlocked'),
    hostBlockedList: $('hostBlockedList'),
    welcomeQuit: $('welcomeQuit'),
    welcomeNext: $('welcomeNext'),
    versionStatus: $('versionStatus'),
    versionRefresh: $('versionRefresh'),
    versionList: $('versionList'),
    versionError: $('versionError'),
    downloadPanel: $('downloadPanel'),
    downloadTitle: $('downloadTitle'),
    downloadPct: $('downloadPct'),
    downloadBar: $('downloadBar'),
    downloadDetail: $('downloadDetail'),
    downloadCancel: $('downloadCancel'),
    versionBack: $('versionBack'),
    versionNext: $('versionNext'),
    diskStatus: $('diskStatus'),
    diskRefresh: $('diskRefresh'),
    diskList: $('diskList'),
    diskError: $('diskError'),
    backupSection: $('backupSection'),
    backupTargetSummary: $('backupTargetSummary'),
    backupOptions: $('backupOptions'),
    backupDest: $('backupDest'),
    backupDiskSelect: $('backupDiskSelect'),
    backupDestHint: $('backupDestHint'),
    backupNotice: $('backupNotice'),
    backupNoticeText: $('backupNoticeText'),
    diskBack: $('diskBack'),
    diskNext: $('diskNext'),
    installView: $('installView'),
    installBar: $('installBar'),
    installStage: $('installStage'),
    installPct: $('installPct'),
    installDetail: $('installDetail'),
    stageTrack: $('stageTrack'),
    successView: $('successView'),
    successSummary: $('successSummary'),
    successWarnings: $('successWarnings'),
    successQuit: $('successQuit'),
    failureView: $('failureView'),
    failureIntro: $('failureIntro'),
    failureDetail: $('failureDetail'),
    failurePartial: $('failurePartial'),
    failureQuit: $('failureQuit'),
    failureRetry: $('failureRetry'),
    footerStatus: $('footerStatus'),
    footerHost: $('footerHost'),
    footerAdmin: $('footerAdmin'),
    modalRoot: $('modalRoot'),
    toast: $('toast'),
  };

  const steps = {
    welcome: $('step-welcome'),
    version: $('step-version'),
    disk: $('step-disk'),
    install: $('step-install'),
  };
  const tabs = {
    welcome: el.tabWelcome,
    version: el.tabVersion,
    disk: el.tabDisk,
    install: el.tabInstall,
  };
  const stepOrder = ['welcome', 'version', 'disk', 'install'];

  const state = {
    snapshot: null,
    host: null,
    catalog: null,
    selectedTag: '',
    disks: [],
    selectedDiskId: '',
    backupMode: 'none',
    backupDiskId: '',
    prepare: null,
    downloading: false,
    awaitingDownloadId: '',
    downloadOp: null,
    downloadSample: null,
    resultOpId: '',
    currentStep: 'welcome',
    updateInfo: null,
    modal: null,
    toastTimer: 0,
    polling: false,
  };

  const SUPPORTED_LANGS = new Set(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'ru', 'pt', 'it']);
  let lang = 'zh-CN';

  function t(key, vars) {
    const table = I18N[lang] || I18N.en || {};
    let s = table[key];
    if (s === undefined) s = (I18N.en || {})[key];
    if (s === undefined) s = key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) s = s.split('{' + k + '}').join(String(v));
    }
    return s;
  }

  class ApiError extends Error {
    constructor(message, code) {
      super(message);
      this.code = code || '';
    }
  }

  async function api(path, options = {}) {
    const headers = { 'X-Win95-Token': TOKEN };
    let body;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    const res = await fetch(path, {
      method: options.method || 'GET',
      headers,
      body,
      cache: 'no-store',
      credentials: 'same-origin',
    });
    let data = null;
    try { data = await res.json(); } catch (_) { /* not json */ }
    if (!res.ok) {
      const message = data && data.error ? data.error : res.statusText || 'HTTP ' + res.status;
      throw new ApiError(message, data && data.code ? data.code : 'http_' + res.status);
    }
    return data;
  }

  function h(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function osName(os) {
    switch (os) {
      case 'darwin': return 'macOS';
      case 'windows': return 'Windows';
      case 'linux': return 'Linux';
      default: return os || '?';
    }
  }

  function archName(arch) {
    switch (arch) {
      case 'arm64': case 'aarch64': return 'ARM64';
      case 'amd64': case 'x86_64': return 'x86-64';
      case '386': return 'x86';
      default: return (arch || '?').toUpperCase();
    }
  }

  function formatBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
    let i = -1;
    do { n /= 1024; i += 1; } while (n >= 1024 && i < units.length - 1);
    return (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)) + ' ' + units[i];
  }

  function formatSpeed(bps) {
    if (!bps || bps <= 0) return '';
    return formatBytes(bps) + '/s';
  }

  function formatDate(value) {
    if (!value) return '';
    const d = new Date(value);
    if (isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'short', day: 'numeric' }).format(d);
    } catch (_) {
      return d.toISOString().slice(0, 10);
    }
  }

  function usePercent(value) {
    const n = Math.max(0, Math.min(100, Number(value) || 0));
    return n.toFixed(0) + '%';
  }

  function errorMessage(err) {
    if (!err) return t('err_unknown');
    if (err.name === 'TypeError' || /failed to fetch|networkerror|load failed/i.test(err.message || '')) {
      return t('err_network');
    }
    const map = {
      bad_token: 'err_session',
      bad_origin: 'err_session',
      versions_failed: 'err_network',
      version_unavailable: 'err_version_unavailable',
      image_not_ready: 'err_image',
      image_invalid: 'err_image',
      image_sha_mismatch: 'err_image',
      image_missing: 'err_image',
      image_gpt_invalid: 'err_image',
      sha_fetch_failed: 'err_download',
      download_failed: 'err_download',
      download_finalize_failed: 'err_download',
      cache_cleanup_failed: 'err_download',
      sha_mismatch: 'err_download',
      size_mismatch: 'err_download',
      disk_open_failed: 'err_disk',
      write_failed: 'err_disk',
      sync_failed: 'err_disk',
      close_failed: 'err_disk',
      unmount_failed: 'err_disk',
      operation_busy: 'err_busy',
      backup_space: 'err_backup_space',
      backup_same_disk: 'err_backup_same',
      backup_no_writable: 'err_backup_no_disk',
      backup_disk_missing: 'err_backup_no_disk',
      backup_disk_changed: 'err_disk_changed',
      file_backup_unavailable: 'err_backup_files',
      disk_changed: 'err_disk_changed',
      disk_missing: 'err_disk_changed',
      confirmation_expired: 'err_confirmation_expired',
      phrase_mismatch: 'err_phrase',
      host_unsupported: 'err_host_unsupported',
      demo_mode: 'err_demo',
      no_update: 'err_no_update',
      no_platform_update: 'err_update',
      update_changed: 'err_update',
      update_check_failed: 'err_update',
      update_download_failed: 'err_update',
      update_failed: 'err_update',
      install_in_progress: 'err_install_busy',
      no_download: 'err_no_download',
      authorization_failed: 'err_auth',
      helper_no_result: 'err_auth',
    };
    if (map[err.code]) return t(map[err.code]);
    if (err.message) return err.message;
    return t('err_unknown');
  }

  const detailNoise = /context deadline exceeded|i\/o timeout|tls handshake timeout|client\.timeout|network is unreachable|no such host|connection (?:reset|refused)|download stalled for|download route timed out|network request timed out|all download routes failed/i;

  function errorDetail(message, friendly) {
    if (!message || message === friendly) return '';
    if (detailNoise.test(message)) return '';
    return message;
  }

  function blockReason(code) {
    const map = {
      unsupported_host_os: ['block_os_title', 'block_os_desc'],
      bios_needs_x86: ['block_bios_title', 'block_bios_desc'],
      arch_not_arm64: ['block_arch_title', 'block_arch_desc'],
    };
    const pair = map[code];
    if (!pair) return { title: t('blocked_title'), desc: code };
    return { title: t(pair[0]), desc: t(pair[1]) };
  }

  function diskBlockReason(code) {
    const map = {
      disk_system_online: 'disk_block_system',
      disk_too_small: 'disk_block_too_small',
      disk_read_only: 'disk_block_read_only',
      disk_virtual: 'disk_block_virtual',
    };
    return map[code] ? t(map[code]) : code;
  }

  function versionBlockReason(code) {
    const map = {
      missing_image: 'version_block_missing_image',
      missing_sha: 'version_block_missing_sha',
      image_size_invalid: 'version_block_bad_size',
    };
    return map[code] ? t(map[code]) : code;
  }

  function warningText(code) {
    const key = 'warning_' + code;
    const value = t(key);
    return value === key ? code : value;
  }

  function setText(node, text) {
    if (node) node.textContent = text;
  }

  function showToast(message, ms = 4200) {
    clearTimeout(state.toastTimer);
    el.toast.textContent = message;
    el.toast.hidden = false;
    state.toastTimer = window.setTimeout(() => { el.toast.hidden = true; }, ms);
  }

  function applyStatic() {
    document.documentElement.lang = lang;
    document.title = t('app_title');
    document.querySelectorAll('[data-i18n]').forEach((node) => {
      node.textContent = t(node.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-title]').forEach((node) => {
      node.title = t(node.getAttribute('data-i18n-title'));
    });
    document.querySelectorAll('[data-i18n-aria]').forEach((node) => {
      node.setAttribute('aria-label', t(node.getAttribute('data-i18n-aria')));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
      node.setAttribute('placeholder', t(node.getAttribute('data-i18n-placeholder')));
    });
    el.langSelect.value = lang;
  }

  function setLanguage(next, persist = true) {
    if (!SUPPORTED_LANGS.has(next) || next === lang) return;
    lang = next;
    applyStatic();
    renderAll();
    if (persist) {
      api('/api/settings', { method: 'POST', body: { language: lang } }).catch((err) => {
        showToast(errorMessage(err));
      });
    }
  }

  function renderAll() {
    renderUpdateBanner();
    renderHost();
    if (state.catalog) renderVersions();
    if (state.disks) renderDisks();
    if (state.downloadOp && state.downloading) renderDownload(state.downloadOp);
    updateFooter();
    updateVersionButtons();
    if (state.modal) renderModal();
  }

  function renderUpdateBanner() {
    const info = state.updateInfo;
    if (!info || !info.available || (state.snapshot && state.snapshot.demo)) {
      el.updateBanner.hidden = true;
      return;
    }
    el.updateBanner.hidden = false;
    el.updateBannerTitle.textContent = t('update_available', { version: info.latest });
    const notes = info.manifest && info.manifest.notes ? info.manifest.notes : '';
    el.updateBannerNotes.textContent = notes || t('update_available_hint');
  }

  function renderHost() {
    el.hostGrid.replaceChildren();
    const host = state.host;
    if (!host) {
      el.hostSummary.textContent = t('host_summary_bad');
      el.hostBlocked.hidden = false;
      el.hostBlockedList.replaceChildren(h('div', 'blocked-item', t('err_network')));
      el.welcomeNext.disabled = true;
      return;
    }
    const cells = [
      [t('host_os'), osName(host.os), true],
      [t('host_cpu'), archName(host.arch), host.arch === 'arm64'],
      [t('host_firmware'), host.firmware || (host.uefi ? 'UEFI' : 'BIOS'), !!host.uefi],
      [t('host_admin'), host.admin ? t('host_admin_yes') : t('host_admin_no'), true],
    ];
    for (const [key, value, good] of cells) {
      const cell = h('div', 'host-cell');
      cell.append(h('span', 'k', key));
      cell.append(h('span', 'v ' + (good ? 'ok' : 'bad'), value));
      el.hostGrid.append(cell);
    }
    el.hostSummary.textContent = host.productName || (host.supported ? t('host_summary_ok') : t('host_summary_bad'));
    if (host.supported) {
      el.hostBlocked.hidden = true;
      el.hostBlockedList.replaceChildren();
      el.welcomeNext.disabled = isInstallActive();
      return;
    }
    el.hostBlocked.hidden = false;
    el.hostBlockedList.replaceChildren();
    const codes = host.blockCodes && host.blockCodes.length ? host.blockCodes : ['unsupported_host_os'];
    for (const code of codes) {
      const reason = blockReason(code);
      const row = h('div', 'blocked-item');
      const img = h('img');
      img.src = '/assets/warn.svg';
      img.alt = '';
      img.width = 18;
      img.height = 18;
      const body = h('div');
      body.append(h('strong', '', reason.title));
      body.append(h('span', '', reason.desc));
      row.append(img, body);
      el.hostBlockedList.append(row);
    }
    el.welcomeNext.disabled = true;
  }

  function updateFooter() {
    const host = state.host;
    el.footerHost.textContent = host ? osName(host.os) + ' · ' + archName(host.arch) : '';
    el.footerAdmin.textContent = host ? (host.admin ? t('host_admin_yes') : t('host_admin_no')) : '';
    const op = state.snapshot && state.snapshot.operation;
    let status = t('status_ready');
    if (op && op.kind === 'install' && !op.finished) status = t('status_working');
    else if (op && op.kind === 'download' && !op.finished) status = t('status_downloading');
    if (state.snapshot && state.snapshot.demo) status += ' · ' + t('footer_demo');
    if (state.snapshot && state.snapshot.dryRun) status += ' · ' + t('footer_dry');
    el.footerStatus.textContent = status;
  }

  function isInstallActive() {
    const op = state.snapshot && state.snapshot.operation;
    return !!(op && op.kind === 'install' && !op.finished);
  }

  function showStep(name) {
    if (!steps[name]) return;
    state.currentStep = name;
    for (const [key, node] of Object.entries(steps)) node.classList.toggle('active', key === name);
    const idx = stepOrder.indexOf(name);
    for (const [key, tab] of Object.entries(tabs)) {
      const i = stepOrder.indexOf(key);
      tab.classList.toggle('active', key === name);
      tab.classList.toggle('done', i < idx || (name === 'install' && i < 3));
    }
    steps[name].scrollTop = 0;
    updateFooter();
  }

  async function loadVersions(refresh = false) {
    el.versionError.hidden = true;
    el.versionStatus.textContent = t('version_loading');
    if (!state.catalog) {
      el.versionList.replaceChildren(h('div', 'muted', t('version_loading')));
    }
    el.versionRefresh.disabled = true;
    try {
      const catalog = await api('/api/versions' + (refresh ? '?refresh=1' : ''));
      state.catalog = catalog;
      const ready = (catalog.versions || []).filter((v) => v.ready);
      if (!state.selectedTag || !ready.some((v) => v.tag === state.selectedTag)) {
        state.selectedTag = ready.length ? ready[0].tag : '';
      }
      renderVersions();
    } catch (err) {
      el.versionStatus.textContent = '';
      el.versionList.replaceChildren();
      showVersionError(errorMessage(err));
    } finally {
      if (!state.downloading) el.versionRefresh.disabled = false;
      updateVersionButtons();
    }
  }

  function showVersionError(message) {
    el.versionError.textContent = message;
    el.versionError.hidden = false;
  }

  function renderVersions() {
    el.versionList.replaceChildren();
    const catalog = state.catalog;
    if (!catalog) return;
    const versions = catalog.versions || [];
    el.versionStatus.textContent = t('version_fetch_note', {
      repo: catalog.repo || '',
      time: formatDate(catalog.fetchedAt),
    });
    if (!versions.length) {
      el.versionList.append(h('div', 'muted', t('version_empty')));
      updateVersionButtons();
      return;
    }
    let latestTag = versions.length ? versions[0].tag : '';
    versions.forEach((v) => {
      const ready = !!v.ready && !v.blockedCode;
      const item = h('label', 'version-item' + (ready ? '' : ' blocked') + (v.tag === state.selectedTag ? ' selected' : ''));
      const input = h('input');
      input.type = 'radio';
      input.name = 'version';
      input.value = v.tag;
      input.checked = v.tag === state.selectedTag;
      input.disabled = !ready || state.downloading;
      input.addEventListener('change', () => selectVersion(v.tag));
      const body = h('div', 'version-body');
      const nameRow = h('div', 'version-name');
      nameRow.append(h('span', '', v.name && v.name !== v.tag ? v.tag + ' · ' + v.name : v.tag));
      if (v.tag === latestTag) nameRow.append(h('span', 'badge latest', t('version_badge_latest')));
      if (v.prerelease) nameRow.append(h('span', 'badge pre', t('version_badge_pre')));
      nameRow.append(h('span', 'badge ' + (ready ? 'ready' : 'blocked'), ready ? t('version_badge_ready') : t('version_badge_blocked')));
      body.append(nameRow);
      const meta = h('div', 'version-meta');
      if (v.published) meta.append(h('span', '', formatDate(v.published)));
      if (v.image && v.image.size) meta.append(h('span', '', formatBytes(v.image.size)));
      meta.append(h('span', '', 'aarch64 UEFI'));
      body.append(meta);
      if (!ready) body.append(h('div', 'version-blocked-note', versionBlockReason(v.blockedCode)));
      item.append(input, body);
      if (!ready) {
        item.addEventListener('click', (ev) => {
          ev.preventDefault();
          showToast(t('version_not_installable'));
        });
      }
      el.versionList.append(item);
    });
    if (catalog.error) showVersionError(catalog.error);
    updateVersionButtons();
  }

  function selectedVersion() {
    if (!state.catalog) return null;
    return (state.catalog.versions || []).find((v) => v.tag === state.selectedTag) || null;
  }

  function selectVersion(tag) {
    const v = (state.catalog.versions || []).find((item) => item.tag === tag);
    if (!v || !v.ready) return;
    state.selectedTag = tag;
    state.prepare = null;
    renderVersions();
  }

  function updateVersionButtons() {
    const v = selectedVersion();
    const ready = !!(v && v.ready);
    el.versionNext.disabled = !ready || state.downloading || isInstallActive();
    el.versionBack.disabled = state.downloading || isInstallActive();
    el.versionRefresh.disabled = state.downloading || isInstallActive();
    el.versionNext.textContent = (state.snapshot && state.snapshot.image && state.snapshot.image.tag === state.selectedTag)
      ? t('continue_btn') : t('download_next');
  }

  async function downloadSelected() {
    const v = selectedVersion();
    if (!v || !v.ready) return;
    el.versionError.hidden = true;
    state.downloading = true;
    state.downloadOp = null;
    el.downloadPanel.hidden = false;
    el.downloadTitle.textContent = t('download_starting');
    el.downloadDetail.textContent = formatBytes(v.image ? v.image.size : 0);
    el.downloadBar.style.width = '0%';
    el.downloadPct.textContent = '0%';
    el.downloadCancel.disabled = false;
    updateVersionButtons();
    try {
      const op = await api('/api/download', { method: 'POST', body: { tag: v.tag } });
      state.awaitingDownloadId = op.id;
      state.downloadOp = op;
      state.downloadSample = null;
      renderDownload(op);
    } catch (err) {
      state.downloading = false;
      el.downloadPanel.hidden = true;
      showVersionError(errorMessage(err));
      updateVersionButtons();
    }
  }

  async function cancelDownload() {
    el.downloadCancel.disabled = true;
    try {
      await api('/api/download/cancel', { method: 'POST', body: {} });
    } catch (err) {
      showToast(errorMessage(err));
      el.downloadCancel.disabled = false;
    }
  }

  function renderDownload(op) {
    if (!op) return;
    el.downloadPanel.hidden = false;
    el.downloadBar.style.width = usePercent(op.progress);
    el.downloadPct.textContent = usePercent(op.progress);
    const key = op.messageKey || 'op_downloading';
    el.downloadTitle.textContent = t(key);
    el.downloadCancel.textContent = t('download_cancel');
    el.downloadCancel.disabled = op.finished || op.stage === 'cancelling';
    let detail = '';
    if (op.total > 0) {
      detail = formatBytes(op.done) + ' / ' + formatBytes(op.total);
      if (op.stage === 'downloading' && state.downloadSample) {
        const speed = formatSpeed(state.downloadSample.bps);
        if (speed) detail += ' · ' + speed;
      }
    } else if (op.stage === 'resolving') {
      detail = t('download_starting');
    }
    if (op.detail) detail += (detail ? ' · ' : '') + op.detail;
    el.downloadDetail.textContent = detail;
    if (op.stage === 'downloading' && !op.finished) {
      const now = Date.now();
      if (!state.downloadSample || state.downloadSample.id !== op.id || now - state.downloadSample.time > 3000) {
        state.downloadSample = { id: op.id, time: now, done: op.done, bps: 0 };
      } else if (now - state.downloadSample.time >= 300) {
        const dt = (now - state.downloadSample.time) / 1000;
        const delta = Math.max(0, op.done - state.downloadSample.done);
        state.downloadSample = { id: op.id, time: now, done: op.done, bps: delta / dt };
      }
    }
  }

  async function handleDownloadFinished(op) {
    state.downloading = false;
    state.downloadOp = null;
    state.awaitingDownloadId = '';
    if (op.ok) {
      el.downloadPanel.hidden = true;
      showToast(t('download_ready_toast'));
      updateVersionButtons();
      await loadDisks();
      showStep('disk');
      return;
    }
    el.downloadPanel.hidden = true;
    updateVersionButtons();
    if (op.stage === 'cancelled') showVersionError(t('err_download_cancelled'));
    else showVersionError(errorMessage({ code: op.errorCode, message: op.error }));
  }

  async function loadDisks() {
    el.diskError.hidden = true;
    el.diskStatus.textContent = t('disk_scanning');
    el.diskList.replaceChildren(h('div', 'muted', t('disk_scanning')));
    el.diskRefresh.disabled = true;
    try {
      const data = await api('/api/disks');
      state.disks = data.disks || [];
      if (state.selectedDiskId && !state.disks.some((d) => d.id === state.selectedDiskId && !d.blockedCode)) {
        state.selectedDiskId = '';
      }
      renderDisks();
      el.diskStatus.textContent = t('disk_count', { count: state.disks.length });
    } catch (err) {
      el.diskList.replaceChildren();
      el.diskStatus.textContent = '';
      showDiskError(errorMessage(err));
    } finally {
      el.diskRefresh.disabled = false;
      updateDiskButtons();
    }
  }

  function showDiskError(message) {
    el.diskError.textContent = message;
    el.diskError.hidden = false;
  }

  function selectedDisk() {
    return state.disks.find((d) => d.id === state.selectedDiskId) || null;
  }

  function selectedBackupDisk() {
    return state.disks.find((d) => d.id === state.backupDiskId) || null;
  }

  function usedBytes(disk) {
    if (!disk || !disk.volumes) return 0;
    return disk.volumes.reduce((sum, v) => sum + (v.mountPoint && !v.readOnly && v.used > 0 ? Number(v.used) : 0), 0);
  }

  function backupRequirement(disk, mode) {
    if (!disk || mode === 'none') return 0;
    if (mode === 'raw') return Number(disk.size) + (256 << 20);
    return usedBytes(disk) + (256 << 20);
  }

  function eligibleBackupDisks(disk, mode) {
    if (!disk || mode === 'none') return [];
    const need = backupRequirement(disk, mode);
    return state.disks.filter((d) => d.id !== disk.id && d.backupMount && Number(d.backupFree) >= need);
  }

  function renderDisks() {
    el.diskList.replaceChildren();
    if (!state.disks.length) {
      const empty = h('div', 'muted');
      empty.append(h('div', '', t('disk_none')));
      empty.append(h('div', '', t('disk_none_hint')));
      el.diskList.append(empty);
      el.backupSection.hidden = true;
      updateDiskButtons();
      return;
    }
    for (const disk of state.disks) {
      const blocked = !!disk.blockedCode;
      const selected = disk.id === state.selectedDiskId;
      const card = h('label', 'disk-card' + (blocked ? ' blocked' : '') + (selected ? ' selected' : ''));
      card.setAttribute('aria-disabled', blocked ? 'true' : 'false');
      const head = h('div', 'disk-head');
      const radio = h('input');
      radio.type = 'radio';
      radio.name = 'targetDisk';
      radio.checked = selected;
      radio.disabled = blocked || isInstallActive();
      radio.addEventListener('change', () => selectDisk(disk.id));
      const img = h('img');
      img.src = '/assets/disk.svg';
      img.alt = '';
      const title = h('div', 'disk-title');
      title.append(h('strong', '', disk.name || disk.model || disk.id));
      const sub = [disk.model, disk.bus].filter(Boolean).join(' · ');
      title.append(h('span', '', sub || disk.path || disk.id));
      head.append(radio, img, title, h('span', 'disk-size', formatBytes(disk.size)));
      card.append(head);

      const badges = h('div', 'disk-badges');
      if (disk.system) badges.append(h('span', 'badge blocked', t('disk_system_badge')));
      badges.append(h('span', 'badge ' + (disk.hasData ? 'pre' : 'ready'), disk.hasData ? t('disk_has_data') : t('disk_empty')));
      badges.append(h('span', 'badge', disk.removable ? t('disk_removable') : t('disk_internal')));
      if (disk.readOnly) badges.append(h('span', 'badge blocked', t('disk_read_only')));
      card.append(badges);

      if (disk.volumes && disk.volumes.length) {
        const list = h('ul', 'disk-volumes');
        for (const vol of disk.volumes.slice(0, 4)) {
          const li = h('li');
          const label = vol.name || vol.mountPoint || vol.fileSystem || '—';
          li.append(h('span', '', label));
          li.append(h('span', '', (vol.used ? formatBytes(vol.used) + ' / ' : '') + formatBytes(vol.size)));
          list.append(li);
        }
        card.append(list);
      }
      if (blocked) {
        card.append(h('div', 'disk-block-note', diskBlockReason(disk.blockedCode)));
        card.addEventListener('click', (ev) => {
          ev.preventDefault();
          showToast(diskBlockReason(disk.blockedCode));
        });
      } else if (!disk.hasData) {
        card.append(h('div', 'disk-empty-note', t('disk_empty_note')));
      }
      el.diskList.append(card);
    }
    renderBackup();
    updateDiskButtons();
  }

  function selectDisk(id) {
    const disk = state.disks.find((d) => d.id === id);
    if (!disk) return;
    if (disk.blockedCode) {
      showToast(diskBlockReason(disk.blockedCode));
      return;
    }
    state.selectedDiskId = id;
    state.prepare = null;
    if (disk.hasData) {
      state.backupMode = 'raw';
      let eligible = eligibleBackupDisks(disk, 'raw');
      if (!eligible.length) {
        state.backupMode = 'files';
        eligible = eligibleBackupDisks(disk, 'files');
      }
      if (!eligible.length) state.backupMode = 'none';
      state.backupDiskId = eligible.length ? eligible[0].id : '';
    } else {
      state.backupMode = 'none';
      state.backupDiskId = '';
    }
    renderDisks();
  }

  function renderBackup() {
    const disk = selectedDisk();
    el.backupSection.hidden = !(disk && disk.hasData);
    if (!disk || !disk.hasData) return;
    el.backupTargetSummary.textContent = (disk.name || disk.id) + ' · ' + formatBytes(disk.size) + ' · ' + formatBytes(usedBytes(disk));
    el.backupOptions.replaceChildren();
    const used = usedBytes(disk);
    const rawDisks = eligibleBackupDisks(disk, 'raw');
    const fileDisks = eligibleBackupDisks(disk, 'files');
    const modes = [
      {
        key: 'raw',
        title: t('backup_raw'),
        desc: t('backup_raw_desc', { size: formatBytes(backupRequirement(disk, 'raw')) }),
        enabled: rawDisks.length > 0,
        disabledText: t('backup_no_disk_space'),
      },
      {
        key: 'files',
        title: t('backup_files'),
        desc: used > 0 ? t('backup_files_desc', { size: formatBytes(backupRequirement(disk, 'files')) }) : t('backup_files_unavailable'),
        enabled: used > 0 && fileDisks.length > 0,
        disabledText: t('backup_no_disk_space'),
      },
      {
        key: 'none',
        title: t('backup_none'),
        desc: t('backup_none_desc'),
        enabled: true,
      },
    ];
    for (const mode of modes) {
      const label = h('label', 'backup-option' + (state.backupMode === mode.key ? ' selected' : '') + (mode.enabled ? '' : ' disabled'));
      const radio = h('input');
      radio.type = 'radio';
      radio.name = 'backupMode';
      radio.value = mode.key;
      radio.checked = state.backupMode === mode.key;
      radio.disabled = !mode.enabled;
      radio.addEventListener('change', () => {
        if (!mode.enabled) return;
        state.backupMode = mode.key;
        const eligible = eligibleBackupDisks(disk, mode.key);
        if (mode.key === 'none') state.backupDiskId = '';
        else if (!eligible.some((d) => d.id === state.backupDiskId)) state.backupDiskId = eligible.length ? eligible[0].id : '';
        renderBackup();
        updateDiskButtons();
      });
      const body = h('div');
      body.append(h('strong', '', mode.title));
      body.append(h('span', '', mode.enabled ? mode.desc : mode.disabledText));
      if (!mode.enabled && mode.key !== 'none') label.title = mode.disabledText;
      label.append(radio, body);
      el.backupOptions.append(label);
    }
    const mode = state.backupMode;
    el.backupDest.hidden = mode === 'none';
    if (mode !== 'none') {
      const candidates = eligibleBackupDisks(disk, mode);
      el.backupDiskSelect.replaceChildren();
      if (!candidates.length) {
        const opt = h('option', '', t('backup_no_disk'));
        opt.value = '';
        el.backupDiskSelect.append(opt);
        state.backupDiskId = '';
      } else {
        if (!candidates.some((d) => d.id === state.backupDiskId)) state.backupDiskId = candidates[0].id;
        for (const candidate of candidates) {
          const opt = h('option', '', (candidate.name || candidate.id) + ' — ' + formatBytes(candidate.backupFree));
          opt.value = candidate.id;
          opt.selected = candidate.id === state.backupDiskId;
          el.backupDiskSelect.append(opt);
        }
      }
      el.backupDestHint.textContent = t('backup_need_hint', { size: formatBytes(backupRequirement(disk, mode)) });
    }
    const dest = selectedBackupDisk();
    el.backupNotice.classList.toggle('danger', mode === 'none');
    const notice = mode === 'none' ? t('warning_no_backup_selected')
      : mode === 'files' ? t('warning_file_backup_not_bootable')
      : t('backup_raw_notice');
    el.backupNoticeText.textContent = notice + (dest && dest.system ? ' ' + t('warning_backup_on_system_disk') : '');
    updateDiskButtons();
  }

  function updateDiskButtons() {
    const disk = selectedDisk();
    let ok = !!disk && !disk.blockedCode && !isInstallActive() && !state.downloading;
    if (ok && disk.hasData && state.backupMode !== 'none') {
      const eligible = eligibleBackupDisks(disk, state.backupMode);
      ok = !!state.backupDiskId && eligible.some((d) => d.id === state.backupDiskId);
    }
    el.diskNext.disabled = !ok;
    el.diskBack.disabled = isInstallActive();
    el.diskRefresh.disabled = isInstallActive() || state.downloading;
  }

  async function prepareAndConfirm() {
    const disk = selectedDisk();
    if (!disk) return;
    el.diskError.hidden = true;
    el.diskNext.disabled = true;
    const oldText = el.diskNext.textContent;
    el.diskNext.textContent = t('confirm_preparing');
    try {
      const resp = await api('/api/install/prepare', {
        method: 'POST',
        body: {
          diskId: disk.id,
          fingerprint: disk.fingerprint,
          backupMode: disk.hasData ? state.backupMode : 'none',
          backupDiskId: disk.hasData && state.backupMode !== 'none' ? state.backupDiskId : '',
        },
      });
      state.prepare = resp;
      openFirstConfirm();
    } catch (err) {
      showDiskError(errorMessage(err));
    } finally {
      el.diskNext.textContent = oldText;
      updateDiskButtons();
    }
  }

  function addModalRow(container, key, value, danger = false) {
    const row = h('div', 'summary-row');
    row.append(h('span', 'summary-key', key));
    const val = h('span', 'summary-val', value);
    if (danger) val.style.color = 'var(--danger)';
    row.append(val);
    container.append(row);
  }

  function fillWarnings(container, codes) {
    container.replaceChildren();
    if (!codes || !codes.length) {
      container.hidden = true;
      return;
    }
    container.hidden = false;
    for (const code of codes) container.append(h('div', 'warning-line', warningText(code)));
  }

  function openFirstConfirm() {
    const data = state.prepare;
    if (!data) return;
    openModal({
      titleKey: 'confirm_title',
      closable: true,
      build(body, actions) {
        body.append(h('p', '', t('confirm_intro')));
        const summary = h('div', 'modal-summary');
        const disk = data.disk;
        addModalRow(summary, t('confirm_summary_disk'), disk.name || disk.id);
        addModalRow(summary, t('confirm_summary_size'), formatBytes(disk.size));
        addModalRow(summary, t('confirm_summary_data'), disk.hasData ? t('confirm_data_yes') : t('confirm_data_no'));
        let backup = t('confirm_backup_none');
        if (data.backupDisk && state.prepare && data.disk.hasData) {
          const mode = state.backupMode;
          backup = (mode === 'files' ? t('confirm_backup_files') : t('confirm_backup_raw')) + ' → ' +
            (data.backupDisk.name || data.backupDisk.id) + ' · ' + formatBytes(data.backupDisk.backupFree);
        }
        addModalRow(summary, t('confirm_summary_backup'), backup, disk.hasData && state.backupMode === 'none');
        if (disk.serial) addModalRow(summary, t('confirm_summary_serial'), disk.serial);
        body.append(summary);
        if (data.warnings && data.warnings.length) {
          body.append(h('p', 'ui-text', t('warnings_title')));
          const warnings = h('div', 'modal-warnings');
          for (const code of data.warnings) warnings.append(h('div', '', warningText(code)));
          body.append(warnings);
        }
        if (disk.hasData && state.backupMode === 'none') {
          body.append(h('p', '', t('confirm_no_backup_warning')));
        }
        const back = h('button', 'btn', t('confirm_go_back'));
        back.type = 'button';
        back.addEventListener('click', closeModal);
        const next = h('button', 'btn primary', t('confirm_continue'));
        next.type = 'button';
        next.addEventListener('click', openSecondConfirm);
        const spacer = h('span', 'nav-spacer');
        actions.append(back, spacer, next);
        requestAnimationFrame(() => next.focus());
      },
    });
  }

  function openSecondConfirm() {
    const data = state.prepare;
    if (!data) return;
    const phrase = data.expectedPhrase;
    openModal({
      titleKey: 'confirm_double_title',
      closable: true,
      build(body, actions) {
        body.append(h('p', '', t('confirm_double_intro')));
        body.append(h('p', 'ui-text', t('confirm_phrase_label') + ' '));
        body.lastChild.append(h('span', 'phrase-target', phrase));
        const input = h('input', 'phrase-box');
        input.type = 'text';
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.setAttribute('aria-label', t('confirm_phrase_label'));
        input.dataset.autofocus = '1';
        body.append(input);
        body.append(h('p', 'ui-text', t('confirm_warn_final')));
        const errBox = h('div', 'inline-error');
        errBox.hidden = true;
        body.append(errBox);
        const cancel = h('button', 'btn', t('cancel'));
        cancel.type = 'button';
        cancel.addEventListener('click', closeModal);
        const start = h('button', 'btn danger', t('confirm_start'));
        start.type = 'button';
        start.disabled = true;
        const check = () => {
          start.disabled = input.value.trim().toUpperCase() !== phrase.toUpperCase();
        };
        input.addEventListener('input', check);
        input.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' && !start.disabled) start.click();
        });
        start.addEventListener('click', async () => {
          if (start.disabled) return;
          start.disabled = true;
          cancel.disabled = true;
          input.disabled = true;
          start.textContent = t('confirm_starting');
          errBox.hidden = true;
          try {
            const op = await api('/api/install/start', {
              method: 'POST',
              body: {
                versionTag: (state.snapshot && state.snapshot.image && state.snapshot.image.tag) || state.selectedTag,
                diskId: data.disk.id,
                fingerprint: data.disk.fingerprint,
                backupMode: data.disk.hasData ? state.backupMode : 'none',
                backupDiskId: data.disk.hasData && state.backupMode !== 'none' ? state.backupDiskId : '',
                confirm: input.value.trim(),
                nonce: data.nonce,
              },
            });
            closeModal();
            state.snapshot.operation = op;
            showStep('install');
            renderInstallProgress(op);
            updateFooter();
          } catch (err) {
            errBox.textContent = errorMessage(err);
            errBox.hidden = false;
            start.disabled = false;
            cancel.disabled = false;
            input.disabled = false;
            start.textContent = t('confirm_start');
          }
        });
        const spacer = h('span', 'nav-spacer');
        actions.append(cancel, spacer, start);
      },
    });
  }

  function openModal(opts) {
    state.modal = opts;
    renderModal();
  }

  function renderModal() {
    const opts = state.modal;
    el.modalRoot.replaceChildren();
    if (!opts) return;
    const overlay = h('div', 'overlay');
    const win = h('div', 'modal-window');
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    const bar = h('div', 'modal-titlebar');
    bar.append(h('span', '', t(opts.titleKey)));
    const close = h('button', 'modal-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', t('close'));
    close.addEventListener('click', closeModal);
    if (opts.closable === false) close.disabled = true;
    bar.append(close);
    const body = h('div', 'modal-body kaiti');
    const actions = h('div', 'modal-actions');
    opts.build(body, actions);
    if (!actions.childNodes.length) actions.hidden = true;
    win.append(bar, body, actions);
    overlay.append(win);
    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay && opts.closable !== false) closeModal();
    });
    el.modalRoot.append(overlay);
    requestAnimationFrame(() => {
      const target = win.querySelector('[data-autofocus]') ||
        win.querySelector('.modal-actions .btn:not(:disabled)') ||
        win.querySelector('.modal-close:not(:disabled)');
      if (target) target.focus();
    });
  }

  function closeModal() {
    const opts = state.modal;
    if (opts && opts.closable === false) return;
    state.modal = null;
    el.modalRoot.replaceChildren();
  }

  function openHelp() {
    openModal({
      titleKey: 'help_title',
      closable: true,
      build(body, actions) {
        const wrap = h('div', 'help-content');
        wrap.append(h('h3', '', t('help_heading')));
        wrap.append(h('p', 'ui-text', t('help_text')));
        const ul = h('ul');
        ul.append(h('li', '', t('help_l1')));
        ul.append(h('li', '', t('help_l2')));
        ul.append(h('li', '', t('help_l3')));
        ul.append(h('li', '', t('help_l4')));
        wrap.append(ul);
        const info = h('p', 'ui-text muted', 'Windows 95 Linux Installer ' + APP_VERSION);
        wrap.append(info);
        const update = state.updateInfo;
        if (update && update.available) wrap.append(h('p', 'ui-text', t('help_update_available', { version: update.latest })));
        else wrap.append(h('p', 'ui-text', t('help_update_latest', { version: APP_VERSION })));
        body.append(wrap);
        const ok = h('button', 'btn primary', t('close'));
        ok.type = 'button';
        ok.addEventListener('click', closeModal);
        actions.append(h('span', 'nav-spacer'), ok);
      },
    });
  }

  function renderInstallProgress(op) {
    el.installView.hidden = false;
    el.successView.hidden = true;
    el.failureView.hidden = true;
    const pct = usePercent(op.progress);
    el.installBar.style.width = pct;
    el.installPct.textContent = pct;
    el.installStage.textContent = t(op.messageKey || 'op_preparing');
    let detail = '';
    if (op.total > 0) detail = formatBytes(op.done) + ' / ' + formatBytes(op.total);
    if (op.detail) detail += (detail ? ' · ' : '') + op.detail;
    el.installDetail.textContent = detail;
    renderStageTrack(op.stage);
    updateFooter();
  }

  function stageBucket(stage) {
    switch (stage) {
      case 'verifying_image': case 'preparing': case 'authorizing': case 'preflight': case 'verify_image':
        return 0;
      case 'backup': return 1;
      case 'unmount': return 2;
      case 'write': return 3;
      case 'readback': return 4;
      case 'gpt': case 'sync': case 'done': return 5;
      default: return 0;
    }
  }

  function renderStageTrack(stage) {
    const labels = [t('stage_verify'), t('stage_backup'), t('stage_unmount'), t('stage_write'), t('stage_readback'), t('stage_finalize')];
    const current = stageBucket(stage);
    if (el.stageTrack.childNodes.length !== labels.length) {
      el.stageTrack.replaceChildren();
      for (let i = 0; i < labels.length; i += 1) {
        el.stageTrack.append(h('div', 'stage-chip', labels[i]));
      }
    }
    [...el.stageTrack.children].forEach((chip, i) => {
      chip.textContent = labels[i];
      chip.classList.toggle('active', i === current);
      chip.classList.toggle('done', i < current || stage === 'done');
    });
  }

  function renderInstallResult(op) {
    el.installView.hidden = true;
    el.successView.hidden = true;
    el.failureView.hidden = true;
    if (op.ok) {
      el.successView.hidden = false;
      el.successSummary.replaceChildren();
      addModalRow(el.successSummary, t('success_summary_disk'), op.targetDisk || (state.prepare && state.prepare.disk.name) || '—');
      const version = (state.snapshot && state.snapshot.image && state.snapshot.image.tag) || state.selectedTag || '—';
      addModalRow(el.successSummary, t('success_summary_version'), version);
      const backup = op.backupPath || t('success_no_backup');
      addModalRow(el.successSummary, t('success_summary_backup'), backup);
      fillWarnings(el.successWarnings, op.warnings || []);
      updateFooter();
    } else {
      el.failureView.hidden = false;
      el.failureIntro.textContent = t('failure_intro');
      const friendly = errorMessage({ code: op.errorCode, message: op.error });
      const detail = errorDetail(op.error, friendly);
      el.failureDetail.textContent = friendly + (detail ? '\n' + detail : '');
      const stage = op.stage || '';
      const partial = ['write', 'readback', 'gpt', 'sync'].includes(stage) ||
        /write|partially|partially written/i.test(op.error || '');
      el.failurePartial.hidden = !partial;
      updateFooter();
    }
    showStep('install');
    tabs.install.classList.add('done');
  }

  function handleOperation(op) {
    if (!op) return;
    if (op.kind === 'download') {
      if (!op.finished) {
        state.downloading = true;
        state.downloadOp = op;
        if (!state.awaitingDownloadId) state.awaitingDownloadId = op.id;
        if (state.currentStep !== 'version') showStep('version');
        renderDownload(op);
        updateVersionButtons();
        return;
      }
      if (state.awaitingDownloadId === op.id) {
        handleDownloadFinished(op);
      }
      return;
    }
    if (op.kind === 'install') {
      if (!op.finished) {
        if (state.currentStep !== 'install') showStep('install');
        renderInstallProgress(op);
        return;
      }
      if (state.resultOpId !== op.id) {
        state.resultOpId = op.id;
        renderInstallResult(op);
      }
    }
  }

  async function pollState() {
    if (state.polling) return;
    state.polling = true;
    try {
      const snapshot = await api('/api/state');
      state.snapshot = snapshot;
      state.host = snapshot.host;
      updateFooter();
      handleOperation(snapshot.operation);
    } catch (_) {
      /* app may have quit after OTA */
    } finally {
      state.polling = false;
    }
  }

  async function checkUpdate() {
    if (state.snapshot && state.snapshot.demo) return;
    try {
      state.updateInfo = await api('/api/update/check');
      renderUpdateBanner();
    } catch (err) {
      state.updateInfo = { available: false, current: APP_VERSION, latest: APP_VERSION, error: errorMessage(err) };
    }
  }

  function openUpdateModal() {
    const info = state.updateInfo;
    if (!info || !info.available) return;
    openModal({
      titleKey: 'update_confirm_title',
      closable: true,
      build(body, actions) {
        body.append(h('p', '', t('update_confirm_text', { current: info.current, version: info.latest })));
        if (info.manifest && info.manifest.notes) {
          body.append(h('p', 'ui-text', info.manifest.notes));
        }
        body.append(h('p', 'ui-text', t('update_confirm_warn')));
        const cancel = h('button', 'btn', t('cancel'));
        cancel.type = 'button';
        cancel.addEventListener('click', closeModal);
        const go = h('button', 'btn primary', t('update_now'));
        go.type = 'button';
        go.addEventListener('click', () => applyUpdate(info));
        actions.append(cancel, h('span', 'nav-spacer'), go);
        requestAnimationFrame(() => go.focus());
      },
    });
  }

  async function applyUpdate(info) {
    openModal({
      titleKey: 'update_title',
      closable: false,
      build(body) {
        body.append(h('p', '', t('update_installing', { version: info.latest })));
        body.append(h('p', 'ui-text busy-dots', t('update_downloading')));
        body.append(h('p', 'ui-text', t('update_do_not_close')));
      },
    });
    try {
      await api('/api/update/apply', { method: 'POST', body: { version: info.latest } });
      openModal({
        titleKey: 'update_title',
        closable: false,
        build(body) {
          body.append(h('p', '', t('update_restarting')));
          body.append(h('p', 'ui-text', t('update_restarting_hint')));
        },
      });
    } catch (err) {
      openModal({
        titleKey: 'update_title',
        closable: true,
        build(body, actions) {
          body.append(h('p', 'ui-text', t('update_failed_text')));
          body.append(h('p', 'ui-text', errorMessage(err)));
          const ok = h('button', 'btn primary', t('close'));
          ok.type = 'button';
          ok.addEventListener('click', closeModal);
          actions.append(h('span', 'nav-spacer'), ok);
        },
      });
    }
  }

  function quitFlow() {
    if (isInstallActive()) {
      showToast(t('quit_install_blocked'));
      return;
    }
    openModal({
      titleKey: 'quit_confirm_title',
      closable: true,
      build(body, actions) {
        body.append(h('p', '', t('quit_confirm_text')));
        const cancel = h('button', 'btn', t('cancel'));
        cancel.type = 'button';
        cancel.addEventListener('click', closeModal);
        const quit = h('button', 'btn danger', t('quit'));
        quit.type = 'button';
        quit.addEventListener('click', async () => {
          quit.disabled = true;
          cancel.disabled = true;
          try {
            await api('/api/quit', { method: 'POST', body: {} });
            openModal({
              titleKey: 'quit_done_title',
              closable: false,
              build(body2, actions2) {
                body2.append(h('p', '', t('quit_done_text')));
                const close = h('button', 'btn primary', t('close_page'));
                close.type = 'button';
                close.addEventListener('click', () => {
                  window.close();
                  close.disabled = true;
                });
                actions2.append(h('span', 'nav-spacer'), close);
              },
            });
          } catch (err) {
            closeModal();
            showToast(errorMessage(err));
          }
        });
        actions.append(cancel, h('span', 'nav-spacer'), quit);
        requestAnimationFrame(() => quit.focus());
      },
    });
  }

  async function retryFromFailure() {
    state.prepare = null;
    el.downloadPanel.hidden = true;
    await loadDisks();
    showStep('disk');
  }

  function bind() {
    el.langSelect.addEventListener('change', () => setLanguage(el.langSelect.value, true));
    el.helpBtn.addEventListener('click', openHelp);
    el.quitBtn.addEventListener('click', quitFlow);
    el.welcomeQuit.addEventListener('click', quitFlow);
    el.welcomeNext.addEventListener('click', () => {
      if (!state.host || !state.host.supported) return;
      showStep('version');
      if (!state.catalog) loadVersions(false);
    });
    el.versionRefresh.addEventListener('click', () => loadVersions(true));
    el.versionBack.addEventListener('click', () => {
      if (state.downloading) return;
      showStep('welcome');
    });
    el.versionNext.addEventListener('click', downloadSelected);
    el.downloadCancel.addEventListener('click', cancelDownload);
    el.diskRefresh.addEventListener('click', loadDisks);
    el.diskBack.addEventListener('click', () => {
      if (isInstallActive()) return;
      showStep('version');
    });
    el.diskNext.addEventListener('click', prepareAndConfirm);
    el.successQuit.addEventListener('click', quitFlow);
    el.failureQuit.addEventListener('click', quitFlow);
    el.failureRetry.addEventListener('click', retryFromFailure);
    el.updateNowBtn.addEventListener('click', openUpdateModal);
    el.backupDiskSelect.addEventListener('change', () => {
      state.backupDiskId = el.backupDiskSelect.value;
      renderBackup();
      updateDiskButtons();
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') closeModal();
    });
  }

  async function init() {
    bind();
    try {
      const snapshot = await api('/api/state');
      state.snapshot = snapshot;
      state.host = snapshot.host;
      state.updateInfo = null;
      const preferred = snapshot.settings && snapshot.settings.language;
      if (SUPPORTED_LANGS.has(preferred)) lang = preferred;
      applyStatic();
      renderUpdateBanner();
      renderHost();
      if (snapshot.demo) showToast(t('demo_banner'), 6000);
      else if (snapshot.dryRun) showToast(t('dry_run_banner'), 6000);
      const op = snapshot.operation;
      if (op && op.kind === 'install') {
        showStep('install');
        if (op.finished) {
          state.resultOpId = op.id;
          renderInstallResult(op);
        } else {
          renderInstallProgress(op);
        }
      } else if (op && op.kind === 'download' && !op.finished) {
        state.downloading = true;
        state.downloadOp = op;
        state.awaitingDownloadId = op.id;
        showStep('version');
        renderDownload(op);
        loadVersions(false);
      }
      updateFooter();
      updateVersionButtons();
      updateDiskButtons();
    } catch (err) {
      showToast(errorMessage(err), 8000);
      el.welcomeNext.disabled = true;
    }
    checkUpdate();
    window.setInterval(pollState, 900);
  }

  init();
})();
