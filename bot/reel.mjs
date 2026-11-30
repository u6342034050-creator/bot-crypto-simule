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
import { etatInitial, passage, deposer, migrer } from './strategy.mjs';
import { chargerPaires } from './marche.mjs';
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
// Elles deviennent des positions du bot (prix d'achat = prix du jour) : il les garde si elles font partie de sa
// stratégie (ex. Bitcoin en tendance haussière), sinon il les revend et réinvestit selon ses règles.
function adopter(etat, s, paires, prix, now, plafond) {
  const parBase = Object.fromEntries(Object.entries(paires).map(([sym, p]) => [p.base, sym]));
  for (const [actif, qteTxt] of Object.entries(s)) {
    const sym = parBase[actif];
    const qte = Number(qteTxt);
    if (!sym || !(qte > 0)) continue; // euros, cryptos stakées (.S, .F...) ou sans paire EUR : ignorées
    const px = prix[sym]?.closes.at(-1);
    if (!px) continue;
    const valeur = qte * px;
    if (valeur < 5 || etat.totalDepose + valeur > plafond) continue;
    const cat = CONFIG.noyau.actifs.includes(sym) ? 'noyau' : 'adoptée';
    etat.positions[sym] = { id: sym, symbole: sym, nom: sym, categorie: cat, date: new Date(now).toISOString(), prixAchat: px, quantite: qte, cout: valeur, plusHaut: px, dernierPrix: px, stopLoss: null, adoptee: true };
    etat.totalDepose += valeur;
    etat.plusHaut += valeur;
    etat.depots.push({ t: new Date(now).toISOString(), montant: valeur, note: `crypto adoptée : ${sym}` });
    etat.messages.unshift({ t: new Date(now).toISOString(), texte: `Le bot reprend tes ${sym} déjà présents sur Kraken.` });
  }
}

export async function passageReel({ marche, fictif, now }) {
  if (feuxRouges().length) return null;
  const d = await decision(fictif, now);
  if (!d?.reel) return null;

  const plafond = plafondReel();
  const paires = await pairesEur();
  const s = await soldes();
  const eur = soldeEur(s);
  const prixBtc = marche.paires.BTC.closes.at(-1);
  // Prix de tout ce qui est sur le compte et de ce que détient le portefeuille réel (s'il manque au marché du jour)
  const parBase = Object.fromEntries(Object.entries(paires).map(([sym, p]) => [p.base, sym]));

  let etat;
  try {
    etat = migrer(dechiffrer(await readFile(FICHIER, 'utf8')));
  } catch {
    etat = etatInitial(now);
    Object.assign(etat, { cash: 0, totalDepose: 0, capitalDepart: 0, plusHaut: 0, depots: [], btcUnites: null });
    etat.messages.unshift({ t: new Date(now).toISOString(), texte: `Mode réel allumé sur Kraken, plafond ${plafond === Infinity ? 'tous les euros du compte' : plafond + ' €'}.` });
    if (CONFIG.adopterCryptosExistantes) {
      await chargerPaires(Object.keys(s).map((a) => parBase[a]).filter(Boolean), marche.liste ?? {}, marche.paires);
      adopter(etat, s, paires, marche.paires, now, plafond);
    }
  }
  await chargerPaires(Object.keys(etat.positions), marche.liste ?? {}, marche.paires);
  etat.mode = 'reel';
  // Mêmes pépites que le portefeuille fictif (choisies en même temps, sur les mêmes chiffres)
  etat.selection = structuredClone(fictif.selection ?? []);
  etat.dernierChoix = fictif.dernierChoix ?? null;
  await chargerPaires(etat.selection.map((c) => c.symbole), marche.liste ?? {}, marche.paires);

  // Budget : on complète jusqu'au plafond avec les euros disponibles sur Kraken
  const manque = plafond - etat.totalDepose;
  const disponible = eur - etat.cash;
  if (manque > 0 && disponible >= 1) deposer(etat, Math.min(manque, disponible), now, prixBtc, 'budget réel sur Kraken');
  etat.cash = Math.min(etat.cash, eur); // jamais plus que les euros réellement présents

  await passage(etat, marche, now, guichetKraken(paires, s));
  await writeFile(FICHIER, chiffrer(etat));
  await writeFile(PUBLIC, JSON.stringify(resumePublic(etat, d)));
  return etat;
}

// Ce que le bot fait sur Kraken, publiable : uniquement des pourcentages, des noms de cryptos et des raisons.
// Jamais de montant ni de quantité (le dépôt est public).
const PUBLIC = new URL('../docs/data/reel.json', import.meta.url);
export function resumePublic(e, d) {
  const pct = (x) => +x.toFixed(4);
  const valeur = e.valeur || 0;
  return {
    actif: true, depuis: e.debut, decision: d, misAJour: e.dernierPassage, climatMarche: e.climat,
    resultatPct: e.totalDepose ? pct(valeur / e.totalDepose - 1) : 0,
    siBitcoinSeulPct: e.totalDepose && e.historique.at(-1)?.btc ? pct(e.historique.at(-1).btc / e.totalDepose - 1) : null,
    partEnEuros: valeur ? pct(Math.max(0, e.cash) / valeur) : 1,
    positions: Object.values(e.positions).map((p) => ({ symbole: p.symbole, categorie: p.categorie, depuis: p.date, part: valeur ? pct((p.quantite * p.dernierPrix) / valeur) : 0, resultatPct: pct((p.quantite * p.dernierPrix) / p.cout - 1) })),
    operations: e.trades.slice(0, 100).map((t) => ({ t: t.t, cote: t.cote, symbole: t.symbole, categorie: t.categorie, raison: t.raison, resultatPct: t.resultatPct != null ? pct(t.resultatPct) : null })),
    pepitesDeLaSemaine: e.selection ?? [],
    courbe: e.historique.filter((_, i, a) => i % 6 === 0 || i === a.length - 1).map((h) => ({ t: h.t, bot: pct(h.v / h.depose - 1), bitcoin: h.btc ? pct(h.btc / h.depose - 1) : null })),
  };
}

// Tant que le réel n'est pas allumé : on publie seulement la date prévue et la décision
export async function publierAttente(now) {
  let d = null;
  try { d = JSON.parse(await readFile(ACTIVATION, 'utf8')); } catch {}
  if (d?.reel) return; // réel allumé : on garde le dernier résumé réel même si ce passage a échoué
  await writeFile(PUBLIC, JSON.stringify({ actif: false, activationPrevue: CONFIG.activationReel, decision: d, misAJour: new Date(now).toISOString() }));
}
