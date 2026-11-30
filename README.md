# Bot crypto simulé

Un bot qui gère un portefeuille crypto **en argent fictif** (10 000 € au départ, +150 € fictifs chaque mois).
Il tourne tout seul sur GitHub toutes les 30 minutes, gratuitement, avec les vrais prix (CoinGecko).

## Ce que fait le bot
- Regarde les 250 plus grosses cryptos (pas seulement Bitcoin et Ethereum), sans les stablecoins ni les copies.
- Achète celles qui montent de façon régulière (tendance sur 7 et 30 jours), pas celles qui ont explosé en un jour.
- Garde-fous : 10 % max par crypto, 30 % max en petites cryptos, 20 % toujours gardés en euros,
  stop-loss sur chaque achat, prise de bénéfice automatique, pause des achats si le marché baisse
  ou si le portefeuille perd 15 % depuis son plus haut.
- Frais Kraken (0,40 %) et écart de prix simulés, et uniquement des cryptos disponibles en euros sur Kraken, pour des résultats honnêtes.

## Données
- `docs/data/resume.json` : résumé pour l'onglet Crypto du centre financier (fictif, ne pas additionner au patrimoine réel).
- `docs/data/state.json` : l'état complet du bot.

## Ajouter de l'argent (fictif)
Onglet **Actions** → **Bot crypto (simulation)** → **Run workflow** → indiquer le montant.

## Réglages
Tout est dans `bot/config.mjs`.

## Argent réel (Kraken) — ÉTEINT
Code prêt dans `bot/reel.mjs` et `bot/kraken.mjs`, mais il ne s'allume que si Chris pose lui-même tous ces secrets GitHub
(Settings → Secrets and variables → Actions) :
`KRAKEN_API_KEY`, `KRAKEN_API_SECRET` (clé SANS droit de retrait), `PLAFOND_REEL` (euros max), `MODE=reel`,
`CONFIRMATION_REEL=JE_COMPRENDS_LES_RISQUES`, et si l'interrupteur de l'onglet Crypto est sur « Réel ».
Le bot ne dépense jamais plus que le plafond, n'utilise que les euros du compte et ne vend que ce qu'il a acheté.
Le portefeuille fictif continue en parallèle pour comparer.

## Liaison avec l'onglet Crypto du centre financier
Sans clé : le bot lit les versements sur https://centre-financier.vercel.app/api/bot/crypto/public et publie son état dans `docs/data/centre.json` (même format que le POST de l’app).
Avec clé (optionnel) :
1. Dans le centre financier : onglet Crypto → Relier le bot → Créer la clé du bot (cfbot_…).
2. Sur GitHub : Settings → Secrets and variables → Actions → New repository secret,
   nom `CENTRE_FINANCIER_CLE`, valeur = la clé.
Ensuite, l'argent du bot vient des versements faits dans l'app (le dépôt mensuel automatique du bot s'arrête),
et le bot envoie son état à chaque passage. Il ne passe en réel que si l'app ET les secrets GitHub le permettent.
