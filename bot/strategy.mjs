// Cerveau du bot : à partir des prix du marché et de l'état du portefeuille,
// décide quoi vendre et quoi acheter. Aucune connexion internet ici.
import { CONFIG } from './config.mjs';

const H = 3600_000;
const pct = (x) => (x == null || Number.isNaN(x) ? null : x / 100);
const moyenne = (a) => a.reduce((s, x) => s + x, 0) / a.length;

export function etatInitial(now) {
  return {
    version: 1,
    mode: 'simulation',
    debut: new Date(now).toISOString(),
    capitalDepart: CONFIG.capitalDepart,
    cash: CONFIG.capitalDepart,
    positions: {},
    trades: [],
    historique: [],
    plusHaut: CONFIG.capitalDepart,
    pauseJusqua: null,
    cooldown: {},
    fraisTotal: 0,
    totalDepose: CONFIG.capitalDepart,
    depots: [{ t: new Date(now).toISOString(), montant: CONFIG.capitalDepart, note: 'capital de départ' }],
    btcUnites: null,
    dernierPassage: null,
    messages: [],
  };
}

export function categorieDe(rang) {
  return CONFIG.categories.find((c) => rang <= c.rangMax) ?? CONFIG.categories.at(-1);
}

// Analyse une crypto : tendance, score, éligibilité
export function analyser(c) {
  const spark = c.sparkline_in_7d?.price?.filter((x) => x > 0) ?? [];
  const m7 = spark.length > 24 ? moyenne(spark) : null;
  const dernier = spark.at(-1);
  const auDessusMoyenne = m7 && dernier ? dernier / m7 - 1 : null;
  const d24 = pct(c.price_change_percentage_24h_in_currency);
  const d7 = pct(c.price_change_percentage_7d_in_currency);
  const d30 = pct(c.price_change_percentage_30d_in_currency);
  let score = d7 == null || d30 == null ? null : 0.5 * d7 + 0.3 * Math.min(d30, 1.5) + 0.2 * (d24 ?? 0);
  // Volatilité journalière : fournie (historique) ou estimée sur les prix horaires des 7 derniers jours
  let volJour = c.volJour ?? null;
  if (volJour == null && spark.length > 48) {
    const r = spark.slice(1).map((x, i) => Math.log(x / spark[i]));
    const m = moyenne(r);
    volJour = Math.sqrt(moyenne(r.map((x) => (x - m) ** 2)) * 24);
  }
  if (score != null && CONFIG.scoreAjusteVol && volJour > 0) score /= Math.max(volJour, 0.02);
  return { d24, d7, d30, auDessusMoyenne, score, volJour };
}

// Distance du stop-loss : fixe par catégorie, ou adaptée à l'agitation de la crypto (méthode "ATR" des pros)
export function distanceStop(cat, a) {
  const sv = CONFIG.stopVolatilite;
  if (!sv || !(a?.volJour > 0)) return cat.stopLoss;
  return Math.min(sv.max, Math.max(sv.min, sv.k * a.volJour));
}

// Marché baissier ? 'court' : Bitcoin sous sa moyenne 7 j ET en baisse sur 30 j. Sinon : Bitcoin sous sa moyenne de N jours.
export function marcheEnBaisse(btc) {
  if (!btc) return false;
  const f = CONFIG.filtreMarche ?? 'court';
  if (f === 'aucun') return false;
  const ma = typeof f === 'number' ? btc.moyennes?.[f] : null;
  if (ma) return btc.current_price < ma;
  const a = analyser(btc);
  return a.auDessusMoyenne != null && a.auDessusMoyenne < 0 && (a.d30 ?? 0) < 0;
}

export function eligible(c) {
  const sym = (c.symbol || '').toLowerCase();
  if (!c.market_cap_rank || !c.current_price) return false;
  if (CONFIG.stablecoins.includes(sym) || CONFIG.exclusSymbole.includes(sym)) return false;
  if (CONFIG.exclusNom.test(c.name || '') || CONFIG.exclusNom.test(c.id || '')) return false;
  if ((c.total_volume ?? 0) < CONFIG.volumeMin24h) return false;
  return true;
}

function valeurPortefeuille(etat, prix) {
  let v = etat.cash;
  for (const [id, p] of Object.entries(etat.positions)) v += p.quantite * (prix[id] ?? p.dernierPrix);
  return v;
}

function log(etat, now, texte) {
  etat.messages.unshift({ t: new Date(now).toISOString(), texte });
  etat.messages = etat.messages.slice(0, 60);
}

