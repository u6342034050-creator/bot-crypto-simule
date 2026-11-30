// Exécution des ordres. Deux "guichets" avec la même interface :
//  - simulation : ordres fictifs, frais et glissement de prix simulés
//  - reel       : branché plus tard sur un exchange (Kraken ou Binance) avec des clés API
import { CONFIG } from './config.mjs';

export function guichetSimulation() {
  return function executer({ cote, montant, quantite, prix, glissement }) {
    if (cote === 'achat') {
      const prixExecute = prix * (1 + glissement);     // on achète un peu plus cher que le prix affiché
      const frais = montant * CONFIG.fraisParOrdre;
      return { prixExecute, frais, quantite: (montant - frais) / prixExecute };
    }
    const prixExecute = prix * (1 - glissement);       // on vend un peu moins cher
    const brut = quantite * prixExecute;
    const frais = brut * CONFIG.fraisParOrdre;
    return { prixExecute, frais, montantNet: brut - frais };
  };
}

// Mode réel : volontairement pas encore branché.
// Pour l'activer il faudra (1) un compte vérifié sur un exchange régulé en France (PSAN/MiCA),
// (2) une clé API SANS droit de retrait, rangée dans les "Secrets" GitHub,
// (3) les secrets MODE=reel et CONFIRMATION_REEL=JE_COMPRENDS_LES_RISQUES,
// (4) un plafond d'argent réel (PLAFOND_REEL) que le bot ne pourra jamais dépasser.
export function guichetReel() {
  throw new Error('Mode réel pas encore activé : il sera construit et testé avec Chris avant tout argent réel.');
}
