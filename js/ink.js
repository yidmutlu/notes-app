// Drawing model. Objects are immutable: every edit makes a new object, so undo keeps plain arrays.
// stroke {t:'s', tool, c, w, pts:[x,y,p,...]}  tape {t:'p', c, w, pts, off}  text {t:'t'}  emoji {t:'e'}
// image {t:'i'}  sticky note {t:'n'}
const paths = new WeakMap(), boxes = new WeakMap();
export const FONTS = { Modern: 'Figtree, sans-serif', System: '-apple-system, AppleLike, system-ui, sans-serif', Serif: 'Georgia, serif', Mono: 'Menlo, Consolas, monospace', Hand: '"Bradley Hand", "Segoe Print", cursive' };

const radius = (tool, w, p) => (tool === 'brush' ? w * (.2 + 2.4 * p) : w * (.4 + 1.25 * Math.pow(p, .75))) / 2;

function dense(pts) {
  const n = pts.length / 3, out = [];
  if (n < 3) { for (let i = 0; i < pts.length; i++) out.push(pts[i]); return out; }
  out.push(pts[0], pts[1], pts[2]);
  let ax = pts[0], ay = pts[1], ap = pts[2];
  for (let i = 1; i < n; i++) {
    const j = i * 3, cx = pts[j], cy = pts[j + 1], cp = pts[j + 2], last = i === n - 1;
    const bx = last ? cx : (cx + pts[j + 3]) / 2, by = last ? cy : (cy + pts[j + 4]) / 2, bp = last ? cp : (cp + pts[j + 5]) / 2;
    const k = Math.min(10, Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 1.6)));
    for (let s = 1; s <= k; s++) {
      const t = s / k, u = 1 - t, a = u * u, b = 2 * u * t, c = t * t;
      out.push(a * ax + b * cx + c * bx, a * ay + b * cy + c * by, a * ap + b * cp + c * bp);
    }
    ax = bx; ay = by; ap = bp;
  }
  return out;
}

function outline(o) {
  const d = dense(o.pts), n = d.length / 3, P = new Path2D(), L = [], R = [];
  const dot = i => { const r = radius(o.tool, o.w, d[i * 3 + 2]); P.moveTo(d[i * 3] + r, d[i * 3 + 1]); P.arc(d[i * 3], d[i * 3 + 1], r, 0, 7, true); P.closePath(); };
  dot(0);
  if (n < 2) return P;
  let px = 0, py = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1) * 3, b = Math.min(n - 1, i + 1) * 3;
    let dx = d[b] - d[a], dy = d[b + 1] - d[a + 1];
    const l = Math.hypot(dx, dy);
    if (l < 1e-4) { dx = px; dy = py; } else { dx /= l; dy /= l; }
    if (i && dx * px + dy * py < .6) dot(i); // round off sharp turns
    px = dx; py = dy;
    const r = radius(o.tool, o.w, d[i * 3 + 2]), x = d[i * 3], y = d[i * 3 + 1];
    L.push(x - dy * r, y + dx * r); R.push(x + dy * r, y - dx * r);
  }
  P.moveTo(L[0], L[1]);
  for (let i = 2; i < L.length; i += 2) P.lineTo(L[i], L[i + 1]);
  for (let i = R.length - 2; i >= 0; i -= 2) P.lineTo(R[i], R[i + 1]);
  P.closePath();
  dot(n - 1);
  return P;
}
function centre(pts) {
  const P = new Path2D(), n = pts.length;
  P.moveTo(pts[0], pts[1]);
  if (n < 6) P.lineTo(pts[0] + .01, pts[1]);
  for (let i = 3; i < n - 3; i += 3) P.quadraticCurveTo(pts[i], pts[i + 1], (pts[i] + pts[i + 3]) / 2, (pts[i + 1] + pts[i + 4]) / 2);
  if (n >= 6) P.lineTo(pts[n - 3], pts[n - 2]);
  return P;
}
const shaped = tool => tool === 'fountain' || tool === 'brush';
const pathOf = o => { let p = paths.get(o); if (!p) paths.set(o, p = o.t === 's' && shaped(o.tool) ? outline(o) : centre(o.pts)); return p; };

