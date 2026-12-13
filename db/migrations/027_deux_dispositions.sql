-- 027 : deux dispositions par page composée de modules, selon le profil de la personne :
--   membres et gestionnaires : enabled, x, y, w, h (colonnes existantes) ;
--   visiteurs et juges       : venabled, vx, vy, vw, vh.
-- Additif : la disposition des visiteurs part d'une copie de l'actuelle, l'affichage ne change pas.

ALTER TABLE home_modules ADD COLUMN venabled boolean NOT NULL DEFAULT true;
ALTER TABLE home_modules ADD COLUMN vx integer NOT NULL DEFAULT 0 CHECK (vx >= 0);
ALTER TABLE home_modules ADD COLUMN vy integer NOT NULL DEFAULT 0 CHECK (vy >= 0);
ALTER TABLE home_modules ADD COLUMN vw integer NOT NULL DEFAULT 4 CHECK (vw >= 1);
ALTER TABLE home_modules ADD COLUMN vh integer NOT NULL DEFAULT 4 CHECK (vh >= 1);
UPDATE home_modules SET venabled = enabled, vx = x, vy = y, vw = w, vh = h;
