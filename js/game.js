// Gestione di una partita: locale (stesso dispositivo) oppure online (host/ospite).
import { Chess } from '../vendor/chess.js';
import { Board } from './board.js';
import { Link } from './net.js';
import { store, saveGame, playerName, clientToken } from './storage.js';
import {
  $, h, fig, randomId, colorName, other, formatClock, resultText, resultTag, copyText,
  capturedInfo, renderCaptured, initial, playSound,
} from './util.js';

export function parseTime(v) {
  if (!v) return null;
  const [m, s] = v.split('+').map(Number);
  return { base: m * 60000, inc: (s || 0) * 1000 };
}

export function newState({ mode, hostColor = 'w', time = null, names = {} }) {
  return {
    gameId: randomId(10),
    mode,
    hostColor,
    names: { w: names.w || '', b: names.b || '' },
    moves: [],
    time,
    clocks: time ? { w: time.base, b: time.base } : null,
    result: null,
    drawOffer: null,
    rematch: { w: false, b: false },
    guestToken: null,
    created: Date.now(),
  };
}

const storageKey = (role, peerId) => (role === 'local' ? 'local' : 'host.' + peerId);

export class Game {
  /**
   * @param {{role:'local'|'host'|'guest', peerId?:string, state?:object}} o
   */
  constructor({ role, peerId, state }) {
    this.role = role;
    this.peerId = peerId;
    this.flipped = false;
    this.connected = role === 'local';
    this.everConnected = false;
    this.netStatus = role === 'guest' ? 'connecting' : 'waiting';
    this.ac = new AbortController();
    this.board = new Board($('#game-board'), { onMove: (m) => this.userMove(m) });
    this.chess = new Chess();
    this.state = state || null;
    if (state) this.#load(state);

    this.#bindUi();
    if (role !== 'local') {
      this.link = new Link({
        role,
        peerId,
        onMessage: (msg, conn) => this.#onMessage(msg, conn),
        onStatus: (s, err) => this.#onNetStatus(s, err),
      });
    }
    if (role === 'host') {
      const url = location.href.split('#')[0] + '#join=' + peerId;
      $('#invite-link').value = url;
    }
    this.lastTick = performance.now();
    this.raf = requestAnimationFrame((t) => this.#tick(t));
    this.render();
  }

  destroy() {
    this.ac.abort();
    this.board.destroy();
    this.link?.destroy();
    cancelAnimationFrame(this.raf);
  }

  get myColor() {
    if (this.role === 'local' || !this.state) return null;
    return this.role === 'host' ? this.state.hostColor : other(this.state.hostColor);
  }

  #load(state) {
    this.state = state;
    this.chess = new Chess();
    for (const san of state.moves) {
      try { this.chess.move(san); } catch { break; }
    }
  }