export function bbox(o) {
  let b = boxes.get(o);
  if (b) return b;
  if (o.pts) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < o.pts.length; i += 3) { x0 = Math.min(x0, o.pts[i]); x1 = Math.max(x1, o.pts[i]); y0 = Math.min(y0, o.pts[i + 1]); y1 = Math.max(y1, o.pts[i + 1]); }
    const m = o.w * (o.tool === 'brush' ? 1.4 : .9) + 1;
    b = [x0 - m, y0 - m, x1 + m, y1 + m];
  } else {
    b = [o.x, o.y, o.x + o.w, o.y + heightOf(o)];
    if (o.r) { const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, c = Math.abs(Math.cos(o.r)), s = Math.abs(Math.sin(o.r)), w = (o.w * c + heightOf(o) * s) / 2, h = (o.w * s + heightOf(o) * c) / 2; b = [cx - w, cy - h, cx + w, cy + h]; }
  }
  boxes.set(o, b);
  return b;
}

let mc;
export const fontOf = o => `${o.i ? 'italic ' : ''}${o.b ? 700 : 400} ${o.size}px ${FONTS[o.font] || FONTS.Modern}`;
export function textLines(o) {
  mc ||= document.createElement('canvas').getContext('2d');
  mc.font = fontOf(o);
  const pad = o.t === 'n' ? 24 : 0, max = o.w - pad, out = [];
  for (const para of (o.text || '').split('\n')) {
    let line = '';
    for (let word of para.split(/(?<=\s)/)) {
      if (line && mc.measureText((line + word).trimEnd()).width > max) { out.push(line.trimEnd()); line = ''; }
      while (word.length > 1 && mc.measureText(word.trimEnd()).width > max) {
        let k = word.length - 1;
        while (k > 1 && mc.measureText(word.slice(0, k)).width > max) k--;
        out.push(word.slice(0, k)); word = word.slice(k);
      }
      line += word;
    }
    out.push(line.trimEnd());
  }
  return out;
}

const heightOf = o => o.t === 't' ? textLines(o).length * o.size * 1.3 : o.h;
export function rotate(o, a, cx, cy) {
  const c = Math.cos(a), s = Math.sin(a), X = (x, y) => cx + (x - cx) * c - (y - cy) * s, Y = (x, y) => cy + (x - cx) * s + (y - cy) * c;
  if (o.pts) { const p = o.pts.slice(); for (let i = 0; i < p.length; i += 3) { p[i] = X(o.pts[i], o.pts[i + 1]); p[i + 1] = Y(o.pts[i], o.pts[i + 1]); } return { ...o, pts: p }; }
  const h = heightOf(o), mx = o.x + o.w / 2, my = o.y + h / 2;
  return { ...o, x: X(mx, my) - o.w / 2, y: Y(mx, my) - h / 2, r: (o.r || 0) + a };
}
export function drawObj(ctx, o, images) {
  ctx.save();
  if (o.r) { const x = o.x + o.w / 2, y = o.y + heightOf(o) / 2; ctx.translate(x, y); ctx.rotate(o.r); ctx.translate(-x, -y); }
  if (o.t === 's') {
    if (o.tool === 'highlighter') { ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = .45; }
    const p = pathOf(o);
    if (shaped(o.tool)) { ctx.fillStyle = o.c; ctx.fill(p); }
    else { ctx.strokeStyle = o.c; ctx.lineWidth = o.w; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke(p); }
  } else if (o.t === 'p') {
    ctx.globalAlpha = o.off ? .22 : 1; ctx.strokeStyle = o.c; ctx.lineWidth = o.w; ctx.lineJoin = 'round'; ctx.stroke(pathOf(o));
  } else if (o.t === 'i') {
    const im = images?.get(o.file);
    if (im) ctx.drawImage(im, o.x, o.y, o.w, o.h); else { ctx.fillStyle = '#8883'; ctx.fillRect(o.x, o.y, o.w, o.h); }
  } else if (o.t === 'e') {
    ctx.font = `${o.h * .82}px -apple-system, "Apple Color Emoji", "Segoe UI Emoji"`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#000'; ctx.fillText(o.text, o.x + o.w / 2, o.y + o.h * .54);
  } else {
    const note = o.t === 'n', lh = o.size * 1.3, pad = note ? 12 : 0;
    if (note) {
      ctx.shadowColor = '#0004'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3; ctx.fillStyle = o.c;
      ctx.beginPath(); ctx.roundRect(o.x, o.y, o.w, o.h, 4); ctx.fill(); ctx.shadowColor = 'transparent'; ctx.clip();
    }
    ctx.font = fontOf(o); ctx.textBaseline = 'middle'; ctx.fillStyle = note ? '#1b1b1b' : o.c; ctx.textAlign = o.align || 'left';
    const x = o.align === 'center' ? o.x + o.w / 2 : o.align === 'right' ? o.x + o.w - pad : o.x + pad;
    textLines(o).forEach((l, i) => ctx.fillText(l, x, o.y + pad + lh * (i + .5)));
  }
  ctx.restore();
}

