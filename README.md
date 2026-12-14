# Québec Recharge — application autonome

Carte des bornes de recharge du Québec, comparateur de tarifs et calculateur de coûts.
Fonctionne dans n'importe quel navigateur et s'installe comme une application sur **Android** et **iPhone**.
**Aucun compte n'est nécessaire pour l'utiliser** : ni ChatGPT, ni Google, ni Apple, ni autre.

Le site est entièrement statique : il n'y a aucun serveur à entretenir. Chaque nuit, GitHub télécharge les
données officielles du Circuit électrique (et Open Charge Map si vous ajoutez une clé), les allège
et republie le site automatiquement. C'est gratuit.

---

## Mise en ligne (une seule fois, environ 10 minutes)

Vous avez besoin d'un compte GitHub gratuit **pour publier** le site. Les personnes qui l'utilisent n'en ont pas besoin.

1. Créez un compte sur <https://github.com> (si vous n'en avez pas).
2. Cliquez sur **New repository** (nouveau dépôt). Nom : `quebec-recharge`. Choisissez **Public**, puis **Create repository**.
3. Cliquez sur **uploading an existing file**. Glissez-y le **contenu** du dossier décompressé
   (`public`, `scripts`, `tests`, `README.md`), puis **Commit changes**.
4. Ajoutez le fichier d'automatisation (les dossiers commençant par un point sont souvent masqués, donc il est plus sûr de le créer à la main) :
   **Add file → Create new file**. Nom : `.github/workflows/deploy.yml`. Collez le contenu du fichier
   `.github/workflows/deploy.yml` fourni, puis **Commit changes**.
5. Allez dans **Settings → Pages**. Sous **Source**, choisissez **GitHub Actions**.
6. Allez dans l'onglet **Actions**, ouvrez **Mettre à jour et publier**, puis cliquez sur **Run workflow**.
   Après 1 à 2 minutes, le site est en ligne à l'adresse :
   `https://VOTRE-NOM-GITHUB.github.io/quebec-recharge/`

### Facultatif : ajouter les bornes FLO, Tesla, Electrify Canada, etc. (Open Charge Map)

1. Créez une clé gratuite sur <https://openchargemap.org> (Mon profil → *My Apps* → *Register an application*).
2. Dans votre dépôt GitHub : **Settings → Secrets and variables → Actions → New repository secret**.
   Nom : `OCM_API_KEY`. Valeur : votre clé.
3. Relancez **Run workflow**.

La clé reste secrète sur GitHub : elle n'est jamais envoyée aux visiteurs du site.

---

## Installer l'application sur un téléphone

**Android (Chrome)** : ouvrez l'adresse du site, puis touchez **Installer** dans la barre du haut
(ou menu ⋮ → *Installer l'application*).

**iPhone / iPad (Safari)** : ouvrez l'adresse dans **Safari**, touchez **Partager** → **Sur l'écran d'accueil** → **Ajouter**.
Le bouton **Installer** de l'application rappelle ces étapes.

Une fois installée, l'application s'ouvre en plein écran, sans barre de navigateur.
Elle fonctionne aussi **hors ligne** avec les dernières données et les zones de carte déjà consultées.

---

## Ce qui a changé par rapport à la version ChatGPT

**Autonomie**
- Hébergement indépendant de ChatGPT : aucun compte requis, aucune dépendance à une plateforme d'IA.
- Aucun serveur applicatif : un seul fichier de données statique, mis à jour chaque nuit.

**Sécurité**
- Politique de sécurité du contenu (CSP) stricte : seuls les scripts du site peuvent s'exécuter.
- Tout le texte provenant des sources (noms, adresses) est inséré comme texte, jamais comme HTML.
  Testé avec des noms de bornes piégés : aucun code exécuté.
- Export CSV protégé contre l'injection de formules dans Excel.
- Protection contre l'intégration du site dans un autre site (clickjacking).
- La clé Open Charge Map ne transite plus par le navigateur des visiteurs.
- Fichier `_headers` prêt pour les en-têtes HTTP de sécurité (HSTS, X-Frame-Options, etc.) si vous passez
  à Cloudflare Pages ou Netlify. GitHub Pages ne permet pas les en-têtes personnalisés, mais la CSP est déjà dans la page.

**Performance**
- Données d'environ 5 Mo ramenées à un seul fichier compact, mis en cache et transféré compressé.
- Retrait des données brutes inutiles et du double téléchargement des bornes du Circuit électrique.
- Bibliothèques de carte hébergées localement, sans réseau de diffusion externe.
- Fonctionnement hors ligne et mise à jour automatique de l'application sur les téléphones.

**Fonctionnalités**
- Coût estimé **pour votre véhicule** affiché sur chaque borne, et tri par coût.
- Bornes rapides du Circuit électrique : calcul selon la **grille dynamique officielle** (paliers selon la puissance reçue, tarif après 90 %).
- Le temps de recharge tient compte de la puissance maximale du véhicule et du ralentissement de la recharge rapide.
- Comparaison avec la recharge à la maison, **TPS et TVQ incluses**.
- Lien partageable vers chaque borne, avec bouton **Partager** du téléphone.
- Itinéraire ouvert dans Apple Plans (iPhone) ou Google Maps (Android).
- Véhicule configurable : prise, adaptateurs possédés, accès aux Superchargeurs Tesla.
- La station choisie reste en tête de liste (la liste ne « saute » plus).
- Messages clairs si les données ou la position sont indisponibles, avec bouton Réessayer.
- Saisie des nombres au format québécois (0,50) ou anglais (0.50).

**Visuel et accessibilité**
- Vrai favicon et vraies icônes d'application.
- Mode sombre (automatique ou manuel), carte comprise.
- Sur mobile : barre d'onglets en bas, bascule Carte / Liste, fiche en panneau glissant du bas, prise en compte de l'encoche de l'iPhone.
- Un seul titre principal par écran, navigation au clavier, respect du réglage « réduire les animations ».
- Aperçu soigné lors du partage du lien sur les réseaux sociaux.

---

## Entretien

- **Données** : mises à jour automatiquement chaque nuit. Si une source est en panne, la version précédente est conservée.
- **Grille tarifaire des bornes rapides** : le Circuit électrique l'indexe chaque année. En janvier, vérifiez
  <https://www.lecircuitelectrique.com/pages/tarifs> et mettez à jour le bloc `CE_DC_GRID` dans `scripts/build-data.mjs`.
- **Nom de domaine personnalisé** (ex. `recharge.mondomaine.com`) : **Settings → Pages → Custom domain**.

## Tester sur un ordinateur

```bash
python3 tests/make-fixtures.py tests/fixtures
CE_CSV_FILE=tests/fixtures/ce.csv OCM_JSON_FILE=tests/fixtures/ocm.json node scripts/build-data.mjs
cd public && python3 -m http.server 8765      # puis ouvrir http://localhost:8765
```
Supprimez ensuite `public/data/stations.json` (données de test) avant de publier.

## Licences

Données : Circuit électrique (CC BY 4.0) et contributeurs Open Charge Map (CC BY 4.0).
Carte : © contributeurs OpenStreetMap. Leaflet (BSD-2) et Leaflet.markercluster (MIT) : voir `public/js/vendor/`.
