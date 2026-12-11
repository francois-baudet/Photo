// Gestionnaire de fichiers du site : images, documents, vidéos et sons utilisables dans les pages.
//  - Lecture publique : GET /api/files/:id/:nom (le nom dans l'adresse est décoratif : un renommage
//    ne casse pas les liens déjà posés), GET /api/files/:id/thumb pour la vignette d'une image.
//  - Gestion (permission file:manage) : liste, envoi, renommage et changement de dossier,
//    corbeille (récupérable), suppression définitive confirmée par mot de passe.
const router = require('express').Router();
const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const multer = require('multer');
const sharp = require('sharp');
const bcrypt = require('bcryptjs');
const config = require('../config');
const { query } = require('../db/pool');
const { requireAuth, requirePermission } = require('../middlewares/auth');

const DIR = path.join(path.resolve(config.storageDir), 'site');
const THUMBS = path.join(DIR, 'thumbs');
const MAX_SIZE = 100 * 1024 * 1024;
const MAX_FILES = 30;

// Formats acceptés : extension -> type MIME. Pas de SVG ni de HTML (scripts possibles sur le domaine du site).
const TYPES = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.tif': 'image/tiff', '.tiff': 'image/tiff',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text', '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation', '.rtf': 'application/rtf',
  '.zip': 'application/zip',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4',
};
// Affichés dans le navigateur ; les autres sont proposés au téléchargement
const INLINE = /^(image\/(jpeg|png|gif|webp|avif)|application\/pdf|video\/|audio\/|text\/plain)/;
const THUMBABLE = /^image\/(jpeg|png|gif|webp|avif|tiff)/;

const bad = (res, error) => res.status(400).json({ error });

async function ensureDirs() {
  await fs.mkdir(THUMBS, { recursive: true });
}

// Nom affiché : sans chemin ni caractères de contrôle, 200 caractères au plus
const cleanName = n => String(n || '').replace(/[\\/]/g, '-').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
// Dossier : un seul niveau, sans barre oblique
const cleanFolder = f => String(f || '').replace(/[\\/]/g, '-').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
// Nom lisible dans l'adresse publique
const slug = n => encodeURIComponent(cleanName(n).replace(/\s+/g, '-'));

function out(f) {
  return {
    id: f.id,
    name: f.name,
    folder: f.folder,
    mime: f.mime,
    size: Number(f.size),
    width: f.width,
    height: f.height,
    createdAt: f.created_at,
    deletedAt: f.deleted_at,
    uploadedBy: f.uploader || null,
    url: `/api/files/${f.id}/${slug(f.name)}`,
    thumbUrl: f.thumb ? `/api/files/${f.id}/thumb` : null,
  };
}

// Identifiant de fichier : entier positif, sinon introuvable
router.param('id', (req, res, next, id) => {
  if (!/^\d{1,9}$/.test(id)) return res.status(404).json({ error: 'introuvable' });
  next();
});

// ---------- Lecture publique ----------

// GET /api/files/:id/thumb : vignette d'une image
router.get('/:id/thumb', async (req, res) => {
  const { rows } = await query('SELECT thumb FROM site_files WHERE id = $1 AND deleted_at IS NULL', [Number(req.params.id)]);
  if (!rows[0] || !rows[0].thumb) return res.status(404).json({ error: 'introuvable' });
  res.set('Cache-Control', 'public, max-age=86400');
  res.type('image/webp');
  res.sendFile(path.join(THUMBS, rows[0].thumb), err => {
    if (err && !res.headersSent) res.status(404).json({ error: 'fichier_introuvable' });
  });
});

// GET /api/files/:id/:nom : le fichier (public, sauf s'il est à la corbeille)
router.get('/:id/:name', async (req, res) => {
  const { rows } = await query('SELECT * FROM site_files WHERE id = $1 AND deleted_at IS NULL', [Number(req.params.id)]);
  const f = rows[0];
  if (!f) return res.status(404).json({ error: 'introuvable' });
  const disposition = INLINE.test(f.mime) && req.query.download === undefined ? 'inline' : 'attachment';
  res.set({
    'Content-Type': f.mime,
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    'Cache-Control': 'public, max-age=3600',
  });
  res.sendFile(path.join(DIR, f.stored), { headers: { 'Content-Type': f.mime } }, err => {
    if (err && !res.headersSent) res.status(404).json({ error: 'fichier_introuvable' });
  });
});

// ---------- Gestion ----------
router.use(requireAuth, requirePermission('file:manage'));