  #save() {
    if (this.role === 'guest' || !this.state) return;
    store.set(storageKey(this.role, this.peerId), this.state);
  }

  // ---------------- UI ----------------
  #bindUi() {
    const on = (sel, fn) => $(sel).addEventListener('click', fn, { signal: this.ac.signal });
    on('#btn-copy', (e) => copyText($('#invite-link').value, e.currentTarget));
    $('#btn-share').hidden = !navigator.share;
    on('#btn-share', () => {
      navigator.share?.({ title: 'Scacchi tra amici', text: 'Giochiamo a scacchi? Apri il link:', url: $('#invite-link').value }).catch(() => {});
    });
    on('#btn-flip', () => { this.flipped = !this.flipped; this.render(); });
    on('#btn-resign', () => this.resign());
    on('#btn-draw', () => this.offerDraw());
    on('#btn-rematch', () => this.offerRematch());
    on('#btn-pgn-copy', (e) => copyText(this.pgn(), e.currentTarget));
    on('#btn-analyse', () => { location.hash = 'analysis=' + this.state.gameId; });
  }

  render() {
    const s = this.state;
    const waitingForSync = !s;
    $('#invite').hidden = !(this.role === 'host' && !this.everConnected);
    $('#actions-play').hidden = !!s?.result;
    $('#actions-end').hidden = !s?.result;

    if (waitingForSync) {
      this.board.set({ chess: this.chess, interactive: null, orientation: 'w', lastMove: null, arrows: [] });
      this.#renderStatus();
      return;
    }

    const base = this.myColor === 'b' ? 'b' : 'w';
    const orientation = this.flipped ? other(base) : base;
    let interactive = null;
    if (!s.result && this.connected) interactive = this.role === 'local' ? 'both' : this.myColor;
    const last = this.chess.history({ verbose: true }).at(-1);
    this.board.set({
      chess: this.chess,
      orientation,
      interactive,
      lastMove: last ? { from: last.from, to: last.to } : null,
      arrows: [],
    });

    this.#renderPlayers(orientation);
    this.#renderMoves();
    this.#renderStatus();
    this.#renderPrompt();

    const myTurnOnline = this.role !== 'local';
    $('#btn-draw').disabled = !!s.result || (myTurnOnline && !this.connected) || s.drawOffer === this.myColor;
    $('#btn-resign').disabled = !!s.result || s.moves.length === 0 && this.role !== 'local';
    $('#btn-rematch').disabled = this.role !== 'local' && (!this.connected || s.rematch?.[this.myColor]);
    $('#btn-rematch').textContent = this.role !== 'local' && s.rematch?.[this.myColor] ? 'Rivincita proposta…' : 'Rivincita';
  }

  #renderPlayers(orientation) {
    const s = this.state;
    const sides = { bottom: orientation, top: other(orientation) };
    const info = capturedInfo(this.chess);
    for (const [pos, color] of Object.entries(sides)) {
      const el = $(`#p-${pos}`);
      const name = s.names[color] || colorName(color);
      const av = el.querySelector('.avatar');
      av.className = 'avatar ' + color;
      av.textContent = initial(name);
      el.querySelector('.pname').replaceChildren(name, this.myColor === color ? h('span', { class: 'you' }, ' (tu)') : '');
      renderCaptured(el.querySelector('.captured'), color, info);
      el.classList.toggle('active', !s.result && this.chess.turn() === color);
    }
    this.#renderClocks(orientation);
  }

  #renderClocks(orientation = this.board.orientation) {
    const s = this.state;
    for (const [pos, color] of [['bottom', orientation], ['top', other(orientation)]]) {
      const el = $(`#p-${pos} .clock`);
      if (!s?.clocks) { el.textContent = ''; continue; }
      el.textContent = formatClock(s.clocks[color]);
      el.classList.toggle('low', s.clocks[color] < 20000 && !s.result);
    }
  }

  #renderMoves() {
    const list = $('#moves');
    const moves = this.state.moves;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < moves.length; i += 2) {
      frag.append(h('li', { class: 'num' }, `${i / 2 + 1}.`));
      frag.append(h('li', { class: 'mv' + (i === moves.length - 1 ? ' current' : '') }, fig(moves[i])));
      frag.append(h('li', { class: 'mv' + (i + 1 === moves.length - 1 ? ' current' : '') }, moves[i + 1] ? fig(moves[i + 1]) : ''));
    }
    if (!moves.length) frag.append(h('li', { class: 'empty-note' }, 'Le mosse compariranno qui.'));
    list.replaceChildren(frag);
    list.scrollTop = list.scrollHeight;
  }

  #renderStatus() {
    const s = this.state;
    const el = $('#status');
    let main = '';
    let sub = '';
    if (this.role !== 'local') {
      const net = {
        waiting: 'In attesa che il tuo amico si colleghi…',
        connecting: 'Collegamento alla partita…',
        'host-offline': 'Chi ha creato la partita non è raggiungibile. Riprovo…',
        'id-busy': 'Riapro la partita…',
        disconnected: 'Connessione persa. Riconnessione in corso…',
        'server-problem': 'Problema di rete con il server di collegamento. Riprovo…',
        full: 'Questa partita ha già due giocatori.',
        blocked: 'La rete di uno dei due blocca il collegamento diretto. Riprovo… Se non si sblocca, provate un altro Wi-Fi o i dati mobili.',
        error: 'Il collegamento non funziona in questo browser.',
      }[this.netStatus];
      if (!this.connected && net) sub = net;
    }
    if (!s) {
      main = 'Partita online';
    } else if (s.result) {
      main = resultText(s.result, s.names);
    } else {
      const turn = this.chess.turn();
      if (this.role === 'local') main = `Muove il ${colorName(turn)}`;
      else if (!this.connected) main = this.everConnected ? 'In pausa' : 'Partita non ancora iniziata';
      else if (turn === this.myColor) main = 'Tocca a te';
      else main = s.names[turn] ? `Tocca a ${s.names[turn]}` : "Tocca all'avversario";
      if (this.chess.inCheck()) main += ' — scacco!';
      if (s.drawOffer && s.drawOffer === this.myColor) sub = sub || 'Hai offerto la patta.';
    }
    el.classList.toggle('over', !!s?.result);
    if (s?.result) {
      const w = s.result.winner;
      let icon = '🤝';
      let head = 'Patta';
      if (w) {
        if (this.role === 'local') { icon = '🏆'; head = `Vince il ${colorName(w)}`; }
        else if (w === this.myColor) { icon = '🏆'; head = 'Hai vinto!'; }
        else { icon = '😔'; head = 'Hai perso'; }
      }
      el.replaceChildren(h('span', { class: 'trophy' }, icon), head, h('span', { class: 'sub' }, resultText(s.result, s.names)),
        sub ? h('span', { class: 'sub' }, sub) : '');
      return;
    }
    el.replaceChildren(document.createTextNode(main), sub ? h('span', { class: 'sub' }, sub) : '');
  }

  #renderPrompt() {
    const s = this.state;
    const el = $('#prompt');
    el.replaceChildren();
    el.hidden = true;
    if (this.role === 'local') return;
    const opp = other(this.myColor);
    const oppName = s.names[opp] || "L'avversario";
    if (!s.result && s.drawOffer === opp) {
      el.append(
        h('span', {}, `${oppName} offre la patta.`),
        h('button', { class: 'primary', onclick: () => this.acceptDraw() }, 'Accetta'),
        h('button', { onclick: () => this.declineDraw() }, 'Rifiuta'),
      );
      el.hidden = false;
    } else if (s.result && s.rematch?.[opp] && !s.rematch?.[this.myColor]) {
      el.append(
        h('span', {}, `${oppName} vuole la rivincita.`),
        h('button', { class: 'primary', onclick: () => this.offerRematch() }, 'Accetta'),
      );
      el.hidden = false;
    }
  }

  // ---------------- mosse ----------------
  userMove({ from, to, promotion }) {
    const s = this.state;
    if (!s || s.result) return;
    let mv;
    try { mv = this.chess.move({ from, to, promotion }); } catch { this.render(); return; }
    s.moves.push(mv.san);
    if (s.clocks && s.moves.length > 2) s.clocks[mv.color] += s.time.inc;
    s.drawOffer = null;
    this.#send({ type: 'move', san: mv.san, ply: s.moves.length, clocks: s.clocks });
    this.#afterMove();
  }

  #afterMove() {
    const c = this.chess;
    const last = c.history({ verbose: true }).at(-1);
    if (c.isGameOver()) { /* il suono di fine partita lo fa end() */ }
    else if (c.inCheck()) playSound('check');
    else playSound(last?.captured ? 'capture' : 'move');
    if (c.isCheckmate()) this.end({ winner: other(c.turn()), reason: 'scacco matto' });
    else if (c.isStalemate()) this.end({ winner: null, reason: 'stallo' });
    else if (c.isInsufficientMaterial()) this.end({ winner: null, reason: 'materiale insufficiente' });
    else if (c.isThreefoldRepetition()) this.end({ winner: null, reason: 'triplice ripetizione' });
    else if (c.isDrawByFiftyMoves()) this.end({ winner: null, reason: 'regola delle 50 mosse' });
    this.#save();
    this.render();
  }

  end(result, broadcast = false) {
    const s = this.state;
    if (!s || s.result) return;
    s.result = result;
    s.drawOffer = null;
    playSound('end');
    s.rematch = { w: false, b: false };
    if (broadcast) this.#send({ type: 'end', result });
    this.#save();
    saveGame({
      id: s.gameId,
      date: s.created,
      white: s.names.w || 'Bianco',
      black: s.names.b || 'Nero',
      result: resultTag(result),
      reason: result.reason,
      pgn: this.pgn(),
    });
    this.render();
  }

  resign() {
    const s = this.state;
    if (!s || s.result) return;
    const loser = this.role === 'local' ? this.chess.turn() : this.myColor;
    const who = this.role === 'local' ? `il ${colorName(loser)}` : 'tu';
    if (!confirm(`Confermi che ${who === 'tu' ? 'vuoi' : who + ' vuole'} abbandonare?`)) return;
    this.end({ winner: other(loser), reason: 'abbandono' }, true);
  }

  offerDraw() {
    const s = this.state;
    if (!s || s.result) return;
    if (this.role === 'local') {
      if (confirm('Patta di comune accordo?')) this.end({ winner: null, reason: 'accordo' });
      return;
    }
    s.drawOffer = this.myColor;
    this.#send({ type: 'draw-offer' });
    this.render();
  }

  acceptDraw() { this.end({ winner: null, reason: 'accordo' }, true); }

  declineDraw() {
    this.state.drawOffer = null;
    this.#send({ type: 'draw-decline' });
    this.render();
  }

  offerRematch() {
    const s = this.state;
    if (this.role === 'local') { this.#startRematch(); return; }
    s.rematch[this.myColor] = true;
    if (s.rematch[other(this.myColor)]) {
      if (this.role === 'host') this.#startRematch();
      else this.#send({ type: 'rematch-accept' });
    } else {
      this.#send({ type: 'rematch-offer' });
    }
    this.render();
  }

  #startRematch() {
    const s = this.state;
    const names = { w: s.names.b, b: s.names.w };
    const next = newState({ mode: s.mode, hostColor: other(s.hostColor), time: s.time, names });
    next.guestToken = s.guestToken;
    if (this.role === 'local') next.names = { w: s.names.w, b: s.names.b };
    this.#load(next);
    this.#save();
    this.#sendSync();
    this.render();
  }

  pgn() {
    const s = this.state;
    const c = new Chess();
    const d = new Date(s.created);
    c.setHeader('Event', 'Partita tra amici');
    c.setHeader('Date', `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`);
    c.setHeader('White', s.names.w || 'Bianco');
    c.setHeader('Black', s.names.b || 'Nero');
    c.setHeader('Result', resultTag(s.result));
    if (s.time) c.setHeader('TimeControl', `${s.time.base / 1000}+${s.time.inc / 1000}`);
    if (s.result) c.setHeader('Termination', s.result.reason);
    for (const san of s.moves) c.move(san);
    return c.pgn();
  }

  // ---------------- orologio ----------------
  #tick(now) {
    const dt = now - this.lastTick;
    this.lastTick = now;
    const s = this.state;
    if (s && s.clocks && !s.result && s.moves.length >= 2 && this.connected) {
      const t = this.chess.turn();
      s.clocks[t] = Math.max(0, s.clocks[t] - dt);
      if (s.clocks[t] === 0) {
        const winner = other(t);
        this.end({ winner, reason: 'tempo scaduto' }, true);
      }
      this.#renderClocks();
    }
    this.raf = requestAnimationFrame((t2) => this.#tick(t2));
  }

  // ---------------- rete ----------------
  #send(msg) { if (this.link) this.link.send(msg); }

  #sendSync() {
    if (this.role === 'host') this.#send({ type: 'sync', state: this.state });
  }

  #onNetStatus(status, err) {
    if (err) console.warn(err);
    const wasConnected = this.connected;
    this.connected = status === 'connected';
    // dopo un blocco, i nuovi tentativi non devono nascondere il messaggio di spiegazione
    if (status !== 'connected' && !(status === 'connecting' && this.netStatus === 'blocked')) this.netStatus = status;
    if (this.connected && !wasConnected && this.role === 'guest') {
      this.link.send({ type: 'hello', name: playerName(), token: clientToken() });
    }
    this.lastTick = performance.now();
    this.render();
  }

  #onMessage(msg, conn) {
    const s = this.state;
    switch (msg.type) {
      case 'hello': {
        if (this.role !== 'host') return;
        if (s.guestToken && s.guestToken !== msg.token) { this.link.reject(conn); return; }
        s.guestToken = msg.token;
        const gc = other(s.hostColor);
        if (msg.name) s.names[gc] = msg.name;
        if (!s.names[s.hostColor]) s.names[s.hostColor] = playerName();
        this.link.accept(conn);
        this.everConnected = true;
        this.#save();
        this.#sendSync();
        break;
      }
      case 'sync':
        if (this.role !== 'guest') return;
        this.everConnected = true;
        this.#load(msg.state);
        if (msg.state.result) {
          saveGame({
            id: msg.state.gameId, date: msg.state.created,
            white: msg.state.names.w || 'Bianco', black: msg.state.names.b || 'Nero',
            result: resultTag(msg.state.result), reason: msg.state.result.reason, pgn: this.pgn(),
          });
        }
        break;
      case 'need-sync':
        this.#sendSync();
        break;
      case 'full':
        this.netStatus = 'full';
        this.link.stop();
        break;
      case 'move': {
        if (!s || s.result) return;
        if (msg.ply !== s.moves.length + 1) { this.#resync(); return; }
        let mv;
        try { mv = this.chess.move(msg.san); } catch { this.#resync(); return; }
        s.moves.push(mv.san);
        if (msg.clocks) s.clocks = msg.clocks;
        s.drawOffer = null;
        this.#afterMove();
        return;
      }
      case 'end':
        this.end(msg.result);
        break;
      case 'draw-offer':
        if (s && !s.result) s.drawOffer = other(this.myColor);
        break;
      case 'draw-decline':
        if (s) s.drawOffer = null;
        this.#flash('Patta rifiutata.');
        break;
      case 'rematch-offer':
        if (!s) return;
        s.rematch[other(this.myColor)] = true;
        if (s.rematch[this.myColor] && this.role === 'host') this.#startRematch();
        break;
      case 'rematch-accept':
        if (this.role === 'host') this.#startRematch();
        break;
      default:
        return;
    }
    this.#save();
    this.render();
  }

  #resync() {
    if (this.role === 'host') this.#sendSync();
    else this.#send({ type: 'need-sync' });
  }

  #flash(text) {
    const el = $('#status');
    el.append(h('span', { class: 'sub' }, text));
  }
}

// ---------------- avvio partite ----------------
export function createHostedGame({ color, time }) {
  const peerId = randomId(8);
  const hostColor = color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : color;
  const state = newState({ mode: 'online', hostColor, time: parseTime(time) });
  state.names[hostColor] = playerName();
  store.set('host.' + peerId, state);
  return peerId;
}

export function loadHostedState(peerId) {
  return store.get('host.' + peerId);
}

export function createLocalGame() {
  const state = newState({ mode: 'local', names: { w: 'Bianco', b: 'Nero' } });
  store.set('local', state);
}

export function loadLocalState() {
  return store.get('local');
}
