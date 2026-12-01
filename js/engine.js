// Stockfish (WebAssembly) in un Web Worker: gira nel browser, niente server.
export class Engine {
  constructor() {
    this.worker = new Worker('vendor/stockfish.js');
    this.listeners = new Set();
    this.worker.onmessage = (e) => {
      const line = typeof e.data === 'string' ? e.data : '';
      for (const fn of [...this.listeners]) fn(line);
    };
  }

  send(cmd) { this.worker.postMessage(cmd); }

  waitFor(pred) {
    return new Promise((resolve) => {
      const fn = (line) => {
        if (pred(line)) { this.listeners.delete(fn); resolve(line); }
      };
      this.listeners.add(fn);
    });
  }

  async init() {
    this.send('uci');
    await this.waitFor((l) => l === 'uciok');
    this.send('setoption name Hash value 32');
    this.send('ucinewgame');
    this.send('isready');
    await this.waitFor((l) => l === 'readyok');
  }

  /**
   * Valuta una posizione. Il punteggio è dal punto di vista di chi muove.
   * @returns {Promise<{cp:number|null, mate:number|null, best:string|null, pv:string[]}>}
   */
  async analyse(fen, depth) {
    let info = { cp: null, mate: null, pv: [] };
    const onInfo = (line) => {
      if (!line.startsWith('info') || !line.includes(' pv ')) return;
      if (/ multipv (?!1 )/.test(line)) return;
      if (/ (lowerbound|upperbound)/.test(line)) return;
      const sc = line.match(/ score (cp|mate) (-?\d+)/);
      if (!sc) return;
      const pv = line.split(' pv ')[1].trim().split(/\s+/);
      info = sc[1] === 'cp' ? { cp: +sc[2], mate: null, pv } : { cp: null, mate: +sc[2], pv };
    };
    this.listeners.add(onInfo);
    this.send('position fen ' + fen);
    this.send('go depth ' + depth);
    const bm = await this.waitFor((l) => l.startsWith('bestmove'));
    this.listeners.delete(onInfo);
    const best = bm.split(/\s+/)[1];
    return { ...info, best: best && best !== '(none)' ? best : null };
  }

  stop() { this.send('stop'); }

  terminate() {
    try { this.worker.terminate(); } catch { /* ignora */ }
    this.listeners.clear();
  }
}
