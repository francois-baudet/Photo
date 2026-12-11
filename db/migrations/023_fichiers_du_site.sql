-- 023 : gestionnaire de fichiers du site (images, documents, vidéos… utilisables dans les pages).
-- Additif : nouvelle table et nouvelle permission, aucune donnée existante modifiée.
-- Les fichiers mis à la corbeille gardent leur ligne et leur fichier (deleted_at renseigné) :
-- seule une suppression définitive, confirmée par mot de passe, les efface.

CREATE TABLE IF NOT EXISTS site_files (
  id          serial PRIMARY KEY,
  name        text        NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  folder      text        NOT NULL DEFAULT '' CHECK (length(folder) <= 80),
  stored      text        NOT NULL UNIQUE,
  thumb       text,
  mime        text        NOT NULL,
  size        bigint      NOT NULL CHECK (size >= 0),
  width       integer,
  height      integer,
  uploaded_by integer     REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX IF NOT EXISTS site_files_folder_idx ON site_files (folder) WHERE deleted_at IS NULL;

INSERT INTO permissions (code, label) VALUES ('file:manage', 'Gérer les fichiers du site')
ON CONFLICT (code) DO NOTHING;

-- Administrateurs et webmasters
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'file:manage'
 WHERE r.name IN ('admin', 'webmaster')
ON CONFLICT DO NOTHING;
