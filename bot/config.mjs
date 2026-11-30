// Réglages du bot. Tout est modifiable ici, en un seul endroit.
// Méthode choisie le 30/11/2026 après test sur 2 ans de vrais prix Kraken (voir docs/backtest/) :
//  - un NOYAU qui suit la tendance des deux grosses cryptos (Bitcoin, Ethereum) : on les garde quand elles
//    sont au-dessus de leur moyenne des 45 derniers jours, on repasse en euros quand elles passent dessous ;
//  - une poche PÉPITES : chaque lundi, les 3 cryptos (hors grosses) qui montent le plus sur 30 jours parmi les 40
//    plus échangées sur Kraken, seulement quand le Bitcoin est en tendance haussière.
export const CONFIG = {
  capitalDepart: 10000,          // euros fictifs au départ
  devise: 'eur',
  depotMensuel: 150,             // euros fictifs ajoutés automatiquement le 1er de chaque mois (0 pour désactiver)
  plateforme: 'kraken',

  noyau: {
    actifs: ['BTC', 'ETH'],
    part: 0.8,                   // 80 % du portefeuille
    moyenneJours: 45,            // tendance : prix au-dessus de la moyenne des 45 derniers jours
    bande: 0.02,                 // marge de 2 % pour ne pas acheter/vendre à chaque petite oscillation
    glissement: 0.0005,
    // Ajouté le 30/11/2026 (testé sur 2 ans : +60 % au lieu de +35 %, mieux sur chaque moitié) :
    // si une grosse crypto tombe 22 % sous sa moyenne, la chute est exagérée : on achète le rebond.
    // On le garde jusqu'au retour de la tendance (ou +10 % au-dessus de la moyenne). Garde-fou : si elle tombe
    // encore 20 points plus bas (42 % sous la moyenne), on coupe et on attend le retour de la tendance.
    rebond: { entree: 0.22, sortie: 0.10, coupe: 0.20 },
  },
  pepites: {
    part: 0.2,                   // 20 % du portefeuille pour les cryptos moins connues
    nombre: 3,                   // 3 pépites à la fois
    univers: 40,                 // choisies parmi les 40 plus échangées en euros sur Kraken (on peut les revendre)
    reculJours: 30,              // "celles qui montent le plus sur 30 jours"
    filtreBitcoinJours: 50,      // seulement si le Bitcoin est au-dessus de sa moyenne 50 jours
    jourChoix: 1,                // lundi
    garderSiDansTop: 8,          // ajouté le 30/11 : une pépite détenue est gardée tant qu'elle reste dans les 8 meilleures
                                 // (« laisser courir les gagnants », moins de frais) : +79 % au lieu de +60 % sur 2 ans, mieux sur chaque moitié
    glissement: 0.003,
  },
  seuilReequilibrage: 0.25,      // on ne retouche une ligne que si elle s'écarte de plus de 25 % de sa cible
  ordreMin: 15,                  // pas d'ordre de moins de 15 €
  fraisParOrdre: 0.004,          // 0,40 % par ordre : tarif Kraken Pro pour les petits volumes (ordre au marché)

  // Passage automatique à l'argent réel (Kraken) à cette date, SI le test fictif est réussi
  // (pas plus de 5 % de perte ET au moins aussi bien que "acheter du Bitcoin et attendre"). Mettre null pour tout arrêter.
  activationReel: '2026-12-30T09:00:00Z',
  perteMaxTest: 0.05,
  adopterCryptosExistantes: true, // au passage au réel, le bot reprend les cryptos déjà sur Kraken (demande de Chris)

  // Jamais en pépite : euros-dollars (stablecoins), or tokenisé, devises, copies de Bitcoin/Ethereum
  exclus: ['USDT','USDC','DAI','PYUSD','EURT','EURC','EURR','USDG','RLUSD','USDS','USDE','USD1','FDUSD','TUSD','USDD','GUSD','LUSD','USDQ','EUROP','EURQ','USDR','PAXG','XAUT','TGBP',
    'USD','GBP','CHF','AUD','CAD','JPY','AED','WBTC','TBTC','CBBTC','LBTC','STETH','WSTETH','CBETH','RETH','WETH','METH','BETH','ETH2'],
};
