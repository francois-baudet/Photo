// Galeries et dépôt de photos
const crypto = require('crypto');
const path = require('path');
const archiver = require('archiver');
const multer = require('multer');
const router = require('express').Router();
const { query } = require('../db/pool');
const { attachUser, openSection, requireAuth, requireManager } = require('../middlewares/auth');
const {
  VISIBILITIES, LISTED_GALLERY, isContributor, owns, canView, canUploadTo, canEditPhoto, isAnonymousFor,
  contestOf, contestFrozen, canOpenSection,
} = require('../services/access');
const photos = require('../services/photos');

// Qui peut déposer des photos dans une galerie classique (voir migration 009)
const UPLOAD_ACCESS = ['gestionnaires', 'membres'];
const MAX_FILE_SIZE = 200 * 1024 * 1024; // 200 Mo par fichier RAW
const MAX_FILES = 50;
const MAX_DOWNLOAD = 200; // fichiers par archive

async function loadGallery(id) {
  if (!Number.isInteger(id)) return null;
  const { rows } = await query('SELECT * FROM galleries WHERE id = $1', [id]);
  return rows[0] || null;
}

// Réservé aux rôles qui déposent et téléchargent (membres, administrateurs, webmasters)
function requireContributor(req, res, next) {
  if (!isContributor(req.user)) return res.status(403).json({ error: 'acces_refuse' });
  next();
}

// GET /api/galleries : galeries affichées pour la personne courante (anonyme = visiteur)
router.get('/', openSection('galeries'), async (req, res) => {
  const { rows } = await query(
    `SELECT g.id, g.title, g.visibility, g.kind, (SELECT COALESCE(json_agg(a.name ORDER BY a.name), '[]') FROM (SELECT DISTINCT u.display_name AS name
               FROM photos p JOIN users u ON u.id = p.owner_id WHERE p.gallery_id = g.id) a) AS authors,
            (SELECT COUNT(*)::int FROM photos p WHERE p.gallery_id = g.id) AS "photoCount",
            (SELECT COALESCE(array_agg(t.id ORDER BY t.created_at), '{}')
               FROM (SELECT p.id, p.created_at FROM photos p
                      WHERE p.gallery_id = g.id AND p.thumb_path IS NOT NULL
                      ORDER BY p.created_at LIMIT 4) t) AS "thumbIds"
       FROM galleries g
      WHERE ${LISTED_GALLERY}
      ORDER BY g.sort_order, g.created_at DESC`,
    [req.user.role]
  );
  res.json({ galleries: rows });
});

// POST /api/galleries  { title, visibility, uploadAccess? }
router.post('/', requireAuth, requireManager, async (req, res) => {
  const { title, visibility, uploadAccess = 'gestionnaires' } = req.body || {};
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) {
    return res.status(400).json({ error: 'titre_invalide' });
  }
  if (!VISIBILITIES.includes(visibility)) {
    return res.status(400).json({ error: 'visibilite_invalide' });
  }
  if (!UPLOAD_ACCESS.includes(uploadAccess)) {
    return res.status(400).json({ error: 'depot_invalide' });
  }
  // Nouvelle galerie : en bas de l'ordre d'affichage
  const { rows } = await query(
    `INSERT INTO galleries (title, visibility, upload_access, sort_order)
     VALUES ($1, $2, $3, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM galleries))
     RETURNING id, title, visibility, upload_access AS "uploadAccess"`,
    [title.trim(), visibility, uploadAccess]
  );
  res.status(201).json({ gallery: rows[0] });
});

// GET /api/galleries/:id : détail et photos (métadonnées selon les réglages)
router.get('/:id', attachUser, async (req, res) => {
  const gallery = await loadGallery(Number(req.params.id));
  if (!gallery || !(await canView(gallery, req.user))) {
    return res.status(404).json({ error: 'introuvable' });
  }
  if (!(await canOpenSection(gallery.kind === 'concours' ? 'concours' : 'galeries', req.user))) {
    return res.status(403).json({ error: 'rubrique_reservee' });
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
  // Juré d'un concours en cours : photos anonymes (pas de titre, d'auteur ni de métadonnées)
  const anonymous = await isAnonymousFor(gallery, req.user);
  const rankOf = new Map(rows.slice().sort((a, b) => a.id - b.id).map((r, i) => [r.id, i + 1]));
  const contest = await contestOf(gallery);
  const frozen = Boolean(contest) && contestFrozen(contest);
  const download = isContributor(req.user);

  res.json({
    gallery: {
      id: gallery.id,
      title: gallery.title,
      visibility: gallery.visibility,
      uploadAccess: gallery.upload_access,
      kind: gallery.kind,
      contestId: contest ? contest.id : null,
      canUpload: await canUploadTo(gallery, req.user),
      canDownload: download,
    },
    photos: rows.map(p => ({
      id: p.id,
      title: anonymous ? `Photo n°${rankOf.get(p.id)}` : p.title,
      ownerName: anonymous ? null : (p.ownerName || null),
      favorite: p.favorite,
      // Coup de cœur : seulement pour l'auteur de la photo
      canFavorite: owns(p, req.user),
      rawExt: p.rawExt || '',
      thumbUrl: p.hasPreview ? `/api/photos/${p.id}/thumb?v=${p.version}` : null,
      previewUrl: p.hasPreview ? `/api/photos/${p.id}/preview?v=${p.version}` : null,
      // Pleine qualité : tous sauf les visiteurs
      fullUrl: p.hasPreview && req.user.role !== 'visiteur' ? `/api/photos/${p.id}/full?v=${p.version}` : null,
      // Lien RAW (fichier joint, ou fichier principal s'il s'agit d'un RAW) : auteur et gestionnaires
      rawUrl: download && canEditPhoto(p, req.user) && (p.hasAttachedRaw || photos.isRawFile(`photo${p.rawExt || ''}`)) ? `/api/photos/${p.id}/raw` : null,
      canRotate: canEditPhoto(p, req.user),
      canRename: canEditPhoto(p, req.user),
      // Concours terminé : ses photos et leurs notes ne bougent plus
      canDelete: canEditPhoto(p, req.user) && !frozen,
      metadata: anonymous ? {} : photos.displayMetadata(p.data || {}, fields),
    })),
  });
});

// ---------- Téléchargement des fichiers RAW ----------
// GET /api/galleries/:id/download?ids=1,2,3 : archive ZIP des fichiers sélectionnés.
// Réservé aux membres, administrateurs et webmasters. Pour un juré, les noms de fichiers restent anonymes.
const safeName = s => String(s).replace(/[\\/:*?"<>|\x00-\x1f]/g, '').trim() || 'fichier';

router.get('/:id/download', requireAuth, requireContributor, async (req, res) => {
  const gallery = await loadGallery(Number(req.params.id));
  if (!gallery || !(await canView(gallery, req.user))) return res.status(404).json({ error: 'introuvable' });

  const ids = String(req.query.ids || '').split(',').filter(Boolean).map(Number);
  if (!ids.length || ids.length > MAX_DOWNLOAD || !ids.every(Number.isInteger)) {
    return res.status(400).json({ error: 'selection_invalide' });
  }
  const anonymous = await isAnonymousFor(gallery, req.user);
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
    const title = (!anonymous && p.title) || `photo-${p.id}`;
    const base = safeName(!anonymous && p.author ? `${title}_${p.author}` : title);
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
  requireContributor,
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
module.exports.loadGallery = loadGallery;
