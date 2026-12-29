// The floating tool bar: drag it anywhere, and it springs to the nearest edge of the page.
const SIDE = { left: 1, right: 1 };
export function makeDock(bar, stage, { get, set }) {
  let x = 0, y = 0, vx = 0, vy = 0, raf = 0, last = 0, grab = null, skipClick = false, dock = get() || 'bottom';
  const still = matchMedia('(prefers-reduced-motion:reduce)');
  const draw = () => { bar.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-50%)`; };
  const pop = (from, ms) => still.matches || bar.animate([{ opacity: .35, scale: from }, { opacity: 1, scale: 1 }], { duration: ms, easing: 'cubic-bezier(.2,.9,.3,1.15)' });
  function turn(d, animate) {
    const flip = !!SIDE[d] !== bar.classList.contains('vert');
    bar.classList.toggle('vert', !!SIDE[d]); stage.dataset.dock = d;
    if (flip && animate) pop(.8, 240);
    return flip;
  }
  function home() {
    const W = stage.clientWidth, H = stage.clientHeight, w = bar.offsetWidth, h = bar.offsetHeight;
    if (dock === 'top') return [W / 2, 12 + h / 2];
    if (dock === 'bottom') return [W / 2, H - 20 - h / 2];
    // On the sides, stay clear of the undo buttons in the top left corner.
    return [dock === 'left' ? 10 + w / 2 : W - 10 - w / 2, Math.max(H / 2, Math.min(60 + h / 2, H - 8 - h / 2))];
  }
  const nearest = (a, b) => { const W = stage.clientWidth, H = stage.clientHeight; return Object.entries({ left: a, right: W - a, top: b, bottom: H - b }).sort((p, q) => p[1] - q[1])[0][0]; };
  function spring(now) {
    const dt = Math.min(.032, (now - last) / 1000 || .016); last = now;
    if (grab) { // follow the finger exactly; after a turn, slide the bar's middle under it
      if (grab.centre) { grab.ox *= Math.exp(-dt * 16); grab.oy *= Math.exp(-dt * 16); }
      x = grab.px + grab.ox; y = grab.py + grab.oy; draw(); raf = requestAnimationFrame(spring); return;
    }
    const [tx, ty] = home();
    for (let i = 0; i < 4; i++) { const s = dt / 4; vx += (-330 * (x - tx) - 27 * vx) * s; vy += (-330 * (y - ty) - 27 * vy) * s; x += vx * s; y += vy * s; }
    if (Math.hypot(x - tx, y - ty) < .3 && Math.hypot(vx, vy) < 6) { x = tx; y = ty; vx = vy = 0; raf = 0; draw(); return; }
    draw(); raf = requestAnimationFrame(spring);
  }
  const run = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(spring); } };
  function place() { // no animation: opening, rotating the iPad, new buttons
    if (grab) return;
    cancelAnimationFrame(raf); raf = 0; vx = vy = 0; dock = get() || 'bottom'; turn(dock); [x, y] = home(); draw();
  }
  const at = e => { const b = stage.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  bar.addEventListener('pointerdown', e => {
    if (grab || e.button) return;
    skipClick = false;
    const [px, py] = at(e); let on = false, lx = px, ly = py, lt = e.timeStamp;
    const move = m => {
      if (m.pointerId !== e.pointerId) return;
      const [a, b] = at(m);
      if (!on) {
        if (Math.hypot(a - px, b - py) < 8) return;
        on = skipClick = true; grab = { ox: x - px, oy: y - py, px: a, py: b }; vx = vy = 0; bar.classList.add('drag');
        try { bar.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        run();
      }
      m.preventDefault();
      const dt = Math.max(1, m.timeStamp - lt) / 1000;
      if (m.timeStamp > lt) { vx = vx * .5 + (a - lx) / dt * .5; vy = vy * .5 + (b - ly) / dt * .5; lx = a; ly = b; lt = m.timeStamp; }
      grab.px = a; grab.py = b;
      if (turn(nearest(a, b), true)) grab.centre = true;
    };
    const up = u => {
      if (u.pointerId !== e.pointerId) return;
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      if (!on) return;
      x = grab.px + grab.ox; y = grab.py + grab.oy; grab = null; bar.classList.remove('drag');
      if (u.timeStamp - lt > 90) vx = vy = 0;
      const c = Math.min(1, 2600 / (Math.hypot(vx, vy) || 1)); vx *= c; vy *= c;
      const W = stage.clientWidth, H = stage.clientHeight, inside = (v, m) => Math.max(0, Math.min(m, v));
      dock = nearest(inside(lx + vx * .16, W), inside(ly + vy * .16, H)); // a flick carries it to the next edge
      turn(dock, true); set(dock);
      if (still.matches) place(); else run();
      setTimeout(() => { skipClick = false; }, 60);
    };
    addEventListener('pointermove', move, { passive: false }); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
  bar.addEventListener('click', e => { if (skipClick) { e.stopPropagation(); e.preventDefault(); skipClick = false; } }, true);
  return { place, pop: () => pop(.94, 170), settle: () => grab || run() };
}
