# Bot crypto simulé

Un bot qui gère un portefeuille crypto **en argent fictif** (10 000 € au départ, +150 € fictifs chaque mois).
Il tourne tout seul sur GitHub toutes les 30 minutes, gratuitement, avec les vrais prix de Kraken (en euros).

## Ce que fait le bot (méthode depuis le 30/11/2026)
- **Noyau (80 %)** : Bitcoin et Ethereum, chacun gardé tant qu'il est au-dessus de sa moyenne des 45 derniers jours
  (marge de 2 %), sinon le bot se met à l'abri en euros. C'est le « suivi de tendance » des gérants professionnels :
  on ne prédit rien, on suit le mouvement et on évite les grosses chutes.
  **Rebond** : si l'un des deux tombe 22 % sous sa moyenne, la chute est exagérée et le bot achète
  (« acheter quand ça chute », mais seulement les vraies soldes) ; garde-fou s'il tombe encore 20 points plus bas.
- **Pépites (20 %)** : chaque lundi, les 3 cryptos (hors Bitcoin/Ethereum, hors stablecoins) qui montent le plus sur 30 jours
  parmi les 40 plus échangées en euros sur Kraken. Seulement quand le Bitcoin est au-dessus de sa moyenne 50 jours.
  Une pépite déjà achetée est gardée tant qu'elle reste dans les 8 meilleures (on laisse courir les gagnants).
- **Veille quotidienne** : chaque jour, les nouvelles sur les cryptos du bot (et les candidates) sont vérifiées.
  En cas de mauvaise nouvelle grave et confirmée (piratage, retrait de Kraken, fraude, poursuites, gros déblocage de jetons),
  la crypto est ajoutée à `docs/data/veille.json` : le bot ne l'achète plus et la revend s'il en a.
- Une ligne n'est retouchée que si elle s'écarte de plus de 25 % de sa cible (pour limiter les frais).
- Frais Kraken (0,40 %) et écart de prix simulés pour des résultats honnêtes.

## Tests sur le passé (`docs/backtest/`)
`node bot/backtest.mjs` rejoue le vrai cerveau du bot jour après jour sur 2 ans de prix réels Kraken
(historique téléchargé par le workflow « Historique pour tests »). Résultats au 30/11/2026, sur 10 000 € :
| | Résultat | Pire baisse |
|---|---|---|
| Ancienne méthode (petites cryptos en momentum) | −80 % | −83 % |
| Bitcoin acheté et gardé | −30 % | −52 % |
| Méthode du 30/11 sans rebond | +35 % | −34 % |
| Avec rebond | +60 % | −33 % |
| **Méthode actuelle (rebond + on laisse courir les pépites gagnantes)** | **+79 %** | **−32 %** |

Idées testées et écartées (moins bonnes sur ces 2 ans) : vendre quand ça a « trop monté », acheter dès −10/−15 %,
cassures de Donchian (« Catching Crypto Trends »), ciblage de volatilité, pépites parmi les 60-80 plus échangées.
| Noyau seul | +54 % | −29 % |
Positif sur chacune des deux moitiés de la période. Le passé ne garantit rien pour la suite.

## Données
- `docs/data/resume.json` : résumé pour l'onglet Crypto du centre financier (fictif, ne pas additionner au patrimoine réel).
- `docs/data/state.json` : l'état complet du bot.

## Ajouter de l'argent (fictif)
Onglet **Actions** → **Bot crypto (simulation)** → **Run workflow** → indiquer le montant.

## Réglages
Tout est dans `bot/config.mjs`.

## Argent réel (Kraken) — ÉTEINT
Code prêt dans `bot/reel.mjs` et `bot/kraken.mjs`. Il s'allume tout seul le 30 décembre 2026 (`activationReel` dans
`bot/config.mjs`) SI le test fictif est réussi (pas plus de 5 % de perte et au moins aussi bien que le Bitcoin seul)
ET si Chris a posé lui-même les secrets GitHub (Settings → Secrets and variables → Actions) :
`KRAKEN_API_KEY`, `KRAKEN_API_SECRET` (clé SANS droit de retrait) et `PLAFOND_REEL` (euros max, ou `tout` pour utiliser tous les euros du compte, y compris les ajouts futurs).
La décision est prise une seule fois et gardée dans `docs/data/activation.json`. Pour tout arrêter : `activationReel: null`
ou supprimer le secret `PLAFOND_REEL`.
Le bot ne dépense jamais plus que le plafond, n'utilise que les euros du compte et ne vend que ce qu'il a acheté.
Au passage au réel, le bot « adopte » les cryptos déjà présentes sur Kraken (demande de Chris, `adopterCryptosExistantes`)
et peut les revendre selon ses règles. Le portefeuille fictif continue en parallèle pour comparer.

## Liaison avec l'onglet Crypto du centre financier
Sans clé : le bot lit les versements sur https://centre-financier.vercel.app/api/bot/crypto/public et publie son état dans `docs/data/centre.json` (même format que le POST de l’app).
Avec clé (optionnel) :
1. Dans le centre financier : onglet Crypto → Relier le bot → Créer la clé du bot (cfbot_…).
2. Sur GitHub : Settings → Secrets and variables → Actions → New repository secret,
   nom `CENTRE_FINANCIER_CLE`, valeur = la clé.
Ensuite, l'argent du bot vient des versements faits dans l'app (le dépôt mensuel automatique du bot s'arrête),
et le bot envoie son état à chaque passage. Il ne passe en réel que si l'app ET les secrets GitHub le permettent.
