// Text documents and study sets: full-screen views stored directly on the library item.
import * as db from './db.js';
import { icon } from './icons.js';
import { esc, el, sheet, deliver, toast, pick } from './ui.js';

const STEPS = [0, 1, 3, 7, 16, 35, 90]; // days until a card returns, longer after each correct answer

let done, flushText = null;
export const initExtras = f => { done = f; };
const patch = async (id, v) => { const d = await db.get('items', id); if (d) await db.put('items', { ...d, ...v, modified: Date.now() }); };
function screen(d, tools, body) {
  const n = el(`<div class="screen"><header><button data-q="home" aria-label="Home">${icon('home', 22)}</button>${tools}<b>${esc(d.name)}</b><button data-q="out" aria-label="Export">${icon('share', 24, 1.6)}</button></header><main>${body}</main></div>`);
  document.body.append(n);
  return n;
}
addEventListener('pagehide', () => flushText?.());
document.addEventListener('visibilitychange', () => { if (document.hidden) flushText?.(); });

const OK = new Set(['P', 'DIV', 'BR', 'H1', 'H2', 'B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'SPAN', 'BLOCKQUOTE']);
function clean(html) { // keep formatting only: no scripts, links or attributes
  const t = new DOMParser().parseFromString(html || '', 'text/html').body;
  for (const n of [...t.querySelectorAll('*')]) OK.has(n.tagName) ? [...n.attributes].forEach(a => n.removeAttribute(a.name)) : n.remove();
  return t.innerHTML;
}
export function openText(d) {
  const b = (c, l, t) => `<button data-cmd="${c}" aria-label="${l}">${t}</button>`;
  const n = screen(d, `<div class="fmt">${b('h1', 'Title', 'H1')}${b('h2', 'Heading', 'H2')}${b('p', 'Body', 'Aa')}${b('bold', 'Bold', '<b>B</b>')}${b('italic', 'Italic', '<em>I</em>')}${b('underline', 'Underline', '<u>U</u>')}${b('insertUnorderedList', 'List', icon('list', 22))}</div>`,
    `<article contenteditable="true" lang="${d.lang || 'en'}" aria-label="Document text">${clean(d.html)}</article>`);
  const a = n.querySelector('article'); let t, last = a.innerHTML;
  const save = async () => { clearTimeout(t); if (a.innerHTML === last) return; last = a.innerHTML; await patch(d.id, { html: clean(last) }); };
  flushText = save;
  document.execCommand('defaultParagraphSeparator', false, 'p');
  a.oninput = () => { clearTimeout(t); t = setTimeout(save, 400); };
  a.onpaste = e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); };
  n.addEventListener('pointerdown', e => { if (e.target.closest('[data-cmd]')) e.preventDefault(); }); // keep the text selection
  n.onclick = async e => {
    const k = e.target.closest('button')?.dataset; if (!k) return;
    if (k.cmd) { a.focus(); /^(h1|h2|p)$/.test(k.cmd) ? document.execCommand('formatBlock', false, k.cmd) : document.execCommand(k.cmd); }
    if (k.q === 'home') { await save(); flushText = null; n.remove(); done(); }
    if (k.q === 'out') deliver(new Blob([a.innerText], { type: 'text/plain' }), d.name + '.txt');
  };
  if (!d.html) a.focus();
}