// Ajout d'argent dans la "petite banque" (fictif en simulation)
export function deposer(etat, montant, now, prixBtc, note = 'dépôt') {
  if (!(montant > 0)) return etat;
  etat.cash += montant;
  etat.totalDepose += montant;
  etat.plusHaut += montant;
  if (prixBtc && etat.btcUnites != null) etat.btcUnites += montant / prixBtc;
  etat.depots.push({ t: new Date(now).toISOString(), montant, note });
  log(etat, now, `Dépôt de ${fmtEur(montant)} (${note}). Total déposé : ${fmtEur(etat.totalDepose)}.`);
  return etat;
}

// Un passage du bot (toutes les 30 minutes)
export async function passage(etat, marches, now, executer, autorises = null) {
  const prix = Object.fromEntries(marches.map((c) => [c.id, c.current_price]));
  const parId = Object.fromEntries(marches.map((c) => [c.id, c]));
  const btc = parId.bitcoin;
  if (btc && etat.btcUnites == null) etat.btcUnites = etat.totalDepose / btc.current_price;

  // 1) Mise à jour des positions et ventes
  for (const [id, p] of Object.entries(etat.positions)) {
    const c = parId[id];
    if (!c) continue; // sortie du top 250 : on garde le dernier prix connu, on réessaiera
    const px = c.current_price;
    p.dernierPrix = px;
    p.plusHaut = Math.max(p.plusHaut, px);
    const gain = px / p.prixAchat - 1;
    const a = analyser(c);
    let raison = null;
    if (px <= p.stopLoss) raison = `stop-loss : baisse de ${fmtPct(gain)} depuis l'achat, on coupe la perte`;
    else if (p.plusHaut / p.prixAchat - 1 >= CONFIG.vente.declencheTrailing && px <= p.plusHaut * (1 - CONFIG.vente.trailing))
      raison = `prise de bénéfice : la crypto redescend de ${Math.round(CONFIG.vente.trailing * 100)} % depuis son plus haut, on sécurise ${fmtPct(gain)}`;
    else if (a.d7 != null && a.d7 < 0 && a.auDessusMoyenne != null && a.auDessusMoyenne < -0.03 && gain < 0.1)
      raison = 'la tendance s’est retournée (sous sa moyenne de 7 jours)';
    else if ((now - Date.parse(p.date)) / H > CONFIG.vente.joursSansProgres * 24 && gain < CONFIG.vente.progresMin)
      raison = `rien de bon depuis ${CONFIG.vente.joursSansProgres} jours, on libère la place`;
    if (raison) {
      let r;
      try { r = await executer({ cote: 'vente', id, symbole: p.symbole, quantite: p.quantite, prix: px, glissement: p.glissement }); }
      catch (e) { log(etat, now, `Vente de ${p.nom} impossible pour l'instant : ${e.message}`); continue; }
      const recu = r.montantNet;
      etat.cash += recu;
      etat.fraisTotal += r.frais;
      const resultat = recu - p.cout;
      etat.trades.unshift({ t: new Date(now).toISOString(), idOrdre: r.idOrdre || `vente-${now}-${id}`, cote: 'vente', id, symbole: p.symbole, nom: p.nom, categorie: p.categorie, prix: r.prixExecute, quantite: r.quantiteVendue ?? p.quantite, montant: recu, frais: r.frais, resultat, resultatPct: resultat / p.cout, raison });
      log(etat, now, `Vente de ${p.nom} (${p.symbole.toUpperCase()}) : ${resultat >= 0 ? 'gain' : 'perte'} de ${fmtEur(resultat)}. Raison : ${raison}.`);
      etat.cooldown[id] = new Date(now + CONFIG.cooldownH * H).toISOString();
      delete etat.positions[id];
    }
  }

  // 2) Disjoncteur et filtre de marché
  const valeur = valeurPortefeuille(etat, prix);
  etat.plusHaut = Math.max(etat.plusHaut, valeur);
  if (valeur <= etat.plusHaut * (1 - CONFIG.disjoncteur) && !(etat.pauseJusqua && Date.parse(etat.pauseJusqua) > now)) {
    etat.pauseJusqua = new Date(now + CONFIG.pauseDisjoncteurH * H).toISOString();
    log(etat, now, `Disjoncteur : le portefeuille a perdu ${Math.round(CONFIG.disjoncteur * 100)} % depuis son plus haut. Pause des achats pendant ${CONFIG.pauseDisjoncteurH} h.`);
  }
  const enPause = etat.pauseJusqua && Date.parse(etat.pauseJusqua) > now;
  const marcheBaissier = marcheEnBaisse(btc);
  etat.climat = marcheBaissier ? 'baissier' : 'normal';

  // 3) Achats
  const candidats = marches
    .filter((c) => eligible(c) && (!autorises || autorises.has((c.symbol || '').toUpperCase())))
    .map((c) => ({ c, a: analyser(c) }))
    .filter(({ c, a }) => {
      const k = CONFIG.achat;
      if (etat.positions[c.id]) return false;
      if (etat.cooldown[c.id] && Date.parse(etat.cooldown[c.id]) > now) return false;
      return a.score != null && a.d7 >= k.hausse7jMin && a.d7 <= k.hausse7jMax && (a.d24 ?? 0) <= k.hausse24hMax && a.d30 >= k.hausse30jMin && a.auDessusMoyenne > 0;
    })
    .sort((x, y) => y.a.score - x.a.score);
  etat.candidats = candidats.slice(0, 8).map(({ c, a }) => ({ id: c.id, symbole: c.symbol, nom: c.name, rang: c.market_cap_rank, categorie: categorieDe(c.market_cap_rank).nom, d7: a.d7, d30: a.d30, score: a.score }));

  if (!enPause && !marcheBaissier) {
    let achats = 0;
    for (const { c, a } of candidats) {
      if (achats >= CONFIG.maxAchatsParPassage || Object.keys(etat.positions).length >= CONFIG.maxPositions) break;
      const cat = categorieDe(c.market_cap_rank);
      const dist = distanceStop(cat, a);
      const total = valeurPortefeuille(etat, prix);
      const exposePetites = Object.values(etat.positions).filter((p) => p.categorie === 'petite').reduce((s, p) => s + p.quantite * p.dernierPrix, 0);
      let montant = Math.min(total * CONFIG.maxParPosition, (total * CONFIG.risqueParTrade) / dist);
      if (cat.nom === 'petite') montant = Math.min(montant, total * CONFIG.maxPetites - exposePetites);
      montant = Math.min(montant, etat.cash - total * CONFIG.reserveMin);
      if (montant < 50) continue;
      let r;
      try { r = await executer({ cote: 'achat', id: c.id, symbole: c.symbol, montant, prix: c.current_price, glissement: cat.glissement }); }
      catch (e) { log(etat, now, `Achat de ${c.name} impossible : ${e.message}`); continue; }
      if (r.coutTotal != null) montant = r.coutTotal; // en réel : le montant vraiment dépensé
      etat.cash -= montant;
      etat.fraisTotal += r.frais;
      const p = { id: c.id, symbole: c.symbol, nom: c.name, categorie: cat.nom, rang: c.market_cap_rank, date: new Date(now).toISOString(), prixAchat: r.prixExecute, quantite: r.quantite, cout: montant, plusHaut: r.prixExecute, dernierPrix: c.current_price, stopLoss: r.prixExecute * (1 - dist), glissement: cat.glissement };
      etat.positions[c.id] = p;
      const raison = `tendance forte : ${fmtPct(a.d7)} sur 7 jours, ${fmtPct(a.d30)} sur 30 jours`;
      etat.trades.unshift({ t: p.date, idOrdre: r.idOrdre || `achat-${now}-${c.id}`, cote: 'achat', id: c.id, symbole: c.symbol, nom: c.name, categorie: cat.nom, prix: r.prixExecute, quantite: r.quantite, montant, frais: r.frais, raison });
      log(etat, now, `Achat de ${c.name} (${c.symbol.toUpperCase()}) pour ${fmtEur(montant)}, crypto ${cat.nom}. Raison : ${raison}. Stop-loss à -${Math.round(dist * 100)} %.`);
      achats++;
    }
  }

  // 4) Historique (un point par heure max, plus le dernier)
  const v = valeurPortefeuille(etat, prix);
  const point = { t: new Date(now).toISOString(), v: Math.round(v * 100) / 100, btc: btc && etat.btcUnites ? Math.round(etat.btcUnites * btc.current_price * 100) / 100 : null, depose: etat.totalDepose };
  const dernier = etat.historique.at(-1);
  if (dernier && now - Date.parse(dernier.t) < 55 * 60_000) etat.historique[etat.historique.length - 1] = point;
  else etat.historique.push(point);
  if (etat.historique.length > 4000) etat.historique = etat.historique.filter((_, i) => i % 2 === 0);
  etat.trades = etat.trades.slice(0, 500);
  for (const [id, t] of Object.entries(etat.cooldown)) if (Date.parse(t) < now) delete etat.cooldown[id];
  etat.valeur = point.v;
  etat.dernierPassage = point.t;
  return etat;
}

export const fmtEur = (x) => `${x >= 0 ? '' : '-'}${Math.abs(x).toLocaleString('fr-FR', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} €`;
export const fmtPct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
