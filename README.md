# DA Coffee – Gestion (tablette fixe)

![DA Coffee — la caisse tablette pensée pour le service en salle](docs/captures/banniere.jpg)

Application React de gestion pour le café / restaurant / lounge **DA Coffee**, pensée pour une tablette fixe en mode paysage (écran tactile, gros boutons, verrouillage automatique entre deux employés).

Le catalogue est pré-rempli à partir du menu DA (≈ 130 articles, prix en DT, options, suppléments, parfums chicha).

## Captures d’écran

<table>
  <tr>
    <td width="50%"><img src="docs/captures/commande.jpg" alt="Écran de commande : catégories, produits en photo, panier et envoi en préparation"><br><b>Prise de commande</b> : catégories, photos, panier et envoi en préparation en un geste.</td>
    <td width="50%"><img src="docs/captures/plan-de-salle.jpg" alt="Plan de salle : tables libres, occupées, addition demandée, réservées"><br><b>Plan de salle</b> : tables libres, occupées, addition demandée, réservations du soir.</td>
  </tr>
  <tr>
    <td><img src="docs/captures/poste-cuisine.jpg" alt="Poste cuisine : bons à préparer avec minuteur et bouton Prêt"><br><b>Postes bar, cuisine, chicha</b> : le bon s’imprime tout seul et s’affiche au poste.</td>
    <td><img src="docs/captures/caisse.jpg" alt="Caisse : ventes, espèces attendues, carte, détail des ventes"><br><b>Caisse</b> : une caisse par employé, rapports X et Z.</td>
  </tr>
  <tr>
    <td><img src="docs/captures/historique.jpg" alt="Historique : détail d'une commande avec sa chronologie et sa facture"><br><b>Historique</b> : chronologie complète de chaque commande, rien ne s’efface.</td>
    <td><img src="docs/captures/tableau-de-bord.jpg" alt="Tableau de bord : ventes sur 7 jours, tickets, produit star, paiements"><br><b>Tableau de bord</b> : ventes, panier moyen, produits stars, paiements.</td>
  </tr>
  <tr>
    <td><img src="docs/captures/mode-sombre.jpg" alt="Écran de commande en mode sombre"><br><b>Mode sombre</b>, pour chaque appareil.</td>
    <td><img src="docs/captures/arabe.jpg" alt="Écran de commande en arabe, de droite à gauche"><br><b>Français, anglais, arabe</b> (de droite à gauche).</td>
  </tr>
</table>

<sub>Captures faites sur l’application réelle avec des données de démonstration.</sub>

## Fonctionnalités

**Langues** : français, anglais et arabe (affichage de droite à gauche). Le choix se fait sur l’écran de connexion ou dans l’en-tête (FR / EN / ع), pour chaque appareil. Les noms du menu sont traduits ; ils se modifient dans Catalogue (« Nom en anglais », « Nom en arabe »).

**Mode sombre** : bouton soleil / lune dans l’en-tête et sur l’écran de connexion, pour chaque appareil. Dans Réglages › Apparence de cet appareil, « Automatique » suit le réglage de la tablette. Les tickets et les impressions restent toujours en clair.

**Plan de salle** : tables 1 à 40 en salle, 41 à 60 en terrasse, et 2 salons VIP (modifiable dans Réglages › Plan de salle).

**Service simplifié** :
- une table libre s’ouvre directement, sans demander le nombre de personnes ;
- **envoi en préparation sans confirmation** : « Envoyer en préparation » imprime aussitôt le bon de chaque poste (bar, cuisine, chicha selon la catégorie des articles) sur son imprimante, sans fenêtre d’impression (voir « Imprimantes des postes ») ;
- au bar, en cuisine et à la chicha, une commande n’a que deux états : **envoyée** puis **prête** (un seul bouton « Prêt »). Le serveur est prévenu, et un bouton permet de rappeler une commande marquée prête par erreur ;
- **paiement individuel** : sur la commande, « Payer une personne » permet de sélectionner ce qu’une personne a consommé et de l’encaisser seul. Ces articles sortent de l’addition de la table, et l’addition imprimée ne montre plus que le reste à payer.

**Transferts et remises** (commande › « … ») :
- **Transférer** : soit toute la table (vers une table libre, ou vers une table occupée pour fusionner), soit **des articles** choisis avec leur quantité vers une autre table ;
- **remise sur la table** (bouton « Remise ») ou **sur un article** (toucher l’article : −10 %, −20 %, −50 %, offert à 100 %, ou montant).

**Droits des serveurs** (Personnel › Droits des serveurs, gérant et admin) : pour chaque serveur, cocher ce qu’il peut faire seul : transférer, annuler, faire des remises, offrir, encaisser. Sans le droit, l’action reste possible si un gérant ou l’admin saisit son code PIN. Tout est tracé dans le journal (qui a fait l’action, qui l’a validée).

