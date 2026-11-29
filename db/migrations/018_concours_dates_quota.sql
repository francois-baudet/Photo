-- 018 : concours — nombre maximum de photos par participant, dates d'ouverture et de clôture automatiques
-- (toutes optionnelles). Additif : l'option d'auto-notation (auto_notation) n'est plus utilisée par le code,
-- sa colonne est conservée.

ALTER TABLE contests ADD COLUMN IF NOT EXISTS max_photos integer;
ALTER TABLE contests DROP CONSTRAINT IF EXISTS contests_max_photos_check;
ALTER TABLE contests ADD CONSTRAINT contests_max_photos_check CHECK (max_photos IS NULL OR max_photos >= 1);

ALTER TABLE contests ADD COLUMN IF NOT EXISTS opens_at timestamptz;
ALTER TABLE contests ADD COLUMN IF NOT EXISTS closes_at timestamptz;
ALTER TABLE contests DROP CONSTRAINT IF EXISTS contests_dates_check;
ALTER TABLE contests ADD CONSTRAINT contests_dates_check
  CHECK (opens_at IS NULL OR closes_at IS NULL OR opens_at < closes_at);
