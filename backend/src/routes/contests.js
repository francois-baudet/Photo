// Concours : une galerie de type « concours » + règles de notation.
// Règles :
//  - le nombre de jurés est fixé à la création ; le concours ne s'ouvre que lorsque ce nombre est atteint ;
//  - les membres invités déposent leurs photos dans la galerie du concours ;
//  - chaque photo reçoit une note de 0 à 20 de chaque juré (les membres invités ne notent pas) ;
//  - visibilité des notes, nombre maximum de photos par participant et dates d'ouverture et de clôture
//    automatiques sont des options du concours (toutes facultatives) ;
//  - un classement par le jury (moyennes).
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { query, withTransaction } = require('../db/pool');
const { requireAuth, requirePermission, hasPermission } = require('../middlewares/auth');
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
const isFrozen = contest => contest.status === 'clos' || contest.status === 'archive';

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

// Ouverture et clôture automatiques (options). Une ouverture n'a lieu que si tous les jurés sont désignés.
async function applySchedules() {
  await query(
    `UPDATE contests c SET status = 'ouvert'
      WHERE c.status = 'brouillon' AND c.opens_at IS NOT NULL AND c.opens_at <= now()
        AND (SELECT COUNT(*) FROM contest_jurors j WHERE j.contest_id = c.id) = c.jury_count`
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

async function membershipOf(contestId, userId) {
  const { rows } = await query(
    `SELECT
       EXISTS (SELECT 1 FROM contest_jurors WHERE contest_id = $1 AND user_id = $2) AS juror,
       EXISTS (SELECT 1 FROM contest_members WHERE contest_id = $1 AND user_id = $2) AS member`,
    [contestId, userId]
  );
  return rows[0];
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
  // Juré : photos anonymes (pas de titre ni d'auteur), pas de moyenne, seulement sa propre note
  const juror = (await membershipOf(contest.id, user.id)).juror;
  return rows.map((p, idx) => ({
    id: p.id,
    title: juror ? `Photo n°${idx + 1}` : p.title,
    author: juror ? null : p.author,
    ownerId: p.ownerId,
    thumbUrl: p.hasThumb ? `/api/photos/${p.id}/thumb?v=${p.version}` : null,
    previewUrl: p.hasPreview ? `/api/photos/${p.id}/preview?v=${p.version}` : null,
    fullUrl: p.hasPreview && user.role !== 'visiteur' ? `/api/photos/${p.id}/full?v=${p.version}` : null,
    myScore: p.myScore,
    // Notes par juré : toutes si les notes sont visibles, sinon seulement la mienne (si je suis juré)
    jurorScores: juror || !visible ? (p.myScore != null ? { [user.id]: p.myScore } : {}) : (p.jurorScores || {}),
    juryAvg: visible && !juror ? p.juryAvg : null,
  }));
}

// GET /api/contests : liste des concours (utilisateurs connectés)
router.get('/', requireAuth, async (req, res) => {
  await applySchedules();
  const { rows } = await query(
    `SELECT c.id, c.title, c.status, c.jury_count AS "juryCount", c.gallery_id AS "galleryId",
            EXISTS (SELECT 1 FROM contest_jurors j WHERE j.contest_id = c.id AND j.user_id = $1) AS juror,
            EXISTS (SELECT 1 FROM contest_members m WHERE m.contest_id = c.id AND m.user_id = $1) AS member
       FROM contests c
       JOIN galleries g ON g.id = c.gallery_id AND g.kind = 'concours'
      WHERE c.status <> 'archive'
      ORDER BY c.sort_order, c.id DESC`,
    [req.user.id]
  );
  res.json({ contests: rows });
});

// POST /api/contests  { title, juryCount, autoNotation, notesVisibility, memberIds, jurorIds }
// Crée la galerie de type « concours » et le concours associé.
router.post('/', requireAuth, requirePermission('contest:manage'), async (req, res) => {
  const { title, juryCount, notesVisibility, maxPhotos, opensAt, closesAt, memberIds = [], jurorIds = [] } = req.body || {};
  const opens = isoOrNull(opensAt);
  const closes = isoOrNull(closesAt);
  if (opens === undefined || closes === undefined) return bad(res, 'date_invalide');
  if (opens && closes && opens >= closes) return bad(res, 'dates_ordre_invalide');
  const quota = quotaOrNull(maxPhotos);
  if (quota === undefined) return bad(res, 'quota_invalide');
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) return bad(res, 'titre_invalide');
  if (!Number.isInteger(juryCount) || juryCount < 1 || juryCount > 20) return bad(res, 'nombre_de_jures_invalide');
  if (notesVisibility !== undefined && !NOTES_VISIBILITY.includes(notesVisibility)) return bad(res, 'visibilite_notes_invalide');
  if (!idList(memberIds) || !idList(jurorIds)) return bad(res, 'participants_invalides');
  const invalid = await invalidParticipants(memberIds, jurorIds);
  if (invalid) return bad(res, invalid);

  try {
    const id = await withTransaction(async client => {
      const { rows: g } = await client.query(
        `INSERT INTO galleries (title, owner_id, visibility, kind)
         VALUES ($1, $2, 'concours', 'concours') RETURNING id`,
        [title.trim(), req.user.id]
      );
      const { rows } = await client.query(
        `INSERT INTO contests (title, jury_count, notes_visibility, created_by, gallery_id, max_photos, opens_at, closes_at, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM contests)) RETURNING id`,
        [title.trim(), juryCount, notesVisibility || 'fin', req.user.id, g[0].id, quota, opens, closes]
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

// GET /api/contests/people : utilisateurs actifs, pour composer un concours (contest:manage)
router.get('/people', requireAuth, requirePermission('contest:manage'), async (req, res) => {
  const { rows } = await query(
    `SELECT u.id, u.display_name AS "displayName", r.name AS role
       FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.active AND r.name <> 'webmaster' ORDER BY u.display_name`
  );
  res.json({ users: rows });
});

// GET /api/contests/:id : détail, photos (dans la galerie) et notes selon les règles de visibilité
router.get('/:id', requireAuth, async (req, res) => {
  const contest = await loadContest(Number(req.params.id));
  if (!contest) return res.status(404).json({ error: 'introuvable' });

  const me = await membershipOf(contest.id, req.user.id);
  const canManage = hasPermission(req.user, 'contest:manage');
  const canScoreNow = contest.status === 'ouvert' && (
    me.juror
  );
  const canUpload = me.member && !isFrozen(contest) && contest.status !== 'pause' && hasPermission(req.user, 'photo:upload');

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
      juryCount: contest.jury_count,
      maxPhotos: contest.max_photos,
      opensAt: contest.opens_at,
      closesAt: contest.closes_at,
      notesVisibility: contest.notes_visibility,
      notesVisible: notesVisible(contest),
      jurors,
      members: canManage ? members : members.length,
      me: { juror: me.juror, member: me.member, canScore: canScoreNow, canUpload },
    },
    photos: await contestPhotos(contest, req.user),
  });
});

// PATCH /api/contests/:id  (gestionnaire des concours)
// { title?, status?, juryCount?, autoNotation?, notesVisibility?, memberIds?, jurorIds? }
// - statut : brouillon -> ouvert -> clos
// - brouillon : tous les réglages et participants sont modifiables
// - ouvert : seuls les membres invités et la visibilité des notes restent modifiables
// - clos : aucune modification
router.patch('/:id', requireAuth, requirePermission('contest:manage'), async (req, res) => {
  const contest = await loadContest(Number(req.params.id));
  if (!contest) return res.status(404).json({ error: 'introuvable' });
  // Concours clos ou archivé : seul le statut peut encore changer
  if (isFrozen(contest) && Object.keys(req.body || {}).some(k => k !== 'status')) return bad(res, 'concours_clos');

  const { title, status, juryCount, notesVisibility, maxPhotos, opensAt, closesAt, memberIds, jurorIds } = req.body || {};
  const isDraft = contest.status === 'brouillon';

  if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.trim().length > 120)) {
    return bad(res, 'titre_invalide');
  }
  if (juryCount !== undefined && (!Number.isInteger(juryCount) || juryCount < 1 || juryCount > 20)) {
    return bad(res, 'nombre_de_jures_invalide');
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
  if (!isDraft && juryCount !== undefined) {
    return bad(res, 'concours_ouvert_reglages_figes');
  }

  if (status !== undefined) {
    if (!Object.keys(TRANSITIONS).includes(status)) return bad(res, 'statut_invalide');
    if (status !== contest.status && !(TRANSITIONS[contest.status] || []).includes(status)) {
      return bad(res, 'transition_invalide');
    }
  }
  const newJuryCount = juryCount !== undefined ? juryCount : contest.jury_count;
  if (status === 'ouvert') {
    const { rows } = await query(
      'SELECT COUNT(*)::int AS n FROM contest_jurors WHERE contest_id = $1',
      [contest.id]
    );
    if (rows[0].n !== newJuryCount) return bad(res, 'jures_incomplets');
  }

  try {
    await withTransaction(async client => {
      await client.query(
        `UPDATE contests SET
            title = COALESCE($1, title),
            status = COALESCE($2, status),
            jury_count = $3,
            notes_visibility = COALESCE($4, notes_visibility),
            max_photos = $5,
            opens_at = $6,
            closes_at = $7
          WHERE id = $8`,
        [
          title ? title.trim() : null,
          status || null,
          newJuryCount,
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
    'SELECT owner_id FROM photos WHERE id = $1 AND gallery_id = $2',
    [photoId, contest.gallery_id]
  );
  if (!inContest[0]) return bad(res, 'photo_hors_concours');

  // Seuls les jurés notent (les membres invités déposent leurs photos sans noter)
  const me = await membershipOf(contest.id, req.user.id);
  // Toute personne désignée juré du concours peut noter
  if (!me.juror) {
    return res.status(403).json({ error: 'non_autorise_a_noter' });
  }
  const kind = 'jury';

  // Un juré ne note jamais sa propre photo
  if (inContest[0].owner_id === req.user.id) {
    return res.status(403).json({ error: 'auto_notation_interdite' });
  }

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
router.post('/:id/convert', requireAuth, requirePermission('contest:manage'), async (req, res) => {
  const contest = await loadContest(Number(req.params.id));
  if (!contest) return res.status(404).json({ error: 'introuvable' });
  if (!isFrozen(contest)) return bad(res, 'concours_non_clos');
  await query("UPDATE galleries SET kind = 'classique' WHERE id = $1", [contest.gallery_id]);
  res.json({ ok: true, galleryId: contest.gallery_id });
});

// DELETE /api/contests/:id : supprime le concours à tout moment.
// Pour un concours encore de type concours, sa galerie et ses photos sont supprimées aussi.
router.delete('/:id', requireAuth, requirePermission('contest:manage'), async (req, res) => {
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

// GET /api/contests/:id/scores
// GET /api/contests/:id/scores : chaque note donnée (qui, quel rôle, quelle note), si les notes sont visibles
router.get('/:id/scores', requireAuth, async (req, res) => {
  const contest = await loadContest(Number(req.params.id));
  if (!contest) return res.status(404).json({ error: 'introuvable' });
  if (!notesVisible(contest)) return res.status(403).json({ error: 'notes_non_visibles' });

  // Un juré ne voit que ses propres notes
  const ownOnly = (await membershipOf(contest.id, req.user.id)).juror ? req.user.id : null;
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
router.get('/:id/ranking', requireAuth, async (req, res) => {
  const contest = await loadContest(Number(req.params.id));
  if (!contest) return res.status(404).json({ error: 'introuvable' });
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
  const me = await membershipOf(contest.id, req.user.id);
  if (!me.juror) return res.status(403).json({ error: 'non_autorise_a_noter' });
  if (contest.status !== 'ouvert') return bad(res, 'concours_non_ouvert');
  await query(
    'DELETE FROM scores WHERE contest_id = $1 AND photo_id = $2 AND scorer_id = $3',
    [contest.id, photoId, req.user.id]
  );
  res.json({ ok: true });
});

module.exports = router;
module.exports.applySchedules = applySchedules;
