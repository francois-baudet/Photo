-- 026 : l'accueil et les rubriques Galeries et Concours deviennent des pages réglables (visibilité, menu, ordre),
-- et les galeries n'ont plus de propriétaire : seules les photos ont un auteur.
-- Aucune suppression : galleries.owner_id reste en base, mais le site ne le lit plus.

ALTER TABLE pages ADD COLUMN IF NOT EXISTS system text UNIQUE CHECK (system IN ('accueil', 'galeries', 'concours'));

-- En tête du menu. Le contenu de l'accueil reste où il est (réglages home_*, modules sans page).
-- Galeries et Concours : « prive » garde le comportement d'avant : une connexion est demandée.
UPDATE pages SET sort_order = sort_order + 3;
INSERT INTO pages (slug, title, visibility, in_menu, sort_order, system) VALUES
  ('accueil',  'Accueil',  'public', true, 1, 'accueil'),
  ('galeries', 'Galeries', 'prive',  true, 2, 'galeries'),
  ('concours', 'Concours', 'prive',  true, 3, 'concours');

-- Dépôt dans une galerie : « proprietaire » devient « gestionnaires » (administrateurs et webmasters)
ALTER TABLE galleries DROP CONSTRAINT IF EXISTS galleries_upload_access_check;
UPDATE galleries SET upload_access = 'gestionnaires' WHERE upload_access = 'proprietaire';
ALTER TABLE galleries ALTER COLUMN upload_access SET DEFAULT 'gestionnaires';
ALTER TABLE galleries ADD CONSTRAINT galleries_upload_access_check CHECK (upload_access IN ('gestionnaires', 'membres'));
