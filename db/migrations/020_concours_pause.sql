-- 020 : statut « pause » pour un concours (ni dépôt ni notation pendant la pause). Additif.

ALTER TABLE contests DROP CONSTRAINT IF EXISTS contests_status_check;
ALTER TABLE contests ADD CONSTRAINT contests_status_check
  CHECK (status IN ('brouillon', 'ouvert', 'pause', 'clos', 'archive'));
