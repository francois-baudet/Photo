// Dashboard admin : utilisateurs, rôles et droits, invitations, visibilité, réglages.
// Chaque route exige une permission précise (voir db/migrations/003_permissions.sql).
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const router = require('express').Router();
const config = require('../config');
const { query, withTransaction } = require('../db/pool');
const { requireAuth, requirePermission } = require('../middlewares/auth');

// Niveaux de visibilité des galeries : Public, Membres, Admin, et Personne (masquée de tous, aucun rôle)
const VISIBILITIES = ['public', 'membres', 'admin'];
const SETTINGS_KEYS = ['club_name', 'metadata_fields'];
const PROTECTED_ROLES = ['admin', 'visiteur'];

const bad = (res, error) => res.status(400).json({ error });

router.use(requireAuth);

// ---------- Utilisateurs ----------
const { normalizeEmail } = require('../controllers/authController');

const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;
const TEMP_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

// Mot de passe provisoire lisible, communiqué une seule fois à l'administrateur
function temporaryPassword() {
  return Array.from(crypto.randomBytes(12), b => TEMP_CHARS[b % TEMP_CHARS.length]).join('');
}

const USER_COLUMNS = `u.id, u.username, u.display_name AS "displayName", u.email, u.active,
            u.role_id AS "roleId", r.name AS role, u.must_change_password AS "mustChangePassword",
            u.created_at AS "createdAt"`;

// Traduit une violation d'unicité (identifiant ou e-mail déjà pris)
function userConflict(err, res) {
  if (err.code !== '23505') return false;
  res.status(409).json({ error: err.constraint === 'users_email_unique' ? 'email_deja_utilise' : 'identifiant_deja_pris' });
  return true;
}

router.get('/users', requirePermission('user:manage'), async (req, res) => {
  const { rows } = await query(
    `SELECT ${USER_COLUMNS} FROM users u JOIN roles r ON r.id = u.role_id ORDER BY u.username`
  );
  res.json({ users: rows });
});

// Création : mot de passe fourni ou généré ; le compte doit changer de mot de passe à la première connexion
router.post('/users', requirePermission('user:manage'), async (req, res) => {
  const { username, displayName, email, roleId, password } = req.body || {};
  if (typeof username !== 'string' || !USERNAME_RE.test(username)) return bad(res, 'identifiant_invalide');
  const mail = normalizeEmail(email);
  if (mail === undefined) return bad(res, 'email_invalide');
  if (!Number.isInteger(roleId)) return bad(res, 'role_invalide');
  const given = typeof password === 'string' && password.length > 0;
  if (given && password.length < 8) return bad(res, 'mot_de_passe_trop_court');
  const clear = given ? password : temporaryPassword();
  try {
    const hash = await bcrypt.hash(clear, 10);
    const { rows } = await query(
      `INSERT INTO users (username, display_name, email, password_hash, role_id, must_change_password)
       VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
      [username, (typeof displayName === 'string' && displayName.trim()) || username, mail, hash, roleId]
    );
    res.status(201).json({ id: rows[0].id, temporaryPassword: clear });
  } catch (err) {
    if (userConflict(err, res)) return;
    if (err.code === '23503') return bad(res, 'role_invalide');
    throw err;
  }
});

// Modification de tous les champs. Un mot de passe défini par l'administrateur oblige à le changer.
router.patch('/users/:id', requirePermission('user:manage'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: 'introuvable' });
  const body = req.body || {};
  const sets = [];
  const params = [];
  const set = (column, value) => { params.push(value); sets.push(`${column} = $${params.length}`); };

  if (body.username !== undefined) {
    if (typeof body.username !== 'string' || !USERNAME_RE.test(body.username)) return bad(res, 'identifiant_invalide');
    set('username', body.username);
  }
  if (body.displayName !== undefined) {
    if (typeof body.displayName !== 'string' || !body.displayName.trim()) return bad(res, 'nom_invalide');
    set('display_name', body.displayName.trim());
  }
  if (body.email !== undefined) {
    const mail = normalizeEmail(body.email);
    if (mail === undefined) return bad(res, 'email_invalide');
    set('email', mail);
  }
  if (body.roleId !== undefined) {
    if (!Number.isInteger(body.roleId)) return bad(res, 'role_invalide');
    set('role_id', body.roleId);
  }
  if (body.active !== undefined) {
    if (typeof body.active !== 'boolean') return bad(res, 'valeur_invalide');
    set('active', body.active);
  }
  if (body.password !== undefined) {
    if (typeof body.password !== 'string' || body.password.length < 8) return bad(res, 'mot_de_passe_trop_court');
    set('password_hash', await bcrypt.hash(body.password, 10));
    set('must_change_password', true);
  }
  if (!sets.length) return bad(res, 'rien_a_modifier');

  params.push(id);
  try {
    const { rowCount } = await query(`UPDATE users SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
    if (!rowCount) return res.status(404).json({ error: 'introuvable' });
  } catch (err) {
    if (userConflict(err, res)) return;
    if (err.code === '23503') return bad(res, 'role_invalide');
    throw err;
  }
  res.json({ ok: true });
});

// Réinitialisation : mot de passe provisoire généré, à changer à la prochaine connexion
router.post('/users/:id/reset-password', requirePermission('user:manage'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: 'introuvable' });
  const clear = temporaryPassword();
  const hash = await bcrypt.hash(clear, 10);
  const { rowCount } = await query(
    'UPDATE users SET password_hash = $1, must_change_password = true WHERE id = $2',
    [hash, id]
  );
  if (!rowCount) return res.status(404).json({ error: 'introuvable' });
  res.json({ temporaryPassword: clear });
});

