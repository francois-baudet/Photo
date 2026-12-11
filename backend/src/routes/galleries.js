// Galeries et dépôt de photos
const crypto = require('crypto');
const path = require('path');
const archiver = require('archiver');
const multer = require('multer');
const router = require('express').Router();
const { query } = require('../db/pool');
const { attachUser, requireAuth, requirePermission, hasPermission } = require('../middlewares/auth');
const photos = require('../services/photos');

const VISIBILITIES = ['public', 'membres', 'admin'];
// « personne » : galerie masquée de tous (voir migration 015)
const GALLERY_VISIBILITIES = [...VISIBILITIES, 'personne'];
// Qui peut déposer des photos dans une galerie classique (voir migration 009)
const UPLOAD_ACCESS = ['proprietaire', 'membres'];
const MAX_FILE_SIZE = 200 * 1024 * 1024; // 200 Mo par fichier RAW
const MAX_FILES = 50;
const MAX_DOWNLOAD = 200; // fichiers par archive

// Vérifie qu'un rôle (par son nom) voit un niveau de visibilité
async function roleSees(visibility, roleName) {
  // Administrateurs et webmasters ont tous les droits sur le site
  if (roleName === 'admin' || roleName === 'webmaster') return true;
  const { rows } = await query(
    `SELECT 1 FROM visibility_access va JOIN roles r ON r.id = va.role_id
      WHERE va.visibility = $1 AND r.name = $2`,
    [visibility, roleName]
  );
  return rows.length > 0;
}

// Le propriétaire voit toujours sa galerie ; les autres selon la visibilité de leur rôle
async function canView(gallery, user) {
  if (user.id !== null && gallery.owner_id === user.id) return true;
  return roleSees(gallery.visibility, user.role);
}

// Écriture : propriétaire de la galerie, ou gestionnaire des utilisateurs
function canEdit(gallery, user) {
  return gallery.owner_id === user.id || hasPermission(user, 'user:manage');
}

async function loadGallery(id) {
  if (!Number.isInteger(id)) return null;
  const { rows } = await query('SELECT * FROM galleries WHERE id = $1', [id]);
  return rows[0] || null;
}

// Dépôt : propriétaire ou gestionnaire ; pour une galerie classique ouverte aux membres, tout
// utilisateur qui la voit et a le droit de dépôt ; pour une galerie de concours, les membres invités
// tant que le concours n'est pas clos.
async function canUploadTo(gallery, user) {
  if (canEdit(gallery, user)) return true;
  if (user.id === null) return false;
  if (gallery.kind === 'classique') {
    return gallery.upload_access === 'membres'
      && hasPermission(user, 'photo:upload')
      && await canView(gallery, user);
  }
  if (gallery.kind !== 'concours') return false;
  const { rows } = await query(
    `SELECT c.status,
            EXISTS (SELECT 1 FROM contest_members m WHERE m.contest_id = c.id AND m.user_id = $2) AS member
       FROM contests c WHERE c.gallery_id = $1`,
    [gallery.id, user.id]
  );
  return Boolean(rows[0] && rows[0].member && !['clos', 'archive', 'pause'].includes(rows[0].status));
}

// GET /api/galleries : galeries visibles pour le rôle courant (anonyme = visiteur)
router.get('/', attachUser, async (req, res) => {
  const { rows } = await query(
    `SELECT g.id, g.title, g.visibility, g.kind, COALESCE(u.display_name, 'Club') AS author,
            c.id AS "contestId",
            (SELECT COUNT(*)::int FROM photos p WHERE p.gallery_id = g.id) AS "photoCount",
            (SELECT COALESCE(array_agg(t.id ORDER BY t.created_at), '{}')
               FROM (SELECT p.id, p.created_at FROM photos p
                      WHERE p.gallery_id = g.id AND p.thumb_path IS NOT NULL
                      ORDER BY p.created_at LIMIT 4) t) AS "thumbIds"
       FROM galleries g
       LEFT JOIN users u ON u.id = g.owner_id
       LEFT JOIN contests c ON c.gallery_id = g.id
       JOIN visibility_access va ON va.visibility = g.visibility
       JOIN roles r ON r.id = va.role_id AND r.name = $1
      WHERE g.kind = 'classique'
      ORDER BY g.sort_order, g.created_at DESC`,
    [req.user.role]
  );
  res.json({ galleries: rows });
});

