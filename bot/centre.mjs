// Liaison avec l'onglet Crypto du centre financier.
// La clé (cfbot_...) est rangée dans les secrets GitHub : CENTRE_FINANCIER_CLE. Jamais dans le code.
const URL_DEFAUT = 'https://centre-financier.vercel.app/api/bot/crypto';

const URL_PUBLIQUE = 'https://centre-financier.vercel.app/api/bot/crypto/public';

// Avec clé : liaison complète (lecture + envoi). Sans clé : lecture publique des versements (argent fictif).
export function centreActif() {
  return Boolean(process.env.CENTRE_FINANCIER_CLE);
}

// Corps identique au POST de l'app : l'app peut aussi le lire directement sur GitHub (docs/data/centre.json)
export function corpsCentre(etat, tous = true) {
  const ordres = etat.trades.filter((t) => t.idOrdre && (tous || !t.envoye)).reverse().slice(-1000);
  return {
    mode: etat.mode === 'reel' ? 'reel' : 'fictif',
    misAJour: etat.dernierPassage,
    solde_especes_eur: Math.max(0, Math.round(etat.cash * 100) / 100),
    positions: Object.values(etat.positions).map((p) => ({ actif: p.symbole.toUpperCase(), quantite: p.quantite, prix_eur: p.dernierPrix })),
    ordres: ordres.map((t) => ({ id: t.idOrdre, date: t.t, sens: t.cote, actif: t.symbole.toUpperCase(), quantite: t.quantite, prix_eur: t.prix, frais_eur: Math.round(t.frais * 100) / 100 })),
  };
}

function entetes() {
  return { authorization: `Bearer ${process.env.CENTRE_FINANCIER_CLE}`, 'content-type': 'application/json', accept: 'application/json' };
}

const url = () => process.env.CENTRE_FINANCIER_URL || URL_DEFAUT;

// Lit le mode choisi par Chris et l'argent versé au bot
export async function lireCentre() {
  if (!centreActif()) {
    const r = await fetch(process.env.CENTRE_PUBLIC_URL || URL_PUBLIQUE, { headers: { accept: 'application/json' } });
    if (!r.ok) return null; // lecture publique pas encore disponible côté app
    return r.json();
  }
  const r = await fetch(url(), { headers: entetes() });
  if (!r.ok) throw new Error(`Centre financier : lecture refusée (${r.status}) ${await r.text().catch(() => '')}`.slice(0, 300));
  return r.json();
}

// Envoie l'état du portefeuille et les nouveaux ordres
export async function envoyerCentre(etat) {
  const aEnvoyer = etat.trades.filter((t) => t.idOrdre && !t.envoye);
  const corps = corpsCentre(etat, false);
  delete corps.misAJour;
  const r = await fetch(url(), { method: 'POST', headers: entetes(), body: JSON.stringify(corps) });
  const texte = await r.text().catch(() => '');
  if (!r.ok) throw new Error(`Centre financier : envoi refusé (${r.status}) ${texte}`.slice(0, 300));
  for (const t of aEnvoyer) t.envoye = true;
  return texte;
}
