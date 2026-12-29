// IndexedDB: items (folders + documents), pages, files (blobs), kv (settings)
let dbp;
const open = () => dbp ||= new Promise((ok, no) => {
  const r = indexedDB.open('notes', 1);
  r.onupgradeneeded = () => {
    const d = r.result;
    d.createObjectStore('items', { keyPath: 'id' });
    d.createObjectStore('pages', { keyPath: 'id' }).createIndex('doc', 'doc');
    d.createObjectStore('files', { keyPath: 'id' });
    d.createObjectStore('kv');
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const read = async (s, f) => req(f((await open()).transaction(s).objectStore(s)));

// Resolves only once the transaction is committed, so "saved" really means saved.
const write = async (s, f) => {
  const t = (await open()).transaction(s, 'readwrite');
  const done = new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); });
  f(t.objectStore(s));
  return done;
};

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
export const get = (s, k) => read(s, o => o.get(k));
export const all = s => read(s, o => o.getAll());
export const keys = s => read(s, o => o.getAllKeys());
export const put = (s, v, k) => write(s, o => k === undefined ? o.put(v) : o.put(v, k));
export const putMany = (s, vs) => write(s, o => vs.forEach(v => o.put(v)));
export const delMany = (s, ks) => write(s, o => ks.forEach(k => o.delete(k)));
export const pagesOf = async doc => (await read('pages', o => o.index('doc').getAll(doc))).sort((a, b) => a.ord - b.ord);

export async function addFile(blob, name = '') {
  // Stored as bytes: more reliable than Blob handles in Safari.
  const f = { id: uid(), name, type: blob.type, data: await blob.arrayBuffer() };
  await put('files', f);
  return f.id;
}
export const fileBlob = async id => { const f = await get('files', id); return f && new Blob([f.data], { type: f.type }); };

const filesIn = pages => {
  const s = new Set();
  for (const p of pages) { if (p.pdf) s.add(p.pdf.file); for (const o of p.objs) if (o.file) s.add(o.file); }
  return s;
};
export async function destroyDocs(docs) {
  const ids = new Set(docs.map(d => d.id));
  const pages = await all('pages');
  const mine = pages.filter(p => ids.has(p.doc));
  const files = filesIn(mine);
  docs.forEach(d => (d.audio || []).forEach(a => files.add(a.file)));
  for (const f of filesIn(pages.filter(p => !ids.has(p.doc)))) files.delete(f);
  for (const it of await all('items')) if (!ids.has(it.id)) (it.audio || []).forEach(a => files.delete(a.file));
  await delMany('items', [...ids]);
  await delMany('pages', mine.map(p => p.id));
  await delMany('files', [...files]);
}

// Backup file: magic, header length, JSON header, then the raw file bytes.
const MAGIC = 'NOTESBK1';
export async function backup() {
  const head = { items: (await all('items')).map(i => i.thumb ? { ...i, thumb: [...new Uint8Array(i.thumb)] } : i), pages: await all('pages'), files: [], kv: {} };
  for (const k of ['prefs', 'tools', 'templates']) head.kv[k] = await get('kv', k);
  const parts = [];
  for (const id of await keys('files')) {
    const f = await get('files', id);
    head.files.push({ id, name: f.name, type: f.type, size: f.data.byteLength });
    parts.push(new Blob([f.data]));
  }
  const json = new TextEncoder().encode(JSON.stringify(head));
  return new Blob([MAGIC, new Uint32Array([json.length]), json, ...parts], { type: 'application/octet-stream' });
}
export async function restore(blob) {
  if (await blob.slice(0, 8).text() !== MAGIC) throw new Error('This is not a backup file.');
  const len = new Uint32Array(await blob.slice(8, 12).arrayBuffer())[0];
  const head = JSON.parse(await blob.slice(12, 12 + len).text());
  let at = 12 + len;
  if (blob.size !== at + head.files.reduce((a, f) => a + f.size, 0)) throw new Error('The backup file is incomplete.');
  for (const f of head.files) {
    await put('files', { id: f.id, name: f.name, type: f.type, data: await blob.slice(at, at + f.size).arrayBuffer() });
    at += f.size;
  }
  await putMany('pages', head.pages);
  await putMany('items', head.items.map(i => i.thumb ? { ...i, thumb: new Uint8Array(i.thumb).buffer } : i));
  for (const [k, v] of Object.entries(head.kv || {})) if (v !== undefined) await put('kv', v, k);
  return head.items.length;
}
