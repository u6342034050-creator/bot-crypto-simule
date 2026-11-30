// Prix du marché, directement chez Kraken (là où le bot achète et vend), en euros.
// Renvoie { paires: { BTC: { closes, volumes }, ... } } : clôtures quotidiennes, la dernière = prix actuel.
import { CONFIG } from './config.mjs';
import { exclu, moyenneMobile } from './strategy.mjs';

const BASE = 'https://api.kraken.com/0/public';
const UA = { 'user-agent': 'bot-crypto-simule' };
const alias = { XBT: 'BTC', XDG: 'DOGE' };
const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function publique(chemin) {
  for (let essai = 1; essai <= 4; essai++) {
    try {
      const r = await fetch(BASE + chemin, { headers: UA });
      const j = await r.json();
      if (r.ok && !j.error?.length) return j.result;
      console.log(`Kraken ${chemin} : ${r.status} ${(j.error ?? []).join(', ')}`);
    } catch (e) { console.log(`Kraken ${chemin} : ${e.message}`); }
    await attendre(3000 * essai);
  }
  throw new Error(`Kraken ${chemin} indisponible`);
}

// Toutes les paires en euros : symbole -> nom de paire Kraken
export async function listePaires() {
  const r = await publique('/AssetPairs');
  const liste = {};
  for (const [cle, p] of Object.entries(r)) {
    const [b, q] = (p.wsname || '').split('/');
    if (q !== 'EUR' || !b || ['delisted', 'cancel_only', 'reduce_only'].includes(p.status)) continue;
    liste[alias[b] || b] = { paire: p.altname, cle };
  }
  return liste;
}

async function journalier(paire) {
  const r = await publique(`/OHLC?pair=${paire}&interval=1440`);
  const k = Object.keys(r).find((x) => x !== 'last');
  const jours = r[k].slice(-120);
  return { closes: jours.map((j) => Number(j[4])), volumes: jours.map((j) => Number(j[6]) * Number(j[4])) };
}

export async function chargerPaires(symboles, liste, paires = {}) {
  for (const s of symboles) {
    if (paires[s] || !liste[s]) continue;
    try { paires[s] = await journalier(liste[s].paire); } catch (e) { console.log(`${s} : ${e.message}`); }
    await attendre(1100);
  }
  return paires;
}

// Les plus échangées sur 24 h (une seule requête), pour savoir parmi quelles cryptos chercher les pépites
async function plusEchangees(liste, n) {
  const r = await publique('/Ticker');
  const parCle = Object.fromEntries(Object.entries(liste).map(([s, x]) => [x.cle, s]));
  return Object.entries(r)
    .filter(([cle]) => parCle[cle] && !exclu(parCle[cle]))
    .map(([cle, t]) => ({ s: parCle[cle], vol: Number(t.v[1]) * Number(t.p[1]) }))
    .sort((a, b) => b.vol - a.vol)
    .slice(0, n)
    .map((x) => x.s);
}

const semaine = (now) => { const d = new Date(now); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };

// Charge ce dont le bot a besoin pour ce passage : les grosses, les cryptos détenues,
// et (seulement quand il faut choisir les pépites) les plus échangées.
export async function marcheKraken(etat, now, autres = []) {
  const liste = await listePaires();
  const paires = await chargerPaires([...CONFIG.noyau.actifs, ...Object.keys(etat.positions ?? {}), ...(etat.selection ?? []).map((c) => c.symbole), ...autres], liste);
  if (!paires.BTC) throw new Error('prix du Bitcoin indisponible');
  const P = CONFIG.pepites;
  const haussier = paires.BTC.closes.at(-1) > (moyenneMobile(paires.BTC, P.filtreBitcoinJours) ?? Infinity);
  const aChoisir = haussier && P.part > 0 && etat.dernierChoix !== semaine(now) && (new Date(now).getUTCDay() === P.jourChoix || !(etat.selection ?? []).length);
  let pepitesPretes = false;
  if (aChoisir) {
    try { await chargerPaires(await plusEchangees(liste, P.univers + 20), liste, paires); pepitesPretes = true; }
    catch (e) { console.log('Choix des pépites reporté :', e.message); pepitesPretes = false; }
  }
  return { paires, liste, pepitesPretes };
}
