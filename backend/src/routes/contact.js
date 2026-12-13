// Formulaire de contact. Chaque message est d'abord enregistré en base (Administration → Messages), puis copié par
// e-mail aux adresses réglées dans l'administration : un message n'est jamais perdu si l'envoi échoue.
const router = require('express').Router();
const { query } = require('../db/pool');
const { requireAuth, requireManager } = require('../middlewares/auth');
const { isConfigured, sendMail } = require('../services/mailer');

const bad = (res, error) => res.status(400).json({ error });
const EMAIL = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\]+$/;
const isEmail = v => typeof v === 'string' && v.length <= 120 && EMAIL.test(v);
const MAX_RECIPIENTS = 5;
const COLUMNS = `id, name, email, subject, body, mail_status AS "mailStatus", read_at AS "readAt", created_at AS "createdAt"`;

async function loadRecipients() {
  const { rows } = await query("SELECT value FROM settings WHERE key = 'contact'");
  const list = rows[0] && rows[0].value && rows[0].value.destinataires;
  return Array.isArray(list) ? list.filter(isEmail) : [];
}
async function clubName() {
  const { rows } = await query("SELECT value FROM settings WHERE key = 'club_name'");
  return rows[0] && typeof rows[0].value === 'string' ? rows[0].value : 'Club photo';
}

// ---------- Limite d'envoi ----------
// En mémoire seulement : aucune adresse IP n'est enregistrée. Les adresses du réseau local (dont celle d'un proxy
// qui ne transmettrait pas l'adresse du visiteur) ne comptent que dans la limite générale.
const HOUR = 60 * 60 * 1000;
const PER_IP = 5;
const TOTAL = 40;
let recent = []; // { ip, at }
const isLocalIp = ip => /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd])/i.test(ip);
const tooMany = ip => {
  recent = recent.filter(r => r.at > Date.now() - HOUR);
  return recent.length >= TOTAL || (!isLocalIp(ip) && recent.filter(r => r.ip === ip).length >= PER_IP);
};

// Copie d'un message par e-mail, puis report du résultat en base
async function forward(message) {
  const to = await loadRecipients();
  let status = 'non_configure';
  if (to.length && isConfigured()) {
    try {
      await sendMail({
        to,
        replyTo: { name: message.name, address: message.email },
        subject: `[${await clubName()}] ${message.subject}`,
        text: `Message envoyé depuis le formulaire de contact du site.\n\nDe : ${message.name} <${message.email}>\nSujet : ${
          message.subject}\n\n${message.body}\n\n-- \nRépondre à cet e-mail écrit directement à ${message.name}.`,
      });
      status = 'envoye';
    } catch (err) {
      console.error('Message de contact non transmis par e-mail :', err.message);
      status = 'echec';
    }
  }
  await query('UPDATE contact_messages SET mail_status = $1 WHERE id = $2', [status, message.id]);
}

// POST /api/contact  { name, email, subject, message, precision } : ouvert à tous
router.post('/', async (req, res) => {
  const body = req.body || {};
  // « precision » est un champ invisible : seul un robot le remplit. On lui répond comme si tout allait bien.
  if (body.precision) return res.status(201).json({ ok: true });
  // Nom et sujet tiennent sur une ligne
  const line = v => (typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]+/g, ' ').trim() : '');
  const name = line(body.name);
  const email = line(body.email);
  const subject = line(body.subject);
  const text = typeof body.message === 'string' ? body.message.replace(/\r\n?/g, '\n').replace(/\x00/g, '').trim() : '';
  if (!name || name.length > 80) return bad(res, 'nom_contact_invalide');
  if (!isEmail(email)) return bad(res, 'email_invalide');
  if (!subject || subject.length > 120) return bad(res, 'sujet_invalide');
  if (!text || text.length > 4000) return bad(res, 'message_invalide');
  const ip = String(req.ip || '').replace(/^::ffff:/, '');
  if (tooMany(ip)) return res.status(429).json({ error: 'trop_de_messages' });
  recent.push({ ip, at: Date.now() });

  const { rows } = await query(
    'INSERT INTO contact_messages (name, email, subject, body) VALUES ($1, $2, $3, $4) RETURNING id, name, email, subject, body',
    [name, email, subject, text]
  );
  res.status(201).json({ ok: true });
  // Après la réponse : le visiteur n'attend pas le serveur de mail
  forward(rows[0]).catch(err => console.error(err));
});

// ---------- Gestion (administrateurs et webmasters) ----------
router.use(requireAuth, requireManager);

// GET /api/contact/unread : nombre de messages non lus
router.get('/unread', async (req, res) => {
  const { rows } = await query('SELECT COUNT(*)::int AS unread FROM contact_messages WHERE read_at IS NULL');
  res.json(rows[0]);
});

// GET /api/contact/manage : réglages et messages reçus, les plus récents d'abord
router.get('/manage', async (req, res) => {
  const [recipients, { rows: messages }, { rows: count }] = await Promise.all([
    loadRecipients(),
    query(`SELECT ${COLUMNS} FROM contact_messages ORDER BY created_at DESC, id DESC LIMIT 200`),
    query('SELECT COUNT(*)::int AS total FROM contact_messages'),
  ]);
  res.json({ recipients, mailConfigured: isConfigured(), messages, total: count[0].total });
});

// PUT /api/contact/settings  { recipients } : adresses qui reçoivent une copie des messages
router.put('/settings', async (req, res) => {
  const list = req.body ? req.body.recipients : undefined;
  if (!Array.isArray(list) || list.length > MAX_RECIPIENTS || !list.every(isEmail)) return bad(res, 'destinataires_invalides');
  await query(
    `INSERT INTO settings (key, value) VALUES ('contact', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify({ destinataires: [...new Set(list)] })]
  );
  res.json({ ok: true });
});

// POST /api/contact/test : e-mail d'essai aux adresses enregistrées
router.post('/test', async (req, res) => {
  const to = await loadRecipients();
  if (!to.length) return bad(res, 'destinataire_manquant');
  if (!isConfigured()) return bad(res, 'envoi_non_configure');
  try {
    await sendMail({
      to,
      subject: `[${await clubName()}] Essai du formulaire de contact`,
      text: 'Cet e-mail confirme que les messages du formulaire de contact arrivent bien à cette adresse.',
    });
  } catch (err) {
    console.error('E-mail d’essai non envoyé :', err.message);
    return res.status(502).json({ error: 'envoi_impossible' });
  }
  res.json({ ok: true });
});

router.param('id', async (req, res, next, value) => {
  const id = Number(value);
  const { rows } = Number.isInteger(id) && id > 0 && id <= 2147483647
    ? await query('SELECT id FROM contact_messages WHERE id = $1', [id]) : { rows: [] };
  if (!rows[0]) return res.status(404).json({ error: 'introuvable' });
  req.messageId = id;
  next();
});

// PATCH /api/contact/messages/:id  { read }
router.patch('/messages/:id', async (req, res) => {
  const read = req.body ? req.body.read : undefined;
  if (typeof read !== 'boolean') return bad(res, 'valeur_invalide');
  await query('UPDATE contact_messages SET read_at = CASE WHEN $1 THEN COALESCE(read_at, now()) END WHERE id = $2', [read, req.messageId]);
  res.json({ ok: true });
});

// DELETE /api/contact/messages/:id
router.delete('/messages/:id', async (req, res) => {
  await query('DELETE FROM contact_messages WHERE id = $1', [req.messageId]);
  res.json({ ok: true });
});

module.exports = router;
