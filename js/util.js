export const $ = (sel, root = document) => root.querySelector(sel);

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) el.append(c);
  return el;
}

export function randomId(len = 8) {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  const buf = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(buf, (b) => chars[b % chars.length]).join('');
}

const FIG = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };
/** Notazione con figurine: "Nf3" -> "♘f3" (evita le lettere inglesi). */
export const fig = (san) => (san || '').replace(/[KQRBN]/g, (c) => FIG[c]);

export const colorName = (c) => (c === 'w' ? 'Bianco' : 'Nero');
export const other = (c) => (c === 'w' ? 'b' : 'w');

export function formatClock(ms) {
  ms = Math.max(0, ms);
  const total = ms < 10000 ? ms / 1000 : Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  if (ms < 10000) return `0:${s.toFixed(1).padStart(4, '0')}`;
  return `${m}:${String(Math.floor(s)).padStart(2, '0')}`;
}

export function resultText(result, names) {
  if (!result) return '';
  if (!result.winner) return `Patta — ${result.reason}`;
  const n = names?.[result.winner];
  const showName = n && n !== colorName(result.winner);
  return `Vince il ${colorName(result.winner)}${showName ? ` (${n})` : ''} — ${result.reason}`;
}

export function resultTag(result) {
  if (!result) return '*';
  if (!result.winner) return '1/2-1/2';
  return result.winner === 'w' ? '1-0' : '0-1';
}

export async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', {}, text);
    document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  if (btn) {
    const old = btn.textContent;
    btn.textContent = 'Copiato ✓';
    setTimeout(() => (btn.textContent = old), 1500);
  }
}

// ---------------- materiale e pezzi catturati ----------------
const START = { q: 1, r: 2, b: 2, n: 2, p: 8 };
export const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Pezzi catturati da ciascun colore e differenza di materiale (positiva = Bianco avanti). */
export function capturedInfo(chess) {
  const count = { w: { q: 0, r: 0, b: 0, n: 0, p: 0 }, b: { q: 0, r: 0, b: 0, n: 0, p: 0 } };
  let mat = 0;
  for (const row of chess.board()) {
    for (const p of row) {
      if (!p || p.type === 'k') continue;
      count[p.color][p.type]++;
      mat += (p.color === 'w' ? 1 : -1) * PIECE_VALUE[p.type];
    }
  }
  const took = { w: [], b: [] };
  for (const c of ['w', 'b']) {
    for (const t of Object.keys(START)) {
      const missing = Math.max(0, START[t] - count[c][t]);
      for (let i = 0; i < missing; i++) took[c === 'w' ? 'b' : 'w'].push(t);
    }
  }
  return { took, diff: mat };
}

/** Riempie l'elemento con le immagini dei pezzi catturati dal colore `color`. */
export function renderCaptured(el, color, info) {
  el.replaceChildren();
  const opp = color === 'w' ? 'b' : 'w';
  let prev = null;
  for (const t of info.took[color]) {
    if (prev && prev !== t) el.append(h('span', { class: 'gap' }));
    el.append(h('img', { src: `vendor/pieces/${opp}${t.toUpperCase()}.svg`, alt: '' }));
    prev = t;
  }
  const adv = color === 'w' ? info.diff : -info.diff;
  if (adv > 0) el.append(h('span', { class: 'adv' }, `+${adv}`));
}

export const initial = (name) => (name || '?').trim().charAt(0).toUpperCase() || '?';

// ---------------- suoni (generati, nessun file) ----------------
let audio = null;
export function playSound(kind = 'move') {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const t = audio.currentTime;
    const tones = { move: [[330, 0]], capture: [[220, 0], [160, 0.04]], check: [[520, 0], [660, 0.07]], end: [[392, 0], [523, 0.12], [659, 0.24]] }[kind] || [[330, 0]];
    for (const [f, d] of tones) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(f, t + d);
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.22, t + d + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + (kind === 'end' ? 0.3 : 0.11));
      o.connect(g).connect(audio.destination);
      o.start(t + d);
      o.stop(t + d + 0.35);
    }
  } catch { /* audio non disponibile */ }
}
