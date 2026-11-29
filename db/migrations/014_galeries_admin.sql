-- 014 : gestion des galeries dans l'administration.
-- Additif : ordre d'affichage, propriétaire optionnel (vide = galerie du club), permission dédiée.

-- Ordre d'affichage des galeries (plus petit en premier)
ALTER TABLE galleries ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

-- Galerie appartenant au club : pas de membre propriétaire
ALTER TABLE galleries ALTER COLUMN owner_id DROP NOT NULL;

INSERT INTO permissions (code, label) VALUES ('gallery:manage', 'Gérer les galeries')
ON CONFLICT (code) DO NOTHING;

-- Administrateurs et webmasters
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'gallery:manage'
 WHERE r.name IN ('admin', 'webmaster')
ON CONFLICT DO NOTHING;
