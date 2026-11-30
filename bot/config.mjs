// Réglages du bot. Tout est modifiable ici, en un seul endroit.
export const CONFIG = {
  capitalDepart: 10000,          // euros fictifs au départ
  devise: 'eur',
  depotMensuel: 150,             // euros fictifs ajoutés automatiquement le 1er de chaque mois (0 pour désactiver)

  // Univers : les 250 plus grosses cryptos, sans les "stablecoins" ni les copies
  univers: 250,
  volumeMin24h: 1_000_000,       // on ignore ce qui s'échange à moins de 1 M€ par jour (trop dur à revendre)

  // Catégories par rang de taille
  categories: [
    { nom: 'grosse',  rangMax: 20,  stopLoss: 0.10, glissement: 0.0005 },
    { nom: 'moyenne', rangMax: 100, stopLoss: 0.14, glissement: 0.0015 },
    { nom: 'petite',  rangMax: 250, stopLoss: 0.18, glissement: 0.0030 },
  ],

  // Garde-fous
  maxPositions: 10,
  maxParPosition: 0.10,          // jamais plus de 10 % du portefeuille sur une seule crypto
  risqueParTrade: 0.015,         // perte max visée par trade : 1,5 % du portefeuille si le stop-loss saute
  maxPetites: 0.30,              // au plus 30 % du portefeuille en petites cryptos
  reserveMin: 0.20,              // toujours garder au moins 20 % en euros
  fraisParOrdre: 0.004,          // 0,40 % de frais par achat ou vente : tarif Kraken Pro pour les petits volumes (ordre au marché)
  plateforme: 'kraken',
  // Passage automatique à l'argent réel (Kraken) à cette date, SI le test fictif est réussi
  // (pas plus de 5 % de perte ET au moins aussi bien que "acheter du Bitcoin et attendre").
  // Mettre null pour tout arrêter.
  activationReel: '2026-12-30T09:00:00Z',
  perteMaxTest: 0.05,
  adopterCryptosExistantes: true, // au passage au réel, le bot reprend les cryptos déjà sur Kraken (demande de Chris)          // le bot n'achète que des cryptos disponibles en euros sur Kraken
  disjoncteur: 0.15,             // si le portefeuille perd 15 % depuis son plus haut, pause des achats 48 h
  pauseDisjoncteurH: 48,
  maxAchatsParPassage: 2,        // le bot ne se précipite pas : 2 achats max toutes les 30 min
  cooldownH: 24,                 // après une vente, on ne rachète pas la même crypto avant 24 h

  // Signal d'achat (tendance / "momentum")
  achat: {
    hausse7jMin: 0.05,           // +5 % minimum sur 7 jours
    hausse7jMax: 0.80,           // au-delà de +80 %, c'est souvent trop tard (bulle)
    hausse24hMax: 0.20,          // on n'achète pas une crypto qui a pris +20 % en un jour
    hausse30jMin: 0.0,           // tendance de fond positive sur 30 jours
  },

  // Sorties
  vente: {
    declencheTrailing: 0.20,     // dès +20 %, on protège le gain
    trailing: 0.12,              // on revend si ça redescend de 12 % depuis le plus haut
    joursSansProgres: 14,        // après 14 jours sous +3 %, on libère la place
    progresMin: 0.03,
  },

  stablecoins: ['usdt','usdc','dai','fdusd','tusd','usde','usds','pyusd','usdd','frax','busd','gusd','eurc','eurt','usd0','usdy','rlusd','susde','usdtb','bfusd','usdf','usd1','lusd','crvusd','gho','usdx','paxg','xaut','ustb','buidl','susds','syrupusdc'],
  // Copies d'autres cryptos (wrapped, staked...) : on les ignore, on garde l'originale
  exclusNom: /wrapped|staked|bridged|restaked|liquid staking|binance-peg|tokenized|\bbridge\b/i,
  exclusSymbole: ['wbtc','weth','steth','wsteth','cbbtc','cbeth','reth','weeth','ezeth','jitosol','msol','bnsol','lbtc','solvbtc','tbtc','meth','rseth','oseth','wbeth','bsc-usd','clbtc','jupsol','wbt'],
};

