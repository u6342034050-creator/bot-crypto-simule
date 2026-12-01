// Point d'entrée : lancé toutes les 30 minutes par GitHub Actions.
import { readFile, writeFile } from 'node:fs/promises';
import { CONFIG } from './config.mjs';
import { etatInitial, passage, deposer, migrer } from './strategy.mjs';
import { marcheKraken } from './marche.mjs';
import { guichetSimulation } from './exchange.mjs';
import { passageReel } from './reel.mjs';
import { centreActif, lireCentre, envoyerCentre, corpsCentre } from './centre.mjs';

const FICHIER = new URL('../docs/data/state.json', import.meta.url);
const now = Number(process.env.NOW_MS) || Date.now(); // NOW_MS : seulement pour les tests

let etat;
try { etat = migrer(JSON.parse(await readFile(FICHIER, 'utf8'))); } catch { etat = etatInitial(now); }

// Prix réels Kraken (MARCHES_FICHIER : seulement pour les tests)
let marche;
try {
  marche = process.env.MARCHES_FICHIER ? JSON.parse(await readFile(process.env.MARCHES_FICHIER, 'utf8')) : await marcheKraken(etat, now);
} catch (e) {
  console.log('Pas de prix disponibles, on réessaiera au prochain passage :', e.message);
  process.exit(0);
}
const prixBtc = marche.paires.BTC.closes.at(-1);
// Veille quotidienne : liste des cryptos écartées pour mauvaise nouvelle grave (mise à jour chaque jour, voir README)
try { marche.veto = JSON.parse(await readFile(new URL('../docs/data/veille.json', import.meta.url), 'utf8')).ecartees ?? []; } catch { marche.veto = []; }

// Liaison avec l'onglet Crypto du centre financier (si la clé est configurée)
let centre = null;
try { centre = await lireCentre(); } catch (e) { console.log(e.message); }
const totalApp = centre ? (Number(centre.total_verse_eur) || (centre.versements ?? []).reduce((s, v) => s + Number(v.montant_eur || 0), 0)) : 0;
if (centre && !etat.centreRelie && !(totalApp > 0)) centre = null; // rien de versé dans l'app : le bot garde son capital

// Le portefeuille fictif tourne toujours (il sert d'entraînement et de comparaison)
const executer = guichetSimulation();
etat.mode = 'simulation';

if (centre) {
  // L'argent du bot vient des versements faits dans l'app
  const versements = Array.isArray(centre.versements) ? centre.versements : [];
  etat.versementsConnus ??= [];
  if (!etat.centreRelie) {
    const total = totalApp;
    if (etat.trades.length === 0 && Object.keys(etat.positions).length === 0 && total > 0) {
      // Premier branchement, aucun trade encore : on repart des versements de l'app
      etat.cash = total;
      etat.totalDepose = total;
      etat.plusHaut = total;
      etat.depots = versements.map((v) => ({ t: v.date, montant: Number(v.montant_eur), note: v.libelle || 'versement' }));
      etat.btcUnites = prixBtc ? total / prixBtc : null;
      etat.historique = [];
      etat.versementsConnus = versements.map((v) => v.id);
      etat.messages.unshift({ t: new Date(now).toISOString(), texte: `Bot relié au centre financier : capital de ${total} € repris des versements de l'app.` });
    } else {
      // Le bot a déjà travaillé : on aligne son argent déposé sur celui de l'app sans rien effacer
      const ecart = total - etat.totalDepose;
      if (ecart > 0) deposer(etat, ecart, now, prixBtc, 'alignement sur les versements de l’app');
      etat.versementsConnus = versements.map((v) => v.id);
      etat.messages.unshift({ t: new Date(now).toISOString(), texte: 'Bot relié au centre financier : les prochains versements viendront de l’app.' });
    }
    etat.centreRelie = true;
  }
  for (const v of versements) {
    if (!v.id || etat.versementsConnus.includes(v.id)) continue;
    deposer(etat, Number(v.montant_eur) || 0, now, prixBtc, v.libelle || 'versement');
    etat.versementsConnus.push(v.id);
  }
} else {
  // Sans liaison : dépôt mensuel automatique (le 1er du mois, ou au premier passage du mois)
  const mois = new Date(now).toISOString().slice(0, 7);
  if (!etat.dernierMoisDepot) etat.dernierMoisDepot = mois; // pas de dépôt le mois du lancement
  if (CONFIG.depotMensuel > 0 && !etat.centreRelie && etat.dernierMoisDepot !== mois) {
    deposer(etat, CONFIG.depotMensuel, now, prixBtc, 'dépôt mensuel automatique');
    etat.dernierMoisDepot = mois;
  }
  // Dépôt à la main (bouton "Ajouter de l'argent" dans GitHub)
  const depot = Number(process.env.DEPOT || 0);
  if (depot > 0) deposer(etat, depot, now, prixBtc, 'dépôt manuel');
}

