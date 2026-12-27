/* 棉绵：懒洋洋趴在地上的白色毛绒团子。
   没有脚、没有蓝圈、没有鱼干、不会说话也不发声；平时贴着地面趴着，偶尔起身轻跳几步再趴下。
   幸运棉绵（1/10 概率）：额头金斑 + 头顶金色小星，被打时疯狂爆银两。 */
(function (global) {
  'use strict';
  const T = global.THREE;

  // 头部椭球参数：脸部的眉眼嘴都贴着这个椭球表面排布，避免浮空或穿模
  const HEAD = { x: 0, y: 0.66, z: 0, rx: 0.742, ry: 0.56, rz: 0.602 };

  function headZ(x, y) {
    const a = (x - HEAD.x) / HEAD.rx;
    const b = (y - HEAD.y) / HEAD.ry;
    const k = 1 - a * a - b * b;
    return HEAD.z + HEAD.rz * Math.sqrt(Math.max(0.02, k));
  }

  function make(lucky) {
    const B = global.MCBuildings, X = global.MCTex;
    const g = new T.Group();
    g.name = lucky ? '幸运棉绵' : '棉绵';
    const wool = X.mat('white_wool', { tint: 0xfffdf8, emissive: 0x4a463f });
    const brown = B.CM(0x7a4a2a);
    const blushMat = B.CM(0xf3b0a4);
    const goldMat = new T.MeshBasicMaterial({ color: 0xffd24a });

    // 所有部件放在 body 里：呼吸、跳跃时的压扁拉伸都以贴地原点为基准，不会把脚或底边翘出来
    const body = new T.Group();
    g.add(body);

    // 下半身：扁扁的一团，底边正好贴地（y = 0）
    const belly = new T.Mesh(new T.SphereGeometry(0.62, 22, 16), wool);
    belly.scale.set(1.18, 0.52, 0.92);
    belly.position.set(0, 0.322, 0.04);
    body.add(belly);

    // 上半身/脑袋：比身子大一圈的圆团，和下身自然融合成「上圆下宽」的毛绒玩偶轮廓
    const head = new T.Mesh(new T.SphereGeometry(0.70, 24, 18), wool);
    head.scale.set(HEAD.rx / 0.70, HEAD.ry / 0.70, HEAD.rz / 0.70);
    head.position.set(HEAD.x, HEAD.y, HEAD.z);
    body.add(head);

    // 用一根弯弯的棕色毛线画出表情：上排两个小拱是眯眯眼，下排是小 w 嘴
    function yarn(points, radius) {
      const curve = new T.CatmullRomCurve3(points);
      const mesh = new T.Mesh(new T.TubeGeometry(curve, 28, radius, 7, false), brown);
      body.add(mesh);
      return mesh;
    }

    function faceCurve(x0, x1, baseY, amp, sign) {
      const pts = [];
      const n = 24;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const x = x0 + (x1 - x0) * t;
        const y = baseY + sign * amp * Math.abs(Math.sin(t * Math.PI * 2));
        pts.push(new T.Vector3(x, y, headZ(x, y) + 0.018));
      }
      return pts;
    }
    // 眯眯眼：两个向上的小拱，中间微微下凹
    yarn(faceCurve(-0.40, 0.40, 0.78, 0.085, 1), 0.047);
    // w 形小嘴：两个向下的小弧
    yarn(faceCurve(-0.30, 0.30, 0.585, 0.07, -1), 0.043);

    // 额头的圆斑（幸运棉绵是金斑）
    const spot = new T.Mesh(new T.SphereGeometry(0.105, 12, 9), lucky ? goldMat : brown);
    spot.scale.set(1.15, 0.88, 0.32);
    spot.position.set(0, 1.005, headZ(0, 1.005) + 0.004);
    body.add(spot);

    // 两颊淡淡腮红（幸运棉绵是金晕）
    [-1, 1].forEach(function (s) {
      const bx = s * 0.43, by = 0.60;
      const b = new T.Mesh(new T.SphereGeometry(0.085, 12, 8), lucky ? goldMat : blushMat);
      b.scale.set(1.25, 0.62, 0.28);
      b.position.set(bx, by, headZ(bx, by) + 0.004);
      b.rotation.y = s * 0.42;
      body.add(b);
    });

    // 幸运棉绵：头顶一颗金色小星星，一眼能认出来
    let star = null;
    if (lucky) {
      star = new T.Mesh(new T.OctahedronGeometry(0.17, 0), goldMat);
      star.position.set(0, 1.33, 0.02);
      star.scale.set(1, 1.25, 1);
      body.add(star);
    }

    body.traverse(function (o) { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
    g.userData.mianmian = { body: body, head: head, star: star, lucky: !!lucky, phase: Math.random() * 8, mode: 'idle', air: 0, hitFlash: 0 };
    return g;
  }

  // 被拍了一下：快速抖一抖
  function hit(g) {
    const u = g && g.userData && g.userData.mianmian;
    if (!u) return;
    u.hitFlash = 0.55;
  }

  // dt 由世界按模拟时间传入；这里只做呼吸、轻晃和跳跃压扁，绝不改 g.position.y
  function animate(g, dt) {
    const u = g.userData.mianmian;
    if (!u || !u.body) return;
    u.phase += dt;
    const p = u.phase;
    const air = Math.max(0, Math.min(1, u.air || 0));
    const breath = 0.5 + 0.5 * Math.sin(p * 1.5);
    // 以地面为原点做压扁/拉伸：呼吸时轻轻起伏，跳起时稍微拉长
    const sy = 1 + breath * 0.02 + air * 0.09;
    const sxz = 1 - breath * 0.012 - air * 0.045;
    u.body.scale.set(sxz, sy, sxz);
    // 受惊时快速左右抖毛
    if (u.hitFlash > 0) u.hitFlash = Math.max(0, u.hitFlash - dt);
    const flash = Math.min(1, u.hitFlash / 0.55);
    // 懒洋洋地慢慢左右蹭一蹭；跳的时候带一点摇摆；被打时抖得更厉害
    u.body.rotation.z = Math.sin(p * 0.62) * 0.02 + air * Math.sin(p * 11) * 0.045 + flash * Math.sin(p * 46) * 0.11;
    // 幸运小星星慢慢旋转、轻轻浮动
    if (u.star) {
      u.star.rotation.y = p * 1.6;
      u.star.position.y = 1.33 + Math.sin(p * 2.1) * 0.035;
    }
  }

  global.MCMianmian = { make: make, animate: animate, hit: hit };
})(window);
