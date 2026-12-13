# Reprise du projet Photo (club ASCG Photo)

Document de reprise pour continuer le développement sur une autre machine. Il décrit l'état du projet, la mise en place de l'environnement et la procédure de déploiement.

## 1. Mise en place sur une nouvelle machine

Prérequis :
- Git, avec une clé SSH autorisée sur GitHub (`git@github.com:francois-baudet/Photo.git`).
- Node.js 20 ou plus récent, et npm. Pour vérifier la syntaxe sans installer les dépendances : `node --check <fichier>`.
- ExifTool (`libimage-exiftool-perl` sous Debian/Ubuntu). Le backend l'appelle pour lire les métadonnées et extraire les JPEG des RAW.
- Pour tester en local : Docker (ou PostgreSQL 16) et la configuration décrite dans `.env.example`.
- Pour déployer : accès SSH `root` au serveur (`192.168.1.199`, dossier `/opt/photo`).

Cloner et se placer sur la bonne branche :

```
git clone git@github.com:francois-baudet/Photo.git
cd Photo
git checkout dev      # branche de travail
```

Branches :
- `dev` : branche de travail, c'est elle qui est déployée sur le serveur.
- `main` : version de production, identique à `dev` au moment de la fusion du 29 novembre 2026.

## 2. Structure

- `backend/` : API Node.js 20 + Express 5 + PostgreSQL 16. Routes dans `backend/src/routes/`.
- `frontend/` : HTML, CSS et JavaScript statiques. Une seule logique JS dans `frontend/js/app.js`.
- `frontend/css/style.css` : charte graphique (rouge, taupe, gris), variables `--brand-*`.
- `db/migrations/` : migrations SQL 001 à 012, appliquées dans l'ordre par `backend/src/db/migrate.js`.
- `storage/` : fichiers photo (RAW, aperçus, miniatures, JPEG complets). Hors git.
- `conception/` : cadrage (besoin, texte de départ).
- `DEPLOIEMENT.md` : guide d'installation complet du serveur.

## 3. Fonctionnalités en place