await passage(etat, marche, now, executer);
await writeFile(FICHIER, JSON.stringify(etat, null, 1));
await writeFile(new URL('../docs/data/resume.json', import.meta.url), JSON.stringify(resumer(etat)));

// Argent réel sur Kraken : à partir de la date prévue, si le test fictif est réussi et si les clés sont posées (voir bot/reel.mjs)
let reel = null;
try { reel = await passageReel({ marche, fictif: etat, now }); } catch (e) { console.log('Mode réel :', e.message); }
if (!reel) { const { publierAttente } = await import('./reel.mjs'); await publierAttente(now); }
// Vérification de la clé Kraken (lecture seule, aucun ordre) tant que le réel n'est pas allumé
if (!reel && process.env.KRAKEN_API_KEY && process.env.KRAKEN_API_SECRET) {
  try {
    const { soldes, soldeEur } = await import('./kraken.mjs');
    const eur = soldeEur(await soldes());
    // On dit seulement si le plafond est "tout" ou un montant fixe : jamais le montant lui-même (dépôt public)
    const { plafondReel } = await import('./reel.mjs');
    const pl = plafondReel();
    const typePlafond = pl === Infinity ? 'tout' : pl > 0 ? 'montant fixe' : process.env.PLAFOND_REEL ? 'illisible' : null;
    etat.cleKraken = { ok: true, verifie: new Date(now).toISOString(), plafond: typePlafond };
    console.log(`Clé Kraken OK (lecture seule)${eur > 0 ? ', euros présents' : ', aucun euro sur le compte'}, plafond : ${typePlafond ?? 'non défini'}.`);
  } catch (e) {
    etat.cleKraken = { ok: false, verifie: new Date(now).toISOString(), erreur: e.message.slice(0, 200) };
    console.log('Clé Kraken refusée :', e.message);
  }
  await writeFile(FICHIER, JSON.stringify(etat, null, 1));
}
// Le portefeuille réel n'est jamais publié en clair (le dépôt est public) : il est chiffré, voir reel.mjs
await writeFile(new URL('../docs/data/centre.json', import.meta.url), JSON.stringify(corpsCentre(etat, true)));

// Résumé léger pour l'onglet Crypto du centre financier (à NE PAS additionner au patrimoine réel tant que c'est fictif)
function resumer(e) {
  const positions = Object.values(e.positions).map((p) => ({
    nom: p.nom, symbole: p.symbole.toUpperCase(), categorie: p.categorie, depuis: p.date,
    investi: +p.cout.toFixed(2), valeur: +(p.quantite * p.dernierPrix).toFixed(2),
    resultatPct: +((p.quantite * p.dernierPrix) / p.cout - 1).toFixed(4), stopLoss: p.stopLoss,
  }));
  const ventes = e.trades.filter((t) => t.cote === 'vente');
  return {
    type: 'portefeuille-crypto-bot', fictif: e.mode !== 'reel', mode: e.mode, aCompterDansPatrimoine: e.mode === 'reel',
    misAJour: e.dernierPassage, debut: e.debut, devise: 'EUR',
    valeur: e.valeur, especes: +e.cash.toFixed(2), totalDepose: e.totalDepose,
    resultat: +(e.valeur - e.totalDepose).toFixed(2), resultatPct: e.totalDepose ? +(e.valeur / e.totalDepose - 1).toFixed(4) : 0,
    siBitcoinSeul: e.historique.at(-1)?.btc ?? null, fraisPayes: +e.fraisTotal.toFixed(2),
    climatMarche: e.climat, pauseAchatsJusqua: null, methode: 'noyau Bitcoin/Ethereum qui suit la tendance + pépites de la semaine', pepitesDeLaSemaine: e.selection ?? [], signaux: e.signaux ?? {},
    nbVentes: ventes.length, ventesGagnantes: ventes.filter((t) => t.resultat > 0).length,
    positions, derniersTrades: e.trades.slice(0, 30), journal: e.messages.slice(0, 20),
    historique: e.historique.map(({ t, v, btc, depose }) => ({ t, v, btc, depose })),
  };
}
if (centre && centreActif()) {
  try { console.log('Centre financier :', await envoyerCentre(etat)); } catch (e) { console.log(e.message); }
  await writeFile(FICHIER, JSON.stringify(etat, null, 1));
}
console.log(`OK : portefeuille ${etat.valeur} €, ${Object.keys(etat.positions).length} positions, climat ${etat.climat}.`);
