# CLAUDE.md · Site de location du matériel · BDS Montagne (Polytech Nice)

Contexte du projet pour Claude Code. Le `README.md` explique l'installation pas à pas pour un humain.
Ici : comment le projet est construit, ses règles métier, ses conventions et ses pièges.

## En bref

- **Le but** : les étudiants de toute l'école (Polytech Nice) louent le matériel du pôle montagne du BDS.
  - Le matériel : skis, chaussures, bâtons, casques et un snowboard.
  - Les dates sont libres.
  - Le retrait et le retour se font au local du BDS, aux créneaux (retrait le jeudi 13h30–17h30 ; retour le jeudi ou le lundi avant 18 h) ou, pour le retrait, sur rendez-vous fixé sur WhatsApp.
- **Le responsable** : Théo Legrand, responsable du pôle montagne et admin du site. Il parle français.
  - Les textes du site **tutoient** l'étudiant.
  - Ils restent courts, simples et jamais vendeurs.
- **La pile** :
  - un site statique (`site/` : HTML, CSS et JavaScript sans framework ni compilation) ;
  - une API Google Apps Script (`api/Code.gs`) ;
  - le Google Sheet « Inventaire matériel BDS montagne » comme base de données ;
  - le paiement HelloAsso en option.
- **État en décembre 2026** : en ligne depuis le 7/12, testé (41 tests de l'API). Onglet Réservations vidé de ses réservations de test le 8/12, avant l'annonce officielle : la numérotation repart à R0001.
  - Tout vit sur le compte Google et GitHub du pôle, `whiteoutclubpns@gmail.com`, pour survivre au départ de Théo en PFE (février 2027). La relève au local n'est pas encore décidée.
  - L'API est un **projet Apps Script autonome** du compte du pôle (pas un script lié au Sheet) : les éditeurs du Sheet ne peuvent pas modifier le code. Il ouvre le Sheet par `CONFIG.SHEET_ID`.
  - Le site est publié par GitHub Pages depuis `site/`, avec le workflow `.github/workflows/pages.yml` : dépôt `pns-bds-montagne/location-bds`, adresse https://pns-bds-montagne.github.io/location-bds/.
  - Les photos du matériel viendront plus tard.

## Arborescence

```
api/Code.gs            Toute l'API (un seul fichier Apps Script, V8). CONFIG en haut du fichier.
api/appsscript.json    Manifeste : Europe/Paris, scopes, web app USER_DEPLOYING + ANYONE_ANONYMOUS.
api/tests/run.js       Tests de l'API (Node, sans dépendance) : scénarios complets.
api/tests/gas-mock.js  Simulation des services Apps Script (Sheet, cache, propriétés, mails…).
api/tests/fixtures.js  Copie du Sheet du 6 décembre 2026 (inventaire réel, admin remplacé par admin@bds-test.fr).
site/                  Le site à publier tel quel (racine du site).
  index.html           Accueil et catalogue          → assets/home.js
  reservation.html     Panier, connexion, paiement    → assets/reservation.js
  confirmation.html    Confirmation, retour HelloAsso → assets/confirmation.js
  mes-reservations.html Espace étudiant               → assets/mine.js
  admin.html           Espace admin                   → assets/admin.js
  config.js            API_URL, LOCAL_ADDRESS, INSTAGRAM_URL (public, rien de secret)
  assets/app.js        Noyau commun : window.BDS (API, session, panier, dates, dessins, composants)
  assets/art.js        Dessins SVG (paysage, nuit, pied de page, défs des skis) : window.BDS_ART
  assets/site.css      Tous les styles (jetons de design en :root)
  assets/fonts/        Police Geist auto-hébergée (licence OFL), assets/logo-bds.png (logo T-rex du BDS)
.github/workflows/pages.yml  Publie site/ sur GitHub Pages à chaque push sur main qui touche site/.
package.json           Seulement le script `npm test`, aucune dépendance.
```

Les outils de développement de la conversation d'origine (`tools/dev-server.js`, `tools/screenshots.py`,
`tools/build_demo.js`, `demo/`) n'ont pas été repris dans ce dépôt.

## Commandes

- `npm test` (ou `node api/tests/run.js`) : 41 tests de l'API sur une copie de l'inventaire. **À lancer après chaque changement de `Code.gs`.** Le script fixe lui-même le fuseau Europe/Paris.
  - Admin de test : `admin@bds-test.fr`. Étudiant : n'importe quelle adresse `@etu.unice.fr`.
- Pas de `npm install` : aucune dépendance. Il faut Node 18 ou plus.
- Pour voir le site en local, ouvrir `site/index.html` dans le navigateur : il appelle l'API réelle (`API_URL` de `config.js`).
- Publier le site : pousser sur `main`. Publier l'API : recoller `Code.gs` dans le projet Apps Script, puis **Déployer → Gérer les déploiements → Modifier → Nouvelle version**.

## Architecture

- Le site appelle `BDS.api(action, params)` (`app.js`).
  - **GET** `API_URL?action=…` pour `settings`, `catalogue` et `ping` (lectures publiques).
  - **POST** pour tout le reste : corps JSON envoyé en `Content-Type: text/plain;charset=utf-8`. Apps Script ne répond pas aux requêtes CORS « preflight », d'où ce type simple.
  - Apps Script répond par une redirection 302, que `fetch` suit tout seul.
  - Réponse : `{ ok: true, data }` ou `{ ok: false, error: { code, message, details } }`.
  - `message` est en français, prêt à afficher. Le code `session` déconnecte l'utilisateur côté site.
