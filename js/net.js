// Collegamento diretto tra i due browser con PeerJS (WebRTC).
// Il server pubblico gratuito di PeerJS serve solo a far "trovare" i due giocatori;
// le mosse poi viaggiano direttamente da un browser all'altro.
/* global Peer */

const PREFIX = 'scacchi-amici-';
const PING_EVERY = 4000;
const TIMEOUT = 14000;

export class Link {
  /**
   * @param {{role:'host'|'guest', peerId:string, onMessage:(msg:any, conn:any)=>void, onStatus:(s:string, err?:any)=>void}} o
   */
  constructor({ role, peerId, onMessage, onStatus }) {
    this.role = role;
    this.peerId = PREFIX + peerId;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.conn = null;
    this.dead = false;
    this.lastSeen = 0;
    if (typeof Peer === 'undefined') {
      onStatus('error', new Error('Libreria PeerJS non caricata'));
      return;
    }
    role === 'host' ? this.#host() : this.#join();
    this.pinger = setInterval(() => this.#heartbeat(), PING_EVERY);
  }

  get connected() { return !!(this.conn && this.conn.open); }

  #host() {
    const peer = (this.peer = new Peer(this.peerId));
    peer.on('open', () => this.onStatus(this.connected ? 'connected' : 'waiting'));
    peer.on('connection', (c) => this.#wire(c));
    this.#common(peer);
  }

  #join() {
    const peer = (this.peer = new Peer());
    peer.on('open', () => this.#connect());
    this.#common(peer);
  }

  #common(peer) {
    peer.on('disconnected', () => {
      if (this.dead) return;
      setTimeout(() => { if (!this.dead && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 2000);
    });
    peer.on('error', (err) => {
      if (this.dead) return;
      if (err.type === 'unavailable-id') {
        // Succede ricaricando la pagina: l'ID vecchio non è ancora stato liberato.
        this.onStatus('id-busy');
        peer.destroy();
        setTimeout(() => { if (!this.dead) this.#host(); }, 3000);
      } else if (err.type === 'peer-unavailable') {
        this.onStatus('host-offline');
        this.#retry();
      } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error' || err.type === 'socket-closed') {
        this.onStatus('server-problem', err);
      } else if (err.type === 'browser-incompatible') {
        this.onStatus('error', err);
      } else {
        console.warn('PeerJS:', err.type, err);
      }
    });
  }

  #connect() {
    if (this.dead || this.connected || !this.peer || this.peer.destroyed) return;
    const c = this.peer.connect(this.peerId, { reliable: true });
    this.#wire(c);
    // se la connessione non si apre entro un po', riprova
    clearTimeout(this.openTimer);
    this.openTimer = setTimeout(() => { if (!c.open && !this.dead) { c.close(); this.#retry(); } }, 10000);
  }

  #retry() {
    if (this.role !== 'guest' || this.dead) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.#connect(), 3000);
  }

  #wire(c) {
    c.on('open', () => {
      if (this.role === 'guest') {
        clearTimeout(this.openTimer);
        this.#setPrimary(c);
      }
      // l'host aspetta il messaggio "hello" prima di accettare la connessione
    });
    c.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (c === this.conn) this.lastSeen = Date.now();
      if (msg.type === 'ping') return;
      if (c !== this.conn && msg.type !== 'hello') return; // ignora connessioni non accettate
      this.onMessage(msg, c);
    });
    c.on('close', () => this.#lost(c));
    c.on('error', () => this.#lost(c));
  }

  #setPrimary(c) {
    const old = this.conn;
    this.conn = c;
    this.lastSeen = Date.now();
    if (old && old !== c) { try { old.close(); } catch { /* ignora */ } }
    this.onStatus('connected');
  }

  #lost(c) {
    if (c !== this.conn) return;
    this.conn = null;
    if (this.dead) return;
    this.onStatus('disconnected');
    this.#retry();
  }

  #heartbeat() {
    if (!this.conn) return;
    if (Date.now() - this.lastSeen > TIMEOUT) {
      const c = this.conn;
      try { c.close(); } catch { /* ignora */ }
      this.#lost(c);
      return;
    }
    this.send({ type: 'ping' });
  }

  /** L'host accetta l'amico che ha mandato "hello". */
  accept(c) { this.#setPrimary(c); }

  /** L'host rifiuta un terzo giocatore. */
  reject(c) {
    try { c.send({ type: 'full' }); } catch { /* ignora */ }
    setTimeout(() => { try { c.close(); } catch { /* ignora */ } }, 500);
  }

  send(msg) {
    if (!this.connected) return false;
    try { this.conn.send(msg); return true; } catch { return false; }
  }

  /** L'ospite smette di riprovare (es. partita occupata). */
  stop() { this.dead = true; clearTimeout(this.retryTimer); }

  destroy() {
    this.dead = true;
    clearInterval(this.pinger);
    clearTimeout(this.retryTimer);
    clearTimeout(this.openTimer);
    try { this.peer?.destroy(); } catch { /* ignora */ }
  }
}