export function transform(o, dx, dy, k = 1, ox = 0, oy = 0) {
  const X = x => ox + (x - ox) * k + dx, Y = y => oy + (y - oy) * k + dy;
  if (o.pts) return { ...o, w: o.w * k, pts: o.pts.map((v, i) => i % 3 === 0 ? X(v) : i % 3 === 1 ? Y(v) : v) };
  const r = { ...o, x: X(o.x), y: Y(o.y), w: o.w * k };
  if (o.h) r.h = o.h * k;
  if (o.size) r.size = o.size * k;
  return r;
}

const segDist = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};
export function hits(o, x, y, r) {
  const b = bbox(o);
  if (x < b[0] - r || x > b[2] + r || y < b[1] - r || y > b[3] + r) return false;
  if (!o.pts) return true;
  const p = o.pts, R = r + o.w / 2;
  if (p.length < 6) return Math.hypot(p[0] - x, p[1] - y) < R;
  for (let i = 3; i < p.length; i += 3) if (segDist(x, y, p[i - 3], p[i - 2], p[i], p[i + 1]) < R) return true;
  return false;
}
// Returns null when nothing was touched, otherwise the new object list.
export function erase(objs, x, y, r, whole, only = 'all') {
  let changed = false;
  const out = [];
  for (const o of objs) {
    const mine = only === 'tape' ? o.t === 'p' : o.t === 's' && (only === 'all' || (o.tool === 'highlighter') === (only === 'highlighter'));
    if (!mine || !hits(o, x, y, r)) { out.push(o); continue; }
    changed = true;
    if (whole || o.t === 'p') continue;
    const p = fill(o.pts, Math.max(1, r / 3)), R = r + o.w / 4;
    let run = [];
    const flush = () => { if (run.length >= 6) out.push({ ...o, pts: run }); run = []; };
    for (let i = 0; i < p.length; i += 3) Math.hypot(p[i] - x, p[i + 1] - y) < R ? flush() : run.push(p[i], p[i + 1], p[i + 2]);
    flush();
  }
  return changed ? out : null;
}
// Adds points so that no gap is longer than `step`.
export function fill(p, step) {
  const out = [p[0], p[1], p[2]];
  for (let i = 3; i < p.length; i += 3) {
    const k = Math.max(1, Math.ceil(Math.hypot(p[i] - p[i - 3], p[i + 1] - p[i - 2]) / step));
    for (let s = 1; s <= k; s++) for (let c = 0; c < 3; c++) out.push(p[i - 3 + c] + (p[i + c] - p[i - 3 + c]) * s / k);
  }
  return out;
}
export function inside(poly, x, y) {
  let r = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2)
    if ((poly[i + 1] > y) !== (poly[j + 1] > y) && x < (poly[j] - poly[i]) * (y - poly[i + 1]) / (poly[j + 1] - poly[i + 1]) + poly[i]) r = !r;
  return r;
}

// Scribbling back and forth over ink erases it. Returns the remaining objects, or null when this is not a scribble.
export function scribble(pts, objs) {
  if (pts.length < 45) return null;
  const turns = k => { let lo = 1e9, hi = -1e9; for (let i = k; i < pts.length; i += 3) { lo = Math.min(lo, pts[i]); hi = Math.max(hi, pts[i]); } const need = (hi - lo) * .3; let n = 0, dir = 0, ext = pts[k]; for (let i = k; i < pts.length; i += 3) { const d = pts[i] - ext; if (!dir) { if (Math.abs(d) > need) { dir = Math.sign(d); ext = pts[i]; } } else if (d * dir > 0) ext = pts[i]; else if (-d * dir > need) { n++; dir = -dir; ext = pts[i]; } } return hi - lo > 8 ? n : 0; };
  if (turns(0) < 5 && turns(1) < 6) return null;
  const me = { t: 's', w: 1, pts }, gone = new Set();
  for (const o of objs) if (o.t === 's' && o.tool !== 'highlighter') { let n = 0, t = 0; // writing over a highlight must not remove it
    for (let i = 0; i < o.pts.length; i += 3) { t++; if (hits(me, o.pts[i], o.pts[i + 1], 7)) n++; } if (n >= t * .5) gone.add(o); }
  return gone.size ? objs.filter(o => !gone.has(o)) : null;
}
export function closed(pts) {
  let len = 0; for (let i = 3; i < pts.length; i += 3) len += Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]);
  return len > 90 && Math.hypot(pts[0] - pts.at(-3), pts[1] - pts.at(-2)) < len * .18;
}
export function within(poly, objs) {
  return objs.filter(o => {
    if (!o.pts) { const b = bbox(o); return inside(poly, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2); }
    let n = 0, t = 0; for (let i = 0; i < o.pts.length; i += 3) { t++; if (inside(poly, o.pts[i], o.pts[i + 1])) n++; } return n > t * .5;
  });
}

