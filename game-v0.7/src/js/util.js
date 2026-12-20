/* 通用工具：数学、噪声、提示 */
(function (global) {
  'use strict';
  function hash2(ix, iz, seed) {
    let h = (ix | 0) * 374761393 + (iz | 0) * 668265263 + (seed | 0) * 1442695041;
    h = (h ^ (h >>> 13)) >>> 0;
    h = Math.imul(h, 1274126177) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
    return h / 4294967296;
  }
  function smooth(t) { return t * t * (3 - 2 * t); }
  const U = {
    clamp(v, a, b) { return v < a ? a : (v > b ? b : v); },
    lerp(a, b, t) { return a + (b - a) * t; },
    rand(a, b) { return a + Math.random() * (b - a); },
    randInt(a, b) { return Math.floor(U.rand(a, b + 1)); },
    fmt(n) { return Math.floor(n).toLocaleString('zh-CN'); },
    now() { return Date.now(); },
    smoothstep(a, b, x) {
      if (a === b) return x < a ? 0 : 1;
      const t = U.clamp((x - a) / (b - a), 0, 1);
      return t * t * (3 - 2 * t);
    },
    hash2,
    // 平滑值噪声 0..1
    valueNoise(x, z, seed) {
      const ix = Math.floor(x), iz = Math.floor(z);
      const fx = smooth(x - ix), fz = smooth(z - iz);
      const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
      const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
      return U.lerp(U.lerp(a, b, fx), U.lerp(c, d, fx), fz);
    },
    fbm(x, z, seed, oct) {
      let v = 0, amp = 0.5, f = 1, tot = 0;
      for (let i = 0; i < (oct || 3); i++) {
        v += U.valueNoise(x * f, z * f, seed + i * 97) * amp;
        tot += amp; amp *= 0.5; f *= 2.03;
      }
      return v / tot;
    },
    seeded(seed) {
      let s = seed >>> 0 || 1;
      return function () {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
      };
    },
    pick(arr, rnd) { return arr[Math.floor((rnd ? rnd() : Math.random()) * arr.length) % arr.length]; },
    escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    },
    toast(msg, kind) {
      const box = document.getElementById('toast');
      if (!box) return;
      const el = document.createElement('div');
      el.className = 'toast' + (kind ? ' ' + kind : '');
      el.textContent = msg;
      box.appendChild(el);
      setTimeout(() => { el.style.opacity = '0'; }, 2600);
      setTimeout(() => { el.remove(); }, 3000);
    },
    el(tag, cls, text) {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    }
  };
  global.MCU = U;
})(window);
