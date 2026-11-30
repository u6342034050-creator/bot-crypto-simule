// Passage en ARGENT RÉEL sur Kraken. Éteint par défaut.
// Il ne s'allume que si :
//  - Chris a posé lui-même les secrets GitHub KRAKEN_API_KEY, KRAKEN_API_SECRET (clé SANS droit de retrait)
//    et PLAFOND_REEL (en euros),
//  - la date CONFIG.activationReel est passée ET le test fictif est réussi à cette date (décision gardée
//    dans docs/data/activation.json, prise une seule fois).
// Le bot ne dépense jamais plus que PLAFOND_REEL et ne vend que les cryptos qu'il a lui-même achetées.
import { readFile, writeFile } from 'node:fs/promises';
import crypto from 'node:crypto';
import { CONFIG } from './config.mjs';
import { etatInitial, passage, deposer, categorieDe } from './strategy.mjs';
import { pairesEur, soldes, soldeEur, guichetKraken } from './kraken.mjs';

const FICHIER = new URL('../docs/data/state-reel.chiffre', import.meta.url);

// Le dépôt est public : l'état réel est chiffré avec une clé tirée du secret Kraken (illisible sans lui)
const cleChiffrement = () => crypto.createHash('sha256').update('etat-reel:' + process.env.KRAKEN_API_SECRET).digest();
function chiffrer(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', cleChiffrement(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}
function dechiffrer(txt) {
  const b = Buffer.from(txt, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', cleChiffrement(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString());
}

// PLAFOND_REEL = un nombre (euros max) ou "tout" (tous les euros présents sur Kraken, y compris ceux ajoutés plus tard)
export function plafondReel() {
  const v = String(process.env.PLAFOND_REEL || '').trim().toLowerCase();
  if (v === 'tout' || v === 'all') return Infinity;
  return Number(v.replace(',', '.'));
}

const ACTIVATION = new URL('../docs/data/activation.json', import.meta.url);

export function feuxRouges() {
  const r = [];
  if (!process.env.KRAKEN_API_KEY || !process.env.KRAKEN_API_SECRET) r.push('clé Kraken absente');
  if (!(plafondReel() > 0)) r.push('plafond absent');
  if (!CONFIG.activationReel) r.push('passage au réel désactivé');
  return r;
}

// Test fictif réussi : pas plus de X % de perte ET au moins aussi bien que le Bitcoin seul
export function testReussi(fictif) {
  const v = fictif.valeur, depose = fictif.totalDepose, btc = fictif.historique.at(-1)?.btc ?? 0;
  const ok = v >= depose * (1 - CONFIG.perteMaxTest) && v >= btc;
  const pct = (x) => `${((x / depose - 1) * 100).toFixed(1)} %`;
  return { ok, raison: `bot ${pct(v)}, Bitcoin seul ${pct(btc)}` };
}

async function decision(fictif, now) {
  try { return JSON.parse(await readFile(ACTIVATION, 'utf8')); } catch {}
  if (now < Date.parse(CONFIG.activationReel)) return null;
  const t = testReussi(fictif);
  const d = { date: new Date(now).toISOString(), reel: t.ok, raison: t.raison };
  await writeFile(ACTIVATION, JSON.stringify(d, null, 1));
  return d;
}

// Chris l'a demandé (30/11/2026) : au premier passage réel, le bot "adopte" les cryptos déjà présentes sur Kraken.
// Elles deviennent des positions du bot (prix d'achat = prix du jour), qu'il pourra revendre selon ses règles.
function adopter(etat, s, paires, data, now, plafond) {
  const parBase = Object.fromEntries(Object.entries(paires).map(([sym, p]) => [p.base, sym]));
  for (const [actif, qteTxt] of Object.entries(s)) {
    const sym = parBase[actif];
    const qte = Number(qteTxt);
    if (!sym || !(qte > 0)) continue; // euros, cryptos stakées (.S, .F...) ou sans paire EUR : ignorées
    const c = data.filter((x) => (x.symbol || '').toUpperCase() === sym).sort((a, b) => (a.market_cap_rank ?? 9e9) - (b.market_cap_rank ?? 9e9))[0];
    if (!c?.current_price) continue;
    const valeur = qte * c.current_price;
    if (valeur < 5 || etat.totalDepose + valeur > plafond) continue;
    const cat = categorieDe(c.market_cap_rank ?? 250);
    etat.positions[c.id] = { id: c.id, symbole: c.symbol, nom: c.name, categorie: cat.nom, rang: c.market_cap_rank, date: new Date(now).toISOString(), prixAchat: c.current_price, quantite: qte, cout: valeur, plusHaut: c.current_price, dernierPrix: c.current_price, stopLoss: c.current_price * (1 - cat.stopLoss), glissement: cat.glissement, adoptee: true };
    etat.totalDepose += valeur;
    etat.plusHaut += valeur;
    etat.depots.push({ t: new Date(now).toISOString(), montant: valeur, note: `crypto adoptée : ${sym}` });
    etat.messages.unshift({ t: new Date(now).toISOString(), texte: `Le bot reprend tes ${c.name} déjà présents sur Kraken.` });
  }
}

export async function passageReel({ data, fictif, now }) {
  if (feuxRouges().length) return null;
  const d = await decision(fictif, now);
  if (!d?.reel) return null;

  const plafond = plafondReel();
  const paires = await pairesEur();
  const s = await soldes();
  const eur = soldeEur(s);
  const prixBtc = data.find((c) => c.id === 'bitcoin')?.current_price;

  let etat;
  try {
    etat = dechiffrer(await readFile(FICHIER, 'utf8'));
  } catch {
    etat = etatInitial(now);
    Object.assign(etat, { cash: 0, totalDepose: 0, capitalDepart: 0, plusHaut: 0, depots: [], btcUnites: null });
    etat.messages.unshift({ t: new Date(now).toISOString(), texte: `Mode réel allumé sur Kraken, plafond ${plafond === Infinity ? 'tous les euros du compte' : plafond + ' €'}.` });
    if (CONFIG.adopterCryptosExistantes) adopter(etat, s, paires, data, now, plafond);
  }
  etat.mode = 'reel';

  // Budget : on complète jusqu'au plafond avec les euros disponibles sur Kraken
  const manque = plafond - etat.totalDepose;
  const disponible = eur - etat.cash;
  if (manque > 0 && disponible >= 1) deposer(etat, Math.min(manque, disponible), now, prixBtc, 'budget réel sur Kraken');
  etat.cash = Math.min(etat.cash, eur); // jamais plus que les euros réellement présents

  await passage(etat, data, now, guichetKraken(paires, s), new Set(Object.keys(paires)));
  await writeFile(FICHIER, chiffrer(etat));
  return etat;
}
