// On-screen ruler: one finger moves it, two fingers turn it. The Pencil follows its edges.
import { el } from './ui.js';
const H = 78;
let box = null, x = 0, y = 0, a = 0, stage;
const pts = new Map();
const draw = () => { box.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%) rotate(${a}deg)`; box.querySelector('b').textContent = `${Math.round(((-a % 180) + 180) % 180)}°`; };
export const rulerOn = () => !!box;
export function toggleRuler(st) {
  if (box) { box.remove(); box = null; pts.clear(); return; }
  stage = st; x = st.clientWidth / 2; y = st.clientHeight / 2; a = 0;
  box = el(`<div class="ruler"><i></i><b></b><i></i></div>`); st.append(box); draw();
  box.addEventListener('pointerdown', e => { if (e.pointerType === 'pen') return; e.stopPropagation(); e.preventDefault(); try { box.setPointerCapture(e.pointerId); } catch { /* gone */ } pts.set(e.pointerId, [e.clientX, e.clientY]); });
  box.addEventListener('pointermove', e => {
    const p = pts.get(e.pointerId); if (!p) return; e.stopPropagation();
    if (pts.size === 1) { x += e.clientX - p[0]; y += e.clientY - p[1]; }
    else { const o = [...pts].find(([k]) => k !== e.pointerId)[1], d = q => Math.atan2(q[1] - o[1], q[0] - o[0]); let t = (d([e.clientX, e.clientY]) - d(p)) * 180 / Math.PI; if (t > 180) t -= 360; if (t < -180) t += 360; box.raw = (box.raw ?? a) + t; const s = Math.round(box.raw / 45) * 45; a = Math.abs(box.raw - s) < 2.5 ? s : box.raw; x += (e.clientX - p[0]) / 2; y += (e.clientY - p[1]) / 2; }
    pts.set(e.pointerId, [e.clientX, e.clientY]); x = Math.max(20, Math.min(stage.clientWidth - 20, x)); y = Math.max(20, Math.min(stage.clientHeight - 20, y)); draw();
  });
  for (const t of ['pointerup', 'pointercancel']) box.addEventListener(t, e => { if (pts.delete(e.pointerId)) e.stopPropagation(); box && (box.raw = a); });
}
export const isRuler = n => !!box && box.contains(n);
// Edge near a screen point, as a function that pulls points onto it; null when too far away.
export function edgeAt(px, py) {
  if (!box) return null;
  const r = a * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), d = -(px - x) * s + (py - y) * c; // distance from the middle line
  const side = d < 0 ? -1 : 1; if (Math.abs(Math.abs(d) - H / 2) > (Math.abs(d) < H / 2 ? H / 2 : 16)) return null;
  const off = side * (H / 2 + 1);
  return (qx, qy) => { const l = (qx - x) * c + (qy - y) * s; return [x + l * c - off * s, y + l * s + off * c]; };
}
