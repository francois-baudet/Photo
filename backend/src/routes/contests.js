// Concours : une galerie de type « concours » + règles de notation.
// Règles :
//  - les jurés sont désignés dans chaque concours, quel que soit leur rôle sur le site ;
//  - les membres invités déposent leurs photos dans la galerie du concours ;
//  - chaque photo reçoit une note de 0 à 20 de chaque juré (les membres invités ne notent pas) ;
//  - visibilité des notes, nombre maximum de photos par participant et dates d'ouverture et de clôture
//    automatiques sont des options du concours (toutes facultatives) ;
//  - un classement par le jury (moyennes).
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { query, withTransaction } = require('../db/pool');
const { openSection, requireAuth, requireManager } = require('../middlewares/auth');
const { contestAccess, contestFrozen: isFrozen, isContributor, isManager } = require('../services/access');
const photos = require('../services/photos');

const NOTES_VISIBILITY = ['pendant', 'fin'];
// Transitions de statut autorisées (le concours archivé peut revenir à clos)
const TRANSITIONS = {
  brouillon: ['ouvert'],
  ouvert: ['pause', 'clos'],
  pause: ['ouvert', 'clos'],
  clos: ['ouvert', 'archive'],
  archive: [], // archivage définitif : aucun retour possible
};

const bad = (res, error) => res.status(400).json({ error });

// Date optionnelle : null si absente, undefined si invalide
const isoOrNull = v => {
  if (v === undefined || v === null || v === '') return null;
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
};
// Nombre maximum de photos par participant : null (illimité) ou entier de 1 à 1000 ; undefined si invalide
const quotaOrNull = v => {
  if (v === undefined || v === null || v === '') return null;
  return Number.isInteger(v) && v >= 1 && v <= 1000 ? v : undefined;
};

// Ouverture et clôture automatiques (options).
async function applySchedules() {
  await query(
    `UPDATE contests c SET status = 'ouvert'
      WHERE c.status = 'brouillon' AND c.opens_at IS NOT NULL AND c.opens_at <= now()`
  );
  await query(
    `UPDATE contests SET status = 'clos'
      WHERE status = 'ouvert' AND closes_at IS NOT NULL AND closes_at <= now()`
  );
}

// Membres invités : rôles membre et admin. Participants : comptes actifs uniquement.
const MEMBER_ROLES = ['membre', 'admin'];
async function invalidParticipants(memberIds, jurorIds, { checkMembers = true, checkJurors = true } = {}) {
  const ids = [...new Set([...(checkMembers ? memberIds : []), ...(checkJurors ? jurorIds : [])])];
  if (!ids.length) return null;
  const { rows } = await query(
    `SELECT u.id, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.active AND r.name <> 'webmaster' AND u.id = ANY($1::int[])`,
    [ids]
  );
  const known = new Map(rows.map(r => [r.id, r.role]));
  if (ids.some(id => !known.has(id))) return 'participant_inconnu';
  if (checkMembers && memberIds.some(id => !MEMBER_ROLES.includes(known.get(id)))) return 'membre_invalide';
  return null;
}
const idList = value => Array.isArray(value) && value.every(Number.isInteger);

async function loadContest(id) {
  if (!Number.isInteger(id)) return null;
  const { rows } = await query('SELECT * FROM contests WHERE id = $1', [id]);
  return rows[0] || null;
}

// Les notes sont visibles pendant le concours si l'option le prévoit, sinon à la clôture.
// La règle vaut pour tout le monde, gestionnaires compris : moyennes et classements restent masqués
// tant que le concours n'est pas clos (réglage « à la fin du concours »).
function notesVisible(contest) {
  return contest.notes_visibility === 'pendant' || isFrozen(contest);
}

