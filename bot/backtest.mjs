// Test sur le passé : rejoue le VRAI cerveau du bot (strategy.mjs) jour après jour sur l'historique réel Kraken.
// Chaque jour est rejoué en 4 moments (ouverture, plus bas/plus haut, clôture) pour que les stop-loss se déclenchent comme en vrai.
// Usage : node bot/backtest.mjs   (lit docs/backtest/historique.json, écrit docs/backtest/resultats.json)
import { readFile, writeFile } from 'node:fs/promises';
import { CONFIG } from './config.mjs';
import { etatInitial, passage } from './strategy.mjs';
import { guichetSimulation } from './exchange.mjs';

const JOUR = 86400;
const BASE = structuredClone(CONFIG);
const hist = JSON.parse(await readFile(new URL('../docs/backtest/historique.json', import.meta.url), 'utf8'));
const btc = hist.coins.find((c) => c.id === 'bitcoin');
const index = hist.coins.map((c) => ({ ...c, parJour: new Map(c.jours.map((j, i) => [j[0], i])) }));
const jours = btc.jours.map((j) => j[0]);
const ECHAUFFEMENT = 100; // jours d'historique nécessaires avant de commencer

const moy = (a) => a.reduce((s, x) => s + x, 0) / a.length;
function vol30(cl, i) {
  if (i < 31) return null;
  const r = [];
  for (let k = i - 29; k <= i - 1; k++) r.push(Math.log(cl[k] / cl[k - 1]));
  const m = moy(r);
  return Math.sqrt(moy(r.map((x) => (x - m) ** 2)));
}

function marchesDuMoment(t, etape, univers) {
  const out = [];
  for (const c of index) {
    if (c.rang > univers && c.id !== 'bitcoin') continue;
    const i = c.parJour.get(t);
    if (i == null || i < 8) continue;
    const [, o, h, l, cl] = c.jours[i];
    const chemin = cl >= o ? [o, l, h, cl] : [o, h, l, cl];
    const px = chemin[etape];
    const closes = c.jours.map((j) => j[4]);
    const spark = [];
    for (let k = i - 6; k <= i - 1; k++) for (let n = 0; n < 24; n++) spark.push(closes[k]);
    for (let n = 0; n < 24; n++) spark.push(px);
    const ch = (n) => (i - n >= 0 ? (px / closes[i - n] - 1) * 100 : null);
    const m = { id: c.id, symbol: c.symbol, name: c.name, market_cap_rank: c.rang, current_price: px, total_volume: 1e12, sparkline_in_7d: { price: spark }, price_change_percentage_24h_in_currency: ch(1), price_change_percentage_7d_in_currency: ch(7), price_change_percentage_30d_in_currency: ch(30), volJour: vol30(closes, i) };
    if (c.id === 'bitcoin') {
      m.moyennes = {};
      for (const n of [20, 50, 100]) if (i >= n) m.moyennes[n] = (closes.slice(i - n + 1, i).reduce((s, x) => s + x, 0) + px) / n;
    }
    out.push(m);
  }
  return out;
}