- `window.BDS_TRANSPORT(body, isGet)` remplace `fetch` s'il est défini. La démo s'en sert pour exécuter `Code.gs` dans le navigateur.
- L'API s'exécute avec le compte qui la déploie (`whiteoutclubpns@gmail.com`) : les mails partent de ce compte. Services utilisés :
  - SpreadsheetApp (Sheet ouvert par `CONFIG.SHEET_ID`) ;
  - CacheService : réglages (`settings:v2`), articles (`items:v1`) et réservations en cours (`booked:v1`) gardés 30 min (`CACHE_SECONDS`), vidés à chaque écriture de l'API (`handle_`, hors `READ_ONLY_`) et à chaque modification du Sheet (déclencheur `sheetChanged`) ; compteurs anti-abus, codes ;
  - LockService pour toute écriture ;
  - MailApp ;
  - PropertiesService : `TOKEN_SECRET`, clés HelloAsso, identifiants des paiements `ha_R0001` ;
  - UrlFetchApp vers HelloAsso ;
  - des déclencheurs créés par `setup()` : `sendDailyReminders` chaque jour vers 9 h, `sheetChanged` à chaque modification du Sheet (onEdit et onChange), `warmCache` toutes les 10 min pour garder le cache rempli.
  - Le catalogue et les devis lisent les réservations en cours dans le cache (`bookedLines_`). La création d'une réservation relit toujours le Sheet sous verrou.
- **Connexion** :
  - Un code à 6 chiffres arrive par mail. Il reste valable `codeMinutes` (10). Limites : 5 essais, 5 codes par heure et par adresse, 80 codes par jour, réserve gardée sur le quota de mails.
  - Le jeton est sans état : `base64url({e, x, v}) + '.' + HMAC-SHA256(TOKEN_SECRET)`. Il est valable `rememberDays` (30) et rangé dans `localStorage['bds.session']`.
  - Admin = adresse listée dans « Emails des admins ». Seuls les domaines autorisés et les admins peuvent se connecter.
  - **Comptes reliés** (8/12) : `prenom.nom@etu.unice.fr` et `prenom.nom@etu.univ-cotedazur.fr` sont la même boîte mail, donc le même compte (`CONFIG.LINKED_DOMAINS`, `accountKey_`, `sameAccount_`). Toute comparaison d'adresses passe par `sameAccount_` : mes réservations, ouverture et annulation d'une réservation, limite de 3 réservations en cours, admins. L'adresse enregistrée reste celle que l'étudiant a donnée. `settings` renvoie `linkedDomains`, et le formulaire de connexion dit « c'est le même compte ».

## Le Google Sheet (base de données)

ID `1sk8Wt4-a2Ql122VOE3ylttuE_X6NpC2c372XKZV0zcI`, paramètres régionaux fr_FR, fuseau Europe/Paris.

**L'API lit toujours les colonnes par leur titre**, sans accents ni majuscules (`norm_`), jamais par leur position.
Renommer un titre casse l'API. Ajouter des colonnes ne gêne pas.