// POST /api/galleries  { title, visibility, uploadAccess? }
router.post('/', requireAuth, requirePermission('gallery:create'), async (req, res) => {
  // club : galerie du club (sans propriétaire membre), réservée aux gestionnaires de galeries
  const { title, visibility, uploadAccess = 'proprietaire', club = false } = req.body || {};
  if (club && !hasPermission(req.user, 'gallery:manage')) {
    return res.status(403).json({ error: 'acces_refuse' });
  }
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) {
    return res.status(400).json({ error: 'titre_invalide' });
  }
  if (!GALLERY_VISIBILITIES.includes(visibility)) {
    return res.status(400).json({ error: 'visibilite_invalide' });
  }
  if (!UPLOAD_ACCESS.includes(uploadAccess)) {
    return res.status(400).json({ error: 'depot_invalide' });
  }
  // Nouvelle galerie : en bas de l'ordre d'affichage
  const { rows } = await query(
    `INSERT INTO galleries (title, owner_id, visibility, upload_access, sort_order)
     VALUES ($1, $2, $3, $4, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM galleries))
     RETURNING id, title, visibility, upload_access AS "uploadAccess"`,
    [title.trim(), club ? null : req.user.id, visibility, uploadAccess]
  );
  res.status(201).json({ gallery: rows[0] });
});

// GET /api/galleries/:id : détail et photos (métadonnées selon les réglages)
router.get('/:id', attachUser, async (req, res) => {
  const gallery = await loadGallery(Number(req.params.id));
  if (!gallery || !(await canView(gallery, req.user))) {
    return res.status(404).json({ error: 'introuvable' });
  }

  const fields = await photos.visibleFields();
  const { rows } = await query(
    `SELECT p.id, p.title, p.owner_id, p.version, p.favorite, p.preview_path IS NOT NULL AS "hasPreview", m.data,
            p.attached_raw_path IS NOT NULL AS "hasAttachedRaw",
            substring(p.raw_path from '[.][^.]*$') AS "rawExt",
            (SELECT u.display_name FROM users u WHERE u.id = p.owner_id) AS "ownerName"
       FROM photos p LEFT JOIN photo_metadata m ON m.photo_id = p.id
      WHERE p.gallery_id = $1
      ORDER BY p.created_at`,
    [gallery.id]
  );
  // Juré d'un concours : photos anonymes (pas de titre, d'auteur ni de métadonnées)
  const juror = gallery.kind === 'concours' && req.user.id !== null
    && (await query('SELECT 1 FROM contests c JOIN contest_jurors j ON j.contest_id = c.id WHERE c.gallery_id = $1 AND j.user_id = $2', [gallery.id, req.user.id])).rows.length > 0;
  const rankOf = new Map(rows.slice().sort((a, b) => a.id - b.id).map((r, i) => [r.id, i + 1]));
  const editable = canEdit(gallery, req.user);
  const uploadable = await canUploadTo(gallery, req.user);
  const { rows: contest } = await query('SELECT id FROM contests WHERE gallery_id = $1', [gallery.id]);

  res.json({
    gallery: {
      id: gallery.id,
      title: gallery.title,
      visibility: gallery.visibility,
      uploadAccess: gallery.upload_access,
      kind: gallery.kind,
      contestId: contest[0] && gallery.kind === 'concours' ? contest[0].id : null,
      canEdit: editable,
      canUpload: uploadable && hasPermission(req.user, 'photo:upload'),
      canDownload: req.user.id !== null && hasPermission(req.user, 'photo:download'),
    },
    photos: rows.map(p => ({
      id: p.id,
      title: juror ? `Photo n°${rankOf.get(p.id)}` : p.title,
      ownerName: juror ? null : (p.ownerName || null),
      favorite: p.favorite,
      // Coup de cœur : seulement pour l'auteur de la photo
      canFavorite: req.user.id !== null && p.owner_id === req.user.id,
      rawExt: p.rawExt || '',
      thumbUrl: p.hasPreview ? `/api/photos/${p.id}/thumb?v=${p.version}` : null,
      previewUrl: p.hasPreview ? `/api/photos/${p.id}/preview?v=${p.version}` : null,
      // Pleine qualité : tous sauf les visiteurs
      fullUrl: p.hasPreview && req.user.role !== 'visiteur' ? `/api/photos/${p.id}/full?v=${p.version}` : null,
      // Lien RAW : fichier joint, ou fichier principal s'il s'agit d'un RAW
      rawUrl: editable && (p.hasAttachedRaw || photos.isRawFile(`photo${p.rawExt || ''}`)) ? `/api/photos/${p.id}/raw` : null,
      canRotate: req.user.id !== null && (p.owner_id === req.user.id || hasPermission(req.user, 'user:manage')),
      canRename: req.user.id !== null && (p.owner_id === req.user.id || hasPermission(req.user, 'user:manage')),
      canDelete: req.user.id !== null && (p.owner_id === req.user.id || hasPermission(req.user, 'user:manage')),
      metadata: juror ? {} : photos.displayMetadata(p.data || {}, fields),
    })),
  });
});

