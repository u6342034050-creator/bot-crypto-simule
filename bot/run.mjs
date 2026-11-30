// Point d'entrée : lancé toutes les 30 minutes par GitHub Actions.
import { readFile, writeFile } from 'node:fs/promises';
import { CONFIG, MODE } from './config.mjs';
import { etatInitial, passage, deposer } from './strategy.mjs';
import { guichetSimulation, guichetReel } from './exchange.mjs';

const FICHIER = new URL('../docs/data/state.json', import.meta.url);
const now = Number(process.env.NOW_MS) || Date.now(); // NOW_MS : seulement pour les tests

async function marches() {
  const url = `https://api.coingecko.com/api/v3/coins/markets?vs_currency=${CONFIG.devise}&order=market_cap_desc&per_page=${CONFIG.univers}&page=1&sparkline=true&price_change_percentage=24h,7d,30d`;
  const headers = { accept: 'application/json', 'user-agent': 'bot-crypto-simule' };
  if (process.env.COINGECKO_API_KEY) headers['x-cg-demo-api-key'] = process.env.COINGECKO_API_KEY;
  for (let essai = 1; essai <= 4; essai++) {
    try {
      const r = await fetch(url, { headers });
      if (r.ok) {
        const data = await r.json();
        if (Array.isArray(data) && data.length > 50) return data;
      }
      console.log(`CoinGecko a répondu ${r.status}, nouvel essai...`);
    } catch (e) {
      console.log('Erreur réseau :', e.message);
    }
    await new Promise((ok) => setTimeout(ok, 15000 * essai));
  }
  return null;
}

let etat;
try { etat = JSON.parse(await readFile(FICHIER, 'utf8')); } catch { etat = etatInitial(now); }

const data = process.env.MARCHES_FICHIER ? JSON.parse(await readFile(process.env.MARCHES_FICHIER, 'utf8')) : await marches();
if (!data) {
  console.log('Pas de prix disponibles, on réessaiera au prochain passage.');
  process.exit(0);
}

const executer = MODE === 'reel' ? guichetReel() : guichetSimulation();
etat.mode = MODE;
const prixBtc = data.find((c) => c.id === 'bitcoin')?.current_price;

// Dépôt mensuel automatique (le 1er du mois, ou au premier passage du mois)
const mois = new Date(now).toISOString().slice(0, 7);
if (!etat.dernierMoisDepot) etat.dernierMoisDepot = mois; // pas de dépôt le mois du lancement
if (CONFIG.depotMensuel > 0 && etat.dernierMoisDepot !== mois) {
  deposer(etat, CONFIG.depotMensuel, now, prixBtc, 'dépôt mensuel automatique');
  etat.dernierMoisDepot = mois;
}
// Dépôt à la main (bouton "Ajouter de l'argent" dans GitHub)
const depot = Number(process.env.DEPOT || 0);
if (depot > 0) deposer(etat, depot, now, prixBtc, 'dépôt manuel');

passage(etat, data, now, executer);
await writeFile(FICHIER, JSON.stringify(etat, null, 1));

// Résumé léger pour l'onglet Crypto du centre financier (argent fictif, à NE PAS additionner au patrimoine réel)
const positions = Object.values(etat.positions).map((p) => ({
  nom: p.nom, symbole: p.symbole.toUpperCase(), categorie: p.categorie, depuis: p.date,
  investi: +p.cout.toFixed(2), valeur: +(p.quantite * p.dernierPrix).toFixed(2),
  resultatPct: +((p.quantite * p.dernierPrix) / p.cout - 1).toFixed(4), stopLoss: p.stopLoss,
}));
const ventes = etat.trades.filter((t) => t.cote === 'vente');
const resume = {
  type: 'portefeuille-crypto-bot', fictif: etat.mode !== 'reel', mode: etat.mode, aCompterDansPatrimoine: false,
  misAJour: etat.dernierPassage, debut: etat.debut, devise: 'EUR',
  valeur: etat.valeur, especes: +etat.cash.toFixed(2), totalDepose: etat.totalDepose,
  resultat: +(etat.valeur - etat.totalDepose).toFixed(2), resultatPct: +(etat.valeur / etat.totalDepose - 1).toFixed(4),
  siBitcoinSeul: etat.historique.at(-1)?.btc ?? null, fraisPayes: +etat.fraisTotal.toFixed(2),
  climatMarche: etat.climat, pauseAchatsJusqua: etat.pauseJusqua,
  nbVentes: ventes.length, ventesGagnantes: ventes.filter((t) => t.resultat > 0).length,
  positions, derniersTrades: etat.trades.slice(0, 30), journal: etat.messages.slice(0, 20),
  historique: etat.historique.map(({ t, v, btc, depose }) => ({ t, v, btc, depose })),
};
await writeFile(new URL('../docs/data/resume.json', import.meta.url), JSON.stringify(resume));
console.log(`OK : portefeuille ${etat.valeur} €, ${Object.keys(etat.positions).length} positions, climat ${etat.climat}.`);