// ---------- Rôles et droits ----------
router.get('/permissions', requirePermission('role:manage'), async (req, res) => {
  const { rows } = await query('SELECT code, label FROM permissions ORDER BY code');
  res.json({ permissions: rows });
});

router.get('/roles', requirePermission('role:manage'), async (req, res) => {
  const { rows } = await query(
    `SELECT r.id, r.name, r.label,
            COALESCE(array_agg(p.code ORDER BY p.code) FILTER (WHERE p.code IS NOT NULL), '{}') AS permissions
       FROM roles r
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id
      GROUP BY r.id ORDER BY r.id`
  );
  res.json({ roles: rows });
});

router.post('/roles', requirePermission('role:manage'), async (req, res) => {
  const { name, label } = req.body || {};
  if (typeof name !== 'string' || !/^[a-z][a-z0-9_-]{1,31}$/.test(name)) return bad(res, 'nom_invalide');
  if (typeof label !== 'string' || !label.trim()) return bad(res, 'libelle_manquant');
  try {
    const { rows } = await query(
      'INSERT INTO roles (name, label) VALUES ($1, $2) RETURNING id', [name, label.trim()]
    );
    res.status(201).json({ id: rows[0].id });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'role_existant' });
    throw err;
  }
});

router.patch('/roles/:id', requirePermission('role:manage'), async (req, res) => {
  const id = Number(req.params.id);
  const { label, permissions } = req.body || {};
  const { rows: found } = await query('SELECT name FROM roles WHERE id = $1', [id]);
  if (!found[0]) return res.status(404).json({ error: 'introuvable' });
  const isWebmasterRole = found[0].name === 'webmaster';

  if (typeof label === 'string' && label.trim()) {
    await query('UPDATE roles SET label = $1 WHERE id = $2', [label.trim(), id]);
  }

  if (Array.isArray(permissions)) {
    // Le rôle webmaster garde toujours tous ses droits
    if (isWebmasterRole) return bad(res, 'role_admin_protege');
    const { rows: known } = await query('SELECT id, code FROM permissions WHERE code = ANY($1)', [permissions]);
    if (known.length !== permissions.length) return bad(res, 'permission_inconnue');
    await withTransaction(async client => {
      await client.query('DELETE FROM role_permissions WHERE role_id = $1', [id]);
      for (const p of known) {
        await client.query('INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)', [id, p.id]);
      }
    });
  }
  res.json({ ok: true });
});

