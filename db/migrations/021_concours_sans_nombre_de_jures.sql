-- 021 : le nombre de jurés attendu n'est plus utilisé (il ne conditionne plus l'ouverture).
-- Additif : la colonne est conservée, mais elle peut être vide pour les nouveaux concours.

ALTER TABLE contests ALTER COLUMN jury_count DROP NOT NULL;
ALTER TABLE contests DROP CONSTRAINT IF EXISTS contests_jury_count_check;
