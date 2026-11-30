// Télécharge l'historique quotidien réel (Kraken, en euros) des cryptos suivies par le bot, pour les tests sur le passé.
// Lancé à la main depuis GitHub (workflow "Historique pour tests"). Résultat : docs/backtest/historique.json
import { writeFile, mkdir } from 'node:fs/promises';
import { CONFIG } from './config.mjs';
import { eligible } from './strategy.mjs';

const UA = { 'user-agent': 'bot-crypto-simule' };
const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));
const arr = (x) => Number(Number(x).toPrecision(7));

async function json(url, headers = {}) {
  for (let essai = 1; essai <= 5; essai++) {
    try {
      const r = await fetch(url, { headers: { ...UA, ...headers } });
      const j = await r.json();
      if (r.ok && !(j.error?.length)) return j;
      console.log('Réponse', r.status, JSON.stringify(j.error ?? '').slice(0, 100));
    } catch (e) { console.log('Erreur', e.message); }
    await attendre(5000 * essai);
  }
  throw new Error('échec ' + url);
}

const h = process.env.COINGECKO_API_KEY ? { 'x-cg-demo-api-key': process.env.COINGECKO_API_KEY } : {};
// On prend large (500 premières) pour pouvoir aussi tester les cryptos moins connues
const marches = [];
for (const page of [1, 2]) {
  marches.push(...await json(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=eur&order=market_cap_desc&per_page=250&page=${page}`, h));
  await attendre(3000);
}
const paires = (await json('https://api.kraken.com/0/public/AssetPairs')).result;
const alias = { XBT: 'BTC', XDG: 'DOGE' };
const parSymbole = {};
for (const p of Object.values(paires)) {
  const [b, q] = (p.wsname || '').split('/');
  if (q === 'EUR' && b && p.status !== 'delisted') parSymbole[alias[b] || b] = p.altname;
}

const vus = new Set();
const coins = [];
for (const c of marches.sort((a, b) => a.market_cap_rank - b.market_cap_rank)) {
  const sym = (c.symbol || '').toUpperCase();
  if (vus.has(sym) || !parSymbole[sym] || !(eligible(c) || c.id === 'bitcoin')) continue;
  vus.add(sym);
  await attendre(1200);
  try {
    const j = await json(`https://api.kraken.com/0/public/OHLC?pair=${parSymbole[sym]}&interval=1440`);
    const cle = Object.keys(j.result).find((k) => k !== 'last');
    const jours = j.result[cle].map(([t, o, hi, lo, cl, , vol]) => [t, arr(o), arr(hi), arr(lo), arr(cl), Math.round(Number(vol) * Number(cl))]);
    coins.push({ id: c.id, symbol: c.symbol, name: c.name, rang: c.market_cap_rank, jours });
    console.log(sym, jours.length, 'jours');
  } catch (e) { console.log(sym, 'ignoré :', e.message); }
}
await mkdir(new URL('../docs/backtest/', import.meta.url), { recursive: true });
await writeFile(new URL('../docs/backtest/historique.json', import.meta.url), JSON.stringify({ cree: new Date().toISOString(), source: 'Kraken OHLC quotidien (EUR) + rangs CoinGecko du jour', coins }));
console.log(coins.length, 'cryptos enregistrées');