router.delete('/roles/:id', requirePermission('role:manage'), async (req, res) => {
  const id = Number(req.params.id);
  const { rows: found } = await query('SELECT name FROM roles WHERE id = $1', [id]);
  if (!found[0]) return res.status(404).json({ error: 'introuvable' });
  if (PROTECTED_ROLES.includes(found[0].name)) return bad(res, 'role_protege');
  const { rows: used } = await query('SELECT count(*)::int AS n FROM users WHERE role_id = $1', [id]);
  if (used[0].n > 0) return bad(res, 'role_utilise');
  await query('DELETE FROM roles WHERE id = $1', [id]);
  res.json({ ok: true });
});

// ---------- Visibilité des galeries ----------
router.get('/visibility', requirePermission('role:manage'), async (req, res) => {
  const { rows } = await query('SELECT visibility, role_id AS "roleId" FROM visibility_access');
  const levels = VISIBILITIES.map(v => ({
    visibility: v,
    roleIds: rows.filter(r => r.visibility === v).map(r => r.roleId),
  }));
  levels.push({ visibility: 'personne', roleIds: [] });
  res.json({ levels });
});

router.put('/visibility/:level', requirePermission('role:manage'), async (req, res) => {
  const level = req.params.level;
  const { roleIds } = req.body || {};
  if (!VISIBILITIES.includes(level)) return bad(res, 'visibilite_invalide');
  if (!Array.isArray(roleIds) || !roleIds.every(Number.isInteger)) return bad(res, 'roles_invalides');
  try {
    await withTransaction(async client => {
      await client.query('DELETE FROM visibility_access WHERE visibility = $1', [level]);
      for (const roleId of roleIds) {
        await client.query('INSERT INTO visibility_access (visibility, role_id) VALUES ($1, $2)', [level, roleId]);
      }
    });
  } catch (err) {
    if (err.code === '23503') return bad(res, 'role_invalide');
    throw err;
  }
  res.json({ ok: true });
});

// ---------- Invitations ----------
router.get('/invitations', requirePermission('invite:create'), async (req, res) => {
  const { rows } = await query(
    `SELECT i.id, i.token, r.name AS role, i.expires_at AS "expiresAt", i.used_at AS "usedAt"
       FROM invitations i JOIN roles r ON r.id = i.role_id
      ORDER BY i.id DESC LIMIT 50`
  );
  res.json({ invitations: rows });
});

router.post('/invitations', requirePermission('invite:create'), async (req, res) => {
  const { roleId } = req.body || {};
  if (!Number.isInteger(roleId)) return bad(res, 'role_invalide');
  const token = crypto.randomBytes(24).toString('hex');
  try {
    const { rows } = await query(
      `INSERT INTO invitations (token, role_id, created_by, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(days => $4))
       RETURNING expires_at AS "expiresAt"`,
      [token, roleId, req.user.id, config.invitationDays]
    );
    res.status(201).json({ token, path: `/pages/register.html?token=${token}`, expiresAt: rows[0].expiresAt });
  } catch (err) {
    if (err.code === '23503') return bad(res, 'role_invalide');
    throw err;
  }
});

router.delete('/invitations/:id', requirePermission('invite:create'), async (req, res) => {
  await query('DELETE FROM invitations WHERE id = $1 AND used_at IS NULL', [Number(req.params.id)]);
  res.json({ ok: true });
});

// ---------- Réglages ----------
router.get('/settings', requirePermission('settings:manage'), async (req, res) => {
  const { rows } = await query('SELECT key, value FROM settings');
  res.json({ settings: Object.fromEntries(rows.map(r => [r.key, r.value])) });
});

