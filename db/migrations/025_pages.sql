-- 025 : pages du site créées depuis l'administration. Elles se composent avec les mêmes modules que l'accueil.
-- Additif : nouvelle table, et colonne page_id sur les modules (vide = page d'accueil, inchangée).

CREATE TABLE IF NOT EXISTS pages (
  id         serial PRIMARY KEY,
  slug       text        NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 60),
  title      text        NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  visibility text        NOT NULL DEFAULT 'masque' CHECK (visibility IN ('public', 'prive', 'masque')),
  in_menu    boolean     NOT NULL DEFAULT false,
  menu_label text        CHECK (length(menu_label) <= 30),
  sort_order integer     NOT NULL DEFAULT 0,
  hero       jsonb       NOT NULL DEFAULT '{}',
  grid       jsonb       NOT NULL DEFAULT '{}',
  created_by integer     REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Corbeille : la page et ses modules restent en base tant qu'elle n'est pas supprimée définitivement
  deleted_at timestamptz
);

ALTER TABLE home_modules ADD COLUMN IF NOT EXISTS page_id integer REFERENCES pages(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS home_modules_page_idx ON home_modules (page_id);
