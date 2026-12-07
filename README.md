# Site de location du matériel · BDS Montagne

Tout le site de location du pôle montagne, prêt à mettre en ligne.

| Dossier | Contenu |
|---|---|
| `site/` | Les pages du site : accueil et catalogue, réservation, confirmation, mes réservations, espace admin. Du HTML, du CSS et du JavaScript simples : rien à installer, rien à compiler. |
| `api/` | Le petit programme Google Apps Script qui relie le site au Google Sheet (le même que dans BDS-Montagne-API.zip, plus un petit ajout pour l'espace admin). |

## Mise en ligne, dans l'ordre

### 1. Installer l'API dans le Sheet
Suis `api/README.md` (15 minutes). Tu obtiens une adresse qui finit par `/exec`.
Si tu l'as déjà installée avec le zip précédent, recolle simplement le nouveau `Code.gs`, puis fais
**Déployer → Gérer les déploiements → crayon → Nouvelle version**.

### 2. Relier le site à l'API
Ouvre `site/config.js` avec un éditeur de texte et colle l'adresse `/exec` dans `API_URL`.
Tu peux aussi y mettre l'adresse du local (`LOCAL_ADDRESS`) et le lien Instagram du BDS (`INSTAGRAM_URL`).

Pour essayer tout de suite, sans rien mettre en ligne : double-clique sur `site/index.html`, le site tourne dans ton
navigateur avec les vraies données du Sheet.

### 3. Mettre le site en ligne avec GitHub Pages (gratuit)
Ce dépôt est sur le compte GitHub du pôle. Le workflow `.github/workflows/pages.yml` publie le dossier `site/`
à chaque changement poussé sur `main`. Réglage à faire une seule fois : **Settings → Pages → Source : GitHub Actions**.
Le site est alors en ligne à l'adresse `https://<compte>.github.io/location-bds/`.

Il n'y a rien de secret dans ces fichiers : l'adresse de l'API est publique par nature, la sécurité est assurée par
l'API (codes par mail, réservé aux adresses étudiantes, actions admin réservées aux admins du Sheet).

### 4. Donner l'adresse du site à l'API
Dans Apps Script, mets l'adresse du site dans `CONFIG.SITE_URL` (avec le `/` final), enregistre, puis
**Déployer → Gérer les déploiements → crayon → Nouvelle version**. Elle sert aux liens des mails et au retour
après un paiement HelloAsso.

### 5. Vérifier
- Ouvre le site, choisis des dates, ajoute des skis, réserve avec une adresse étudiante : le code arrive par mail,
  la réservation apparaît dans l'onglet Réservations du Sheet et un mail de confirmation part.
- Ouvre `admin.html` (lien « Espace admin » en bas de page) et connecte-toi avec une adresse de « Emails des admins ».

## Au quotidien : l'espace admin
- **Journée au local** : les retraits et les retours du jeudi (ou du jour choisi).
  - Note le réglage DIN, encaisse, puis marque le matériel « sorti ».
  - Au retour, choisis l'état du matériel et marque-le « rendu ». Un article rendu « À réparer » passe hors service.
  - Les retards sont signalés et se relancent par mail en un clic.
- **Réservations** : recherche par nom, mail, numéro ou article. Tu peux encaisser ou annuler, ce qui libère le matériel.
- **Nouvelle réservation** : pour un étudiant passé au local ou qui a écrit au BDS. Il reçoit le mail de confirmation.
- **Inventaire** : ce qui est disponible, réservé ou sorti, catégorie par catégorie.

Le Sheet reste la référence : les onglets d'articles passent en « Loué » quand le matériel sort et reviennent en
« Disponible » au retour, donc le Récap et les retards restent justes.

## Ce qui se change sans toucher au code
- **Dans le Sheet** :
  - prix et coefficients de durée (Tarifs) ;
  - créneaux du local, durée maximale, admins, adresses acceptées (Paramètres) ;
  - nouveaux articles (une ligne dans l'onglet de la catégorie) ;
  - bandeau d'annonce : ligne « Annonce sur le site » dans Paramètres.
- **Photos** : ajoute une colonne `Photo` dans un onglet d'articles et colles-y le lien de l'image. Sans photo, le site
  dessine l'article à sa couleur (colonne Coloris).
- **Matériel bloqué à la main** (voyage au ski…) : statut « Réservé » avec une date de sortie et un retour prévu.
- **Couleur verte du site** : variable `--acc` en haut de `site/assets/site.css`.

## Bon à savoir
- **Restreins le partage du Sheet avant l'ouverture.** Il contiendra les noms, mails, téléphones, tailles et poids des
  étudiants. Passe le lien en « Accès limité » et ne garde en éditeurs que les membres du pôle qui en ont besoin.
- **Données personnelles** : elles ne servent qu'à la location. Pense à vider ou anonymiser l'onglet Réservations des
  saisons passées, et à indiquer une adresse de contact du BDS (`CONTACT_EMAIL` dans l'API) pour les demandes des étudiants.
- Le site ne dépose aucun cookie et n'a pas de mesure d'audience. Il garde seulement le panier et la connexion dans le
  navigateur de l'étudiant.
- La police Geist est incluse avec le site (licence libre SIL OFL, fichier `site/assets/fonts/OFL-Geist.txt`).
- Le site marche sur les navigateurs récents, téléphone et ordinateur.
