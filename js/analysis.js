// Analisi post-partita: valuta ogni posizione con Stockfish, classifica le mosse
// e spiega a parole cosa è successo.
import { Chess } from '../vendor/chess.js';
import { Board } from './board.js';
import { Engine } from './engine.js';
import { store } from './storage.js';
import { $, h, fig, colorName, capturedInfo, renderCaptured, initial, PIECE_VALUE } from './util.js';

const MATE = 10000;

export const KINDS = {
  best: { label: 'Migliore', sym: '★', desc: 'La mossa più forte secondo il motore.' },
  excellent: { label: 'Ottima', sym: '!', desc: 'Forte quasi quanto la migliore.' },
  good: { label: 'Buona', sym: '✓', desc: "Una mossa sensata, ma c'era qualcosa di meglio." },
  inaccuracy: { label: 'Imprecisione', sym: '?!', desc: 'Peggiora un po\' la posizione: niente di drammatico.' },
  mistake: { label: 'Errore', sym: '?', desc: 'Peggiora parecchio la posizione.' },
  blunder: { label: 'Errore grave', sym: '??', desc: "Regala un grosso vantaggio all'avversario, spesso la partita." },
};
const KIND_ORDER = ['best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'];
const BAD = new Set(['inaccuracy', 'mistake', 'blunder']);

const PIECE_NAME = { p: 'il pedone', n: 'il cavallo', b: "l'alfiere", r: 'la torre', q: 'la donna', k: 'il re' };

/** Probabilità di vittoria (0-100) per il Bianco, data la valutazione in centesimi. */
export const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);

/** Valore numerico (centesimi, punto di vista del Bianco) di una valutazione. */
const value = (ev) => (ev.mate != null ? Math.sign(ev.mate || ev.mateSign) * (MATE - Math.abs(ev.mate) * 10) : ev.cp);

export function evalText(ev) {
  if (!ev) return '';
  if (ev.mate != null) {
    if (ev.mate === 0) return ev.mateSign > 0 ? '1-0' : '0-1';
    return (ev.mate > 0 ? '+' : '−') + 'M' + Math.abs(ev.mate);
  }
  const p = ev.cp / 100;
  if (Math.abs(p) < 0.05) return '0.0';
  return (p > 0 ? '+' : '−') + Math.abs(p).toFixed(1);
}

/** Valutazione spiegata a parole. */
function evalWords(ev) {
  if (ev.mate != null) {
    if (ev.mate === 0) return `scacco matto, vince il ${ev.mateSign > 0 ? 'Bianco' : 'Nero'}`;
    return `il ${ev.mate > 0 ? 'Bianco' : 'Nero'} ha un matto in ${Math.abs(ev.mate)}`;
  }
  const a = Math.abs(ev.cp);
  const who = ev.cp > 0 ? 'Bianco' : 'Nero';
  if (a < 35) return 'posizione pari';
  if (a < 90) return `leggero vantaggio del ${who}`;
  if (a < 200) return `vantaggio del ${who}`;
  if (a < 500) return `grande vantaggio del ${who}`;
  return `il ${who} sta vincendo`;
}

const evalSide = (ev) => {
  const v = value(ev);
  return Math.abs(v) < 35 ? 'eq' : v > 0 ? 'w' : 'b';
};

