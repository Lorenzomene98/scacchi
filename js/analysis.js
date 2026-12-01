// Analisi post-partita: valuta ogni posizione con Stockfish e classifica le mosse.
import { Chess } from '../vendor/chess.js';
import { Board } from './board.js';
import { Engine } from './engine.js';
import { store } from './storage.js';
import { $, h, fig } from './util.js';

const MATE = 10000;
const LABELS = {
  best: { text: 'Mossa migliore', tag: '!', cls: 'c-best' },
  good: { text: 'Buona mossa', tag: '', cls: '' },
  inaccuracy: { text: 'Imprecisione', tag: '?!', cls: 'c-inaccuracy' },
  mistake: { text: 'Errore', tag: '?', cls: 'c-mistake' },
  blunder: { text: 'Errore grave', tag: '??', cls: 'c-blunder' },
};

/** Probabilità di vittoria (0-100) per il Bianco, data la valutazione in centesimi. */
export const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);

/** Valore numerico (centesimi, punto di vista del Bianco) di una valutazione. */
const value = (ev) => (ev.mate != null ? Math.sign(ev.mate || ev.mateSign) * (MATE - Math.abs(ev.mate) * 10) : ev.cp);

export function evalText(ev) {
  if (!ev) return '';
  if (ev.mate != null) {
    if (ev.mate === 0) return ev.mateSign > 0 ? '1-0' : '0-1';
    return (ev.mate > 0 ? '+' : '-') + 'M' + Math.abs(ev.mate);
  }
  const p = ev.cp / 100;
  return (p > 0 ? '+' : '') + p.toFixed(1);
}

