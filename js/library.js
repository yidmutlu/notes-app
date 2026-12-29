import * as db from './db.js';
import { icon, FOLDER_ICONS } from './icons.js';
import { esc, el, menu, popover, sheet, confirmBox, ask, modal, toast, pick, deliver, closeLayer } from './ui.js';
import { SECTIONS, PAPERS, PAPER_COLORS, drawPaper, customFile } from './ink.js';
import { kindOf } from './kinds.js';
import { openText, openStudy, initExtras } from './extras.js';
import { openDoc, closeTabs, exportPdf, startRecording } from './editor.js';
import { loadPdf, renderPdf } from './pdf.js';

const root = document.getElementById('library');
// Cover name -> [color, style]. "simple" has a dark spine and title line, "band" an elastic strap.
export const COVERS = {
  Simple: ['#2d3038', 'simple'], 'Simple Blue': ['#24457c', 'simple'], 'Simple Green': ['#2f5f50', 'simple'], 'Simple Red': ['#8a3134', 'simple'], 'Simple Sand': ['#c9b48f', 'simple'],
  Charcoal: ['#393234', 'band'], Navy: ['#1f3260', 'band'], Teal: ['#2c6e73', 'band'], Mustard: ['#d5a036', 'band'], Pink: ['#dfa3ae', 'band'],
};
const coverArt = c => { const [bg, st] = COVERS[c] || ['#fff']; return `<div class="cv ${st || ''}" style="background:${bg}">${st === 'simple' ? '<svg viewBox="0 0 30 30"><path d="M1 2h28M1 12h28M1 22h28M1 32h22M24 32l5-7" fill="none" stroke="#fff" stroke-width="1"/></svg>' : ''}</div>`; };
const S = { view: 'docs', folder: null, open: false, q: '', prefs: { name: 'Me', sort: 'date', kind: 'all', list: false } };
let items = [];
const urls = new Map(); // cover thumbnails