function uciToMove(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

function pvToMoves(fen, pv, max = 8) {
  const c = new Chess(fen);
  const out = [];
  for (const u of (pv || []).slice(0, max)) {
    try { out.push(c.move(uciToMove(u))); } catch { break; }
  }
  return out;
}

function material(fen) {
  let m = 0;
  for (const row of new Chess(fen).board()) for (const p of row) if (p) m += (p.color === 'w' ? 1 : -1) * PIECE_VALUE[p.type];
  return m;
}

/**
 * Variazione di materiale (punto di vista del Bianco) lungo una linea, fermandosi
 * quando gli scambi sono finiti. Ritorna anche quante mosse della linea sono servite.
 */
function materialSwing(fen, moves) {
  const start = material(fen);
  let n = 0;
  // guarda almeno 3 mezze mosse (per minacce doppie) e continua finché ci sono catture in corso
  for (let i = 0; i < Math.min(moves.length, 7); i++) {
    n = i + 1;
    const next = moves[i + 1];
    if (!next) break;
    if (i >= 2 && !next.captured) break;
  }
  if (!n) return { swing: 0, plies: 0 };
  const end = material(moves[n - 1].after);
  return { swing: end - start, plies: n };
}

function describeMaterial(v) {
  if (v >= 8) return 'la donna';
  if (v >= 5) return 'una torre';
  if (v >= 3) return 'un pezzo';
  if (v === 2) return 'due pedoni';
  return 'un pedone';
}

function formatLine(moves) {
  return moves.map((m, i) => {
    const no = m.before.split(' ')[5];
    const num = m.color === 'w' ? `${no}. ` : i === 0 ? `${no}… ` : '';
    return num + fig(m.san);
  }).join(' ');
}

const moveLabel = (m) => `${m.before.split(' ')[5]}${m.color === 'w' ? '.' : '…'} ${fig(m.san)}`;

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
  const blank = () => ({ acc: [], cpl: [], ...Object.fromEntries(KIND_ORDER.map((k) => [k, 0])) });
  const stats = { w: blank(), b: blank() };
  for (let i = 0; i < moves.length; i++) {
    const before = evals[i];
    const after = evals[i + 1];
    if (!before || !after) { out.push(null); continue; }
    const m = moves[i];
    const sign = m.color === 'w' ? 1 : -1;
    const vb = value(before);
    const va = value(after);
    const wpBefore = winPct(vb);
    const wpAfter = winPct(va);
    const drop = Math.max(0, sign * (wpBefore - wpAfter));
    const played = m.from + m.to + (m.promotion || '');
    let kind;
    if (before.best && played === before.best) kind = 'best';
    else if (drop >= 30) kind = 'blunder';
    else if (drop >= 20) kind = 'mistake';
    else if (drop >= 10) kind = 'inaccuracy';
    else if (drop >= 3) kind = 'good';
    else kind = 'excellent';
    const acc = Math.min(100, Math.max(0, 103.1668 * Math.exp(-0.04354 * drop) - 3.1669));
    const clamp = (v) => Math.max(-1000, Math.min(1000, v));
    const cpl = Math.max(0, sign * (clamp(vb) - clamp(va)));
    const st = stats[m.color];
    st.acc.push(acc);
    st.cpl.push(cpl);
    st[kind]++;
    out.push({
      kind, drop, acc,
      wpMover: [sign > 0 ? wpBefore : 100 - wpBefore, sign > 0 ? wpAfter : 100 - wpAfter],
    });
  }
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  for (const c of ['w', 'b']) {
    stats[c].accuracy = avg(stats[c].acc);
    stats[c].acpl = avg(stats[c].cpl);
  }
  return { perMove: out, stats };
}

function verdict(acc) {
  if (acc >= 90) return 'Partita eccellente';
  if (acc >= 80) return 'Molto buona';
  if (acc >= 70) return 'Buona';
  if (acc >= 60) return 'Discreta';
  return 'Con diversi errori';
}

