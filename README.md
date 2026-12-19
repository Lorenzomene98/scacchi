# Scacchi tra amici

Web app leggera per giocare a scacchi con gli amici e analizzare le partite. Gratuita, senza server propri e senza registrazione.

## Cosa fa

- **Partita online via link**: crei la partita, mandi il link, l'amico lo apre e si gioca. Colore e tempo (opzionale) si scelgono all'inizio.
- **Partita sullo stesso dispositivo**.
- **Durante la partita**: offerta di patta, abbandono, rivincita (con i colori invertiti) e riconnessione automatica se cade la linea.
- **Analisi post-partita con Stockfish** (gira nel browser):
  - valutazione di ogni mossa (migliore, ottima, buona, imprecisione ?!, errore ?, errore grave ??), spiegata a parole: cosa si perde e cosa conveniva giocare;
  - mossa migliore e linea consigliata, con frecce sulla scacchiera;
  - grafico del vantaggio e barra di valutazione;
  - precisione % di ciascun giocatore, tabella delle mosse e «momenti chiave» con gli errori più importanti;
  - scheda «Come leggere» che spiega simboli, valutazione e grafico.
- **Partite recenti** salvate nel browser, più l'import di un PGN qualsiasi da analizzare.

## Provarla sul computer

Serve un piccolo server locale, perché aprire `index.html` con un doppio clic non basta. Dalla cartella del progetto:

```powershell
python -m http.server 8123
```

Poi apri http://localhost:8123

## Pubblicarla gratis (GitHub Pages)

1. Crea un repository su GitHub e carica tutti i file di questa cartella.
2. Nel repository vai su **Settings → Pages**, scegli "Deploy from a branch", branch `main` e cartella `/ (root)`.
3. Dopo un minuto il sito è online, all'indirizzo `https://<tuo-utente>.github.io/<nome-repo>/`.

## Come funziona

| Parte | File |
|---|---|
| Regole degli scacchi | `vendor/chess.js` (chess.js 1.0.0) |
| Collegamento tra i browser | `vendor/peerjs.min.js` (PeerJS 1.5.4) + `js/net.js` |
| Motore di analisi | `vendor/stockfish.js` + `stockfish.wasm` (Stockfish 10, WebAssembly) + `js/engine.js` |
| Scacchiera | `js/board.js` |
| Logica della partita | `js/game.js` |
| Analisi | `js/analysis.js` |

Le mosse viaggiano direttamente da un browser all'altro. Il server pubblico gratuito di PeerJS serve solo a far "trovare" i due giocatori. Chi crea la partita ne tiene lo stato: se ricarica la pagina, la partita riprende.

## Crediti

- Pezzi degli scacchi: set "cburnett" di Colin M.L. Burnett (GPLv2+), presi da [lichess](https://github.com/lichess-org/lila).
- Motore: [Stockfish](https://stockfishchess.org/) (GPLv3), versione JavaScript/WebAssembly di nmrugg.
- Regole: [chess.js](https://github.com/jhlywa/chess.js). Collegamento: [PeerJS](https://peerjs.com/).
