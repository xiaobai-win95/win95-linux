/* 小人：在道路上行走的镇民（NPC），非玩家角色 */
(function (global) {
  'use strict';
  const T = global.THREE;

  const SKINS = [0xf0c9a0, 0xe8b98a, 0xdcae82, 0xf2d2b0];
  const ROBES = [0x2e6b5e, 0x8f2318, 0x3b5a8c, 0x7a5a2e, 0x5b3a7a, 0x2f7a4a, 0x7a3b3b, 0x35566b];
  const HATS = ['bun', 'cap', 'straw', 'bun', 'cap'];

  function makeCharacter(opts) {
    opts = opts || {};
    const skin = opts.skin != null ? opts.skin : SKINS[Math.floor(Math.random() * SKINS.length)];
    const robe = opts.robe != null ? opts.robe : ROBES[Math.floor(Math.random() * ROBES.length)];
    const hat = opts.hat || HATS[Math.floor(Math.random() * HATS.length)];
    const g = new T.Group();

    const matRobe = new T.MeshLambertMaterial({ color: robe });
    const matRobeDk = new T.MeshLambertMaterial({ color: new T.Color(robe).multiplyScalar(0.72) });
    const matSkin = new T.MeshLambertMaterial({ color: skin });
    const matDark = new T.MeshLambertMaterial({ color: 0x2a1f16 });
    const matHair = new T.MeshLambertMaterial({ color: 0x1e1712 });
    const matStraw = new T.MeshLambertMaterial({ color: 0xc9a75c });

    function box(w, h, d, mat) {
      const m = new T.Mesh(new T.BoxGeometry(w, h, d), mat);
      m.castShadow = true; m.receiveShadow = true;
      return m;
    }

    // 双腿（带髋部枢轴，行走时前后摆动）
    const legL = new T.Group(), legR = new T.Group();
    legL.position.set(-0.13, 0.56, 0); legR.position.set(0.13, 0.56, 0);
    const legMeshL = box(0.17, 0.56, 0.19, matDark); legMeshL.position.y = -0.28;
    const legMeshR = box(0.17, 0.56, 0.19, matDark); legMeshR.position.y = -0.28;
    const shoeL = box(0.19, 0.1, 0.27, matHair); shoeL.position.set(0, -0.52, 0.04);
    const shoeR = shoeL.clone();
    legL.add(legMeshL, shoeL); legR.add(legMeshR, shoeR);
    g.add(legL, legR);

    // 长袍（上窄下宽）
    const robeMesh = new T.Mesh(new T.CylinderGeometry(0.25, 0.37, 0.82, 10), matRobe);
    robeMesh.position.y = 0.92; robeMesh.castShadow = true; g.add(robeMesh);
    // 下摆镶边
    const hem = new T.Mesh(new T.CylinderGeometry(0.375, 0.385, 0.1, 10), matRobeDk);
    hem.position.y = 0.56; g.add(hem);
    // 腰带
    const belt = new T.Mesh(new T.CylinderGeometry(0.265, 0.275, 0.1, 10), matDark);
    belt.position.y = 0.98; g.add(belt);

    // 双臂（肩部枢轴）
    const armL = new T.Group(), armR = new T.Group();
    armL.position.set(-0.33, 1.24, 0); armR.position.set(0.33, 1.24, 0);
    const sleeveGeo = new T.CylinderGeometry(0.1, 0.14, 0.62, 7);
    const armMeshL = new T.Mesh(sleeveGeo, matRobe); armMeshL.position.y = -0.3; armMeshL.castShadow = true;
    const armMeshR = new T.Mesh(sleeveGeo, matRobe); armMeshR.position.y = -0.3; armMeshR.castShadow = true;
    const handL = new T.Mesh(new T.SphereGeometry(0.085, 7, 5), matSkin); handL.position.y = -0.63;
    const handR = handL.clone();
    armL.add(armMeshL, handL); armR.add(armMeshR, handR);
    armL.rotation.z = 0.08; armR.rotation.z = -0.08;
    g.add(armL, armR);

    // 脖子与头
    const neck = new T.Mesh(new T.CylinderGeometry(0.09, 0.1, 0.1, 6), matSkin);
    neck.position.y = 1.36; g.add(neck);
    const head = new T.Mesh(new T.SphereGeometry(0.215, 12, 10), matSkin);
    head.position.y = 1.53; head.castShadow = true; g.add(head);
    // 眼睛（朝 +Z 为正面）
    const eyeGeo = new T.BoxGeometry(0.035, 0.045, 0.02);
    const eyeL = new T.Mesh(eyeGeo, matHair); eyeL.position.set(-0.075, 1.55, 0.2);
    const eyeR = eyeL.clone(); eyeR.position.x = 0.075;
    g.add(eyeL, eyeR);

    // 发/帽
    const hair = new T.Mesh(new T.SphereGeometry(0.225, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.62), matHair);
    hair.position.y = 1.545; hair.rotation.x = -0.12; g.add(hair);
    if (hat === 'straw') {
      const cone = new T.Mesh(new T.ConeGeometry(0.46, 0.24, 12), matStraw);
      cone.position.y = 1.78; cone.castShadow = true; g.add(cone);
    } else if (hat === 'cap') {
      const cap = new T.Mesh(new T.CylinderGeometry(0.2, 0.225, 0.13, 10), matHair);
      cap.position.y = 1.72; g.add(cap);
      const knob = new T.Mesh(new T.SphereGeometry(0.05, 6, 5), matRobeDk);
      knob.position.y = 1.8; g.add(knob);
    } else {
      const bun = new T.Mesh(new T.SphereGeometry(0.1, 8, 6), matHair);
      bun.position.y = 1.79; g.add(bun);
      const pin = new T.Mesh(new T.CylinderGeometry(0.016, 0.016, 0.3, 5), matStraw);
      pin.position.y = 1.79; pin.rotation.z = Math.PI / 2; g.add(pin);
    }

    g.userParts = { legL, legR, armL, armR, robeMesh, head, hair, eyeL, eyeR };
    g.userData = { robe, skin, walk: Math.random() * 6 };
    return g;
  }

  // 行走摆动
  function animate(g, dt, moving) {
    const p = g.userParts;
    if (!p) return;
    if (moving) {
      g.userData.walk += dt * 9;
      const s = Math.sin(g.userData.walk) * 0.62;
      p.legL.rotation.x = s; p.legR.rotation.x = -s;
      p.armL.rotation.x = -s * 0.8; p.armR.rotation.x = s * 0.8;
      g.position.y += Math.abs(Math.sin(g.userData.walk)) * 0.015;
    } else {
      g.userData.walk += dt * 2;
      p.legL.rotation.x *= 0.8; p.legR.rotation.x *= 0.8;
      p.armL.rotation.x *= 0.8; p.armR.rotation.x *= 0.8;
    }
  }

  // 头顶名字牌（Canvas 贴图，支持中文）
  function nameTag(text, color) {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 64;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = 'rgba(18,12,6,0.78)';
    ctx.fillRect(0, 0, 256, 64);
    ctx.strokeStyle = '#d9b45b'; ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 252, 60);
    ctx.font = 'bold 34px "KaiTi","STKaiti","SimSun",serif';
    ctx.fillStyle = color || '#f3e7c8';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(text).slice(0, 10), 128, 34, 240);
    const tex = new T.CanvasTexture(cv);
    tex.magFilter = T.NearestFilter; tex.minFilter = T.NearestFilter;
    const spr = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    spr.scale.set(4, 1, 1);
    spr.position.y = 4.1;
    return spr;
  }

  global.MCCharacter = { make: makeCharacter, animate, nameTag };
})(window);