router.put('/settings/:key', requirePermission('settings:manage'), async (req, res) => {
  const key = req.params.key;
  if (!SETTINGS_KEYS.includes(key)) return bad(res, 'reglage_inconnu');
  const value = req.body ? req.body.value : undefined;
  if (value === undefined) return bad(res, 'valeur_manquante');
  if (key === 'metadata_fields' && (!Array.isArray(value) || !value.every(v => typeof v === 'string'))) {
    return bad(res, 'valeur_invalide');
  }
  if (key === 'club_name' && (typeof value !== 'string' || !value.trim())) return bad(res, 'valeur_invalide');
  await query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, JSON.stringify(value)]
  );
  res.json({ ok: true });
});

// ---------- Concours ----------
// PUT /contests/order  { ids } : ordre d'affichage de tous les concours (position = sort_order)
router.put('/contests/order', requirePermission('contest:manage'), async (req, res) => {
  const ids = req.body ? req.body.ids : undefined;
  if (!Array.isArray(ids) || !ids.every(Number.isInteger) || new Set(ids).size !== ids.length) {
    return bad(res, 'ordre_invalide');
  }
  const { rows } = await query('SELECT id FROM contests');
  if (rows.length !== ids.length || !rows.every(r => ids.includes(r.id))) return bad(res, 'ordre_incomplet');
  await withTransaction(async client => {
    for (let i = 0; i < ids.length; i++) {
      await client.query('UPDATE contests SET sort_order = $1 WHERE id = $2', [i + 1, ids[i]]);
    }
  });
  res.json({ ok: true });
});

// Liste des concours avec leurs paramètres, pour l'onglet Concours (permission contest:manage)
router.get('/contests', requirePermission('contest:manage'), async (req, res) => {
  await require('./contests').applySchedules();
  const { rows } = await query(
    `SELECT c.id, c.title, c.status, c.jury_count AS "juryCount",
            c.max_photos AS "maxPhotos", c.opens_at AS "opensAt", c.closes_at AS "closesAt", c.sort_order AS "sortOrder",
            c.notes_visibility AS "notesVisibility", c.gallery_id AS "galleryId", g.kind AS "galleryKind",
            (SELECT COUNT(*)::int FROM photos p WHERE p.gallery_id = c.gallery_id) AS "photoCount",
            COALESCE((SELECT array_agg(m.user_id ORDER BY m.user_id) FROM contest_members m WHERE m.contest_id = c.id), '{}') AS "memberIds",
            COALESCE((SELECT array_agg(j.user_id ORDER BY j.user_id) FROM contest_jurors j WHERE j.contest_id = c.id), '{}') AS "jurorIds"
       FROM contests c LEFT JOIN galleries g ON g.id = c.gallery_id
      ORDER BY (c.status = 'archive'), c.sort_order, c.created_at DESC`
  );
  res.json({ contests: rows });
});

// ---------- Galeries ----------
// Une galerie de concours se gère depuis le concours : elle n'est pas supprimable ici (notes et concours).
const UPLOAD_ACCESS = ['proprietaire', 'membres'];
// Les galeries « personne » (masquées) restent dans le tableau, en bas, grisées
const GALLERY_VISIBILITIES = [...VISIBILITIES, 'personne'];
const photoService = require('../services/photos');

router.get('/galleries', requirePermission('gallery:manage'), async (req, res) => {
  const { rows } = await query(
    `SELECT g.id, g.title, g.visibility, g.upload_access AS "uploadAccess", g.sort_order AS "sortOrder",
            g.kind, g.owner_id AS "ownerId", u.display_name AS "ownerName",
            (SELECT COUNT(*)::int FROM photos p WHERE p.gallery_id = g.id) AS "photoCount"
       FROM galleries g LEFT JOIN users u ON u.id = g.owner_id
      WHERE g.kind = 'classique'
      ORDER BY (g.visibility = 'personne'), g.sort_order, g.created_at`
  );
  const { rows: owners } = await query(
    `SELECT u.id, u.display_name AS "displayName" FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.active AND r.name <> 'webmaster' ORDER BY u.display_name`
  );
  res.json({ galleries: rows, owners });
});

