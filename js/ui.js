import { icon } from './icons.js';
const layer = document.getElementById('layer');
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const el = html => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

let closeTop = null;
export const closeLayer = () => closeTop?.();
function mount(node, cls, onClose) {
  closeLayer();
  const wrap = el(`<div class="wrap ${cls}"></div>`);
  wrap.append(node); layer.append(wrap);
  const close = () => { if (closeTop !== close) return; closeTop = null; wrap.remove(); onClose?.(); };
  wrap.addEventListener('pointerdown', e => { if (e.target === wrap) { e.preventDefault(); wrap.dataset.out = 1; } });
  wrap.addEventListener('click', e => { if (e.target === wrap && wrap.dataset.out) close(); });
  closeTop = close;
  return close;
}
// Popover anchored to an element (or a {x,y} point).
export function popover(anchor, node, { cls = '', onClose } = {}) {
  node.classList.add('pop');
  const close = mount(node, cls, onClose);
  const a = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  if (node.classList.contains('acctp')) { // tall panels hang from their button and scroll, with a small arrow
    node.style.maxHeight = innerHeight - a.bottom - 27 + 'px';
    const tip = el('<i class="tip"></i>'); tip.style.cssText = `left:${(a.left + a.right) / 2 - 11}px;top:${a.bottom + 7}px`; node.before(tip);
  }
  const w = node.offsetWidth, h = node.offsetHeight, W = innerWidth, H = innerHeight;
  node.style.left = Math.max(10, Math.min(W - w - 10, (a.left + a.right) / 2 - w / 2)) + 'px';
  const below = a.bottom + (node.classList.contains('acctp') ? 16 : 8), above = a.top - h - 8;
  if (anchor.closest?.('.pbar.vert')) { // beside a vertical tool bar, not on top of it
    const b = anchor.closest('.pbar').getBoundingClientRect();
    node.style.left = (b.left < W / 2 ? b.right + 10 : b.left - w - 10) + 'px';
    node.style.top = Math.max(10, Math.min(H - h - 10, (a.top + a.bottom) / 2 - h / 2)) + 'px';
    return close;
  }
  node.style.top = Math.max(10, below + h < H - 10 ? below : above > 10 ? above : H - h - 10) + 'px';
  return close;
}
// items: {label, icon, fn, danger, on} or '-'
export function menu(anchor, items) {
  const n = el(`<div class="menu" role="menu">${items.filter(Boolean).map((i, k) => i === '-' ? '<hr>' : `<button role="menuitem" data-k="${k}" class="${i.danger ? 'danger' : ''}">${icon(i.icon || '', 21)}<span>${esc(i.label)}</span>${i.on ? icon('check', 17, 2.4) : ''}</button>`).join('')}</div>`);
  const list = items.filter(Boolean);
  n.addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) { closeLayer(); list[b.dataset.k].fn(); } });
  popover(anchor, n);
}
export function sheet(title, body, { ok = 'Done', cancel = 'Cancel', wide, danger } = {}) {
  return new Promise(res => {
    const n = el(`<form class="sheet ${wide ? 'wide' : ''}" role="dialog" aria-label="${esc(title)}"><header>${cancel ? `<button type="button" data-c>${cancel}</button>` : '<i></i>'}<b>${esc(title)}</b>${ok ? `<button class="ok ${danger ? 'danger' : ''}">${ok}</button>` : '<i></i>'}</header><div class="body"></div></form>`);
    n.querySelector('.body').append(typeof body === 'string' ? el(`<div>${body}</div>`) : body);
    let r = null;
    const close = mount(n, 'dim', () => res(r));
    n.addEventListener('submit', e => { e.preventDefault(); r = n; close(); });
    n.querySelector('[data-c]')?.addEventListener('click', close);
    const i = n.querySelector('input[type=text]'); if (i) { i.focus(); i.select(); }
  });
}
export const confirmBox = async (title, text, ok, danger = true) => !!await sheet(title, `<p>${esc(text)}</p>`, { ok, danger });
export const modal = (node, onClose) => mount(node, 'dim', onClose);
export async function ask(title, value = '', ok = 'Save') {
  const n = await sheet(title, `<input type="text" maxlength="120" value="${esc(value)}" aria-label="${esc(title)}">`, { ok });
  return n ? n.querySelector('input').value.trim() : null;
}
let tt;
export function toast(msg, busy) {
  document.querySelector('.toast')?.remove(); clearTimeout(tt);
  if (!msg) return;
  document.body.append(el(`<div class="toast" role="status">${busy ? '<i class="spin"></i>' : ''}${esc(msg)}</div>`));
  if (!busy) tt = setTimeout(() => toast(''), 2800);
}
export function pick(accept, multiple, camera) {
  return new Promise(res => {
    const i = el(`<input type="file" ${accept ? `accept="${accept}"` : ''} ${multiple ? 'multiple' : ''} ${camera ? 'capture="environment"' : ''} hidden>`);
    document.body.append(i);
    i.onchange = () => { res([...i.files]); i.remove(); };
    i.oncancel = () => { res([]); i.remove(); };
    i.click();
  });
}
// The share sheet needs a fresh tap, so the finished file waits behind a button.
export async function deliver(blob, name) {
  toast('');
  const file = new File([blob], name, { type: blob.type }), mb = (blob.size / 1048576).toFixed(1);
  const body = el(`<div><p>${esc(name)} is ready (${mb} MB).</p><button type="button" class="big">Save or Share</button></div>`);
  body.querySelector('button').onclick = async () => {
    if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer:coarse)').matches) {
      try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') toast('Sharing failed: ' + e.message); return; }
    } else {
      const a = el(`<a download="${esc(name)}"></a>`); a.href = URL.createObjectURL(blob); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    closeLayer();
  };
  await sheet('File ready', body, { ok: '', cancel: 'Close' });
}
