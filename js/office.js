// Turns Word, PowerPoint, Excel, EPUB, Markdown, HTML and text files into a PDF, entirely on the device.
// Slides become pictures. Everything else is laid out by the browser, measured, and written as real PDF text.
import { pdfLib } from './pdf.js';
import { kindOf } from './kinds.js';

const V = new URL('../vendor/', import.meta.url).href;
const FACES = ['Arimo', 'Tinos', 'Carlito'], STYLES = ['R', 'I', 'B', 'BI'];
// Free fonts with the same letter widths as the Microsoft ones, so lines break in the same places.
const ALIAS = { Arimo: ['Arial', 'Helvetica', 'Verdana', 'Tahoma', 'Segoe UI', 'Aptos', 'Trebuchet MS'], Tinos: ['Times New Roman', 'Times', 'Cambria', 'Garamond', 'Book Antiqua', 'Palatino Linotype'], Carlito: ['Calibri', 'Calibri Light', 'Candara'] };
const faceOf = {}; for (const f of FACES) for (const n of [f, ...ALIAS[f]]) faceOf[n.toLowerCase()] = f;

const once = f => { let p; return () => p ||= f().catch(e => { p = null; throw e; }); };
const libs = once(() => import('../vendor/office.min.mjs'));
const fontBytes = once(async () => {
  const o = {};
  await Promise.all(FACES.flatMap(f => STYLES.map(async s => { const r = await fetch(`${V}fonts/${f}-${s}.ttf`); if (!r.ok) throw new Error('A font file is missing. Open the app once while online.'); o[f + s] = await r.arrayBuffer(); })));
  return o;
});
const slides = once(async () => { const m = await import('../vendor/slides.min.mjs'); await m.initResvgWasm(await (await fetch(V + 'resvg.wasm')).arrayBuffer()); return m; });
const pause = () => new Promise(r => setTimeout(r));


