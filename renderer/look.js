// Council's look: light (ink on paper, pixel crabs) and dark (ASCII jellyfish), the dithered sky,
// the head agent's ball, the opening, and the switch between the home and the working layout.
// Runs after renderer.js, tabs.js and boss.js. Draws only; it never changes projects, chats or agents.
(() => {
  const $ = id => document.getElementById(id);
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const isDark = () => root.dataset.theme === 'dark';

  // ---------- 1-bit dithering (8x8 Bayer), the look of the reference art ----------
  const B8 = [[0,32,8,40,2,34,10,42],[48,16,56,24,50,18,58,26],[12,44,4,36,14,46,6,38],[60,28,52,20,62,30,54,22],
    [3,35,11,43,1,33,9,41],[51,19,59,27,49,17,57,25],[15,47,7,39,13,45,5,37],[63,31,55,23,61,29,53,21]];
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  // gray(x, y) -> 0..1 (1 = full ink) or null (see-through)
  function dither(cv, w, h, gray, ink, paper) {
    cv.width = w; cv.height = h;
    const c = cv.getContext('2d'), img = c.createImageData(w, h), I = rgb(ink), P = rgb(paper);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = gray(x, y), o = (y * w + x) * 4;
      if (v === null) continue;
      const col = v > (B8[y % 8][x % 8] + 0.5) / 64 ? I : P;
      img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
    }
    c.putImageData(img, 0, 0);
  }
  function makeNoise(seed) {
    const r = i => { const s = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453; return s - Math.floor(s); };
    const at = (x, y) => r(x * 57 + y * 113), sm = t => t * t * (3 - 2 * t);
    const n = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), xf = sm(x - xi), yf = sm(y - yi);
      const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
      return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf; };
    return (x, y) => n(x, y) * 0.55 + n(x * 2.1, y * 2.1) * 0.3 + n(x * 4.3, y * 4.3) * 0.15;
  }
  const THEMES = { light: { bg: '#eeeee5', sky: '#22212d', ball: '#22212d' }, dark: { bg: '#111017', sky: '#3a3846', ball: '#e9e7f1' } };
  const theme = () => THEMES[isDark() ? 'dark' : 'light'];
  // the head agent: a dithered ball in light mode, a lit moon in dark mode
  function ball(cv, size) {
    const th = theme(), dark = isDark(), r = size / 2 - 1;
    dither(cv, size, size, (x, y) => {
      const dx = (x - size / 2 + 0.5) / r, dy = (y - size / 2 + 0.5) / r, d = dx * dx + dy * dy;
      if (d > 1) return null;
      const z = Math.sqrt(1 - d), lit = Math.max(0, -0.55 * dx - 0.6 * dy + 0.58 * z);
      return dark ? Math.min(1, lit * 1.1 + 0.07) : Math.min(1, 1.05 - lit * 1.1 + (d > 0.86 ? 0.5 : 0));
    }, th.ball, th.bg);
  }
  // the sky: clouds, two poles and hanging wires, at half resolution
  const noise = makeNoise(3);
  function sky() {
    const cv = $('sky'), r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const th = theme(), w = Math.ceil(r.width / 2), h = Math.ceil(r.height / 2);
    const poles = [w * 0.18, w * 0.83], top = Math.min(h * 0.12, 14);
    const wires = []; for (let k = 0; k < 4; k++) wires.push({ y0: top + 6 + k * 5, sag: h * (0.18 + k * 0.05) });
    dither(cv, w, h, (x, y) => {
      const fade = Math.max(0, 1 - y / h);
      for (const p of poles) { if (Math.abs(x - p) < 2.2 && y > top - 4) return 1; if (y > top + 2 && y < top + 4.5 && Math.abs(x - p) < 16) return 1; }
      for (const wi of wires) { const t = (x - poles[0]) / (poles[1] - poles[0]), u = t - Math.floor(t), yy = wi.y0 + wi.sag * 4 * u * (1 - u); if (Math.abs(y - yy) < 0.8) return 1; }
      return Math.max(0, (noise(x / 46, y / 22) - 0.42) * 1.7) * fade * 0.85;
    }, th.sky, th.bg);
  }
  function art() { sky(); ball($('logoBall'), 22); ball($('heroBall'), 58); ball($('miniBall'), 30); }

  // ---------- home or working layout ----------
  const home = $('empty');
  const working = () => { const c = window.councilCur && window.councilCur(); return !!(c && ((c.chat && c.chat.length) || c.plan || c.thinking)); };
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function where() {
    const c = window.councilCur && window.councilCur();
    $('where').innerHTML = !c ? 'Start with <b>New project</b> or <b>Open folder</b> on the left'
      : `Head agent in <b>${esc(c.name)}</b> · ${esc(c.folder || 'no folder yet')}`;
  }
  let first = true;
  function layout() {
    where();
    const work = working();
    if (home.classList.contains('is-work') === work) { first = false; return; }
    const go = () => { home.classList.toggle('is-work', work); home.classList.toggle('is-home', !work); sky(); };
    // the ball and the message box glide to their new places and the map slides in, instead of jumping
    const visible = !home.classList.contains('hidden') && !$('councilPane').classList.contains('hidden');
    if (!first && visible && !reduce && document.startViewTransition) document.startViewTransition(go); else go();
    first = false;
  }
  window.addEventListener('council:view', layout);

  // ---------- light / dark and the jellyfish color ----------
  const themeBtn = $('themeBtn'), jellyBtn = $('jellyBtn');
  function apply(t, j) {
    root.dataset.theme = t; root.dataset.jelly = j;
    themeBtn.setAttribute('aria-checked', t === 'dark'); jellyBtn.setAttribute('aria-checked', j === 'green');
    try { localStorage.setItem('council-theme', t); localStorage.setItem('council-jelly', j); } catch (e) {}
    art();
  }
  // light <-> dark grows out of the switch as a circle, so the change reads as one motion
  function switchTheme(t) {
    const go = () => apply(t, root.dataset.jelly);
    if (!document.startViewTransition || reduce) return go();
    const b = themeBtn.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
    const R = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(go).ready.then(() => root.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${R}px at ${x}px ${y}px)`] },
      { duration: 700, easing: 'cubic-bezier(.22,1,.36,1)', pseudoElement: '::view-transition-new(root)' })).catch(() => {});
  }
  themeBtn.onclick = () => switchTheme(isDark() ? 'light' : 'dark');
  jellyBtn.onclick = () => apply(root.dataset.theme, root.dataset.jelly === 'green' ? 'purple' : 'green');
  themeBtn.setAttribute('aria-checked', isDark()); jellyBtn.setAttribute('aria-checked', root.dataset.jelly === 'green');

  // ---------- the opening: a line grows, two doors open, "Welcome to Council" melts away behind glass ----------
  const T = { line: [0.15, 0.75], open: [0.75, 1.45], glass: [2.25, 3.35], enter: [2.7, 3.9] };
  const prog = (t, [a, b]) => clamp((t - a) / (b - a));
  const ease = { inOut: x => x < .5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2, out: x => 1 - (1 - x) ** 3, quart: x => x < .5 ? 8 * x ** 4 : 1 - (-2 * x + 2) ** 4 / 2,
    spring: x => x >= 1 ? 1 : 1 - Math.cos(x * Math.PI * 2.6) * Math.exp(-x * 5.2) };
  let played = false; try { played = sessionStorage.getItem('council-intro') === '1'; sessionStorage.setItem('council-intro', '1'); } catch (e) {}
  const playIntro = !reduce && !played; // once per launch, not on every reload
  let clock = 0, introEnd = playIntro ? 0 : -10;
  const ov = document.createElement('div'); ov.id = 'intro';
  ov.innerHTML = `<svg width="0" height="0" style="position:absolute"><filter id="liquid" x="-20%" y="-40%" width="140%" height="180%">
      <feTurbulence id="lqT" type="fractalNoise" baseFrequency="0.010 0.032" numOctaves="2" seed="4" result="n"/>
      <feDisplacementMap id="lqD" in="SourceGraphic" in2="n" scale="0" xChannelSelector="R" yChannelSelector="G"/></filter></svg>
    <div class="glass"><div class="sheen"></div><div class="welcome"><span>Welcome to</span> Council</div></div>
    <div class="door l"></div><div class="door r"></div><div class="line"></div>`;
  const skipNote = document.createElement('div'); skipNote.id = 'introSkip'; skipNote.textContent = 'Click to skip';
  if (playIntro) { document.body.append(ov, skipNote); }
  const q = s => ov.querySelector(s);
  const line = q('.line'), doorL = q('.door.l'), doorR = q('.door.r'), glass = q('.glass'), welcome = q('.welcome'), sheen = q('.sheen'), lqD = q('#lqD'), lqT = q('#lqT');
  const skip = () => { if (ov.isConnected) introEnd = clock - T.glass[1] - 0.1; };
  ov.addEventListener('click', skip);
  function intro(t) {
    if (!ov.isConnected) return;
    const a = ease.inOut(prog(t, T.line)), o = ease.quart(prog(t, T.open)), g = prog(t, T.glass);
    line.style.height = (a * 100) + 'vh'; line.style.top = (50 - a * 50) + 'vh'; line.style.opacity = o > 0 ? 1 - o : 1;
    doorL.style.transform = `translateX(${-o * 100}%)`; doorR.style.transform = `translateX(${o * 100}%)`;
    const wIn = ease.out(prog(t, [0.95, 1.7])), melt = ease.inOut(g), clear = ease.inOut(prog(t, [2.75, 3.35]));
    glass.style.background = `rgba(var(--base-rgb),${(1 - melt * 0.82) * (1 - clear)})`;
    const blur = Math.sin(Math.min(1, g * 1.15) * Math.PI) * 14 * (1 - clear);
    glass.style.backdropFilter = g > 0 ? `blur(${blur.toFixed(1)}px)` : 'none';
    lqD.setAttribute('scale', (melt * 90).toFixed(1));
    lqT.setAttribute('baseFrequency', `${(0.010 + melt * 0.006).toFixed(4)} ${(0.032 - melt * 0.012).toFixed(4)}`);
    welcome.style.opacity = wIn * (1 - ease.inOut(prog(t, [2.35, 3.0])));
    welcome.style.transform = `translateY(${(1 - wIn) * 12 - melt * 18}px) scale(${1 + melt * 0.06})`;
    const s = prog(t, [2.2, 3.1]);
    sheen.style.opacity = s > 0 && s < 1 ? Math.sin(s * Math.PI) : 0; sheen.style.left = (-40 + s * 150) + '%';
    if (t > T.glass[1] + 0.05) { ov.remove(); skipNote.remove(); }
  }
  // the app arrives behind the clearing glass: sidebar slides in, sky draws down, the ball drops with a small bounce
  const enterEls = ['side', 'sky', 'heroBall', 'miniBall'].map($).concat([...document.querySelectorAll('.topbar, h1.ask, .bcompose, .where, .bthread, .mapcol')]);
  let entered = !playIntro;
  function enter(t) {
    if (entered) return;
    const local = t - introEnd;
    if (local > T.enter[1] + 0.8) { for (const el of enterEls) { el.style.opacity = ''; el.style.transform = ''; el.style.clipPath = ''; } entered = true; return; }
    enterEls.forEach((el, i) => {
      const p = prog(local, [T.enter[0] + i * 0.05, T.enter[0] + 0.7 + i * 0.05]);
      if (el.id === 'sky') { el.style.clipPath = `inset(0 0 ${(1 - ease.inOut(p)) * 100}% 0)`; return; }
      if (el.id === 'heroBall') { const k = prog(local, [T.enter[0], T.enter[0] + 1.1]); el.style.transform = `translateY(${(1 - ease.spring(k)) * -60}px)`; el.style.opacity = clamp(k * 3); return; }
      if (el.id === 'side') { el.style.transform = `translateX(${(1 - ease.out(p)) * -24}px)`; el.style.opacity = ease.out(p); return; }
      el.style.transform = `translateY(${(1 - ease.out(p)) * 14}px)`; el.style.opacity = ease.out(p);
    });
  }
  if (playIntro) enter(0);

  // ---------- creatures: crabs in light mode (they run from the cursor), jellyfish in dark mode (they ignore it) ----------
  const cv = $('critters'), ctx = cv.getContext('2d');
  const W = () => home.clientWidth, H = () => home.clientHeight;
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let darkMix = isDark() ? 1 : 0, greenMix = root.dataset.jelly === 'green' ? 1 : 0;
  const isWork = () => home.classList.contains('is-work');
  function noWalk() { // the ball, the question and the message box: creatures keep out (crabs) or fade (jellyfish)
    if (isWork()) return null;
    const m = home.getBoundingClientRect(), a = $('heroBall').getBoundingClientRect(), b = $('where').getBoundingClientRect(), k = document.querySelector('.bcompose').getBoundingClientRect(), hd = document.querySelector('h1.ask').getBoundingClientRect();
    return { l: Math.min(k.left, hd.left) - m.left, r: Math.max(k.right, hd.right) - m.left, t: a.top - m.top, b: b.bottom - m.top };
  }
  // crabs: drawn as pixels, two leg frames, dithered shading
  const C = { o: '#ec6a45', d: '#b9432c', l: '#f6a27c', e: '#22212d' };
  const BODY = ['..oo.........oo..', '.o..o.......o..o.', '.oo.o.......o.oo.', '..ooo.......ooo..', '...oo.e...e.oo...',
    '....oooooooooo...', '..lllooooooooooo.', '.llooooooooooooo.', '.ooooooooooooooo.', '..ddddddddddddd..'];
  const LEGS = [['..d.d.d...d.d.d..', 'd.d.d.......d.d.d'], ['d.d.d.......d.d.d', '..d.d.d...d.d.d..']];
  const frames = LEGS.map(legs => {
    const f = document.createElement('canvas'), rows = [...BODY, ...legs]; f.width = 17; f.height = rows.length;
    const g = f.getContext('2d');
    rows.forEach((r, y) => [...r].forEach((ch, x) => { if (ch === '.') return; g.fillStyle = ch === 'o' && y >= 7 && (x + y) % 2 === 0 ? C.d : C[ch]; g.fillRect(x, y, 1, 1); }));
    return f;
  });
  const crabs = []; let seeded = false;
  const crabCount = () => isWork() ? 5 : clamp(Math.round(W() * H() / 70000), 7, 18); // fewer in a small window
  const narrowSides = (z, w) => z.l < 130 && w - z.r < 130;
  function spawnCrab(fromEdge) {
    const w = W(), h = H(), left = rnd() < 0.5;
    const c = { x: fromEdge ? (left ? -40 : w + 40) : 60 + rnd() * (w - 120), y: h * (0.36 + rnd() * 0.56), inside: !fromEdge, vx: 0, vy: 0,
      tx: (left ? 1 : -1) * (20 + rnd() * 18), ty: (rnd() - .5) * 10, next: fromEdge ? 3 + rnd() * 2 : 1 + rnd() * 3, phase: rnd() * 10, scale: rnd() < 0.25 ? 3 : 2, fear: 0, age: 0 };
    const z = noWalk();
    if (z && narrowSides(z, w)) c.y = z.b + 30 + rnd() * Math.max(10, h - z.b - 60); // small window: the strips beside the text are too thin, use the floor below
    else if (z && !fromEdge && c.x > z.l - 40 && c.x < z.r + 40 && c.y > z.t - 40 && c.y < z.b + 40) c.x = c.x < (z.l + z.r) / 2 ? z.l - 50 - rnd() * 110 : z.r + 50 + rnd() * 110;
    crabs.push(c);
  }
  const mouse = { x: -1e4, y: -1e4 };
  addEventListener('pointermove', e => { const r = home.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; });
  document.addEventListener('pointerleave', () => { mouse.x = mouse.y = -1e4; });
  home.addEventListener('pointerdown', e => {
    if (isDark() || e.target.closest('button,textarea,input,select,a,.mapwrap,.bthread,.plancard')) return;
    const r = home.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    for (const c of crabs) { const dx = c.x - x, dy = c.y - y, d = Math.hypot(dx, dy) || 1; if (d < 380) { const k = (1 - d / 380) * 460; c.vx += dx / d * k; c.vy += dy / d * k * 0.7; c.fear = 1.6; } }
  });
  function stepCrabs(dt, zone) {
    const w = W(), h = H();
    if (!seeded) { seeded = true; for (let i = 0; i < Math.ceil(crabCount() * 0.65); i++) spawnCrab(false); }
    if (crabs.length < crabCount() && rnd() < dt * 1.5) spawnCrab(true);
    while (crabs.length > crabCount() + 2) crabs.pop();
    const scared = !isDark();
    for (const c of crabs) {
      c.next -= dt;
      if (c.next <= 0) {
        const stop = rnd() < 0.22, dir = rnd() < 0.5 ? -1 : 1, sp = 14 + rnd() * 24, toward = c.x < w * 0.25 ? 1 : c.x > w * 0.75 ? -1 : dir;
        c.tx = stop ? 0 : (rnd() < 0.7 ? toward : dir) * sp; c.ty = stop ? 0 : (rnd() - 0.5) * sp * 0.6; c.next = stop ? 0.7 + rnd() * 1.4 : 1.6 + rnd() * 3;
      }
      if (c.x > 24 && c.x < w - 24) c.inside = true;
      if (c.inside) { if (c.x < 50) c.tx = Math.abs(c.tx) + 12; if (c.x > w - 50) c.tx = -Math.abs(c.tx) - 12; }
      if (c.y < h * 0.12) c.ty = Math.abs(c.ty) + 8; if (c.y > h - 24) c.ty = -Math.abs(c.ty) - 8;
      if (zone && narrowSides(zone, w) && c.y < zone.b + 24 && c.x > -30 && c.x < w + 30) c.ty = Math.max(c.ty, 22); // walk down out of a thin side strip
      if (zone) {
        const zx = clamp(c.x, zone.l, zone.r), zy = clamp(c.y, zone.t, zone.b), ex = c.x - zx, ey = c.y - zy, ed = Math.hypot(ex, ey), pad = 34;
        if (ed < pad) {
          let nx, ny; if (ed > 0.1) { nx = ex / ed; ny = ey / ed; } else { nx = c.x < (zone.l + zone.r) / 2 ? -1 : 1; ny = 0; }
          const k = (1 - ed / pad) ** 2 * 900; c.vx += nx * k * dt; c.vy += ny * k * dt;
          if (Math.sign(c.tx) !== Math.sign(nx) && nx !== 0) c.tx = -c.tx;
        }
      }
      const dx = c.x - mouse.x, dy = c.y - mouse.y, d = Math.hypot(dx, dy), R = 120; // the closer the cursor, the harder it hurries away
      let ax = 0, ay = 0;
      if (scared && d < R && d > 0.1) { const k = (1 - d / R) ** 2 * 1500; ax = dx / d * k; ay = dy / d * k * 0.8; c.fear = Math.max(c.fear, 1); c.tx = Math.sign(dx || 1) * 34; }
      c.fear = Math.max(0, c.fear - dt * 0.9);
      const follow = 1 - Math.exp(-dt * (c.fear > 0 ? 1.2 : 2.4));
      c.vx += (c.tx - c.vx) * follow + ax * dt; c.vy += (c.ty - c.vy) * follow + ay * dt;
      const sp = Math.hypot(c.vx, c.vy); if (sp > 300) { c.vx *= 300 / sp; c.vy *= 300 / sp; }
      c.x += c.vx * dt; c.y += c.vy * dt; c.phase += dt * (2.4 + Math.min(sp, 300) * 0.11); c.age += dt;
    }
  }
  function drawCrabs(alpha) {
    if (alpha <= 0.01) return;
    ctx.imageSmoothingEnabled = false;
    for (const c of crabs) {
      const f = frames[Math.floor(c.phase) % 2], s = c.scale, fw = f.width * s, fh = f.height * s;
      const bob = (Math.floor(c.phase) % 2) * (Math.hypot(c.vx, c.vy) > 4 ? 1 : 0);
      const x = Math.round(c.x - fw / 2), y = Math.round(c.y - fh / 2 - bob), a = alpha * Math.min(1, c.age / 0.6);
      ctx.globalAlpha = a * 0.3; ctx.fillStyle = '#22212d';
      for (let i = 2; i < f.width - 2; i += 2) ctx.fillRect(x + i * s, Math.round(c.y + fh / 2) + s, s, s);
      ctx.globalAlpha = a; ctx.drawImage(f, x, y, fw, fh);
    }
    ctx.globalAlpha = 1;
  }
  // jellyfish: plain keyboard characters; two frames (bell open, bell squeezed); always bottom-left to top-right
  const JELLY = {
    big: { fs: 12, speed: 30, alpha: 1, bell: 3, f: [
      ['   .-""""-.  ', '  /::::::..\\ ', ' (::::::::..)', "  '-.-..-.-' ", '   ( ( ( (   ', '    ) ) ) )  ', '   ( ( ( (   ', '    ) )  )   '],
      ['   .-""""-.  ', '   (:::::..) ', "   '-.--.-'  ", '    ) ) ) )  ', '   ( ( ( (   ', '    ) ) ) )  ', '   ( (  (    ']] },
    small: { fs: 11, speed: 22, alpha: .9, bell: 3, f: [
      ['  .-""-. ', ' (:::::.)', "  '-..-' ", '  ( ( (  ', '   ) ) ) '],
      ['  .-""-. ', '  (::::) ', "  '-..-' ", '   ) ) ) ', '  ( ( (  ']] },
    tiny: { fs: 10, speed: 15, alpha: .6, bell: 2, f: [[' .-. ', '(::.)', ' ))) '], [' .-. ', ' (:) ', ' ((( ']] },
  };
  const COLORS = { purple: '#c084ff', green: '#2bff88' }, sprites = {};
  function sprite(kind, fi, color) {
    const key = kind + fi + color; if (sprites[key]) return sprites[key];
    const J = JELLY[kind], rows = J.f[fi], pad = 8, lh = Math.round(J.fs * 1.08), font = `700 ${J.fs}px "JetBrains Mono", Consolas, monospace`;
    const c = document.createElement('canvas'), g = c.getContext('2d'); g.font = font;
    const cw = g.measureText('M').width, cols = Math.max(...J.f.flat().map(r => r.length));
    c.width = Math.ceil(cols * cw + pad * 2); c.height = Math.ceil(J.f[0].length * lh + lh + pad * 2);
    g.font = font; g.textBaseline = 'top'; g.shadowColor = color; g.fillStyle = color;
    for (const blur of [J.fs * 0.9, 0]) { g.shadowBlur = blur; rows.forEach((r, i) => { g.globalAlpha = (i < J.bell ? 1 : 0.78) * (blur ? 0.7 : 1); g.fillText(r, pad, pad + i * lh); }); }
    return (sprites[key] = c);
  }
  const jellies = [];
  const jellyCount = () => isWork() ? 10 : clamp(Math.round(W() * H() / 42000), 16, 34);
  function spawnJelly(onScreen) {
    const w = W(), h = H(), r = rnd(), kind = r < 0.22 ? 'big' : r < 0.6 ? 'small' : 'tiny';
    let x, y;
    if (onScreen) { x = rnd() * w; y = rnd() * h; } else { const s = rnd() * (w + h); if (s < w) { x = s - h * 0.3; y = h + 60; } else { x = -60; y = h - (s - w); } }
    jellies.push({ kind, x, y, phase: rnd() * Math.PI * 2, rate: 1.2 + rnd() * 0.8 });
  }
  let jellySeeded = false;
  function stepJellies(dt) {
    const w = W();
    while (jellies.length < jellyCount()) spawnJelly(!jellySeeded);
    jellySeeded = true;
    while (jellies.length > jellyCount() + 2) jellies.pop();
    for (let i = jellies.length - 1; i >= 0; i--) {
      const j = jellies[i], J = JELLY[j.kind];
      j.phase += dt * j.rate * 2;
      const push = 0.45 + 0.9 * Math.max(0, Math.sin(j.phase)) ** 2; // a push each squeeze, then a glide
      j.x += Math.SQRT1_2 * J.speed * push * dt; j.y -= Math.SQRT1_2 * J.speed * push * dt;
      if (j.x > w + 80 || j.y < -100) { jellies.splice(i, 1); spawnJelly(false); }
    }
  }
  function drawJellies(alpha, zone) {
    if (alpha <= 0.01) return;
    ctx.imageSmoothingEnabled = true;
    for (const k of ['tiny', 'small', 'big']) for (const j of jellies) {
      if (j.kind !== k) continue;
      const fi = Math.sin(j.phase) > 0.2 ? 1 : 0, J = JELLY[k], a = sprite(k, fi, COLORS.purple), b = sprite(k, fi, COLORS.green);
      const x = Math.round(j.x - a.width / 2), y = Math.round(j.y - a.height / 2);
      const behind = zone && j.x > zone.l - 20 && j.x < zone.r + 20 && j.y > zone.t - 20 && j.y < zone.b + 20; // behind the text they fade
      const base = alpha * J.alpha * (behind ? 0.28 : 1) * (isWork() ? 0.55 : 1);
      if (greenMix < 0.99) { ctx.globalAlpha = base * (1 - greenMix); ctx.drawImage(a, x, y); }
      if (greenMix > 0.01) { ctx.globalAlpha = base * greenMix; ctx.drawImage(b, x, y); }
    }
    ctx.globalAlpha = 1;
  }

  // ---------- one clock for everything; creatures rest while you are in another tab or view ----------
  let last = performance.now(), showAt = playIntro ? T.enter[0] + 0.2 : 0;
  function tick(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now; clock += dt;
    intro(clock - introEnd); enter(clock);
    const onHome = !document.hidden && !home.classList.contains('hidden') && !$('councilPane').classList.contains('hidden');
    if (onHome && !reduce) {
      darkMix += ((isDark() ? 1 : 0) - darkMix) * (1 - Math.exp(-dt * 5));
      greenMix += ((root.dataset.jelly === 'green' ? 1 : 0) - greenMix) * (1 - Math.exp(-dt * 5));
      const w = W(), h = H();
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      ctx.clearRect(0, 0, w, h);
      const local = clock - introEnd, show = clamp((local - showAt) / 0.8), zone = noWalk();
      if (local > showAt) { stepCrabs(dt, zone); stepJellies(dt); }
      drawJellies(darkMix * show, zone); drawCrabs((1 - darkMix) * show);
    }
    requestAnimationFrame(tick);
  }

  let resizeT = 0;
  new ResizeObserver(() => { clearTimeout(resizeT); resizeT = setTimeout(sky, 120); }).observe(home);
  document.fonts.ready.then(() => { art(); layout(); });
  art(); layout();
  requestAnimationFrame(t => { last = t; requestAnimationFrame(tick); });
  // for Council's own screen tests
  const replay = () => { if (!ov.isConnected) document.body.append(ov, skipNote); introEnd = clock; entered = false; enter(clock); };
  window.__look = { skip: () => { skip(); introEnd = -10; entered = false; }, replay, apply, layout, crabs: () => crabs.length, jellies: () => jellies.length };
})();
