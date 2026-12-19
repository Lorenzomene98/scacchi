// Scacchiera interattiva: clic o trascinamento, evidenziazioni, frecce, promozione.
export const pieceUrl = (color, type) => `vendor/pieces/${color}${type.toUpperCase()}.svg`;
const FILES = 'abcdefgh';
const SVGNS = 'http://www.w3.org/2000/svg';
const ARROW_COLORS = { green: '#2e9e5b', red: '#d03a2e', blue: '#3a78c8' };

export class Board {
  /**
   * @param {HTMLElement} root
   * @param {{onMove?: (m: {from:string,to:string,promotion?:string}) => void}} opts
   */
  constructor(root, { onMove } = {}) {
    this.root = root;
    this.onMove = onMove || (() => {});
    this.chess = null;
    this.orientation = 'w';
    this.interactive = null; // 'w' | 'b' | 'both' | null
    this.lastMove = null;
    this.arrows = [];
    this.badge = null; // { square, text, cls }
    this.selected = null;
    this.drag = null;

    root.replaceChildren();
    root.classList.add('board');
    this.grid = document.createElement('div');
    this.grid.className = 'grid';
    this.svg = document.createElementNS(SVGNS, 'svg');
    this.svg.setAttribute('viewBox', '0 0 800 800');
    this.svg.classList.add('arrows');
    this.promo = document.createElement('div');
    this.promo.className = 'promo';
    this.promo.hidden = true;
    root.append(this.grid, this.svg, this.promo);

    this.ac = new AbortController();
    const sig = { signal: this.ac.signal };
    this.grid.addEventListener('pointerdown', (e) => this.#down(e), sig);
    window.addEventListener('pointermove', (e) => this.#move(e), sig);
    window.addEventListener('pointerup', (e) => this.#up(e), sig);
    window.addEventListener('pointercancel', () => { this.drag = null; this.render(); }, sig);
  }

  destroy() { this.ac.abort(); }

  set(opts) {
    for (const k of ['chess', 'orientation', 'interactive', 'lastMove', 'arrows', 'badge']) {
      if (opts[k] !== undefined) this[k] = opts[k];
    }
    this.selected = null;
    this.promo.hidden = true;
    this.render();
  }

  // ---------- coordinate ----------
  #toDisplay(sq) {
    const f = FILES.indexOf(sq[0]);
    const r = Number(sq[1]) - 1;
    return this.orientation === 'w' ? { x: f, y: 7 - r } : { x: 7 - f, y: r };
  }

  #fromDisplay(x, y) {
    const f = this.orientation === 'w' ? x : 7 - x;
    const r = this.orientation === 'w' ? 7 - y : y;
    return FILES[f] + (r + 1);
  }

  #squareAt(cx, cy) {
    const rect = this.grid.getBoundingClientRect();
    const x = Math.floor(((cx - rect.left) / rect.width) * 8);
    const y = Math.floor(((cy - rect.top) / rect.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    return this.#fromDisplay(x, y);
  }

  // ---------- regole ----------
  #canMoveFrom(sq) {
    if (!this.chess || !this.interactive) return false;
    const p = this.chess.get(sq);
    if (!p || p.color !== this.chess.turn()) return false;
    return this.interactive === 'both' || this.interactive === p.color;
  }

  #targets(from) {
    return from ? this.chess.moves({ square: from, verbose: true }) : [];
  }