const isDoc = i => i.type === 'doc';
const live = () => items.filter(i => !i.trashed);
const byId = id => items.find(i => i.id === id);
const fmt = t => {
  const d = new Date(t), h = d.getHours();
  return `${d.getDate()} ${d.toLocaleString('en', { month: 'short' })} ${d.getFullYear()} at ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};
const save = async i => { await db.put('items', i); await refresh(); };
const savePrefs = () => db.put('kv', S.prefs, 'prefs');

export async function startLibrary() {
  initExtras(refresh);
  Object.assign(S.prefs, await db.get('kv', 'prefs'));
  await refresh();
}
export async function refresh() {
  items = await db.all('items'); S.backup = await db.get('kv', 'lastBackup') || 0; S.snooze = await db.get('kv', 'snooze') || 0;
  render();
}

const thumb = i => {
  if (!i.thumb) return '';
  const k = i.id, old = urls.get(k);
  if (old?.src === i.thumbAt) return old.url;
  if (old) URL.revokeObjectURL(old.url);
  const url = URL.createObjectURL(new Blob([i.thumb], { type: 'image/jpeg' }));
  urls.set(k, { url, src: i.thumbAt });
  return url;
};
// Long names keep their beginning and end, on two lines: "Sessiz Hasta (Alex..., z-lib.sk)".
let ruler;
const short = name => {
  if (S.prefs.list) return name;
  ruler ||= document.createElement('canvas').getContext('2d');
  ruler.font = '600 17px -apple-system, AppleLike, system-ui, sans-serif';
  const fits = t => { // would it wrap into two lines?
    let lines = 1, line = '';
    for (const word of t.split(/(?<=[\s-])/)) {
      if (line && ruler.measureText((line + word).trimEnd()).width > 134) { lines++; line = ''; }
      if (ruler.measureText(word.trimEnd()).width > 134) return false;
      line += word;
    }
    return lines <= 2;
  };
  if (fits(name)) return name;
  const tail = name.slice(-8).replace(/^[\s-]+/, ''); let n = name.length - 9;
  while (n > 4 && !fits(name.slice(0, n).trimEnd() + '...' + tail)) n--;
  return name.slice(0, n).trimEnd() + '...' + tail;
};
const star = i => `<button class="st ${i.fav ? 'on' : ''}" data-a="fav" aria-label="Favorite">${icon('star', 21, 1.6)}</button>`;
function card(i) {
  let art;
  if (isDoc(i)) {
    const u = !i.cover && thumb(i), w = u ? Math.max(84, Math.min(135, Math.round(159 * (i.ratio || .75)) + 5)) : 126;
    const wide = u && i.ratio > .9; art = `<div class="cover" style="width:${wide ? 156 : w}px${wide ? `;height:${Math.max(70, Math.round(151 / i.ratio))}px` : ''}"><div${u ? ` style="background-image:url(${u})"` : ''}>${i.cover ? coverArt(i.cover) : u ? '' : `<div class="ph">${icon(i.kind === 'study' ? 'cards' : i.kind === 'file' ? (/^audio/.test(i.mime) ? 'mic' : /^video/.test(i.mime) ? 'play' : 'file') : 'filter', 34, 1.3)}</div>`}</div>${star(i)}</div>`;
  } else {
    art = `<div class="fold"><svg class="f" width="144" height="125" viewBox="0 0 144 125"><path d="M.7 30V12A11 11 0 0 1 12 1h33c9 0 13 10 23 10h64a11 11 0 0 1 11.300 11v20" fill="#0b0a0b" stroke="#39393b" stroke-width="1.400"/><rect y="21" width="144" height="104" rx="13" fill="${i.color || '#1d191a'}"/><path d="M.7 34a13 13 0 0 1 13-12.300h116.600a13 13 0 0 1 13 12.300" fill="none" stroke="#ffffff30" stroke-width="1.400"/></svg><div class="g">${i.icon ? icon(i.icon, 36, 1.2) : ''}</div>${star(i)}</div>`;
  }
  return `<div class="item" data-id="${i.id}" role="button" tabindex="0" aria-label="${esc(i.name)}"><div class="art">${art}</div><div class="name"><span>${esc(short(i.name))}</span><button data-a="menu" aria-label="Options">${icon('down', 13, 2.6)}</button></div><div class="date">${fmt(i.modified)}</div></div>`;
}
const sorted = l => l.sort((a, b) => S.prefs.sort === 'name' ? a.name.localeCompare(b.name, 'tr', { numeric: true }) : S.prefs.sort === 'type' ? a.type.localeCompare(b.type) * -1 || b.modified - a.modified : b.modified - a.modified);
const grid = (l, e1, e2) => l.length ? `<div class="grid ${S.prefs.list ? 'rows' : ''}">${l.map(card).join('')}</div>` : `<div class="empty"><b>${e1}</b>${e2}</div>`;

// After a week without a backup, a reminder appears above the documents.
function reminder() {
  const l = items.filter(isDoc); if (!l.length || Date.now() < S.snooze) return '';
  const days = Math.floor((Date.now() - Math.max(S.backup, Math.min(...l.map(i => i.created)))) / 864e5); if (days < 7) return '';
  return `<div class="remind">${icon('cloud', 30, 1.5)}<div><b>${S.backup ? `Last backup was ${days} days ago` : 'Your notes have no backup yet'}</b><span>They exist only on this iPad. Save a copy to iCloud Drive.</span></div><button data-a="later">Later</button><button class="go" data-a="dobackup">Back Up Now</button></div>`;
}
function content() {
  const kinds = { all: 'All', doc: 'Documents', folder: 'Folders' };
  const kind = l => S.prefs.kind === 'all' ? l : l.filter(i => i.type === S.prefs.kind);
  const bar = add => `<div class="bar"><button class="filter" data-a="filter">${icon('filter', 22)}${kinds[S.prefs.kind]}</button>${add ? `<button class="new" data-a="new">${icon('plus', 19)}New</button>` : '<i style="margin-left:auto"></i>'}<button class="ic" data-a="layout" aria-label="Change layout">${icon(S.prefs.list ? 'list' : 'grid', 21, 2)}</button><button class="ic" data-a="cloud" aria-label="Backup">${icon('cloudoff', 24)}</button></div>`;
  switch (S.view) {
    case 'search': {
      const q = S.q.toLocaleLowerCase('tr');
      const l = q ? sorted(live().filter(i => i.name.toLocaleLowerCase('tr').includes(q))) : live().filter(i => i.opened).sort((a, b) => b.opened - a.opened).slice(0, 12);
      return `<div class="searchbox">${icon('search', 20, 2.4)}<input placeholder="Search" aria-label="Search" value="${esc(S.q)}"></div><div class="res"><div class="sec">${q ? 'Results' : `Recently Opened Documents${l.length ? '<button data-a="clear">Clear</button>' : ''}`}</div>${grid(l, q ? 'No results' : 'Nothing opened yet', q ? 'Search looks at document and folder names.' : '')}</div>`;
    }
    case 'fav': return `<h1>Favorites</h1>${bar()}${grid(sorted(kind(live().filter(i => i.fav))), 'No favorites yet', 'Tap the star on a document to keep it here.')}`;
    case 'shared': return '<h1>Shared</h1><div class="empty"><b>Only on this iPad</b>Your notes never leave this device. To send one to someone, open its menu and choose Export PDF.</div>';
    case 'market': return `<h1>Marketplace</h1><div class="empty" style="padding:0 30px 26px">Tap a template to start a new notebook with it.</div><div class="grid">${Object.keys(PAPER_COLORS).flatMap(c => PAPERS.map(p => `<div class="item" data-tpl="${p}|${c}" role="button" tabindex="0"><div class="art"><canvas width="252" height="318" data-paper="${p}|${c}" style="width:126px;border-radius:6px"></canvas></div><div class="name"><span>${p}</span></div><div class="date">${c}</div></div>`)).join('')}</div>`;
    case 'trash': return `<h1>Trash Bin</h1><div class="bar"><span style="color:#8b8b8e;font-size:16px">Items stay here until you delete them.</span><i style="margin-left:auto"></i>${items.some(i => i.trashed) ? '<button class="danger" data-a="empty">Empty Trash</button>' : ''}</div>${grid(items.filter(i => i.trashed && !i.trashedWith).sort((a, b) => b.trashed - a.trashed), 'Trash is empty', '')}`;
    default: {
      const l = sorted(kind(live().filter(i => (i.parent || null) === S.folder)));
      return `${S.folder ? '' : '<h1>Documents</h1>'}${bar(true)}${S.folder ? '' : reminder()}${grid(l, S.folder ? 'This folder is empty' : 'No documents yet', 'Tap New to create a notebook or import a PDF.')}`;
    }
  }
}
function render() {
  if (S.folder && (!byId(S.folder) || byId(S.folder).trashed)) S.folder = null;
  const top = root.querySelector('.main')?.scrollTop || 0;
  const nav = (v, ic, t, sm = '') => `<button class="nav ${S.view === v ? 'on' : ''}" data-v="${v}">${icon(ic, 24)}<span>${t}${sm}</span></button>`;
  const back = S.view === 'search' || S.view === 'trash' || S.folder;
  root.className = S.open ? 'open' : '';
  const html = `<button class="glass sbtn" data-a="side" aria-label="Sidebar">${icon('sidebar', 29)}</button>
  <nav class="side">${nav('docs', S.view === 'docs' ? 'folderfill' : 'folder', 'Documents')}${nav('fav', 'fav', 'Favorites')}${nav('shared', 'shared', 'Shared')}${nav('market', 'market', 'Marketplace', '<small>Papers and templates</small>')}</nav>
  <div class="main"><div class="top">${back ? `<button class="glass back" data-a="back" aria-label="Back">${icon('back', 23)}</button>` : ''}<b>${S.view === 'docs' && S.folder ? esc(byId(S.folder).name) : ''}</b>${S.view === 'search' ? '' : `<div class="glass acct"><button data-a="search" aria-label="Search">${icon('search', 23)}</button><button data-a="bell" aria-label="Notifications">${icon('bell', 24)}</button><button data-a="acct" aria-label="Account"><span class="ava">${esc((S.prefs.name[0] || 'M').toUpperCase())}</span></button></div>`}</div>${content()}</div>`;
  // Reuse the sidebar element so that its slide animation can run.
  const old = root.querySelector('.main');
  if (old) {
    const n = el(`<div>${html}</div>`);
    old.replaceWith(n.querySelector('.main'));
    root.querySelector('.side').innerHTML = n.querySelector('.side').innerHTML;
  } else root.innerHTML = html;
  root.querySelector('.main').scrollTop = top;
  paintPapers(root);
}
const go = (view, folder = null) => { S.view = view; S.folder = folder; const m = root.querySelector('.main'); if (m) m.scrollTop = 0; render(); };

/* ---------- creating ---------- */
const newItem = (o) => ({ id: db.uid(), parent: S.view === 'docs' ? S.folder : null, created: Date.now(), modified: Date.now(), fav: false, ...o });
const paperPage = (doc, ord, paper, color) => ({ id: db.uid(), doc, ord, w: 800, h: 1034, paper, color, pdf: null, objs: [] });

const SIZES = { 'Standard': 1034 / 800, A4: 1.414, A5: 1.419, Letter: 1.294, Square: 1 };
const paperName = p => customFile(p) ? (templates.find(t => 'custom:' + t.file === p)?.name || 'Imported') : p;
let templates = [];
const tplImages = new Map();
async function loadTemplates() {
  templates = await db.get('kv', 'templates') || [];
  for (const t of templates) if (!tplImages.has(t.file)) tplImages.set(t.file, await createImageBitmap(await db.fileBlob(t.file)));
}
function paintPapers(n) { n.querySelectorAll('canvas[data-paper]').forEach(c => { const [p, col] = c.dataset.paper.split('|'), x = c.getContext('2d'), k = c.width / 800; x.setTransform(k, 0, 0, k, 0, 0); drawPaper(x, 800, c.height / k, p, col, tplImages); }); }
async function importTemplate() {
  const [f] = await pick('application/pdf,image/*'); if (!f) return null;
  let c = document.createElement('canvas');
  if (/pdf$/i.test(f.type || f.name)) { const pdf = await loadPdf(await f.arrayBuffer()); try { await renderPdf(await pdf.getPage(1), c, 1600); } finally { pdf.loadingTask.destroy(); } }
  else { const im = await createImageBitmap(f); c.width = 1600; c.height = Math.round(1600 * im.height / im.width); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); }
  const file = await db.addFile(new Blob([await toJpeg(c)], { type: 'image/jpeg' }), f.name);
  await db.put('kv', [...templates, { file, name: f.name.replace(/\.\w+$/, ''), ratio: c.height / c.width }], 'templates');
  await loadTemplates();
  return 'custom:' + file;
}
async function createNotebook(paper, color) {
  await loadTemplates();
  const last = { cover: 'Simple', paper: 'Ruled Narrow', color: 'White', size: 'Standard', land: false, lang: 'tr', hasCover: true, ...await db.get('kv', 'lastNotebook') };
  if (!PAPERS.includes(last.paper) && !templates.some(t => 'custom:' + t.file === last.paper)) last.paper = 'Ruled Narrow';
  const st = { ...last, tab: 'paper', edit: false }; if (paper) Object.assign(st, { paper, color });
  const LANG = { tr: 'Türkçe', en: 'English (US)', de: 'Deutsch', fr: 'Français' };
  const n = el(`<div class="nb" role="dialog" aria-label="New Notebook"><header><button data-n="x" class="glass" aria-label="Cancel">${icon('x', 24, 2.6)}</button><b>New Notebook</b><button data-n="ok" class="yes" aria-label="Create">${icon('check', 27, 3.4)}</button></header><div class="scroll"><div class="head"><div class="prev"></div><div class="fields"></div></div><div class="tpls"></div></div></div>`);
  const ratio = () => { const t = templates.find(t => 'custom:' + t.file === st.paper); return t ? t.ratio : st.land ? 1 / SIZES[st.size] : SIZES[st.size]; };
  const sheetArt = (p, w, col = st.color) => { const t = templates.find(t => 'custom:' + t.file === p), r = Math.min(1.5, t ? t.ratio : 1034 / 800); return `<canvas width="${w * 2}" height="${Math.round(w * 2 * r)}" style="width:${w}px" data-paper="${p}|${col}"></canvas>`; };
  const dots = p => customFile(p) ? '' : `<div class="dots">${Object.entries(PAPER_COLORS).map(([c, v]) => `<button data-p="${p}" data-col="${c}" class="${p === st.paper && c === st.color ? 'on' : ''}" style="--d:${{ Yellow: '#ebe8b4', Dark: '#393234' }[c] || v[0]}" aria-label="${p}, ${c}"></button>`).join('')}</div>`;
  const cell = (on, attr, art, name, below = '') => `<div class="tpl ${on ? 'on' : ''}"><button ${attr}>${art}${on ? `<i class="ck">${icon('check', 16, 2.6)}</i>` : ''}<span>${esc(name)}</span></button>${below}</div>`;
  const imp = `<div class="tpl"><button class="imp" data-n="import">${icon('plus', 20, 2.4)}Import</button></div>`;
  const draw = () => {
    n.querySelector('.prev').innerHTML = `<button data-n="cover" class="${st.tab === 'cover' ? 'on' : ''}"><small>COVER</small><div class="pv">${st.hasCover ? coverArt(st.cover) : '<div class="cv none"></div>'}</div><span>${st.hasCover ? st.cover : 'None'}</span></button><button data-n="paper" class="${st.tab === 'paper' ? 'on' : ''}"><small>PAPER</small><div class="pv">${sheetArt(st.paper, 136)}</div><span>${esc(paperName(st.paper))}</span></button>`;
    n.querySelectorAll('.fields [data-v]').forEach(e => { e.textContent = { lang: LANG[st.lang], size: `${st.size}, ${st.land ? 'Landscape' : 'Portrait'}`, color: st.color }[e.dataset.v]; });
    n.querySelector('.swatch').style.background = PAPER_COLORS[st.color][0];
    n.querySelector('.tpls').innerHTML = st.tab === 'cover'
      ? `<h2>Cover Templates</h2>${[['Simple', 'simple'], ['Elastic Band', 'band']].map(([t, k]) => `<h3>${t}</h3><div class="row">${Object.keys(COVERS).filter(c => COVERS[c][1] === k).map(c => cell(st.hasCover && st.cover === c, `data-cov="${c}"`, coverArt(c), c)).join('')}</div>`).join('')}`
      : `<h2>Paper Templates${templates.length ? `<button data-n="edit">${st.edit ? 'Done' : 'Edit'}</button>` : ''}</h2>${Object.entries(SECTIONS).map(([t, l]) => `<h3>${t}</h3><div class="row">${l.map(p => cell(p === st.paper, `data-p="${p}"`, sheetArt(p, 118), p, dots(p))).join('')}</div>`).join('')}<h3>Imported</h3><div class="row">${templates.map((t, i) => cell('custom:' + t.file === st.paper, `data-p="custom:${t.file}"`, sheetArt('custom:' + t.file, 118), t.name, st.edit ? `<button class="danger rm" data-rm="${i}">Remove</button>` : '')).join('')}${imp}</div>`;
    paintPapers(n);
  };
  n.querySelector('.fields').innerHTML = `<div class="grp"><label>Name<input type="text" maxlength="120" placeholder="Untitled Notebook"></label><label>Language<select data-s="lang">${Object.entries(LANG).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><em data-v="lang"></em>${icon('down', 19, 2.4)}</label><label>Cover<input type="checkbox" class="sw" ${st.hasCover ? 'checked' : ''}></label></div><small>PAPER TEMPLATES</small><div class="grp"><label>Size<select data-s="size">${Object.keys(SIZES).flatMap(k => [[k, ''], [k, 'L']]).map(([k, l]) => `<option value="${k}|${l}">${k}, ${l ? 'Landscape' : 'Portrait'}</option>`).join('')}</select><em data-v="size"></em>${icon('down', 19, 2.4)}</label><label>Color<select data-s="color">${Object.keys(PAPER_COLORS).map(k => `<option>${k}</option>`).join('')}</select><i class="swatch"></i><em data-v="color"></em>${icon('down', 19, 2.4)}</label></div>`;
  const sync = () => { n.querySelector('[data-s=lang]').value = st.lang; n.querySelector('[data-s=size]').value = `${st.size}|${st.land ? 'L' : ''}`; n.querySelector('[data-s=color]').value = st.color; n.querySelector('.sw').checked = st.hasCover; };
  sync(); draw();
  n.addEventListener('change', e => {
    const s = e.target.dataset.s, v = e.target.value;
    if (s === 'size') { const [a, b] = v.split('|'); st.size = a; st.land = !!b; } else if (s) st[s] = v;
    if (e.target.matches('.sw')) { st.hasCover = e.target.checked; st.tab = st.hasCover ? 'cover' : 'paper'; }
    if (!e.target.matches('[type=text]')) draw();
  });
  n.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.n === 'x') return closeLayer();
    if (d.n === 'ok') {
      const { tab, edit, ...keep } = st, name = n.querySelector('input[type=text]').value.trim() || 'Untitled Notebook', r = ratio();
      closeLayer(); await db.put('kv', keep, 'lastNotebook');
      return makeDoc(name, { cover: st.hasCover ? st.cover : null, paper: st.paper, color: st.color, lang: st.lang }, r);
    }
    if (d.n === 'cover' || d.n === 'paper') st.tab = d.n;
    if (d.n === 'edit') st.edit = !st.edit;
    if (d.n === 'import') { const p = await importTemplate(); if (!p) return; st.paper = p; }
    if (d.rm) { const [t] = templates.splice(d.rm, 1); await db.put('kv', templates, 'templates'); if (st.paper === 'custom:' + t.file) st.paper = 'Blank'; }
    if (d.p) st.paper = d.p; if (d.col) st.color = d.col;
    if (d.cov) { st.cover = d.cov; st.hasCover = true; }
    sync(); draw();
  });
  modal(n);
}
async function makeDoc(name, o = {}, ratio = SIZES.Standard, w = 800) {
  const doc = newItem({ type: 'doc', name, cover: null, paper: 'Ruled Narrow', color: 'White', ratio: 1 / ratio, ...o });
  const page = { ...paperPage(doc.id, 1, doc.paper, doc.color), w, h: Math.round(w * ratio) };
  await db.putMany('pages', [page]);
  if (!doc.cover) { await loadTemplates(); const c = document.createElement('canvas'); c.width = 340; c.height = Math.round(340 * ratio); const x = c.getContext('2d'), k = 340 / w; x.scale(k, k); drawPaper(x, w, page.h, doc.paper, doc.color, tplImages); Object.assign(doc, { thumb: await toJpeg(c), thumbAt: Date.now() }); }
  await db.put('items', doc);
  await openDoc(doc.id);
}
async function openItem(i) {
  if (i.kind === 'file') return openFile(i);
  if (i.kind !== 'text' && i.kind !== 'study') return openDoc(i.id);
  await db.put('items', { ...i, opened: Date.now() });
  i.kind === 'text' ? openText(i) : openStudy(i);
}
async function special(kind, title) {
  const name = await ask(`New ${title}`, `Untitled ${title}`, 'Create'); if (!name) return;
  const i = newItem({ type: 'doc', kind, name, cover: null, ratio: .75, lang: 'tr' });
  await db.put('items', i); await openItem(i);
}
async function photos(scan) {
  const [f] = await pick('image/*', false, true); if (!f) return;
  const name = `${scan ? 'Scan' : 'Photo'} ${fmt(Date.now())}`, id = await importImage(f, name);
  for (let n = 2; scan && await confirmBox('Scan another page?', `${n - 1} ${n === 2 ? 'page' : 'pages'} added so far.`, 'Next Page', false); n++) {
    const [g] = await pick('image/*', false, true); if (!g) break;
    const { im, ...p } = await imagePageFor(id, n, g); im.close(); await db.putMany('pages', [p]);
  }
  await refresh(); await openDoc(id);
}
function newMenu(anchor) {
  const tile = (a, ic, t, nw) => `<button class="tile" data-w="${a}">${nw ? '<sup>NEW</sup>' : ''}${icon(ic, 25, 1.6)}<span>${t}</span></button>`, r = (a, ic, t) => `<button data-w="${a}">${icon(ic, 23, 1.6)}<span>${t}</span></button>`;
  const n = el(`<div class="acctp newp"><div class="tiles">${tile('notebook', 'notebook', 'Notebook')}${tile('board', 'board', 'Whiteboard', 1)}${tile('text', 'textdoc', 'Text Doc', 1)}</div><div class="tiles">${tile('import', 'import', 'Import')}${tile('record', 'mic', 'Quick Record')}</div><div class="card">${r('quick', 'quick', 'QuickNote')}${r('scan', 'scan', 'Scan Documents')}${r('study', 'cards', 'Study Set')}${r('image', 'image', 'Image')}${r('photo', 'camera', 'Take Photo')}</div><div class="card">${r('folder', 'folder', 'Folder')}</div><div class="card">${r('import', 'plus', 'Import from Cloud Storage')}</div></div>`);
  const go = {
    notebook: () => createNotebook(), folder: () => folderForm(), import: () => importFiles(), image: () => importFiles('image/*'), photo: () => photos(false), scan: () => photos(true),
    board: async () => { const v = await ask('New Whiteboard', 'Untitled Whiteboard', 'Create'); if (v) await makeDoc(v, { kind: 'board', paper: 'Dotted Paper' }, .75, 4000); },
    text: () => special('text', 'Text Doc'), study: () => special('study', 'Study Set'),
    quick: () => makeDoc(`QuickNote ${fmt(Date.now())}`), record: async () => { await makeDoc(`Recording ${fmt(Date.now())}`); await startRecording(); },
  };
  n.onclick = e => { const w = e.target.closest('[data-w]')?.dataset.w; if (w) { closeLayer(); go[w](); } };
  popover(anchor, n);
}
const FCOL = { Dark: '#1d191a', Blue: '#1c3f66', Green: '#24513a', Red: '#6b2a2c', Purple: '#46316b', Orange: '#7a4a1e' };
async function folderForm(f) {
  const n = await sheet(f ? 'Edit Folder' : 'New Folder', `<input type="text" name="name" maxlength="120" value="${esc(f?.name || 'New Folder')}" aria-label="Folder name"><h4>Color</h4><div class="opts">${Object.entries(FCOL).map(([k, v]) => `<label><input type="radio" name="color" value="${v}" ${v === (f?.color || '#1d191a') ? 'checked' : ''}><span class="o" style="width:50px;height:40px;background:${v};box-shadow:inset 0 0 0 1px #555"></span>${k}</label>`).join('')}</div><h4>Icon</h4><div class="opts">${FOLDER_ICONS.map(i => `<label aria-label="${i || 'No icon'}"><input type="radio" name="icon" value="${i}" ${i === (f?.icon || '') ? 'checked' : ''}><span class="o" style="width:50px;height:44px;background:#2c2c2f">${i ? icon(i, 24, 1.4) : '–'}</span></label>`).join('')}</div>`, { ok: f ? 'Save' : 'Create' });
  if (!n) return;
  const d = new FormData(n), v = { name: d.get('name').trim() || 'New Folder', color: d.get('color'), icon: d.get('icon') };
  await save(f ? { ...f, ...v } : newItem({ type: 'folder', ...v }));
}
const toJpeg = c => new Promise((ok, no) => c.toBlob(b => b ? b.arrayBuffer().then(ok) : no(new Error('Could not make a cover image')), 'image/jpeg', .85));

async function importFiles(accept = '') {
  const files = await pick(accept, true), failed = [];
  let last, note = '';
  for (const f of files) {
    toast(`Importing ${f.name}`, true);
    try {
      if (/\.notesbackup$/i.test(f.name)) { failed.push(`${f.name}: use Cloud & Backup to restore a backup.`); continue; }
      if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) last = await importPdf(f);
      else if (/^image\//.test(f.type) || /\.(heic|heif|png|jpe?g|gif|webp|bmp|avif|tiff?)$/i.test(f.name)) last = await importImage(f).catch(() => storeFile(f));
      else if (kindOf(f.name)) {
        const { toPdf } = await import('./office.js');
        const r = await toPdf(f, p => toast(`Converting ${f.name} (${Math.round(p * 100)}%)`, true));
        last = await importPdf(new File([r.bytes], f.name.replace(/\.\w+$/, '') + '.pdf', { type: 'application/pdf' }), r); note = r.note;
      } else last = await storeFile(f);
    } catch (e) {
      console.error(f.name, e);
      if (e.name === 'QuotaExceededError') { failed.push('Storage is full.'); break; }
      if (e.name === 'PasswordException') { failed.push(`${f.name} is password protected.`); continue; }
      try { last = await storeFile(f); failed.push(`${f.name} could not be converted (${e.message}). The original file was kept.`); } catch { failed.push(`${f.name}: ${e.message}`); }
    }
  }
  toast('');
  if (!files.length) return;
  await refresh();
  if (failed.length) await sheet('Import', `<p>${failed.map(esc).join('<br>')}</p>`, { ok: '', cancel: 'Close' }); else if (note) toast(note);
  if (files.length === 1 && last && !failed.length) await openItem(byId(last));
}
// Files the app cannot show are kept as they are, to play or hand to another app.
async function storeFile(f) {
  const doc = newItem({ type: 'doc', kind: 'file', name: f.name, cover: null, mime: f.type || 'application/octet-stream' });
  doc.audio = [{ file: await db.addFile(f, f.name) }]; // kept in this list so that backup and deletion include it
  await db.put('items', doc); return doc.id;
}
async function openFile(i) {
  const b = await db.fileBlob(i.audio[0].file); if (!b) return toast('This file is missing.');
  const url = URL.createObjectURL(b), av = /^(audio|video)\//.exec(i.mime)?.[1], old = /\.(doc|ppt)$/i.test(i.name);
  const n = el(`<div>${av ? `<${av} controls playsinline src="${url}" style="width:100%;border-radius:12px"></${av}>` : `<p>${old ? 'This is the old Office format from before 2007. Save it as .docx, .pptx or PDF, then import it again to write on it.' : 'This type of file cannot be shown here. You can send it to an app that opens it.'}</p>`}<button type="button" class="big">Open in Another App</button></div>`);
  n.querySelector('.big').onclick = () => { closeLayer(); deliver(b, i.name); };
  await sheet(i.name, n, { ok: '', cancel: 'Close' }); URL.revokeObjectURL(url);
}
async function importPdf(f, extra = {}) {
  const pdf = await loadPdf(await f.arrayBuffer());
  try {
    const doc = newItem({ type: 'doc', name: f.name.replace(/\.pdf$/i, ''), cover: null, paper: 'Blank', color: 'White' }), pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const p = await pdf.getPage(n), v = p.getViewport({ scale: 1 });
      pages.push({ id: db.uid(), doc: doc.id, ord: n, w: 800, h: Math.round(800 * v.height / v.width), pdf: { file: '', n, ...(extra.texts ? { text: extra.texts[n - 1] } : {}) }, title: extra.marks?.find(m => m.page === n - 1)?.title, objs: [] });
      if (n > 1) p.cleanup();
    }
    const c = document.createElement('canvas');
    await renderPdf(await pdf.getPage(1), c, 340);
    Object.assign(doc, { thumb: await toJpeg(c), thumbAt: Date.now(), ratio: c.width / c.height });
    const file = await db.addFile(new Blob([f], { type: 'application/pdf' }), f.name);
    pages.forEach(p => p.pdf.file = file);
    await db.putMany('pages', pages);
    await db.put('items', doc);
    return doc.id;
  } finally { pdf.loadingTask.destroy(); }
}
async function imagePageFor(doc, ord, f) {
  const im = await createImageBitmap(f), h = Math.round(800 * im.height / im.width);
  return { ...paperPage(doc, ord, 'Blank', 'White'), h, objs: [{ t: 'i', x: 0, y: 0, w: 800, h, file: await db.addFile(f, f.name) }], im };
}
async function importImage(f, name = f.name.replace(/\.\w+$/, '')) {
  const doc = newItem({ type: 'doc', name, cover: null, paper: 'Blank', color: 'White' }), { im, ...p } = await imagePageFor(doc.id, 1, f), c = document.createElement('canvas');
  c.width = 340; c.height = Math.round(340 * p.h / 800); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  Object.assign(doc, { thumb: await toJpeg(c), thumbAt: Date.now(), ratio: 800 / p.h });
  await db.putMany('pages', [p]); await db.put('items', doc);
  return doc.id;
}

/* ---------- item actions ---------- */
const kids = id => items.filter(i => i.parent === id).flatMap(i => [i, ...kids(i.id)]);
async function duplicate(i) {
  const d = { ...i, id: db.uid(), name: i.name + ' copy', created: Date.now(), modified: Date.now(), opened: null, audio: i.kind === 'file' ? i.audio : [] };
  await db.putMany('pages', (await db.pagesOf(i.id)).map(p => ({ ...p, id: db.uid(), doc: d.id })));
  await save(d);
}
async function moveItem(i) {
  const bad = new Set([i.id, ...kids(i.id).map(k => k.id)]);
  const tree = (p, d) => live().filter(f => f.type === 'folder' && (f.parent || null) === p && !bad.has(f.id)).flatMap(f => [[f, d], ...tree(f.id, d + 1)]);
  const n = await sheet(`Move "${i.name}"`, `<div class="card" style="margin:0">${[[{ id: '', name: 'Documents' }, 0], ...tree(null, 1)].map(([f, d]) => `<label style="display:flex;gap:12px;align-items:center;height:50px;padding-left:${d * 22}px"><input type="radio" name="to" value="${f.id}" ${f.id === (i.parent || '') ? 'checked' : ''}>${icon('folder', 22)}${esc(f.name)}</label>`).join('')}</div>`, { ok: 'Move' });
  if (n) await save({ ...i, parent: new FormData(n).get('to') || null });
}
async function trash(i) {
  const t = Date.now(), sub = kids(i.id).filter(k => !k.trashed);
  await db.putMany('items', [{ ...i, trashed: t }, ...sub.map(k => ({ ...k, trashed: t, trashedWith: i.id }))]);
  await closeTabs([i.id, ...sub.map(k => k.id)]);
  await refresh(); toast('Moved to Trash Bin');
}
async function recover(i) {
  const parent = i.parent && byId(i.parent) && !byId(i.parent).trashed ? i.parent : null;
  await db.putMany('items', [{ ...i, trashed: null, parent }, ...items.filter(k => k.trashedWith === i.id).map(k => ({ ...k, trashed: null, trashedWith: null }))]);
  await refresh();
}
async function destroy(l) {
  const ids = new Set(l.map(i => i.id));
  await db.destroyDocs([...l, ...items.filter(k => ids.has(k.trashedWith))]);
  await refresh();
}
function itemMenu(i, at) {
  if (i.trashed) return menu(at, [
    { label: 'Recover', icon: 'undo', fn: () => recover(i) },
    { label: 'Delete Permanently', icon: 'trash', danger: true, fn: async () => { if (await confirmBox('Delete permanently?', `"${i.name}" and everything in it will be gone for good.`, 'Delete')) destroy([i]); } }]);
  menu(at, [
    { label: isDoc(i) ? 'Rename' : 'Edit Folder', icon: 'edit', fn: async () => { if (!isDoc(i)) return folderForm(i); const n = await ask('Rename', i.name); if (n) save({ ...i, name: n }); } },
    { label: i.fav ? 'Remove from Favorites' : 'Add to Favorites', icon: 'star', fn: () => save({ ...i, fav: !i.fav }) },
    { label: 'Move', icon: 'move', fn: () => moveItem(i) },
    isDoc(i) && { label: 'Duplicate', icon: 'copy', fn: () => duplicate(i) },
    isDoc(i) && !['text', 'study', 'file'].includes(i.kind) && { label: 'Change Cover', icon: 'image', fn: () => changeCover(i) },
    isDoc(i) && !['text', 'study', 'file'].includes(i.kind) && { label: 'Export PDF', icon: 'share', fn: () => exportPdf(i.id) },
    '-', { label: 'Move to Trash', icon: 'trash', danger: true, fn: () => trash(i) }]);
}
async function changeCover(i) {
  const b = el(`<div><div class="opts">${['First page', ...Object.keys(COVERS)].map(c => `<label><input type="radio" name="cover" value="${c}" ${c === (i.cover || 'First page') ? 'checked' : ''}><span class="o" style="width:62px;height:80px">${COVERS[c] ? coverArt(c) : '<div class="cv" style="background:#fff"></div>'}</span>${c}</label>`).join('')}</div><button type="button" class="big alt">Use a photo</button></div>`);
  b.querySelector('.big').onclick = async () => {
    const [f] = await pick('image/*'); if (!f) return;
    const im = await createImageBitmap(f), c = document.createElement('canvas');
    c.width = 340; c.height = Math.round(340 * Math.min(1.9, Math.max(1.17, im.height / im.width)));
    const k = Math.max(c.width / im.width, c.height / im.height);
    c.getContext('2d').drawImage(im, (c.width - im.width * k) / 2, (c.height - im.height * k) / 2, im.width * k, im.height * k);
    closeLayer();
    await save({ ...i, cover: null, thumb: await toJpeg(c), thumbAt: Date.now(), ratio: c.width / c.height, ownCover: true });
  };
  const n = await sheet('Change Cover', b);
  if (!n) return;
  const c = new FormData(n).get('cover');
  if (c !== 'First page') return save({ ...i, cover: c });
  const { firstThumb } = await import('./editor.js');
  await save({ ...i, cover: null, ownCover: false, ...await firstThumb(i.id) });
}

/* ---------- account panel, settings, backup ---------- */
async function doBackup() {
  toast('Preparing backup', true);
  const b = await db.backup(), d = new Date();
  await db.put('kv', Date.now(), 'lastBackup');
  S.backup = Date.now(); render();
  await deliver(b, `notes-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.notesbackup`);
}
async function backupSheet() {
  const last = await db.get('kv', 'lastBackup'), use = await navigator.storage?.estimate?.();
  const b = el(`<div><p>Your notes exist only on this iPad. If you remove the app from the Home Screen, they are deleted. Save a backup to Files or iCloud Drive regularly.</p><p>Last backup: ${last ? fmt(last) : 'never'}${use ? `<br>Space used: ${(use.usage / 1048576).toFixed(0)} MB` : ''}</p><button type="button" class="big" data-b>Back Up Now</button><button type="button" class="big alt" data-r>Restore from Backup</button></div>`);
  b.querySelector('[data-b]').onclick = () => { closeLayer(); doBackup(); };
  b.querySelector('[data-r]').onclick = async () => {
    const [f] = await pick(''); if (!f) return;
    if (!await confirmBox('Restore this backup?', 'Documents in the backup replace the versions on this iPad. Other documents stay.', 'Restore')) return;
    toast('Restoring', true);
    try { await closeTabs(items.map(i => i.id)); const n = await db.restore(f); await refresh(); toast(`Restored ${n} items`); } catch (e) { toast('Restore failed: ' + e.message); }
  };
  sheet('Cloud & Backup', b, { ok: '', cancel: 'Close' });
}
function account(anchor) {
  const r = (a, ic, t) => `<button data-m="${a}">${icon(ic, 23)}<span>${t}</span></button>`;
  const n = el(`<div class="acctp"><div class="card"><button class="me" data-m="name"><i class="ava" style="font-style:normal">${esc((S.prefs.name[0] || 'M').toUpperCase())}</i><span>${esc(S.prefs.name)}</span><em>Edit Name</em></button></div><div class="card">${r('settings', 'settings', 'Settings')}${r('tpl', 'doc', 'Manage Notebook Templates')}${r('backup', 'cloud', 'Cloud &amp; Backup')}${r('trash', 'trash', 'Trash Bin')}</div><div class="card">${r('about', 'info', 'About')}</div></div>`);
  n.onclick = async e => {
    const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
    closeLayer();
    if (m === 'name') { const v = await ask('Your name', S.prefs.name); if (v) { S.prefs.name = v; savePrefs(); render(); } }
    if (m === 'tpl') go('market');
    if (m === 'trash') go('trash');
    if (m === 'backup') backupSheet();
    if (m === 'settings') {
      const lead = await db.get('kv', 'lead') ?? 16;
      const f = await sheet('Settings', `<label style="display:flex;gap:12px;align-items:center;min-height:48px"><input type="checkbox" name="finger" ${await db.get('kv', 'finger') ? 'checked' : ''}><span>Draw with finger<br><small style="color:#999">When off, fingers scroll and zoom, and only Apple Pencil writes.</small></span></label><label style="display:flex;gap:12px;align-items:center;min-height:48px;margin-top:10px"><input type="checkbox" name="hold" ${await db.get('kv', 'nohold') ? '' : 'checked'}><span>Draw and hold to make a shape</span></label><label style="display:flex;gap:12px;align-items:center;min-height:48px;margin-top:10px"><input type="checkbox" name="gest" ${await db.get('kv', 'nogest') ? '' : 'checked'}><span>Pen gestures<br><small style="color:#999">Scribble over ink to erase it. Circle ink, then press and hold the circle to select it.</small></span></label><h4>Pen response</h4><div style="display:flex;gap:18px;flex-wrap:wrap">${[[0, 'Exact'], [8, 'Light'], [16, 'Fast'], [26, 'Fastest']].map(([v, l]) => `<label class="chk"><input type="radio" name="lead" value="${v}" ${v === lead ? 'checked' : ''}>${l}</label>`).join('')}</div><small style="color:#999">Faster settings draw the line slightly ahead of the pen. Choose a slower one if line ends seem to jump.</small>`);
      if (f) { const d = new FormData(f); await db.put('kv', d.has('finger'), 'finger'); await db.put('kv', !d.has('hold'), 'nohold'); await db.put('kv', !d.has('gest'), 'nogest'); await db.put('kv', +d.get('lead'), 'lead'); }
    }
    if (m === 'about') sheet('About', '<p>A personal notebook app that works offline and keeps everything on this iPad.</p><p>Opens PDF, images, Word (.docx), PowerPoint (.pptx), Excel, CSV, EPUB, Markdown, HTML and text files. Other files are kept as they are.</p><p>Built with PDF.js, pdf-lib, docx-preview, pptx-glimpse, SheetJS and the Figtree typeface.</p>', { ok: '', cancel: 'Close' });
  };
  popover(anchor, n);
}

/* ---------- events ---------- */
let press, held = false;
root.addEventListener('pointerdown', e => {
  held = false; clearTimeout(press);
  const c = e.target.closest('.item[data-id]'); if (!c || e.target.closest('button')) return;
  const { clientX: x, clientY: y } = e;
  press = setTimeout(() => { held = true; itemMenu(byId(c.dataset.id), { x, y }); }, 480);
  const stop = m => { if (m.type !== 'pointermove' || Math.hypot(m.clientX - x, m.clientY - y) > 8) { clearTimeout(press); ['pointermove', 'pointerup', 'pointercancel'].forEach(t => removeEventListener(t, stop)); } };
  ['pointermove', 'pointerup', 'pointercancel'].forEach(t => addEventListener(t, stop));
});
root.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.item')) e.target.click(); });
root.addEventListener('input', e => {
  if (!e.target.closest('.searchbox')) return;
  S.q = e.target.value;
  const t = el(`<div>${content()}</div>`);
  root.querySelector('.res').replaceWith(t.querySelector('.res'));
});
root.addEventListener('click', async e => {
  if (held) { held = false; return; }
  const t = e.target, v = t.closest('[data-v]'), a = t.closest('[data-a]')?.dataset.a, b = t.closest('[data-a]'), c = t.closest('.item');
  const i = c?.dataset.id && byId(c.dataset.id);
  if (v) return go(v.dataset.v);
  if (a === 'fav') return save({ ...i, fav: !i.fav });
  if (a === 'menu') return itemMenu(i, b);
  if (a === 'side') { S.open = !S.open; root.classList.toggle('open', S.open); return; }
  if (a === 'back') return S.view === 'docs' ? go('docs', byId(S.folder)?.parent || null) : (S.q = '', go('docs', S.folder));
  if (a === 'search') { S.view = 'search'; render(); root.querySelector('.searchbox input').focus(); return; }
  if (a === 'bell') { const l = await db.get('kv', 'lastBackup'); return menu(b, [{ label: l ? `Last backup: ${fmt(l)}` : 'No backup yet. Back up now', icon: 'cloud', fn: backupSheet }]); }
  if (a === 'acct') return account(b);
  if (a === 'later') { await db.put('kv', Date.now() + 864e5, 'snooze'); return refresh(); }
  if (a === 'dobackup') return doBackup();
  if (a === 'cloud') return backupSheet();
  if (a === 'layout') { S.prefs.list = !S.prefs.list; savePrefs(); return render(); }
  if (a === 'clear') { await db.putMany('items', items.filter(x => x.opened).map(x => ({ ...x, opened: null }))); return refresh(); }
  if (a === 'empty') { if (await confirmBox('Empty Trash?', 'Everything in the Trash Bin will be gone for good.', 'Empty')) destroy(items.filter(x => x.trashed)); return; }
  if (a === 'filter') {
    const k = (l, x) => ({ label: l, on: S.prefs.kind === x, fn: () => { S.prefs.kind = x; savePrefs(); render(); } }), s = (l, x) => ({ label: l, on: S.prefs.sort === x, fn: () => { S.prefs.sort = x; savePrefs(); render(); } });
    return menu(b, [k('All', 'all'), k('Documents', 'doc'), k('Folders', 'folder'), '-', s('Sort by Date', 'date'), s('Sort by Name', 'name'), s('Sort by Type', 'type')]);
  }
  if (a === 'new') return newMenu(b);
  if (c?.dataset.tpl) return createNotebook(...c.dataset.tpl.split('|'));
  if (!i) return;
  if (i.trashed) return itemMenu(i, c);
  if (isDoc(i)) return openItem(i);
  S.q = ''; go('docs', i.id);
});
