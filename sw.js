// Change VERSION whenever any file changes; the iPad then downloads the new copy.
const VERSION = 'v2';
const FILES = [
"./",
"app.css",
"icons/icon-180.png",
"icons/icon-192.png",
"icons/icon-512.png",
"index.html",
"js/db.js",
"js/editor.js",
"js/extras.js",
"js/icons.js",
"js/ink.js",
"js/library.js",
"js/main.js",
"js/pdf.js",
"js/ui.js",
"manifest.webmanifest",
"vendor/figtree-latin-ext-wght-normal.woff2",
"vendor/figtree-latin-wght-normal.woff2",
"vendor/inter-latin-ext-wght-normal.woff2",
"vendor/inter-latin-wght-normal.woff2",
"vendor/pdf-lib.min.js",
"vendor/pdf.min.mjs",
"vendor/pdf.worker.min.mjs",
"vendor/standard_fonts/FoxitDingbats.pfb",
"vendor/standard_fonts/FoxitFixed.pfb",
"vendor/standard_fonts/FoxitFixedBold.pfb",
"vendor/standard_fonts/FoxitFixedBoldItalic.pfb",
"vendor/standard_fonts/FoxitFixedItalic.pfb",
"vendor/standard_fonts/FoxitSerif.pfb",
"vendor/standard_fonts/FoxitSerifBold.pfb",
"vendor/standard_fonts/FoxitSerifBoldItalic.pfb",
"vendor/standard_fonts/FoxitSerifItalic.pfb",
"vendor/standard_fonts/FoxitSymbol.pfb",
"vendor/standard_fonts/LiberationSans-Bold.ttf",
"vendor/standard_fonts/LiberationSans-BoldItalic.ttf",
"vendor/standard_fonts/LiberationSans-Italic.ttf",
"vendor/standard_fonts/LiberationSans-Regular.ttf",
"vendor/wasm/jbig2.wasm",
"vendor/wasm/jbig2_nowasm_fallback.js",
"vendor/wasm/openjpeg.wasm",
"vendor/wasm/openjpeg_nowasm_fallback.js",
"vendor/wasm/qcms_bg.wasm",
"vendor/wasm/quickjs-eval.js",
"vendor/wasm/quickjs-eval.wasm"
];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n !== VERSION).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
    return r;
  })));
});
