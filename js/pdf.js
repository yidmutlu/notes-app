// PDF.js is large, so it is loaded the first time a PDF is needed.
let lib;
const base = new URL('../vendor/', import.meta.url).href;
export async function loadPdf(data) {
  lib ||= import('../vendor/pdf.min.mjs').then(m => { m.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs'; return m; });
  const m = await lib;
  return m.getDocument({ data, cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/', wasmUrl: base + 'wasm/' }).promise;
}
// Renders the full page at `width` pixels, or only `region` {x,y,w,h} given in those pixels.
export function renderPdf(page, canvas, width, region, onTask) {
  const scale = width / page.getViewport({ scale: 1 }).width;
  const viewport = page.getViewport({ scale, offsetX: -(region?.x || 0), offsetY: -(region?.y || 0) });
  canvas.width = Math.round(region ? region.w : viewport.width);
  canvas.height = Math.round(region ? region.h : viewport.height);
  const task = page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport });
  onTask?.(task);
  return task.promise;
}
let writer;
export const pdfLib = () => writer ||= window.PDFLib ? Promise.resolve(window.PDFLib) : new Promise((ok, no) => {
  const s = document.createElement('script'); s.src = base + 'pdf-lib.min.js';
  s.onload = () => ok(window.PDFLib); s.onerror = () => { writer = null; no(new Error('A part of the app is missing. Open it once while online.')); }; document.head.append(s);
});
