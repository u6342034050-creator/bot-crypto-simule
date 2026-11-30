// Test sur le passé : rejoue le VRAI cerveau du bot (strategy.mjs) jour après jour sur l'historique réel Kraken.
// Usage : node bot/backtest.mjs   (lit docs/backtest/historique.json, écrit docs/backtest/resultats.json)
// Réglages alternatifs : VARIANTES='{"nom": {"noyau": {...}}}' node bot/backtest.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { CONFIG } from './config.mjs';
import { etatInitial, passage } from './strategy.mjs';
import { guichetSimulation } from './exchange.mjs';

const BASE = structuredClone(CONFIG);
const hist = JSON.parse(await readFile(new URL('../docs/backtest/historique.json', import.meta.url), 'utf8'));
const coins = hist.coins.map((c) => ({ s: c.symbol.toUpperCase(), parJour: new Map(c.jours.map((j, i) => [j[0], i])), closes: c.jours.map((j) => j[4]), volumes: c.jours.map((j) => j[5]) }));
const jours = hist.coins.find((c) => c.id === 'bitcoin').jours.map((j) => j[0]);
const ECHAUFFEMENT = 100; // jours d'historique nécessaires avant de commencer

function marcheDuJour(t) {
  const paires = {};
  for (const c of coins) {
    const i = c.parJour.get(t);
    if (i == null || paires[c.s]) continue;
    const a = Math.max(0, i - 119);
    paires[c.s] = { closes: c.closes.slice(a, i + 1), volumes: c.volumes.slice(a, i + 1) };
  }
  return { paires };
}

const moy = (a) => a.reduce((s, x) => s + x, 0) / a.length;
export async function simuler(reglages = {}, debut = ECHAUFFEMENT, fin = jours.length) {
  for (const k of Object.keys(CONFIG)) delete CONFIG[k];
  Object.assign(CONFIG, structuredClone(BASE));
  for (const [k, v] of Object.entries(structuredClone(reglages))) CONFIG[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...CONFIG[k], ...v } : v;
  const etat = etatInitial(jours[debut] * 1000);
  const executer = guichetSimulation();
  for (let d = debut; d < fin; d++) await passage(etat, marcheDuJour(jours[d]), (jours[d] + 23.5 * 3600) * 1000, executer);
  const h = etat.historique;
  let pic = 0, pire = 0, picB = 0, pireB = 0;
  for (const p of h) {
    pic = Math.max(pic, p.v); pire = Math.min(pire, p.v / pic - 1);
    if (p.btc) { picB = Math.max(picB, p.btc); pireB = Math.min(pireB, p.btc / picB - 1); }
  }
  const rend = h.slice(1).map((p, i) => p.v / h[i].v - 1);
  const m = moy(rend), sd = Math.sqrt(moy(rend.map((x) => (x - m) ** 2)));
  const ventes = etat.trades.filter((t) => t.cote === 'vente');
  return {
    du: new Date(jours[debut] * 1000).toISOString().slice(0, 10), au: new Date(jours[fin - 1] * 1000).toISOString().slice(0, 10),
    resultat: +(etat.valeur / etat.totalDepose - 1).toFixed(4), pireBaisse: +pire.toFixed(4),
    bitcoinSeul: +(h.at(-1).btc / etat.totalDepose - 1).toFixed(4), pireBaisseBitcoin: +pireB.toFixed(4),
    sharpe: sd ? +((m / sd) * Math.sqrt(365)).toFixed(2) : 0,
    ordres: etat.trades.length, ventes: ventes.length, gagnantes: ventes.filter((v) => v.resultat > 0).length,
    frais: +(etat.fraisTotal / etat.totalDepose).toFixed(4),
    courbe: h.filter((_, i) => i % 7 === 0 || i === h.length - 1).map((p) => ({ t: p.t.slice(0, 10), bot: Math.round(p.v), bitcoin: Math.round(p.btc) })),
  };
}

export const VARIANTES = {
  'réglages du bot (80 % noyau, 20 % pépites)': {},
  'noyau seul (100 %)': { noyau: { part: 1 }, pepites: { part: 0 } },
  'moitié noyau, moitié pépites': { noyau: { part: 0.5 }, pepites: { part: 0.5 } },
  'moyenne 30 jours': { noyau: { moyenneJours: 30 } },
  'moyenne 60 jours': { noyau: { moyenneJours: 60 } },
  'noyau avec Solana': { noyau: { actifs: ['BTC', 'ETH', 'SOL'] } },
  '5 pépites': { pepites: { nombre: 5 } },
  'pépites parmi les 80 plus échangées': { pepites: { univers: 80 } },
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const choix = process.env.VARIANTES ? JSON.parse(process.env.VARIANTES) : VARIANTES;
  const milieu = Math.floor((ECHAUFFEMENT + jours.length) / 2);
  const res = {};
  const f = (x) => `${(x * 100).toFixed(1).padStart(6)} %`;
  for (const [nom, r] of Object.entries(choix)) {
    const c = (res[nom] = { complet: await simuler(r), periode1: await simuler(r, ECHAUFFEMENT, milieu), periode2: await simuler(r, milieu) });
    console.log(`${nom.padEnd(44)} total ${f(c.complet.resultat)} | pire baisse ${f(c.complet.pireBaisse)} | P1 ${f(c.periode1.resultat)} P2 ${f(c.periode2.resultat)} | ordres ${c.complet.ordres} | frais ${f(c.complet.frais)}`);
    for (const k of ['periode1', 'periode2']) delete c[k].courbe;
  }
  const b = res[Object.keys(res)[0]];
  console.log(`Bitcoin seul : total ${f(b.complet.bitcoinSeul)} (pire baisse ${f(b.complet.pireBaisseBitcoin)}), P1 ${f(b.periode1.bitcoinSeul)}, P2 ${f(b.periode2.bitcoinSeul)}`);
  if (!process.env.VARIANTES) await writeFile(new URL('../docs/backtest/resultats.json', import.meta.url), JSON.stringify({ calcule: new Date().toISOString(), source: hist.source, res }, null, 1));
}