// PATCH /api/galleries/:id  { title?, visibility?, uploadAccess? }
router.patch('/:id', requireAuth, async (req, res) => {
  const gallery = await loadGallery(Number(req.params.id));
  if (!gallery) return res.status(404).json({ error: 'introuvable' });
  if (!canEdit(gallery, req.user)) return res.status(403).json({ error: 'acces_refuse' });

  const { title, visibility, uploadAccess } = req.body || {};
  if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.trim().length > 120)) {
    return res.status(400).json({ error: 'titre_invalide' });
  }
  if (visibility !== undefined && !GALLERY_VISIBILITIES.includes(visibility)) {
    return res.status(400).json({ error: 'visibilite_invalide' });
  }
  if (uploadAccess !== undefined && !UPLOAD_ACCESS.includes(uploadAccess)) {
    return res.status(400).json({ error: 'depot_invalide' });
  }
  await query(
    `UPDATE galleries SET title = COALESCE($1, title), visibility = COALESCE($2, visibility),
            upload_access = COALESCE($3, upload_access)
      WHERE id = $4`,
    [title ? title.trim() : null, visibility || null, uploadAccess || null, gallery.id]
  );
  res.json({ ok: true });
});

// DELETE /api/galleries/:id : supprimer une galerie et ses photos (propriétaire ou gestionnaire)
// Une galerie de concours supprime aussi le concours et ses notes.
router.delete('/:id', requireAuth, async (req, res) => {
  const gallery = await loadGallery(Number(req.params.id));
  if (!gallery) return res.status(404).json({ error: 'introuvable' });
  if (!canEdit(gallery, req.user)) return res.status(403).json({ error: 'acces_refuse' });

  const { rows: files } = await query(
    'SELECT raw_path, preview_path, thumb_path, full_path FROM photos WHERE gallery_id = $1',
    [gallery.id]
  );
  await query('DELETE FROM galleries WHERE id = $1', [gallery.id]);
  await photos.deleteFiles(files.flatMap(f => [f.raw_path, f.preview_path, f.thumb_path, f.full_path]));
  res.json({ ok: true });
});

