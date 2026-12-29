import * as db from './db.js';
import { icon } from './icons.js';
import { esc, el, menu, popover, sheet, confirmBox, ask, toast, pick, deliver, closeLayer } from './ui.js';
import * as ink from './ink.js';
import { loadPdf, renderPdf, pdfLib } from './pdf.js';
import { makeDock } from './dock.js';
import { timerMenu, stop as stopTimer } from './timer.js';
import { toggleRuler, rulerOn, isRuler, edgeAt } from './ruler.js';

const root = document.getElementById('editor');
const GAP = 14, BGW = 1200;
const COLORS = ['#000000', '#5b5b5e', '#8e8e93', '#c7c7cc', '#ffffff', '#6a1b7a', '#c80000', '#e5354b', '#f07f8b', '#f08a24', '#1573ff', '#123f8c', '#0f7a4a', '#6fd13c', '#fdf37a', '#7a00d0'];
const NOTES = ['#f4a3ad', '#f9c79a', '#f9e27a', '#a5ea9b', '#a4eef0', '#b9dcfb', '#dcc8fb', '#f7bfe8', '#dfe1dc', '#ffffff'];
const KINDS = { fountain: [1.8, 2.8, 4.2], ball: [1.2, 2, 3.2], brush: [3, 5, 8], highlighter: [12, 20, 32], tape: [18, 28, 44], shape: [1.4, 2.2, 3.6] };
const ERASERS = [6, 14, 32];
let T = {
  tool: 'pen', kind: 'fountain', colors: ['#1573ff', '#000000', '#ff0000', '#ffffff', '#7a00d0'],
  pens: { fountain: { c: '#000000', w: 1 }, ball: { c: '#000000', w: 1 }, brush: { c: '#000000', w: 1 }, highlighter: { c: '#fdf37a', w: 1 }, tape: { c: '#f9c79a', w: 1 }, shape: { c: '#000000', w: 1 } },
  eraser: { s: 1, whole: false }, text: { c: '#000000', size: 20, font: 'Modern', b: false, i: false, align: 'left' }, el: { shape: 'auto', c: '#000000', w: 1 }, note: NOTES[2], only: 'all', favs: [],
};
let onExit, tabs = [], doc = null, pages = [], ro = false, V = { s: 1, x: 0, y: 0 }, cw = 0, ch = 0, dpr = 2;
let bar, barTool, stage, main, over, mx, ox, moving = false, finger = false, hold = true, gestures = true, paneMode = false, backTool = null, loop = null, loopTimer, guides = null, play = null;
const views = new Map(), undos = new Map(), rts = new Map(), pdfs = new Map(), images = new Map(), names = new Map();
const rt = p => { let r = rts.get(p.id); if (!r) rts.set(p.id, r = {}); return r; };
const pageById = id => pages.find(p => p.id === id);

/* ---------- saving ---------- */
const dirty = new Map();
let saveTimer, dirtySince = 0, chain = Promise.resolve(), firstTouched = false;
function touch(p) {
  dirty.set(p.id, p); rt(p).stale = true;
  if (p === pages[0]) firstTouched = true;
  clearTimeout(saveTimer); saveTimer = setTimeout(quietFlush, 350); dirtySince ||= Date.now();
}
// Saving a full page takes a moment, so it waits for the pen to lift (4 seconds at most).
function quietFlush() { if (live && Date.now() - dirtySince < 4000) saveTimer = setTimeout(quietFlush, 150); else flush(); }
export function flush() {
  clearTimeout(saveTimer); dirtySince = 0;
  if (!dirty.size) return chain;
  const l = [...dirty.values()], id = l[0].doc; dirty.clear();
  return chain = chain.catch(() => {}).then(async () => {
    try { await db.putMany('pages', l); await patchDoc(id, { modified: Date.now() }); }
    catch (e) { l.forEach(p => { if (!dirty.has(p.id)) dirty.set(p.id, p); }); throw e; }
  });
}
async function patchDoc(id, v) { const d = await db.get('items', id); if (d) { Object.assign(d, v); await db.put('items', d); if (doc?.id === id) Object.assign(doc, v); } }
const saveTools = () => db.put('kv', T, 'tools');

/* ---------- opening and tabs ---------- */
export function initEditor(o) {
  onExit = o.onExit; paneMode = !!o.pane;
  addEventListener('message', async e => {
    if (e.origin !== location.origin) return;
    if (paneMode && e.data === 'leave') { if (doc) await leave(); parent.postMessage('left', location.origin); }
    if (!paneMode && (e.data === 'left' || e.data === 'close-pane')) e.data === 'left' ? dropPane() : closePane();
  });
  root.innerHTML = `<div class="tabs"></div><div class="tools"></div><div class="stage"><canvas></canvas><canvas></canvas>
    <div class="undo only-edit"><button data-t="undo" aria-label="Undo">${icon('undo', 20)}</button><button data-t="redo" aria-label="Redo">${icon('redo', 20)}</button></div><div class="pgno"></div><div class="pbar only-edit"></div></div>`;
  stage = root.querySelector('.stage'); [main, over] = stage.querySelectorAll('canvas');
  mx = main.getContext('2d'); ox = over.getContext('2d');
  bar = makeDock(stage.querySelector('.pbar'), stage, { get: () => T.dock, set: d => { T.dock = d; saveTools(); } });
  new ResizeObserver(resize).observe(stage);
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { endText(); flush(); } });
  stage.addEventListener('pointerdown', down); stage.addEventListener('pointermove', move);
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', cancel);
  for (const t of ['touchstart', 'touchmove']) stage.addEventListener(t, e => { if (e.target === stage) e.preventDefault(); }, { passive: false });
  stage.addEventListener('wheel', e => {
    if (e.target !== stage) return; e.preventDefault();
    e.ctrlKey ? zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY / 200)) : (V.x -= e.deltaX, V.y -= e.deltaY); clamp(); motion();
  }, { passive: false });
  root.addEventListener('click', onClick);
  addEventListener('keydown', e => {
    if (root.hidden || e.target.matches('input,textarea')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    if ((k === 'delete' || k === 'backspace') && sel) dropSel();
  });
}
export async function openDoc(id) {
  if (pane?.dataset.id === id) return toast('This document is open on the right.');
  if (doc) await leave();
  T = Object.assign(T, await db.get('kv', 'tools'));
  finger = !!await db.get('kv', 'finger'); hold = !await db.get('kv', 'nohold'); gestures = !await db.get('kv', 'nogest'); lead = await db.get('kv', 'lead') ?? 16;
  const d = await db.get('items', id), ps = await db.pagesOf(id);
  if (!d || !ps.length) { toast('This document could not be opened.'); return exit(); }
  doc = d; pages = ps; names.set(id, d.name);
  if (!tabs.includes(id)) { tabs.push(id); if (tabs.length > 6) tabs.shift(); }
  await patchDoc(id, { opened: Date.now() });
  root.hidden = false; root.classList.remove('hidebars');
  layout(); size();
  const v = views.get(id);
  if (v) V = { ...v }; else {
    const board = d.kind === 'board', s = board ? 1 : Math.min((cw - 24) / pages[0].w, 1.3);
    V = board ? { s, x: (cw - pages[0].w) / 2, y: (ch - pages[0].h) / 2 } : { s, x: 0, y: 8 };
    if (d.at) { const p = pages[d.at]; if (p) V.y = 8 - p.top * s; }
  }
  clamp(); chrome(); settle();
  await loadImages(pages); draw();
}
async function leave() {
  cancelAnimationFrame(inertia); clearTimeout(settleTimer); clearTimeout(idleTimer);
  endText(); closePanel(); clearSel(); stopRec(); closePlayer();
  views.set(doc.id, { ...V });
  const id = doc.id, own = doc.ownCover || (doc.cover && !firstTouched), at = pages.indexOf(current());
  await flush();
  const p0 = pages[0];
  await patchDoc(id, { at });
  if (firstTouched && !own) await patchDoc(id, await thumbOf(p0));
  firstTouched = false;
  for (const r of rts.values()) freeRt(r);
  rts.clear(); doc = null; pages = [];
}
/* ---------- second document beside this one ---------- */
let pane = null, paneDone;
function openPane(id) {
  if (pane) return toast('Close the document on the right first.');
  pane = el(`<div class="beside"><iframe title="Second document" allow="microphone" src="./?pane=${encodeURIComponent(id)}"></iframe></div>`); pane.dataset.id = id;
  document.body.append(pane); document.body.classList.add('split');
}
function dropPane() { pane?.remove(); pane = null; document.body.classList.remove('split'); paneDone?.(); paneDone = null; }
function closePane() { // the other side saves first, then answers "left"
  if (!pane) return Promise.resolve();
  return new Promise(ok => { paneDone = ok; pane.querySelector('iframe').contentWindow.postMessage('leave', location.origin); setTimeout(() => { if (paneDone === ok) dropPane(); }, 3000); });
}
async function chooseBeside() {
  const l = (await db.all('items')).filter(i => i.type === 'doc' && !i.trashed && !['text', 'study', 'file'].includes(i.kind) && i.id !== doc.id).sort((a, b) => (b.opened || b.modified) - (a.opened || a.modified)).slice(0, 40);
  if (!l.length) return toast('There is no other document to open.');
  menu(root.querySelector('[data-t=more]'), l.map(i => ({ label: i.name, icon: 'doc', fn: () => openPane(i.id) })));
}
async function exit() {
  if (paneMode) return parent.postMessage('close-pane', location.origin);
  stopTimer(); if (rulerOn()) toggleRuler(stage); await closePane();
  if (doc) await leave();
  root.hidden = true;
  for (const p of pdfs.values()) p.then(d => d.loadingTask.destroy(), () => {});
  pdfs.clear(); images.forEach(i => i.close?.()); images.clear();
  await onExit();
}
export async function closeTabs(ids) {
  tabs = tabs.filter(t => !ids.includes(t)); ids.forEach(i => { views.delete(i); undos.delete(i); });
}
async function loadImages(ps) {
  for (const f of new Set(ps.flatMap(p => [ink.customFile(p.paper), ...p.objs.map(o => o.file)].filter(Boolean)))) if (!images.has(f)) {
    const b = await db.fileBlob(f); if (b) try { images.set(f, await createImageBitmap(b)); } catch { /* shown as a grey box */ }
  }
}
const pdfOf = f => { if (!pdfs.has(f)) pdfs.set(f, db.get('files', f).then(x => { if (!x) throw new Error('The PDF file is missing.'); return loadPdf(x.data); })); return pdfs.get(f); };

