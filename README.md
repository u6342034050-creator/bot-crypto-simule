# Bot crypto simulé

Un bot qui gère un portefeuille crypto **en argent fictif** (10 000 € au départ, +500 € fictifs chaque mois).
Il tourne tout seul sur GitHub toutes les 30 minutes, gratuitement, avec les vrais prix (CoinGecko).

## Ce que fait le bot
- Regarde les 250 plus grosses cryptos (pas seulement Bitcoin et Ethereum), sans les stablecoins ni les copies.
- Achète celles qui montent de façon régulière (tendance sur 7 et 30 jours), pas celles qui ont explosé en un jour.
- Garde-fous : 10 % max par crypto, 30 % max en petites cryptos, 20 % toujours gardés en euros,
  stop-loss sur chaque achat, prise de bénéfice automatique, pause des achats si le marché baisse
  ou si le portefeuille perd 15 % depuis son plus haut.
- Frais (0,1 %) et écart de prix simulés, pour des résultats honnêtes.

## Données
- `docs/data/resume.json` : résumé pour l'onglet Crypto du centre financier (fictif, ne pas additionner au patrimoine réel).
- `docs/data/state.json` : l'état complet du bot.

## Ajouter de l'argent (fictif)
Onglet **Actions** → **Bot crypto (simulation)** → **Run workflow** → indiquer le montant.

## Réglages
Tout est dans `bot/config.mjs`.

## Argent réel
Désactivé. Voir `bot/exchange.mjs` : il faudra un exchange régulé, une clé API sans droit de retrait,
deux confirmations dans les secrets GitHub et un plafond. On le construira ensemble avant d'y mettre un euro.
