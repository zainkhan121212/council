// A small motion kit. Rules it follows:
//  - Everything can be interrupted: springs retarget mid-flight instead of restarting.
//  - Short and consistent timing (CSS tokens --t-fast/--t-mid/--t-slow), ease-out on entry.
//  - Nothing moves when Windows asks for reduced motion.
window.Motion = (() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Spring that can be retargeted at any time. k = stiffness, d = damping (change them per move).
  function spring(onUpdate, k = 520, d = 38) {
    const s = { k, d, x: null, v: 0, target: 0, raf: 0, last: 0 };
    function step(now) {
      const dt = Math.min(0.032, (now - s.last) / 1000); s.last = now;
      s.v += (-s.k * (s.x - s.target) - s.d * s.v) * dt;
      s.x += s.v * dt;
      if (Math.abs(s.v) < 0.05 && Math.abs(s.x - s.target) < 0.05) { s.x = s.target; s.v = 0; s.raf = 0; onUpdate(s.x); return; }
      onUpdate(s.x);
      s.raf = requestAnimationFrame(step);
    }
    s.set = (target, jump) => {
      s.target = target;
      if (s.x === null || jump || reduce) { cancelAnimationFrame(s.raf); s.raf = 0; s.x = target; s.v = 0; onUpdate(target); return; }
      if (!s.raf) { s.last = performance.now(); s.raf = requestAnimationFrame(step); }
    };
    return s;
  }

  // Rubber banding: at the end of a list, scrolling further stretches it a little
  // (with growing resistance) and it springs back when you let go.
  function rubberBand(el, limit = 48) {
    if (reduce || !el) return;
    let raw = 0, dir = 0, idle = 0;
    const sp = spring(x => el.style.setProperty('--rb', `${x.toFixed(2)}px`), 380, 30);
    el.classList.add('rb');
    el.addEventListener('wheel', e => {
      const top = el.scrollTop <= 0, bottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      const d = e.deltaY < 0 ? 1 : -1;
      if (!((d > 0 && top) || (d < 0 && bottom))) return;
      if (d !== dir) { raw = 0; dir = d; }
      raw += Math.min(80, Math.abs(e.deltaY)) * 0.5;
      sp.set(dir * limit * (1 - Math.exp(-raw / limit)), true);
      clearTimeout(idle);
      idle = setTimeout(() => { raw = 0; sp.set(0); }, 90);
    }, { passive: true });
  }

  // Replay a CSS entrance class (used for views, menus, the palette).
  function enter(el, cls = 'enter') {
    if (reduce || !el) return;
    el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
  }

  // Staggered entrance: each item starts a little after the previous one (capped, so long lists stay fast).
  function stagger(nodes, { step = 16, max = 10, cls = 'rise' } = {}) {
    if (reduce) return;
    [...nodes].forEach((n, i) => { n.style.animationDelay = `${Math.min(i, max) * step}ms`; enter(n, cls); });
  }

  return { spring, rubberBand, enter, stagger, reduce };
})();