**Caisses** (une par personne) :
1. Chaque personne qui encaisse ouvre **sa caisse** avec le fond remis par le gérant (Caisse › Ouvrir ma caisse). Un serveur sans droit d’encaisser fait valider le paiement par le gérant, et l’argent va dans la caisse du gérant.
2. En fin de service, elle **clôture sa caisse** en comptant le tiroir : c’est le **rapport X**. Ses tables encore ouvertes doivent d’abord être encaissées ou confiées à un collègue (Transférer › Changer de serveur) ; pour la dernière caisse ouverte, ce sont toutes les tables. Les commandes restées vides (aucun article) sont libérées automatiquement.
3. Le gérant **valide** la somme qu’il reçoit (justification obligatoire en cas d’écart).
4. Quand toutes les caisses sont clôturées et validées et qu’aucune table n’est encore ouverte, le gérant fait la **clôture de journée** : c’est le **rapport Z**, qui regroupe toutes les caisses.

**Détail des ventes aux clôtures** : à la clôture X comme à la clôture Z, un panneau « Détail des ventes » montre les ventes :
- **par catégorie** (café, petit déjeuner, milkshake…) ;
- **par produit** ;
- **par serveur** (serveur de la table, avec le nombre de tickets) ;
- **par poste** (bar, cuisine, chicha).

Les interrupteurs choisissent quels détails sont imprimés sur le rapport et envoyés par email. Les valeurs par défaut se règlent dans Réglages › Contenu des rapports X et Z (catégorie, serveur et poste au départ). Le même détail est consultable en direct dans « Ma caisse », et après coup avec le bouton « Détail » de l’historique X / Z. Les montants tiennent compte des remises, du service et des paiements partiels : chaque détail totalise exactement l’encaissé.

**Rapports X et Z par email** (Réglages, admin seulement) : saisir le compte d’envoi (Gmail, Outlook…, avec un « mot de passe d’application »), puis ajouter l’adresse qui recevra les rapports. Un code à 6 chiffres est envoyé à cette adresse ; elle n’est utilisée qu’une fois le code saisi. Les rapports partent automatiquement à chaque clôture X et Z, et un message confirme l’envoi sur les tablettes. L’envoi passe par le serveur de synchronisation : le mot de passe reste sur le PC serveur (`server-data/mail.json`), jamais sur les tablettes. Pour essayer sans rien envoyer : `MAIL_DRY_RUN=1 npm start` (les emails sont écrits dans `server-data/outbox/`).

## Démarrer

```bash
npm install
npm run build      # construit l'application (dist/)
npm start          # serveur de synchro + application sur http://<ip-du-PC>:3000
```

