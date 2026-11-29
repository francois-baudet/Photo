-- 019 : ordre d'affichage des concours et statut « archive » (concours masqués du site).
-- Additif. Ordre initial : celui de l'affichage actuel (les plus récents en premier).

ALTER TABLE contests ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

UPDATE contests c SET sort_order = s.rn
  FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY created_at DESC, id DESC) AS rn FROM contests) s
 WHERE c.id = s.id;

ALTER TABLE contests DROP CONSTRAINT IF EXISTS contests_status_check;
ALTER TABLE contests ADD CONSTRAINT contests_status_check
  CHECK (status IN ('brouillon', 'ouvert', 'clos', 'archive'));