export async function simuler(reglages = {}, debut = ECHAUFFEMENT, fin = jours.length) {
  for (const k of Object.keys(CONFIG)) delete CONFIG[k];
  Object.assign(CONFIG, structuredClone(BASE), structuredClone(reglages));
  const univers = reglages.univers ?? BASE.univers;
  const t0 = jours[debut] * 1000;
  const etat = etatInitial(t0);
  const guichet = guichetSimulation();
  let nbAchats = 0;
  const ventes = [];
  const executer = (o) => { if (o.cote === 'achat') nbAchats++; return guichet(o); };
  for (let d = debut; d < fin; d++) {
    for (let e = 0; e < 4; e++) {
      const now = (jours[d] + [1, 8, 16, 23][e] * 3600) * 1000;
      const iso = new Date(now).toISOString();
      await passage(etat, marchesDuMoment(jours[d], e, univers), now, executer);
      for (const tr of etat.trades) { if (tr.t !== iso) break; if (tr.cote === 'vente') ventes.push(tr); }
    }
  }
  const h = etat.historique;
  let pic = 0, pire = 0, picB = 0, pireB = 0;
  for (const p of h) {
    pic = Math.max(pic, p.v); pire = Math.min(pire, p.v / pic - 1);
    if (p.btc) { picB = Math.max(picB, p.btc); pireB = Math.min(pireB, p.btc / picB - 1); }
  }
  const quotidien = h.filter((_, i) => i % 4 === 3).map((p) => p.v);
  const rend = quotidien.slice(1).map((v, i) => v / quotidien[i] - 1);
  const m = moy(rend), sd = Math.sqrt(moy(rend.map((x) => (x - m) ** 2)));
  return {
    du: new Date(jours[debut] * 1000).toISOString().slice(0, 10), au: new Date(jours[fin - 1] * 1000).toISOString().slice(0, 10),
    resultat: +(etat.valeur / etat.totalDepose - 1).toFixed(4), pireBaisse: +pire.toFixed(4),
    bitcoinSeul: +(h.at(-1).btc / etat.totalDepose - 1).toFixed(4), pireBaisseBitcoin: +pireB.toFixed(4),
    sharpe: sd ? +((m / sd) * Math.sqrt(365)).toFixed(2) : 0,
    achats: nbAchats, ventes: ventes.length, gagnantes: ventes.filter((v) => v.resultat > 0).length,
    frais: +(etat.fraisTotal / etat.totalDepose).toFixed(4),
  };
}

export const VARIANTES = {
  actuel: {},
  'filtre Bitcoin moyenne 50 j': { filtreMarche: 50 },
  'filtre Bitcoin moyenne 100 j': { filtreMarche: 100 },
  'sans filtre de marché': { filtreMarche: 'aucun' },
  'stop selon agitation': { stopVolatilite: { k: 2.5, min: 0.06, max: 0.25 } },
  'classement ajusté au risque': { scoreAjusteVol: true },
  'trailing large (25 % / 20 %)': { vente: { ...BASE.vente, declencheTrailing: 0.25, trailing: 0.20 } },
  'trailing serré (10 % / 8 %)': { vente: { ...BASE.vente, declencheTrailing: 0.10, trailing: 0.08 } },
  'sans sortie au bout de 14 j': { vente: { ...BASE.vente, joursSansProgres: 9999 } },
  '5 positions plus grosses': { maxPositions: 5, maxParPosition: 0.2 },
  'réserve 5 %': { reserveMin: 0.05 },
  'top 100 seulement': { univers: 100 },
  'jusqu’au top 500 (moins connues)': { univers: 500, maxPetites: 0.4 },
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const choix = process.env.VARIANTES ? JSON.parse(process.env.VARIANTES) : VARIANTES;
  const milieu = Math.floor((ECHAUFFEMENT + jours.length) / 2);
  const res = {};
  for (const [nom, r] of Object.entries(choix)) {
    res[nom] = { complet: await simuler(r), periode1: await simuler(r, ECHAUFFEMENT, milieu), periode2: await simuler(r, milieu) };
    const f = (x) => `${(x * 100).toFixed(1).padStart(6)} %`;
    const c = res[nom];
    console.log(`${nom.padEnd(34)} total ${f(c.complet.resultat)} | pire baisse ${f(c.complet.pireBaisse)} | P1 ${f(c.periode1.resultat)} P2 ${f(c.periode2.resultat)} | ventes ${c.complet.ventes} (${c.complet.gagnantes} gagnantes) | sharpe ${c.complet.sharpe}`);
  }
  const b = res[Object.keys(res)[0]];
  console.log(`Bitcoin seul : total ${(b.complet.bitcoinSeul * 100).toFixed(1)} % (pire baisse ${(b.complet.pireBaisseBitcoin * 100).toFixed(1)} %), P1 ${(b.periode1.bitcoinSeul * 100).toFixed(1)} %, P2 ${(b.periode2.bitcoinSeul * 100).toFixed(1)} %`);
  await writeFile(new URL('../docs/backtest/resultats.json', import.meta.url), JSON.stringify({ calcule: new Date().toISOString(), source: hist.source, res }, null, 1));
}