Tests automatiques (règles métier d'encaissement et de caisse, serveur réel, reprise après arrêt brutal) :

```powershell
npm test
```

Avec `TEST_DATABASE_URL` (une base PostgreSQL **dédiée aux tests**, elle est vidée), le test de reprise depuis PostgreSQL s'exécute aussi.

### Application Windows (.exe)

Pas besoin d'installer Node.js sur le PC de caisse : l'application Windows contient le serveur et ouvre la fenêtre de caisse. Les tablettes du même Wi-Fi se connectent à l'adresse affichée dans le titre de la fenêtre (menu **Aide › Adresse pour les tablettes**). Au premier lancement, autorisez « DA Coffee » dans le pare-feu Windows (réseau privé).

```powershell
npm run desktop:build
```

Deux fichiers dans `release/` :
- `DA-Coffee-<version>-installation.exe` : installateur (raccourcis Bureau et menu Démarrer, désinstallation propre). **Recommandé** pour le PC de caisse : démarrage rapide.
- `DA-Coffee-<version>-portable.exe` : un seul fichier, sans installation (se décompresse à chaque lancement, donc plus lent à démarrer).

Données : `%APPDATA%\DA Coffee\server-data` (même format que `server-data/`, sauvegardes quotidiennes comprises). Réglages : `%APPDATA%\DA Coffee\desktop-config.json`, créé au premier lancement (menu **Aide › Dossier des données et réglages**) :

```json
{ "port": 3000, "lanAccess": true, "databaseUrl": "", "mlUrl": "" }
```

**Mettre à jour** : après une modification du code, relancez `npm run desktop:build` (ou téléchargez les exécutables de la CI) : l'exe de `release/` ne contient que la version du moment où il a été construit. Augmentez `version` dans `package.json` à chaque livraison : le fichier change de nom (`DA-Coffee-0.1.4-…`) et la version s'affiche dans le titre de la fenêtre. Lancer une version plus récente pendant que l'ancienne est ouverte ferme proprement l'ancienne (données enregistrées) et démarre la nouvelle ; les données de `%APPDATA%\DA Coffee` sont conservées.

`lanAccess: false` réserve l'application à ce PC ; `databaseUrl` active PostgreSQL (ex. `postgres://utilisateur:motdepasse@serveur:5432/dacoffee`, base installée séparément) ; `mlUrl` indique le service de prévisions s'il tourne ailleurs (sinon, il s'active d'un bouton dans l'écran Prévisions). Une seule fenêtre peut être ouverte à la fois ; si un serveur DA Coffee tourne déjà sur ce port (`npm start`), la fenêtre s'y connecte. La fermeture de la fenêtre enregistre les données. En cas de problème d'affichage (vieux pilote graphique, machine virtuelle, bureau à distance), l'application redémarre seule en mode graphique de secours.

Construction : le serveur est assemblé en un seul fichier (`desktop/bundle.mjs`, esbuild), l'installateur ne contient donc que ce fichier, l'application construite (`dist/`) et le lanceur (`desktop/main.cjs`). Node.js 22.12 ou plus récent est recommandé pour construire. La CI construit les deux exécutables sur Windows, démarre l'exe pour de vrai (`DA_COFFEE_SMOKE=1`) et les met à disposition dans l'onglet *Actions*.

### PostgreSQL et données de vente

Avec Docker Compose (ou `databaseUrl` dans l'application Windows), PostgreSQL conserve les données dans deux tables :
- `app_journal` : **chaque action** validée (une ligne légère par vente, annulation, clôture…) ;
- `app_state` : l'état complet, réécrit toutes les 30 minutes d'activité (`PG_SNAPSHOT_MINUTES`), à chaque clôture de journée (Z) et à l'arrêt ; les actions qu'il contient sont alors retirées du journal.

L'état complet n'est donc jamais réécrit à chaque action (il pèse plusieurs dizaines de Mo après quelques mois). Au démarrage, le serveur repart de la source la plus récente, fichiers locaux ou PostgreSQL : si le disque est perdu ou remplacé, tout est repris depuis la base, et la version écartée est gardée en copie dans `backups/`. Le service de prévisions lit l'état complet dans PostgreSQL (repli sur `state.json` si la base est indisponible). Utilisez une base par installation : la démo (`npm run demo`) n'écrit jamais dans la base configurée.

Avant le premier `docker compose up`, copiez `.env.example` en `.env` et définissez un vrai `POSTGRES_PASSWORD`. Ne publiez pas le port PostgreSQL sur le réseau.

La base ne peut pas reconstituer les ventes des six derniers mois sans source historique. Les seules données disponibles dans le dépôt sont de démonstration et ne doivent pas être interprétées comme des ventes réelles. Pour entraîner le modèle sur les six mois passés, il faut importer un export réel du logiciel de caisse précédent (dates/heures, produits, quantités, prix et annulations). L'application doit ensuite collecter les ventes réelles au quotidien ; six mois de données réelles ne seront disponibles qu'après six mois de collecte si aucun historique n'est importé.

Développement : `npm run server` (serveur de synchro, port 3000) et `npm run dev` (http://localhost:5173, relié au serveur par proxy).
Sans serveur lancé, l’application fonctionne seule sur l’appareil (mode autonome).

## Plusieurs appareils (synchronisation)

```
  Tablette serveur ─┐
  Tablette serveur ─┤   Wi-Fi du café     ┌──────────────────────────┐
  Écran bar / KDS  ─┼────────────────────►│ PC / mini-PC : npm start │  server-data/ (données + sauvegardes)
  Écran cuisine    ─┤                     └──────────────────────────┘
  Caisse           ─┘
```

1. Sur un PC du café (toujours allumé pendant le service) : `npm install`, `npm run build`, puis `npm start`. Le serveur affiche l’adresse à ouvrir, par exemple `http://192.168.1.16:3000`.
2. Sur chaque tablette, ouvrir cette adresse dans Chrome puis **Ajouter à l’écran d’accueil**. La synchronisation s’active toute seule.
3. Sur chaque appareil, connecté en Admin : **Réglages › Cet appareil et synchronisation** :
   - nom de l’appareil (« Caisse », « Tablette salle », « Écran cuisine »…) ;
   - **code caisse** différent par appareil qui encaisse (C1, C2…) : chaque caisse a sa propre numérotation continue des tickets (`C1-000123`) ;
   - verrouillage « Jamais » pour les écrans bar / cuisine / chicha.

Fonctionnement :
- Chaque action (commande, envoi, prêt, paiement, pointage, stock…) s’affiche immédiatement sur l’appareil, puis le serveur la diffuse aux autres en moins d’une seconde.
- **Coupure Wi-Fi ou serveur arrêté** : les appareils continuent de travailler. Le badge indique « Hors ligne · N en attente », et les actions sont envoyées automatiquement au retour de la connexion.
- Le serveur enregistre chaque action dans un journal, écrit sur le disque avant de la diffuser : même en cas de coupure de courant, rien n’est perdu. Une copie complète est gardée chaque jour pendant 30 jours dans `server-data/backups/`.
- Si le fichier de données est malgré tout abîmé (disque, arrêt brutal), le serveur **repart seul** de la copie précédente et du journal, sans aucune perte ; en dernier recours, de la sauvegarde du jour : les tablettes affichent alors depuis quand vérifier les ventes, et chacune garde une copie de ses données (Paramètres › Sauvegarde et archivage). Le fichier abîmé est mis de côté dans `backups/`, et la reprise est notée dans le journal d’activité.
- L’heure du serveur fait foi, ce qui corrige les tablettes mal réglées. Le fuseau horaire par défaut est `Africa/Tunis` (variable `TZ`).
- Variables utiles : `PORT` (3000), `DATA_DIR` (dossier des données), `TZ`, `MAIL_DRY_RUN=1` (emails en mode test).

> Une tablette déjà utilisée seule garde une copie de ses données locales lors de sa première connexion au serveur (Réglages › Sauvegarde). Pour envoyer ces données au serveur, restaurez cette copie : la restauration est diffusée à tous les appareils.
> Utilisez une seule fenêtre de l’application par appareil.

### Sécurité : association des tablettes et codes PIN

**Seules les tablettes associées accèdent aux données.** Une tablette inconnue qui se connecte au serveur ne reçoit rien : la fenêtre « Associer cette tablette » s’ouvre.
1. Sur le PC du serveur (ou une tablette déjà associée), connecté en gérant ou admin : **Réglages › Cet appareil › Associer une tablette**. Un code à 6 chiffres s’affiche (valable 10 minutes, une seule fois).
2. Sur la nouvelle tablette, saisissez ce code. Elle reçoit sa propre clé et se synchronise ; à faire une seule fois par tablette.
3. Tablette perdue ou remplacée : **Retirer** dans la même liste ; elle est déconnectée immédiatement.

Le PC du serveur lui-même (application Windows, `npm start` ouvert sur ce PC) n’a pas besoin d’être associé. Au tout premier démarrage, le serveur affiche aussi un code dans sa console (« Code pour la première : … », valable 1 h) : c’est utile avec **Docker**, où même le navigateur du PC passe par le réseau (`docker compose logs app`). Cinq codes faux depuis une même adresse bloquent les essais pendant une minute.

**Codes PIN** : ils ne sont plus stockés ni transmis en clair. Chaque PIN devient une empreinte (PBKDF2-SHA256, 20 000 itérations, sel propre à chaque employé), vérifiée sur la tablette, même hors connexion ; à la connexion, seul l’identifiant de l’employé circule. Les PIN existants sont convertis automatiquement à la mise à jour, sur le serveur comme sur chaque tablette. Un PIN à 4 chiffres reste devinable par quelqu’un qui aurait l’empreinte et du temps : c’est l’association qui empêche les données de sortir des appareils autorisés.

Ce qui est protégé par l’association : la synchronisation (`/sync`), les emails (`/api/mail`), les prévisions et les alertes (`/api/ml`), la liste des appareils. Restent publics : l’application elle-même (pour pouvoir s’associer), `/healthz` et `/metrics` (compteurs techniques, sans données de vente). Les échanges sur le Wi-Fi ne sont pas chiffrés (HTTP) : utilisez un Wi-Fi fermé, séparé du Wi-Fi clients.

> **Mise à jour d’une installation existante** : après la mise à jour, chaque tablette doit être associée une fois (le PC du serveur, lui, continue de fonctionner). Les ventes faites entre-temps restent sur la tablette et sont envoyées dès l’association.
> Développement : `TRUST_LOOPBACK=0` fait traiter le PC lui-même comme une tablette (pour essayer l’association).

## Prévisions (machine learning)

L’écran **Prévisions** (gérant et admin) montre l’essentiel en clair : ventes prévues aujourd’hui et sur 7 jours (avec une fourchette), quantités à prévoir par produit, articles à commander avant la rupture, et journées inhabituelles à vérifier. L’onglet **Fiabilité** détaille, pour chaque objectif, les modèles comparés et leurs mesures.

| Objectif | Modèles comparés | Évaluation |
|---|---|---|
| Prévision des ventes (CA par jour) | LightGBM, XGBoost, SARIMA, référence naïve (Prophet si installé) | J+1 glissant sur les dernières semaines : WAPE, MAE, RMSE, MAPE, biais |
| Demande par produit | LightGBM, XGBoost, Croston/SBA (produits intermittents), moyenne 7 jours, naïve (CatBoost si installé) | WAPE, MAE, RMSE, MASE, biais ; jours de rupture exclus (ventes censurées) |
| Ruptures de stock à 3 jours | LightGBM, XGBoost, Random Forest, règle « couverture < délai + 1 j » | Découpage chronologique ; précision, rappel, F1, PR-AUC, matrice de confusion ; seuil choisi sur une période de validation |
| Anomalies et fraudes (serveur × journée) | Isolation Forest, LOF, XGBoost supervisé quand des étiquettes existent | Précision, rappel, F1, PR-AUC sur les journées étiquetées |

Le meilleur modèle est retenu automatiquement sur des jours qu’il n’a pas vus pendant l’apprentissage ; il change si les données l’exigent. Les alertes d’anomalie expliquent leurs raisons (« Manque en caisse : 24 DT, habituel : 0 DT ») et le gérant indique « C’est normal » ou « À suivre » : ces avis servent d’étiquettes pour mesurer et améliorer la détection. Une alerte n’est jamais une preuve.

Le **délai de livraison** de chaque fournisseur (Stock › Fournisseurs) améliore l’annonce des ruptures.

**Activation, sans aucune commande** : le gérant ouvre **Prévisions** et touche « Activer les prévisions », puis confirme. Le PC serveur s’occupe de tout, avec l’avancement affiché à l’écran (Python › Modules de calcul › Démarrage) :

1. il utilise Python 3.11 à 3.14 s’il est déjà installé ; sinon il télécharge l’installateur officiel de python.org, vérifie qu’il est bien signé par la Python Software Foundation et l’installe sans fenêtre dans le dossier de l’application (`ml-runtime`) ;
2. il installe les modules de calcul dans un environnement isolé (jusqu’à 120 Mo à télécharger une seule fois avec Python, Internet nécessaire ; environ 500 Mo sur le disque). Une connexion lente ou qui coupe est prise en charge : chaque fichier est réessayé, puis toute l’installation jusqu’à 3 fois, sans retélécharger ce qui est déjà arrivé ;
3. il démarre le service, puis le relance à chaque démarrage de l’application et s’il s’arrête.

En cas de problème (pas d’Internet, disque plein…), l’écran l’explique en clair avec un bouton « Réessayer » et des détails techniques pour le support. « Désactiver les prévisions » (onglet Fiabilité) arrête le service ; les modules restent installés et une réactivation est immédiate. Après une mise à jour de l’application qui change la liste des modules, l’installation se complète toute seule.

**Fonctionnement** : le dossier `ml/` (Python) lit les données du serveur (`state.json`) sans jamais les modifier, compare les modèles et écrit le rapport et les prévisions dans `server-data/ml/` (`latest.json`, `runs.jsonl` pour suivre les performances dans le temps, `models/` pour le modèle retenu). Une petite API (FastAPI) les sert sur 127.0.0.1 ; le serveur de l’application la démarre (`server/ml-service.ts`) et la relaie sur `/api/ml/*`, les tablettes ne parlent donc qu’à lui. Le service se réentraîne seul une fois par journée de service ; le bouton « Recalculer » le relance à la demande. L’application Windows embarque le dossier `ml/` ; Python et les modules vont dans `%APPDATA%\DA Coffee\ml-runtime`.

Pour les développeurs : `npm run ml:train` entraîne une fois et affiche le résultat (avec `pip install -r ml/requirements.txt` dans votre Python). Suivi des expériences avec MLflow (facultatif) : définir `MLFLOW_TRACKING_URI` (par exemple `file:./mlruns`) avant l’entraînement, puis `mlflow ui`. Un service installé à part (Docker Compose) se déclare avec `ML_URL` (ou `mlUrl` dans les réglages de l’application Windows) : il est alors relayé tel quel, sans bouton d’activation.

### Historique de démonstration

Les modèles ont besoin de plusieurs semaines d’activité. Pour essayer tout de suite (ou tourner une vidéo), un historique réaliste de 4 mois peut être généré **dans un dossier séparé** (`server-data-demo`) : les vraies données ne sont jamais touchées.

```powershell
npm run demo:seed
```

```powershell
npm run demo
```

`npm run demo` démarre l’application sur cet historique ; les prévisions s’activent comme dans la vraie application (Prévisions › « Activer les prévisions », choix retenu pour la démo). Le générateur rejoue les vraies actions de l’application (commandes, postes, paiements, remises, annulations, remboursements, stock, caisses X/Z, pointages) avec des habitudes crédibles : heures de pointe, week-ends, saisons, jours fériés, promotions chicha, hausse de prix, oublis et retards de livraison, et quelques épisodes anormaux étiquetés (`ml-labels.json`) pour mesurer la détection. Options : `npm run demo:seed -- --days 180 --seed 7 --force`.

> L’historique de démonstration pèse environ 30 Mo (4 mois) : chaque tablette le reçoit et l’enregistre. Arrêtez la démo et relancez `npm start` pour revenir aux vraies données ; chaque tablette garde une sauvegarde locale de ses données avant de changer de serveur (Réglages › Sauvegarde).

Avec Docker Compose, le service `ml` démarre avec l’application, lit ses données en lecture seule et n’ouvre aucun port. La CI GitHub génère 90 jours d’historique, entraîne les 4 objectifs, vérifie qu’ils aboutissent et construit l’image du service.

## DevOps : GitHub Actions, SonarQube et monitoring

### CI sur GitHub

Le workflow `.github/workflows/ci.yml` démarre à chaque push, pull request ou lancement manuel (un nouveau push annule l’exécution en cours sur la même branche). Il installe les dépendances, vérifie les types, construit l’application et l’image Docker, puis **démarre le conteneur** et vérifie qu’il répond : `/healthz`, `/metrics`, la page d’accueil, et qu’une URL mal formée (`/%`) renvoie 400 sans arrêter le serveur.

Pour activer l’analyse SonarQube dans GitHub :
1. Créez un projet avec la clé `sofienjenzi_LoungeFlow` (ou adaptez `sonar.projectKey` dans `sonar-project.properties`).
2. Dans les paramètres du dépôt GitHub, ajoutez la variable `SONAR_HOST_URL` (par exemple l’URL de votre instance SonarQube) et le secret `SONAR_TOKEN`.
3. Le job d’analyse SonarQube s’exécute après le build dès que `SONAR_HOST_URL` est défini.

Avec **SonarQube Cloud** (sonarcloud.io) plutôt qu’une instance hébergée : `SONAR_HOST_URL=https://sonarcloud.io`, décommentez `sonar.organization` dans `sonar-project.properties` et désactivez l’« Automatic Analysis » du projet (sinon l’analyse lancée par la CI est refusée).

### Lancement avec Docker Compose

Installez et démarrez Docker Desktop, puis dans le dossier du projet :

```powershell
Copy-Item .env.example .env
# Modifiez les mots de passe dans .env avant d'exposer les services sur un réseau.
docker compose up --build -d
```

Cette commande démarre l’application et le monitoring :
- Application : http://localhost:3000
- Prometheus : http://localhost:9090 (cible `app:3000/metrics`)
- Grafana : http://localhost:3001 (identifiants locaux par défaut : `admin` / `admin`)
- Santé du serveur : http://localhost:3000/healthz
- Métriques Prometheus : http://localhost:3000/metrics

Le tableau de bord LoungeFlow est provisionné automatiquement dans Grafana (état du serveur UP/DOWN, appareils connectés, actions par minute, reconnexions, mémoire). Les données applicatives, Prometheus et Grafana sont conservées dans des volumes Docker.

- **Tablettes** : elles ouvrent `http://<adresse-IP-de-cette-machine>:3000` (dans Docker, le serveur ne peut pas afficher cette adresse lui-même : `ipconfig` la donne). À la première exposition, autorisez Docker Desktop dans le pare-feu Windows pour le réseau privé.
- **Supervision** : Prometheus, Grafana et SonarQube n’écoutent que sur cette machine (`MONITORING_BIND=127.0.0.1` dans `.env`). Ne passez à `0.0.0.0` que sur un réseau sans clients, après avoir changé les mots de passe.
- L’endpoint `/metrics` ne demande pas d’authentification ; il ne contient que des compteurs techniques (pas de ventes ni de noms).
- **Sécurité du conteneur** : le serveur tourne avec l’utilisateur `node` (pas root). `docker compose stop` lui laisse le temps d’enregistrer les données.
- **Sauvegarde** des données de l’application hors de Docker : `docker compose cp app:/app/server-data ./sauvegarde-server-data`.

Si vous aviez déjà lancé l’application dans Docker avant le passage à l’utilisateur `node`, rendez-lui une fois le volume existant :

```powershell
docker compose run --rm --user root --entrypoint chown app -R node:node /app/server-data
```

Pour démarrer aussi SonarQube localement :

```powershell
docker compose --profile devops up --build -d
```

SonarQube est alors disponible sur http://localhost:9000 (identifiants initiaux : `admin` / `admin`). L’image utilisée est l’édition Community maintenue (`sonarqube:community`) : l’ancien tag `lts-community` désigne la version 9.9, en fin de vie. SonarQube embarque Elasticsearch, qui exige `vm.max_map_count ≥ 524288` ; sous Docker Desktop (WSL 2), si SonarQube s’arrête au démarrage, exécutez `wsl -d docker-desktop sysctl -w vm.max_map_count=524288` (à refaire après un redémarrage de Docker). Après démarrage, créez un token utilisateur et configurez le projet. Si vous lancez l’analyse depuis un terminal avec le scanner Sonar, définissez `SONAR_HOST_URL=http://localhost:9000` et `SONAR_TOKEN` dans votre environnement.

Les identifiants par défaut de Grafana et de la base SonarQube sont uniquement prévus pour un usage local de démonstration. Changez-les avant tout déploiement accessible depuis un réseau, en configurant `GRAFANA_ADMIN_PASSWORD` et `SONAR_DB_PASSWORD` dans `.env`. Ne commitez jamais ce fichier ni les secrets.

Pour arrêter les services sans supprimer les données : `docker compose down`. Pour arrêter aussi SonarQube, le profil doit être activé : `docker compose --profile devops down`.

## Comptes de démonstration

| Compte     | Rôle                 | PIN  |
|------------|----------------------|------|
| Admin      | Admin / Propriétaire | 0000 |
| Gérant     | Gérant               | 1111 |
| Serveur 1  | Serveur (peut encaisser) | 2222 |
| Serveur 2  | Serveur (encaissement avec validation) | 2323 |
| Barman     | Barman               | 3333 |
| Chicha     | Chicha               | 4444 |
| Cuisine    | Cuisine              | 5555 |

> Changez les noms et les PIN dans **Personnel › Employés** (connecté en Admin) avant la mise en service.

## Ce qui est couvert (cahier des charges)

| Bloc | Écran | Contenu |
|------|-------|---------|
| 1. Rôles & accès | Connexion | Choix de l’employé + PIN, droits par rôle, verrouillage auto, validation gérant par PIN pour annulations, remises, offerts, remboursements |
| 2. Commandes | Salle, Commande, Postes | Plan de salle (libre / occupée / addition / réservée), salle 1–40, terrasse 41–60, 2 salons VIP, à emporter, options & suppléments, notes rapides, envoi automatique bar / cuisine / chicha, statuts simplifiés (envoyé → prêt), notification au serveur, transfert, fusion, réservations |
| 3. Facturation | Encaissement, Caisse | Tickets numérotés, TVA, remises par table ou par article, service, espèces / carte / mobile money / mixte, paiement individuel (retiré de l’addition) ou parts égales, rendu monnaie, pourboires, une caisse par personne (X), validation par le gérant, clôture de journée (Z), rapports X / Z par email, remboursements motivés |
| 4. Impression | Partout | Bons de préparation imprimés automatiquement sur l’imprimante de chaque poste (réseau ESC/POS ou imprimante du PC, sans fenêtre), ticket client, addition, rapport Z, duplicata, format 58 / 80 mm |
| 5. Catalogue | Catalogue | Catégories, fiche produit (prix, photo, poste, disponibilité), options, fiche recette, coût matière et marge, happy hour |
| 6. Stock | Stock | Décrément automatique à chaque envoi, alertes, entrées (BL, fournisseur, coût moyen), sorties (perte, casse, conso, offert), inventaire avec écarts, consommables chicha |
| 7. Personnel | Personnel | Pointage PIN (arrivée, pause, départ), shifts matin / soir / nuit, planning hebdo, retards, absences, heures sup., congés, rapport et export paie |
| 8. Traçabilité | Historique | Périodes rapides (aujourd’hui, hier, 7 / 30 jours, ce mois), indicateurs (chiffre d’affaires, annulations, remises et offerts), commandes et factures filtrables, fiche commande avec chronologie complète (ouverture, envois, prêt, annulations, remises, encaissements), journal d’activité par catégorie, exports Excel ; aucune vente supprimée (annulation avec motif) |
| 9. Rapports | Tableau de bord | L’essentiel d’abord (ventes et évolution, tickets, produit star, points à surveiller), puis un onglet à la fois : Résumé (ventes par heure ou par jour, paiements, meilleures ventes), Produits (plus / moins vendus, catégories, familles), Équipe (ventes par serveur, présence, masse salariale), Finances (marges, coût matière, TVA) ; export Excel (CSV) et PDF (impression) |

## Imprimantes des postes (bons de préparation)

Dès qu’une commande est envoyée, **le serveur** imprime le bon de chaque poste concerné : aucune fenêtre, aucune confirmation, quelle que soit la tablette qui envoie (y compris une tablette revenue du hors-ligne). Réglage : **Réglages › Imprimantes des postes** (admin), une imprimante par poste :
- **Imprimante réseau** (recommandé) : imprimante thermique Ethernet / Wi-Fi compatible ESC/POS, port 9100. Saisissez son adresse IP (imprimée sur sa page de configuration : appui long sur FEED au démarrage). Fonctionne avec l’application Windows comme avec Docker. Accents « Standard » (page de code PC850) ou « Sans accents » pour les modèles qui ne la connaissent pas ;
- **Imprimante de ce PC** (application Windows) : n’importe quelle imprimante installée sur le PC serveur (USB…), impression silencieuse ;
- **Aucune** : le bon reste seulement affiché sur l’écran du poste.

Le bouton **Bon de test** vérifie chaque poste. La largeur du papier (58 / 80 mm) est celle de Réglages › Impression. Si une imprimante est éteinte ou débranchée, la commande part quand même et toutes les tablettes affichent « Impression impossible au poste … » ; le bon reste à l’écran du poste et l’icône imprimante de l’écran du poste (ou « Réimprimer prépa » sur la commande) le renvoie. Les bons sont imprimés l’un après l’autre par imprimante, jamais mélangés.

## Installation sur la tablette

1. `npm run build`, puis servir le dossier `dist/` (PC du comptoir, mini-serveur, ou hébergement web).
2. Sur la tablette, ouvrir l’adresse dans Chrome puis **Ajouter à l’écran d’accueil** : l’application s’ouvre en plein écran.
3. Les bons de préparation sont imprimés par le serveur (voir « Imprimantes des postes »). Pour imprimer aussi les **tickets clients** sans boîte de dialogue depuis un PC / une borne Windows sans l’application de bureau : lancer Chrome en mode kiosque
   `chrome.exe --kiosk --kiosk-printing http://adresse-de-l-app`
   L’imprimante du ticket client doit être l’imprimante par défaut du système.

### Mode hors ligne (rechargement sans réseau)

Une fois ouverte, l’application est enregistrée sur la tablette (pages, scripts, polices, photos : environ 1,5 Mo). Si le serveur est éteint ou le Wi-Fi coupé, recharger la page ou rouvrir l’application depuis l’écran d’accueil fonctionne quand même ; les ventes faites entre-temps partent au serveur à son retour.

- **État** : Réglages › Cet appareil indique « Mode hors ligne prêt » avec le nombre de fichiers enregistrés.
- **Adresse http (`http://192.168.…`)** : Chrome n’autorise le mode hors ligne que sur une adresse sécurisée. Réglage à faire une fois par tablette (la page Réglages › Cet appareil donne les textes à copier) :
  1. ouvrir `chrome://flags/#unsafely-treat-insecure-origin-as-secure` ;
  2. coller l’adresse de l’application (ex. `http://192.168.1.10:3000`), choisir **Enabled**, puis **Relaunch**.
  Sur le PC lui-même (`http://localhost:3000`), rien à régler.
- **Mises à jour** : quand le serveur a une nouvelle version, la tablette la télécharge dès qu’elle le joint, puis se recharge seule après une minute sans qu’on touche l’écran. Recharger la page avec le réseau donne toujours la dernière version.
- Les données (`/api`, `/sync`) ne sont jamais mises en cache : elles restent gérées par la synchro et sa file d’attente.
- Inactif pendant `npm run dev` et dans l’application Windows (le serveur est sur le même PC). Le service worker (`dist/sw.js`) est produit par `npm run build` à partir de `offline/sw.js`.

## Données

- Avec le serveur : les données de référence sont sur le PC serveur (`server-data/`). Chaque appareil en garde aussi une copie locale (IndexedDB) pour pouvoir fonctionner hors ligne.
- Sans serveur : tout est enregistré **localement sur la tablette** (IndexedDB), en continu.
- Une copie automatique est faite à chaque clôture de caisse (14 dernières gardées).
- **Paramètres › Sauvegarde** : télécharger / restaurer un fichier de sauvegarde. Pensez à en télécharger une régulièrement.
- Montants stockés en millimes (1 DT = 1000) ; journée de service coupée à 5 h du matin (le service de nuit compte pour la veille).

### Sauvegarde externe (indispensable en production)

Sans elle, toutes les données sont sur un seul PC : panne de disque, vol ou incendie et tout est perdu. **Réglages › Sauvegarde externe** (admin) écrit une copie complète **hors du PC** :
- **où** : un dossier synchronisé (OneDrive, Google Drive : proposés automatiquement s'ils sont installés), une clé USB ou un NAS (`\\NAS\partage\DA Coffee`) ; le bouton **Tester** vérifie le dossier et l'espace libre ;
- **quand** : après chaque clôture de journée (Z), et toutes les 3 / 6 / 12 / 24 h d'activité ; au démarrage si la dernière copie est en retard ;
- **sûre** : chaque fichier est relu et comparé après écriture ; seuls les N derniers sont gardés (7 à 90) ; un échec (clé USB débranchée, disque plein, partage inaccessible) est signalé sur toutes les tablettes et en rouge dans les réglages ;
- **chiffrée si vous le souhaitez** (recommandé pour un dossier dans le nuage) : AES-256-GCM, clé dérivée du mot de passe (PBKDF2, 300 000 itérations). Le serveur ne garde que la clé dérivée, jamais le mot de passe : **notez-le**, il est demandé pour restaurer et personne ne peut le retrouver.

**Restaurer** (nouveau PC, disque remplacé) : installez l'application, associez-vous comme d'habitude, puis **Réglages › Sauvegarde › Restaurer un fichier** et choisissez le dernier fichier `da-coffee-sauvegarde-….json` (ou `.dacbak`, le mot de passe est alors demandé). La restauration est diffusée à toutes les tablettes. Les tablettes devront être associées de nouveau sur le nouveau serveur, et les réglages d'email refaits (le mot de passe SMTP n'est pas copié).

Avec Docker, le dossier de l'hôte `EXTERNAL_BACKUP_HOST_DIR` (`.env`, par défaut `./sauvegardes-externes`) est monté dans le conteneur et proposé par défaut. Grafana affiche l'âge de la dernière sauvegarde externe (orange après 26 h, rouge après 48 h).

## À vérifier avant la mise en service

- **Taux de TVA** (19 % par défaut) et service : Paramètres › Taxes, à valider avec votre comptable.
- Coordonnées et matricule fiscal sur les tickets : Paramètres › Établissement.
- Fiches recettes et coûts d’achat : valeurs indicatives, à ajuster dans Catalogue et Stock.
- Sauces au choix : liste par défaut, modifiable dans Catalogue › Options.

## Architecture

```
server/        index.ts (serveur Node : sert dist/, synchro WebSocket /sync, journal + sauvegardes, relais /api/ml)
               mail.ts + reportEmail.ts (rapports X / Z par email, validation des adresses par code)
               storage-pg.ts (PostgreSQL : journal des actions + état complet périodique, reprise)
               devices.ts (association des tablettes : codes, clés, retrait)
               external-backup.ts (sauvegarde externe : dossier, rotation, vérification, chiffrement)
               printing.ts + ticket-doc.ts (bons des postes : ESC/POS réseau ou imprimante du PC, file par imprimante)
               ml-service.ts (prévisions activées d'un bouton : Python, modules, démarrage, surveillance)
               demo/history.ts (historique de démonstration), demo/serve.ts (démo)
desktop/       main.cjs (application Windows Electron), bundle.mjs (serveur en un fichier), resources/ (icône)
offline/       sw.js (service worker : rechargement sans réseau), plugin.ts (liste des fichiers et version au build)
tests/         core.test.ts (règles métier), printing.test.ts (bons ESC/POS), server.test.ts (serveur réel, impression
               sur une fausse imprimante réseau, arrêt brutal, reprise PostgreSQL, activation des prévisions)
ml/            loungeflow_ml/ (Python) : data.py (lecture), sales.py, demand.py, stock.py, anomalies.py,
               train.py (comparaison, rapport, MLflow), api.py (FastAPI) ; Dockerfile, requirements.txt
src/
  data/        menu.ts (catalogue DA), seed.ts (comptes, tables, stock, paramètres)
  store/       core.ts (règles métier partagées appli + serveur), ctx.ts (heure / identifiants rejouables),
               store.ts (état React + persistance IndexedDB), ui.ts (toasts, motif, PIN gérant)
  sync/        client.ts (file d'attente hors ligne, connexion, rejeu des actions)
  i18n/        index.ts (tr(), langue de l'appareil), en.ts / ar.ts (dictionnaires, clé = texte français), catalog.ts (noms du menu)
  lib/         calculs (totaux, TVA, rapports, présence), impression, export CSV, sauvegardes
  components/  UI, mise en page, tickets imprimables, encaissement
  pages/       Login, Floor, Order, Station, Reservations, Cash, Catalog, Stock, Staff, History, Reports, Forecasts, Settings
```

React 19 · Vite · TypeScript · Tailwind CSS 4 · Zustand · lucide-react.

## Étapes suivantes possibles

- Chiffrement des échanges sur le Wi-Fi (HTTPS avec certificat local), PIN à 6 chiffres pour les responsables.
- Suivi à distance pour le propriétaire (serveur hébergé en ligne ou tunnel sécurisé).
- Ticket client imprimé par le serveur (comme les bons), ouverture du tiroir-caisse.
- Fidélité clients.
- Archivage des journées anciennes : le serveur garderait tout l’historique (prévisions, rapports) mais n’enverrait aux tablettes que les dernières semaines. Après quelques mois d’activité (≈ 30 Mo), l’enregistrement local après chaque action devient sensible sur une tablette modeste.