// Turns a rough drawing into a line, ellipse, triangle or quadrilateral.
export function recognise(pts) {
  const q = [];
  for (let i = 0; i < pts.length; i += 3) q.push([pts[i], pts[i + 1]]);
  if (q.length < 3) return null;
  let len = 0;
  for (let i = 1; i < q.length; i++) len += Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
  if (len < 15) return null;
  const a = q[0], z = q[q.length - 1], gap = Math.hypot(a[0] - z[0], a[1] - z[1]);
  const poly = c => fill(c.flatMap(v => [v[0], v[1], .4]), 4);
  if (gap > len * .9) {
    if (Math.abs(a[1] - z[1]) < gap * .06) z[1] = a[1];
    if (Math.abs(a[0] - z[0]) < gap * .06) z[0] = a[0];
    return poly([a, z]);
  }
  if (gap > len * .22) return null;
  const xs = q.map(p => p[0]), ys = q.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), size = Math.hypot(x1 - x0, y1 - y0);
  const rdp = (s, e) => {
    let m = 0, k = 0;
    for (let i = s + 1; i < e; i++) { const d = segDist(...q[i], ...q[s], ...q[e]); if (d > m) { m = d; k = i; } }
    return m > size * .09 ? [...rdp(s, k), ...rdp(k, e).slice(1)] : [q[s], q[e]];
  };
  let far = 0, fd = 0;
  q.forEach((p, i) => { const d = Math.hypot(p[0] - a[0], p[1] - a[1]); if (d > fd) { fd = d; far = i; } });
  let c = [...rdp(0, far), ...rdp(far, q.length - 1).slice(1)].slice(0, -1);
  c = c.filter((p, i) => { const l = c[(i + c.length - 1) % c.length], n = c[(i + 1) % c.length]; return segDist(...p, ...l, ...n) > size * .07; });
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
  const err = q.reduce((s, p) => s + Math.abs(Math.hypot((p[0] - cx) / (rx || 1), (p[1] - cy) / (ry || 1)) - 1), 0) / q.length;
  if (err > .085 && c.length === 3) return poly([...c, c[0]]);
  if (err > .085 && c.length === 4) {
    const level = c.every((p, i) => { const n = c[(i + 1) % 4], dx = Math.abs(p[0] - n[0]), dy = Math.abs(p[1] - n[1]); return Math.min(dx, dy) < Math.max(dx, dy) * .22; });
    if (level) c = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    return poly([...c, c[0]]);
  }
  if (err > .25) return null;
  if (Math.abs(rx - ry) < Math.max(rx, ry) * .15) rx = ry = (rx + ry) / 2;
  const out = [];
  for (let i = 0; i <= 72; i++) { const t = i / 72 * Math.PI * 2; out.push(cx + rx * Math.cos(t), cy + ry * Math.sin(t), .4); }
  return out;
}

