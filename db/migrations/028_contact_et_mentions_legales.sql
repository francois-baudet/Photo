-- 028 : formulaire de contact (nouveau module et messages reçus), liens du pied de page,
-- et deux pages : « Contact » (publique) et « Mentions légales » (masquée tant que les [à compléter] restent à remplir).
-- Additif : aucune donnée existante n'est modifiée.

CREATE TABLE contact_messages (
  id          serial PRIMARY KEY,
  name        text        NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  email       text        NOT NULL CHECK (length(email) BETWEEN 3 AND 120),
  subject     text        NOT NULL CHECK (length(subject) BETWEEN 1 AND 120),
  body        text        NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  -- Copie par e-mail : en_attente, envoye, echec, ou non_configure (pas de destinataire ou de serveur d'envoi)
  mail_status text        NOT NULL DEFAULT 'en_attente' CHECK (mail_status IN ('en_attente', 'envoye', 'echec', 'non_configure')),
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX contact_messages_date_idx ON contact_messages (created_at DESC);

ALTER TABLE pages ADD COLUMN in_footer boolean NOT NULL DEFAULT false;

ALTER TABLE home_modules DROP CONSTRAINT IF EXISTS home_modules_type_check;
ALTER TABLE home_modules ADD CONSTRAINT home_modules_type_check
  CHECK (type IN (
    'calendrier', 'carrousel', 'billet', 'billets', 'texte', 'liens', 'resultats',
    'photo', 'galeries', 'chiffres', 'concours', 'bouton', 'titre',
    'presentation', 'video', 'carte', 'contact', 'compte', 'faq', 'separateur',
    'photographes', 'coups_de_coeur', 'activite', 'formulaire'
  ));

WITH page AS (
  INSERT INTO pages (slug, title, visibility, in_menu, in_footer, sort_order, hero, grid)
  VALUES ('contact', 'Contact', 'public', true, true, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM pages),
          '{"sousTitre": "Une question, une envie de nous rejoindre ? Écrivez-nous."}', '{"largeur": "etroite"}')
  ON CONFLICT (slug) DO NOTHING
  RETURNING id
)
INSERT INTO home_modules (page_id, type, enabled, x, y, w, h, venabled, vx, vy, vw, vh, params)
SELECT id, 'formulaire', true, 0, 0, 12, 6, true, 0, 0, 12, 6, '{"titre": "Nous écrire"}'::jsonb FROM page;

WITH page AS (
  INSERT INTO pages (slug, title, visibility, in_menu, in_footer, sort_order, grid)
  VALUES ('mentions-legales', 'Mentions légales', 'masque', false, true, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM pages),
          '{"largeur": "etroite"}')
  ON CONFLICT (slug) DO NOTHING
  RETURNING id
)
INSERT INTO home_modules (page_id, type, enabled, x, y, w, h, venabled, vx, vy, vw, vh, params)
SELECT page.id, 'texte', true, 0, t.y, 12, t.h, true, 0, t.y, 12, t.h, jsonb_build_object('titre', t.titre, 'contenu', t.contenu)
FROM page, (VALUES
  (0, 5, 'Éditeur du site', $t$Ce site est édité par **[à compléter : nom officiel de l’association]**, association déclarée (loi de 1901).

- Siège : [à compléter : adresse postale]
- Téléphone : [à compléter]
- Numéro RNA ou SIREN : [à compléter]
- Directeur ou directrice de la publication : [à compléter : nom et fonction]

Pour nous écrire : [formulaire de contact](/p/contact).$t$),
  (5, 4, 'Hébergement', $t$Le site est hébergé par :

- Nom ou raison sociale : [à compléter]
- Adresse : [à compléter]
- Téléphone : [à compléter]$t$),
  (9, 6, 'Propriété intellectuelle et droit à l’image', $t$Les photographies publiées sur ce site restent la propriété de leurs auteurs. Elles sont protégées par le droit d’auteur : toute reproduction, diffusion ou modification sans l’accord écrit de l’auteur est interdite. Les textes et le logo appartiennent à l’association, sauf mention contraire.

Vous apparaissez sur une photo et souhaitez son retrait, ou vous constatez une utilisation non autorisée de votre travail ? Signalez-le par le [formulaire de contact](/p/contact) en indiquant l’adresse de la page concernée.$t$),
  (15, 12, 'Données personnelles', $t$L’association est responsable du traitement des données recueillies sur ce site. Elles ne sont ni vendues, ni utilisées à des fins publicitaires.

## Formulaire de contact
Nom, adresse e-mail et contenu du message servent uniquement à vous répondre (intérêt légitime de l’association à traiter les demandes reçues). Ils sont lus par les administrateurs du site et conservés [à compléter : durée, par exemple un an au maximum après le dernier échange].

## Comptes des membres
Identifiant, nom affiché, adresse e-mail facultative, mot de passe chiffré, photos déposées et notes de concours servent à la vie du club. Ils sont conservés [à compléter : durée, par exemple tant que la personne est membre].

## Vos droits
Vous pouvez demander l’accès à vos données, leur rectification, leur effacement, la limitation de leur utilisation, ou vous opposer à leur traitement, par le [formulaire de contact](/p/contact). En cas de désaccord, vous pouvez saisir la [CNIL](https://www.cnil.fr/fr/plaintes).$t$),
  (27, 7, 'Cookies et contenus externes', $t$Ce site n’utilise ni cookie publicitaire ni mesure d’audience. Il enregistre seulement ce qui est nécessaire à son fonctionnement :

- un cookie de session, créé à la connexion d’un membre et valable 12 heures ;
- dans votre navigateur, le choix du thème clair ou sombre et le menu du site.

Certaines pages peuvent afficher une carte OpenStreetMap ou une vidéo YouTube, Vimeo ou Dailymotion. Le service concerné reçoit alors votre adresse IP et peut déposer ses propres cookies, selon sa politique de confidentialité.$t$)
) AS t (y, h, titre, contenu);
