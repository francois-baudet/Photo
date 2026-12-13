// Pages du site : adresse /p/<slug>, visibilité (public, privé, masqué), place dans le menu, corbeille.
// Accueil, Galeries et Concours sont des pages « système » : seuls leur visibilité, leur menu et leur ordre se
// règlent ici. Le contenu des autres (bannière, grille, modules) passe par les routes de l'accueil avec ?page=<id>.
const bcrypt = require('bcryptjs');
const router = require('express').Router();
const { query, withTransaction } = require('../db/pool');
const { attachUser, requireAuth, requireManager } = require('../middlewares/auth');
const { VISIBILITIES, isManager, canViewPage } = require('../services/access');
const { buildView, viewer } = require('./home');

const bad = (res, error) => res.status(400).json({ error });
const hrefOf = p => (p.system === 'accueil' ? '/index.html' : p.system ? `/pages/${p.system}.html` : `/p/${p.slug}`);
const COLUMNS = `id, slug, title, visibility, system, in_menu AS "inMenu", in_footer AS "inFooter", menu_label AS "menuLabel",
  sort_order AS "sortOrder", deleted_at AS "deletedAt",
  (SELECT COUNT(*)::int FROM home_modules m WHERE m.page_id = pages.id OR (pages.system = 'accueil' AND m.page_id IS NULL)) AS "moduleCount"`;

// Adresse à partir d'un texte : « Qui sommes-nous ? » -> qui-sommes-nous
const slugify = text => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/œ/gi, 'oe').replace(/æ/gi, 'ae')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '');

// Première adresse libre : contact, contact-2, contact-3…
async function freeSlug(base) {
  const { rows } = await query('SELECT slug FROM pages');
  const used = new Set(rows.map(r => r.slug));
  const root = (base || 'page').slice(0, 55).replace(/-+$/, '');
  let slug = root;
  for (let n = 2; used.has(slug); n++) slug = `${root}-${n}`;
  return slug;
}

// Champs fournis et valides ; lève un code d'erreur sinon
class FieldError extends Error {}
function readFields(body) {
  const out = {};
  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 80) throw new FieldError('titre_invalide');
    out.title = body.title.trim();
  }
  if (body.slug !== undefined) {
    const slug = typeof body.slug === 'string' ? slugify(body.slug) : '';
    if (!slug) throw new FieldError('adresse_page_invalide');
    out.slug = slug;
  }
  if (body.visibility !== undefined) {
    if (!VISIBILITIES.includes(body.visibility)) throw new FieldError('visibilite_invalide');
    out.visibility = body.visibility;
  }
  if (body.inMenu !== undefined) {
    if (typeof body.inMenu !== 'boolean') throw new FieldError('valeur_invalide');
    out.in_menu = body.inMenu;
  }
  if (body.inFooter !== undefined) {
    if (typeof body.inFooter !== 'boolean') throw new FieldError('valeur_invalide');
    out.in_footer = body.inFooter;
  }
  if (body.menuLabel !== undefined) {
    if (body.menuLabel !== null && (typeof body.menuLabel !== 'string' || body.menuLabel.trim().length > 30)) {
      throw new FieldError('libelle_menu_invalide');
    }
    out.menu_label = (body.menuLabel || '').trim() || null;
  }
  return out;
}
const fieldsOf = (req, res) => {
  try {
    return readFields(req.body || {});
  } catch (err) {
    if (!(err instanceof FieldError)) throw err;
    bad(res, err.message);
    return null;
  }
};
const slugTaken = (err, res) => {
  if (err.code !== '23505') return false;
  res.status(409).json({ error: 'adresse_page_prise' });
  return true;
};

// GET /api/pages : pages du menu et du pied de page que la personne peut voir. Une page masquée n'y figure jamais.
router.get('/', attachUser, async (req, res) => {
  const { rows } = await query(
    `SELECT slug, system, COALESCE(menu_label, title) AS label, visibility, in_menu, in_footer FROM pages
      WHERE (in_menu OR in_footer) AND deleted_at IS NULL AND visibility <> 'masque' ORDER BY sort_order, id`);
  const seen = rows.filter(p => canViewPage(p, req.user));
  const links = key => seen.filter(p => p[key]).map(p => ({ href: hrefOf(p), label: p.label }));
  res.json({ pages: links('in_menu'), footer: links('in_footer') });
});

// GET /api/pages/view/:slug : contenu d'une page
router.get('/view/:slug', attachUser, async (req, res) => {
  const { rows } = await query('SELECT * FROM pages WHERE slug = $1 AND system IS NULL AND deleted_at IS NULL', [req.params.slug]);
  const page = rows[0];
  if (!page || !canViewPage(page, req.user)) return res.status(404).json({ error: 'page_introuvable' });
  res.json({
    page: { id: page.id, slug: page.slug, title: page.title, visibility: page.visibility, canEdit: isManager(req.user) },
    ...await buildView(page, viewer(req)),
  });
});

// ---------- Gestion (administrateurs et webmasters) ----------
router.use(requireAuth, requireManager);

// GET /api/pages/manage : toutes les pages, corbeille comprise
router.get('/manage', async (req, res) => {
  const { rows } = await query(`SELECT ${COLUMNS} FROM pages ORDER BY sort_order, id`);
  res.json({ pages: rows });
});

