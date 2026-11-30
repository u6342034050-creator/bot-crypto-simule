// Guichet Kraken (argent réel). Ne sert QUE si tous les feux verts sont allumés (voir reel.mjs).
// La clé API doit avoir uniquement : "Query Funds", "Query Open Orders & Trades", "Query Closed Orders & Trades",
// "Create & Modify Orders". JAMAIS "Withdraw Funds".
import crypto from 'node:crypto';

const BASE = 'https://api.kraken.com';
const alias = { XBT: 'BTC', XDG: 'DOGE' };
const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function prive(chemin, params = {}) {
  const cle = process.env.KRAKEN_API_KEY;
  const secret = process.env.KRAKEN_API_SECRET;
  const nonce = (Date.now() * 1000 + Math.floor(Math.random() * 1000)).toString();
  const corps = new URLSearchParams({ nonce, ...params }).toString();
  const hash = crypto.createHash('sha256').update(nonce + corps).digest();
  const signature = crypto.createHmac('sha512', Buffer.from(secret, 'base64')).update(Buffer.concat([Buffer.from(chemin), hash])).digest('base64');
  const r = await fetch(BASE + chemin, {
    method: 'POST',
    headers: { 'API-Key': cle, 'API-Sign': signature, 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'bot-crypto-simule' },
    body: corps,
  });
  const j = await r.json();
  if (j.error?.length) throw new Error(`Kraken ${chemin} : ${j.error.join(', ')}`);
  return j.result;
}

// Paires EUR disponibles : symbole -> { paire, base, decimales, minimum }
export async function pairesEur() {
  const r = await fetch(`${BASE}/0/public/AssetPairs`, { headers: { 'user-agent': 'bot-crypto-simule' } });
  const j = await r.json();
  if (j.error?.length) throw new Error(j.error.join(', '));
  const paires = {};
  for (const p of Object.values(j.result)) {
    const [b, q] = (p.wsname || '').split('/');
    if (q !== 'EUR' || !b || p.status === 'delisted' || p.status === 'cancel_only' || p.status === 'reduce_only') continue;
    paires[alias[b] || b] = { paire: p.altname, base: p.base, decimales: p.lot_decimals, minimum: Number(p.ordermin || 0), coutMin: Number(p.costmin || 0) };
  }
  return paires;
}

export async function soldes() {
  return prive('/0/private/Balance');
}

export function soldeEur(s) {
  return Number(s.ZEUR ?? s.EUR ?? 0);
}

async function attendreOrdre(txid) {
  for (let i = 0; i < 15; i++) {
    await attendre(2000);
    const r = await prive('/0/private/QueryOrders', { txid, trades: 'true' });
    const o = r[txid];
    if (o && (o.status === 'closed' || o.status === 'canceled' || o.status === 'expired')) return o;
  }
  throw new Error(`ordre ${txid} pas exécuté à temps`);
}

// Même interface que le guichet simulation, mais asynchrone et avec les vrais montants exécutés
export function guichetKraken(paires, soldesActuels) {
  return async function executer({ cote, id, symbole, montant, quantite, prix }) {
    const sym = (symbole || id || '').toUpperCase();
    const p = paires[sym];
    if (!p) throw new Error(`${sym} non disponible en euros sur Kraken`);
    const arrondi = (v) => Math.floor(v * 10 ** p.decimales) / 10 ** p.decimales;
    let volume;
    if (cote === 'achat') {
      volume = arrondi((montant * 0.99) / prix); // 1 % de marge pour les frais et le glissement
    } else {
      const detenu = Number(soldesActuels[p.base] ?? 0);
      volume = arrondi(Math.min(quantite, detenu)); // ne vend jamais plus que ce que le bot a acheté
    }
    if (!(volume > 0) || volume < p.minimum || volume * prix < p.coutMin) throw new Error(`${sym} : montant trop petit pour Kraken (minimum ${p.minimum})`);
    const r = await prive('/0/private/AddOrder', { pair: p.paire, type: cote === 'achat' ? 'buy' : 'sell', ordertype: 'market', volume: String(volume) });
    const o = await attendreOrdre(r.txid[0]);
    const vol = Number(o.vol_exec);
    if (!(vol > 0)) throw new Error(`ordre ${sym} non exécuté (${o.status})`);
    const cout = Number(o.cost);
    const frais = Number(o.fee);
    const prixExecute = Number(o.price) || cout / vol;
    if (cote === 'achat') return { prixExecute, frais, quantite: vol, coutTotal: cout + frais, idOrdre: r.txid[0] };
    return { prixExecute, frais, montantNet: cout - frais, quantiteVendue: vol, idOrdre: r.txid[0] };
  };
}