  #isTarget(sq) {
    return this.#targets(this.selected).some((m) => m.to === sq);
  }

  #tryMove(from, to) {
    const moves = this.#targets(from).filter((m) => m.to === to);
    if (!moves.length) return;
    if (moves.some((m) => m.promotion)) {
      this.#askPromotion(from, to, moves[0].color);
      return;
    }
    this.selected = null;
    this.onMove({ from, to });
  }

  #askPromotion(from, to, color) {
    this.promo.replaceChildren();
    for (const p of ['q', 'r', 'b', 'n']) {
      const b = document.createElement('button');
      b.innerHTML = `<div class="p-img" style="background-image:url(${pieceUrl(color, p)})"></div>`;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.promo.hidden = true;
        this.selected = null;
        this.onMove({ from, to, promotion: p });
      });
      this.promo.append(b);
    }
    this.promo.onclick = () => { this.promo.hidden = true; this.selected = null; this.render(); };
    this.promo.hidden = false;
  }

  // ---------- input ----------
  #down(e) {
    if (e.button !== 0 || !this.promo.hidden) return;
    const sq = this.#squareAt(e.clientX, e.clientY);
    if (!sq) return;
    if (this.selected && sq !== this.selected && this.#isTarget(sq)) {
      e.preventDefault();
      this.#tryMove(this.selected, sq);
      return;
    }
    if (this.#canMoveFrom(sq)) {
      e.preventDefault();
      const wasSelected = this.selected === sq;
      this.selected = sq;
      this.render();
      const el = this.grid.querySelector(`[data-sq="${sq}"] .piece`);
      this.drag = { from: sq, el, x: e.clientX, y: e.clientY, moved: false, wasSelected };
    } else if (this.selected) {
      this.selected = null;
      this.render();
    }
  }

  #move(e) {
    const d = this.drag;
    if (!d || !d.el) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    d.moved = true;
    d.el.classList.add('dragging');
    d.el.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  #up(e) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (!d.moved) {
      // clic sul pezzo già selezionato: deseleziona
      if (d.wasSelected) { this.selected = null; this.render(); }
      return;
    }
    const sq = this.#squareAt(e.clientX, e.clientY);
    if (sq && sq !== d.from && this.#isTarget(sq)) this.#tryMove(d.from, sq);
    else this.render();
  }

  // ---------- disegno ----------
  render() {
    if (!this.chess) return;
    const c = this.chess;
    const targets = new Map(this.#targets(this.selected).map((m) => [m.to, m]));
    let checkSq = null;
    if (c.inCheck()) {
      const t = c.turn();
      for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === t) checkSq = p.square;
    }

    const frag = document.createDocumentFragment();
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const sq = this.#fromDisplay(x, y);
        const fi = FILES.indexOf(sq[0]);
        const ri = Number(sq[1]) - 1;
        const el = document.createElement('div');
        el.className = 'sq ' + ((fi + ri) % 2 ? 'light' : 'dark');
        el.dataset.sq = sq;
        if (this.lastMove && (sq === this.lastMove.from || sq === this.lastMove.to)) el.classList.add('last');
        if (sq === this.selected) el.classList.add('sel');
        if (sq === checkSq) el.classList.add('check');
        const tm = targets.get(sq);
        if (tm) {
          el.classList.add('target');
          if (tm.captured) el.classList.add('capture');
        }
        if (x === 0) el.insertAdjacentHTML('beforeend', `<span class="coord rank">${sq[1]}</span>`);
        if (y === 7) el.insertAdjacentHTML('beforeend', `<span class="coord file">${sq[0]}</span>`);
        const p = c.get(sq);
        if (p) el.insertAdjacentHTML('beforeend', `<div class="piece" style="background-image:url(${pieceUrl(p.color, p.type)})"></div>`);
        if (this.badge && this.badge.square === sq) {
          el.insertAdjacentHTML('beforeend', `<div class="badge kb ${this.badge.cls}">${this.badge.text}</div>`);
        }
        frag.append(el);
      }
    }
    this.grid.replaceChildren(frag);
    this.#renderArrows();
  }

  #renderArrows() {
    this.svg.replaceChildren();
    const defs = document.createElementNS(SVGNS, 'defs');
    this.svg.append(defs);
    for (const a of this.arrows || []) {
      const color = ARROW_COLORS[a.color] || a.color || ARROW_COLORS.green;
      const id = 'ah-' + (a.color || 'g');
      if (!defs.querySelector('#' + id)) {
        const m = document.createElementNS(SVGNS, 'marker');
        m.setAttribute('id', id);
        m.setAttribute('viewBox', '0 0 10 10');
        m.setAttribute('refX', '5');
        m.setAttribute('refY', '5');
        m.setAttribute('markerWidth', '3.2');
        m.setAttribute('markerHeight', '3.2');
        m.setAttribute('orient', 'auto');
        const path = document.createElementNS(SVGNS, 'path');
        path.setAttribute('d', 'M0,0 L10,5 L0,10 z');
        path.setAttribute('fill', color);
        m.append(path);
        defs.append(m);
      }
      const p1 = this.#toDisplay(a.from);
      const p2 = this.#toDisplay(a.to);
      const x1 = p1.x * 100 + 50, y1 = p1.y * 100 + 50;
      let x2 = p2.x * 100 + 50, y2 = p2.y * 100 + 50;
      const len = Math.hypot(x2 - x1, y2 - y1);
      x2 -= ((x2 - x1) / len) * 22;
      y2 -= ((y2 - y1) / len) * 22;
      const line = document.createElementNS(SVGNS, 'line');
      Object.entries({ x1, y1, x2, y2, stroke: color, 'stroke-width': 16, 'stroke-linecap': 'round', opacity: 0.8, 'marker-end': `url(#${id})` })
        .forEach(([k, v]) => line.setAttribute(k, v));
      this.svg.append(line);
    }
  }
}