/* ---------- page rendering ---------- */
async function pageCanvas(p, width, transparent) {
  await loadImages([p]);
  const c = document.createElement('canvas'), k = width / p.w;
  if (p.pdf && !transparent) await renderPdf(await (await pdfOf(p.pdf.file)).getPage(p.pdf.n), c, width);
  else { c.width = width; c.height = Math.round(p.h * k); }
  const x = c.getContext('2d'); x.setTransform(k, 0, 0, k, 0, 0);
  if (!p.pdf && !transparent) ink.drawPaper(x, p.w, p.h, p.paper, p.color, images);
  for (const o of p.objs) ink.drawObj(x, o, images);
  return c;
}
const blobOf = (c, type, q) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('Could not render the page')), type, q));
async function thumbOf(p) { const c = await pageCanvas(p, 340); return { thumb: await (await blobOf(c, 'image/jpeg', .85)).arrayBuffer(), thumbAt: Date.now(), ratio: p.w / p.h }; }
export const firstThumb = async id => thumbOf((await db.pagesOf(id))[0]);

/* ---------- viewport ---------- */
function layout() { let y = 0; for (const p of pages) { p.top = y; y += p.h + GAP; } }
const total = () => { const p = pages[pages.length - 1]; return p.top + p.h; };
function size() {
  cw = stage.clientWidth; ch = stage.clientHeight; dpr = Math.min(devicePixelRatio || 1, 2);
  for (const c of [main, over]) { c.width = cw * dpr; c.height = ch * dpr; c.style.width = cw + 'px'; c.style.height = ch + 'px'; }
}
function resize() { if (root.hidden || !doc || (stage.clientWidth === cw && stage.clientHeight === ch)) return;
  const was = cw, y = V.y / V.s; size(); if (was && was !== cw && doc.kind !== 'board') { V.s *= cw / was; V.y = y * V.s; } // keep the page as wide as before, relative to the screen
  clamp(); settle(); bar.place(); }
function clamp() {
  V.s = Math.max(.35, Math.min(7, V.s));
  const w = pages[0].w * V.s, h = total() * V.s, m = 60;
  V.x = w <= cw ? (cw - w) / 2 : Math.max(cw - w - m, Math.min(m, V.x));
  V.y = h + 16 <= ch ? 8 : Math.max(ch - h - 90, Math.min(8, V.y));
}
function zoomAt(x, y, k) { const s = Math.max(.35, Math.min(7, V.s * k)); V.x = x - (x - V.x) * s / V.s; V.y = y - (y - V.y) * s / V.s; V.s = s; }
const toWorld = (x, y) => [(x - V.x) / V.s, (y - V.y) / V.s];
const visible = (m = 0) => pages.filter(p => (p.top + p.h) * V.s + V.y > -m && p.top * V.s + V.y < ch + m);
const pageAt = (x, y) => { const [wx, wy] = toWorld(x, y); return pages.find(p => wx >= 0 && wx <= p.w && wy >= p.top && wy <= p.top + p.h); };
const current = () => { const y = (ch * .4 - V.y) / V.s; return pages.find(p => y < p.top + p.h + GAP) || pages[pages.length - 1]; };

let raf = 0, settleTimer, idleTimer, inertia = 0;
function draw() { raf ||= requestAnimationFrame(() => { raf = 0; if (doc) paint(); }); }
function motion() { moving = true; draw(); clearTimeout(settleTimer); settleTimer = setTimeout(settle, 110); }
function settle() { moving = false; draw(); sharpen(); clearTimeout(idleTimer); idleTimer = setTimeout(warm, 160); }
function paint() {
  mx.setTransform(1, 0, 0, 1, 0, 0); mx.fillStyle = '#1a191b'; mx.fillRect(0, 0, main.width, main.height);
  for (const p of visible()) {
    const r = rt(p); at(mx, p);
    if (moving && !play && r.cache && !r.stale) mx.drawImage(r.cache, 0, 0, p.w, p.h); else crisp(p);
  }
  overlay(); placeText();
  const n = pages.indexOf(current()) + 1, e = stage.querySelector('.pgno'), t = `${n} of ${pages.length}`;
  if (e.textContent !== t) { e.textContent = t; stage.querySelectorAll('.th').forEach((h, i) => h.classList.toggle('on', i === n - 1)); }
}
function at(x, p) { const k = V.s * dpr; x.setTransform(k, 0, 0, k, V.x * dpr, (V.y + p.top * V.s) * dpr); }
function crisp(p) {
  const r = rt(p), y0 = -V.y / V.s - p.top, y1 = y0 + ch / V.s, x0 = -V.x / V.s, x1 = x0 + cw / V.s;
  mx.save(); mx.beginPath(); mx.rect(0, 0, p.w, p.h); mx.clip();
  if (p.pdf) {
    mx.fillStyle = '#fff'; mx.fillRect(0, 0, p.w, p.h);
    if (r.bg) mx.drawImage(r.bg, 0, 0, p.w, p.h);
    if (r.hi) mx.drawImage(r.hi.c, r.hi.x, r.hi.y, r.hi.w, r.hi.h);
  } else ink.drawPaper(mx, p.w, p.h, p.paper, p.color, images, [x0, y0, x1, y1]);
  for (const o of p.objs) { const b = ink.bbox(o); if (b[3] > y0 && b[1] < y1 && b[2] > x0 && b[0] < x1 && o !== editing?.o && o !== editing?.o.src) { if (play && o.at > play.now && o.at <= play.end) { mx.globalAlpha = .14; ink.drawObj(mx, o.tool === 'highlighter' ? { ...o, tool: 'ball', w: 1 } : o, images); mx.globalAlpha = 1; } else ink.drawObj(mx, o, images); } }
  mx.restore();
}
const freeRt = r => { r.task?.cancel(); r.task = null; for (const c of [r.bg, r.cache, r.hi?.c]) if (c) c.width = 0; r.bg = r.cache = r.hi = null; r.busy = false; };
// PDF pages: a medium bitmap for scrolling, then an exact one for the visible part.
function sharpen() {
  const near = new Set(visible(ch));
  for (const [id, r] of rts) if (![...near].some(p => p.id === id)) { freeRt(r); rts.delete(id); }
  for (const p of near) if (p.pdf) {
    const r = rt(p);
    if (!r.bg && !r.busy) {
      r.busy = true;
      (async () => {
        const c = document.createElement('canvas');
        await renderPdf(await (await pdfOf(p.pdf.file)).getPage(p.pdf.n), c, BGW, null, t => r.task = t);
        if (rts.get(p.id) !== r) { c.width = 0; return; }
        r.task = null; r.bg = c; r.stale = true; r.busy = false; draw(); sharpen(); clearTimeout(idleTimer); idleTimer = setTimeout(warm, 160);
      })().catch(e => { r.busy = false; if (e.name !== 'RenderingCancelledException') { console.error(e); toast('This page could not be drawn.'); r.bg ||= document.createElement('canvas'); } });
    } else if (r.bg && p.w * V.s * dpr > BGW * 1.03) sharp(p, r);
  }
}
function sharp(p, r) {
  const W = p.w * V.s * dpr, y0 = Math.max(0, -V.y / V.s - p.top), y1 = Math.min(p.h, y0 === 0 ? (ch - V.y) / V.s - p.top : y0 + ch / V.s), x0 = Math.max(0, -V.x / V.s), x1 = Math.min(p.w, (cw - V.x) / V.s);
  if (y1 <= y0 || x1 <= x0) return;
  if (r.hi && Math.abs(r.hi.W - W) < 1 && r.hi.x <= x0 + 1 && r.hi.y <= y0 + 1 && r.hi.x + r.hi.w >= x1 - 1 && r.hi.y + r.hi.h >= y1 - 1) return;
  const k = V.s * dpr, g = { x: Math.floor(x0 * k), y: Math.floor(y0 * k) }; g.w = Math.ceil(x1 * k) - g.x; g.h = Math.ceil(y1 * k) - g.y;
  r.task?.cancel();
  (async () => {
    const c = document.createElement('canvas'), pg = await (await pdfOf(p.pdf.file)).getPage(p.pdf.n);
    let mine; await renderPdf(pg, c, W, g, t => { mine = r.task = t; });
    if (rts.get(p.id) !== r || r.task !== mine) { c.width = 0; return; }
    r.task = null; if (r.hi) r.hi.c.width = 0;
    r.hi = { c, W, x: g.x / k, y: g.y / k, w: g.w / k, h: g.h / k }; draw();
  })().catch(e => { if (e.name !== 'RenderingCancelledException') console.error(e); });
}
// Builds scrolling bitmaps one page at a time while nothing is happening.
function warm() {
  if (moving || live || !doc) return;
  const p = visible(ch * .6).find(q => { const r = rt(q); return q.w <= 1500 && (!r.cache || r.stale) && (!q.pdf || r.bg); });
  if (!p) return;
  const r = rt(p), c = r.cache || document.createElement('canvas'), k = BGW / p.w;
  c.width = BGW; c.height = Math.round(p.h * k);
  const x = c.getContext('2d'); x.scale(k, k);
  if (p.pdf) x.drawImage(r.bg, 0, 0, p.w, p.h); else ink.drawPaper(x, p.w, p.h, p.paper, p.color, images);
  for (const o of p.objs) ink.drawObj(x, o, images);
  r.cache = c; r.stale = false;
  idleTimer = setTimeout(warm, 60);
}

/* ---------- editing and undo ---------- */
const hist = () => { let h = undos.get(doc.id); if (!h) undos.set(doc.id, h = { u: [], r: [] }); return h; };
function commit(changes) { // [{id, before, after}]
  changes = changes.filter(c => c.before !== c.after); if (!changes.length) return;
  const h = hist(); h.u.push(changes); h.r = []; if (h.u.length > 150) h.u.shift();
  for (const c of changes) { const p = pageById(c.id); p.objs = c.after; touch(p); }
  undoState(); clearTimeout(idleTimer); idleTimer = setTimeout(warm, 1100);
}
const change = (p, after) => { commit([{ id: p.id, before: p.objs, after }]); draw(); };
function step(from, to, key) {
  endText(); clearSel();
  const c = hist()[from].pop(); if (!c) return;
  hist()[to].push(c);
  for (const x of c) { const p = pageById(x.id); if (p) { p.objs = x[key]; touch(p); } }
  loadImages(pages).then(draw); undoState(); draw();
}
const undo = () => step('u', 'r', 'before'), redo = () => step('r', 'u', 'after');
function undoState() { const h = hist(); stage.querySelector('[data-t=undo]').disabled = !h.u.length; stage.querySelector('[data-t=redo]').disabled = !h.r.length; }