export const SECTIONS = {
  Essentials: ['Blank', 'Dotted Paper', 'Squared Paper', 'Ruled Narrow', 'Ruled Wide'],
  'Writing Papers': ['Cornell', 'Legal', 'Single Column Mix', 'Single Column', 'Three Column'],
  Planner: ['Todos', 'Monthly Planner C'],
  Music: ['Music Paper', 'Guitar Score', 'Guitar Tablature'],
};
export const PAPERS = Object.values(SECTIONS).flat();
export const PAPER_COLORS = { Yellow: ['#f7f3cf', '#d6d0a0', '#a39d6c'], White: ['#ffffff', '#d3d9e0', '#8b929b'], Dark: ['#2a2628', '#4d484b', '#8a8487'] };
export const customFile = paper => paper?.startsWith('custom:') ? paper.slice(7) : null;
// `view` [x0,y0,x1,y1] limits the work on very large pages.
export function drawPaper(ctx, w, h, paper = 'Blank', color = 'White', images, view = [0, 0, w, h]) {
  const [bg, ln, hv] = PAPER_COLORS[color] || PAPER_COLORS.White;
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  const file = customFile(paper);
  if (file) { const im = images?.get(file); if (im) ctx.drawImage(im, 0, 0, w, h); return; }
  const H = (y, x = 0, e = w) => { ctx.moveTo(x, y); ctx.lineTo(e, y); }, V = (x, y = 0, e = h) => { ctx.moveTo(x, y); ctx.lineTo(x, e); };
  const rows = (gap, from, to, x, e) => { for (let y = from; y <= to; y += gap) H(y, x, e); };
  const ink = (c, lw, f) => { ctx.strokeStyle = c; ctx.lineWidth = lw; ctx.beginPath(); f(); ctx.stroke(); };
  const m = w * .055, soft = f => ink(ln, 1, f), hard = f => ink(hv, 1.6, f);
  switch (paper) {
    case 'Dotted Paper': {
      ctx.fillStyle = hv; ctx.globalAlpha = .6; const g = 26;
      for (let y = Math.max(g, Math.ceil(view[1] / g) * g); y < Math.min(h, view[3]); y += g) for (let x = Math.max(g, Math.ceil(view[0] / g) * g); x < Math.min(w, view[2]); x += g) ctx.fillRect(x - 1, y - 1, 2, 2);
      ctx.globalAlpha = 1; break;
    }
    case 'Squared Paper': soft(() => { rows(26, 26, h); for (let x = 26; x < w; x += 26) V(x); }); break;
    case 'Ruled Narrow': soft(() => rows(31, 84, h - 30)); break;
    case 'Ruled Wide': soft(() => rows(43, 86, h - 20)); break;
    case 'Cornell': soft(() => rows(31, 100, h - 20)); hard(() => { V(w * .2, 0, h * .845); H(h * .845); }); break;
    case 'Legal': soft(() => rows(31, 100, h - 20)); ink('#d99a9a', 1.6, () => V(w * .14)); break;
    case 'Single Column': soft(() => rows(31, 100, h - 60, m, w - m)); break;
    case 'Single Column Mix': soft(() => { rows(31, h * .5, h - 60, m, w - m); for (let y = 60; y < h * .46; y += 26) H(y, m, w - m); for (let x = m; x <= w - m + 1; x += (w - 2 * m) / 27) V(x, 60, 60 + Math.floor((h * .46 - 60) / 26) * 26); }); break;
    case 'Three Column': soft(() => { const c = (w - 2 * m - 40) / 3; for (let k = 0; k < 3; k++) rows(31, 100, h - 60, m + k * (c + 20), m + k * (c + 20) + c); }); break;
    case 'Todos': { const n = 14, t = h * .1, r = (h * .9 - t) / n; soft(() => { for (let k = 1; k <= n; k++) { H(t + k * r, m, w - m); ctx.rect(w * .205, t + (k - .5) * r - 9, 18, 18); } H(h * .05, m, w - m); for (const x of [m, w * .17, w - m]) V(x, h * .05, h * .9); }); hard(() => H(t, m, w - m)); break; }
    case 'Monthly Planner C': { const t = h * .165, b = h * .95; soft(() => { H(h * .115, w * .3, w * .7); H(t + 38); for (let k = 1; k < 7; k++) V(w * k / 7, t, b); for (let k = 1; k < 5; k++) H(t + 38 + (b - t - 38) * k / 5); }); hard(() => { H(t); H(b); }); break; }
    case 'Music Paper': soft(() => { for (let y = h * .14; y < h * .85; y += h * .114) rows(11, y, y + 45, m, w - m); }); break;
    case 'Guitar Score': for (let y = h * .125; y < h * .75; y += h * .285) { soft(() => { rows(11, y + 10, y + 55, m, w - m); rows(14, y + 122, y + 193, m, w - m); }); hard(() => V(m, y + 10, y + 192)); } break;
    case 'Guitar Tablature': soft(() => { for (let y = h * .145; y < h * .85; y += h * .17) rows(15, y, y + 76, m, w - m); }); break;
  }
}