export function openStudy(d) {
  let cards = d.cards || [], run = null;
  const n = screen(d, `<button class="add" data-q="add">${icon('plus', 18)}Card</button><button class="add" data-q="load">${icon('import', 18)}Import</button><button class="add go" data-q="study">${icon('play', 14)}Study</button>`, '');
  const m = n.querySelector('main'), save = () => patch(d.id, { cards });
  const draw = () => {
    const due = cards.filter(c => !(c.due > Date.now()));
    n.querySelector('.go').hidden = !cards.length || !!run; n.querySelector('.go').innerHTML = icon('play', 14) + (due.length ? `Study ${due.length} due` : 'Study all');
    if (run) {
      const c = run.q[0];
      m.innerHTML = c ? `<div class="study"><p>${run.q.length} left</p><button class="flash" data-q="flip"><small>${run.back ? 'Answer' : 'Question'}</small>${esc(run.back ? c.a : c.q)}</button>${run.back ? '<div class="rate"><button data-q="again">Again</button><button data-q="know">I knew it</button></div>' : '<p>Tap the card to see the answer</p>'}</div>`
        : `<div class="study"><p style="font-size:24px;color:#fff">Done for now</p><p>${next()}</p><button class="big" data-q="end">Back to cards</button></div>`;
    } else m.innerHTML = cards.length ? `<div class="cards">${cards.map((c, i) => `<div><button data-ed="${i}"><b>${esc(c.q)}</b><span>${esc(c.a)}</span></button><button class="danger" data-rm="${i}" aria-label="Delete card">${icon('trash', 20)}</button></div>`).join('')}</div>` : '<div class="empty"><b>No cards yet</b>Tap Card to write a question and its answer.</div>';
  };
  const next = () => { const t = Math.min(...cards.map(c => c.due || 0)), dd = Math.ceil((t - Date.now()) / 864e5); return dd > 0 ? `The next cards are due in ${dd} ${dd === 1 ? 'day' : 'days'}.` : 'Some cards are still due.'; };
  const grade = async ok => { const c = run.q.shift(), box = ok ? Math.min((c.box || 0) + 1, STEPS.length - 1) : 0, v = { ...c, box, due: ok ? Date.now() + STEPS[box] * 864e5 - 36e5 * 4 : Date.now() }; cards = cards.map(x => x === c ? v : x); if (!ok) run.q.push(v); run.back = false; await save(); };
  const load = async () => {
    const [f] = await pick('.csv,.tsv,.txt'); if (!f) return;
    const l = (await f.text()).split(/\r?\n/).map(x => { const s = x.includes('\t') ? '\t' : x.includes(';') ? ';' : ',', k = x.indexOf(s); return k < 0 ? null : { q: x.slice(0, k).replace(/^"|"$/g, '').trim(), a: x.slice(k + 1).replace(/^"|"$/g, '').trim() }; }).filter(c => c?.q && c.a);
    if (!l.length) return toast('No cards found. Each line needs a question, a comma or tab, and an answer.');
    cards = [...cards, ...l]; await save(); draw(); toast(`${l.length} cards added`);
  };
  const edit = async i => {
    const c = cards[i] || { q: '', a: '' };
    const f = await sheet(cards[i] ? 'Edit Card' : 'New Card', `<h4>Question</h4><textarea name="q" rows="3">${esc(c.q)}</textarea><h4>Answer</h4><textarea name="a" rows="3">${esc(c.a)}</textarea>`, { ok: 'Save' });
    if (!f) return; const v = { q: f.elements.q.value.trim(), a: f.elements.a.value.trim() };
    if (!v.q || !v.a) return toast('A card needs a question and an answer.');
    cards = i === undefined ? [...cards, v] : cards.map((x, j) => j === i ? { ...x, ...v } : x); await save(); draw();
  };
  n.onclick = async e => {
    const k = e.target.closest('button')?.dataset; if (!k) return;
    if (k.ed) return edit(+k.ed);
    if (k.rm) { cards = cards.filter((_, j) => j !== +k.rm); await save(); return draw(); }
    if (k.q === 'home') { if (run) { run = null; return draw(); } n.remove(); return done(); }
    if (k.q === 'add') return edit();
    if (k.q === 'load') return load();
    if (k.q === 'study') { const due = cards.filter(c => !(c.due > Date.now())); run = { q: [...(due.length ? due : cards)].sort(() => Math.random() - .5), back: false }; }
    if (k.q === 'flip') run.back = !run.back;
    if (k.q === 'know') await grade(true);
    if (k.q === 'again') await grade(false);
    if (k.q === 'end') run = null;
    if (k.q === 'out') return deliver(new Blob([cards.map(c => `${c.q}\t${c.a}`).join('\n')], { type: 'text/plain' }), d.name + '.txt');
    draw();
  };
  draw();
}
