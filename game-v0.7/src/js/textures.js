/* 贴图：本机 Minecraft 方块贴图（assets/textures/mc）+ 程序生成的像素风材质/匾额文字 */
(function (global) {
  'use strict';
  const T = global.THREE;

  // 来自本机 Minecraft 1.21.10 客户端 jar 的方块贴图
  const NAMES = [
    'grass_block_top', 'grass_block_side', 'dirt', 'dirt_path_top', 'stone', 'cobblestone',
    'mossy_cobblestone', 'stone_bricks', 'bricks', 'sandstone', 'oak_planks', 'dark_oak_planks',
    'spruce_planks', 'oak_log', 'oak_log_top', 'oak_leaves', 'dark_oak_leaves', 'spruce_leaves',
    'sand', 'gravel', 'clay', 'water_still', 'wheat_stage7', 'farmland', 'hay_block_side',
    'glass', 'white_wool', 'gold_block', 'iron_block', 'smooth_stone', 'red_wool', 'bookshelf',
    'lantern', 'moss_block', 'azalea_leaves', 'poppy', 'dandelion', 'cornflower', 'oxeye_daisy',
    'pink_tulip', 'lily_pad'
  ];
  // 原版中为灰度、需按生物群系/水色着色的贴图
  const TINTS = {
    grass_block_top: 0x8fc06a,
    grass_block_side: 0x8fc06a,
    oak_leaves: 0x6fa347,
    dark_oak_leaves: 0x4f7f38,
    spruce_leaves: 0x3d6b4a,
    azalea_leaves: 0xd98fa8,
    water_still: 0x3f8fd0
  };
  const FALLBACK = {
    grass_block_top: '#8fc06a', grass_block_side: '#7a5a3a', dirt: '#7a5536', dirt_path_top: '#9a7f4a',
    stone: '#8a8a8a', cobblestone: '#7f7f7f', stone_bricks: '#8f8f8f', oak_planks: '#b08a52',
    dark_oak_planks: '#4a3018', spruce_planks: '#7a5a34', oak_log: '#6b5230', oak_log_top: '#9a8050',
    oak_leaves: '#4f7f38', water_still: '#3f8fd0', wheat_stage7: '#c8b24a', farmland: '#5a3a22',
    sand: '#e2d4a2', gravel: '#8a8478', gold_block: '#f0c83c', red_wool: '#a02a20', white_wool: '#eeeae0',
    moss_block: '#5a7f3a', lily_pad: '#3f8f4a'
  };

  const BASE = 'assets/textures/mc/';
  const raw = {};       // name -> Texture
  const matCache = {};
  let loaded = false;

  function setupTex(tex) {
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.magFilter = T.NearestFilter;
    tex.minFilter = T.NearestMipmapNearestFilter;
    tex.generateMipmaps = true;
    tex.colorSpace = T.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  function fallbackTex(name) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 16;
    const ctx = cv.getContext('2d');
    const col = FALLBACK[name] || '#888888';
    ctx.fillStyle = col; ctx.fillRect(0, 0, 16, 16);
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = 'rgba(0,0,0,' + (Math.random() * 0.14).toFixed(2) + ')';
      ctx.fillRect(Math.floor(Math.random() * 16), Math.floor(Math.random() * 16), 1, 1);
    }
    return setupTex(new T.CanvasTexture(cv));
  }

  function loadOne(name) {
    return new Promise(function (resolve) {
      const img = new Image();
      img.onload = function () {
        try {
          const tex = new T.Texture(img);
          resolve(setupTex(tex));
        } catch (e) { resolve(fallbackTex(name)); }
      };
      img.onerror = function () { resolve(fallbackTex(name)); };
      img.src = BASE + name + '.png';
    });
  }

  function loadAll() {
    if (loaded) return Promise.resolve();
    return Promise.all(NAMES.map(function (n) {
      return loadOne(n).then(function (t) { raw[n] = t; });
    })).then(function () { loaded = true; });
  }

  // 取（带缓存的）材质。opts: {tint, transparent, opacity, alphaTest, side, basic, depthWrite, emissive}
  function mat(name, opts) {
    opts = opts || {};
    const key = name + '|' + JSON.stringify(opts);
    if (matCache[key]) return matCache[key];
    const map = raw[name] || (raw[name] = fallbackTex(name));
    const tint = opts.tint != null ? opts.tint : (TINTS[name] != null ? TINTS[name] : 0xffffff);
    const params = {
      map: map,
      color: tint,
      transparent: !!opts.transparent,
      opacity: opts.opacity != null ? opts.opacity : 1,
      alphaTest: opts.alphaTest || 0,
      side: opts.side != null ? opts.side : T.FrontSide,
      depthWrite: opts.depthWrite != null ? opts.depthWrite : true
    };
    let m;
    if (opts.basic) {
      m = new T.MeshBasicMaterial(params);
    } else {
      m = new T.MeshLambertMaterial(params);
      if (opts.emissive) m.emissive = new T.Color(opts.emissive);
    }
    matCache[key] = m;
    return m;
  }

  /* ---------- 程序生成像素贴图 ---------- */
  function canvasTex(w, h, draw) {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    draw(ctx, w, h);
    const tex = new T.CanvasTexture(cv);
    tex.colorSpace = T.SRGBColorSpace;
    tex.magFilter = T.NearestFilter;
    tex.minFilter = T.LinearFilter;
    tex.generateMipmaps = false;
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    return tex;
  }

  const canvasCache = {};
  function cached(key, make) {
    if (canvasCache[key]) return canvasCache[key];
    return (canvasCache[key] = make());
  }

  // 粉墙（白墙）
  function plasterMat() {
    return cached('mat:plaster', function () {
      const tex = canvasTex(32, 32, function (ctx, w, h) {
        ctx.fillStyle = '#ece2cc'; ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 150; i++) {
          const x = Math.floor(Math.random() * w), y = Math.floor(Math.random() * h);
          const d = Math.random() < 0.5 ? 255 : 0;
          ctx.fillStyle = 'rgba(' + d + ',' + d + ',' + d + ',' + (0.04 + Math.random() * 0.06).toFixed(2) + ')';
          ctx.fillRect(x, y, 1, 1);
        }
        ctx.fillStyle = 'rgba(90,70,40,0.10)'; ctx.fillRect(0, h - 3, w, 3);
      });
      return new T.MeshLambertMaterial({ map: tex });
    });
  }

  const ROOF_PAL = {
    grey: ['#525c66', '#76838e', '#333b43', '#95a2ad'],
    green: ['#2f6247', '#4f9a70', '#214834', '#7cc79a'],
    gold: ['#a97a1f', '#d9a93a', '#7a5612', '#f3d06a'],
    red: ['#7d241b', '#a83a2c', '#5c1912', '#cf5a48']
  };
  function roofMat(kind) {
    kind = kind || 'grey';
    return cached('mat:roof:' + kind, function () {
      const pal = ROOF_PAL[kind] || ROOF_PAL.grey;
      const tex = canvasTex(16, 16, function (ctx, w, h) {
        ctx.fillStyle = pal[0]; ctx.fillRect(0, 0, w, h);
        for (let y = 0; y < h; y += 4) {
          // 每行瓦片的弧形高光与阴影
          for (let x = 0; x < w; x += 4) {
            ctx.fillStyle = pal[2]; ctx.fillRect(x, y + 3, 4, 1);
            ctx.fillStyle = pal[1]; ctx.fillRect(x, y, 1, 3);
            ctx.fillStyle = pal[3]; ctx.fillRect(x + 1, y, 1, 2);
            if (Math.random() < 0.18) { ctx.fillStyle = pal[2]; ctx.fillRect(x + 2, y + 1, 1, 1); }
          }
        }
      });
      return new T.MeshLambertMaterial({ map: tex, side: T.DoubleSide });
    });
  }

  // 木格窗（暖黄窗纸 + 深色窗棂）
  function latticeMat(lit) {
    return cached('mat:lattice:' + (lit ? 'lit' : 'dim'), function () {
      const tex = canvasTex(24, 24, function (ctx, w, h) {
        ctx.fillStyle = lit ? '#f4dd9a' : '#d8c48a'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(120,80,30,0.18)';
        for (let i = 0; i < 12; i++) ctx.fillRect(Math.floor(Math.random() * w), Math.floor(Math.random() * h), 1, 1);
        ctx.fillStyle = '#4a2e18';
        for (let x = 0; x < w; x += 6) ctx.fillRect(x, 0, 2, h);
        for (let y = 0; y < h; y += 6) ctx.fillRect(0, y, w, 2);
        ctx.strokeStyle = '#2e1c0e'; ctx.lineWidth = 2; ctx.strokeRect(1, 1, w - 2, h - 2);
      });
      return new T.MeshBasicMaterial({ map: tex });
    });
  }

  function drawTextFit(ctx, text, x, y, maxW, size, fill, font) {
    ctx.font = 'bold ' + size + 'px ' + (font || '"KaiTi","STKaiti","Kaiti SC","Songti SC","SimSun",serif');
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y, maxW);
  }

  // 匾额：横匾 / 竖匾 / 木牌
  // opts: {vertical, wood, w, h, fs}
  function plaqueMat(text, opts) {
    opts = opts || {};
    const vertical = !!opts.vertical;
    const key = 'mat:plaque:' + text + ':' + JSON.stringify(opts);
    return cached(key, function () {
      const cw = vertical ? 128 : 512, ch = vertical ? 512 : 144;
      const tex = canvasTex(cw, ch, function (ctx, w, h) {
        if (opts.wood) {
          ctx.fillStyle = '#7a5230'; ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = '#5e3d22';
          for (let y = 8; y < h; y += 16) ctx.fillRect(0, y, w, 1);
          ctx.strokeStyle = '#3d2714'; ctx.lineWidth = 10; ctx.strokeRect(5, 5, w - 10, h - 10);
        } else {
          ctx.fillStyle = '#2b140d'; ctx.fillRect(0, 0, w, h);
          const g = ctx.createLinearGradient(0, 0, 0, h);
          g.addColorStop(0, 'rgba(120,60,20,0.35)'); g.addColorStop(1, 'rgba(0,0,0,0.25)');
          ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = '#d9b45b'; ctx.lineWidth = 12; ctx.strokeRect(6, 6, w - 12, h - 12);
          ctx.strokeStyle = '#8a6420'; ctx.lineWidth = 3; ctx.strokeRect(16, 16, w - 32, h - 32);
        }
        if (vertical) {
          const chars = Array.from(String(text));
          const n = chars.length;
          const fs = opts.fs || Math.min(96, Math.floor((h - 70) / n * 0.92));
          chars.forEach(function (c, i) {
            drawTextFit(ctx, c, w / 2, 40 + (h - 70) * (i + 0.5) / n, w - 44, fs, opts.wood ? '#f3e3b5' : '#f6d98a');
          });
        } else {
          const fs = opts.fs || (String(text).length <= 2 ? 88 : (String(text).length === 3 ? 76 : 62));
          drawTextFit(ctx, text, w / 2, h / 2 + 2, w - 56, fs, opts.wood ? '#f3e3b5' : '#f6d98a');
        }
      });
      return new T.MeshBasicMaterial({ map: tex, transparent: false });
    });
  }

  // 竖幅布幌（如「救死扶伤」）
  function bannerMat(text, bg, fg) {
    const key = 'mat:banner:' + text + ':' + bg + ':' + fg;
    return cached(key, function () {
      const tex = canvasTex(128, 384, function (ctx, w, h) {
        ctx.fillStyle = bg || '#9c2b20'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        for (let i = 0; i < 40; i++) ctx.fillRect(Math.floor(Math.random() * w), Math.floor(Math.random() * h), 1, 3);
        ctx.strokeStyle = fg || '#e8c66a'; ctx.lineWidth = 8; ctx.strokeRect(6, 6, w - 12, h - 12);
        const chars = Array.from(String(text));
        const n = chars.length;
        const fs = Math.min(84, Math.floor((h - 50) / n * 0.9));
        chars.forEach(function (c, i) {
          drawTextFit(ctx, c, w / 2, 25 + (h - 50) * (i + 0.5) / n, w - 40, fs, fg || '#f6d98a');
        });
      });
      return new T.MeshLambertMaterial({ map: tex, side: T.DoubleSide });
    });
  }

  // 草叶/花丛贴图（直接用 MC 的植物贴图）
  function plantMat(name) {
    return mat(name, { transparent: true, alphaTest: 0.45, side: T.DoubleSide });
  }

  global.MCTex = {
    NAMES: NAMES,
    loadAll: loadAll,
    isLoaded: function () { return loaded; },
    raw: function (n) { return raw[n]; },
    mat: mat,
    plantMat: plantMat,
    plasterMat: plasterMat,
    roofMat: roofMat,
    latticeMat: latticeMat,
    plaqueMat: plaqueMat,
    bannerMat: bannerMat,
    canvasTex: canvasTex,
    TINTS: TINTS
  };
})(window);
