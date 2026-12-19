import { Chess } from '../vendor/chess.js';
import { Game, createHostedGame, loadHostedState, createLocalGame, loadLocalState } from './game.js';
import { AnalysisView, parseGame } from './analysis.js';
import { Board } from './board.js';
import { store, listGames, getGame, saveGame, playerName } from './storage.js';
import { $, h, randomId } from './util.js';

let current = null; // partita o analisi attiva
let heroBoard = null;

function showScreen(name) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== 'screen-' + name;
  window.scrollTo(0, 0);
}

function route() {
  current?.destroy();
  current = null;
  const [key, val] = location.hash.slice(1).split('=');

  if (key === 'host' && val) {
    const state = loadHostedState(val);
    if (!state) { location.hash = ''; return; }
    showScreen('game');
    current = new Game({ role: 'host', peerId: val, state });
  } else if (key === 'join' && val) {
    if (!playerName()) {
      // alcuni browser dentro le app di messaggi bloccano prompt(): in quel caso si gioca come "Ospite"
      let n = null;
      try { n = prompt('Come ti chiami? (lo vedrà il tuo avversario)'); } catch { /* non supportato */ }
      if (n && n.trim()) store.set('name', n.trim().slice(0, 20));
    }
    showScreen('game');
    current = new Game({ role: 'guest', peerId: val });
  } else if (key === 'local') {
    let state = loadLocalState();
    if (!state) { createLocalGame(); state = loadLocalState(); }
    showScreen('game');
    current = new Game({ role: 'local', state });
  } else if (key === 'analysis' && val) {
    const rec = getGame(val);
    if (!rec) { location.hash = ''; return; }
    showScreen('analysis');
    current = new AnalysisView(rec);
  } else {
    showHome();
  }
}

function showHome() {
  showScreen('home');
  $('#name').value = playerName();
  if (!heroBoard) {
    // posizione decorativa: Partita italiana
    const c = new Chess();
    for (const m of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']) c.move(m);
    heroBoard = new Board($('#hero-board'));
    heroBoard.set({ chess: c, orientation: 'w', interactive: null, lastMove: { from: 'f8', to: 'c5' } });
  }
  const list = $('#history');
  const games = listGames();
  if (!games.length) {
    list.replaceChildren(h('li', { class: 'empty' }, 'Nessuna partita finita, per ora. Le tue partite compariranno qui.'));
    return;
  }
  list.replaceChildren(...games.map((g) => {
    const d = new Date(g.date).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
    return h('li', {},
      h('div', {},
        h('div', { class: 'players' }, `${g.white} – ${g.black}`, h('span', { class: 'res' }, g.result.replace('1/2-1/2', '½-½'))),
        h('div', { class: 'meta' }, `${d}${g.reason ? ' · ' + g.reason : ''}`),
      ),
      h('a', { class: 'button', href: '#analysis=' + g.id }, '🔍 Analizza'),
    );
  }));
}

// ---------------- pulsanti della home ----------------
$('#name').addEventListener('input', (e) => store.set('name', e.target.value.trim().slice(0, 20)));

let chosenColor = 'random';
for (const b of document.querySelectorAll('#opt-color button')) {
  b.addEventListener('click', () => {
    chosenColor = b.dataset.v;
    document.querySelectorAll('#opt-color button').forEach((x) => x.classList.toggle('on', x === b));
  });
}

$('#btn-host').addEventListener('click', () => {
  const id = createHostedGame({ color: chosenColor, time: $('#opt-time').value });
  location.hash = 'host=' + id;
});

$('#btn-local').addEventListener('click', () => {
  const s = loadLocalState();
  if (!s || s.result || !s.moves.length || !confirm('C\'è una partita locale in corso. Vuoi riprenderla?\n(Annulla = nuova partita)')) {
    createLocalGame();
  }
  location.hash = 'local';
  if (location.hash === '#local') route();
});

$('#btn-pgn').addEventListener('click', () => {
  const pgn = $('#pgn-input').value.trim();
  const err = $('#pgn-error');
  err.hidden = true;
  try {
    const g = parseGame(pgn);
    if (!g.moves.length) throw new Error('vuoto');
    const id = 'pgn-' + randomId(8);
    saveGame({
      id,
      date: Date.now(),
      white: g.headers.White && g.headers.White !== '?' ? g.headers.White : 'Bianco',
      black: g.headers.Black && g.headers.Black !== '?' ? g.headers.Black : 'Nero',
      result: g.headers.Result || '*',
      reason: 'importata',
      pgn,
    });
    location.hash = 'analysis=' + id;
  } catch {
    err.textContent = 'Non riesco a leggere questo PGN. Controlla di averlo copiato tutto.';
    err.hidden = false;
  }
});

window.addEventListener('hashchange', route);
route();