- **Paramètres** : libellé en colonne A, valeur en colonne B, reconnus par le début du libellé.
  - « Adresses mail autorisées » (`etu.unice.fr, etu.univ-cotedazur.fr`)
  - « Durée maximale d'une location (jours) » (14)
  - « Validité du code reçu par mail (minutes) » (10)
  - « Le site se souvient de la personne pendant (jours) » (30)
  - « Emails des admins »
  - « Annonce sur le site » (facultatif, c'est le bandeau en haut de l'accueil)
  - « Caution » (facultatif, en euros, 50 par défaut, 0 pour la retirer) : affichée dans le récapitulatif, le mail de confirmation et le rappel de retrait
  - « Communauté WhatsApp » (facultatif, lien `https://` d'invitation) : proposé à qui choisit le retrait sur rendez-vous (formulaire, confirmation, mail)
  - « Local fermé … » (facultatif, une ligne par période) : « du 19/12/2026 au 03/01/2027 » écrit en texte en colonne B (ou les deux dates en B et C), bornes comprises. Voir « Fermeture du local » dans les règles métier. La colonne B est au format heure sous le tableau des créneaux : des dates tapées comme des dates y deviennent « 00:00 » et ne sont pas lues.
  - « Budget de départ · … (€) » (facultatif, une ligne par enveloppe, toutes additionnées) : montant en colonne B, note facultative en colonne C. Le libellé après « Budget de départ » devient le nom de l'enveloppe (`budgetLabel_`). En décembre 2026 : « matériel ski » 290 € et « matériel commun » 115 € (rando, bivouac : répartition à décider). Lu seulement par `admin.budget`, jamais renvoyé par `settings`.
  - Créneaux : sous une ligne de titres `Jour | De | À | Pour`, une ligne par créneau (`Jeudi | 13:30 | 17:30 | Retrait et retour`).
    - `Pour` : vide ou « Retrait et retour » (les deux), « Retour seulement », « Retrait seulement » (`slotUse_`). Le lundi est « Retour seulement ».
    - `De` peut rester vide : le créneau s'affiche « avant 18h » (`Lundi |  | 18:00 | Retour seulement`).
- **Tarifs** :
  - prix pour un week-end par gamme : skis 8/10/13/15 €, mauvais état −2 € ; chaussures 4/5/7/10 €, −1 € ;
  - casque 3 €, snowboard 11 €, bâtons 0 € ;
  - table de durée : titres `Jours d'utilisation | Coefficient`, jours 1 à 7 = 0,80 / 1,00 / 1,35 / 1,65 / 1,90 / 2,10 / 2,25, puis la ligne « Par jour au-delà de 7 » = 0,15.
- **Onglets d'articles** `Skis`, `Chaussures`, `Bâtons`, `Casques`, `Snowboards` :
  - Colonnes communes : N° (SKI-01, CHA-01, BAT-01, CAS-01, SNO-01), Marque (modèle compris), Coloris, Gamme, État, Prix week-end, Statut, Loué à, Contact, Date de sortie, Retour prévu, Remarques.
  - Colonnes propres :
    - skis : `Taille (cm)`, `À farter` ;
    - chaussures : `Pointure (EU)`, `Mondopoint`, `Semelle (mm)` ;
    - bâtons : `Longueur (cm)` ;
    - casques : `Taille` ;
    - snowboards : `Taille (cm)`, `Fixations`.
  - Colonne `Photo` facultative. Un lien Google Drive y est converti en miniature.
  - **Prix week-end est une formule** qui lit Tarifs : l'API écrit cellule par cellule et ne réécrit jamais une ligne entière.
  - Statut (liste déroulante) : `Disponible`, `Loué`, `Réservé`, `Hors service`.
- **Réservations** : une ligne par article, regroupées par N° de réservation (R0001, R0002…, numéro max + 1 sous verrou).
  - Colonnes : N° réservation, Créée le, Nom, Email, Téléphone, Taille (cm), Poids (kg), Niveau, Article (N°), Catégorie, Début, Fin, Jours, Prix, Retrait, Retour prévu, Paiement, Payé, Statut, Réglage DIN, État au retour, Remarques.
  - Listes déroulantes strictes :
    - Paiement : `HelloAsso` / `Sur place` ;
    - Payé : `Oui` / `Non` ;
    - Statut : `Confirmée` / `Sortie` / `Rendue` / `Annulée`.
  - Les heures de Retrait et de Retour prévu viennent du créneau (début pour le retrait, fin pour le retour).
- **Récap** : formules qui comptent les statuts des onglets d'articles. « En retard » = Loué avec un Retour prévu avant aujourd'hui.
- **Ventes** (ajouté le 7/12) : ventes de matériel hors location, saisies à la main (Date, Article, Prix, Paiement, Remarques, total en G2). Lu seulement par `admin.budget` (colonnes Date, Article, Prix).
- **Dépenses** (créé par l'API au premier achat, `purchasesSheet_`) : une ligne par achat ou dépense : N° (`A001`…), Ajouté le, Article, Statut (`Prévu` / `Acheté` / `Abandonné`, liste déroulante), Prix unitaire, Quantité, Date d'achat, Boutique, Lien, Image, Détails, Ajouté par. Rempli depuis la vue Budget, modifiable à la main : un statut vide vaut Prévu, une ligne sans N° est désignée par sa ligne (`#7`) et reçoit un N° à sa première modification par le site. On ne supprime pas de ligne : un achat qu'on ne fera pas passe en `Abandonné`.
- **Retours** (créé par l'API au premier retour) : une ligne par message du bouton « Signaler un bug » : Date, Type (`Bug` / `Idée`), Message, Page, Adresse (celle du jeton si connecté), Appareil (« Téléphone · Safari · iOS · 390 px »), Traité (à cocher à la main). 40 retours par jour au plus, champ piège `website` contre les robots, aucun mail envoyé. `feedback` est dans `READ_ONLY_` : il ne vide pas le cache.
- Pour écrire du texte libre, passer par `txt_()`.
  - Il ajoute une apostrophe devant la valeur : pas de formule injectée, le 0 du téléphone est gardé, un réglage DIN « 5,5 » n'est pas converti en nombre.
  - Côté lecture, `getValues()` rend des objets `Date`. Paramètres et Tarifs sont lus avec `getDisplayValues()` (« 0,80 », « 8€ ») et passés par `num_()`.

## Règles métier

- **Prix d'un article** = `Math.round(Prix week-end × coef(jours))`, avec jours = fin − début + 1.
  - Au-delà de 7 jours : coef(7) + 0,15 par jour de plus.
  - Le total est la somme des articles. 14 jours au plus.
  - Exemples : pack skis + chaussures bas de gamme = 15 € le week-end, moyenne gamme = 20 €.
  - Choix de Théo : une grille la plus simple possible.
- **Bâtons** : offerts, une paire par paire de skis. Le site les ajoute au panier tant qu'il en reste (`cart.poles`).
- **Retrait** au dernier créneau de retrait avant ou égal au début. **Retour** au premier créneau de retour après la fin (`slotFor_(d, s, 'pickup' | 'return')`, même logique côté site dans `BDS.slots`).
  - Week-end : retrait le jeudi, retour le lundi avant 18 h. Une location qui finit le lundi se rend le jeudi suivant.
  - Si le créneau de retrait est déjà passé (`period.tooLate`), seul le retrait sur rendez-vous est possible (`pickup: 'rdv'`).
  - Rendez-vous : un numéro WhatsApp valide est obligatoire (`validPhone_`, erreur `telephone`, sauf réservation créée par un admin). Le pôle écrit à l'étudiant sur WhatsApp ; l'admin a un lien « Écrire sur WhatsApp » (`wa.me`) sur chaque réservation avec un numéro.
- **Disponibilité** : un article est bloqué sur l'intervalle [retrait, retour[.
  - Un article rendu un jeudi peut donc repartir le même jeudi.
  - Une réservation `Sortie` dont le retour est dépassé bloque l'article sans limite.
  - Statuts saisis à la main dans un onglet d'articles :
    - `Hors service` retire l'article du site ;
    - `Loué` le bloque jusqu'au Retour prévu, et sans limite s'il est dépassé ou vide ;
    - `Réservé` le bloque entre Date de sortie et Retour prévu (sans limite s'il n'y a pas de dates, ignoré si la période est passée). Sert au voyage au ski géré sur WhatsApp.
- **Fermeture du local** (18/12, vacances de Noël du 19/12/2026 au 3/01/2027) : `closureOn_`, `closedError_`, et `BDS.closures` / `BDS.closureOn` côté site, remplis par `settings` (`closures` : from, to, label).
  - Un jour fermé n'a aucun créneau (`isSlotDay_` et `BDS.slots.isSlotDay`) : le retrait recule et le retour avance au premier créneau ouvert (recherche sur 60 jours). Une location qui finit juste avant la fermeture se rend donc à la réouverture.
  - Une location dont un jour d'utilisation tombe dans la fermeture est refusée (`ferme`, 409, message avec les dates et la réouverture), sauf `admin.create` (`ignoreClosure`) et `admin.edit` (`adminPeriod_`). En rendez-vous, si la veille du départ est fermée, le retrait se fait le jour même.
  - Calendrier : jours fermés hachurés et non sélectionnables, raccourcis « Ce week-end » grisés s'ils tombent dedans, fin de location bornée à la veille de la fermeture suivante, ligne « Local fermé du … au … » dans la légende. Accueil : un panier gardé avec des dates fermées affiche « Le local est fermé ces jours-là » et « Changer mes dates ».
  - Les réservations déjà sorties ne bougent pas toutes seules : leur Retour prévu se change à la main (Réservations et onglet de l'article), comme le 18/12 pour R0001, R0014 et R0015 (au lundi 4/01).
- **Limites** : pas de limite d'articles par réservation (retirée le 8/12, choix de Théo), 3 réservations en cours par compte. Une réservation créée depuis l'espace admin (`admin.create`) n'a pas la limite des 3.
- **Cycle de vie** :
  - La réservation est confirmée automatiquement.
  - L'admin la marque `Sortie` : l'onglet de l'article passe en Loué, avec nom, contact, date de sortie et retour prévu.
  - Elle devient ensuite `Rendue` (article de nouveau Disponible, ou Hors service si l'état au retour est « À réparer ») ou `Annulée`.
  - L'étudiant annule lui-même depuis « Mes réservations » (`reservation.cancel`) tant que la réservation est `Confirmée` et pas déjà payée en ligne (choix de Théo, 8/12) : mail à l'étudiant et aux « Emails des admins » (sinon à `CONTACT_EMAIL`). Une fois le matériel sorti, ou si elle est payée (remboursement), c'est un admin qui annule.
- **Paiement** : `Sur place` (au retrait) ou `HelloAsso`.
  - HelloAsso fonctionne par une intention de paiement qui porte `metadata.reservation` et revient sur `confirmation.html?resa=…`.
  - `payment.check` vérifie auprès de l'API HelloAsso. La notification (webhook) revérifie aussi : on ne croit jamais son contenu.
  - Si HelloAsso ne répond pas, la réservation reste confirmée et se paie au local.
- **Mails** : code de connexion, confirmation, rappel de retrait la veille, rappel de retour la veille, relance de retard (bouton admin).
  - Un compte Gmail gratuit est limité à 100 mails par jour.

## API (`routes_()` dans `Code.gs`)

| Action | Accès | Paramètres | Renvoie |
|---|---|---|---|
| `settings` (GET) | public | – | slots, maxDays, allowedDomains, codeMinutes, pricing, levels, returnStates, onlinePayment, announcement, contactEmail, today |
| `catalogue` (GET) | public | start, end, pickup (facultatifs) | items (sans les Hors service), avec available et periodPrice si dates ; period |
| `quote` | public | start, end, pickup, items[] | period, lines, total |
| `auth.request` / `auth.verify` | public | email / email, code | sent / token, email, isAdmin, expiresAt |
| `me` | connecté | token | email, isAdmin |
| `reservation.create` | connecté | start, end, pickup, items[], name, phone, height, weight, level (si skis), payment `helloasso`\|`surplace`, remarks | reservation, payment.redirectUrl ou paymentError |
| `reservation.mine` / `reservation.get` | connecté | – / numero | ses réservations / une réservation |
| `reservation.cancel` | connecté (sa réservation) | numero | reservation (statut Annulée) |
| `feedback` | public | message, kind `Bug`\|`Idée`, page, device, email (facultatif), website (piège à robots) | sent |
| `payment.start` / `payment.check` | connecté | numero | nouveau lien HelloAsso / paid |
| `admin.day` | admin | date | retraits, retours, late, toCash, stock, sheetUrl |
| `admin.list` | admin | q, status, from, to | reservations (300 au plus) |
| `admin.update` | admin | numero, item (facultatif), changes {status, paid, payment, din, returnState, notes} | reservation (et synchronise les onglets d'articles) |
| `admin.remind` / `admin.create` | admin | numero, kind `retrait`\|`retour` / comme reservation.create + email | sent / reservation |
| `admin.edit` | admin | numero, changes {name, email (vide permis), phone, height, weight, level, start, end, pickup, items [{id, price}], payment, paid, notes, notify} | reservation, mailed |
| `admin.budget` | admin | – | sources, start, rentals {cashed, cashedCount, toCash, toCashCount, toCashList}, sales, purchases, spent, planned, available, net, forecast, sheetUrl |
| `admin.purchase` | admin | id (vide pour ajouter, N° ou #ligne pour modifier), changes {name, unitPrice, qty, status, date, shop, url, image, details} | purchase |
| `admin.linkInfo` | admin | url | url, name, image, price, currency, shop, description |

Codes d'erreur fréquents :
- `dates`, `trop_tard`, `indisponible` (409, avec `details.items`), `session` (401), `interdit` (403), `introuvable` (404) ;
- connexion : `email_domaine`, `code_faux`, `code_expire`, `code_bloque`, `trop_de_demandes`, `quota` ;
- annulation : `annulee` (déjà annulée), `annulation_impossible` (matériel sorti), `deja_paye` ; retours : `message`, `trop_de_demandes` ;
- formulaire : `nom`, `taille`, `poids`, `niveau`, `panier`, `limite`.

Une réservation publique (`publicReservation_`) donne :
- le numéro, le statut et les dates (start, end, label, pickup, pickupSlot, pickupByAppointment, due, dueSlot) ;
- le paiement (payment, paid, total) et le nom ;
- la taille, le poids et le niveau ;
- items[] (id, category, label, price, sizeLabel, color).

Pour un admin, s'y ajoutent l'email, le téléphone, les remarques, `late`, le DIN et l'état au retour.

## Site (`site/`)

- **Code** :
  - JavaScript « à l'ancienne » volontairement : `var`, fonctions, une fonction auto-appelée par fichier, `'use strict'`. Pas de module, pas de compilation.
  - Ordre de chargement : `config.js`, puis `art.js`, `app.js` et le script de la page, tous en `defer`.
  - Le HTML est fabriqué par gabarits de chaînes : **toute donnée passe par `BDS.esc()`**.
  - Événements délégués sur des attributs `data-*`.
  - `<span data-icon="nom">` devient une icône au chargement. `data-art="clé"` insère un dessin de `art.js`.
- **`window.BDS`** (`app.js`) regroupe :
  - les appels : `api`, `settings()` (cache de 10 min en sessionStorage) ;
  - les données du navigateur : `session`, `cart` (articles, dates, mode de retrait, bâtons) ;
  - les dates en français (`BDS.date`), les créneaux (`BDS.slots`) ;
  - le dessin : `icon`, `render(item)`, `thumb()` ;
  - les textes d'articles (`BDS.item`), `toast`, `busy` ;
  - les composants : `mountLogin(conteneur, options)`, `datePicker(options)`, `resaCard(r)`, `statusTag`, `downloadIcs`.
- **Menus déroulants** (fin de `app.js`) : sur ordinateur (`(hover: hover) and (pointer: fine)`), la liste ouverte d'un `<select>` est dessinée par le site (`.dd-list`, `.dd-opt` dans `site.css`).
  - Le `<select>` reste la référence : affichage fermé, valeur, événement `change`. Rien à changer dans le code des pages, les `<select>` ajoutés plus tard sont pris en charge.
  - Sur téléphone et tablette tactile, menu natif. `<select data-native>` garde toujours le menu natif.
  - Clavier : flèches, Entrée, Échap, Tab, recherche par lettre.
- **Calendrier des dates** : point vert les jours de retrait (jeudi), point bleu les jours de retour seulement (lundi, `slot-ret`), légende tirée des créneaux, consigne « uniquement les jours où tu skies ».
- **Tri du catalogue** : « Trier par » (taille, prix, gamme) plus un bouton croissant / décroissant (`data-sort-dir`, `state.dir` dans `home.js`), sur ordinateur et téléphone.
- **Cache du catalogue** : `BDS.api('catalogue')` est gardé 60 s en mémoire et dans `sessionStorage['bds.catcache']` par période et mode de retrait, vidé à chaque écriture (POST). La page de réservation reprend donc le catalogue de l'accueil sans attendre. L'accueil et la réservation préchargent l'autre mode de retrait (`BDS.prefetchCatalogue`) : basculer créneau / rendez-vous est instantané.
- **Spams** : les mails du compte du pôle arrivent souvent en spam. Le panneau du code et la confirmation le disent.
- **Connexion rapide** (8/12) : le panneau du code s'ouvre dès le clic sur « Recevoir un code », avec « Envoi du code… » jusqu'à la réponse (retour à l'adresse avec l'erreur si l'envoi échoue). Pendant `auth.verify`, les cases sont grisées, en lecture seule, avec une roue (`.is-checking`). `BDS.wakeApi()` envoie un `ping` (au plus toutes les 45 s) à l'affichage du formulaire, au focus du champ mail et au retour sur l'onglet quand le panneau du code est ouvert : le premier appel après un moment sans visite prend plusieurs secondes.
- **Créneau de retrait côté site** : toujours `BDS.slots.pickupSlot(start, slots)` ({ date, slot, passed }), jamais `period.pickup` de l'API, qui vaut la veille du départ (ou aujourd'hui) en mode rendez-vous. Si le créneau est passé, le choix « créneau » est grisé (accueil) ou remplacé par le message « Le créneau du … est passé » (réservation).
- **Calendrier** : `range-solo` sur le jour de début tant qu'aucune fin n'est prévisualisée (pas de demi-bande) ; la bande d'aperçu s'efface quand la souris quitte le calendrier.
- **Signaler un bug** : lien ajouté par `chrome()` dans `.footer-bottom` et `.slim-footer .wrap` de chaque page, fenêtre `BDS.openFeedback()` (type, message, adresse facultative si pas connecté).
- **Espace admin, journée au local** (8/12) : sous chaque étudiant, une ligne « R0003 · dates · N jours · retour (ou retrait) » (`resaMeta`) et un bouton « Voir en grand » (`data-view-resa`, aussi dans la liste des réservations) qui ouvre `openResa(r)` : étudiant (mail, téléphone, WhatsApp, mesures), dates (retrait, retour, création), matériel avec DIN et état au retour, paiement et caution, remarques. « Réglage des fixations » se base sur la présence de skis, pas sur la taille : une réservation entrée à la main sans mesures affiche « taille ? · poids ? » et « à demander au retrait ». Un champ DIN par paire de skis quand une réservation en a plusieurs (`data-din-item`), sinon un seul pour toutes.
- **Modifier une réservation** (8/12, `openEdit` et `admin.edit`) : bouton « Modifier » à côté de « Voir en grand » (journée, cartes, liste) et dans « Voir en grand ». Étudiant, mail (vide permis pour les réservations entrées à la main), téléphone, mesures, niveau, dates, retrait au créneau ou sur rendez-vous, matériel (ajout depuis le catalogue de la période, articles pris grisés, retrait), prix ligne par ligne (« Recalculer les prix au tarif » passe par `quote`), paiement, payé, remarques, et case « Envoyer le récapitulatif à jour par mail ». Côté API : dates et matériel seulement si la réservation est Confirmée (une fois sortie, les onglets d'articles bloquent le matériel), disponibilités vérifiées en ignorant la réservation elle-même, article retiré = ligne supprimée (`deleteRow`, du bas vers le haut), article ajouté = nouvelle ligne avec la même date de création, cellules écrites une par une. Le marqueur « Retrait sur rendez-vous » des remarques suit le mode de retrait.
- **Espace admin préchargé** (8/12) : à l'arrivée, la journée, les créneaux voisins et la liste complète des réservations sont chargés et gardés en mémoire (`cache`, appels jamais doublés, une vue chargée il y a moins de 15 s ne se recharge pas). Une vue déjà chargée s'affiche tout de suite puis se met à jour en arrière-plan si les données ont changé, sans redessiner pendant une saisie. Recherche et filtre de la liste faits dans la page. Après une action, `refresh()` vide la mémoire et recharge la vue sans écran de chargement.
- **Budget** (18/12, vue `budget`, `renderBudget`, `openPurchase`) : trésorerie du pôle, calculée par `admin.budget`.
  - **Disponible** = budget de départ (lignes de Paramètres) + locations encaissées (lignes payées, hors annulées) + ventes (onglet Ventes) − achats faits. **Trésorerie nette** = disponible − achats prévus. **À encaisser** (locations pas encore payées, hors annulées) est à part, avec la trésorerie « une fois tout encaissé ». Les cautions ne sont jamais comptées (elles ne sont pas dans le Sheet).
  - Écran : cinq chiffres (Disponible, Recettes totales = locations encaissées + ventes, Achats prévus, Trésorerie nette, À encaisser ; sur téléphone, 2 × 2 sans À encaisser), cartes des achats prévus (photo, nom lié à la page, boutique, quantité × prix, détails, « Marquer acheté », « Modifier », « Voir en ligne »), détail « D'où vient le disponible » avec les enveloppes et leurs notes, achats faits et abandonnés en liste. Remboursements et autres dépenses passent aussi par « Ajouter un achat », sans lien.
  - **Lien d'un article** (`admin.linkInfo`, `pageInfo_`) : l'API lit la page avec `UrlFetchApp` et en tire nom, photo, prix, devise, boutique et description, d'abord dans le JSON-LD schema.org (`Product`, `ProductGroup` et ses variantes ; un « produit » sans prix ni photo, comme celui que Glisshop met à son nom pour ses étoiles d'avis, est ignoré), puis dans l'Open Graph (`og:*`, `product:price:amount`), puis `<title>` et `itemprop="price"`. Le suffixe « | Boutique » du titre est retiré. Testé le 18/12 sur Glisshop et Ekosport (nom, photo, prix). Decathlon, Snowleader et Leboncoin refusent les robots (403), Amazon renvoie une page vide : l'erreur le dit et l'admin remplit à la main. Dans la fenêtre, coller le lien lance la lecture, et un champ déjà tapé à la main n'est jamais écrasé.
  - « Marquer acheté » ouvre la fenêtre en « Déjà acheté », datée du jour, pour noter le vrai prix. Photos des boutiques avec `referrerpolicy="no-referrer"` ; une photo qui ne charge pas laisse place à une icône.
  - Le budget est préchargé à l'arrivée et vidé après chaque action (un paiement le change aussi).
- **Calcul du DIN à la main** (8/12, `openDinCalc`) : bouton « Calculateur DIN » en haut de la journée, « Calculer à la main » sous chaque champ DIN (un par paire pour les groupes) et « Recalculer à la main » dans « Voir en grand ». Poids, taille, chaussures du pôle (remplit la semelle) ou semelle libre, type de skieur 1 à 3 avec sa description, âge (moins de 10 ans ou 50 ans et plus : une ligne plus haut). Affiche chaque étape et le tableau, avec les lignes poids, taille, départ et résultat et la colonne surlignées. « Utiliser » enregistre sur la réservation (sur la paire choisie pour un groupe). Le calcul automatique et la fenêtre passent par la même fonction `dinCompute`.
- **DIN conseillé** (8/12, `dinAdvice` dans `admin.js`) : valeur de départ ISO 11088 d'après les tableaux des manuels techniques Marker 2017/18 (§ 11.1) et Armada 2022/23 (p. 68-69), identiques sur le domaine retenu, affichée sous le champ DIN et détaillée dans « Voir en grand ». Code du poids et code de la taille, on garde le plus haut (lettre la plus petite) ; niveau = type de skieur (débutant 1, intermédiaire 2 = +1 ligne, confirmé 3 = +2) ; âge 10 à 49 ans supposé ; colonne = semelle de la paire de chaussures (colonne « Semelle (mm) » de l'onglet Chaussures, lue dans le catalogue public : pas besoin de l'API). Volontairement limité aux lignes H à O et aux semelles de 251 à 350 mm, où les valeurs sont sûres ; case vide = valeur la plus proche sur la ligne (règle du tableau). Rien n'est enregistré sans le bouton « Utiliser ». Pas de conseil (et la raison affichée) si : plusieurs paires de skis ou de chaussures, taille, poids ou niveau manquant, semelle vide, illisible ou imprécise (« 330-335 » à cheval sur deux colonnes), moins de 42 kg, semelle hors de 251-350. Valeurs vérifiées sur 13 cas tirés du tableau.
- **Réservations entrées à la main dans le Sheet** (WhatsApp, voyage) : possibles sans mail. Elles bloquent le matériel comme les autres, mais l'étudiant ne les voit pas dans « Mes réservations » et ne reçoit pas de rappel tant que la colonne Email est vide. Écrire les dates en vraies dates (pas en texte), sans le mot « rendez-vous » dans Remarques (il passe la réservation en retrait sur rendez-vous).
- **Annulation** : bouton « Annuler la réservation » sur les réservations Confirmées non payées de « Mes réservations », confirmation en deux temps (« Garder » / « Confirmer l'annulation »).
- **Stockage** :
  - localStorage : `bds.cart`, `bds.session`, `bds.profile` (nom, téléphone, mesures retenus), `bds.payment` ;
  - sessionStorage : `bds.settings`, `bds.last` (dernière réservation), `bds.cat`.
- **Dessins du matériel** : SVG générés depuis le texte de la colonne Coloris.
  - Les mots de couleur sont dans `COLORS` de `app.js`, le motif des skis dépend de l'ID.
  - Une photo (colonne Photo) remplace le dessin.
  - `art.js` a été généré une fois depuis les maquettes : c'est maintenant lui la source, à modifier directement.
- **Design validé avec Théo** (« simple et épurée mais jolie », pas « cheap », pas vendeur) :
  - Couleurs de `:root` : `--ink #111418`, `--ink2 #4A525C`, `--muted #626B76`, `--line #E7EAEE`, `--surf #F4F6F8`, `--soft #EEF1F4`, accent citron vert `--acc #B4D335`, ambre pour les alertes, vert foncé pour « payé ».
  - Police Geist. Arrondis de 14 à 32 px, boutons en pilule, ombres légères. Paysages de montagne en SVG en couches.
  - Points de rupture :
    - 760 px : téléphone ;
    - 1100 px : les filtres du catalogue et le récapitulatif passent au-dessus ;
    - 1280 px : l'admin passe des tableaux aux cartes.
  - Cibles tactiles de 44 px, `aria-label` sur les boutons-icônes, focus visible.
- **Écart avec les maquettes** : l'encart « Voyage au ski » est devenu le bloc « Le local du BDS ». Le voyage est annoncé par le bandeau « Annonce sur le site ».

## Pièges à connaître

- **Publication GitHub Pages qui échoue à `deploy-pages`** (8/12 et 18/12) : « No artifacts named "github-pages" were found », un raté de GitHub alors que l'envoi des fichiers a réussi. Ne pas faire « Re-run » : le lancement garde les fichiers du premier essai, en ajoute d'autres, et échoue avec « Multiple artifacts named "github-pages" ». Lancer plutôt un lancement neuf : Actions → « Publier le site » → « Run workflow » sur `main`. Un commit vide ne relance rien (le workflow ne réagit qu'aux changements de `site/`). Vérifier ensuite que les fichiers en ligne sont identiques au dépôt.
- **Le site et l'API se déploient séparément.**
  - Après un changement de `Code.gs`, il faut le recoller dans Apps Script puis faire **Déployer → Gérer les déploiements → Modifier → Nouvelle version**. Un « nouveau déploiement » change l'URL.
  - Si le contrat de l'API change, mettre le site à jour en même temps et garder la compatibilité.
- Apps Script met 0,5 à 2 s par appel : le site affiche des squelettes et des boutons « occupés ». Éviter de multiplier les appels.
- Les réglages, articles et réservations sont en cache 30 min, vidé tout seul à chaque modification du Sheet. Si `setup()` n'a pas été relancé après un changement de `Code.gs`, le déclencheur peut manquer : lancer `clearCache()` ou `setup()` dans l'éditeur.
  - **Les écritures faites par l'API Google Sheets (connecteur de Claude) ne déclenchent pas `sheetChanged`** : le cache n'est pas vidé. Après un réglage ajouté par Claude dans Paramètres, ou un nouveau `Code.gs` qui lit un nouveau réglage (le cache garde la forme de l'ancienne version, même clé `settings:v2`), lancer `clearCache()` dans l'éditeur ou retaper une cellule à la main. Vu le 18/12 avec la fermeture : `closures` restait vide.
  - Juste après « Nouvelle version », Google répond quelques minutes tantôt avec l'ancienne version, tantôt avec la nouvelle.
- Une requête à Apps Script coûte au moins 1 s (redirection de Google comprise) : c'est le plancher, le cache évite seulement les lectures du Sheet.
- `setValue` et `setValues` lisent les textes comme une saisie : passer par `txt_()`. Ne jamais écrire une ligne entière d'un onglet d'articles (formules).
- Les fonctions privées finissent par `_` (convention Apps Script). `setup`, `clearCache`, `testCatalogue` et `sendDailyReminders` se lancent depuis l'éditeur.
- Le verrou `LockService` ne doit pas être pris deux fois dans le même appel : `setResaField_`, par exemple, le prend lui-même.
- Les dates sont des « jours » à minuit heure de Paris (`parseYmd_`, `ymd_`). Pour comparer, utiliser `getTime()`, jamais des chaînes ISO en UTC.
- La simulation (`gas-mock.js`) ne reproduit ni la conversion des textes par Sheets (seule l'apostrophe est gérée), ni les quotas, ni les verrous. En cas de doute, vérifier dans le vrai Apps Script.
- Le dépôt, public, contient l'ID du Sheet dans `Code.gs`.
  - Ce n'est sans risque que si le Sheet est en **accès limité** : jamais de partage « Tous les utilisateurs disposant du lien » en modification.
  - Aucune adresse ni donnée personnelle dans les tests : les fixtures utilisent `admin@bds-test.fr`.

## Sécurité et données personnelles

- Avant l'ouverture, Théo doit restreindre le partage du Sheet : il est aujourd'hui modifiable par toute personne qui a le lien, avec une vingtaine d'éditeurs.
- Données gardées : nom, mail, téléphone, taille, poids, niveau. Elles ne servent qu'à la location. Vider ou anonymiser les saisons passées.
- Aucun secret dans `site/`. Les droits admin sont toujours vérifiés côté API.
- Pas de cookie ni de mesure d'audience sur le site.

## Reste à faire et idées

- **Mise en ligne** (décembre 2026) :
  - `CONTACT_EMAIL` (`whiteoutclubpns@gmail.com`) et `CONFIG.SITE_URL` (`https://pns-bds-montagne.github.io/location-bds/`) sont renseignés ;
  - créer le projet Apps Script sur le compte du pôle, coller `Code.gs` et le manifeste, lancer `setup()`, déployer en application web ;
  - mettre l'URL `/exec` dans `site/config.js`, pousser, puis tester un parcours complet.
- **Plus tard** :
  - les photos du matériel ;
  - activer HelloAsso (le BDS a déjà un compte), avec les propriétés de script `HELLOASSO_CLIENT_ID`, `HELLOASSO_CLIENT_SECRET`, `HELLOASSO_ORG_SLUG`, et `HELLOASSO_SANDBOX=true` pour tester.
- **Caution** : 50 € pour toute location, en espèces, par chèque ou HelloAsso (Théo, 7/12). Affichée dans le récapitulatif de la réservation, le mail de confirmation et le rappel de retrait (`depositHtml_`). Texte validé par Théo le 7/12 : rendue au retour, une partie peut être retenue si le matériel revient visiblement plus abîmé qu'au retrait.
- **Idées évoquées, non faites** :
  - des étudiants qui louent leur propre matériel de ski ou de rando via le BDS, avec les revenus reversés (idée du président du BDS) ;
  - la répartition des 115 € de matériel commun (rando, bivouac), pas encore décidée : une enveloppe de plus dans Paramètres quand ce sera fait ;
  - des statistiques et un historique des locations (l'onglet Réservations garde déjà tout : ne jamais supprimer de lignes, utiliser `Annulée`).
- **Voyage au ski de fin janvier 2027** : géré sur WhatsApp. Bloquer le matériel concerné avec le statut `Réservé` et des dates.
- **Maquettes validées** : le canevas Claude « Maquettes site location BDS montagne ». Le lien est privé et accessible à Théo seulement.
