// Administration : utilisateurs, invitations, réglages, concours, galeries.
// Réservée aux administrateurs et aux webmasters (voir services/access.js).
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const router = require('express').Router();
const config = require('../config');
const { query, withTransaction } = require('../db/pool');
const { requireAuth, requireManager } = require('../middlewares/auth');
const { ROLES, MANAGER_ROLES, VISIBILITIES } = require('../services/access');

const SETTINGS_KEYS = ['club_name', 'metadata_fields'];

const bad = (res, error) => res.status(400).json({ error });

router.use(requireAuth, requireManager);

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

// Nom du rôle s'il fait partie des rôles du site, sinon null
async function roleName(roleId) {
  if (!Number.isInteger(roleId)) return null;
  const { rows } = await query('SELECT name FROM roles WHERE id = $1 AND name = ANY($2)', [roleId, ROLES]);
  return rows[0] ? rows[0].name : null;
}

// Vrai s'il reste un gestionnaire actif sans compter ce compte
async function otherManagerExists(userId) {
  const { rows } = await query(
    `SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.active AND r.name = ANY($1) AND u.id <> $2 LIMIT 1`, [MANAGER_ROLES, userId]);
  return rows.length > 0;
}

// Traduit une violation d'unicité (identifiant ou e-mail déjà pris)
function userConflict(err, res) {
  if (err.code !== '23505') return false;
  res.status(409).json({ error: err.constraint === 'users_email_unique' ? 'email_deja_utilise' : 'identifiant_deja_pris' });
  return true;
}

router.get('/users', async (req, res) => {
  const { rows } = await query(
    `SELECT ${USER_COLUMNS} FROM users u JOIN roles r ON r.id = u.role_id ORDER BY u.username`
  );
  res.json({ users: rows });
});

// Création : mot de passe fourni ou généré ; le compte doit changer de mot de passe à la première connexion
router.post('/users', async (req, res) => {
  const { username, displayName, email, roleId, password } = req.body || {};
  if (typeof username !== 'string' || !USERNAME_RE.test(username)) return bad(res, 'identifiant_invalide');
  const mail = normalizeEmail(email);
  if (mail === undefined) return bad(res, 'email_invalide');
  if (!(await roleName(roleId))) return bad(res, 'role_invalide');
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
router.patch('/users/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: 'introuvable' });
  const body = req.body || {};
  const sets = [];
  const params = [];
  const set = (column, value) => { params.push(value); sets.push(`${column} = $${params.length}`); };
  let losesManagement = false;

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
    const name = await roleName(body.roleId);
    if (!name) return bad(res, 'role_invalide');
    if (!MANAGER_ROLES.includes(name)) losesManagement = true;
    set('role_id', body.roleId);
  }
  if (body.active !== undefined) {
    if (typeof body.active !== 'boolean') return bad(res, 'valeur_invalide');
    set('active', body.active);
    if (!body.active) losesManagement = true;
  }
  if (body.password !== undefined) {
    if (typeof body.password !== 'string' || body.password.length < 8) return bad(res, 'mot_de_passe_trop_court');
    set('password_hash', await bcrypt.hash(body.password, 10));
    set('must_change_password', true);
  }
  if (!sets.length) return bad(res, 'rien_a_modifier');
  // Le site garde toujours au moins un gestionnaire actif
  if (losesManagement && !(await otherManagerExists(id))) return bad(res, 'dernier_gestionnaire');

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
router.post('/users/:id/reset-password', async (req, res) => {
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

// ---------- Rôles ----------
// Rôles fixes du site, du plus au moins étendu (pour choisir le rôle d'un compte)
router.get('/roles', async (req, res) => {
  const { rows } = await query(
    'SELECT id, name, label FROM roles WHERE name = ANY($1) ORDER BY array_position($1::text[], name)', [ROLES]);
  res.json({ roles: rows });
});

// ---------- Invitations ----------
router.get('/invitations', async (req, res) => {
  const { rows } = await query(
    `SELECT i.id, i.token, r.name AS role, i.expires_at AS "expiresAt", i.used_at AS "usedAt"
       FROM invitations i JOIN roles r ON r.id = i.role_id
      ORDER BY i.id DESC LIMIT 50`
  );
  res.json({ invitations: rows });
});

router.post('/invitations', async (req, res) => {
  const { roleId } = req.body || {};
  if (!(await roleName(roleId))) return bad(res, 'role_invalide');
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

router.delete('/invitations/:id', async (req, res) => {
  await query('DELETE FROM invitations WHERE id = $1 AND used_at IS NULL', [Number(req.params.id)]);
  res.json({ ok: true });
});

// ---------- Réglages ----------
router.get('/settings', async (req, res) => {
  const { rows } = await query('SELECT key, value FROM settings');
  res.json({ settings: Object.fromEntries(rows.map(r => [r.key, r.value])) });
});

router.put('/settings/:key', async (req, res) => {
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
router.put('/contests/order', async (req, res) => {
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

// Liste des concours avec leurs paramètres, pour l'onglet Concours
router.get('/contests', async (req, res) => {
  await require('./contests').applySchedules();
  const { rows } = await query(
    `SELECT c.id, c.title, c.status,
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
const UPLOAD_ACCESS = ['gestionnaires', 'membres'];
const photoService = require('../services/photos');

router.get('/galleries', async (req, res) => {
  const { rows } = await query(
    `SELECT g.id, g.title, g.visibility, g.upload_access AS "uploadAccess", g.sort_order AS "sortOrder",
            g.kind, (SELECT COALESCE(json_agg(a.name ORDER BY a.name), '[]') FROM (SELECT DISTINCT u.display_name AS name
               FROM photos p JOIN users u ON u.id = p.owner_id WHERE p.gallery_id = g.id) a) AS authors,
            (SELECT COUNT(*)::int FROM photos p WHERE p.gallery_id = g.id) AS "photoCount"
       FROM galleries g
      WHERE g.kind = 'classique'
      ORDER BY (g.visibility = 'masque'), g.sort_order, g.created_at`
  );
  res.json({ galleries: rows });
});

// PUT /galleries/order  { ids } : nouvel ordre d'affichage, liste complète (position = sort_order)
router.put('/galleries/order', async (req, res) => {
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

// PATCH : champs modifiables seuls
router.patch('/galleries/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { rows: found } = await query('SELECT id, kind FROM galleries WHERE id = $1', [id]);
  if (!found[0]) return res.status(404).json({ error: 'introuvable' });
  if (found[0].kind === 'concours') return bad(res, 'galerie_de_concours');

  const b = req.body || {};
  const sets = [];
  const vals = [];
  const set = (column, value) => { vals.push(value); sets.push(`${column} = $${vals.length}`); };

  if (b.title !== undefined) {
    if (typeof b.title !== 'string' || !b.title.trim() || b.title.trim().length > 120) return bad(res, 'titre_invalide');
    set('title', b.title.trim());
  }
  if (b.visibility !== undefined) {
    if (!VISIBILITIES.includes(b.visibility)) return bad(res, 'visibilite_invalide');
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
  if (!sets.length) return bad(res, 'valeur_manquante');

  vals.push(id);
  await query(`UPDATE galleries SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals);
  res.json({ ok: true });
});

// DELETE : exige le mot de passe de l'administrateur connecté
router.delete('/galleries/:id', async (req, res) => {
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
