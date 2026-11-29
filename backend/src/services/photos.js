// Import des photos : fichier RAW ou JPEG sur disque, métadonnées (exiftool),
// aperçu 1200 px et miniature 300 px (sharp).
const fs = require('fs/promises');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const sharp = require('sharp');
const config = require('../config');
const { query } = require('../db/pool');

const execFileP = promisify(execFile);

// Racine du stockage : tout chemin en base est relatif à cette racine
const ROOT = path.resolve(config.storageDir);
const PREVIEW_WIDTH = 1200;
const THUMB_WIDTH = 300;

// Formats d'image des photos : JPEG, PNG, TIFF (utilisables dans toutes les galeries)
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.tif', '.tiff']);
// Formats RAW (uniquement joints à une photo dans une galerie de concours) : marques courantes + DNG
const RAW_EXTENSIONS = new Set([
  '.nef', '.nrw',           // Nikon
  '.cr2', '.cr3', '.crw',   // Canon
  '.arw', '.sr2', '.srf',   // Sony
  '.raf',                   // Fujifilm
  '.dng',                   // Adobe / DxO
  '.orf', '.rw2', '.pef',   // Olympus, Panasonic, Pentax
]);
const JPEG_EXTENSIONS = new Set(['.jpg', '.jpeg']);

class PhotoError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

async function ensureStorage() {
  for (const dir of ['raw', 'previews', 'thumbs']) {
    await fs.mkdir(path.join(ROOT, dir), { recursive: true });
  }
}

function absolutePath(relative) {
  return path.join(ROOT, relative);
}

// RAW : format RAW reconnu
function isRawFile(filename) {
  return RAW_EXTENSIONS.has(path.extname(filename).toLowerCase());
}

// Image de photo : JPEG, PNG ou TIFF
function isImageFile(filename) {
  return IMAGE_EXTENSIONS.has(path.extname(filename).toLowerCase());
}

// Métadonnées complètes lues par exiftool (toutes marques, RAW et DNG inclus)
async function readMetadata(file) {
  try {
    const { stdout } = await execFileP(
      'exiftool', ['-j', '-s', '-api', 'largefilesupport=1', file],
      { maxBuffer: 20 * 1024 * 1024 }
    );
    const [meta] = JSON.parse(stdout);
    delete meta.SourceFile;
    return meta || {};
  } catch {
    return {};
  }
}

// JPEG embarqué dans le RAW : la première balise disponible de la liste (la plus grande en général)
async function extractEmbeddedJpeg(file, tags = ['-PreviewImage', '-JpgFromRaw', '-ThumbnailImage']) {
  for (const tag of tags) {
    try {
      const { stdout } = await execFileP('exiftool', ['-b', tag, file], {
        encoding: 'buffer',
        maxBuffer: 100 * 1024 * 1024,
      });
      if (stdout && stdout.length > 10 * 1024) return stdout;
    } catch {
      // balise absente : on essaie la suivante
    }
  }
  return null;
}

// Valeurs prêtes à afficher pour les champs choisis dans le dashboard admin
const DISPLAY_FIELDS = {
  camera: m => [m.Make, m.Model].filter(Boolean).join(' ') || null,
  lens: m => m.LensModel || m.Lens || null,
  iso: m => m.ISO ?? null,
  aperture: m => (m.FNumber ? `f/${m.FNumber}` : null),
  shutter: m => m.ExposureTime ?? null,
  focal_length: m => m.FocalLength ?? null,
  date: m => m.DateTimeOriginal || m.CreateDate || null,
};

function displayMetadata(meta, fields) {
  const out = {};
  for (const field of fields) {
    if (DISPLAY_FIELDS[field]) out[field] = DISPLAY_FIELDS[field](meta);
  }
  return out;
}

