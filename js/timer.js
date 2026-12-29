// Countdown and stopwatch that float over the page. Works from clock time, so it stays right after the iPad sleeps.
import { icon } from './icons.js';
import { el, menu, toast } from './ui.js';
let box, t = null, tick;
const show = ms => { const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${h ? h + ':' : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`; };
const passed = () => t.sum + (t.at ? Date.now() - t.at : 0);
let sound;
function beep() { try { for (let i = 0; i < 3; i++) { const o = sound.createOscillator(), g = sound.createGain(), a = sound.currentTime + i * .45; o.frequency.value = 880; g.gain.setValueAtTime(.25, a); g.gain.exponentialRampToValueAtTime(.001, a + .4); o.connect(g).connect(sound.destination); o.start(a); o.stop(a + .4); } } catch { /* sound is optional */ } }
function draw() {
  if (!t) return;
  const p = passed(), left = t.len ? t.len - p : p;
  if (t.len && left <= 0) { stop(); beep(); toast('Time is up'); return; }
  box.querySelector('b').textContent = t.len ? show(left) : show(p - 999);
}
export function stop() { clearInterval(tick); t = null; box?.remove(); box = null; }
function start(stage, min) {
  stop(); sound ||= new (window.AudioContext || window.webkitAudioContext)(); sound.resume?.();
  t = { len: min * 60000, sum: 0, at: Date.now() };
  box = el(`<div class="clock"><button data-c="pause" aria-label="Pause or continue">${icon('pause', 16)}</button><b></b><button data-c="stop" aria-label="Close timer">${icon('x', 13, 2.4)}</button></div>`);
  box.onclick = e => { const c = e.target.closest('button')?.dataset.c; if (c === 'stop') stop(); if (c === 'pause') { t.at ? (t.sum = passed(), t.at = 0) : t.at = Date.now(); box.querySelector('[data-c=pause]').innerHTML = icon(t.at ? 'pause' : 'play', 16); } };
  stage.append(box); draw(); tick = setInterval(draw, 250);
}
export const timerMenu = (anchor, stage) => menu(anchor, [{ label: 'Stopwatch', icon: 'clock', fn: () => start(stage, 0) }, '-', ...[5, 10, 15, 25, 45, 60, 90].map(m => ({ label: `${m} minutes`, fn: () => start(stage, m) }))]);