export class AnalysisView {
  constructor(record) {
    this.record = record;
    this.game = parseGame(record.pgn);
    this.ply = 0;
    this.orientation = 'w';
    this.view = 'played'; // 'played' | 'best'
    this.tab = 'report';
    this.evals = [];
    this.result = { perMove: [], stats: null };
    this.names = { w: this.game.headers.White || 'Bianco', b: this.game.headers.Black || 'Nero' };
    for (const c of ['w', 'b']) if (this.names[c] === '?') this.names[c] = colorName(c);
    this.ac = new AbortController();
    this.board = new Board($('#an-board'));
    this.#bindUi();
    this.#renderLegend();
    this.#setTab('report');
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
    document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => this.#setTab(t.dataset.tab), sig));
    $('#an-flip').addEventListener('click', () => { this.orientation = this.orientation === 'w' ? 'b' : 'w'; this.render(); }, sig);
    $('#an-rerun').addEventListener('click', () => this.run(Number($('#an-depth').value), true), sig);
    window.addEventListener('keydown', (e) => {
      if (e.target.closest('input, textarea, select')) return;
      const n = this.game.moves.length;
      const map = { ArrowLeft: this.ply - 1, ArrowRight: this.ply + 1, Home: 0, End: n };
      if (e.key in map) { e.preventDefault(); this.go(map[e.key]); }
    }, sig);
    const graph = $('#an-graph');
    const plyAt = (e) => {
      const r = graph.getBoundingClientRect();
      return Math.max(0, Math.min(this.game.moves.length, Math.round(((e.clientX - r.left) / r.width) * this.game.moves.length)));
    };
    graph.addEventListener('click', (e) => { if (this.game.moves.length) this.go(plyAt(e)); }, sig);
    graph.addEventListener('mousemove', (e) => this.#graphTip(plyAt(e), e), sig);
    graph.addEventListener('mouseleave', () => { $('#graph-tip').hidden = true; }, sig);
  }

  #setTab(tab) {
    this.tab = tab;
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === tab));
    document.querySelectorAll('.tab-body').forEach((b) => { b.hidden = b.dataset.body !== tab; });
    if (tab === 'move') this.#renderMoves();
  }

  go(ply, { tab } = {}) {
    this.ply = Math.max(0, Math.min(this.game.moves.length, ply));
    this.view = 'played';
    if (tab) {
      this.#setTab(tab);
      if (window.innerWidth <= 900) $('.analysis-board').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    else if (this.tab !== 'move') this.#setTab('move');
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
        text.textContent = `Stockfish sta analizzando la partita… ${Math.round((i / total) * 100)}%`;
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

  // ---------------- spiegazioni ----------------
  /** Spiega a parole la mossa i (0-based). */
  explain(i) {
    const { moves, fens } = this.game;
    const m = moves[i];
    const r = this.result.perMove[i];
    const before = this.evals[i];
    const after = this.evals[i + 1];
    if (!r || !before || !after) return null;
    const me = m.color;
    const opp = me === 'w' ? 'b' : 'w';
    const sgn = me === 'w' ? 1 : -1;
    const meName = this.names[me];
    const oppName = this.names[opp];
    const bestLine = before.best ? pvToMoves(fens[i], before.pv?.length ? before.pv : [before.best]) : [];
    const reply = pvToMoves(fens[i + 1], after.pv);
    const best = bestLine[0];
    const why = [];
    let short = '';

    const hadMate = before.mate != null && before.mate !== 0 && Math.sign(before.mate) === sgn;
    const keepsMate = after.mate != null && Math.sign(after.mate || after.mateSign) === sgn;
    const oppMates = after.mate != null && after.mate !== 0 && Math.sign(after.mate) === -sgn;

    if (after.mate === 0) {
      why.push('Scacco matto: partita finita! 🎉');
      short = 'scacco matto';
    }

    if (BAD.has(r.kind)) {
      if (hadMate && !keepsMate) {
        why.push(`C'era uno scacco matto in ${Math.abs(before.mate)}: ${formatLine(bestLine.slice(0, Math.abs(before.mate) * 2 - 1))}.`);
        short = `matto in ${Math.abs(before.mate)} mancato`;
      }
      if (oppMates) {
        why.push(`Ora ${oppName} può dare scacco matto in ${Math.abs(after.mate)}, iniziando con ${fig(reply[0]?.san || '')}.`);
        short = short || `concede matto in ${Math.abs(after.mate)}`;
      } else if (reply.length) {
        const { swing, plies } = materialSwing(fens[i + 1], reply);
        const loss = -swing * sgn;
        const r0 = reply[0];
        if (loss >= 1) {
          const what = describeMaterial(loss);
          if (r0.captured && PIECE_VALUE[r0.captured] >= loss - 1) {
            why.push(`Lascia ${PIECE_NAME[r0.captured]} in ${r0.to} senza difesa: ${oppName} lo cattura con ${fig(r0.san)}.`);
          } else {
            why.push(`Dopo ${formatLine(reply.slice(0, Math.max(plies, 1)))} ${meName} perde ${what}.`);
          }
          short = short || `perde ${what}`;
        } else if (r.kind !== 'inaccuracy') {
          why.push(`Concede a ${oppName} una risposta forte: ${fig(r0.san)}.`);
        }
      }
    }

    // la mossa migliore (se diversa)
    if (best && r.kind !== 'best') {
      const gain = materialSwing(fens[i], bestLine).swing * sgn;
      let s;
      if (best.san.includes('#')) s = `${fig(best.san)} dava subito scacco matto!`;
      else if (best.captured && gain >= 1) s = `Con ${fig(best.san)} si catturava ${PIECE_NAME[best.captured]} in ${best.to}.`;
      else if (gain >= 2) s = `Con ${fig(best.san)} si guadagnava ${describeMaterial(gain)}.`;
      else if (r.kind === 'excellent') s = `Il motore preferiva di pochissimo ${fig(best.san)}.`;
      else if (r.kind === 'good') s = `Il motore preferiva ${fig(best.san)}, ma la differenza è piccola.`;
      else s = `Era meglio ${fig(best.san)}.`;
      why.push(s);
      if (!short && BAD.has(r.kind)) short = `meglio ${fig(best.san)}`;
    }

    // note positive
    if (r.kind === 'best' || r.kind === 'excellent') {
      if (m.captured && !after.mate) why.unshift(`Cattura ${PIECE_NAME[m.captured]} in ${m.to}.`);
      if (r.kind === 'best' && after.mate !== 0) why.push('È esattamente la mossa che avrebbe giocato il motore.');
      if (!hadMate && keepsMate && after.mate) why.push(`Ora ${meName} ha uno scacco matto forzato in ${Math.abs(after.mate)}!`);
    }

    if (BAD.has(r.kind) && why.length < 2) {
      why.push(`La posizione passa da «${evalWords(before)}» a «${evalWords(after)}».`);
    }

    return { m, r, before, after, why, short: short || KINDS[r.kind].desc, bestLine, best };
  }

  // ---------------- disegno ----------------
  render() {
    const { moves, fens } = this.game;
    const p = this.ply;
    const r = p > 0 ? this.result.perMove[p - 1] : null;
    const showBest = this.view === 'best' && p > 0 && this.evals[p - 1]?.best;
    const chess = new Chess(showBest ? fens[p - 1] : fens[p]);
    const arrows = [];
    let lastMove = null;
    let badge = null;
    if (showBest) {
      const m = moves[p - 1];
      const best = this.evals[p - 1].best;
      arrows.push({ from: m.from, to: m.to, color: 'red' });
      arrows.push({ from: best.slice(0, 2), to: best.slice(2, 4), color: 'green' });
    } else if (p > 0) {
      const m = moves[p - 1];
      lastMove = { from: m.from, to: m.to };
      if (r) badge = { square: m.to, text: KINDS[r.kind].sym, cls: r.kind };
    }
    this.board.set({ chess, orientation: this.orientation, interactive: null, lastMove, arrows, badge });

    // giocatori
    const info = capturedInfo(chess);
    const st = this.result.stats;
    for (const [id, c] of [['#an-bottom', this.orientation], ['#an-top', this.orientation === 'w' ? 'b' : 'w']]) {
      const av = $(id + ' .avatar');
      av.className = 'avatar ' + c;
      av.textContent = initial(this.names[c]);
      $(id + ' .pname').textContent = this.names[c];
      renderCaptured($(id + ' .captured'), c, info);
      const chip = $(id + ' .acc-chip');
      chip.replaceChildren();
      if (st?.[c]?.accuracy != null) chip.append(`${Math.round(st[c].accuracy)}%`, h('small', {}, 'precisione'));
    }

    this.#renderEvalBar(this.evals[showBest ? p - 1 : p]);
    this.#renderGraph();
    this.#renderCoach();
    if (this.tab === 'move') this.#renderMoves();
    this.#renderSummary();
    this.#renderKeyMoments();
  }

  #renderEvalBar(ev) {
    const bar = $('#evalbar');
    const pct = ev ? winPct(value(ev)) : 50;
    bar.classList.toggle('flipped', this.orientation === 'b');
    bar.classList.toggle('black-better', !!ev && value(ev) < 0);
    bar.querySelector('.fill').style.height = pct + '%';
    bar.querySelector('.evaltext').textContent = ev ? evalText(ev).replace('+', '').replace('−', '') : '';
  }

  #renderCoach() {
    const el = $("#an-comment");
    const p = this.ply;
    el.className = 'coach';
    if (p === 0) {
      const st = this.result.stats;
      el.replaceChildren(
        h('div', { class: 'coach-head' }, h('div', { class: 'coach-title' }, 'Posizione iniziale', h('small', {}, 'Scorri la partita mossa per mossa'))),
        h('p', {}, 'Premi ▶ (o il tasto →) per andare avanti. Per ogni mossa ti dico se era buona, cosa è successo e cosa conveniva giocare.'),
        st?.w.accuracy != null
          ? h('p', {}, 'Gli errori più importanti sono nella scheda ', h('b', {}, 'Resoconto'), ', sotto «Momenti chiave».')
          : '',
      );
      return;
    }
    const m = this.game.moves[p - 1];
    const ex = this.explain(p - 1);
    const who = this.names[m.color];
    if (!ex) {
      el.replaceChildren(
        h('div', { class: 'coach-head' }, h('div', { class: 'coach-title' }, moveLabel(m), h('small', {}, who))),
        h('p', {}, 'Sto ancora analizzando questa mossa…'),
      );
      return;
    }
    const k = KINDS[ex.r.kind];
    el.classList.add('k-' + ex.r.kind);
    const titleText = ex.r.kind === 'best' ? `${moveLabel(m)} è la mossa migliore`
      : ex.r.kind === 'excellent' ? `${moveLabel(m)} è un'ottima mossa`
      : ex.r.kind === 'good' ? `${moveLabel(m)} è una buona mossa`
      : `${moveLabel(m)} è ${ex.r.kind === 'inaccuracy' ? "un'imprecisione" : ex.r.kind === 'mistake' ? 'un errore' : 'un errore grave'}`;

    const children = [
      h('div', { class: 'coach-head' },
        h('span', { class: `kb lg ${ex.r.kind}` }, k.sym),
        h('div', { class: 'coach-title' }, titleText, h('small', {}, `Mossa di ${who}`)),
      ),
    ];
    if (ex.why.length) children.push(h('ul', { class: 'why' }, ex.why.map((w) => h('li', {}, w))));

    const pill = (ev) => h('span', { class: 'evalpill ' + evalSide(ev) }, evalText(ev));
    const [wb, wa] = ex.r.wpMover;
    children.push(h('div', { class: 'evalrow' },
      'Valutazione', pill(ex.before), '→', pill(ex.after),
      h('span', {}, `· probabilità di vittoria di ${who}: ${Math.round(wb)}% → ${Math.round(wa)}%`),
    ));
    if (ex.bestLine.length > 1 && ex.r.kind !== 'best') {
      children.push(h('div', { class: 'line' }, h('b', {}, 'Linea consigliata: '), formatLine(ex.bestLine.slice(0, 6))));
    }
    if (ex.best && ex.r.kind !== 'best') {
      children.push(h('div', { class: 'view-toggle' },
        h('button', { class: this.view === 'played' ? 'on' : '', onclick: () => { this.view = 'played'; this.render(); } }, 'Mossa giocata'),
        h('button', { class: this.view === 'best' ? 'on' : '', onclick: () => { this.view = 'best'; this.render(); } }, '★ Mossa migliore'),
      ));
      if (this.view === 'best') children.push(h('div', { class: 'line' }, '🟩 freccia verde: la mossa migliore · 🟥 freccia rossa: quella giocata'));
    }
    el.replaceChildren(...children);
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
    let html = '';
    if (pts.length > 1) {
      const line = pts.map(([x, y]) => `${x},${y.toFixed(2)}`).join(' ');
      html += `<polygon points="0,100 ${line} ${pts.at(-1)[0]},100" fill="#f4f4f4"/>`;
    }
    html += `<line x1="0" y1="50" x2="${W}" y2="50" stroke="#8a8a8a" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="4 4"/>`;
    const colors = { inaccuracy: '#e5b62a', mistake: '#e5832a', blunder: '#d23b30' };
    this.result.perMove.forEach((r, i) => {
      if (r && colors[r.kind] && pts[i + 1]) {
        html += `<line x1="${i + 1}" y1="0" x2="${i + 1}" y2="100" stroke="${colors[r.kind]}" stroke-width="2.5" opacity=".85" vector-effect="non-scaling-stroke"/>`;
      }
    });
    html += `<line x1="${this.ply}" y1="0" x2="${this.ply}" y2="100" stroke="#3a8ee6" stroke-width="2.5" vector-effect="non-scaling-stroke"/>`;
    svg.innerHTML = html;
  }

  #graphTip(ply, e) {
    const tip = $('#graph-tip');
    const ev = this.evals[ply];
    if (!ev) { tip.hidden = true; return; }
    const r = $('#an-graph').getBoundingClientRect();
    const box = tip.parentElement.getBoundingClientRect();
    const label = ply === 0 ? 'Inizio' : moveLabel(this.game.moves[ply - 1]);
    tip.textContent = `${label} · ${evalText(ev)}`;
    tip.style.left = `${Math.max(40, Math.min(box.width - 40, e.clientX - r.left))}px`;
    tip.hidden = false;
  }

  #renderMoves() {
    const list = $('#an-moves');
    const { moves } = this.game;
    const frag = document.createDocumentFragment();
    let num = moves[0] ? Number(moves[0].before.split(' ')[5]) : 1;
    let i = 0;
    const cell = (idx) => {
      const r = this.result.perMove[idx];
      const showBadge = r && r.kind !== 'excellent' && r.kind !== 'good';
      return h('li', {
        class: 'mv' + (this.ply === idx + 1 ? ' current' : ''),
        onclick: () => this.go(idx + 1),
        title: r ? KINDS[r.kind].label : '',
      }, h('span', { class: r && BAD.has(r.kind) ? 't-' + r.kind : '' }, fig(moves[idx].san)),
      showBadge ? h('span', { class: `kb ${r.kind}` }, KINDS[r.kind].sym) : '');
    };
    if (moves[0]?.color === 'b') {
      frag.append(h('li', { class: 'num' }, `${num}.`), h('li', { class: 'mv' }, '…'), cell(0));
      i = 1; num++;
    }
    for (; i < moves.length; i += 2, num++) {
      frag.append(h('li', { class: 'num' }, `${num}.`), cell(i), moves[i + 1] ? cell(i + 1) : h('li', { class: 'mv' }));
    }
    list.replaceChildren(frag);
    const cur = list.querySelector('.current');
    if (cur) list.scrollTop = cur.offsetTop - list.clientHeight / 2;
  }

  #renderSummary() {
    const el = $('#an-summary');
    const st = this.result.stats;
    if (!st || st.w.accuracy == null) {
      el.replaceChildren(h('p', { class: 'muted' }, 'Il resoconto comparirà qui mentre Stockfish analizza la partita.'));
      return;
    }
    const accCard = (c) => h('div', { class: 'acc-card' },
      h('div', { class: 'who' }, h('div', { class: 'avatar ' + c }, initial(this.names[c])), this.names[c]),
      h('div', { class: 'big-num' }, `${Math.round(st[c].accuracy)}%`),
      h('div', { class: 'lbl' }, 'precisione'),
      h('div', { class: 'verdict' }, verdict(st[c].accuracy)),
    );
    const rows = KIND_ORDER.map((k) => h('tr', {},
      h('td', { class: 'n' + (st.w[k] ? '' : ' zero') }, String(st.w[k])),
      h('td', { class: 'lab' }, h('span', { class: `kb ${k}` }, KINDS[k].sym), h('span', { class: BAD.has(k) ? 't-' + k : '' }, KINDS[k].label)),
      h('td', { class: 'n' + (st.b[k] ? '' : ' zero') }, String(st.b[k])),
    ));
    const table = h('table', { class: 'ktable' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Bianco'), h('th', {}, ''), h('th', {}, 'Nero'))),
      h('tbody', {}, rows),
    );
    el.replaceChildren(h('div', { class: 'acc-cards' }, accCard('w'), accCard('b')), table);
  }

  #renderKeyMoments() {
    const el = $('#an-key');
    const items = [];
    this.result.perMove.forEach((r, i) => {
      if (r && (r.kind === 'mistake' || r.kind === 'blunder')) items.push(i);
    });
    if (items.length < 3) {
      this.result.perMove.forEach((r, i) => { if (r && r.kind === 'inaccuracy') items.push(i); });
      items.sort((a, b) => a - b);
    }
    if (!items.length) {
      const done = this.evals.length === this.game.fens.length;
      el.replaceChildren(h('li', { class: 'empty' }, done ? 'Nessun errore importante: complimenti a entrambi! 👏' : 'In attesa dell\'analisi…'));
      return;
    }
    el.replaceChildren(...items.slice(0, 12).map((i) => {
      const ex = this.explain(i);
      const m = this.game.moves[i];
      return h('li', { onclick: () => this.go(i + 1, { tab: 'move' }) },
        h('span', { class: `kb lg ${ex.r.kind}` }, KINDS[ex.r.kind].sym),
        h('div', {},
          h('div', { class: 'km-title' }, `${moveLabel(m)} — ${this.names[m.color]}`),
          h('div', { class: 'km-text' }, `${KINDS[ex.r.kind].label}: ${ex.short}`),
        ),
      );
    }));
  }

  #renderLegend() {
    $('#legend').replaceChildren(...KIND_ORDER.map((k) => h('li', {},
      h('span', { class: `kb lg ${k}` }, KINDS[k].sym),
      h('div', {}, h('b', {}, KINDS[k].label), h('span', { class: 'd' }, KINDS[k].desc)),
    )));
  }
}
