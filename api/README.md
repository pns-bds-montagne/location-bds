# API du site de location · BDS Montagne

Le site de location lit et écrit dans le Google Sheet **Inventaire matériel BDS montagne** à travers ce petit
programme Google Apps Script. Il tourne gratuitement chez Google : rien à héberger.

| Fichier | Rôle |
|---|---|
| `Code.gs` | Tout le code de l'API (catalogue, prix, connexion par code mail, réservations, espace admin, mails, HelloAsso) |
| `appsscript.json` | Réglages du projet : fuseau horaire de Paris, autorisations, publication en application web |
| `tests/` | Tests automatiques sur une copie de ton inventaire (`TZ=Europe/Paris node tests/run.js`, facultatif) |

## Installation (15 minutes, une seule fois)

> Fais-le depuis le **compte Google du pôle** (`whiteoutclubpns@gmail.com`) : les mails (codes de connexion,
> confirmations, rappels) partiront de l'adresse du compte qui installe l'API. Ce compte doit pouvoir modifier le Sheet.
>
> L'API est un **projet Apps Script autonome**, pas un script lié au Sheet : ainsi, les éditeurs du Sheet ne peuvent
> pas modifier son code. Elle ouvre le Sheet grâce à `CONFIG.SHEET_ID`.

1. Connecté au compte du pôle, va sur [script.google.com](https://script.google.com), **Nouveau projet**, et nomme-le
   « API location BDS montagne ».
2. Dans `Code.gs`, efface tout et colle le contenu du fichier `Code.gs` fourni.
3. **Paramètres du projet** (roue dentée à gauche) → coche **Afficher le fichier manifeste « appsscript.json »**.
   Reviens dans l'éditeur, ouvre `appsscript.json` et remplace son contenu par celui du fichier fourni.
4. En haut de `Code.gs`, dans `CONFIG`, renseigne :
   - `SITE_URL` : l'adresse du site une fois en ligne (avec le `/` final), utilisée dans les mails et pour HelloAsso ;
   - `CONTACT_EMAIL` : l'adresse à laquelle les étudiants répondent (celle du BDS, par exemple).
5. Enregistre (Ctrl + S), choisis la fonction **setup** dans la liste en haut, puis **Exécuter**.
   Google demande d'autoriser l'accès : choisis ton compte, puis **Paramètres avancés → Accéder au projet**
   (c'est normal pour un script personnel). Le journal affiche le nombre d'articles lus (34) et les créneaux.
6. **Déployer → Nouveau déploiement** → type **Application Web** :
   - Exécuter en tant que : **Moi**
   - Qui a accès : **Tout le monde**

   Clique sur **Déployer** et copie l'URL qui finit par `/exec`. C'est l'adresse de l'API, à mettre dans `config.js` du site.
7. Vérifie : ouvre `TON_URL?action=catalogue` dans le navigateur, tu dois voir la liste du matériel en JSON.

**Après une modification du code** : Déployer → Gérer les déploiements → crayon → Version : **Nouvelle version** →
Déployer. L'URL reste la même. (Un nouveau déploiement créerait une nouvelle URL.)

## Ce qui se règle dans le Sheet, sans toucher au code

- **Paramètres** : adresses mail autorisées, durée maximale, validité du code, durée de connexion, emails des admins,
  créneaux au local (ajoute une ligne sous « Jeudi » pour un deuxième créneau ; colonne « Pour » : « Retour seulement » pour un créneau de retour, comme le lundi).
- **Annonce sur le site** (facultatif) : ajoute dans Paramètres une ligne `Annonce sur le site` avec le texte en colonne B.
- **Communauté WhatsApp** (facultatif) : ligne `Communauté WhatsApp` avec le lien d'invitation en colonne B, proposé pour le retrait sur rendez-vous.
  Il s'affiche en bandeau sur l'accueil. Efface le texte pour retirer le bandeau.
- **Tarifs** : prix par gamme et coefficients de durée. Le prix d'une location = prix week-end de l'article × coefficient
  du nombre de jours, arrondi à l'euro.
- **Onglets d'articles** : ajoute une ligne pour un nouvel article. Il apparaît sur le site (une minute de délai, ou
  lance `clearCache` dans l'éditeur).
- **Photos** : ajoute une colonne `Photo` dans un onglet d'articles et colle le lien de l'image (un lien Google Drive
  partagé « Tous les utilisateurs disposant du lien » marche). Sans photo, le site dessine l'article à sa couleur.

## Ce que le site écrit dans le Sheet

- **Réservations** : une ligne par article réservé, avec le même N° de réservation (R0001, R0002…), le nom, le contact,
  les mesures pour régler les fixations, les dates, le prix et le statut (Confirmée → Sortie → Rendue, ou Annulée).
  L'étudiant peut annuler lui-même depuis « Mes réservations » tant que le matériel n'est pas sorti et que la
  réservation n'est pas déjà payée en ligne. Il reçoit un mail, et les admins aussi.
- **Retours** : onglet créé tout seul au premier message du lien « Signaler un bug » (pied de page de chaque page).
  Une ligne par message : date, type (Bug ou Idée), message, page, adresse si l'étudiant est connecté, appareil.
  Coche la colonne « Traité » une fois le retour réglé.
- **Onglets d'articles** : quand un admin marque une réservation « Sortie », l'article passe en **Loué** avec le nom,
  le contact, la date de sortie et le retour prévu. Au retour, il repasse en **Disponible** (ou **Hors service** si
  l'état au retour est « À réparer »). L'onglet Récap reste donc juste, retards compris.

## Bloquer du matériel en dehors du site

Pour le voyage au ski ou un prêt organisé à la main, mets l'article en **Réservé** dans son onglet avec la
**date de sortie** et le **retour prévu** : le site ne le proposera pas sur ces dates. Sans dates, il est bloqué
jusqu'à ce que tu le remettes en Disponible. **Loué** bloque jusqu'au retour prévu (et au-delà s'il n'est pas rendu).
**Hors service** retire l'article du site.

## Paiement en ligne HelloAsso (facultatif)

Sans réglage, les étudiants paient au local. Pour activer le paiement en ligne :

1. Dans l'espace HelloAsso de l'association : **Mon compte → Intégrations et API**, copie le **Client ID** et le
   **Client secret**. Le « slug » de l'association est la fin de l'adresse de sa page HelloAsso
   (`helloasso.com/associations/<slug>`).
2. Dans Apps Script : **Paramètres du projet → Propriétés du script**, ajoute `HELLOASSO_CLIENT_ID`,
   `HELLOASSO_CLIENT_SECRET` et `HELLOASSO_ORG_SLUG`. Pour tester d'abord sans vrai argent, crée un compte sur
   helloasso-sandbox.com, utilise ses clés et ajoute `HELLOASSO_SANDBOX` = `true` (à supprimer ensuite).
3. Facultatif : dans **Intégrations et API**, colle l'URL de l'API dans **Mon URL de callback**. Les paiements sont
   alors notés « Payé : Oui » même si l'étudiant ferme la page avant de revenir sur le site. Sans ça, le site vérifie
   le paiement quand l'étudiant revient sur la page de confirmation.

HelloAsso ne prend pas de commission ; il propose au payeur une contribution volontaire facultative. L'association doit
avoir terminé la vérification de son compte HelloAsso pour recevoir l'argent.

## Sécurité et limites

- **Avant de mettre le site en ligne, restreins le partage du Sheet.** Il contiendra les noms, mails, téléphones, tailles
  et poids des étudiants. Aujourd'hui, toute personne qui a le lien peut le modifier : passe le lien en « Accès limité »
  et ne garde en éditeurs que les membres du pôle qui en ont besoin. L'API n'a pas besoin que le Sheet soit partagé.
- Les codes de connexion expirent après 10 minutes, 5 essais au plus, 5 codes par heure et par adresse.
  La connexion dure 30 jours (Paramètres). Seules les adresses étudiantes et les admins peuvent se connecter.
  `prenom.nom@etu.unice.fr` et `prenom.nom@etu.univ-cotedazur.fr` sont le même compte : l'étudiant retrouve ses
  réservations avec l'une ou l'autre (`CONFIG.LINKED_DOMAINS`).
- Un compte Gmail gratuit envoie au plus **100 mails par jour** (codes, confirmations, rappels). Au-delà, le site
  demande de réessayer le lendemain. Un compte Google Workspace monte à 1 500.
- Chaque étudiant peut avoir 3 réservations en cours (`CONFIG.LIMITS`), sans limite d'articles par réservation.
- Rappels automatiques : chaque jour vers 9 h, mail aux étudiants dont le retrait ou le retour est le lendemain.

## Actions de l'API (pour le site)

GET `?action=…` : `ping`, `settings`, `catalogue` (avec `start` et `end` au format AAAA-MM-JJ pour avoir les prix
et disponibilités de la période).

POST, corps JSON envoyé en `text/plain` : `quote`, `auth.request` (email), `auth.verify` (email, code → token),
`me`, `reservation.create`, `reservation.mine`, `reservation.get`, `reservation.cancel`, `payment.start`,
`payment.check`, `feedback` (message, kind, page, device), et pour les admins
`admin.day`, `admin.list`, `admin.update`, `admin.remind`, `admin.create`, `admin.edit` (modification complète d'une réservation). Réponse : `{ ok: true, data }` ou
`{ ok: false, error: { code, message } }`, avec un message prêt à afficher.