// Importe une photo JPEG déjà écrite par multer dans storage/raw.
// rawFile (optionnel) : le RAW joint à cette photo, dans une galerie de concours.
async function importPhoto({ galleryId, ownerId, file, rawFile = null }) {
  if (!isImageFile(file.originalname)) {
    await fs.rm(file.path, { force: true });
    throw new PhotoError('format_non_accepte');
  }

  const title = path.parse(file.originalname).name;
  const rawRelative = path.relative(ROOT, file.path);
  const attachedRelative = rawFile ? path.relative(ROOT, rawFile.path) : null;
  const meta = await readMetadata(file.path);

  const source = await fs.readFile(file.path);

  const { rows } = await query(
    `INSERT INTO photos (gallery_id, owner_id, title, raw_path, attached_raw_path)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [galleryId, ownerId, title, rawRelative, attachedRelative]
  );
  const photoId = rows[0].id;

  await query(
    `INSERT INTO photo_metadata (photo_id, data) VALUES ($1, $2)`,
    [photoId, JSON.stringify(meta)]
  );

  if (source) {
    const previewRelative = `previews/${photoId}.jpg`;
    const thumbRelative = `thumbs/${photoId}.jpg`;
    await sharp(source).rotate()
      .resize({ width: PREVIEW_WIDTH, height: PREVIEW_WIDTH, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toFile(absolutePath(previewRelative));
    await sharp(source).rotate()
      .resize({ width: THUMB_WIDTH, height: THUMB_WIDTH, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toFile(absolutePath(thumbRelative));
    await query(
      'UPDATE photos SET preview_path = $1, thumb_path = $2 WHERE id = $3',
      [previewRelative, thumbRelative, photoId]
    );
  }

  return { id: photoId, title, hasPreview: Boolean(source) };
}

// Métadonnées affichées, selon les réglages du dashboard admin
async function visibleFields() {
  const { rows } = await query("SELECT value FROM settings WHERE key = 'metadata_fields'");
  return rows[0] ? rows[0].value : [];
}

// Image en pleine qualité d'une photo (chemin absolu) :
//  - JPEG : le fichier d'origine, tel quel ;
//  - RAW  : le JPEG complet embarqué dans le fichier, extrait à la première demande puis conservé.
// Renvoie null si aucune image n'est disponible.
async function fullImagePath(photo) {
  if (isImageFile(photo.raw_path)) return absolutePath(photo.raw_path);
  if (photo.full_path) {
    const existing = absolutePath(photo.full_path);
    if (await fs.access(existing).then(() => true, () => false)) return existing;
  }
  const data = await extractEmbeddedJpeg(absolutePath(photo.raw_path), ['-JpgFromRaw', '-PreviewImage']);
  if (!data) return null;
  const relative = `full/${photo.id}.jpg`;
  await fs.mkdir(absolutePath('full'), { recursive: true });
  await fs.writeFile(absolutePath(relative), data);
  await query('UPDATE photos SET full_path = $1 WHERE id = $2', [relative, photo.id]);
  return absolutePath(relative);
}

// Image pleine qualité tournée d'un angle (multiple de 90), réencodée en JPEG de haute qualité
function renderRotated(file, angle) {
  return sharp(file).rotate(angle).jpeg({ quality: 95 }).toBuffer();
}

// Supprime les fichiers (chemins relatifs à la racine du stockage) ; ignore ceux qui n'existent plus
async function deleteFiles(relativePaths) {
  for (const rel of relativePaths.filter(Boolean)) {
    await fs.rm(absolutePath(rel), { force: true }).catch(() => {});
  }
}

// Fait pivoter l'aperçu et la miniature stockés (le RAW d'origine n'est pas modifié)
async function rotateFiles(relativePaths, angle) {
  for (const rel of relativePaths.filter(Boolean)) {
    const file = absolutePath(rel);
    const buffer = await sharp(file).rotate(angle).toBuffer();
    await fs.writeFile(file, buffer);
  }
}

module.exports = {
  PhotoError,
  isRawFile,
  isImageFile,
  deleteFiles,
  rotateFiles,
  ROOT,
  ensureStorage,
  absolutePath,
  importPhoto,
  displayMetadata,
  visibleFields,
  fullImagePath,
  renderRotated,
};