// Photos de la galerie du concours, avec moyennes (uniquement si les notes sont visibles)
async function contestPhotos(contest, user) {
  const { rows } = await query(
    `SELECT p.id, p.title, p.owner_id AS "ownerId", u.display_name AS author,
            p.thumb_path IS NOT NULL AS "hasThumb",
            p.version, p.preview_path IS NOT NULL AS "hasPreview",
            (SELECT ROUND(AVG(s.value), 1) FROM scores s
              WHERE s.photo_id = p.id AND s.scorer_kind = 'jury')::float AS "juryAvg",
            (SELECT s.value::float FROM scores s
              WHERE s.photo_id = p.id AND s.scorer_id = $2) AS "myScore",
            (SELECT json_object_agg(s.scorer_id::text, s.value::float) FROM scores s
              WHERE s.photo_id = p.id AND s.scorer_kind = 'jury') AS "jurorScores"
       FROM photos p
       JOIN users u ON u.id = p.owner_id
      WHERE p.gallery_id = $1
      ORDER BY p.id`,
    [contest.gallery_id, user.id]
  );
  const visible = notesVisible(contest);
  // Juré d'un concours en cours : photos anonymes (pas de titre ni d'auteur), pas de moyenne, seulement sa note
  const { anonymous, detailed } = await contestAccess(contest, user);
  return rows.map((p, idx) => ({
    id: p.id,
    title: anonymous ? `Photo n°${idx + 1}` : p.title,
    author: anonymous ? null : p.author,
    ownerId: anonymous ? null : p.ownerId,
    thumbUrl: p.hasThumb ? `/api/photos/${p.id}/thumb?v=${p.version}` : null,
    previewUrl: p.hasPreview ? `/api/photos/${p.id}/preview?v=${p.version}` : null,
    fullUrl: p.hasPreview && user.role !== 'visiteur' ? `/api/photos/${p.id}/full?v=${p.version}` : null,
    myScore: p.myScore,
    // Notes par juré : toutes si les notes sont visibles, sinon seulement la mienne (si je suis juré)
    jurorScores: anonymous || !visible ? (p.myScore != null ? { [user.id]: p.myScore } : {}) : (detailed && p.jurorScores) || {},
    juryAvg: visible && !anonymous ? p.juryAvg : null,
  }));
}

// GET /api/contests : concours que la personne peut ouvrir (mêmes règles que contestAccess)
router.get('/', openSection('concours'), async (req, res) => {
  await applySchedules();
  const { rows } = await query(
    `SELECT c.id, c.title, c.status, c.gallery_id AS "galleryId",
            EXISTS (SELECT 1 FROM contest_jurors j WHERE j.contest_id = c.id AND j.user_id = $1) AS juror,
            EXISTS (SELECT 1 FROM contest_members m WHERE m.contest_id = c.id AND m.user_id = $1) AS member
       FROM contests c
       JOIN galleries g ON g.id = c.gallery_id AND g.kind = 'concours'
      WHERE c.status <> 'archive'
        AND ($2
          OR (c.status <> 'brouillon' AND (
                EXISTS (SELECT 1 FROM contest_jurors j WHERE j.contest_id = c.id AND j.user_id = $1)
             OR EXISTS (SELECT 1 FROM contest_members m WHERE m.contest_id = c.id AND m.user_id = $1)))
          OR (c.status = 'clos' AND ($3 OR EXISTS (SELECT 1 FROM pages WHERE system = 'concours' AND visibility = 'public'))))
      ORDER BY c.sort_order, c.id DESC`,
    [req.user.id, isManager(req.user), isContributor(req.user)]
  );
  res.json({ contests: rows });
});

// POST /api/contests  { title, notesVisibility, maxPhotos, opensAt, closesAt, memberIds, jurorIds }
// Crée la galerie de type « concours » et le concours associé.
router.post('/', requireAuth, requireManager, async (req, res) => {
  const { title, notesVisibility, maxPhotos, opensAt, closesAt, memberIds = [], jurorIds = [] } = req.body || {};
  const opens = isoOrNull(opensAt);
  const closes = isoOrNull(closesAt);
  if (opens === undefined || closes === undefined) return bad(res, 'date_invalide');
  if (opens && closes && opens >= closes) return bad(res, 'dates_ordre_invalide');
  const quota = quotaOrNull(maxPhotos);
  if (quota === undefined) return bad(res, 'quota_invalide');
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) return bad(res, 'titre_invalide');
  if (notesVisibility !== undefined && !NOTES_VISIBILITY.includes(notesVisibility)) return bad(res, 'visibilite_notes_invalide');
  if (!idList(memberIds) || !idList(jurorIds)) return bad(res, 'participants_invalides');
  const invalid = await invalidParticipants(memberIds, jurorIds);
  if (invalid) return bad(res, invalid);

  try {
    const id = await withTransaction(async client => {
      const { rows: g } = await client.query(
        `INSERT INTO galleries (title, visibility, kind)
         VALUES ($1, 'prive', 'concours') RETURNING id`,
        [title.trim()]
      );
      const { rows } = await client.query(
        `INSERT INTO contests (title, jury_count, notes_visibility, created_by, gallery_id, max_photos, opens_at, closes_at, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM contests)) RETURNING id`,
        [title.trim(), null, notesVisibility || 'fin', req.user.id, g[0].id, quota, opens, closes]
      );
      const contestId = rows[0].id;
      for (const userId of memberIds) {
        await client.query(
          'INSERT INTO contest_members (contest_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [contestId, userId]
        );
      }
      for (const userId of jurorIds) {
        await client.query(
          'INSERT INTO contest_jurors (contest_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [contestId, userId]
        );
      }
      return contestId;
    });
    res.status(201).json({ id });
  } catch (err) {
    if (err.code === '23503') return bad(res, 'participant_inconnu');
    throw err;
  }
});