- Rôles fixes : webmaster, admin, membre, juge, visiteur. Toute la gestion revient à admin et webmaster. Toutes les règles d'accès sont dans `backend/src/services/access.js` (tables `permissions`, `role_permissions` et `visibility_access` conservées mais plus lues). Noter un concours dépend de la désignation comme juré, pas du rôle.
- Visibilités (galeries et pages) : `public` (tout le monde), `prive` (membres et gestionnaires), `masque` (nulle part sur le site, gestionnaires seulement).
- Galeries : sans propriétaire (`galleries.owner_id` n'est plus lu), ce sont les photos qui ont un auteur ; réglage « qui peut déposer » (tous les membres ou administrateurs seulement), dépôt RAW et JPEG avec métadonnées.
- Téléchargement en ZIP des fichiers RAW sélectionnés (membres, administrateurs, webmasters).
- Visionneuse : image en pleine qualité pour tous sauf les visiteurs. JPEG d'origine, ou JPEG complet extrait des RAW à la première demande (`storage/full/`).
- Rotation des photos (appliquée à l'aperçu et à la pleine qualité).
- Concours : jurés et membres invités, notes de 0 à 20, filtre et tri par ma note, classements. Moyennes et classements masqués tant que les notes ne sont pas visibles (règle « à la fin » appliquée à tous, admin compris).
- Page d'accueil modulaire : grille configurable, modules positionnés en cases. Types : calendrier, carrousel de photos, billet, liste de billets, texte libre, liens utiles, résultats du dernier concours clos. Bannière paramétrable (titre, sous-titre, logo).
- Accueil, Galeries et Concours sont des lignes « système » de la table `pages` (colonne `system`) : visibilité de toute la rubrique, menu et ordre. Le contenu de l'accueil reste dans `settings` et les modules sans page.
- Deux dispositions par page de modules, selon le profil : membres et gestionnaires (`enabled, x, y, w, h`), visiteurs et juges (`venabled, vx, vy, vw, vh`). Chacune a ses modules affichés et leurs places ; contenu des modules, bannière et grille sont communs. Aperçu : `?vue=visiteur`.
- Contact : module `formulaire`, `POST /api/contact`, messages en base (`contact_messages`, Administration → Messages) puis copie par e-mail aux adresses réglées dans l'administration (`settings.contact`). Serveur d'envoi dans `.env` (`SMTP_*`, `MAIL_FROM`). Limite : 5 messages par heure et par adresse IP, aucune IP enregistrée.
- Page « Mentions légales » : créée masquée, à publier une fois les [à compléter] remplis. `pages.in_footer` : lien dans le pied de page.
- Pages du site : adresse `/p/<slug>`, table `pages`, composées avec les modules de l'accueil (`home_modules.page_id`, vide = accueil). Les routes `/api/home/*` acceptent `?page=<id>`. `/p/` est déclaré dans `deploy/nginx/default.conf` : recréer le conteneur `web` après un changement de ce fichier.
- Administration (menus) : pages (pages, billets, évènements), galeries (galeries, concours), fichiers, membres.

## 4. Déploiement

Serveur : `ssh root@192.168.1.199`, projet dans `/opt/photo`, branche `dev`. Services Docker : `photo-db-1`, `photo-api-1`, `photo-web-1`. Le conteneur web sert `frontend/` directement depuis le dépôt.

Procédure :
1. Commit et push depuis la machine de travail (`git push origin dev`).
2. Sur le serveur, sauvegarder la base avant toute mise à jour :
   `docker compose exec -T db pg_dump -U photo -Fc photo > backups/photo_avant_<sujet>_$(date +%F_%H%M).dump`
3. Mettre à jour le dépôt : `git fetch -q origin dev && git merge --ff-only origin/dev`.
4. Si le backend a changé : `docker compose build api`.
5. Si une migration est nouvelle : `docker compose run --rm api node src/db/migrate.js`.
6. Relancer : `docker compose up -d`.
7. Vérifier : `curl -s http://127.0.0.1:3000/health` doit répondre `{"status":"ok"}`. Comparer les compteurs avant et après (galeries, photos, posts, users, role_permissions, home_modules).

Règle : ne jamais modifier les données de production sans accord explicite. Les migrations doivent être additives.

## 5. État au 29 novembre 2026

- Dernier commit sur `dev` : `861a32a`. Il est déployé sur le serveur, et `main` contient le même code.
- Migrations 001 à 012 appliquées sur le serveur.
- Données du serveur à la dernière vérification : 15 galeries, 392 photos, 14 comptes, 2 billets, 5 modules d'accueil, 7 évènements. Ces données ont été créées par l'usage du site.
- Dernière sauvegarde de base : 24 novembre, avant les dernières mises à jour. Une nouvelle sauvegarde est à faire avant le prochain déploiement.

## 6. Points en attente

- Vérifier dans un navigateur : visionneuse pleine qualité avec un compte membre, carrousel et bannière de l'accueil, grille des galeries (4 colonnes), légende d'une ligne.
- Tester l'extraction du JPEG complet d'un RAW (le CR3 de 42 Mo présent sur le serveur) et vérifier sa résolution.
- Le dossier `backups/` du serveur n'est pas ignoré par git : ajouter `backups/` à `.gitignore`.
- À confirmer : les résultats des concours clôturés sont visibles de tous, y compris des visiteurs.
- Le carrousel de l'accueil n'affiche que les aperçus (1200 px), pour tous les comptes.
- Idées de modules non retenues : membres du club (avec accord de chacun), nouveaux membres, chiffres clés, photo du mois, mosaïque aléatoire, derniers dépôts, concours en cours, compte à rebours, appel à photos, citation, vidéo, météo.

## 7. Consignes de travail

- Répondre en français, de façon concise.
- Commit et déploiement seulement sur demande. Après une modification, demander s'il faut commiter et déployer.
- Sauvegarde avant chaque déploiement, et la signaler dans la réponse.
- Dire explicitement quand une fonctionnalité n'a pas été vérifiée dans un navigateur.
- Message de commit : français, avec la ligne `Co-Authored-By: Claude Haiku 5.5 <noreply@anthropic.com>`.