// GET /api/files : fichiers (ou corbeille avec ?corbeille=1), dossiers et totaux
router.get('/', async (req, res) => {
  const trash = req.query.corbeille === '1';
  const { rows } = await query(
    `SELECT f.*, u.display_name AS uploader FROM site_files f LEFT JOIN users u ON u.id = f.uploaded_by
      WHERE ${trash ? 'f.deleted_at IS NOT NULL' : 'f.deleted_at IS NULL'}
      ORDER BY ${trash ? 'f.deleted_at DESC' : 'f.created_at DESC'}, f.id DESC`
  );
  const { rows: stats } = await query(
    `SELECT COUNT(*) FILTER (WHERE deleted_at IS NULL)::int AS count,
            COALESCE(SUM(size) FILTER (WHERE deleted_at IS NULL), 0)::bigint AS size,
            COUNT(*) FILTER (WHERE deleted_at IS NOT NULL)::int AS trash
       FROM site_files`
  );
  const { rows: folders } = await query(
    `SELECT folder, COUNT(*)::int AS count FROM site_files
      WHERE deleted_at IS NULL AND folder <> '' GROUP BY folder ORDER BY lower(folder)`
  );
  res.json({
    files: rows.map(out),
    folders,
    stats: { count: stats[0].count, size: Number(stats[0].size), trash: stats[0].trash },
    accept: Object.keys(TYPES),
    maxSize: MAX_SIZE,
  });
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => ensureDirs().then(() => cb(null, DIR), cb),
    filename: (req, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: MAX_SIZE, files: MAX_FILES },
  fileFilter: (req, file, cb) => cb(null, !!TYPES[path.extname(file.originalname).toLowerCase()]),
});

// POST /api/files  (multipart : champ « files », champ « folder » facultatif)
router.post('/',
  (req, res, next) => {
    upload.array('files', MAX_FILES)(req, res, err => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'fichier_trop_volumineux' });
      if (err.code === 'LIMIT_FILE_COUNT') return res.status(413).json({ error: 'trop_de_fichiers' });
      next(err);
    });
  },
  async (req, res) => {
    const files = req.files || [];
    if (!files.length) return bad(res, 'aucun_fichier_accepte');
    const folder = cleanFolder(req.body && req.body.folder);
    const created = [];
    for (const file of files) {
      const ext = path.extname(file.originalname).toLowerCase();
      const mime = TYPES[ext];
      // multer transmet le nom en latin1 : on le relit en UTF-8 pour les accents
      // (si le nom n'était pas en UTF-8, on le garde tel quel)
      const utf8 = Buffer.from(file.originalname, 'latin1').toString('utf8');
      const name = cleanName(utf8.includes('�') ? file.originalname : utf8) || `fichier${ext}`;
      let thumb = null;
      let width = null;
      let height = null;
      if (THUMBABLE.test(mime)) {
        try {
          const meta = await sharp(file.path).metadata();
          width = meta.width || null;
          height = meta.height || null;
          thumb = `${path.parse(file.filename).name}.webp`;
          await sharp(file.path).rotate().resize(480, 480, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 78 }).toFile(path.join(THUMBS, thumb));
        } catch {
          thumb = null; // image illisible : gardée comme simple fichier
        }
      }
      const { rows } = await query(
        `INSERT INTO site_files (name, folder, stored, thumb, mime, size, width, height, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [name, folder, file.filename, thumb, mime, file.size, width, height, req.user.id]
      );
      created.push(out(rows[0]));
    }
    res.status(201).json({ files: created, refused: Math.max(0, (Number(req.body && req.body.count) || 0) - files.length) });
  }
);

// PATCH /api/files/:id  { name?, folder? }
router.patch('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const body = req.body || {};
  const sets = [];
  const vals = [];
  if (body.name !== undefined) {
    const name = cleanName(body.name);
    if (!name) return bad(res, 'nom_invalide');
    vals.push(name); sets.push(`name = $${vals.length}`);
  }
  if (body.folder !== undefined) {
    vals.push(cleanFolder(body.folder)); sets.push(`folder = $${vals.length}`);
  }
  if (!sets.length) return bad(res, 'valeur_manquante');
  vals.push(id);
  const { rows } = await query(`UPDATE site_files SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`, vals);
  if (!rows[0]) return res.status(404).json({ error: 'introuvable' });
  res.json({ file: out(rows[0]) });
});

// POST /api/files/:id/corbeille et /restaurer : rien n'est effacé, le fichier est seulement masqué
router.post('/:id/corbeille', async (req, res) => {
  const { rowCount } = await query('UPDATE site_files SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL', [Number(req.params.id)]);
  if (!rowCount) return res.status(404).json({ error: 'introuvable' });
  res.json({ ok: true });
});
router.post('/:id/restaurer', async (req, res) => {
  const { rowCount } = await query('UPDATE site_files SET deleted_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL', [Number(req.params.id)]);
  if (!rowCount) return res.status(404).json({ error: 'introuvable' });
  res.json({ ok: true });
});

// DELETE /api/files/:id  { password } : suppression définitive, seulement depuis la corbeille
router.delete('/:id', async (req, res) => {
  const password = req.body ? req.body.password : undefined;
  if (typeof password !== 'string' || !password) return bad(res, 'mot_de_passe_requis');
  const { rows: me } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!me[0] || !(await bcrypt.compare(password, me[0].password_hash))) {
    return res.status(403).json({ error: 'mot_de_passe_incorrect' });
  }
  const { rows } = await query('SELECT * FROM site_files WHERE id = $1', [Number(req.params.id)]);
  const f = rows[0];
  if (!f) return res.status(404).json({ error: 'introuvable' });
  if (!f.deleted_at) return bad(res, 'pas_dans_la_corbeille');
  await query('DELETE FROM site_files WHERE id = $1', [f.id]);
  await fs.rm(path.join(DIR, f.stored), { force: true });
  if (f.thumb) await fs.rm(path.join(THUMBS, f.thumb), { force: true });
  res.json({ ok: true });
});

module.exports = router;
module.exports.ensureDirs = ensureDirs;