// GET /api/contests/people : utilisateurs actifs, pour composer un concours
router.get('/people', requireAuth, requireManager, async (req, res) => {
  const { rows } = await query(
    `SELECT u.id, u.display_name AS "displayName", r.name AS role
       FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.active AND r.name <> 'webmaster' ORDER BY u.display_name`
  );
  res.json({ users: rows });
});

// GET /api/contests/:id : détail, photos (dans la galerie) et notes selon les règles de visibilité
router.get('/:id', openSection('concours'), async (req, res) => {
  const contest = await loadContest(Number(req.params.id));
  if (!contest) return res.status(404).json({ error: 'introuvable' });

  const me = await contestAccess(contest, req.user);
  if (!me.canView) return res.status(404).json({ error: 'concours_introuvable' });

  const { rows: jurors } = await query(
    `SELECT u.id, u.display_name AS "displayName" FROM contest_jurors j
       JOIN users u ON u.id = j.user_id WHERE j.contest_id = $1 ORDER BY u.display_name`, [contest.id]);
  const { rows: members } = await query(
    `SELECT u.id, u.display_name AS "displayName" FROM contest_members m
       JOIN users u ON u.id = m.user_id WHERE m.contest_id = $1 ORDER BY u.display_name`, [contest.id]);

  res.json({
    contest: {
      id: contest.id,
      title: contest.title,
      status: contest.status,
      galleryId: contest.gallery_id,
      maxPhotos: contest.max_photos,
      opensAt: contest.opens_at,
      closesAt: contest.closes_at,
      notesVisibility: contest.notes_visibility,
      notesVisible: notesVisible(contest),
      jurors: me.detailed ? jurors : [],
      members: isManager(req.user) ? members : members.length,
      me: { juror: me.juror, member: me.member, anonymous: me.anonymous, canScore: me.canScore, canUpload: me.canUpload },
    },
    photos: await contestPhotos(contest, req.user),
  });
});

