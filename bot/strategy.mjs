// Cerveau du bot : à partir des prix quotidiens (Kraken, en euros) et de l'état du portefeuille,
// décide quoi garder, vendre ou acheter. Aucune connexion internet ici.
// Entrée "marche" : { paires: { BTC: { closes: [...], volumes: [...] }, ... } }
//   closes = clôtures quotidiennes, de la plus ancienne à la plus récente ; la dernière = prix actuel.
//   volumes = volumes quotidiens en euros, mêmes jours.
import { CONFIG } from './config.mjs';

const moyenne = (a) => a.reduce((s, x) => s + x, 0) / a.length;

export function etatInitial(now) {
  return {
    version: 2,
    mode: 'simulation',
    debut: new Date(now).toISOString(),
    capitalDepart: CONFIG.capitalDepart,
    cash: CONFIG.capitalDepart,
    positions: {},
    trades: [],
    historique: [],
    plusHaut: CONFIG.capitalDepart,
    fraisTotal: 0,
    totalDepose: CONFIG.capitalDepart,
    depots: [{ t: new Date(now).toISOString(), montant: CONFIG.capitalDepart, note: 'capital de départ' }],
    btcUnites: null,
    tendance: {},
    selection: [],
    dernierChoix: null,
    dernierPassage: null,
    messages: [],
  };
}

// Met à jour un état de l'ancienne méthode sans perdre l'argent ni l'historique
export function migrer(etat) {
  if (etat.version >= 2) return etat;
  etat.version = 2;
  etat.tendance ??= {};
  etat.selection ??= [];
  etat.dernierChoix ??= null;
  const pos = {};
  for (const p of Object.values(etat.positions ?? {})) {
    const s = p.symbole.toUpperCase();
    pos[s] = { ...p, id: s, symbole: s, categorie: CONFIG.noyau.actifs.includes(s) ? 'noyau' : 'pépite' };
  }
  etat.positions = pos;
  delete etat.cooldown; delete etat.pauseJusqua; delete etat.candidats; delete etat.cryptosKraken; delete etat.cryptosKrakenMaj;
  return etat;
}

const dernier = (p) => p.closes.at(-1);
export function moyenneMobile(p, n) {
  if (!p || p.closes.length < n) return null;
  return moyenne(p.closes.slice(-n));
}
function variation(p, n) {
  if (!p || p.closes.length <= n) return null;
  return dernier(p) / p.closes.at(-1 - n) - 1;
}

export function exclu(sym) {
  return CONFIG.exclus.includes(sym) || sym.includes('.') || CONFIG.noyau.actifs.includes(sym);
}

