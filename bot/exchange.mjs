// Guichet simulation : ordres fictifs, frais et glissement de prix simulés (même interface que le guichet Kraken).
import { CONFIG } from './config.mjs';

export function guichetSimulation() {
  return function executer({ cote, montant, quantite, prix, glissement }) {
    if (cote === 'achat') {
      const prixExecute = prix * (1 + glissement); // on achète un peu plus cher que le prix affiché
      const frais = montant * CONFIG.fraisParOrdre;
      return { prixExecute, frais, quantite: (montant - frais) / prixExecute };
    }
    const prixExecute = prix * (1 - glissement); // on vend un peu moins cher
    const brut = quantite * prixExecute;
    const frais = brut * CONFIG.fraisParOrdre;
    return { prixExecute, frais, montantNet: brut - frais };
  };
}
