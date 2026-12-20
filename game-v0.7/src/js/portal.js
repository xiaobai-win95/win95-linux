/* 传送门：中式牌坊 + 旋转光环；点击牌坊即可前往/解锁（解锁需 750 两） */
(function (global) {
  'use strict';
  const T = global.THREE;

  function makePortal(def, unlockedGetter, y) {
    const B = global.MCBuildings;
    const g = new T.Group();
    g.position.set(def.x, y != null ? y : 0.85, def.z);
    // 牌坊主体（匾额写目标地名）
    const frame = B.build('gate', { label: def.label || '牌坊' });
    g.add(frame);
    // 光环
    const ringMat = new T.MeshBasicMaterial({ color: 0x66e0ff, transparent: true, opacity: 0.75, side: T.DoubleSide });
    const ring1 = new T.Mesh(new T.TorusGeometry(1.75, 0.12, 8, 28), ringMat);
    ring1.position.y = 2.55; g.add(ring1);
    const ring2 = new T.Mesh(new T.TorusGeometry(1.3, 0.09, 8, 24), new T.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.7, side: T.DoubleSide }));
    ring2.position.y = 2.55; ring2.rotation.x = Math.PI / 2; g.add(ring2);
    // 门内光幕
    const veil = new T.Mesh(new T.PlaneGeometry(3.0, 3.6), new T.MeshBasicMaterial({ color: 0x8fe8ff, transparent: true, opacity: 0.22, side: T.DoubleSide, depthWrite: false }));
    veil.position.set(0, 2.3, 0.05); g.add(veil);
    // 未解锁标记
    const lock = new T.Mesh(new T.OctahedronGeometry(0.42), new T.MeshLambertMaterial({ color: 0xc0392b, emissive: 0x4a120c }));
    lock.position.y = 6.2; g.add(lock);
    // 点击热区（透明大盒，方便点击牌坊）
    const hit = new T.Mesh(new T.BoxGeometry(4.6, 5.4, 2.6), new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }));
    hit.position.y = 2.7;
    g.add(hit);

    g.userPortal = { def, ring1, ring2, veil, lock, hit, unlockedGetter, phase: Math.random() * 6 };
    hit.userData.portal = g;
    return g;
  }

  function animatePortal(g, dt, unlocked) {
    const u = g.userPortal;
    u.phase += dt;
    u.ring1.rotation.z += dt * 0.8;
    u.ring2.rotation.y += dt * 1.3;
    u.veil.material.opacity = 0.18 + Math.sin(u.phase * 2) * 0.07;
    u.lock.visible = !unlocked;
    u.lock.rotation.y += dt;
    u.lock.position.y = 6.2 + Math.sin(u.phase * 1.6) * 0.12;
    u.ring1.material.color.setHex(unlocked ? 0x66e0ff : 0x8a8a8a);
    u.veil.material.color.setHex(unlocked ? 0x8fe8ff : 0x888888);
  }

  global.MCPortal = { make: makePortal, animate: animatePortal };
})(window);