/* ---------- pointer input ---------- */
let live = null, sel = null, drag = null, penId = null, clip = null;
const touches = new Map();
let gest = null;
const xy = e => { const b = stage.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
const press = e => {
  if (e.pointerType === 'pen' && e.pressure > 0 && e.pressure !== .5) return e.pressure;
  // No pressure (USB-C Pencil, finger, mouse): thinner when moving faster.
  const v = live?.v || 0; return Math.max(.22, .52 - v * .09);
};
function down(e) {
  if (e.target !== stage && !(e.pointerType !== 'touch' && isRuler(e.target))) return;
  e.preventDefault(); closeLayer(); cancelAnimationFrame(inertia);
  const [x, y] = xy(e);
  if (e.pointerType === 'touch') {
    if (penId !== null) return;
    touches.set(e.pointerId, [x, y]);
    if (!finger || ro || touches.size > 1) { if (live || drag) abort(); return startGesture(e); }
  } else if (e.pointerType === 'mouse' && e.button) return;
  try { stage.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  if (ro) { touches.set(e.pointerId, [x, y]); return startGesture(e); }
  if (e.pointerType === 'pen') { touches.clear(); gest = null; }
  penId = e.pointerId;
  if (editing) { endText(); drag = { m: 'none' }; return; }
  const p = pageAt(x, y);
  begin(p, x, y, e);
}
function begin(p, x, y, e) {
  const tool = T.tool;
  if (tool === 'laser') { live = { laser: true, pts: [] }; addLaser(x, y); return; }
  if (tool === 'lasso' && sel) {
    const q = pageById(sel.id), [wx, wy0] = toWorld(x, y), wy = wy0 - q.top, b = selBox();
    const m = 16 / V.s, mid = (b[0] + b[2]) / 2;
    if (Math.hypot(wx - mid, wy - b[1] + 26 / V.s) < m * 1.3) drag = { m: 'rot', cx: mid, cy: (b[1] + b[3]) / 2, a: Math.atan2(wy - (b[1] + b[3]) / 2, wx - mid) };
    else if (Math.hypot(wx - b[2], wy - b[3]) < m * 1.4) drag = { m: 'scale', b };
    else if (wx > b[0] - m && wx < b[2] + m && wy > b[1] - m && wy < b[3] + m) drag = { m: 'move' };
    if (drag) { Object.assign(drag, { q, before: q.objs, set: sel.set, x: wx, y: wy, box: b }); stage.querySelector('.selbar')?.remove(); return; }
    clearSel();
    if (backTool) { setTool(backTool); drag = { m: 'none' }; return; }
  }
  if (!p) { drag = { m: 'none' }; return; }
  let [wx, wy] = toWorld(x, y); wy -= p.top;
  if (tool === 'pen') {
    const o = T.pens[T.kind];
    if (T.kind === 'tape') { const t = p.objs.findLast(a => a.t === 'p' && ink.hits(a, wx, wy, 0)); if (t) { drag = { m: 'none' }; return change(p, p.objs.map(a => a === t ? { ...a, off: !a.off } : a)); } }
    const edge = edgeAt(x, y); if (edge) { [x, y] = edge(x, y); [wx, wy] = toWorld(x, y); wy -= p.top; }
    live = { p, edge, kind: T.kind, c: o.c, w: KINDS[T.kind][o.w], pts: [wx, wy, press(e)], t: e.timeStamp, sx: x, sy: y, hx: x, hy: y };
    if (gestures && loop && loop.p === p && p.objs.at(-1) === loop.o && ink.hits(loop.o, wx, wy, 14 / V.s)) { clearTimeout(loopTimer); loopTimer = setTimeout(loopToLasso, 430); }
    if (!edge) armHold(); overlay();
  } else if (tool === 'elements') live = { p, el: T.el.shape, kind: 'shape', c: T.el.c, w: KINDS.shape[T.el.w], pts: [wx, wy, .4], ax: wx, ay: wy, t: 0 };
  else if (tool === 'eraser') { drag = { m: 'erase', snap: new Map(), x, y, sx: x, sy: y }; eraseAt(x, y); }
  else if (tool === 'lasso') drag = { m: 'lasso', p, poly: [wx, wy], sx: x, sy: y };
  else drag = { m: 'tap', p, wx, wy, sx: x, sy: y };
}
function move(e) {
  const [x, y] = xy(e);
  if (touches.has(e.pointerId) && gest) { touches.set(e.pointerId, [x, y]); return moveGesture(e); }
  if (e.pointerId !== penId) { if (T.tool === 'eraser' && !ro && e.pointerType !== 'touch' && penId === null && e.target === stage) { hover = [x, y]; overlay(); } return; }
  e.preventDefault();
  const ev = e.getCoalescedEvents?.() || []; if (!ev.length) ev.push(e);
  if (live?.laser) return ev.forEach(c => addLaser(...xy(c)));
  if (live) {
    if (live.done) return;
    if (live.el && live.el !== 'auto') { const [wx, wy] = toWorld(x, y); live.pts = shapePts(live.el, live.ax, live.ay, wx, wy - live.p.top); return overlay(); }
    for (const c of ev) addPoint(c);
    live.pred = live.edge ? null : ahead(e); clearTimeout(restTimer); restTimer = setTimeout(() => { if (live?.pred) { live.pred = live.pred.slice(0, 3); overlay(); } }, 34); // no overshoot when the pen rests
    penStats(e, ev.length);
    if (!live.edge && Math.hypot(x - live.hx, y - live.hy) > 4) { live.hx = x; live.hy = y; clearTimeout(loopTimer); armHold(); }
    return overlay();
  }
  if (!drag) return;
  if (drag.m === 'erase') { const d = Math.hypot(x - drag.x, y - drag.y), n = Math.max(1, Math.ceil(d / 6)); for (let i = 1; i <= n; i++) eraseAt(drag.x + (x - drag.x) * i / n, drag.y + (y - drag.y) * i / n); drag.x = x; drag.y = y; hover = [x, y]; overlay(); }
  else if (drag.m === 'lasso') { if (Math.hypot(x - drag.sx, y - drag.sy) > 10) drag.far = true; for (const c of ev) { const [a, b] = toWorld(...xy(c)); drag.poly.push(a, b - drag.p.top); } overlay(); }
  else if (drag.m === 'rot') {
    const q = drag.q, [wx, wy] = toWorld(x, y), set = new Set(); let a = Math.atan2(wy - q.top - drag.cy, wx - drag.cx) - drag.a; const s = Math.round(a / (Math.PI / 4)) * Math.PI / 4; if (Math.abs(a - s) < .05) a = s;
    q.objs = drag.before.map(o => { if (!drag.set.has(o)) return o; const n = ink.rotate(o, a, drag.cx, drag.cy); set.add(n); return n; }); sel.set = set; rt(q).stale = true; draw();
  } else if (drag.m === 'move' || drag.m === 'scale') {
    const q = drag.q, [wx, wy0] = toWorld(x, y), wy = wy0 - q.top, b = drag.b;
    let dx = wx - drag.x, dy = wy - drag.y; if (!b) [dx, dy] = snap(q, dx, dy);
    const k = b ? Math.max(.08, Math.max((wx - b[0]) / (b[2] - b[0]), (wy - b[1]) / (b[3] - b[1]))) : 1, set = new Set();
    q.objs = drag.before.map(o => { if (!drag.set.has(o)) return o; const n = b ? ink.transform(o, 0, 0, k, b[0], b[1]) : ink.transform(o, dx, dy); set.add(n); return n; });
    sel.set = set; rt(q).stale = true; draw();
  }
}
function loopToLasso() { // a circle followed by a long press on it becomes a selection
  if (!live || !loop || Math.hypot(live.sx - live.hx, live.sy - live.hy) > 5 || live.pts.length > 24) return;
  const { p, o } = loop, rest = p.objs.filter(a => a !== o), poly = []; loop = null; live = null; clearTimeout(holdTimer);
  for (let i = 0; i < o.pts.length; i += 3) poly.push(o.pts[i], o.pts[i + 1]);
  const l = ink.within(poly, rest); if (!l.length) { drag = { m: 'none' }; return overlay(); }
  hist().u.pop(); p.objs = rest; touch(p); undoState();
  setTool('lasso'); backTool = 'pen'; drag = { m: 'none' }; select(p, l); draw();
}
function addPoint(c) {
  let [x, y] = xy(c); const l = live; if (l.edge) [x, y] = l.edge(x, y);
  const dt = Math.max(1, c.timeStamp - l.t), d = Math.hypot(x - l.sx, y - l.sy);
  (l.trail ||= []).push([c.timeStamp, x, y]); if (l.trail.length > 14) l.trail.shift();
  if (d < .6) return;
  l.v = (l.v || 0) * .8 + d / dt * .2; l.t = c.timeStamp;
  l.sx += (x - l.sx) * .72; l.sy += (y - l.sy) * .72; // removes sensor jitter
  const [wx, wy] = toWorld(l.sx, l.sy), lp = l.pts.at(-1);
  l.pts.push(+wx.toFixed(2), +(wy - l.p.top).toFixed(2), +(lp + (press(c) - lp) * .4).toFixed(3));
}
let holdTimer, restTimer, lead = 16;
// The screen always shows the past by a frame or two. This draws the newest raw point at once, then
// extends the line a few milliseconds along its current direction. Only the picture is ahead, never the saved ink.
function ahead(e) {
  const l = live, h = l.trail; if (!h?.length) return null;
  const pr = l.pts.at(-1), at = (x, y) => { const [a, b] = toWorld(x, y); return [a, b - l.p.top, pr]; }, n = h.at(-1), out = [...at(n[1], n[2])];
  if (!lead || h.length < 4) return out;
  const known = (e.getPredictedEvents?.() || []).filter(c => c.timeStamp <= n[0] + lead + 1);
  if (known.length) { for (const c of known) out.push(...at(...xy(c))); return out; }
  const old = h.find(q => n[0] - q[0] <= 34) || h[0], mid = h[Math.floor((h.indexOf(old) + h.length - 1) / 2)], t1 = n[0] - mid[0], t0 = mid[0] - old[0];
  if (t1 <= 0 || t0 <= 0) return out;
  const vx = (n[1] - mid[1]) / t1, vy = (n[2] - mid[2]) / t1, ux = (mid[1] - old[1]) / t0, uy = (mid[2] - old[2]) / t0, a = Math.hypot(vx, vy), b = Math.hypot(ux, uy);
  if (a < .03 || b < .01) return out;
  const straight = Math.max(0, (vx * ux + vy * uy) / (a * b)) ** 2, slow = Math.min(1, a / b), k = Math.min(lead * straight * slow, 34 / a); // shorter in curves and when braking
  const cx = (vx - ux) * .5, cy = (vy - uy) * .5;
  for (const f of [.5, 1]) out.push(...at(n[1] + (vx + cx * f) * k * f, n[2] + (vy + cy * f) * k * f));
  return out;
}
// Optional read-out for finding out why a pen feels slow on a particular iPad.
let stats = null;
function penStats(e, n) {
  if (!stats) return; const now = performance.now(); stats.e++; stats.n += n; stats.age += now - e.timeStamp; stats.pred += e.getPredictedEvents?.().length || 0;
  if (now - stats.t < 500) return;
  const q = stats.e, s = (now - stats.t) / 1000; stats.box.textContent = `${e.pointerType}  events ${Math.round(q / s)}/s  points ${Math.round(stats.n / s)}/s  delay ${(stats.age / q).toFixed(1)} ms  draw ${(stats.draw / Math.max(1, stats.f)).toFixed(1)} ms  predicted ${(stats.pred / q).toFixed(1)}  pressure ${e.pressure.toFixed(2)}`;
  Object.assign(stats, { t: now, e: 0, n: 0, age: 0, pred: 0, draw: 0, f: 0 });
}
function toggleStats() { if (stats) { stats.box.remove(); stats = null; return; } const box = el('<div class="stats">Write something</div>'); stage.append(box); stats = { box, t: performance.now(), e: 0, n: 0, age: 0, pred: 0, draw: 0, f: 0 }; }
// Pulls images, text and notes into line with their neighbours and the middle of the page.
function snap(q, dx, dy) {
  guides = null; if (![...drag.set].some(o => o.t !== 's')) return [dx, dy];
  const b = drag.box, near = 6 / V.s, others = drag.before.filter(o => !drag.set.has(o) && o.t !== 's' && o.t !== 'p').map(ink.bbox), g = {};
  const best = (i, d, mid) => { let r = null; for (const t of [mid, ...others.flatMap(o => [o[i], (o[i] + o[i + 2]) / 2, o[i + 2]])]) for (const e of [b[i], (b[i] + b[i + 2]) / 2, b[i + 2]]) { const f = t - e - d; if (Math.abs(f) < near && (!r || Math.abs(f) < Math.abs(r.f))) r = { f, t }; } return r; };
  const h = best(0, dx, q.w / 2), v = best(1, dy, q.h / 2);
  if (h) { dx += h.f; g.x = h.t; } if (v) { dy += v.f; g.y = v.t; } guides = { q, ...g };
  return [dx, dy];
}
function armHold() {
  clearTimeout(holdTimer);
  if (hold && live && !live.el && live.kind !== 'tape') holdTimer = setTimeout(() => { if (!live || live.done) return; const s = ink.recognise(live.pts); if (s) { live.pts = s; live.pred = null; live.done = true; overlay(); } }, 550);
}
function up(e) {
  if (touches.has(e.pointerId)) { touches.delete(e.pointerId); if (gest) endGesture(e); else if (e.pointerId !== penId) return; }
  if (e.pointerId !== penId) return;
  penId = null; clearTimeout(holdTimer);
  const [x, y] = xy(e);
  if (live?.laser) { live = null; return; }
  if (live) {
    const l = live; live = null;
    clearTimeout(loopTimer); clearTimeout(restTimer);
    if (!l.done && !l.el && !l.edge && l.kind !== 'shape') { const [wx, wy] = toWorld(x, y); if (Math.hypot(wx - l.pts.at(-3), wy - l.p.top - l.pts.at(-2)) > .3) l.pts.push(+wx.toFixed(2), +(wy - l.p.top).toFixed(2), l.pts.at(-1)); }
    if ((l.kind === 'shape' && !l.el || l.el === 'auto') && !l.done) l.pts = ink.recognise(l.pts) || l.pts;
    if (l.el && l.pts.length < 6) return overlay();
    const o = { ...objOf(l), at: Date.now() }, p = l.p, plain = !l.done && !l.el && !l.edge && ['fountain', 'ball', 'brush'].includes(l.kind);
    if (gestures && plain) { const rest = ink.scribble(l.pts, p.objs); if (rest) { change(p, rest); return overlay(); } }
    loop = plain && ink.closed(l.pts) ? { p, o } : null;
    commit([{ id: p.id, before: p.objs, after: [...p.objs, o] }]);
    if (raf) draw(); else { mx.save(); at(mx, p); mx.beginPath(); mx.rect(0, 0, p.w, p.h); mx.clip(); ink.drawObj(mx, o, images); mx.restore(); }
    return overlay();
  }
  const d = drag; drag = null; if (!d) return;
  if (d.m === 'erase') { commit([...d.snap].map(([id, before]) => ({ id, before, after: pageById(id).objs }))); draw(); if (e.pointerType !== 'mouse') hover = null; }
  else if (d.m === 'move' || d.m === 'scale' || d.m === 'rot') { guides = null; const after = d.q.objs; d.q.objs = d.before; if (after !== d.before) commit([{ id: d.q.id, before: d.before, after }]); selBar(); draw(); }
  else if (d.m === 'lasso') {
    let set;
    if (!d.far) { const o = d.p.objs.findLast(a => ink.hits(a, d.poly[0], d.poly[1], 6 / V.s)); set = o ? [o] : []; }
    else set = ink.within(d.poly, d.p.objs);
    if (set.length) select(d.p, set); overlay();
  } else if (d.m === 'tap' && Math.hypot(x - d.sx, y - d.sy) < 14) tap(d.p, d.wx, d.wy);
}
function cancel(e) { touches.delete(e.pointerId); if (!touches.size) { gest = null; if (moving) settle(); } if (e.pointerId === penId) abort(); }
function abort() {
  clearTimeout(loopTimer); guides = null;
  clearTimeout(holdTimer); penId = null; live = null;
  if (drag?.m === 'erase') for (const [id, b] of drag.snap) pageById(id).objs = b;
  if (drag?.before) { drag.q.objs = drag.before; sel = null; }
  drag = null; draw();
}
const objOf = l => l.kind === 'tape' ? { t: 'p', c: l.c, w: l.w, pts: [l.pts[0], l.pts[1], .5, l.pts.at(-3), l.pts.at(-2), .5] } : { t: 's', tool: l.kind === 'shape' ? 'ball' : l.kind, c: l.c, w: l.w, pts: l.pts };
function shapePts(s, a, b, c, d) {
  const L = v => ink.fill(v.flatMap(q => [q[0], q[1], .4]), 4), mxx = (a + c) / 2, my = (b + d) / 2;
  if (s === 'arrow') { const t = Math.atan2(d - b, c - a), n = Math.min(18, Math.hypot(c - a, d - b) / 2), w = k => [c - n * Math.cos(t + k), d - n * Math.sin(t + k)]; return L([[a, b], [c, d], w(.5), [c, d], w(-.5)]); }
  if (s === 'square') return L([[a, b], [c, b], [c, d], [a, d], [a, b]]);
  if (s === 'triangle') return L([[mxx, b], [c, d], [a, d], [mxx, b]]);
  if (s === 'diamond') return L([[mxx, b], [c, my], [mxx, d], [a, my], [mxx, b]]);
  const e = s === 'rounded' ? 4 : 2, out = [], n = 90, P = v => Math.sign(v) * Math.abs(v) ** (2 / e);
  for (let i = 0; i <= n; i++) { const t = i / n * Math.PI * 2; out.push(mxx + (c - a) / 2 * P(Math.cos(t)), my + (d - b) / 2 * P(Math.sin(t)), .4); }
  return out;
}
let hover = null;
function eraseAt(x, y) {
  const p = pageAt(x, y); if (!p) return;
  const [wx, wy] = toWorld(x, y), n = ink.erase(p.objs, wx, wy - p.top, ERASERS[T.eraser.s] / V.s, T.eraser.whole, T.only);
  if (!n) return;
  if (!drag.snap.has(p.id)) drag.snap.set(p.id, p.objs);
  p.objs = n; rt(p).stale = true; draw();
}

/* finger scrolling and pinch zoom */
function centre() { const v = [...touches.values()], x = v.reduce((a, b) => a + b[0], 0) / v.length, y = v.reduce((a, b) => a + b[1], 0) / v.length; return [x, y, v.length > 1 ? Math.hypot(v[0][0] - v[1][0], v[0][1] - v[1][1]) : 0]; }
function startGesture(e) {
  try { stage.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  const [x, y, d] = centre();
  gest = { x, y, d, vx: 0, vy: 0, t: e.timeStamp, t0: gest?.t0 ?? e.timeStamp, dist: gest?.dist || 0, n: Math.max(touches.size, gest?.n || 0), pull: 0 };
}
function moveGesture(e) {
  const [x, y, d] = centre(), g = gest, dx = x - g.x, dy = y - g.y, dt = Math.max(1, e.timeStamp - g.t);
  g.dist += Math.hypot(dx, dy) + Math.abs(d - g.d);
  if (g.dist < 5) { g.x = x; g.y = y; g.d = d; return; }
  if (d && g.d) zoomAt(x, y, d / g.d);
  V.x += dx; V.y += dy; const raw = V.y; clamp(); g.pull = raw < V.y ? g.pull + V.y - raw : 0;
  g.vx = g.vx * .6 + dx / dt * .4; g.vy = g.vy * .6 + dy / dt * .4; g.x = x; g.y = y; g.d = d; g.t = e.timeStamp;
  motion();
}
function endGesture(e) {
  if (touches.size) { const g = gest; startGesture(e); gest.dist = g.dist; return; }
  const g = gest; gest = null;
  if (g.dist < 10 && e.timeStamp - g.t0 < 300) {
    if (g.n === 2 && !ro) return undo();
    if (g.n === 1) {
      const p = pageAt(g.x, g.y);
      if (p) { const [wx, wy] = toWorld(g.x, g.y), t = p.objs.findLast(a => a.t === 'p' && ink.hits(a, wx, wy - p.top, 0)); if (t) return change(p, p.objs.map(a => a === t ? { ...a, off: !a.off } : a)); }
      if (ro) { root.classList.toggle('hidebars'); return; }
    }
    return;
  }
  if (g.pull > 170 && !ro && doc.kind !== 'board' && !pages.at(-1).pdf) return addPage(pages.length);
  let { vx, vy } = g, last = performance.now();
  if (e.timeStamp - g.t > 60 || Math.hypot(vx, vy) < .15) return settle();
  const run = now => { const dt = Math.min(40, now - last); last = now; V.x += vx * dt; V.y += vy * dt; const f = Math.pow(.9965, dt); vx *= f; vy *= f; clamp(); motion(); if (Math.hypot(vx, vy) > .03) inertia = requestAnimationFrame(run); else settle(); };
  inertia = requestAnimationFrame(run);
}

/* ---------- overlay: stroke in progress, selection, eraser, laser ---------- */
let laser = [], oraf = 0;
function addLaser(x, y) { laser.push([x, y, performance.now()]); overlay(); }
function overlay() { oraf ||= requestAnimationFrame(() => { oraf = 0; if (!doc) return; const t = performance.now(); paintOver(); if (stats) { stats.draw += performance.now() - t; stats.f++; } }); }
function paintOver() {
  ox.setTransform(1, 0, 0, 1, 0, 0); ox.clearRect(0, 0, over.width, over.height);
  if (live && !live.laser) {
    at(ox, live.p); ox.save(); ox.beginPath(); ox.rect(0, 0, live.p.w, live.p.h); ox.clip();
    ink.drawObj(ox, objOf(live.pred?.length ? { ...live, pts: [...live.pts, ...live.pred] } : live), images); ox.restore();
  }
  if (drag?.m === 'lasso') {
    at(ox, drag.p); ox.beginPath(); for (let i = 0; i < drag.poly.length; i += 2) ox.lineTo(drag.poly[i], drag.poly[i + 1]);
    ox.strokeStyle = '#2f8fe8'; ox.lineWidth = 1.6 / V.s; ox.setLineDash([7 / V.s, 5 / V.s]); ox.stroke(); ox.setLineDash([]);
  }
  if (sel) {
    const p = pageById(sel.id), b = selBox(); at(ox, p); ox.strokeStyle = '#2f8fe8'; ox.fillStyle = '#2f8fe8'; ox.lineWidth = 1.5 / V.s;
    ox.setLineDash([6 / V.s, 4 / V.s]); ox.strokeRect(b[0], b[1], b[2] - b[0], b[3] - b[1]); ox.setLineDash([]);
    ox.beginPath(); ox.arc(b[2], b[3], 7 / V.s, 0, 7); ox.fill();
    const m = (b[0] + b[2]) / 2; ox.beginPath(); ox.moveTo(m, b[1]); ox.lineTo(m, b[1] - 19 / V.s); ox.stroke(); ox.beginPath(); ox.arc(m, b[1] - 26 / V.s, 7 / V.s, 0, 7); ox.fillStyle = '#fff'; ox.fill(); ox.stroke(); placeSelBar(b, p);
  }
  if (guides) { at(ox, guides.q); ox.strokeStyle = '#ff9500'; ox.lineWidth = 1.2 / V.s; ox.beginPath(); if (guides.x !== undefined) { ox.moveTo(guides.x, 0); ox.lineTo(guides.x, guides.q.h); } if (guides.y !== undefined) { ox.moveTo(0, guides.y); ox.lineTo(guides.q.w, guides.y); } ox.stroke(); }
  if (hover && T.tool === 'eraser') { ox.setTransform(dpr, 0, 0, dpr, 0, 0); ox.beginPath(); ox.arc(hover[0], hover[1], ERASERS[T.eraser.s], 0, 7); ox.strokeStyle = '#8888'; ox.fillStyle = '#ffffff50'; ox.lineWidth = 1; ox.fill(); ox.stroke(); }
  if (laser.length) {
    const now = performance.now(); laser = laser.filter(l => now - l[2] < 900); ox.setTransform(dpr, 0, 0, dpr, 0, 0); ox.lineCap = 'round'; ox.shadowColor = '#ff2020'; ox.shadowBlur = 10;
    for (let i = 1; i < laser.length; i++) { const a = laser[i - 1], b = laser[i]; if (b[2] - a[2] > 80 && !live) continue; ox.globalAlpha = 1 - (now - b[2]) / 900; ox.strokeStyle = '#ff3b30'; ox.lineWidth = 5; ox.beginPath(); ox.moveTo(a[0], a[1]); ox.lineTo(b[0], b[1]); ox.stroke(); }
    ox.globalAlpha = 1; ox.shadowBlur = 0; overlay();
  }
}

/* ---------- selection ---------- */
const selBox = () => { const b = [1e9, 1e9, -1e9, -1e9]; for (const o of sel.set) { const c = ink.bbox(o); b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[2]); b[3] = Math.max(b[3], c[3]); } return b; };
function select(p, l) { sel = { id: p.id, set: new Set(l) }; selBar(); overlay(); }
function clearSel() { sel = null; stage.querySelector('.selbar')?.remove(); overlay(); }
function selBar() {
  stage.querySelector('.selbar')?.remove(); if (!sel) return;
  const l = [...sel.set], one = l.length === 1 && (l[0].t === 't' || l[0].t === 'n');
  stage.append(el(`<div class="selbar">${one ? '<button data-s="edit">Edit</button>' : ''}${l.some(o => o.c) ? '<button data-s="color">Color</button>' : ''}${recOf(l) ? '<button data-s="play">Play</button>' : ''}<button data-s="copy">Copy</button><button data-s="dup">Duplicate</button><button data-s="del" class="danger">Delete</button></div>`)); overlay();
}
function placeSelBar(b, p) {
  const n = stage.querySelector('.selbar'); if (!n) return;
  n.style.left = Math.max(8, Math.min(cw - n.offsetWidth - 8, V.x + (b[0] + b[2]) / 2 * V.s - n.offsetWidth / 2)) + 'px';
  const top = V.y + (p.top + b[1]) * V.s - 88; n.style.top = (top < 8 ? Math.min(ch - 110, V.y + (p.top + b[3]) * V.s + 18) : top) + 'px';
}
function dropSel() { const p = pageById(sel.id), s = sel.set; clearSel(); change(p, p.objs.filter(o => !s.has(o))); }
function insert(p, l) { change(p, [...p.objs, ...l]); setTool('lasso'); select(p, l); }
function selAct(a, b) {
  const p = pageById(sel.id), l = p.objs.filter(o => sel.set.has(o));
  if (a === 'del') dropSel();
  if (a === 'play') { const m = recOf(l); clearSel(); openPlayer(m, Math.max(0, (Math.min(...l.filter(o => o.at).map(o => o.at)) - m.t) / 1000 - 2)); }
  if (a === 'dup') insert(p, l.map(o => ink.transform(o, 24, 24)));
  if (a === 'copy') { clip = l; bars(); toast('Copied. Tap Paste in the bar below.'); }
  if (a === 'edit') { clearSel(); editText(p, l[0]); }
  if (a === 'color') colorPop(b, l.find(o => o.c).c, c => { const s = sel.set, n = new Set(), after = p.objs.map(o => { if (!s.has(o)) return o; const m = o.c ? { ...o, c } : o; n.add(m); return m; }); change(p, after); sel = { id: p.id, set: n }; overlay(); });
}
/* centre of the visible part of the current page */
function spot() { const p = current(), [x, y] = toWorld(cw / 2, ch / 2); return [p, Math.max(60, Math.min(p.w - 60, x)), Math.max(60, Math.min(p.h - 60, y - p.top))]; }

/* ---------- text ---------- */
let editing = null;
function tap(p, x, y) {
  if (T.tool === 'text') { const o = p.objs.findLast(a => a.t === 't' && ink.hits(a, x, y, 4)); return editText(p, o || { t: 't', x, y: y - T.text.size * .65, w: Math.max(120, Math.min(420, p.w - x - 20)), text: '', ...T.text }, !o); }
  if (T.tool === 'note') { const o = p.objs.findLast(a => a.t === 'n' && ink.hits(a, x, y, 0)); return editText(p, o || { t: 'n', x: x - 90, y: y - 90, w: 180, h: 180, c: T.note, text: '', size: 18, font: 'Modern' }, !o); }
}
function editText(p, o, fresh) {
  endText();
  const n = el(`<textarea class="ed-text" lang="${doc.lang || 'en'}" aria-label="Text"></textarea>`); n.value = o.text;
  editing = { p, o, fresh, n }; stage.append(n);
  n.oninput = placeText; n.onblur = () => setTimeout(() => { if (editing?.n === n && !root.querySelector('.pbar').contains(document.activeElement) && !document.querySelector('.wrap')) endText(); }, 120);
  placeText(); n.focus(); draw();
}
function placeText() {
  if (!editing) return;
  const { p, o, n } = editing, s = V.s, note = o.t === 'n';
  Object.assign(n.style, { left: V.x + o.x * s + 'px', top: V.y + (p.top + o.y) * s + 'px', width: o.w * s + 'px', fontSize: o.size * s + 'px', fontFamily: ink.FONTS[o.font], fontWeight: o.b ? 700 : 400, fontStyle: o.i ? 'italic' : '', textAlign: o.align || 'left', color: note ? '#1b1b1b' : o.c, background: note ? o.c : 'none', padding: note ? 12 * s + 'px' : 0 });
  n.style.height = '0'; n.style.height = Math.max(note ? o.h * s : o.size * 1.3 * s, n.scrollHeight) + 'px';
}
function endText() {
  if (!editing) return;
  const { p, o, n, fresh } = editing, text = n.value; editing = null; n.onblur = null; n.remove(); scrollTo(0, 0);
  const next = { ...o, text, at: o.at || Date.now() };
  if (o.t === 'n') next.h = Math.max(o.h, ink.textLines(next).length * o.size * 1.3 + 24);
  const base = p.objs, orig = fresh ? null : base.find(a => a === o || a === o.src);
  delete next.src;
  if (!text.trim() && o.t === 't') { if (orig) change(p, base.filter(a => a !== orig)); }
  else if (!orig) change(p, [...base, next]);
  else if (orig.text !== text || o.src) change(p, base.map(a => a === orig ? next : a));
  draw();
}
function restyle(v) {
  Object.assign(T.text, v); saveTools();
  if (editing?.o.t === 't') { const src = editing.o.src || editing.o; editing.o = { ...editing.o, ...v, src }; draw(); editing.n.focus(); }
  bars();
}

/* ---------- toolbars ---------- */
function chrome() {
  root.classList.toggle('ro', ro);
  root.querySelector('.tabs').innerHTML = `<button class="hm" data-t="home" aria-label="Home">${icon('home', 19)}</button>` + tabs.map(t => `<div class="tab ${t === doc.id ? 'on' : ''}" data-tab="${t}">${t === doc.id ? `<button class="nm" data-t="docmenu"><span>${esc(names.get(t))}</span>${icon('down', 12, 2.6)}</button>` : `<span>${esc(names.get(t))}</span>`}<button data-x="${t}" aria-label="Close tab">${icon('x', 12, 2)}</button></div>`).join('');
  const b = (t, i, l) => `<button data-t="${t}" class="${T.tool === t ? 'on' : ''}" aria-label="${l}">${icon(i, 25, 1.6)}</button>`;
  root.querySelector('.tools').innerHTML = `<button data-t="thumbs" aria-label="Pages">${icon('thumbs', 25, 1.6)}</button><button data-t="find" aria-label="Search">${icon('search', 25, 1.6)}</button><button data-t="read" class="rd" aria-label="Read only">${icon('read', 25, 1.6)}<span>Read Only</span></button>
    <div class="mid">${b('lasso', 'lasso', 'Lasso')}<i></i>${b('pen', 'pen', 'Pen')}${b('eraser', 'eraser', 'Eraser')}${b('text', 'text', 'Text')}${b('sticker', 'sticker', 'Stickers')}${b('image', 'image', 'Image')}${b('elements', 'elements', 'Elements')}${b('note', 'note', 'Sticky note')}${b('laser', 'laser', 'Laser pointer')}<i></i>${b('mic', 'mic', 'Record audio')}${b('page', 'tools', 'Page tools')}</div>
    <div class="rt"><button class="only-edit" data-t="add" aria-label="Add page">${icon('addpage', 25, 1.6)}</button><button data-t="share" aria-label="Export">${icon('share', 25, 1.6)}</button><button data-t="more" aria-label="More">${icon('more', 26, 1.6)}</button></div>`;
  barTool = null; bars(); undoState();
}
const dot = (c, on, i) => `<button class="col ${on ? 'on' : ''}" data-c="${i}" aria-label="Color ${c}"><span class="dot" style="background:${c}">${on ? `<span style="color:${c === '#ffffff' || c === '#fdf37a' ? '#000' : '#fff'};display:grid">${icon('down', 10, 3)}</span>` : ''}</span></button>`;
const line = (i, on, h) => `<button data-w="${i}" class="${on ? 'on' : ''}" aria-label="Thickness ${i + 1}"><span class="ln" style="height:${h}px"></span></button>`;
function bars() {
  const n = stage.querySelector('.pbar'), t = T.tool; let h = '';
  if (t === 'pen') {
    const o = T.pens[T.kind];
    h = Object.entries({ fountain: 'fountain', ball: 'ball', brush: 'brush', highlighter: 'highlighter', tape: 'tape', shape: 'shape' }).map(([k, i]) => `<button data-k="${k}" class="kind ${k === T.kind ? 'on' : ''}" aria-label="${k} pen">${icon(i, 25, 1.6)}</button>`).join('') + '<i></i>' + [0, 1, 2].map(i => line(i, o.w === i, [1, 2, 3.5][i])).join('') + colorSet(o.c) + `<i></i><button data-f="1" aria-label="Favorite pens">${icon('star', 21, 1.6)}</button>`;
  } else if (t === 'eraser') h = `<button class="txt" data-e="only">${{ all: 'All ink', pen: 'Pens', highlighter: 'Highlighter', tape: 'Tape' }[T.only]}${icon('down', 11, 2.6)}</button><button data-e="whole" class="${T.eraser.whole ? 'on' : ''}" aria-label="Erase whole strokes">${icon('toggles', 22)}</button><i></i>` + ERASERS.map((r, i) => `<button data-e="${i}" class="${T.eraser.s === i ? 'on' : ''}" aria-label="Eraser size ${i + 1}"><span class="dot" style="background:#fff;width:${[10, 18, 28][i]}px;height:${[10, 18, 28][i]}px"></span></button>`).join('');
  else if (t === 'text') { const x = T.text; h = `<button class="col on" data-c="text" aria-label="Text color"><span class="dot" style="background:${x.c};outline:1px solid #777"></span></button><button class="txt" data-x2="size">${x.size}${icon('down', 11, 2.6)}</button><button class="txt" data-x2="font">${x.font}${icon('down', 11, 2.6)}</button><button data-x2="b" class="${x.b ? 'on' : ''}" aria-label="Bold"><b>B</b></button><button data-x2="i" class="${x.i ? 'on' : ''}" aria-label="Italic"><em>I</em></button><button data-x2="align" aria-label="Alignment">${icon(x.align, 21)}</button>`; }
  else if (t === 'note') h = NOTES.map((c, i) => `<button data-n="${i}" class="${T.note === c ? 'on' : ''}" aria-label="Note color ${i + 1}"><span class="dot" style="background:${c};border-radius:5px;outline:0"></span></button>`).join('');
  else if (t === 'elements') h = `<button data-l="auto" class="${T.el.shape === 'auto' ? 'on' : ''}" aria-label="Draw a shape">${icon('shape', 24)}</button><button data-l="arrow" class="${T.el.shape === 'arrow' ? 'on' : ''}" aria-label="Arrow">${icon('arrow', 23)}</button><i></i>` + ['square', 'circle', 'triangle', 'diamond', 'rounded'].map(s => `<button data-l="${s}" class="${T.el.shape === s ? 'on' : ''}" aria-label="${s}">${icon(s, 22)}</button>`).join('') + '<i></i>' + [0, 1, 2].map(i => line(i, T.el.w === i, [1, 2, 3.5][i])).join('') + colorSet(T.el.c);
  else if (t === 'lasso' && clip) h = '<button class="txt" data-p="1">Paste</button>';
  n.innerHTML = h; n.style.display = h ? '' : 'none';
  if (!h) return;
  if (barTool !== t) { barTool = t; bar.place(); bar.pop(); } else bar.settle();
}
const colorSet = c => { const l = T.colors.includes(c) ? T.colors : [...T.colors, c]; return l.map((k, i) => dot(k, k === c, i)).join('') + `<button data-c="add" aria-label="Choose color">${icon('plus', 16, 2)}</button>`; };
function colorPop(anchor, cur, fn, remove) {
  const n = el(`<div class="colors"><h5>Pen Color</h5><div>${COLORS.map(c => `<button data-v="${c}" aria-label="${c}"><s style="background:${c};${c === cur ? 'outline:2px solid #2f8fe8;outline-offset:3px' : ''}"></s></button>`).join('')}<label aria-label="Custom color"><s style="background:conic-gradient(red,#ff0,#0f0,#0ff,#00f,#f0f,red)"></s><input type="color" value="${/^#[0-9a-f]{6}$/i.test(cur) ? cur : '#000000'}"></label>${remove ? `<button data-rm aria-label="Remove color">${icon('trash', 21)}</button>` : ''}</div></div>`);
  n.onclick = e => { const b = e.target.closest('[data-v]'); if (b) { closeLayer(); fn(b.dataset.v); } if (e.target.closest('[data-rm]')) { closeLayer(); remove(); } };
  n.querySelector('input').onchange = e => { closeLayer(); fn(e.target.value); };
  popover(anchor, n);
}
function favourites(b) {
  const cur = { kind: T.kind, ...T.pens[T.kind] }, same = (x, y) => x.kind === y.kind && x.c === y.c && x.w === y.w, has = T.favs.some(f => same(f, cur));
  const n = el(`<div class="favs"><h5>Favorite Pens</h5><div>${T.favs.map((f, i) => `<span><button data-u="${i}" class="${same(f, cur) ? 'on' : ''}" aria-label="${f.kind} pen">${icon(f.kind, 25, 1.6)}<s style="background:${f.c};height:${[3, 6, 10][f.w]}px"></s></button><button data-d="${i}" aria-label="Remove favorite">${icon('x', 11, 2.6)}</button></span>`).join('') || '<p>Save the pens you use most and switch with one tap.</p>'}</div>${has ? '' : '<button class="big" data-add>Save Current Pen</button>'}</div>`);
  n.onclick = e => { const k = e.target.closest('button'); if (!k) return; closeLayer(); if (k.dataset.u) { const { kind, c, w } = T.favs[k.dataset.u]; T.kind = kind; T.pens[kind] = { c, w }; } else if (k.dataset.d) T.favs = T.favs.filter((_, i) => i !== +k.dataset.d); else T.favs = [...T.favs, cur].slice(-12); saveTools(); bars(); };
  popover(b, n);
}
function setTool(t) { endText(); backTool = null; loop = null; if (t !== 'lasso') clearSel(); hover = null; T.tool = t; saveTools(); root.querySelectorAll('.mid [data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === t)); bars(); overlay(); }

async function onClick(e) {
  const b = e.target.closest('button,[data-tab]'); if (!b || !doc) return;
  const d = b.dataset;
  if (d.x) { const id = d.x, i = tabs.indexOf(id); if (id !== doc.id) { tabs.splice(i, 1); views.delete(id); undos.delete(id); return chrome(); } await leave(); tabs = tabs.filter(t => t !== id); views.delete(id); undos.delete(id); return tabs.length ? openDoc(tabs[Math.max(0, i - 1)]) : exit(); }
  if (d.t) return tool(d.t, b);
  if (d.tab) return d.tab !== doc.id && openDoc(d.tab);
  if (d.s) return selAct(d.s, b);
  if (d.go) { goTo(+d.go); return; }
  if (d.pm) return pageMenu(+d.pm, b);
  if (!b.closest('.pbar')) return;
  const tgt = T.tool === 'elements' ? T.el : T.pens[T.kind];
  if (d.f) return favourites(b);
  if (d.k) { T.kind = d.k; }
  if (d.w) tgt.w = +d.w;
  if (d.l) T.el.shape = d.l;
  if (d.n) T.note = NOTES[d.n];
  if (d.e === 'only') return menu(b, [['all', 'All ink'], ['pen', 'Pens only'], ['highlighter', 'Highlighter only'], ['tape', 'Tape only']].map(([k, l]) => ({ label: l, on: T.only === k, fn: () => { T.only = k; saveTools(); bars(); } })));
  if (d.e) d.e === 'whole' ? (T.eraser.whole = !T.eraser.whole, toast(T.eraser.whole ? 'Erasing whole strokes' : 'Erasing only what you touch')) : T.eraser.s = +d.e;
  if (d.p) { const [p, x, y] = spot(); let l = [1e9, 1e9, -1e9, -1e9]; for (const o of clip) { const c = ink.bbox(o); l = [Math.min(l[0], c[0]), Math.min(l[1], c[1]), Math.max(l[2], c[2]), Math.max(l[3], c[3])]; } await loadImages([{ objs: clip }]); return insert(p, clip.map(o => ink.transform(o, x - (l[0] + l[2]) / 2, y - (l[1] + l[3]) / 2))); }
  if (d.c === 'text') return colorPop(b, T.text.c, c => restyle({ c }));
  if (d.c === 'add') return colorPop(b, tgt.c, c => { tgt.c = c; if (!T.colors.includes(c)) T.colors = [...T.colors, c].slice(-7); saveTools(); bars(); });
  if (d.c) { const l = T.colors.includes(tgt.c) ? T.colors : [...T.colors, tgt.c], i = +d.c; if (l[i] === tgt.c) return colorPop(b, tgt.c, c => { T.colors = l.map((k, j) => j === i ? c : k).filter((k, j, a) => a.indexOf(k) === j); tgt.c = c; saveTools(); bars(); }, l.length > 1 ? () => { T.colors = l.filter((_, j) => j !== i); tgt.c = T.colors[0]; saveTools(); bars(); } : null); tgt.c = l[i]; }
  if (d.x2) {
    const x = T.text;
    if (d.x2 === 'size') return menu(b, [12, 14, 17, 20, 24, 30, 40, 56].map(s => ({ label: String(s), on: x.size === s, fn: () => restyle({ size: s }) })));
    if (d.x2 === 'font') return menu(b, Object.keys(ink.FONTS).map(f => ({ label: f, on: x.font === f, fn: () => restyle({ font: f }) })));
    if (d.x2 === 'align') return restyle({ align: { left: 'center', center: 'right', right: 'left' }[x.align] });
    return restyle({ [d.x2]: !x[d.x2] });
  }
  saveTools(); bars(); overlay();
}
async function tool(t, b) {
  switch (t) {
    case 'undo': return undo();
    case 'redo': return redo();
    case 'home': return exit();
    case 'read': ro = !ro; endText(); clearSel(); hover = null; return chrome();
    case 'thumbs': return panel(stage.querySelector('.panel[data-kind=outline]') ? 'outline' : 'thumbs');
    case 'find': return panel('find');
    case 'share': endText(); return exportPdf(doc.id);
    case 'docmenu': return menu(b, [{ label: 'Rename', icon: 'edit', fn: rename }, { label: 'Export PDF', icon: 'share', fn: () => exportPdf(doc.id) }]);
    case 'add': {
      if (doc.kind === 'board') return toast('A whiteboard is one large page.'); const i = pages.indexOf(current()); return menu(b, [{ label: 'Add Page After', icon: 'addpage', fn: () => addPage(i + 1) }, { label: 'Add Page Before', icon: 'addpage', fn: () => addPage(i) }, { label: 'Add Last Page', icon: 'addpage', fn: () => addPage(pages.length) }, '-', { label: 'Add Image as Page', icon: 'image', fn: () => imagePage(i + 1) }]); }
    case 'more': return menu(b, [{ label: 'Rename', icon: 'edit', fn: rename }, { label: current().mark ? 'Remove Bookmark' : 'Bookmark Page', icon: 'mark', fn: () => bookmark(current()) }, { label: 'Add Page to Outline', icon: 'list', fn: () => addTitle(current()) }, { label: 'Go to Page', icon: 'doc', fn: async () => { const n = parseInt(await ask(`Go to page (1 to ${pages.length})`, '', 'Go')); if (n >= 1 && n <= pages.length) goTo(n - 1); } },
      ...(paneMode ? [] : [pane ? { label: 'Close Right Document', icon: 'split', fn: closePane } : { label: 'Open Another Beside', icon: 'split', fn: chooseBeside }]),
      { label: 'Draw with Finger', icon: 'pen', on: finger, fn: () => { finger = !finger; db.put('kv', finger, 'finger'); toast(finger ? 'Finger draws. Use two fingers to scroll.' : 'Only Apple Pencil draws.'); } }, '-', { label: 'Pen Test Info', icon: 'info', on: !!stats, fn: toggleStats }, { label: 'Delete Specific Items', icon: 'eraser', fn: deleteTypes }, { label: 'Clear Page', icon: 'eraser', danger: true, fn: () => { clearSel(); change(current(), []); toast('Page cleared. Undo brings it back.'); } }, { label: 'Delete Page', icon: 'trash', danger: true, fn: () => deletePage(pages.indexOf(current())) }]);
    case 'page': {
      const c = current(), paper = c.pdf ? [] : [...ink.PAPERS.map(p => ({ label: `${p} paper`, on: c.paper === p, fn: () => setPaper({ paper: p }) })), '-', ...Object.keys(ink.PAPER_COLORS).map(k => ({ label: `${k} page`, on: c.color === k, fn: () => setPaper({ color: k }) })), '-'];
      return menu(b, [{ label: 'Ruler', icon: 'ruler', on: rulerOn(), fn: () => toggleRuler(stage) }, { label: 'Timer', icon: 'clock', fn: () => timerMenu(b, stage) }, { label: 'Fit to Width', icon: 'search', fn: fit }, ...(paper.length ? ['-', ...paper.slice(0, -1)] : [])]);
    }
    case 'mic': return recorder(b);
    case 'image': {
      const [f] = await pick('image/*'); if (!f) return;
      const file = await db.addFile(f, f.name); await loadImages([{ objs: [{ file }] }]);
      const im = images.get(file); if (!im) return toast('This image could not be read.');
      const [p, x, y] = spot(), w = Math.min(400, im.width), h = w * im.height / im.width;
      return insert(p, [{ t: 'i', x: x - w / 2, y: y - h / 2, w, h, file }]);
    }
    case 'sticker': {
      const n = el(`<div class="emo">${[...'⭐✅❌❗❓💡📌', ...'🔥💯📚📝📎📅⏰', ...'🎯🏆👍👏💪🧠👀', ...'😀😂😍😎🤔😴😭', ...'🌸🌙🌈🍀🎉🎵🐱'].map(x => `<button>${x}</button>`).join('')}</div>`);
      n.onclick = e => { const k = e.target.closest('button'); if (!k) return; closeLayer(); const [p, x, y] = spot(); insert(p, [{ t: 'e', text: k.textContent, x: x - 40, y: y - 40, w: 80, h: 80 }]); };
      return popover(b, n);
    }
    default: setTool(t);
  }
}
const recOf = l => (doc.audio || []).find(m => m.t && l.some(o => o.at >= m.t && o.at <= m.t + m.len * 1000));
function bookmark(p) { p.mark = !p.mark; touch(p); toast(p.mark ? 'Page bookmarked' : 'Bookmark removed'); draw(); if (stage.querySelector('.panel .segs')) panel(stage.querySelector('.panel').dataset.kind, true); }
async function addTitle(p) { const t = await ask('Outline title', p.title || '', 'Save'); if (t === null) return; p.title = t; touch(p); if (stage.querySelector('.panel[data-kind=outline]')) panel('outline', true); }
async function deleteTypes() {
  const K = { pen: ['Handwriting and shapes', o => o.t === 's' && o.tool !== 'highlighter'], hi: ['Highlighter', o => o.t === 's' && o.tool === 'highlighter'], tape: ['Tape', o => o.t === 'p'], text: ['Text', o => o.t === 't'], note: ['Sticky notes', o => o.t === 'n'], pic: ['Images and stickers', o => o.t === 'i' || o.t === 'e'] };
  const f = await sheet('Delete Specific Items', `${Object.entries(K).map(([k, v]) => `<label class="chk"><input type="checkbox" name="${k}">${v[0]}</label>`).join('')}<h4>Where</h4><label class="chk"><input type="radio" name="all" value="" checked>This page</label><label class="chk"><input type="radio" name="all" value="1">All ${pages.length} pages</label>`, { ok: 'Delete', danger: true });
  if (!f) return; const d = new FormData(f), t = Object.keys(K).filter(k => d.has(k)).map(k => K[k][1]); if (!t.length) return;
  endText(); clearSel(); commit((d.get('all') ? pages : [current()]).map(p => { const a = p.objs.filter(o => !t.some(g => g(o))); return { id: p.id, before: p.objs, after: a.length === p.objs.length ? p.objs : a }; })); draw(); toast('Deleted. Undo brings it back.');
}
function fit() { const k = (cw - 24) / pages[0].w / V.s; zoomAt(cw / 2, 0, k); clamp(); settle(); }
async function rename() { const n = await ask('Rename', doc.name); if (n) { await patchDoc(doc.id, { name: n }); names.set(doc.id, n); chrome(); } }

/* ---------- pages ---------- */
function setPaper(v) { const p = current(); Object.assign(p, v); touch(p); draw(); patchDoc(doc.id, v); }
async function insertPage(i, p) {
  endText(); clearSel(); await flush();
  pages.splice(i, 0, p); await reorder();
  goTo(i); if (i === 0) firstTouched = true;
}
async function reorder() { pages.forEach((p, i) => p.ord = i + 1); layout(); await db.putMany('pages', pages); await patchDoc(doc.id, { modified: Date.now() }); clamp(); settle(); const op = stage.querySelector('.panel'); if (op?.querySelector('.segs')) panel(op.dataset.kind, true); }
function addPage(i) {
  const n = pages[Math.max(0, Math.min(pages.length - 1, i - 1))];
  return insertPage(i, { id: db.uid(), doc: doc.id, w: n.w, h: n.pdf ? 1034 : n.h, paper: n.pdf ? doc.paper : n.paper, color: n.pdf ? doc.color : n.color, pdf: null, objs: [] });
}
async function imagePage(i) {
  const [f] = await pick('image/*'); if (!f) return;
  const file = await db.addFile(f, f.name); await loadImages([{ objs: [{ file }] }]); const im = images.get(file); if (!im) return toast('This image could not be read.');
  const h = Math.round(800 * im.height / im.width);
  return insertPage(i, { id: db.uid(), doc: doc.id, w: 800, h, paper: 'Blank', color: 'White', pdf: null, objs: [{ t: 'i', x: 0, y: 0, w: 800, h, file }] });
}
async function deletePage(i) {
  if (pages.length === 1) return toast('A document needs at least one page.');
  if (!await confirmBox('Delete this page?', `Page ${i + 1} and everything written on it will be gone for good.`, 'Delete')) return;
  endText(); clearSel(); await flush();
  const [p] = pages.splice(i, 1), r = rts.get(p.id); if (r) { freeRt(r); rts.delete(p.id); }
  const h = hist(); for (const k of ['u', 'r']) h[k] = h[k].map(c => c.filter(x => x.id !== p.id)).filter(c => c.length);
  await db.delMany('pages', [p.id]); if (i === 0) firstTouched = true;
  await reorder(); undoState();
}
function pageMenu(i, b) {
  const mv = async k => { const [p] = pages.splice(i, 1); pages.splice(i + k, 0, p); if (i === 0 || i + k === 0) firstTouched = true; await flush(); await reorder(); };
  menu(b, [{ label: 'Add Page After', icon: 'addpage', fn: () => addPage(i + 1) }, { label: 'Duplicate', icon: 'copy', fn: () => insertPage(i + 1, { ...pages[i], id: db.uid() }) },
    i > 0 && { label: 'Move Up', icon: 'back', fn: () => mv(-1) }, i < pages.length - 1 && { label: 'Move Down', icon: 'down', fn: () => mv(1) }, '-', { label: 'Delete', icon: 'trash', danger: true, fn: () => deletePage(i) }]);
}
function goTo(i) { cancelAnimationFrame(inertia); V.y = 8 - pages[i].top * V.s; clamp(); settle(); }

async function pdfOutline() {
  const out = [], f = [...new Set(pages.filter(p => p.pdf).map(p => p.pdf.file))][0]; if (!f) return out;
  const d = await pdfOf(f), at = new Map(pages.map((p, i) => [p.pdf?.file === f ? p.pdf.n : -1, i]));
  const walk = async (l, lv) => { for (const x of l || []) { if (out.length > 600) return; try { const t = typeof x.dest === 'string' ? await d.getDestination(x.dest) : x.dest, r = t?.[0], n = r == null ? null : typeof r === 'number' ? r + 1 : await d.getPageIndex(r) + 1; if (at.has(n)) out.push({ i: at.get(n), t: x.title, lv }); } catch { /* broken link inside the PDF */ } if (lv < 3) await walk(x.items, lv + 1); } };
  await walk(await d.getOutline(), 0); return out;
}
let watch;
function closePanel() { watch?.disconnect(); stage.querySelector('.panel')?.remove(); }
function panel(kind, keep) {
  const old = stage.querySelector('.panel'), same = old?.dataset.kind === kind, top = old?.scrollTop || 0;
  closePanel(); if (same && !keep) return;
  const n = el(`<div class="panel" data-kind="${kind}"></div>`); stage.append(n);
  const segs = `<div class="segs"><button data-seg="thumbs" class="${kind === 'thumbs' ? 'on' : ''}">Pages</button><button data-seg="outline" class="${kind === 'outline' ? 'on' : ''}">Outline</button></div>`;
  n.addEventListener('click', e => { const k = e.target.closest('[data-seg]')?.dataset.seg; if (k && k !== kind) { e.stopPropagation(); panel(k, true); } });
  if (kind === 'outline') {
    const row = (i, t, lv = 0, cl = '') => `<button class="res ${cl}" data-go="${i}" style="padding-left:${6 + lv * 14}px"><b>${esc(t)}</b>Page ${i + 1}</button>`;
    const marks = pages.map((p, i) => p.mark ? row(i, p.title || 'Bookmark', 0, 'mk') : '').join(''), own = pages.map((p, i) => p.title ? row(i, p.title) : '').join('');
    n.innerHTML = segs + (marks ? `<h6>Bookmarks</h6>${marks}` : '') + (own ? `<h6>Outline</h6>${own}` : '') + '<div class="book"></div>';
    const none = '<p class="hint">Bookmark a page or add it to the outline from the menu in the top right corner.</p>';
    pdfOutline().then(l => { if (!n.isConnected) return; n.querySelector('.book').innerHTML = l.length ? `<h6>Contents of the PDF</h6>${l.map(x => row(x.i, x.t, x.lv)).join('')}` : marks || own ? '' : none; }).catch(e => { console.error(e); n.querySelector('.book').innerHTML = marks || own ? '' : none; });
    return;
  }
  if (kind === 'thumbs') {
    const cur = pages.indexOf(current());
    n.innerHTML = segs + pages.map((p, i) => `<div class="th ${i === cur ? 'on' : ''}"><canvas data-i="${i}" style="height:${Math.round(150 * p.h / p.w)}px"></canvas>${p.mark ? `<em>${icon('mark', 15)}</em>` : ''}${i + 1}<button data-pm="${i}" aria-label="Page options">${icon('more', 20)}</button></div>`).join('');
    n.onclick = e => { if (!e.target.closest('button') && !e.target.closest('.segs')) { const c = e.target.closest('.th')?.querySelector('canvas'); if (c) goTo(+c.dataset.i); } };
    watch = new IntersectionObserver(l => l.forEach(async x => {
      if (!x.isIntersecting) return; watch.unobserve(x.target); const p = pages[x.target.dataset.i]; if (!p) return;
      try { const c = await pageCanvas(p, 300); x.target.width = c.width; x.target.height = c.height; x.target.getContext('2d').drawImage(c, 0, 0); c.width = 0; } catch (e) { console.error(e); }
    }), { root: n, rootMargin: '200px' });
    n.querySelectorAll('canvas').forEach(c => watch.observe(c));
    keep ? n.scrollTop = top : n.querySelector('.on')?.scrollIntoView({ block: 'center' });
  } else {
    n.innerHTML = '<input type="search" placeholder="Search in document" aria-label="Search in document"><div class="out"></div>';
    const i = n.querySelector('input'), out = n.querySelector('.out'); let run = 0, t; i.focus();
    i.oninput = () => { clearTimeout(t); t = setTimeout(find, 300); };
    const find = async () => {
      const me = ++run, q = i.value.trim().toLocaleLowerCase('tr'), list = pages; out.innerHTML = ''; if (q.length < 2) return; let hits = 0;
      for (let k = 0; k < list.length; k++) {
        if (me !== run || !n.isConnected) return;
        const p = list[k]; let s = p.objs.map(o => o.t === 't' || o.t === 'n' ? o.text : '').join(' ');
        if (p.pdf) { p.pdf.text ??= (await (await (await pdfOf(p.pdf.file)).getPage(p.pdf.n)).getTextContent()).items.map(x => x.str + (x.hasEOL ? ' ' : '')).join(''); s += ' ' + p.pdf.text; }
        const a = s.toLocaleLowerCase('tr').indexOf(q); if (a < 0) continue;
        hits++; out.append(el(`<button class="res" data-go="${k}"><b>Page ${k + 1}</b>${esc(s.slice(Math.max(0, a - 30), a + q.length + 40))}</button>`));
      }
      if (me === run && !hits) out.textContent = 'No results. Handwriting is not searched.';
    };
  }
}

/* ---------- audio ---------- */
let rec = null;
function stopRec() { rec?.r.stop(); }
// Plays a recording; ink written later than the current moment is shown faintly.
async function openPlayer(m, from = 0) {
  closePlayer(); const b = await db.fileBlob(m.file); if (!b || !doc) return toast('This recording is missing.');
  const a = new Audio(URL.createObjectURL(b)), clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const n = el(`<div class="player"><button data-a="pp" aria-label="Play or pause">${icon('pause', 17)}</button><input type="range" min="0" max="${m.len}" step="0.1" value="${from}" aria-label="Position"><b></b><button data-a="x" aria-label="Close player">${icon('x', 13, 2.4)}</button></div>`), r = n.querySelector('input');
  play = { a, n, end: m.t ? m.t + m.len * 1000 : 0, now: (m.t || 0) + from * 1000 };
  const sync = () => { if (!play || play.a !== a) return; if (document.activeElement !== r || !r.matches(':active')) r.value = a.currentTime; n.querySelector('b').textContent = `${clock(a.currentTime)} / ${clock(m.len)}`; play.now = (m.t || 0) + a.currentTime * 1000; draw(); };
  a.ontimeupdate = sync; a.onplay = a.onpause = a.onended = () => { n.querySelector('[data-a=pp]').innerHTML = icon(a.paused ? 'play' : 'pause', 17); if (a.ended && play?.a === a) { play.now = Infinity; draw(); } };
  r.oninput = () => { a.currentTime = +r.value; sync(); };
  n.onclick = e => { const k = e.target.closest('button')?.dataset.a; if (k === 'x') closePlayer(); if (k === 'pp') a.paused ? a.play() : a.pause(); };
  stage.append(n); if (from) a.currentTime = from; sync(); a.play().catch(() => n.querySelector('[data-a=pp]').innerHTML = icon('play', 17));
}
function closePlayer() { if (!play) return; play.a.pause(); URL.revokeObjectURL(play.a.src); play.n.remove(); play = null; if (doc) draw(); }
export const startRecording = () => record();
async function record() {
  try {
    const st = await navigator.mediaDevices.getUserMedia({ audio: true }), r = new MediaRecorder(st), parts = [], id = doc.id, t = Date.now();
    const lamp = c => { const m = root.querySelector('[data-t=mic]'); if (m) m.style.color = c; };
    rec = { r }; r.ondataavailable = x => parts.push(x.data);
    r.onstop = async () => { rec = null; lamp(''); st.getTracks().forEach(x => x.stop()); const file = await db.addFile(new Blob(parts, { type: r.mimeType })), d = await db.get('items', id); await patchDoc(id, { audio: [...(d.audio || []), { file, t, len: (Date.now() - t) / 1000 }] }); toast('Recording saved'); };
    r.start(1000); lamp('#ff6961'); toast('Recording. Tap the microphone to stop.');
  } catch (x) { rec = null; toast(x.name === 'NotAllowedError' ? 'Microphone access was not allowed.' : 'Recording is not available here.'); }
}
function recorder(b) {
  const l = doc.audio || [], len = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
  const n = el(`<div class="recs">${l.map((a, i) => `<div><button data-play="${i}" aria-label="Play">${icon('play', 18)}</button><span>Recording ${i + 1}<br><small>${len(a.len)}</small></span><button data-del="${i}" class="danger" aria-label="Delete recording">${icon('trash', 19)}</button></div>`).join('')}<button class="big">${rec ? 'Stop Recording' : 'Start Recording'}</button></div>`);
  n.onclick = async e => {
    const k = e.target.closest('button'); if (!k) return;
    if (k.dataset.play) { closeLayer(); return openPlayer(l[k.dataset.play]); }
    closeLayer();
    if (k.dataset.del) { if (!await confirmBox('Delete this recording?', 'It will be gone for good.', 'Delete')) return; const a = l[k.dataset.del]; await patchDoc(doc.id, { audio: l.filter(x => x !== a) }); return db.delMany('files', [a.file]); }
    rec ? rec.r.stop() : record();
  };
  popover(b, n);
}

/* ---------- export ---------- */
export async function exportPdf(id) {
  toast('Preparing PDF', true);
  await flush();
  const d = await db.get('items', id), ps = await db.pagesOf(id);
  const PDFLib = await pdfLib();
  const out = await PDFLib.PDFDocument.create(), src = new Map();
  out.setTitle(d.name);
  for (const f of new Set(ps.filter(p => p.pdf).map(p => p.pdf.file))) {
    try { // copy original pages so their text stays selectable
      const s = await PDFLib.PDFDocument.load((await db.get('files', f)).data), nums = ps.filter(p => p.pdf?.file === f).map(p => p.pdf.n - 1);
      if (nums.some(n => s.getPage(n).getRotation().angle % 360)) throw new Error('rotated');
      const c = await out.copyPages(s, nums); src.set(f, c);
    } catch { /* locked or rotated files are exported as pictures instead */ }
  }
  for (const p of ps) {
    const ready = p.pdf && src.get(p.pdf.file)?.shift();
    if (ready) {
      out.addPage(ready); if (!p.objs.length) continue;
      const b = ready.getCropBox(), c = await pageCanvas(p, 1600, true), im = await out.embedPng(await (await blobOf(c, 'image/png')).arrayBuffer()); c.width = 0;
      ready.drawImage(im, { x: b.x, y: b.y, width: b.width, height: b.height });
    } else {
      const c = await pageCanvas(p, 1600), im = await out.embedJpg(await (await blobOf(c, 'image/jpeg', .9)).arrayBuffer()), h = 595 * p.h / p.w; c.width = 0;
      out.addPage([595, h]).drawImage(im, { x: 0, y: 0, width: 595, height: h });
    }
  }
  await deliver(new Blob([await out.save()], { type: 'application/pdf' }), d.name.replace(/[\\/:*?"<>|]/g, '-') + '.pdf');
}
