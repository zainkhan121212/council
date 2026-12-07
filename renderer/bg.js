// Animated pixel-cloud background: a slowly drifting field drawn at low resolution,
// dithered with a 4x4 Bayer matrix and scaled up with hard edges, so it reads as pixels.
// Two faint tints - Claude orange and GPT green - drift through it.
(() => {
  const canvas = document.getElementById('bg');
  const ctx = canvas.getContext('2d');
  const low = document.createElement('canvas');
  const lctx = low.getContext('2d');
  const CELL = 4;                    // screen pixels per background pixel
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, img = null, t = 0, last = 0;

  // A few soft blobs ("clouds") that drift on slow orbits.
  const blobs = [
    { x: .22, y: .35, r: .30, ax: .06, ay: .05, sp: .07, tint: [224, 122, 85] },   // Claude
    { x: .78, y: .62, r: .32, ax: .05, ay: .06, sp: .06, tint: [25, 195, 125] },    // GPT
    { x: .55, y: .20, r: .22, ax: .08, ay: .04, sp: .05, tint: [200, 200, 210] },
    { x: .40, y: .85, r: .26, ax: .07, ay: .05, sp: .04, tint: [200, 200, 210] },
  ];
  const stars = Array.from({ length: 40 }, () => ({ x: Math.random(), y: Math.random(), p: Math.random() * 6.28 }));

  function resize() {
    const dpr = 1;
    canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
    W = Math.ceil(innerWidth / CELL); H = Math.ceil(innerHeight / CELL);
    low.width = W; low.height = H;
    img = lctx.createImageData(W, H);
    ctx.imageSmoothingEnabled = false;
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden || now - last < 90) return; // ~11 fps is plenty for a drifting cloud
    last = now; t += still ? 0 : 0.09;
    const d = img.data;
    const pos = blobs.map(b => ({
      x: (b.x + Math.sin(t * b.sp * 6.28 * .1 + b.r * 9) * b.ax) * W,
      y: (b.y + Math.cos(t * b.sp * 6.28 * .1 + b.r * 7) * b.ay) * H,
      r2: (b.r * Math.min(W, H) * 1.25) ** 2, tint: b.tint,
    }));
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let v = 0, tr = 0, tg = 0, tb = 0, tw = 0;
        for (const b of pos) {
          const dx = x - b.x, dy = y - b.y;
          const f = Math.exp(-(dx * dx + dy * dy) / b.r2 * 2.2);
          v += f; tr += b.tint[0] * f; tg += b.tint[1] * f; tb += b.tint[2] * f; tw += f;
        }
        // fine grain so the cloud edges break into pixels
        v *= 0.55 + 0.45 * Math.sin(x * 0.37 + t * 1.3) * Math.cos(y * 0.41 - t * 1.1);
        const on = v * 0.9 > BAYER[(y & 3) * 4 + (x & 3)];
        const i = (y * W + x) * 4;
        if (on) {
          d[i] = tr / tw; d[i + 1] = tg / tw; d[i + 2] = tb / tw;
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
  }

  addEventListener('resize', resize);
  resize();
  requestAnimationFrame(frame);
})();
