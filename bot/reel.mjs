// Passage en ARGENT RÉEL sur Kraken. Éteint par défaut.
// Il ne s'allume que si TOUS ces feux verts sont là (posés par Chris lui-même) :
//  - secrets GitHub : MODE=reel, CONFIRMATION_REEL=JE_COMPRENDS_LES_RISQUES, PLAFOND_REEL (en euros),
//    KRAKEN_API_KEY et KRAKEN_API_SECRET (clé SANS droit de retrait)
//  - l'interrupteur de l'onglet Crypto du centre financier sur "Réel" (s'il est joignable)
// Le bot ne dépense jamais plus que PLAFOND_REEL et ne vend que les cryptos qu'il a lui-même achetées.
import { readFile, writeFile } from 'node:fs/promises';
import { etatInitial, passage, deposer } from './strategy.mjs';
import { pairesEur, soldes, soldeEur, guichetKraken } from './kraken.mjs';

const FICHIER = new URL('../docs/data/state-reel.json', import.meta.url);

export function feuxRouges(centre) {
  const r = [];
  if (process.env.MODE !== 'reel') r.push('secret MODE absent');
  if (process.env.CONFIRMATION_REEL !== 'JE_COMPRENDS_LES_RISQUES') r.push('confirmation absente');
  if (!process.env.KRAKEN_API_KEY || !process.env.KRAKEN_API_SECRET) r.push('clé Kraken absente');
  if (!(Number(process.env.PLAFOND_REEL) > 0)) r.push('plafond absent');
  if (centre && centre.mode_actif !== 'reel') r.push("interrupteur de l'app sur Fictif");
  return r;
}

export async function passageReel({ data, centre, now }) {
  const rouges = feuxRouges(centre);
  if (rouges.length) return null;

  const plafond = Number(process.env.PLAFOND_REEL);
  const paires = await pairesEur();
  const s = await soldes();
  const eur = soldeEur(s);
  const prixBtc = data.find((c) => c.id === 'bitcoin')?.current_price;

  let etat;
  try {
    etat = JSON.parse(await readFile(FICHIER, 'utf8'));
  } catch {
    etat = etatInitial(now);
    Object.assign(etat, { cash: 0, totalDepose: 0, capitalDepart: 0, plusHaut: 0, depots: [], btcUnites: null });
    etat.messages.unshift({ t: new Date(now).toISOString(), texte: `Mode réel allumé sur Kraken, plafond ${plafond} €.` });
  }
  etat.mode = 'reel';

  // Budget : on complète jusqu'au plafond avec les euros disponibles sur Kraken
  const manque = plafond - etat.totalDepose;
  const disponible = eur - etat.cash;
  if (manque > 0 && disponible >= 1) deposer(etat, Math.min(manque, disponible), now, prixBtc, 'budget réel sur Kraken');
  etat.cash = Math.min(etat.cash, eur); // jamais plus que les euros réellement présents

  await passage(etat, data, now, guichetKraken(paires, s), new Set(Object.keys(paires)));
  await writeFile(FICHIER, JSON.stringify(etat, null, 1));
  return etat;
}