// PUT /galleries/order  { ids } : nouvel ordre d'affichage, liste complète (position = sort_order)
router.put('/galleries/order', requirePermission('gallery:manage'), async (req, res) => {
  const ids = req.body ? req.body.ids : undefined;
  if (!Array.isArray(ids) || !ids.every(Number.isInteger) || new Set(ids).size !== ids.length) {
    return bad(res, 'ordre_invalide');
  }
  const { rows } = await query("SELECT id FROM galleries WHERE kind = 'classique'");
  if (rows.length !== ids.length || !rows.every(r => ids.includes(r.id))) return bad(res, 'ordre_incomplet');
  await withTransaction(async client => {
    for (let i = 0; i < ids.length; i++) {
      await client.query('UPDATE galleries SET sort_order = $1 WHERE id = $2', [i + 1, ids[i]]);
    }
  });
  res.json({ ok: true });
});

// PATCH : champs modifiables seuls ; ownerId null = galerie du club
router.patch('/galleries/:id', requirePermission('gallery:manage'), async (req, res) => {
  const id = Number(req.params.id);
  const { rows: found } = await query('SELECT id FROM galleries WHERE id = $1', [id]);
  if (!found[0]) return res.status(404).json({ error: 'introuvable' });

  const b = req.body || {};
  const sets = [];
  const vals = [];
  const set = (column, value) => { vals.push(value); sets.push(`${column} = $${vals.length}`); };

  if (b.title !== undefined) {
    if (typeof b.title !== 'string' || !b.title.trim() || b.title.trim().length > 120) return bad(res, 'titre_invalide');
    set('title', b.title.trim());
  }
  if (b.visibility !== undefined) {
    if (!GALLERY_VISIBILITIES.includes(b.visibility)) return bad(res, 'visibilite_invalide');
    set('visibility', b.visibility);
  }
  if (b.uploadAccess !== undefined) {
    if (!UPLOAD_ACCESS.includes(b.uploadAccess)) return bad(res, 'depot_invalide');
    set('upload_access', b.uploadAccess);
  }
  if (b.sortOrder !== undefined) {
    if (!Number.isInteger(b.sortOrder) || Math.abs(b.sortOrder) > 100000) return bad(res, 'ordre_invalide');
    set('sort_order', b.sortOrder);
  }
  if (b.ownerId !== undefined) {
    if (b.ownerId !== null) {
      if (!Number.isInteger(b.ownerId)) return bad(res, 'proprietaire_invalide');
      const { rows: owner } = await query('SELECT id FROM users WHERE id = $1', [b.ownerId]);
      if (!owner[0]) return bad(res, 'proprietaire_invalide');
    }
    set('owner_id', b.ownerId);
  }
  if (!sets.length) return bad(res, 'valeur_manquante');

  vals.push(id);
  await query(`UPDATE galleries SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals);
  res.json({ ok: true });
});

// DELETE : exige le mot de passe de l'administrateur connecté
router.delete('/galleries/:id', requirePermission('gallery:manage'), async (req, res) => {
  const id = Number(req.params.id);
  const password = req.body ? req.body.password : undefined;
  if (typeof password !== 'string' || !password) return bad(res, 'mot_de_passe_requis');

  const { rows: me } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!me[0] || !(await bcrypt.compare(password, me[0].password_hash))) {
    return res.status(403).json({ error: 'mot_de_passe_incorrect' });
  }

  const { rows: found } = await query('SELECT id, kind FROM galleries WHERE id = $1', [id]);
  if (!found[0]) return res.status(404).json({ error: 'introuvable' });
  if (found[0].kind === 'concours') return bad(res, 'galerie_de_concours');

  // Photos et fichiers partent avec la galerie (suppression en cascade)
  const { rows: files } = await query(
    'SELECT raw_path, preview_path, thumb_path, full_path FROM photos WHERE gallery_id = $1',
    [id]
  );
  await query('DELETE FROM galleries WHERE id = $1', [id]);
  await photoService.deleteFiles(files.flatMap(f => [f.raw_path, f.preview_path, f.thumb_path, f.full_path]));
  res.json({ ok: true });
});

module.exports = router;
