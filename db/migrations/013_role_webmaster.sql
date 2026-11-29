-- 013 : rôle webmaster, avec tous les droits et l'accès à toutes les visibilités.
-- Additif : le rôle reste modifiable ensuite par l'admin (onglet Rôles et droits).
-- Les permissions créées plus tard ne sont pas ajoutées automatiquement : à cocher dans l'admin.

INSERT INTO roles (name, label) VALUES ('webmaster', 'Webmaster')
ON CONFLICT (name) DO NOTHING;

-- Tous les droits existant au moment de la migration
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
 WHERE r.name = 'webmaster'
ON CONFLICT DO NOTHING;

-- Accès à toutes les visibilités de galeries
INSERT INTO visibility_access (visibility, role_id)
SELECT v.visibility, r.id
  FROM roles r
  CROSS JOIN (VALUES ('public'), ('membres'), ('concours'), ('jury'), ('admin')) AS v(visibility)
 WHERE r.name = 'webmaster'
ON CONFLICT DO NOTHING;
