// Liaison avec l'onglet Crypto du centre financier.
// La clé (cfbot_...) est rangée dans les secrets GitHub : CENTRE_FINANCIER_CLE. Jamais dans le code.
const URL_DEFAUT = 'https://centre-financier.vercel.app/api/bot/crypto';

export function centreActif() {
  return Boolean(process.env.CENTRE_FINANCIER_CLE);
}

function entetes() {
  return { authorization: `Bearer ${process.env.CENTRE_FINANCIER_CLE}`, 'content-type': 'application/json', accept: 'application/json' };
}

const url = () => process.env.CENTRE_FINANCIER_URL || URL_DEFAUT;

// Lit le mode choisi par Chris et l'argent versé au bot
export async function lireCentre() {
  const r = await fetch(url(), { headers: entetes() });
  if (!r.ok) throw new Error(`Centre financier : lecture refusée (${r.status}) ${await r.text().catch(() => '')}`.slice(0, 300));
  return r.json();
}

// Envoie l'état du portefeuille et les nouveaux ordres
export async function envoyerCentre(etat) {
  const aEnvoyer = etat.trades.filter((t) => t.idOrdre && !t.envoye).reverse().slice(0, 1000);
  const corps = {
    mode: etat.mode === 'reel' ? 'reel' : 'fictif',
    solde_especes_eur: Math.max(0, Math.round(etat.cash * 100) / 100),
    positions: Object.values(etat.positions).map((p) => ({ actif: p.symbole.toUpperCase(), quantite: p.quantite, prix_eur: p.dernierPrix })),
    ordres: aEnvoyer.map((t) => ({ id: t.idOrdre, date: t.t, sens: t.cote, actif: t.symbole.toUpperCase(), quantite: t.quantite, prix_eur: t.prix, frais_eur: Math.round(t.frais * 100) / 100 })),
  };
  const r = await fetch(url(), { method: 'POST', headers: entetes(), body: JSON.stringify(corps) });
  const texte = await r.text().catch(() => '');
  if (!r.ok) throw new Error(`Centre financier : envoi refusé (${r.status}) ${texte}`.slice(0, 300));
  for (const t of aEnvoyer) t.envoye = true;
  return texte;
}