function valeurPortefeuille(etat, paires) {
  let v = etat.cash;
  for (const [s, p] of Object.entries(etat.positions)) v += p.quantite * (paires[s] ? dernier(paires[s]) : p.dernierPrix);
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

// Identifiant de semaine (lundi de la semaine, en UTC) : on ne choisit les pépites qu'une fois par semaine
function semaine(now) {
  const d = new Date(now); d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

// Les pépites : parmi les plus échangées (hors grosses et stablecoins), celles qui montent le plus sur 30 jours
export function choisirPepites(paires, actuelles = [], veto = new Map()) {
  const k = CONFIG.pepites;
  const classement = Object.entries(paires)
    .filter(([s, p]) => !exclu(s) && !veto.has(s) && p.closes.length > k.reculJours && p.volumes?.length >= 30)
    .map(([s, p]) => ({ s, p, vol: moyenne(p.volumes.slice(-30)) }))
    .sort((a, b) => b.vol - a.vol)
    .slice(0, k.univers)
    .map((x) => ({ symbole: x.s, hausse30j: variation(x.p, k.reculJours) }))
    .filter((x) => x.hausse30j > 0)
    .sort((a, b) => b.hausse30j - a.hausse30j);
  // Moins de frais : une pépite déjà détenue est gardée tant qu'elle reste dans le haut du classement
  const garde = k.garderSiDansTop ? classement.slice(0, k.garderSiDansTop).filter((x) => actuelles.includes(x.symbole)) : [];
  const choix = [...garde];
  for (const x of classement) { if (choix.length >= k.nombre) break; if (!choix.some((c) => c.symbole === x.symbole)) choix.push(x); }
  return choix.slice(0, k.nombre);
}

// Un passage du bot
export async function passage(etat, marche, now, executer) {
  migrer(etat);
  const paires = marche.paires;
  const btc = paires.BTC;
  if (btc && etat.btcUnites == null) etat.btcUnites = etat.totalDepose / dernier(btc);
  for (const [s, p] of Object.entries(etat.positions)) if (paires[s]) { p.dernierPrix = dernier(paires[s]); p.plusHaut = Math.max(p.plusHaut ?? 0, p.dernierPrix); }
  const valeur = valeurPortefeuille(etat, paires);
  const veto = new Map((marche.veto ?? []).filter((v) => !v.jusqua || Date.parse(v.jusqua) > now).map((v) => [v.symbole.toUpperCase(), v]));

  // 1) Noyau : chaque grosse crypto est gardée tant qu'elle est au-dessus de sa moyenne (avec une marge)
  const N = CONFIG.noyau;
  const cibles = {};
  const raisons = {};
  for (const s of N.actifs) {
    const ma = moyenneMobile(paires[s], N.moyenneJours);
    if (!ma) continue;
    const px = dernier(paires[s]);
    const avant = etat.tendance[s];
    if (px > ma * (1 + N.bande)) etat.tendance[s] = true;
    else if (px < ma * (1 - N.bande)) etat.tendance[s] = false;
    if (avant !== undefined && avant !== etat.tendance[s])
      log(etat, now, etat.tendance[s] ? `${s} repasse au-dessus de sa moyenne ${N.moyenneJours} jours : tendance haussière.` : `${s} passe sous sa moyenne ${N.moyenneJours} jours : tendance baissière, on se met à l'abri en euros.`);
    if (etat.tendance[s]) { cibles[s] = N.part / N.actifs.length; raisons[s] = `${s} au-dessus de sa moyenne ${N.moyenneJours} jours (tendance haussière)`; }
    // Rebond : après une chute très forte (prix bien sous sa moyenne), on achète la "soldes" et on revend une fois remonté
    const R = N.rebond;
    if (R) {
      etat.rebond ??= {};
      // Garde-fou : si ça continue de s'effondrer bien plus bas, on coupe et on n'y retourne qu'au retour de la tendance
      if (etat.rebond[s] && R.coupe && px < ma * (1 - R.entree - R.coupe)) { etat.rebond[s] = false; etat.rebondBloque = { ...etat.rebondBloque, [s]: true }; log(etat, now, `${s} continue de chuter : on coupe le rebond pour limiter la perte.`); }
      if (etat.tendance[s]) delete etat.rebondBloque?.[s];
      if (!etat.tendance[s] && !etat.rebondBloque?.[s] && px < ma * (1 - R.entree) && !etat.rebond[s]) { etat.rebond[s] = true; log(etat, now, `${s} est ${fmtPct(px / ma - 1)} sous sa moyenne ${N.moyenneJours} jours : chute exagérée, on achète le rebond.`); }
      else if (etat.rebond[s] && (px > ma * (1 + R.sortie) || etat.tendance[s])) etat.rebond[s] = false;
      if (etat.rebond[s] && !cibles[s]) { cibles[s] = N.part / N.actifs.length; raisons[s] = `rebond : ${s} est tombé ${fmtPct(px / ma - 1)} sous sa moyenne ${N.moyenneJours} jours, on achète la chute`; }
    }
  }

  // 2) Pépites : seulement quand le Bitcoin monte ; choix une fois par semaine (le lundi, ou dès que le marché redevient haussier)
  const P = CONFIG.pepites;
  const maBtc = moyenneMobile(btc, P.filtreBitcoinJours);
  const marcheHaussier = btc && maBtc ? dernier(btc) > maBtc : false;
  etat.climat = marcheHaussier ? 'haussier' : 'baissier';
  const sem = semaine(now);
  if (marcheHaussier && marche.pepitesPretes !== false && etat.dernierChoix !== sem && (new Date(now).getUTCDay() === P.jourChoix || !etat.selection.length)) {
    const choix = choisirPepites(paires, etat.selection.map((c) => c.symbole), veto);
    etat.dernierChoix = sem;
    etat.selection = choix;
    if (choix.length) log(etat, now, `Pépites de la semaine : ${choix.map((c) => `${c.symbole} (${fmtPct(c.hausse30j)} sur 30 j)`).join(', ')}.`);
  }
  if (!marcheHaussier && etat.selection.length) {
    log(etat, now, `Le Bitcoin passe sous sa moyenne ${P.filtreBitcoinJours} jours : on sort des pépites.`);
    etat.selection = [];
    etat.dernierChoix = null;
  }
  // Veille quotidienne (docs/data/veille.json) : une crypto touchée par une mauvaise nouvelle grave
  // (piratage, retrait de Kraken, fraude, poursuites...) est écartée et revendue si le bot en a.
  for (const [s, v] of veto) {
    if (etat.selection.some((c) => c.symbole === s)) { etat.selection = etat.selection.filter((c) => c.symbole !== s); log(etat, now, `Alerte de la veille sur ${s} : ${v.raison}. On l'écarte.`); }
  }
  for (const c of etat.selection) { cibles[c.symbole] = P.part / P.nombre; raisons[c.symbole] = `pépite de la semaine : ${fmtPct(c.hausse30j)} sur 30 jours`; }
  for (const s of veto.keys()) { delete cibles[s]; delete raisons[s]; }
  // Une fois par jour, le bot explique dans son journal ce qu'il attend (visible dans l'appli)
  etat.signaux = {};
  for (const s of N.actifs) {
    const ma = moyenneMobile(paires[s], N.moyenneJours);
    if (ma) etat.signaux[s] = { ecartMoyenne: +(dernier(paires[s]) / ma - 1).toFixed(4), tendance: !!etat.tendance[s], rebond: !!etat.rebond?.[s] };
  }
  const jourIso = new Date(now).toISOString().slice(0, 10);
  const enAttente = N.actifs.filter((s) => etat.signaux[s] && !cibles[s]);
  if (enAttente.length && etat.dernierPointAttente !== jourIso) {
    etat.dernierPointAttente = jourIso;
    const R = N.rebond;
    log(etat, now, `En attente, argent à l'abri en euros. ${enAttente.map((s) => `${s} est à ${fmtPct(etat.signaux[s].ecartMoyenne)} de sa moyenne ${N.moyenneJours} j`).join(', ')}. Achat dès qu'une crypto repasse à +${Math.round(N.bande * 100)} % au-dessus (reprise)${R ? ` ou tombe à -${Math.round(R.entree * 100)} % en dessous (rebond)` : ''}.`);
  }
  etat.candidats = etat.selection.map((c) => ({ id: c.symbole, symbole: c.symbole, nom: c.symbole, categorie: 'pépite', d30: c.hausse30j }));

  // 3) Ventes (ce qui n'est plus voulu, ou trop gros) puis achats (ce qui manque)
  const seuil = CONFIG.seuilReequilibrage;
  for (const [s, pos] of Object.entries(etat.positions)) {
    if (!paires[s]) continue;
    const px = dernier(paires[s]);
    const actuel = pos.quantite * px;
    const voulu = (cibles[s] ?? 0) * valeur;
    if (voulu > 0 && actuel - voulu <= seuil * actuel) continue;
    const quantite = voulu === 0 ? pos.quantite : (actuel - voulu) / px;
    if (quantite * px < CONFIG.ordreMin && voulu > 0) continue;
    const raison = voulu === 0 && veto.has(s) ? `alerte de la veille : ${veto.get(s).raison}` : voulu === 0
      ? (pos.categorie === 'pépite' ? 'n’est plus parmi les pépites de la semaine' : pos.categorie === 'noyau' ? 'tendance baissière : on se met à l’abri en euros' : 'ne fait pas partie de la stratégie')
      : 'ligne devenue trop grosse, on rééquilibre';
    let r;
    try { r = await executer({ cote: 'vente', id: s, symbole: s, quantite, prix: px, glissement: pos.categorie === 'noyau' ? N.glissement : P.glissement }); }
    catch (e) { log(etat, now, `Vente de ${s} impossible pour l'instant : ${e.message}`); continue; }
    const vendu = r.quantiteVendue ?? quantite;
    const part = Math.min(1, vendu / pos.quantite);
    const coutVendu = pos.cout * part;
    const resultat = r.montantNet - coutVendu;
    etat.cash += r.montantNet;
    etat.fraisTotal += r.frais;
    etat.trades.unshift({ t: new Date(now).toISOString(), idOrdre: r.idOrdre || `vente-${now}-${s}`, cote: 'vente', id: s, symbole: s, nom: pos.nom, categorie: pos.categorie, prix: r.prixExecute, quantite: vendu, montant: r.montantNet, frais: r.frais, resultat, resultatPct: resultat / coutVendu, raison });
    log(etat, now, `Vente de ${s} : ${resultat >= 0 ? 'gain' : 'perte'} de ${fmtEur(resultat)} (${fmtPct(resultat / coutVendu)}). Raison : ${raison}.`);
    pos.quantite -= vendu; pos.cout -= coutVendu;
    if (part >= 0.999) delete etat.positions[s];
  }
  for (const [s, poids] of Object.entries(cibles)) {
    if (!paires[s]) continue;
    const px = dernier(paires[s]);
    const pos = etat.positions[s];
    const actuel = pos ? pos.quantite * px : 0;
    const voulu = poids * valeur;
    if (voulu - actuel <= seuil * voulu) continue;
    const montant = Math.min(voulu - actuel, etat.cash);
    if (montant < CONFIG.ordreMin) continue;
    const noyau = N.actifs.includes(s);
    let r;
    try { r = await executer({ cote: 'achat', id: s, symbole: s, montant, prix: px, glissement: noyau ? N.glissement : P.glissement }); }
    catch (e) { log(etat, now, `Achat de ${s} impossible : ${e.message}`); continue; }
    const depense = r.coutTotal ?? montant;
    etat.cash -= depense;
    etat.fraisTotal += r.frais;
    if (pos) {
      pos.quantite += r.quantite; pos.cout += depense; pos.prixAchat = pos.cout / pos.quantite;
    } else {
      etat.positions[s] = { id: s, symbole: s, nom: s, categorie: noyau ? 'noyau' : 'pépite', date: new Date(now).toISOString(), prixAchat: r.prixExecute, quantite: r.quantite, cout: depense, plusHaut: px, dernierPrix: px, stopLoss: null };
    }
    etat.trades.unshift({ t: new Date(now).toISOString(), idOrdre: r.idOrdre || `achat-${now}-${s}`, cote: 'achat', id: s, symbole: s, nom: s, categorie: noyau ? 'noyau' : 'pépite', prix: r.prixExecute, quantite: r.quantite, montant: depense, frais: r.frais, raison: raisons[s] });
    log(etat, now, `Achat de ${s} pour ${fmtEur(depense)}. Raison : ${raisons[s]}.`);
  }

  // 4) Historique (un point par heure max, plus le dernier)
  const v = valeurPortefeuille(etat, paires);
  etat.plusHaut = Math.max(etat.plusHaut, v);
  const point = { t: new Date(now).toISOString(), v: Math.round(v * 100) / 100, btc: btc && etat.btcUnites ? Math.round(etat.btcUnites * dernier(btc) * 100) / 100 : null, depose: etat.totalDepose };
  const der = etat.historique.at(-1);
  if (der && now - Date.parse(der.t) < 55 * 60_000) etat.historique[etat.historique.length - 1] = point;
  else etat.historique.push(point);
  if (etat.historique.length > 4000) etat.historique = etat.historique.filter((_, i) => i % 2 === 0);
  etat.trades = etat.trades.slice(0, 500);
  etat.valeur = point.v;
  etat.dernierPassage = point.t;
  return etat;
}

export const fmtEur = (x) => `${x >= 0 ? '' : '-'}${Math.abs(x).toLocaleString('fr-FR', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} €`;
export const fmtPct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