// ---------- Téléchargement des fichiers RAW ----------
// GET /api/galleries/:id/download?ids=1,2,3 : archive ZIP des fichiers sélectionnés.
// Réservé aux utilisateurs ayant la permission photo:download (membres et administrateurs par défaut).
const safeName = s => String(s).replace(/[\\/:*?"<>|\x00-\x1f]/g, '').trim() || 'fichier';

router.get('/:id/download', requireAuth, requirePermission('photo:download'), async (req, res) => {
  const gallery = await loadGallery(Number(req.params.id));
  if (!gallery || !(await canView(gallery, req.user))) return res.status(404).json({ error: 'introuvable' });

  const ids = String(req.query.ids || '').split(',').filter(Boolean).map(Number);
  if (!ids.length || ids.length > MAX_DOWNLOAD || !ids.every(Number.isInteger)) {
    return res.status(400).json({ error: 'selection_invalide' });
  }
  const { rows } = await query(
    `SELECT p.id, p.title, COALESCE(p.attached_raw_path, p.raw_path) AS raw_path, u.display_name AS author FROM photos p
       LEFT JOIN users u ON u.id = p.owner_id
      WHERE p.gallery_id = $1 AND p.id = ANY($2::int[])
      ORDER BY p.id`,
    [gallery.id, ids]
  );
  if (!rows.length) return res.status(404).json({ error: 'introuvable' });

  res.set('Cache-Control', 'private, no-store');
  res.attachment(`${safeName(gallery.title)}.zip`);
  const archive = archiver('zip', { store: true }); // les RAW sont déjà compressés
  archive.on('warning', err => console.error(err));
  archive.on('error', err => {
    console.error(err);
    res.destroy(err);
  });
  archive.pipe(res);

  // Noms dans l'archive : titre de la photo_auteur + extension du fichier, sans doublon
  const used = new Set();
  for (const p of rows) {
    const ext = path.extname(p.raw_path);
    const title = p.title || `photo-${p.id}`;
    const base = safeName(p.author ? `${title}_${p.author}` : title);
    let name = `${base}${ext}`;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})${ext}`;
    used.add(name.toLowerCase());
    archive.file(photos.absolutePath(p.raw_path), { name });
  }
  archive.finalize();
});

// ---------- Dépôt de photos ----------
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, path.join(photos.ROOT, 'raw')),
    filename: (req, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: MAX_FILE_SIZE, files: MAX_FILES },
});

// POST /api/galleries/:id/photos  (multipart, champ « files », RAW ou JPEG)
router.post(
  '/:id/photos',
  requireAuth,
  requirePermission('photo:upload'),
  async (req, res, next) => {
    const gallery = await loadGallery(Number(req.params.id));
    if (!gallery) return res.status(404).json({ error: 'introuvable' });
    if (!(await canUploadTo(gallery, req.user))) return res.status(403).json({ error: 'acces_refuse' });
    req.gallery = gallery;
    next();
  },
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
    if (!files.length) return res.status(400).json({ error: 'aucun_fichier' });

    // Galerie classique : JPEG seulement. Galerie de concours : chaque photo est un JPEG, et un RAW
    // n'est accepté que joint à un JPEG de même nom envoyé dans le même lot.
    const isContest = req.gallery.kind === 'concours';
    const stem = f => path.parse(f.originalname).name.toLowerCase();
    const jpegs = files.filter(f => !photos.isRawFile(f.originalname));
    const raws = files.filter(f => photos.isRawFile(f.originalname));
    const rawFor = new Map(); // nom du JPEG (minuscules) -> RAW joint
    const imported = [];
    const rejected = [];
    for (const raw of raws) {
      if (!isContest) {
        rejected.push({ name: raw.originalname, error: 'raw_interdit' });
        continue;
      }
      const key = stem(raw);
      if (rawFor.has(key) || !jpegs.some(j => stem(j) === key)) {
        rejected.push({ name: raw.originalname, error: 'raw_sans_jpeg' });
        continue;
      }
      rawFor.set(key, raw);
    }
    // Nombre maximum de photos par participant (concours, option) : photos déjà déposées + celles de cet envoi
    const { rows: contestRows } = await query('SELECT max_photos FROM contests WHERE gallery_id = $1', [req.gallery.id]);
    const limit = isContest && contestRows[0] ? contestRows[0].max_photos : null;
    const ownCount = limit
      ? (await query('SELECT COUNT(*)::int AS n FROM photos WHERE gallery_id = $1 AND owner_id = $2', [req.gallery.id, req.user.id])).rows[0].n
      : 0;
    const left = () => (limit ? limit - ownCount - imported.length : Infinity);
    for (const file of jpegs) {
      const key = stem(file);
      const rawFile = rawFor.get(key) || null;
      rawFor.delete(key); // un seul RAW par JPEG
      if (left() <= 0) {
        rejected.push({ name: file.originalname, error: 'quota_atteint' });
        if (rawFile) rejected.push({ name: rawFile.originalname, error: 'quota_atteint' });
        continue;
      }
      try {
        imported.push(await photos.importPhoto({
          galleryId: req.gallery.id,
          ownerId: req.user.id,
          file,
          rawFile,
        }));
      } catch (err) {
        if (err instanceof photos.PhotoError) {
          rejected.push({ name: file.originalname, error: err.code });
        } else {
          console.error(err);
          rejected.push({ name: file.originalname, error: 'traitement_echoue' });
        }
        if (rawFile) rejected.push({ name: rawFile.originalname, error: 'traitement_echoue' });
      }
    }
    res.status(201).json({ imported, rejected });
  }
);

module.exports = router;
module.exports.canView = canView;
module.exports.loadGallery = loadGallery;