function decode(buf) {
  const b = new Uint8Array(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1254').decode(b); } // older Turkish files
}
const escape = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

/** Returns { bytes, texts[], marks[{page,title}], note } */
export async function toPdf(file, progress = () => {}) {
  const kind = kindOf(file.name), buf = await file.arrayBuffer();
  if (kind === 'slides') return slidesToPdf(buf, progress);
  const L = await libs(), P = await pdfLib(), bytes = await fontBytes();
  const faces = [];
  for (const f of FACES) for (const n of [f, ...ALIAS[f]]) for (const s of STYLES) faces.push(new FontFace(n, bytes[f + s], { weight: s[0] === 'B' ? '700' : '400', style: s.endsWith('I') ? 'italic' : 'normal' }));
  await Promise.all(faces.map(f => f.load())); faces.forEach(f => document.fonts.add(f));
  const box = document.createElement('div');
  box.className = 'conv'; document.body.append(box);
  const urls = [];
  try {
    const out = await writer(P, L.fontkit, bytes);
    let parts, note = '';
    if (kind === 'word') {
      await L.renderAsync(file, box, box, { inWrapper: false, useBase64URL: true, breakPages: true, ignoreLastRenderedPageBreak: false, experimental: true });
      parts = [...box.querySelectorAll('section.docx')].map(el => { const c = getComputedStyle(el), w = el.offsetWidth, h = parseFloat(c.minHeight) || w * 1.414; el.style.minHeight = '0'; el.style.height = 'auto'; return { el, w, h, top: parseFloat(c.paddingTop) || 40, bottom: parseFloat(c.paddingBottom) || 40 }; });
      if (!parts.length) throw new Error('This Word file is empty.');
    } else {
      const chapters = kind === 'sheet' ? sheets(L.XLSX, buf, file.name, t => { note = t; }) : kind === 'epub' ? await epub(L.JSZip, buf, urls)
        : [{ html: kind === 'md' ? markdown(decode(buf)) : kind === 'html' ? decode(buf) : `<pre class="${/\.(txt|text|srt)$/i.test(file.name) ? 'plain' : ''}">${escape(decode(buf))}</pre>` }];
      parts = [];
      for (const c of chapters) {
        const el = document.createElement('div'); el.className = 'flow f-' + kind; el.append(clean(c.html, c.src)); box.append(el);
        await Promise.all([...el.querySelectorAll('img')].map(i => i.decode?.().catch(() => i.remove())));
        let w = 794, h = 1123;
        if (kind === 'sheet') { w = Math.max(794, (el.querySelector('table')?.offsetWidth || 0) + 80); if (w > 1000) h = w * .707; }
        el.style.width = w + 'px';
        parts.push({ el, w, h, top: kind === 'sheet' ? 40 : 64, bottom: kind === 'sheet' ? 40 : 64, title: c.title, shift: true });
      }
    }
    const texts = [], marks = [];
    for (let i = 0; i < parts.length; i++) {
      progress(i / parts.length); await pause();
      if (parts[i].title) marks.push({ page: texts.length, title: parts[i].title });
      await layout(parts[i], out, texts); parts[i].el.style.display = 'none';
    }
    return { bytes: await out.save(), texts, marks, note };
  } finally { box.remove(); faces.forEach(f => document.fonts.delete(f)); urls.forEach(URL.revokeObjectURL); }
}

/* ---------- reading each format ---------- */
function clean(html, src) { // no scripts, frames, styles, or anything that loads from the internet
  const d = new DOMParser().parseFromString(html, 'text/html'), f = document.createDocumentFragment();
  d.querySelectorAll('script,style,link,meta,iframe,object,embed,form,video,audio,noscript,title,base,template').forEach(n => n.remove());
  for (const n of d.body.querySelectorAll('*')) {
    let pic = n.localName === 'img' ? n.getAttribute('src') : n.localName === 'image' ? n.getAttribute('xlink:href') || n.getAttribute('href') : null;
    for (const a of [...n.attributes]) if (!['colspan', 'rowspan', 'start', 'align'].includes(a.name)) n.removeAttribute(a.name);
    if (pic) { pic = src ? src(pic) : /^data:image\//.test(pic) ? pic : null; if (!pic) n.remove(); else if (n.localName === 'img') n.src = pic; else { const i = d.createElement('img'); i.src = pic; (n.closest('svg') || n).replaceWith(i); } }
  }
  d.querySelectorAll('svg').forEach(n => n.remove());
  f.append(...d.body.childNodes); return document.importNode(f, true);
}
function sheets(X, buf, name, warn) {
  const text = /\.(csv|tsv)$/i.test(name), wb = text ? X.read(decode(buf), { type: 'string' }) : X.read(buf, { cellDates: true });
  const MAX = 4000, l = [];
  for (const n of wb.SheetNames) {
    const s = wb.Sheets[n]; if (!s?.['!ref']) continue;
    const r = X.utils.decode_range(s['!ref']);
    if (r.e.r - r.s.r > MAX) { r.e.r = r.s.r + MAX; s['!ref'] = X.utils.encode_range(r); warn(`Only the first ${MAX} rows of "${n}" were imported.`); }
    l.push({ title: text ? '' : n, html: (text ? '' : `<h2>${escape(n)}</h2>`) + X.utils.sheet_to_html(s, { header: '', footer: '' }) });
  }
  if (!l.length) throw new Error('This spreadsheet is empty.');
  return l;
}
async function epub(Zip, buf, urls) {
  const z = await Zip.loadAsync(buf), xml = async p => { const f = z.file(p); if (!f) throw new Error('This book file is damaged.'); return new DOMParser().parseFromString(await f.async('string'), 'application/xml'); };
  if (z.file('META-INF/encryption.xml') && /EncryptedData/.test(await z.file('META-INF/encryption.xml').async('string')) && z.file('META-INF/rights.xml')) throw new Error('This book is copy protected.');
  const at = (b, r) => { const o = b.split('/').slice(0, -1); for (const p of decodeURIComponent(r.split('#')[0]).split('/')) p === '..' ? o.pop() : p !== '.' && o.push(p); return o.join('/'); };
  const opf = (await xml('META-INF/container.xml')).querySelector('rootfile').getAttribute('full-path'), d = await xml(opf);
  const man = new Map([...d.getElementsByTagNameNS('*', 'item')].map(i => [i.getAttribute('id'), { p: at(opf, i.getAttribute('href')), t: i.getAttribute('media-type') }]));
  const pics = new Map();
  for (const m of man.values()) if (/^image\//.test(m.t) && z.file(m.p)) { const u = URL.createObjectURL(new Blob([await z.file(m.p).async('arraybuffer')], { type: m.t })); urls.push(u); pics.set(m.p, u); }
  const l = [];
  for (const r of d.getElementsByTagNameNS('*', 'itemref')) {
    const m = man.get(r.getAttribute('idref')), f = m && z.file(m.p); if (!f) continue;
    const html = (await f.async('string')).replace(/<(title|script|style|a|p|div|span|i|b|em|td|h\d)\b([^>]*)\/>/gi, '<$1$2></$1>');
    const h = new DOMParser().parseFromString(html, 'text/html').querySelector('h1,h2,h3');
    l.push({ html, src: s => pics.get(at(m.p, s)), title: h?.textContent.trim().replace(/\s+/g, ' ').slice(0, 90) });
  }
  if (!l.length) throw new Error('This book has no readable pages.');
  return l;
}
function markdown(src) {
  const inl = s => escape(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '<u>$1</u>').replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => `<b>${a || b}</b>`).replace(/(^|[^\w*])[*_]([^*_\s][^*_]*)[*_](?!\w)/g, '$1<i>$2</i>');
  const out = [], L = src.replace(/\r/g, '').split('\n'); let i = 0;
  while (i < L.length) {
    let m; const l = L[i];
    if (/^\s*```/.test(l)) { const c = []; while (++i < L.length && !/^\s*```/.test(L[i])) c.push(L[i]); i++; out.push(`<pre>${escape(c.join('\n'))}</pre>`); }
    else if (m = l.match(/^(#{1,6})\s+(.*)/)) { out.push(`<h${m[1].length}>${inl(m[2])}</h${m[1].length}>`); i++; }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push('<hr>'); i++; }
    else if (/^\s*\|.*\|/.test(l)) { const r = []; while (i < L.length && /^\s*\|/.test(L[i])) { if (!/^[\s|:-]+$/.test(L[i])) r.push(L[i].trim().replace(/^\||\|$/g, '').split('|')); i++; } out.push(`<table>${r.map((c, k) => `<tr>${c.map(x => `<td>${k ? inl(x.trim()) : `<b>${inl(x.trim())}</b>`}</td>`).join('')}</tr>`).join('')}</table>`); }
    else if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) { const t = /^\s*\d/.test(l) ? 'ol' : 'ul', c = []; while (i < L.length && L[i].trim() && !/^#/.test(L[i])) { const k = L[i].match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)/); k ? c.push(inl(k[1])) : c[c.length - 1] += ' ' + inl(L[i].trim()); i++; } out.push(`<${t}>${c.map(x => `<li>${x}</li>`).join('')}</${t}>`); }
    else if (/^\s*>/.test(l)) { const c = []; while (i < L.length && /^\s*>/.test(L[i])) c.push(inl(L[i++].replace(/^\s*>\s?/, ''))); out.push(`<blockquote>${c.join('<br>')}</blockquote>`); }
    else if (l.trim()) { const c = []; while (i < L.length && L[i].trim() && !/^(#|\s*```|\s*>|\s*[-*+]\s)/.test(L[i])) c.push(inl(L[i++])); out.push(`<p>${c.length ? c.join(' ') : inl(L[i++])}</p>`); }
    else i++;
  }
  return out.join('');
}

/* ---------- measuring the laid out page ---------- */
let probe;
const ascents = new Map();
const ascent = (f, size) => { probe ||= document.createElement('canvas').getContext('2d'); if (!ascents.has(f)) { probe.font = `100px "${f}"`; ascents.set(f, probe.measureText('x').fontBoundingBoxAscent / 100); } return ascents.get(f) * size; };
const spaceWidth = (f, st, size) => { probe.font = `${st.includes('I') ? 'italic ' : ''}${st[0] === 'B' ? 700 : 400} 100px "${f}"`; return probe.measureText(' ').width * size / 100; };
function rgba(c) { const m = c.match(/[\d.]+/g)?.map(Number); return m && (m.length < 4 || m[3] > .02) ? { r: m[0] / 255, g: m[1] / 255, b: m[2] / 255, a: m[3] ?? 1 } : null; }
const roman = n => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((s, [v, t]) => { while (n >= v) { s += t; n -= v; } return s; }, '');
const alpha = n => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + (n - 1) % 26) + s; return s; };
const number = (n, st) => /lower-(alpha|latin)/.test(st) ? alpha(n) : /upper-(alpha|latin)/.test(st) ? alpha(n).toUpperCase() : st === 'lower-roman' ? roman(n) : st === 'upper-roman' ? roman(n).toUpperCase() : String(n);

function measure(root) {
  const O = root.getBoundingClientRect(), ops = [], count = {};
  const step = cs => { const p = (v, f) => { if (v && v !== 'none') for (const m of v.matchAll(/([\w-]+)\s+(-?\d+)/g)) f(m[1], +m[2]); }; p(cs.counterReset, (n, v) => { count[n] = v; }); p(cs.counterSet, (n, v) => { count[n] = v; }); p(cs.counterIncrement, (n, v) => { count[n] = (count[n] || 0) + v; }); };
  const style = cs => { const f = cs.fontFamily.split(',').map(x => faceOf[x.trim().replace(/^["']|["']$/g, '').toLowerCase()]).find(Boolean) || 'Carlito', b = +cs.fontWeight >= 600, i = cs.fontStyle !== 'normal'; return { f, st: (b ? 'B' : '') + (i ? 'I' : '') || 'R', size: parseFloat(cs.fontSize), c: rgba(cs.color) || { r: 0, g: 0, b: 0, a: 1 } }; };
  const text = (s, r, y) => ({ k: 't', s: y.up ? s.toLocaleUpperCase('tr') : s, x: r.left - O.left, y: r.top - O.top, w: r.width, h: r.height, ...y });
  const walk = (el, deco) => {
    const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const r = el.getBoundingClientRect(), x = r.left - O.left, y = r.top - O.top; step(cs);
    if (el !== root && r.width && r.height) {
      const bg = rgba(cs.backgroundColor); if (bg) ops.push({ k: 'r', x, y, w: r.width, h: r.height, c: bg });
      for (const [s, f] of [['Top', w => [x, y, r.width, w]], ['Bottom', w => [x, y + r.height - w, r.width, w]], ['Left', w => [x, y, w, r.height]], ['Right', w => [x + r.width - w, y, w, r.height]]]) {
        const w = parseFloat(cs[`border${s}Width`]), c = rgba(cs[`border${s}Color`]);
        if (w > 0 && c && !['none', 'hidden'].includes(cs[`border${s}Style`])) { const b = f(w); ops.push({ k: 'r', x: b[0], y: b[1], w: b[2], h: b[3], c, line: s === 'Top' || s === 'Bottom' }); }
      }
    }
    if (el.localName === 'tr' && r.height < 260) ops.push({ k: 'k', x, y, w: r.width, h: r.height }); // keep a table row on one page
    if (el.localName === 'img') { if (r.width > 1 && r.height > 1) ops.push({ k: 'i', x, y, w: r.width, h: r.height, el }); return; }
    const d = cs.textDecorationLine || ''; deco = { u: deco.u || d.includes('underline'), l: deco.l || d.includes('line-through') };
    const st = { ...style(cs), ...deco, up: cs.textTransform === 'uppercase' };
    const bf = getComputedStyle(el, '::before'); step(bf);
    if (bf.content && !['none', 'normal'].includes(bf.content)) {
      let s = ''; for (const m of bf.content.matchAll(/"((?:[^"\\]|\\.)*)"|counters?\(([^)]*)\)/g)) { if (m[2] !== undefined) { const a = m[2].split(',').map(v => v.trim()); s += number(count[a[0]] || 0, a[a.length - 1] === a[0] ? 'decimal' : a[a.length - 1]); } else s += m[1].replace(/\\([0-9a-f]{1,6})\s?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/\\(.)/g, '$1'); }
      s = s.replace(/[\uf000-\uf0ff]/g, '•').trim();
      if (s) { const rg = document.createRange(); rg.selectNodeContents(el); const q = [...rg.getClientRects()].find(v => v.width > .5) || { top: r.top, height: st.size * 1.2 }, left = r.left + parseFloat(cs.paddingLeft) + parseFloat(cs.textIndent || 0) + (parseFloat(bf.marginLeft) || 0); ops.push(text(s, { left, top: q.top, width: 1, height: q.height }, { ...st, u: false, l: false })); }
    }
    for (const n of el.childNodes) {
      if (n.nodeType === 1) walk(n, deco);
      else if (n.nodeType === 3 && /\S/.test(n.data)) {
        const g = document.createRange(); let last = null;
        const add = (s, q) => {
          if (last && Math.abs(last.y - (q.top - O.top)) < 1) { const gap = q.left - O.left - last.x - last.w, sp = spaceWidth(st.f, st.st, st.size); if (Math.abs(gap - sp) < .5) { last.s += ' ' + (st.up ? s.toLocaleUpperCase('tr') : s); last.w = q.right - O.left - last.x; return; } }
          ops.push(last = text(s, q, st));
        };
        for (const m of n.data.matchAll(/\S+/g)) {
          g.setStart(n, m.index); g.setEnd(n, m.index + m[0].length); const q = g.getClientRects();
          if (q.length === 1) add(m[0], q[0]);
          else { let run = '', at = null; for (let i = 0; i < m[0].length; i++) { g.setStart(n, m.index + i); g.setEnd(n, m.index + i + 1); const c = g.getClientRects()[0]; if (!c) { run += m[0][i]; continue; } if (at && Math.abs(c.top - at.top) > 2) { add(run, at); run = ''; at = null; } at = at ? { left: at.left, top: at.top, height: at.height, right: c.right, width: c.right - at.left } : c; run += m[0][i]; } if (at) add(run, at); }
        }
      }
    }
  };
  ascent('Carlito', 1); walk(root, {});
  return ops;
}

/* ---------- splitting into pages and writing them ---------- */
async function layout(p, out, texts) {
  const ops = measure(p.el), room = p.h - p.top - p.bottom, solid = ops.filter(o => o.k !== 'r').sort((a, b) => a.y - b.y);
  let end = 0; for (const o of ops) end = Math.max(end, o.y + o.h);
  if (!solid.length && texts.length) return;
  let from = p.shift ? 0 : Math.min(p.top, ...solid.map(o => o.y)), first = !p.shift;
  while (true) {
    let to = from + room;
    if (to < end - 1) { // never cut through a line of text or a picture
      for (let again = true; again;) { again = false; for (const o of solid) { if (o.y >= to) break; if (o.y + o.h > to + 1 && o.y > from + 1) { to = o.y; again = true; break; } } }
      if (to <= from + 5) to = from + room;
    } else to = end + 1;
    const here = ops.filter(o => o.k === 'r' ? o.y < to - .5 && o.y + o.h > from + .5 : o.y >= from - (first ? 1e4 : 1) && o.y < to - .5);
    out.page(p.w, p.h, here, from - p.top, from - (first ? p.top : 0), to);
    texts.push(here.filter(o => o.k === 't').map(o => o.s).join(' '));
    await out.settle(); from = to; first = false;
    if (from >= end - 1) break;
    if (texts.length % 10 === 0) await pause();
  }
}
async function writer(P, fontkit, bytes) {
  const doc = await P.PDFDocument.create(); doc.registerFontkit(fontkit);
  const fonts = {}, sets = {}, pics = new Map(); let todo = [];
  // Whole fonts are embedded: the library's subsetting drops letters.
  const need = async k => { if (!fonts[k]) { fonts[k] = await doc.embedFont(bytes[k]); sets[k] = new Set(fonts[k].getCharacterSet()); } };
  const picture = async el => { if (!pics.has(el.src)) { const c = document.createElement('canvas'), k = Math.min(1, 1800 / el.naturalWidth); c.width = Math.max(1, el.naturalWidth * k); c.height = Math.max(1, el.naturalHeight * k); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(el, 0, 0, c.width, c.height); pics.set(el.src, await doc.embedJpg(c.toDataURL('image/jpeg', .88))); c.width = 0; } return pics.get(el.src); };
  return {
    page(w, h, ops, dy, top, bottom) { todo.push({ w, h, ops, dy, top, bottom }); },
    async settle() {
      for (const { w, h, ops, dy, top, bottom } of todo) {
        const pg = doc.addPage([w * .75, h * .75]), Y = y => (h - (y - dy)) * .75;
        for (const o of ops) {
          if (o.k === 'r') { const a = Math.max(o.y, top), b = Math.min(o.y + o.h, bottom); if (b > a) pg.drawRectangle({ x: o.x * .75, y: Y(b), width: o.w * .75, height: (b - a) * .75, color: P.rgb(o.c.r, o.c.g, o.c.b), opacity: o.c.a }); }
          else if (o.k === 'i') pg.drawImage(await picture(o.el), { x: o.x * .75, y: Y(o.y + o.h), width: o.w * .75, height: o.h * .75 });
          else if (o.k === 't') {
            const k = o.f + o.st; await need(k); const base = o.y + ascent(o.f, o.size), col = P.rgb(o.c.r, o.c.g, o.c.b);
            if ([...o.s].every(c => sets[k].has(c.codePointAt(0)))) pg.drawText(o.s, { x: o.x * .75, y: Y(base), size: o.size * .75, font: fonts[k], color: col });
            else { // letters these fonts lack (Arabic, Chinese, emoji): draw with the iPad's own fonts
              const c = document.createElement('canvas'), x = c.getContext('2d'), f = `${o.st.includes('I') ? 'italic ' : ''}${o.st[0] === 'B' ? 700 : 400} ${o.size * 3}px "${o.f}", system-ui, sans-serif`; x.font = f;
              c.width = Math.ceil(x.measureText(o.s).width) + 12; c.height = Math.ceil(o.size * 4.8); x.font = f; x.fillStyle = `rgb(${o.c.r * 255},${o.c.g * 255},${o.c.b * 255})`; x.fillText(o.s, 0, o.size * 3.4);
              const im = await doc.embedPng(c.toDataURL('image/png')); pg.drawImage(im, { x: o.x * .75, y: Y(base + c.height / 3 - o.size * 3.4 / 3), width: c.width / 4, height: c.height / 4 });
            }
            if (o.u || o.l) for (const v of [o.u && .12, o.l && -.28]) if (v) pg.drawRectangle({ x: o.x * .75, y: Y(base + o.size * v + o.size * .06), width: o.w * .75, height: Math.max(.5, o.size * .045), color: col });
          }
        }
      }
      todo = [];
    },
    save: () => doc.save(),
  };
}

async function slidesToPdf(buf, progress) {
  const [m, { JSZip }, P, bytes] = await Promise.all([slides(), libs(), pdfLib(), fontBytes()]);
  const z = await JSZip.loadAsync(buf), rel = z.file('ppt/_rels/presentation.xml.rels'), main = z.file('ppt/presentation.xml');
  if (!rel || !main) throw new Error('This is not a PowerPoint file, or it is password protected.');
  const parse = async f => new DOMParser().parseFromString(await f.async('string'), 'application/xml');
  const map = new Map([...(await parse(rel)).getElementsByTagName('Relationship')].map(r => [r.getAttribute('Id'), r.getAttribute('Target').replace(/^\/?(ppt\/)?/, 'ppt/')]));
  const order = [...(await parse(main)).getElementsByTagNameNS('*', 'sldId')].map(s => map.get(s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')));
  const fonts = FACES.flatMap(f => STYLES.map(s => ({ name: f + { R: '', I: ' Italic', B: ' Bold', BI: ' Bold Italic' }[s], data: new Uint8Array(bytes[f + s]) })));
  fonts.unshift(fonts.splice(8, 1)[0]); // Carlito first: it is used for unknown fonts
  const fontMapping = Object.fromEntries(Object.entries(ALIAS).flatMap(([f, l]) => l.map(n => [n, f])));
  const doc = await P.PDFDocument.create(), texts = [], src = new Uint8Array(buf);
  for (let i = 0; i < order.length; i += 4) {
    progress(i / order.length); await pause();
    const r = await m.convertPptxToPng(src, { slides: [1, 2, 3, 4].map(k => i + k).filter(k => k <= order.length), width: 1800, fonts, fontMapping });
    for (const s of r.slides) {
      const im = await createImageBitmap(new Blob([s.png], { type: 'image/png' })), c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0); im.close();
      const jpg = await doc.embedJpg(c.toDataURL('image/jpeg', .9)), h = 720 * c.height / c.width; c.width = 0;
      doc.addPage([720, h]).drawImage(jpg, { x: 0, y: 0, width: 720, height: h });
    }
  }
  for (const p of order) { const f = z.file(p), d = f && await parse(f); texts.push(d ? [...d.getElementsByTagNameNS('*', 'p')].map(e => [...e.getElementsByTagNameNS('*', 't')].map(t => t.textContent).join('')).filter(Boolean).join(' ') : ''); }
  if (!doc.getPageCount()) throw new Error('This presentation has no slides.');
  return { bytes: await doc.save(), texts: texts.slice(0, doc.getPageCount()), marks: [], note: '' };
}
