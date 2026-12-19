// Configurazione del collegamento tra i browser.
//
// Il collegamento diretto (WebRTC) a volte è bloccato dalla rete di uno dei due
// giocatori (dati mobili, alcuni router). In quel caso le mosse passano da un
// server "ponte" (TURN). Qui si configura quale usare.

/**
 * Indirizzo da cui scaricare le credenziali TURN di Metered (piano gratuito).
 * Formato: https://NOMEAPP.metered.live/api/v1/turn/credentials?apiKey=CHIAVE
 * Lasciare vuoto per non usare il ponte.
 */
export const TURN_CREDENTIALS_URL = 'https://scacchi-amici.metered.live/api/v1/turn/credentials?apiKey=45e08e36f06a2d9c955e04e26ffadd28c366';

/** Server STUN pubblici e gratuiti: aiutano a trovare il percorso diretto. */
export const STUN_SERVERS = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];