// POST /api/pages  { title, slug?, visibility?, inMenu?, inFooter?, menuLabel? }
router.post('/', async (req, res) => {
  const f = fieldsOf(req, res);
  if (!f) return;
  if (!f.title) return bad(res, 'titre_invalide');
  try {
    const { rows } = await query(
      `INSERT INTO pages (slug, title, visibility, in_menu, menu_label, created_by, in_footer, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM pages)) RETURNING ${COLUMNS}`,
      [f.slug || await freeSlug(slugify(f.title)), f.title, f.visibility || 'masque', f.in_menu || false, f.menu_label || null, req.user.id, f.in_footer || false]
    );
    res.status(201).json({ page: rows[0] });
  } catch (err) {
    if (!slugTaken(err, res)) throw err;
  }
});

// PUT /api/pages/order  { ids } : ordre des pages (hors corbeille), donc du menu
router.put('/order', async (req, res) => {
  const ids = req.body ? req.body.ids : undefined;
  if (!Array.isArray(ids) || !ids.every(Number.isInteger) || new Set(ids).size !== ids.length) return bad(res, 'ordre_invalide');
  const { rows } = await query('SELECT id FROM pages WHERE deleted_at IS NULL');
  if (rows.length !== ids.length || !rows.every(r => ids.includes(r.id))) return bad(res, 'ordre_incomplet');
  await withTransaction(async client => {
    for (let i = 0; i < ids.length; i++) await client.query('UPDATE pages SET sort_order = $1 WHERE id = $2', [i + 1, ids[i]]);
  });
  res.json({ ok: true });
});

// Page demandée dans l'adresse
router.param('id', async (req, res, next, value) => {
  const id = Number(value);
  const { rows } = Number.isInteger(id) && id > 0 && id <= 2147483647
    ? await query('SELECT * FROM pages WHERE id = $1', [id]) : { rows: [] };
  if (!rows[0]) return res.status(404).json({ error: 'page_introuvable' });
  req.page = rows[0];
  next();
});

// PATCH /api/pages/:id  { title?, slug?, visibility?, inMenu?, inFooter?, menuLabel? }
router.patch('/:id', async (req, res) => {
  const f = fieldsOf(req, res);
  if (!f) return;
  const keys = Object.keys(f);
  if (req.page.system && (f.title || f.slug)) return bad(res, 'page_systeme');
  if (req.page.system === 'accueil' && f.visibility === 'masque') return bad(res, 'accueil_non_masquable');
  if (!keys.length) return bad(res, 'valeur_manquante');
  try {
    const { rows } = await query(
      `UPDATE pages SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING ${COLUMNS}`,
      [req.page.id, ...keys.map(k => f[k])]
    );
    res.json({ page: rows[0] });
  } catch (err) {
    if (!slugTaken(err, res)) throw err;
  }
});

// Les pages système ne se copient pas et ne se suppriment pas
const notSystem = (req, res, next) => (req.page.system ? bad(res, 'page_systeme') : next());

// POST /api/pages/:id/dupliquer : copie masquée et hors menu, avec bannière, grille et modules
router.post('/:id/dupliquer', notSystem, async (req, res) => {
  const src = req.page;
  const slug = await freeSlug(`${src.slug.slice(0, 48).replace(/-+$/, '')}-copie`);
  const page = await withTransaction(async client => {
    const { rows } = await client.query(
      `INSERT INTO pages (slug, title, visibility, hero, grid, created_by, sort_order)
       VALUES ($1, $2, 'masque', $3, $4, $5, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM pages)) RETURNING id`,
      [slug, `${src.title.slice(0, 72)} (copie)`, JSON.stringify(src.hero), JSON.stringify(src.grid), req.user.id]
    );
    await client.query(
      `INSERT INTO home_modules (page_id, type, enabled, x, y, w, h, venabled, vx, vy, vw, vh, params)
       SELECT $1, type, enabled, x, y, w, h, venabled, vx, vy, vw, vh, params FROM home_modules WHERE page_id = $2 ORDER BY id`,
      [rows[0].id, src.id]
    );
    return rows[0];
  });
  res.status(201).json({ id: page.id, slug });
});

// Corbeille : rien n'est effacé, la page n'est plus accessible
router.post('/:id/corbeille', notSystem, async (req, res) => {
  await query('UPDATE pages SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL', [req.page.id]);
  res.json({ ok: true });
});
router.post('/:id/restaurer', async (req, res) => {
  await query('UPDATE pages SET deleted_at = NULL WHERE id = $1', [req.page.id]);
  res.json({ ok: true });
});

// DELETE /api/pages/:id  { password } : suppression définitive de la page et de ses modules, depuis la corbeille
router.delete('/:id', notSystem, async (req, res) => {
  const password = req.body ? req.body.password : undefined;
  if (typeof password !== 'string' || !password) return bad(res, 'mot_de_passe_requis');
  const { rows: me } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!me[0] || !(await bcrypt.compare(password, me[0].password_hash))) {
    return res.status(403).json({ error: 'mot_de_passe_incorrect' });
  }
  if (!req.page.deleted_at) return bad(res, 'pas_dans_la_corbeille');
  await query('DELETE FROM pages WHERE id = $1', [req.page.id]);
  res.json({ ok: true });
});

module.exports = router;