function uciToMove(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

function pvToSan(fen, pv, max = 8) {
  const c = new Chess(fen);
  const out = [];
  for (const u of pv.slice(0, max)) {
    try { out.push(c.move(uciToMove(u))); } catch { break; }
  }
  return out;
}

function formatLine(moves) {
  return moves.map((m, i) => {
    const num = m.color === 'w' ? `${m.before.split(' ')[5]}. ` : i === 0 ? `${m.before.split(' ')[5]}… ` : '';
    return num + fig(m.san);
  }).join(' ');
}

/** Costruisce la partita (posizioni e mosse) da un PGN. */
export function parseGame(pgn) {
  const c = new Chess();
  c.loadPgn(pgn);
  const moves = c.history({ verbose: true });
  const startFen = moves.length ? moves[0].before : c.fen();
  const fens = [startFen, ...moves.map((m) => m.after)];
  const headers = c.getHeaders();
  return { moves, fens, headers };
}

/** Calcola classificazione e precisione dalle valutazioni disponibili. */
export function classify(moves, evals) {
  const out = [];
  const stats = { w: { acc: [], cpl: [], inaccuracy: 0, mistake: 0, blunder: 0 }, b: { acc: [], cpl: [], inaccuracy: 0, mistake: 0, blunder: 0 } };
  for (let i = 0; i < moves.length; i++) {
    const before = evals[i];
    const after = evals[i + 1];
    if (!before || !after) { out.push(null); continue; }
    const m = moves[i];
    const sign = m.color === 'w' ? 1 : -1;
    const vb = value(before);
    const va = value(after);
    const drop = Math.max(0, sign * (winPct(vb) - winPct(va)));
    const played = m.from + m.to + (m.promotion || '');
    let kind;
    if (before.best && played === before.best) kind = 'best';
    else if (drop >= 30) kind = 'blunder';
    else if (drop >= 20) kind = 'mistake';
    else if (drop >= 10) kind = 'inaccuracy';
    else kind = 'good';
    const acc = Math.min(100, Math.max(0, 103.1668 * Math.exp(-0.04354 * drop) - 3.1669));
    const clamp = (v) => Math.max(-1000, Math.min(1000, v));
    const cpl = Math.max(0, sign * (clamp(vb) - clamp(va)));
    const st = stats[m.color];
    st.acc.push(acc);
    st.cpl.push(cpl);
    if (st[kind] !== undefined) st[kind]++;
    out.push({ kind, drop, acc });
  }
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  for (const c of ['w', 'b']) {
    stats[c].accuracy = avg(stats[c].acc);
    stats[c].acpl = avg(stats[c].cpl);
  }
  return { perMove: out, stats };
}

export class AnalysisView {
  constructor(record) {
    this.record = record;
    this.game = parseGame(record.pgn);
    this.ply = this.game.moves.length;
    this.orientation = 'w';
    this.showAlt = false;
    this.evals = [];
    this.result = { perMove: [], stats: null };
    this.ac = new AbortController();
    this.board = new Board($('#an-board'));
    this.#bindUi();
    this.render();
    this.run(Number($('#an-depth').value));
  }

  destroy() {
    this.cancelled = true;
    this.ac.abort();
    this.board.destroy();
    this.engine?.terminate();
  }

  #bindUi() {
    const sig = { signal: this.ac.signal };
    document.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => {
      const n = this.game.moves.length;
      const to = { first: 0, prev: this.ply - 1, next: this.ply + 1, last: n }[b.dataset.nav];
      this.go(to);
    }, sig));
    $('#an-flip').addEventListener('click', () => { this.orientation = this.orientation === 'w' ? 'b' : 'w'; this.render(); }, sig);
    $('#an-rerun').addEventListener('click', () => this.run(Number($('#an-depth').value), true), sig);
    window.addEventListener('keydown', (e) => {
      if (e.target.closest('input, textarea, select')) return;
      if (e.key === 'ArrowLeft') { this.go(this.ply - 1); e.preventDefault(); }
      if (e.key === 'ArrowRight') { this.go(this.ply + 1); e.preventDefault(); }
      if (e.key === 'Home') this.go(0);
      if (e.key === 'End') this.go(this.game.moves.length);
    }, sig);
    $('#an-graph').addEventListener('click', (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      const n = this.game.moves.length;
      if (n) this.go(Math.round(((e.clientX - r.left) / r.width) * n));
    }, sig);
  }

  go(ply) {
    this.ply = Math.max(0, Math.min(this.game.moves.length, ply));
    this.showAlt = false;
    this.render();
  }

  async run(depth, force = false) {
    const key = `analysis.${this.record.id}.${depth}`;
    const cached = !force && store.get(key);
    const total = this.game.fens.length;
    const prog = $('#an-progress');
    const bar = prog.querySelector('.bar div');
    const text = $('#an-progress-text');
    $('#an-rerun').disabled = true;
    this.runId = (this.runId || 0) + 1;
    const myRun = this.runId;

    if (cached && cached.length === total) {
      this.evals = cached;
      this.#recompute();
      prog.hidden = true;
      $('#an-rerun').disabled = false;
      return;
    }

    this.evals = [];
    this.#recompute();
    prog.hidden = false;
    bar.style.width = '0%';
    text.textContent = 'Avvio di Stockfish…';
    try {
      this.engine?.terminate();
      this.engine = new Engine();
      await this.engine.init();
      for (let i = 0; i < total; i++) {
        if (this.cancelled || myRun !== this.runId) return;
        text.textContent = `Analisi in corso… posizione ${i + 1} di ${total}`;
        this.evals[i] = await this.#evaluate(this.game.fens[i], depth);
        bar.style.width = `${((i + 1) / total) * 100}%`;
        this.#recompute();
      }
      store.set(key, this.evals);
      prog.hidden = true;
    } catch (err) {
      console.error(err);
      text.textContent = 'Il motore di analisi non è riuscito a partire in questo browser.';
    } finally {
      if (myRun === this.runId) $('#an-rerun').disabled = false;
    }
  }

  async #evaluate(fen, depth) {
    const pos = new Chess(fen);
    const turn = pos.turn();
    if (pos.isCheckmate()) return { cp: null, mate: 0, mateSign: turn === 'w' ? -1 : 1, best: null, pv: [] };
    if (pos.isStalemate() || pos.isInsufficientMaterial()) return { cp: 0, mate: null, best: null, pv: [] };
    const r = await this.engine.analyse(fen, depth);
    const s = turn === 'w' ? 1 : -1; // converte nel punto di vista del Bianco
    return {
      cp: r.cp != null ? r.cp * s : null,
      mate: r.mate != null ? r.mate * s : null,
      mateSign: r.mate != null ? Math.sign(r.mate * s) : 0,
      best: r.best,
      pv: r.pv.slice(0, 10),
    };
  }

  #recompute() {
    this.result = classify(this.game.moves, this.evals);
    this.render();
  }

  // ---------------- disegno ----------------
  render() {
    const { moves, fens, headers } = this.game;
    const p = this.ply;
    const showAlt = this.showAlt && p > 0;
    const fenShown = showAlt ? fens[p - 1] : fens[p];
    const chess = new Chess(fenShown);
    let arrows = [];
    let lastMove = null;
    if (showAlt) {
      const m = moves[p - 1];
      arrows.push({ from: m.from, to: m.to, color: 'red' });
      const best = this.evals[p - 1]?.best;
      if (best) arrows.push({ from: best.slice(0, 2), to: best.slice(2, 4), color: 'green' });
    } else if (p > 0) {
      lastMove = { from: moves[p - 1].from, to: moves[p - 1].to };
    }
    this.board.set({ chess, orientation: this.orientation, interactive: null, lastMove, arrows });

    // giocatori
    const names = { w: headers.White || 'Bianco', b: headers.Black || 'Nero' };
    for (const [id, c] of [['#an-bottom', this.orientation], ['#an-top', this.orientation === 'w' ? 'b' : 'w']]) {
      $(id + ' .dot').className = 'dot ' + c;
      $(id + ' .pname').textContent = names[c];
    }

    this.#renderEvalBar(this.evals[showAlt ? p - 1 : p]);
    this.#renderSummary(names);
    this.#renderGraph();
    this.#renderMoves();
    this.#renderComment(names);
  }

  #renderEvalBar(ev) {
    const bar = $('#evalbar');
    const pct = ev ? winPct(value(ev)) : 50;
    bar.classList.toggle('flipped', this.orientation === 'b');
    bar.classList.toggle('black-better', !!ev && value(ev) < 0);
    bar.querySelector('.fill').style.height = pct + '%';
    bar.querySelector('.evaltext').textContent = ev ? evalText(ev).replace('+', '') : '';
  }

  #renderSummary(names) {
    const el = $('#an-summary');
    const st = this.result.stats;
    if (!st || st.w.accuracy == null) { el.replaceChildren(); return; }
    const row = (c) => {
      const s = st[c];
      return h('div', { class: 'sum-row' },
        h('div', { class: 'who' }, h('span', { class: 'dot ' + c, style: `width:12px;height:12px;border-radius:50%;border:1px solid var(--muted);background:${c === 'w' ? '#fff' : '#222'};display:inline-block` }), names[c]),
        h('div', { class: 'acc' }, `${Math.round(s.accuracy)}%`, h('small', {}, 'precisione')),
        h('div', { class: 'counts' },
          h('span', { class: 'c-inaccuracy' }, h('b', {}, `?! ${s.inaccuracy}`), ' imprecisioni'),
          h('span', { class: 'c-mistake' }, h('b', {}, `? ${s.mistake}`), ' errori'),
          h('span', { class: 'c-blunder' }, h('b', {}, `?? ${s.blunder}`), ' gravi'),
          h('span', {}, `perdita media ${Math.round(s.acpl)} cp`),
        ),
      );
    };
    el.replaceChildren(row('w'), row('b'));
  }

  #renderGraph() {
    const svg = $('#an-graph');
    const n = this.game.moves.length;
    const W = Math.max(n, 1);
    svg.setAttribute('viewBox', `0 0 ${W} 100`);
    const pts = [];
    for (let i = 0; i < this.evals.length; i++) {
      if (!this.evals[i]) break;
      pts.push([i, 100 - winPct(value(this.evals[i]))]);
    }
    let html = `<line x1="0" y1="50" x2="${W}" y2="50" stroke="#888" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="3 3"/>`;
    if (pts.length > 1) {
      const line = pts.map(([x, y]) => `${x},${y.toFixed(2)}`).join(' ');
      html += `<polygon points="0,100 ${line} ${pts.at(-1)[0]},100" fill="#f2f2f2"/>`;
      html += `<polyline points="${line}" fill="none" stroke="#9a9a9a" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    }
    const colors = { inaccuracy: '#d9a520', mistake: '#e07b20', blunder: '#d03a2e' };
    this.result.perMove.forEach((r, i) => {
      if (r && colors[r.kind] && pts[i + 1]) {
        html += `<line x1="${i + 1}" y1="0" x2="${i + 1}" y2="100" stroke="${colors[r.kind]}" stroke-width="2" opacity=".75" vector-effect="non-scaling-stroke"/>`;
      }
    });
    html += `<line x1="${this.ply}" y1="0" x2="${this.ply}" y2="100" stroke="#3a78c8" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
    svg.innerHTML = html;
  }

  #renderMoves() {
    const list = $('#an-moves');
    const { moves } = this.game;
    const frag = document.createDocumentFragment();
    const firstBlack = moves[0]?.color === 'b';
    let num = moves[0] ? Number(moves[0].before.split(' ')[5]) : 1;
    let i = 0;
    const cell = (idx) => {
      const m = moves[idx];
      const r = this.result.perMove[idx];
      const lab = r ? LABELS[r.kind] : null;
      const tag = lab && r.kind !== 'best' && lab.tag ? h('span', { class: 'tag ' + lab.cls }, lab.tag) : '';
      return h('li', {
        class: 'mv ' + (lab && r.kind !== 'best' ? lab.cls : '') + (this.ply === idx + 1 ? ' current' : ''),
        onclick: () => this.go(idx + 1),
      }, fig(m.san), tag);
    };
    if (firstBlack) {
      frag.append(h('li', { class: 'num' }, `${num}.`), h('li', { class: 'mv' }, '…'), cell(0));
      i = 1; num++;
    }
    for (; i < moves.length; i += 2, num++) {
      frag.append(h('li', { class: 'num' }, `${num}.`), cell(i), moves[i + 1] ? cell(i + 1) : h('li', { class: 'mv' }));
    }
    list.replaceChildren(frag);
    list.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  }

  #renderComment(names) {
    const el = $('#an-comment');
    const p = this.ply;
    const { moves, fens } = this.game;
    if (p === 0) {
      const ev = this.evals[0];
      el.replaceChildren(
        h('div', { class: 'head' }, 'Posizione iniziale'),
        h('div', {}, 'Usa le frecce ◀ ▶ (o i tasti ← →) per scorrere le mosse, oppure clicca su una mossa o sul grafico.'),
        ev?.best ? h('div', { class: 'line' }, 'Valutazione: ' + evalText(ev)) : '',
      );
      return;
    }
    const m = moves[p - 1];
    const r = this.result.perMove[p - 1];
    const before = this.evals[p - 1];
    const after = this.evals[p];
    const moveNo = `${m.before.split(' ')[5]}${m.color === 'w' ? '.' : '…'} ${fig(m.san)}`;
    if (!r) {
      el.replaceChildren(h('div', { class: 'head' }, moveNo), h('div', { class: 'line' }, 'Analisi in corso…'));
      return;
    }
    const lab = LABELS[r.kind];
    const parts = [h('div', { class: 'head ' + lab.cls }, `${moveNo} — ${lab.text}${lab.tag && r.kind !== 'best' ? ' ' + lab.tag : ''}`)];
    const who = names[m.color];

    let bestSan = null;
    let bestLine = [];
    if (before.best) {
      bestLine = pvToSan(fens[p - 1], before.pv?.length ? before.pv : [before.best]);
      bestSan = bestLine[0]?.san;
    }

    const sentences = [];
    if (r.kind === 'best') sentences.push(`${who} ha giocato la mossa scelta anche dal motore.`);
    else if (bestSan) {
      if (r.kind === 'good') sentences.push(`Il motore preferiva ${fig(bestSan)}, ma la differenza è piccola.`);
      else sentences.push(`Era meglio ${fig(bestSan)}.`);
    }
    const mover = m.color === 'w' ? 1 : -1;
    if (before.mate != null && Math.sign(before.mate) === mover && before.mate !== 0 && !(after.mate != null && Math.sign(after.mate || after.mateSign) === mover)) {
      sentences.push(`C'era uno scacco matto in ${Math.abs(before.mate)}!`);
    }
    if (after.mate != null && after.mate !== 0 && Math.sign(after.mate) === -mover) {
      sentences.push(`Ora l'avversario ha matto in ${Math.abs(after.mate)}.`);
    }
    if (after.mate === 0) sentences.push('Scacco matto!');
    parts.push(h('div', {}, sentences.join(' ')));
    parts.push(h('div', { class: 'line' }, `Valutazione: ${evalText(before)} → ${evalText(after)} (precisione della mossa ${Math.round(r.acc)}%)`));
    if (bestLine.length && r.kind !== 'best') parts.push(h('div', { class: 'line' }, 'Linea migliore: ' + formatLine(bestLine)));
    if (bestSan && r.kind !== 'best') {
      parts.push(h('button', { onclick: () => { this.showAlt = !this.showAlt; this.render(); } },
        this.showAlt ? 'Torna alla partita' : 'Vedi la mossa migliore sulla scacchiera'));
      if (this.showAlt) parts.push(h('div', { class: 'line' }, 'Freccia verde: mossa migliore · Freccia rossa: mossa giocata'));
    }
    el.replaceChildren(...parts);
  }
}