// PATCH /api/contests/:id  (gestionnaire des concours)
// { title?, status?, notesVisibility?, maxPhotos?, opensAt?, closesAt?, memberIds?, jurorIds? }
// - brouillon, ouvert, pause : tous les réglages et participants sont modifiables
// - clos, archivé : seul le statut peut encore changer
router.patch('/:id', requireAuth, requireManager, async (req, res) => {
  const contest = await loadContest(Number(req.params.id));
  if (!contest) return res.status(404).json({ error: 'introuvable' });
  // Concours clos ou archivé : seul le statut peut encore changer
  if (isFrozen(contest) && Object.keys(req.body || {}).some(k => k !== 'status')) return bad(res, 'concours_clos');

  const { title, status, notesVisibility, maxPhotos, opensAt, closesAt, memberIds, jurorIds } = req.body || {};

  if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.trim().length > 120)) {
    return bad(res, 'titre_invalide');
  }
  if (notesVisibility !== undefined && !NOTES_VISIBILITY.includes(notesVisibility)) return bad(res, 'visibilite_notes_invalide');
  // Dates et quota : valeurs effectives (les absentes gardent la valeur actuelle)
  const opens = opensAt !== undefined ? isoOrNull(opensAt) : isoOrNull(contest.opens_at);
  let closes = closesAt !== undefined ? isoOrNull(closesAt) : isoOrNull(contest.closes_at);
  // Réouverture d'un concours clos : une date de clôture déjà passée est retirée, sinon il se refermerait aussitôt
  if (status === 'ouvert' && contest.status === 'clos' && closes && new Date(closes) <= new Date()) closes = null;
  if (opens === undefined || closes === undefined) return bad(res, 'date_invalide');
  if (opens && closes && opens >= closes) return bad(res, 'dates_ordre_invalide');
  const quota = maxPhotos !== undefined ? quotaOrNull(maxPhotos) : contest.max_photos;
  if (quota === undefined) return bad(res, 'quota_invalide');
  if (memberIds !== undefined && !idList(memberIds)) return bad(res, 'participants_invalides');
  if (jurorIds !== undefined && !idList(jurorIds)) return bad(res, 'participants_invalides');
  const invalid = await invalidParticipants(memberIds || [], jurorIds || [], {
    checkMembers: memberIds !== undefined,
    checkJurors: jurorIds !== undefined,
  });
  if (invalid) return bad(res, invalid);

  if (status !== undefined) {
    if (!Object.keys(TRANSITIONS).includes(status)) return bad(res, 'statut_invalide');
    if (status !== contest.status && !(TRANSITIONS[contest.status] || []).includes(status)) {
      return bad(res, 'transition_invalide');
    }
  }

  try {
    await withTransaction(async client => {
      await client.query(
        `UPDATE contests SET
            title = COALESCE($1, title),
            status = COALESCE($2, status),
            notes_visibility = COALESCE($3, notes_visibility),
            max_photos = $4,
            opens_at = $5,
            closes_at = $6
          WHERE id = $7`,
        [
          title ? title.trim() : null,
          status || null,
          notesVisibility ?? null,
          quota,
          opens,
          closes,
          contest.id,
        ]
      );
      if (title) {
        await client.query('UPDATE galleries SET title = $1 WHERE id = $2', [title.trim(), contest.gallery_id]);
      }
      if (memberIds !== undefined) {
        await client.query('DELETE FROM contest_members WHERE contest_id = $1', [contest.id]);
        for (const userId of memberIds) {
          await client.query(
            'INSERT INTO contest_members (contest_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [contest.id, userId]
          );
        }
      }
      if (jurorIds !== undefined) {
        await client.query('DELETE FROM contest_jurors WHERE contest_id = $1', [contest.id]);
        for (const userId of jurorIds) {
          await client.query(
            'INSERT INTO contest_jurors (contest_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [contest.id, userId]
          );
        }
      }
    });
  } catch (err) {
    if (err.code === '23503') return bad(res, 'participant_inconnu');
    throw err;
  }
  res.json({ ok: true });
});

// POST /api/contests/:id/scores  { photoId, value }  : note de 0 à 20
router.post('/:id/scores', requireAuth, async (req, res) => {
  const contest = await loadContest(Number(req.params.id));
  if (!contest) return res.status(404).json({ error: 'introuvable' });
  if (contest.status !== 'ouvert') return bad(res, 'concours_non_ouvert');

  const { photoId, value } = req.body || {};
  if (!Number.isInteger(photoId)) return bad(res, 'photo_invalide');
  const note = Number(value);
  // Notes entières de 0 à 20 uniquement
  if (!Number.isInteger(note) || note < 0 || note > 20) return bad(res, 'note_invalide');
  const rounded = note;

  // La photo doit être dans la galerie du concours
  const { rows: inContest } = await query(
    'SELECT 1 FROM photos WHERE id = $1 AND gallery_id = $2',
    [photoId, contest.gallery_id]
  );
  if (!inContest[0]) return bad(res, 'photo_hors_concours');

  // Toute personne désignée juré peut noter toutes les photos, quel que soit son rôle et même si elle les a déposées
  if (!(await contestAccess(contest, req.user)).juror) {
    return res.status(403).json({ error: 'non_autorise_a_noter' });
  }
  const kind = 'jury';


  // Une seule note par personne et par photo ; l'utilisateur peut la modifier tant que le concours est ouvert
  await query(
    `INSERT INTO scores (contest_id, photo_id, scorer_id, scorer_kind, value)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (contest_id, photo_id, scorer_id)
     DO UPDATE SET value = EXCLUDED.value, scorer_kind = EXCLUDED.scorer_kind`,
    [contest.id, photoId, req.user.id, kind, rounded]
  );
  res.json({ ok: true, kind, value: rounded });
});

// POST /api/contests/:id/convert : après clôture, le concours devient une galerie standard
// (ses photos restent, la compétition et ses notes sont archivées et n'apparaissent plus dans l'onglet Concours)
router.post('/:id/convert', requireAuth, requireManager, async (req, res) => {
  const contest = await loadContest(Number(req.params.id));
  if (!contest) return res.status(404).json({ error: 'introuvable' });
  if (!isFrozen(contest)) return bad(res, 'concours_non_clos');
  await query("UPDATE galleries SET kind = 'classique' WHERE id = $1", [contest.gallery_id]);
  res.json({ ok: true, galleryId: contest.gallery_id });
});

