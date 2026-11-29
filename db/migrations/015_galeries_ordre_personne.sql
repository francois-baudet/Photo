-- 015 : visibilité « personne » (galerie masquée de tous) et ordre initial des galeries.
-- Additif. Aucune donnée supprimée.

-- Nouvelle valeur de visibilité. Pas de ligne dans visibility_access : aucun rôle ne la voit.
ALTER TABLE galleries DROP CONSTRAINT IF EXISTS galleries_visibility_check;
ALTER TABLE galleries ADD CONSTRAINT galleries_visibility_check
  CHECK (visibility IN ('public', 'membres', 'concours', 'jury', 'admin', 'personne'));

-- Ordre initial : celui de l'affichage actuel (les plus récentes en premier)
UPDATE galleries g SET sort_order = s.rn
  FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY created_at DESC, id DESC) AS rn FROM galleries) s
 WHERE g.id = s.id;
