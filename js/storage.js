// Salvataggi nel browser (localStorage). Tutto resta sul dispositivo di chi gioca.
const P = 'scacchi.';

export const store = {
  get(key, fallback = null) {
    try {
      const v = localStorage.getItem(P + key);
      return v == null ? fallback : JSON.parse(v);
    } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(P + key, JSON.stringify(value)); } catch { /* spazio pieno o disabilitato */ }
  },
  del(key) {
    try { localStorage.removeItem(P + key); } catch { /* ignora */ }
  },
};

export const listGames = () => store.get('history', []);
export const getGame = (id) => listGames().find((g) => g.id === id) || null;

export function saveGame(rec) {
  const list = listGames().filter((g) => g.id !== rec.id);
  list.unshift(rec);
  store.set('history', list.slice(0, 50));
}

export function playerName() {
  return store.get('name', '') || '';
}

export function clientToken() {
  let t = store.get('token');
  if (!t) {
    t = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    store.set('token', t);
  }
  return t;
}