// DELETE /api/contests/:id : supprime le concours à tout moment.
// Pour un concours encore de type concours, sa galerie et ses photos sont supprimées aussi.
router.delete('/:id', requireAuth, requireManager, async (req, res) => {
  const contest = await loadContest(Number(req.params.id));
  if (!contest) return res.status(404).json({ error: 'introuvable' });

  // Suppression irréversible : confirmation par le mot de passe de l'utilisateur connecté
  const password = req.body ? req.body.password : undefined;
  if (typeof password !== 'string' || !password) return bad(res, 'mot_de_passe_requis');
  const { rows: me } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!me[0] || !(await bcrypt.compare(password, me[0].password_hash))) {
    return res.status(403).json({ error: 'mot_de_passe_incorrect' });
  }

  const { rows: g } = await query('SELECT kind FROM galleries WHERE id = $1', [contest.gallery_id]);
  if (g[0] && g[0].kind === 'concours') {
    const { rows: files } = await query(
      'SELECT raw_path, preview_path, thumb_path, full_path FROM photos WHERE gallery_id = $1', [contest.gallery_id]);
    await query('DELETE FROM galleries WHERE id = $1', [contest.gallery_id]); // supprime aussi le concours
    await photos.deleteFiles(files.flatMap(f => [f.raw_path, f.preview_path, f.thumb_path, f.full_path]));
  } else {
    // Galerie déjà convertie : seule la compétition (notes, jurés, membres) est supprimée
    await query('DELETE FROM contests WHERE id = $1', [contest.id]);
  }
  res.json({ ok: true });
});

// GET /api/contests/:id/scores : chaque note donnée (qui, quel rôle, quelle note), si les notes sont visibles
router.get('/:id/scores', requireAuth, async (req, res) => {
  const contest = await loadContest(Number(req.params.id));
  if (!contest) return res.status(404).json({ error: 'introuvable' });
  const access = await contestAccess(contest, req.user);
  if (!access.canView || !access.detailed) return res.status(404).json({ error: 'introuvable' });
  if (!notesVisible(contest)) return res.status(403).json({ error: 'notes_non_visibles' });

  // Un juré ne voit que ses propres notes tant que le concours n'est pas terminé
  const ownOnly = access.anonymous ? req.user.id : null;
  const { rows } = await query(
    `SELECT s.photo_id AS "photoId", s.scorer_kind AS kind, u.display_name AS scorer, s.value::float AS value
       FROM scores s JOIN users u ON u.id = s.scorer_id
      WHERE s.contest_id = $1 AND s.scorer_kind = 'jury' AND ($2::int IS NULL OR s.scorer_id = $2)
      ORDER BY s.photo_id, s.scorer_kind, u.display_name`,
    [contest.id, ownOnly]
  );
  res.json({ scores: rows });
});

// GET /api/contests/:id/ranking : classement par le jury (moyennes)
router.get('/:id/ranking', openSection('concours'), async (req, res) => {
  const contest = await loadContest(Number(req.params.id));
  if (!contest) return res.status(404).json({ error: 'introuvable' });
  const access = await contestAccess(contest, req.user);
  if (!access.canView) return res.status(404).json({ error: 'introuvable' });
  if (!notesVisible(contest)) return res.status(403).json({ error: 'notes_non_visibles' });

  const photos = await contestPhotos(contest, req.user);
  const rank = (key) => photos
    .slice()
    .sort((a, b) => (b[key] ?? -1) - (a[key] ?? -1))
    .map((p, i) => ({ rank: i + 1, photoId: p.id, title: p.title, author: p.author, average: p[key] }));

  res.json({ byJury: rank('juryAvg') });
});

// DELETE /api/contests/:id/scores/:photoId : retire ma note (la photo redevient « non notée »)
router.delete('/:id/scores/:photoId', requireAuth, async (req, res) => {
  const contest = await loadContest(Number(req.params.id));
  if (!contest) return res.status(404).json({ error: 'introuvable' });
  const photoId = Number(req.params.photoId);
  if (!Number.isInteger(photoId)) return bad(res, 'photo_invalide');
  if (!(await contestAccess(contest, req.user)).juror) return res.status(403).json({ error: 'non_autorise_a_noter' });
  if (contest.status !== 'ouvert') return bad(res, 'concours_non_ouvert');
  await query(
    'DELETE FROM scores WHERE contest_id = $1 AND photo_id = $2 AND scorer_id = $3',
    [contest.id, photoId, req.user.id]
  );
  res.json({ ok: true });
});

module.exports = router;
module.exports.applySchedules = applySchedules;
