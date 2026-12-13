-- 024 : rôles fixes (webmaster, admin, membre, juge, visiteur) et trois visibilités (public, prive, masque).
-- Aucune suppression : les tables permissions, role_permissions et visibility_access restent en base,
-- mais le site ne les lit plus. Les règles sont dans backend/src/services/access.js.

-- Rôle « jury » : devient « juge » (même ligne, les comptes gardent leur rôle)
UPDATE roles SET name = 'juge', label = 'Juge'
 WHERE name = 'jury' AND NOT EXISTS (SELECT 1 FROM roles WHERE name = 'juge');

-- Visibilités : membres et concours -> privé ; admin, jury et personne -> masqué
ALTER TABLE galleries DROP CONSTRAINT IF EXISTS galleries_visibility_check;
UPDATE galleries SET visibility = CASE
    WHEN visibility IN ('membres', 'concours') THEN 'prive'
    ELSE 'masque' END
 WHERE visibility IN ('membres', 'concours', 'admin', 'jury', 'personne');
ALTER TABLE galleries ADD CONSTRAINT galleries_visibility_check
  CHECK (visibility IN ('public', 'prive', 'masque'));
