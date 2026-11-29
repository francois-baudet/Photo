-- 016 : coup de cœur de l'auteur sur une photo.
-- Additif. Une seule photo en coup de cœur par auteur et par galerie.

ALTER TABLE photos ADD COLUMN IF NOT EXISTS favorite boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS photos_un_coup_de_coeur
  ON photos (gallery_id, owner_id) WHERE favorite;
