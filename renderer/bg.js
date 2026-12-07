// Animated pixel-cloud background with a liquid feel.
// The cloud is drawn at low resolution, dithered with a 4x4 Bayer matrix and scaled up with
// hard edges, so it reads as pixels. Two faint tints (Claude orange, GPT green) drift through it.
// Moving the mouse drags the "liquid" and leaves ripples; clicking or scrolling sends a wave out
// from the cursor. Only this background moves: text and terminals never distort.
(() => {
  const canvas = document.getElementById('bg');
  const ctx = canvas.getContext('2d');
  const low = document.createElement('canvas');
  const lctx = low.getContext('2d');
  const CELL = 4;                    // screen pixels per background pixel
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, img = null, t = 0, last = 0;
  // exp(-x) lookup table for x in [0, 16): the per-pixel maths is mostly exp, so this halves the cost
  const EXP_N = 4096, EXP_MAX = 16, EXP = new Float32Array(EXP_N + 1);
  for (let i = 0; i <= EXP_N; i++) EXP[i] = Math.exp(-i / EXP_N * EXP_MAX);
  const ex = x => x >= EXP_MAX ? 0 : EXP[(x * (EXP_N / EXP_MAX)) | 0];

  // A few soft blobs ("clouds") that drift on slow orbits.
  const blobs = [
    { x: .22, y: .35, r: .30, ax: .06, ay: .05, sp: .07, tint: [224, 122, 85] },   // Claude
    { x: .78, y: .62, r: .32, ax: .05, ay: .06, sp: .06, tint: [25, 195, 125] },    // GPT
    { x: .55, y: .20, r: .22, ax: .08, ay: .04, sp: .05, tint: [200, 200, 210] },
    { x: .40, y: .85, r: .26, ax: .07, ay: .05, sp: .04, tint: [200, 200, 210] },
  ];
  const stars = Array.from({ length: 40 }, () => ({ x: Math.random(), y: Math.random(), p: Math.random() * 6.28 }));

  // ---- liquid state (all in background-pixel units) ----
  const ripples = [];               // { x, y, born, amp }
  const MAX_RIPPLES = 14;
  const SPEED = 38;                 // ring speed, cells per second
  const LIFE = 1.6;                 // seconds a ripple lives
  const mouse = { x: -999, y: -999, vx: 0, vy: 0, lastSpawn: 0, sx: 0, sy: 0, in: false };
  let lastActivity = -1e9, lastWheel = 0;

  function addRipple(x, y, amp) {
    if (still) return;
    ripples.push({ x, y, born: performance.now() / 1000, amp });
    if (ripples.length > MAX_RIPPLES) ripples.shift();
    lastActivity = performance.now();
  }

  addEventListener('pointermove', e => {
    const x = e.clientX / CELL, y = e.clientY / CELL, now = performance.now();
    if (mouse.in) { mouse.vx = mouse.vx * .6 + (x - mouse.x) * .4; mouse.vy = mouse.vy * .6 + (y - mouse.y) * .4; }
    mouse.x = x; mouse.y = y; mouse.in = true;
    lastActivity = now;
    const moved = Math.hypot(x - mouse.sx, y - mouse.sy);
    if (moved > 6 && now - mouse.lastSpawn > 70) { // a soft trail of ripples behind the cursor
      mouse.lastSpawn = now; mouse.sx = x; mouse.sy = y;
      addRipple(x, y, Math.min(2.2, 0.6 + moved * 0.06));
    }
  }, { capture: true, passive: true });
  document.addEventListener('mouseleave', () => { mouse.in = false; });
  addEventListener('blur', () => { mouse.in = false; });
  addEventListener('pointerdown', e => addRipple(e.clientX / CELL, e.clientY / CELL, 3.2), { capture: true, passive: true });
  addEventListener('wheel', e => { // scrolling sends a wave out from the cursor
    const now = performance.now();
    if (now - lastWheel < 90) return;
    lastWheel = now;
    addRipple(e.clientX / CELL, e.clientY / CELL, Math.min(3, 1 + Math.abs(e.deltaY) / 120));
  }, { capture: true, passive: true });

  function resize() {
    canvas.width = innerWidth; canvas.height = innerHeight;
    W = Math.ceil(innerWidth / CELL); H = Math.ceil(innerHeight / CELL);
    low.width = W; low.height = H;
    img = lctx.createImageData(W, H);
    ctx.imageSmoothingEnabled = false;
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const lively = now - lastActivity < 2200;       // ~30 fps while the liquid moves, ~11 fps at rest
    if (document.hidden || now - last < (lively ? 33 : 90)) return;
    const dt = Math.min(.1, (now - last) / 1000); last = now;
    t += still ? 0 : dt * 0.99;
    const sec = now / 1000;
    const d = img.data;

    // drop dead ripples; precompute each ring's radius, width and strength
    while (ripples.length && sec - ripples[0].born > LIFE) ripples.shift();
    const rings = ripples.map(r => {
      const age = sec - r.born;
      return { x: r.x, y: r.y, rad: age * SPEED, amp: r.amp * (1 - age / LIFE) ** 2, w: 3 + age * 5 };
    });
    // the cursor itself: a lens that pushes the cloud aside, smeared along the drag direction
    mouse.vx *= .85; mouse.vy *= .85;
    const lens = mouse.in && !still;
    const LR2 = 22 * 22;

    const pos = blobs.map(b => ({
      x: (b.x + Math.sin(t * b.sp * 6.28 * .1 + b.r * 9) * b.ax) * W,
      y: (b.y + Math.cos(t * b.sp * 6.28 * .1 + b.r * 7) * b.ay) * H,
      r2: (b.r * Math.min(W, H) * 1.25) ** 2, tint: b.tint,
    }));

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        // ---- liquid displacement: which point of the cloud this pixel shows ----
        let ox = 0, oy = 0, glow = 0;
        for (const r of rings) {
          const dx = x - r.x, dy = y - r.y;
          const dist = Math.sqrt(dx * dx + dy * dy) + 1e-3;
          const k = (dist - r.rad) / r.w;
          if (k < -3 || k > 3) continue;
          const wave = ex(k * k) * Math.sin(k * 2.6) * r.amp; // a ring with a crest and a trough
          ox += dx / dist * wave * 3; oy += dy / dist * wave * 3;
          glow += Math.abs(wave) * 0.22;
        }
        if (lens) {
          const dx = x - mouse.x, dy = y - mouse.y, q = dx * dx + dy * dy;
          if (q < LR2 * 4) {
            const f = ex(q / LR2);
            ox -= dx * f * 0.45 + mouse.vx * f * 1.6;   // bulge + drag
            oy -= dy * f * 0.45 + mouse.vy * f * 1.6;
            glow += f * 0.12;
          }
        }
        const sx = x + ox, sy = y + oy;

        // ---- the cloud, sampled at the displaced point ----
        let v = 0, tr = 0, tg = 0, tb = 0, tw = 0;
        for (const b of pos) {
          const dx = sx - b.x, dy = sy - b.y;
          const f = ex((dx * dx + dy * dy) / b.r2 * 2.2);
          v += f; tr += b.tint[0] * f; tg += b.tint[1] * f; tb += b.tint[2] * f; tw += f;
        }
        // fine grain so the cloud edges break into pixels (it flows with the liquid too)
        v *= 0.55 + 0.45 * Math.sin(sx * 0.37 + t * 1.3) * Math.cos(sy * 0.41 - t * 1.1);
        v += glow;
        const on = v * 0.9 > BAYER[(y & 3) * 4 + (x & 3)];
        const i = (y * W + x) * 4;
        if (on) {
          const g = Math.min(1, glow * 2.5); // ripple crests catch a little light
          d[i] = tr / tw * (1 - g) + 235 * g; d[i + 1] = tg / tw * (1 - g) + 225 * g; d[i + 2] = tb / tw * (1 - g) + 255 * g;
          d[i + 3] = 34 + Math.min(1, v) * 80;
        } else d[i + 3] = 0;
      }
    }
    for (const s of stars) { // a few twinkling pixels
      const a = (Math.sin(t * 2 + s.p) + 1) / 2;
      const i = ((s.y * H | 0) * W + (s.x * W | 0)) * 4;
      d[i] = d[i + 1] = d[i + 2] = 230; d[i + 3] = 40 + a * 120;
    }
    lctx.putImageData(img, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(low, 0, 0, W * CELL, H * CELL);
    frame.ms = performance.now() - now; // cost of this frame (self-tests read it)
  }

  addEventListener('resize', resize);
  resize();
  requestAnimationFrame(frame);
  window.__bg = { ripple: addRipple, cost: () => frame.ms, move: (x, y) => dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y })) };
})();
