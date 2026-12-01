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
