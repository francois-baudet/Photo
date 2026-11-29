-- 017 : les RAW ne sont plus importés comme photos. Dans une galerie de concours, un RAW est un
-- fichier joint à la photo JPEG de même nom. Additif : les photos existantes ne changent pas.

ALTER TABLE photos ADD COLUMN IF NOT EXISTS attached_raw_path text;
