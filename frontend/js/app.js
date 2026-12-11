/* Front du club photo, branché sur l'API.
   Session par cookie HttpOnly : rien n'est stocké dans le navigateur.
   Chaque page appelle sa fonction selon l'attribut data-page du <body>. */

const API = '/api';
const VISIBILITIES = ['public', 'membres', 'admin', 'personne'];
// ---------- Modifications non enregistrées : barre flottante « Enregistrer / Annuler » ----------
// Chaque zone suivie (formulaire, cartes, lignes) garde ses valeurs enregistrées. La barre n'apparaît
// que s'il y a une modification ; elle enregistre ou annule toutes les zones modifiées.
let CHANGE_TRACKERS = [];

// Membres invités d'un concours : rôles membre et admin (les jurés se choisissent parmi tous les comptes actifs)
const MEMBER_ROLES = ['membre', 'admin'];

const CONTROL_SELECTOR = 'input, select, textarea';
const controlsOf = el => [...el.querySelectorAll(CONTROL_SELECTOR)].filter(c => !['file', 'button', 'submit'].includes(c.type));
const changeValues = el => controlsOf(el).map(c => (c.type === 'checkbox' || c.type === 'radio' ? c.checked : c.value));
const sameValues = (a, b) => !!b && a.length === b.length && a.every((v, i) => v === b[i]);
function restoreValues(el, values) {
  controlsOf(el).forEach((c, i) => {
    if (c.type === 'checkbox' || c.type === 'radio') c.checked = values[i];
    else c.value = values[i];
  });
}

function saveBar() {
  let bar = document.getElementById('save-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'save-bar';
    bar.className = 'save-bar';
    bar.hidden = true;
    bar.innerHTML = `<span class="save-bar-text">Modifications non enregistrées</span>
      <button type="button" class="secondary" data-bar-cancel>Annuler</button>
      <button type="button" data-bar-save>Enregistrer</button>`;
    bar.querySelector('[data-bar-cancel]').addEventListener('click', cancelChanges);
    bar.querySelector('[data-bar-save]').addEventListener('click', saveChanges);
    document.body.appendChild(bar);
  }
  return bar;
}

// Retire les zones qui ne répondent plus au critère (zones supprimées du DOM, ou remplacées)
function pruneTrackers(keep) {
  CHANGE_TRACKERS = CHANGE_TRACKERS.filter(t => {
    const kept = keep(t);
    if (!kept) t.dispose();
    return kept;
  });
}

function anyChanges() {
  pruneTrackers(t => t.root.isConnected);
  return CHANGE_TRACKERS.some(t => t.isDirty());
}

function refreshSaveBar() {
  const dirty = anyChanges();
  saveBar().hidden = !dirty;
  return dirty;
}

async function saveChanges() {
  const bar = saveBar();
  bar.querySelectorAll('button').forEach(b => { b.disabled = true; });
  try {
    for (const t of [...CHANGE_TRACKERS]) {
      if (!t.isDirty()) continue;
      try { await t.save(); } catch (err) { /* la zone affiche son message */ }
    }
  } finally {
    bar.querySelectorAll('button').forEach(b => { b.disabled = false; });
    refreshSaveBar();
  }
}

function cancelChanges() {
  for (const t of [...CHANGE_TRACKERS]) if (t.isDirty()) t.cancel();
  refreshSaveBar();
}

function clearTrackers() {
  pruneTrackers(() => false);
  refreshSaveBar();
}

// Suit une zone. units : sélecteur des blocs modifiables (cartes, lignes) ; sans units, la zone entière.
// saveSel : bouton d'enregistrement de chaque bloc, déclenché pour les blocs modifiés (il est masqué).
// isDirty / save / cancel : comportement propre à une zone (ex. onglet Galeries).
// Un bloc enregistré sans rechargement déclenche 'saved' (bubbles) : ses valeurs deviennent la référence.
function trackChanges(root, { units = null, saveSel = null, isDirty = null, save = null, cancel = null } = {}) {
  pruneTrackers(t => t.root !== root && t.root.isConnected);
  const blocks = () => (units ? [...root.querySelectorAll(units)] : [root]);
  const reference = new Map();
  const remember = el => reference.set(el, changeValues(el));
  blocks().forEach(remember);
  if (saveSel) blocks().forEach(b => b.querySelectorAll(saveSel).forEach(btn => btn.classList.add('save-inline')));
  const changedBlocks = () => blocks().filter(b => !sameValues(changeValues(b), reference.get(b)));
  const onSaved = e => {
    if (blocks().includes(e.target)) remember(e.target);
    refreshSaveBar();
  };
  const onChange = () => refreshSaveBar();
  root.addEventListener('saved', onSaved);
  root.addEventListener('input', onChange);
  root.addEventListener('change', onChange);
  const tracker = {
    root,
    isDirty: isDirty || (() => changedBlocks().length > 0),
    save: save || (async () => { changedBlocks().forEach(b => b.querySelector(saveSel).click()); }),
    cancel: cancel || (() => changedBlocks().forEach(b => restoreValues(b, reference.get(b)))),
    dispose: () => {
      root.removeEventListener('saved', onSaved);
      root.removeEventListener('input', onChange);
      root.removeEventListener('change', onChange);
    },
  };
  CHANGE_TRACKERS.push(tracker);
  refreshSaveBar();
  return tracker;
}
const UPLOAD_ACCESS_LABELS = {
  proprietaire: 'Propriétaire et gestionnaires seulement',
  membres: 'Tous les membres autorisés à déposer',
};
const METADATA_LABELS = {
  camera: 'Boîtier', lens: 'Objectif', iso: 'ISO', aperture: 'Ouverture',
  shutter: 'Vitesse', focal_length: 'Focale', date: 'Date',
};
const PERMISSIONS_ADMIN_TABS = {
  users: 'user:manage', roles: 'role:manage', galleries: 'gallery:manage', contests: 'contest:manage',
  visibility: 'role:manage', posts: 'post:manage', home: 'settings:manage',
};
const ERRORS = {
  titre_invalide: 'Titre invalide.',
  date_invalide: 'Date invalide.',
  dates_ordre_invalide: 'La clôture doit être après l’ouverture.',
  quota_invalide: 'Le nombre maximum de photos doit être un entier entre 1 et 1000.',
  quota_atteint: 'Nombre maximum de photos atteint pour ce concours.',
  participant_inconnu: 'Un participant est inactif ou introuvable.',
  membre_invalide: 'Seuls les membres et les administrateurs peuvent être invités.',
  raw_interdit: 'Les RAW ne sont pas acceptés dans les galeries : envoie le JPEG.',
  raw_sans_jpeg: 'Ce RAW n\'a pas de photo de même nom dans cet envoi.',
  format_non_accepte: 'Format non accepté : JPEG, JPG, PNG ou TIFF uniquement.',
  traitement_echoue: 'Le traitement de ce fichier a échoué.',
  depot_invalide: 'Droit de dépôt invalide.',
  ordre_invalide: "L'ordre d'affichage doit être un nombre entier.",
  proprietaire_invalide: 'Propriétaire invalide.',
  valeur_manquante: 'Aucune modification à enregistrer.',
  galerie_de_concours: 'Une galerie de concours se supprime avec son concours.',
  mot_de_passe_requis: 'Mot de passe requis pour supprimer.',
  mot_de_passe_incorrect: 'Mot de passe incorrect : la galerie n\'a pas été supprimée.',
  introuvable: 'Galerie introuvable.',
  hors_grille: 'Un module dépasse de la grille.',
  chevauchement: 'Ce module chevauche un autre module activé.',
  grille_trop_etroite: 'Des modules ne tiendraient plus dans la grille. Déplacez-les d’abord.',
  colonnes_invalides: 'Nombre de colonnes invalide (1 à 24).',
  hauteur_invalide: 'Hauteur de case invalide (40 à 200 px).',
  position_invalide: 'Position invalide.',
  taille_invalide: 'Taille invalide.',
  activation_invalide: 'Activation invalide.',
  type_inconnu: 'Type de module inconnu.',
  titre_module_invalide: 'Titre du module invalide (80 caractères maximum).',
  nombre_invalide: 'Nombre invalide.',
  intervalle_invalide: 'Intervalle invalide (3 à 60 secondes).',
  billet_invalide: 'Billet invalide.',
  contenu_invalide: 'Texte invalide (5000 caractères maximum).',
  date_invalide: 'Date de début invalide.',
  fin_invalide: 'Date de fin invalide (après le début).',
  lieu_invalide: 'Lieu invalide (120 caractères maximum).',
  liens_invalides: 'Liste de liens invalide (20 liens maximum, titre obligatoire).',
  lien_url_invalide: 'Adresse de lien invalide : elle doit commencer par http:// ou https://.',
  classement_invalide: 'Classement invalide.',
  concours_invalide: 'Concours invalide.',
  titre_banniere_invalide: 'Titre de la bannière invalide (80 caractères maximum).',
  sous_titre_invalide: 'Sous-titre invalide (200 caractères maximum).',
  logo_invalide: 'Réglage du logo invalide.',
  visibilite_invalide: 'Visibilité invalide.',
  identifiants_invalides: 'Identifiant ou mot de passe incorrect.',
  identifiant_ou_mot_de_passe_manquant: 'Renseignez l’identifiant et le mot de passe.',
  invitation_invalide: 'Invitation invalide ou expirée.',
  identifiant_deja_pris: 'Cet identifiant est déjà utilisé.',
  identifiant_invalide: 'Identifiant invalide (3 à 32 caractères : lettres, chiffres, _ . -).',
  mot_de_passe_trop_court: 'Mot de passe trop court (8 caractères minimum).',
  champs_manquants: 'Champs manquants.',
  role_invalide: 'Rôle invalide.',
  acces_refuse: 'Accès refusé.',
  non_connecte: 'Connectez-vous pour continuer.',
  session_invalide: 'Session expirée, reconnectez-vous.',
  utilisateur_inactif: 'Compte désactivé.',
  fichier_trop_volumineux: 'Fichier trop volumineux.',
  trop_de_fichiers: 'Trop de fichiers à la fois.',
  aucun_fichier: 'Aucun fichier sélectionné.',
  sens_invalide: 'Sens de rotation invalide.',
  pas_d_apercu: 'Cette photo n’a pas d’aperçu à faire pivoter.',
  changement_mot_de_passe_requis: 'Vous devez d’abord changer votre mot de passe.',
  mot_de_passe_identique: 'Le nouveau mot de passe doit être différent de l’ancien.',
  mot_de_passe_actuel_incorrect: 'Le mot de passe actuel est incorrect.',
  email_invalide: 'Adresse e-mail invalide.',
  email_deja_utilise: 'Cette adresse e-mail est déjà utilisée.',
  deja_note:'Vous avez déjà noté cette photo : la note est définitive.',
  nombre_de_jures_invalide: 'Nombre de jurés invalide (0 à 20).',
  concours_ouvert_reglages_figes: 'Le concours est ouvert : seuls les membres, les jurés et la visibilité des notes sont modifiables.',
  jures_incomplets: 'Le nombre de jurés n’est pas encore atteint.',
  transition_invalide: 'Changement de statut impossible.',
  concours_non_ouvert: 'Le concours n’est pas ouvert à la notation.',
  concours_clos: 'Le concours est clos.',
  non_autorise_a_noter: 'Vous ne pouvez pas noter ce concours.',
  auto_notation_interdite: 'L’auto-notation est désactivée pour ce concours.',
  note_invalide: 'Note invalide (0 à 20).',
  photo_hors_concours: 'Cette photo n’est pas dans le concours.',
  photo_non_autorisee: 'Vous ne pouvez inscrire que vos propres photos.',
  photos_invalides: 'Sélectionnez au moins une photo.',
  notes_non_visibles: 'Les notes ne sont pas encore visibles.',
  role_utilise: 'Ce rôle est encore attribué à des utilisateurs.',
  role_protege: 'Ce rôle ne peut pas être supprimé.',
  role_admin_protege: 'Les droits du rôle webmaster ne peuvent pas être modifiés.',
  role_existant: 'Ce rôle existe déjà.',
  nom_invalide: 'Nom de rôle invalide (minuscules, chiffres, - et _).',
  libelle_manquant: 'Libellé manquant.',
  valeur_invalide: 'Valeur invalide.',
  visibilite_notes_invalide: 'Option de visibilité des notes invalide.',
  auto_notation_invalide: 'Option d’auto-notation invalide.',
  participants_invalides: 'Liste de participants invalide.',
  participant_inconnu: 'Un participant n’existe pas.',
  statut_invalide: 'Statut invalide.',
  titre_manquant: 'Titre manquant.',
  contenu_manquant: 'Contenu manquant.',
  publication_invalide: 'Option de publication invalide.',
  erreur_serveur: 'Erreur du serveur. Réessayez.',
};

const $ = (sel, root = document) => root.querySelector(sel);
const qs = name => new URLSearchParams(location.search).get(name);
const msg = code => ERRORS[code] || code || 'Erreur.';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
const field = (form, name) => form.querySelector(`[name="${name}"]`);
const can = (user, code) => !!(user && user.permissions && user.permissions.includes(code));
const fmtDate = d => (d ? new Date(d).toLocaleDateString('fr-FR') : '');

function say(el, text, ok = false) {
  if (!el) return;
  el.textContent = text;
  el.style.color = ok ? 'var(--accent)' : '';
}

// ---------- Client API ----------
async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
  if (opts.form) {
    init.body = opts.form;
  } else if (opts.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  const res = await fetch(API + path, init);
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(msg(data && data.error));
    err.status = res.status;
    err.code = data && data.error;
    throw err;
  }
  return data;
}

// ---------- Session et en-tête ----------
let ME = null;

async function loadMe() {
  try {
    ME = (await api('/auth/me')).user;
  } catch {
    ME = null;
  }
  return ME;
}

// Pages de détail rattachées à une rubrique du menu
const SECTION_OF = {
  '/pages/galerie.html': '/pages/galeries.html',
  '/pages/register.html': '/pages/login.html',
};

// En-tête commun à toutes les pages. Appelé une fois immédiatement (liens visibles
// sans attendre la session), puis après le chargement de la session.
function renderHeader() {
  const nav = $('#nav');
  if (!nav) return;
  const path = location.pathname === '/' ? '/index.html' : location.pathname;
  const here = SECTION_OF[path] || path;

  const links = [
    ['/index.html', 'Accueil'],
    ['/pages/galeries.html', 'Galeries'],
    ['/pages/concours.html', 'Concours'],
  ];
  const adminCodes = Object.values(PERMISSIONS_ADMIN_TABS);
  if (ME && adminCodes.some(code => can(ME, code))) links.push(['/pages/admin.html', 'Administration']);

  nav.innerHTML = links
    .map(([href, label]) => `<a href="${href}"${here === href ? ' aria-current="page"' : ''}>${label}</a>`)
    .join('');

  const status = $('#user-status');
  if (!status) return;
  status.innerHTML = ME
    ? `<span class="who">${esc(ME.displayName)}</span> <span class="badge">${esc(ME.role)}</span> · <a href="#" id="logout">Déconnexion</a>`
    : '<a href="/pages/login.html">Connexion</a>';

  const logout = $('#logout');
  if (logout) {
    logout.addEventListener('click', async e => {
      e.preventDefault();
      await api('/auth/logout', { method: 'POST' }).catch(() => {});
      location.href = '/index.html';
    });
  }
}

function requireLogin() {
  if (ME) return true;
  const main = $('#main');
  if (main) main.innerHTML = '<p class="muted">Connectez-vous pour accéder à cette page. <a href="/pages/login.html">Connexion</a></p>';
  return false;
}

// ---------- Accueil : grille de modules ----------
const MODULE_LABELS = {
  calendrier: 'Calendrier', carrousel: 'Carrousel de photos', billet: 'Billet',
  billets: 'Liste de billets', texte: 'Texte libre',
  liens: 'Partenaires et liens utiles', resultats: 'Résultats du concours',
};
const fmtDateTime = d => (d ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '');

// Position d'un module dans la grille : variables lues par le CSS (.hm)
const placeStyle = m => `--x:${m.x};--y:${m.y};--w:${m.w};--h:${m.h};--order:${m.y * 100 + m.x}`;

async function pageHome() {
  const { hero, grid, modules } = await api('/home').catch(() => ({
    hero: { titre: 'Club photo', sousTitre: '', logo: false }, grid: { columns: 12, rowHeight: 80 }, modules: [],
  }));
  document.title = hero.titre;
  $('#hero').innerHTML = `
    <div class="hero-inner">
      ${hero.logo ? '<img class="hero-logo" src="/assets/logo/logo.png" alt="">' : ''}
      <h1>${esc(hero.titre)}</h1>
      ${hero.sousTitre ? `<p>${esc(hero.sousTitre)}</p>` : ''}
    </div>`;
  // Bandeau : photo de la première galerie visible, dans l'ordre du club
  api('/galleries').then(({ galleries }) => {
    const g = galleries.find(x => x.thumbIds && x.thumbIds.length);
    if (g) $('#hero').style.backgroundImage = `url('/api/photos/${g.thumbIds[0]}/preview')`;
  }).catch(() => {});
  $('#home-grid').innerHTML = modules.length
    ? `<div class="home-grid" style="--cols:${grid.columns};--row-h:${grid.rowHeight}px">${
        modules.map(m => `<section class="hm" style="${placeStyle(m)}">${moduleHTML(m)}</section>`).join('')
      }</div>`
    : '<p class="muted">Aucun module n’est activé sur la page d’accueil.</p>';
  setupCarousels();
}

// Contenu d'un module, selon son type (données déjà résolues par le serveur)
function moduleHTML(m) {
  const title = m.params.titre ? `<h2 class="hm-title">${esc(m.params.titre)}</h2>` : '';
  const post = p => `
    <h3>${esc(p.title)}</h3>
    <div style="white-space:pre-line">${esc(p.body)}</div>
    <p class="muted">${esc(p.author)}${p.publishedAt ? ' · ' + fmtDate(p.publishedAt) : ''}</p>`;
  switch (m.type) {
    case 'calendrier':
      return title + calendarHTML(m.data.events || [], m.params.nombre || 5);
    case 'carrousel':
      return title + carouselHTML(m);
    case 'billet':
      return title + (m.data.post ? post(m.data.post) : '<p class="muted">Pas encore de billet.</p>');
    case 'billets':
      return title + ((m.data.posts || []).length
        ? m.data.posts.map(p => `<article class="hm-post">${post(p)}</article>`).join('')
        : '<p class="muted">Pas encore de billet.</p>');
    case 'texte':
      return title + `<div style="white-space:pre-line">${esc(m.params.contenu || '')}</div>`;
    case 'liens': {
      const items = m.params.items || [];
      return title + (items.length
        ? `<ul class="link-list">${items.map(i => `
            <li><a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.titre)}</a>${
              i.description ? `<span class="muted"> · ${esc(i.description)}</span>` : ''}</li>`).join('')}</ul>`
        : '<p class="muted">Aucun lien pour le moment.</p>');
    }
    case 'resultats': {
      const r = m.data;
      if (!r.contest) return title + '<p class="muted">Aucun concours clôturé pour le moment.</p>';
      const label = 'Jury';
      return title + `
        <p class="muted"><a href="/pages/concours.html?id=${r.contest.id}">${esc(r.contest.title)}</a> · classement ${label.toLowerCase()}</p>
        ${r.ranking.length
          ? `<ol class="result-list">${r.ranking.map(p => `
              <li><span class="result-rank">${p.rank}</span>
                <span>${esc(p.title || 'Sans titre')} <small class="muted">${esc(p.author)}</small></span>
                <strong>${p.average}</strong></li>`).join('')}</ol>`
          : '<p class="muted">Aucune note pour ce concours.</p>'}`;
    }
    default:
      return '';
  }
}

// Mois courant en grille (semaine du lundi) et prochains évènements
function calendarHTML(events, nombre) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const offset = (new Date(year, month, 1).getDay() + 6) % 7;
  const eventDays = new Set(events
    .map(e => new Date(e.startsAt))
    .filter(d => d.getFullYear() === year && d.getMonth() === month)
    .map(d => d.getDate()));

  const cells = ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map(d => `<span class="cal-weekday">${d}</span>`).join('')
    + '<span></span>'.repeat(offset)
    + Array.from({ length: daysInMonth }, (_, i) => {
        const day = i + 1;
        const classes = ['cal-cell', day === now.getDate() ? 'cal-today' : '', eventDays.has(day) ? 'cal-event' : ''];
        return `<span class="${classes.filter(Boolean).join(' ')}">${day}</span>`;
      }).join('');

  const upcoming = events
    .filter(e => new Date(e.endsAt || e.startsAt) >= now)
    .slice(0, nombre);
  const list = upcoming.length
    ? `<ul class="cal-list">${upcoming.map(e => `<li><strong>${fmtDateTime(e.startsAt)}</strong> ${esc(e.title)}${
        e.location ? ` <span class="muted">· ${esc(e.location)}</span>` : ''}</li>`).join('')}</ul>`
    : '<p class="muted">Aucun évènement à venir.</p>';
  const monthName = now.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  return `<p class="muted">${esc(monthName)}</p><div class="cal-grid">${cells}</div>${list}`;
}

function carouselHTML(m) {
  const photos = m.data.photos || [];
  if (!photos.length) return '<p class="muted">Aucune photo visible pour le moment.</p>';
  return `
    <div class="carousel" data-carousel data-interval="${m.params.intervalle || 6}">
      <div class="car-stage">${photos.map((p, i) => `
        <figure class="car-slide${i === 0 ? ' is-active' : ''}">
          <img src="${p.previewUrl}" alt="${esc(p.title || '')}" loading="lazy">
          <figcaption>${esc(p.title || '')}${p.galleryTitle ? ` <span>· ${esc(p.galleryTitle)}</span>` : ''}</figcaption>
        </figure>`).join('')}
      </div>
      <p class="inline car-nav">
        <button class="secondary" type="button" data-car="prev" aria-label="Photo précédente">‹</button>
        <span class="muted car-count">1 / ${photos.length}</span>
        <button class="secondary" type="button" data-car="next" aria-label="Photo suivante">›</button>
      </p>
    </div>`;
}

// Défilement automatique et boutons des carrousels de la page
function setupCarousels() {
  document.querySelectorAll('[data-carousel]').forEach(root => {
    const slides = [...root.querySelectorAll('.car-slide')];
    let current = 0;
    const show = n => {
      current = (n + slides.length) % slides.length;
      slides.forEach((s, k) => s.classList.toggle('is-active', k === current));
      root.querySelector('.car-count').textContent = `${current + 1} / ${slides.length}`;
    };
    root.querySelector('[data-car="prev"]').addEventListener('click', () => show(current - 1));
    root.querySelector('[data-car="next"]').addEventListener('click', () => show(current + 1));
    if (slides.length > 1) setInterval(() => show(current + 1), Number(root.dataset.interval) * 1000);
  });
}

// ---------- Connexion et inscription ----------
function pageLogin() {
  const form = $('#login-form');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    say($('#login-msg'), 'Connexion…');
    try {
      const { user } = await api('/auth/login', {
        method: 'POST',
        body: { username: field(form, 'user').value.trim(), password: field(form, 'pwd').value },
      });
      // Mot de passe provisoire : changement obligatoire avant d'aller plus loin
      location.href = user.mustChangePassword ? '/pages/mot-de-passe.html' : '/index.html';
    } catch (err) {
      say($('#login-msg'), err.message);
    }
  });
}

function pageRegister() {
  const token = qs('token');
  const form = $('#register-form');
  if (!token) {
    form.hidden = true;
    say($('#register-msg'), 'Lien d’invitation incomplet.');
    return;
  }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    say($('#register-msg'), 'Création du compte…');
    try {
      await api('/auth/register', {
        method: 'POST',
        body: {
          token,
          username: field(form, 'user').value.trim(),
          displayName: field(form, 'displayName').value.trim(),
          email: field(form, 'email').value.trim(),
          password: field(form, 'pwd').value,
        },
      });
      location.href = '/pages/login.html';
    } catch (err) {
      say($('#register-msg'), err.message);
    }
  });
}

// ---------- Galeries ----------
async function refreshGalleries() {
  const { galleries } = await api('/galleries');
  $('#gallery-list').innerHTML = galleries.length
    ? galleries.map(g => {
        const href = g.kind === 'concours' && g.contestId
          ? `/pages/concours.html?id=${g.contestId}`
          : `/pages/galerie.html?id=${g.id}`;
        // Couverture en mosaïque : 1 grande et jusqu'à 3 petites (charte « Chambre noire »)
        const ids = (g.thumbIds || []).slice(0, 4);
        const cover = ids.length
          ? `<div class="gcard-cover n${ids.length}">${ids.map(id => `<span style="background-image:url('/api/photos/${id}/thumb')"></span>`).join('')}</div>`
          : '<div class="gcard-cover empty">Aucune photo</div>';
        return `
        <a class="card gallery-link gcard" href="${href}">
          ${cover}
          <div class="gcard-body">
            <span class="gcard-title">${esc(g.title)}</span>
            <span class="gcard-meta">${esc(g.author)} · ${g.photoCount} photo(s) <span class="badge">${esc(g.visibility)}</span>${g.kind === 'concours' ? ' <span class="badge">concours</span>' : ''}</span>
          </div>
        </a>`;
      }).join('')
    : '<p class="muted">Aucune galerie accessible.</p>';
}

async function pageGalleries() {
  await refreshGalleries();
  // Créer sans gérer : un membre qui peut créer des galeries (sans les gérer) a le formulaire ici.
  // Un gestionnaire crée depuis l'onglet Galeries de l'administration.
  if (!can(ME, 'gallery:create') || can(ME, 'gallery:manage')) return;

  $('#btn-new-gallery').hidden = false;
  const form = $('#gallery-form');
  // Visibilités proposées à un membre : jamais « Personne » (galerie masquée de tous)
  $('#g-visibility').innerHTML = ['public', 'membres', 'admin']
    .map(v => `<option value="${v}">${esc(GALLERY_VISIBILITY_LABELS[v])}</option>`).join('');
  $('#g-upload').innerHTML = Object.entries(UPLOAD_ACCESS_LABELS)
    .map(([v, label]) => `<option value="${v}">${esc(label)}</option>`).join('');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('/galleries', {
        method: 'POST',
        body: {
          title: field(form, 'title').value,
          visibility: field(form, 'visibility').value,
          uploadAccess: field(form, 'uploadAccess').value,
        },
      });
      form.reset();
      say($('#gallery-msg'), 'Galerie créée.', true);
      await refreshGalleries();
    } catch (err) {
      say($('#gallery-msg'), err.message);
    }
  });
}

const metaLines = meta => Object.entries(meta || {})
  .filter(([, v]) => v !== null && v !== undefined && v !== '')
  .map(([k, v]) => `${esc(METADATA_LABELS[k] || k)} : ${esc(v)}`)
  .join('<br>');

// ---------- Galerie : mode d'affichage (grille ou justifié) ----------
let GALLERY_MODE = (() => {
  try { return localStorage.getItem('gallery-view-mode') === '2' ? '2' : '1'; } catch (err) { return '1'; }
})();
let GALLERY_PHOTOS = [];
const PHOTO_RATIOS = new Map(); // id de photo -> largeur / hauteur de la miniature
const RATIO_LOADING = new Set();

// Proportion réelle de la miniature : mesurée une fois, puis la mise en page est recalculée
function ensurePhotoRatio(p) {
  if (PHOTO_RATIOS.has(p.id) || RATIO_LOADING.has(p.id) || !p.thumbUrl) return;
  RATIO_LOADING.add(p.id);
  const im = new Image();
  im.onload = () => {
    if (im.naturalWidth && im.naturalHeight) PHOTO_RATIOS.set(p.id, im.naturalWidth / im.naturalHeight);
    RATIO_LOADING.delete(p.id);
    relayoutGallery();
  };
  im.onerror = () => { PHOTO_RATIOS.set(p.id, 1.5); RATIO_LOADING.delete(p.id); };
  im.src = p.thumbUrl;
}

// Mode justifié : rangées de hauteur presque constante, remplissant la largeur, avec un écart minimal
function relayoutGallery() {
  const grid = document.getElementById('photo-grid');
  if (!grid || !GALLERY_PHOTOS.length) return;
  const figs = [...grid.querySelectorAll('figure.photo')];
  if (!figs.length) return;
  figs.sort((a, b) => Number(a.dataset.idx) - Number(b.dataset.idx));
  // Retirer les rangées et les figures, puis les replacer selon le mode
  grid.querySelectorAll('.jrow').forEach(r => r.remove());
  figs.forEach(f => { f.remove(); f.style.width = ''; f.style.height = ''; });
  if (GALLERY_MODE !== '2') {
    grid.classList.remove('justified');
    figs.forEach(f => grid.appendChild(f));
    return;
  }
  grid.classList.add('justified');
  const W = grid.clientWidth || 800;
  const H = W < 600 ? 150 : 220; // hauteur cible des rangées
  const gap = 4;
  const byId = new Map(GALLERY_PHOTOS.map(p => [p.id, p]));
  const rows = [];
  let cur = [];
  let sum = 0;
  for (const f of figs) {
    const id = Number(f.dataset.id);
    const p = byId.get(id);
    if (p) ensurePhotoRatio(p);
    const r = PHOTO_RATIOS.get(id) || 1.5;
    cur.push({ f, r });
    sum += r;
    if (sum * H + (cur.length - 1) * gap >= W) { rows.push({ items: cur, full: true }); cur = []; sum = 0; }
  }
  if (cur.length) rows.push({ items: cur, full: false });
  for (const row of rows) {
    const n = row.items.length;
    // Rangée pleine : hauteur ajustée pour remplir la largeur ; dernière rangée incomplète : hauteur cible
    const total = row.items.reduce((s, x) => s + x.r, 0);
    const h = row.full ? (W - (n - 1) * gap) / total : H;
    const div = document.createElement('div');
    div.className = 'jrow';
    row.items.forEach(({ f, r }) => {
      f.style.width = `${r * h}px`;
      f.style.height = `${h}px`;
      div.appendChild(f);
    });
    grid.appendChild(div);
  }
}

function syncModeButtons() {
  document.querySelectorAll('[data-view-mode]').forEach(b => {
    const on = b.dataset.viewMode === GALLERY_MODE;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

function setGalleryMode(mode) {
  GALLERY_MODE = mode === '2' ? '2' : '1';
  try { localStorage.setItem('gallery-view-mode', GALLERY_MODE); } catch (err) { /* navigation privée : pas de mémorisation */ }
  syncModeButtons();
  relayoutGallery();
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-view-mode]');
  if (b) setGalleryMode(b.dataset.viewMode);
});
window.addEventListener('resize', () => { if (GALLERY_MODE === '2') relayoutGallery(); });

async function pageGallery() {
  const id = Number(qs('id'));
  const view = $('#gallery-view');
  if (!id) {
    view.textContent = 'Galerie introuvable.';
    return;
  }

  let data;
  try {
    data = await api(`/galleries/${id}`);
  } catch (err) {
    view.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
    return;
  }
  const { gallery, photos } = data;
  $('#gallery-title').textContent = gallery.title;

  $('#photo-grid').innerHTML = photos.length
    ? photos.map((p, i) => `
        <figure class="photo" data-idx="${i}" data-id="${p.id}">
          ${gallery.canDownload ? `<label class="dl-check"><input type="checkbox" name="dl" value="${p.id}" aria-label="Sélectionner ${esc(p.title)}"></label>` : ''}
          <button class="thumb-btn" data-lb="${i}" aria-label="Agrandir ${esc(p.title)}">
            <div class="thumb" style="${p.thumbUrl ? `background-image:url('${p.thumbUrl}');background-size:cover;background-position:center` : ''}"></div>
          </button>
          <figcaption class="info">
            <span class="info-text">
              <span class="info-title" title="${esc(p.title)}">${p.favorite ? '♥ ' : ''}${esc(p.title)}</span>
              <span class="info-author">${esc(p.ownerName || '')}</span>
            </span>
            ${p.canRotate || p.canDelete || p.rawUrl || p.canFavorite ? `<button class="tool-btn" data-tools="${i}" title="Outils de la photo" aria-label="Outils de la photo">🔧</button>` : ''}
          </figcaption>
        </figure>`).join('')
    : '<p class="muted">Aucune photo pour le moment.</p>';

  GALLERY_PHOTOS = photos;
  $('#view-modes').hidden = !photos.length;
  syncModeButtons();
  relayoutGallery();
  registerLightbox(photos);

  document.querySelectorAll('[data-tools]').forEach(btn => btn.addEventListener('click', () => openToolsModal(photos[Number(btn.dataset.tools)])));

  if (gallery.canDownload && photos.length) setupDownload(id);

  if (gallery.contestId) {
    view.insertAdjacentHTML('afterbegin',
      `<p><a href="/pages/concours.html?id=${gallery.contestId}">Galerie de concours : voir le concours et les notes →</a></p>`);
  }

  if (gallery.canUpload) {
    $('#btn-upload').hidden = false;
    const form = $('#upload-form');
    // Galerie classique : JPEG, JPG, PNG, TIFF. Galerie de concours : idem, et RAW joint à la photo de même nom.
    const isContest = gallery.kind === 'concours';
    field(form, 'files').accept = isContest
      ? '.jpg,.jpeg,.png,.tif,.tiff,.nef,.nrw,.cr2,.cr3,.crw,.arw,.sr2,.srf,.raf,.dng,.orf,.rw2,.pef'
      : '.jpg,.jpeg,.png,.tif,.tiff';
    $('#upload-help').textContent = isContest
      ? 'Formats : JPEG, JPG, PNG, TIFF. Un RAW se joint à la photo quand il porte le même nom, envoyé en même temps. 50 fichiers maximum, 200 Mo chacun.'
      : 'Formats : JPEG, JPG, PNG, TIFF. 50 fichiers maximum, 200 Mo chacun.';

    // Formulaire d'envoi dans une fenêtre modale ; la section revient à sa place à la fermeture
    const section = $('#upload-section');
    const home = section.parentNode;
    const homeNext = section.nextSibling;
    const openUpload = () => {
      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay';
      const box = document.createElement('div');
      box.className = 'modal-box upload-box';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'secondary';
      close.textContent = 'Fermer';
      const onKey = e => { if (e.key === 'Escape') shut(); };
      const shut = () => {
        document.removeEventListener('keydown', onKey);
        home.insertBefore(section, homeNext);
        section.hidden = true;
        overlay.remove();
      };
      close.addEventListener('click', shut);
      overlay.addEventListener('click', e => { if (e.target === overlay) shut(); });
      document.addEventListener('keydown', onKey);
      section.hidden = false;
      box.appendChild(section);
      box.appendChild(close);
      overlay.appendChild(box);
      document.body.appendChild(overlay);
    };
    $('#btn-upload').addEventListener('click', openUpload);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const files = field(form, 'files').files;
      if (!files.length) return say($('#upload-msg'), 'Aucun fichier sélectionné.');
      const body = new FormData();
      for (const file of files) body.append('files', file);
      say($('#upload-msg'), `Envoi de ${files.length} fichier(s)…`);
      try {
        const result = await api(`/galleries/${id}/photos`, { method: 'POST', form: body });
        const rejected = result.rejected.map(r => `${r.name} : ${msg(r.error)}`).join(' · ');
        say($('#upload-msg'), `${result.imported.length} photo(s) importée(s).${rejected ? ' Refusées : ' + rejected : ''}`, !rejected);
        if (result.imported.length) setTimeout(() => location.reload(), 1200);
      } catch (err) {
        say($('#upload-msg'), err.message);
      }
    });
  }
}

// ---------- Téléchargement : liste cochable des fichiers RAW, archive ZIP ----------
// Mode « Télécharger des photos » : cases sur les vignettes, bouton flottant pour lancer l'archive
function setupDownload(galleryId) {
  const btn = $('#btn-download');
  const grid = $('#photo-grid');
  const float = $('#dl-float');
  btn.hidden = false;
  const selected = () => [...grid.querySelectorAll('input[name="dl"]:checked')].map(b => b.value);
  const updateFloat = () => {
    const n = selected().length;
    float.textContent = n ? `Lancer le téléchargement (${n} photo${n > 1 ? 's' : ''})` : 'Lancer le téléchargement';
    float.disabled = n === 0;
  };
  // Retour à l'affichage standard : plus de cases, bouton flottant masqué, sélection vidée
  const exitMode = () => {
    grid.classList.remove('dl-mode');
    grid.querySelectorAll('input[name="dl"]').forEach(b => { b.checked = false; });
    btn.textContent = 'Télécharger des photos';
    float.hidden = true;
  };
  btn.addEventListener('click', () => {
    if (grid.classList.contains('dl-mode')) return exitMode();
    grid.classList.add('dl-mode');
    btn.textContent = 'Annuler le téléchargement';
    float.hidden = false;
    updateFloat();
  });
  grid.addEventListener('change', e => { if (e.target.name === 'dl') updateFloat(); });
  float.addEventListener('click', () => {
    const ids = selected();
    if (!ids.length) return;
    // Le serveur contrôle la permission et la visibilité ; la réponse est une pièce jointe ZIP
    location.href = `${API}/galleries/${galleryId}/download?ids=${ids.join(',')}`;
    exitMode();
  });
}

// ---------- Concours ----------
async function pageContests() {
  const { contests } = await api('/contests');
  $('#contest-list').innerHTML = contests.length
    ? contests.map(c => `
        <a class="card gallery-link" href="/pages/concours.html?id=${c.id}">
          <h2>${esc(c.title)}</h2>
          <p class="muted">${esc(CONTEST_STATUS_LABELS[c.status] || c.status)}
            ${c.juror ? ' · vous êtes juré' : ''}${c.member ? ' · vous êtes membre' : ''}</p>
        </a>`).join('')
    : '<p class="muted">Aucun concours.</p>';

}

async function pageContest() {
  const id = Number(qs('id'));
  $('#list-view').hidden = true;
  $('#detail-view').hidden = false;
  const view = $('#contest-view');
  let data;
  try {
    data = await api(`/contests/${id}`);
  } catch (err) {
    view.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
    return;
  }
  const { contest, photos } = data;
  $('#contest-title').textContent = contest.title;

  const options = [
    contest.maxPhotos ? `${contest.maxPhotos} photo(s) max par participant` : 'photos illimitées par participant',
    contest.notesVisibility === 'pendant' ? 'notes visibles pendant' : 'notes visibles à la fin',
  ];
  view.innerHTML = `
    <p class="muted">Statut : <span class="badge">${esc(contest.status)}</span> · ${options.join(' · ')}</p>
    ${contest.jurors && Array.isArray(contest.jurors) ? `<p class="muted">Jurés : ${contest.jurors.map(j => esc(j.displayName)).join(', ') || '—'}</p>` : ''}
    ${contest.members && Array.isArray(contest.members) ? `<p class="muted">Membres invités : ${contest.members.map(m => esc(m.displayName)).join(', ') || '—'}</p>` : ''}
    <div id="contest-actions"></div>`;

  if (can(ME, 'contest:manage') && contest.status !== 'clos') {
    const next = contest.status === 'brouillon' ? 'ouvert' : 'clos';
    const label = next === 'ouvert' ? 'Ouvrir le concours' : 'Clôturer le concours';
    $('#contest-actions').innerHTML = `<button id="advance">${label}</button> <span id="advance-msg" class="muted"></span>`;
    $('#advance').addEventListener('click', async () => {
      if (!confirm(next === 'ouvert'
        ? 'Ouvrir le concours ? Les jurés pourront alors noter.'
        : 'Clôturer le concours ? Plus aucune note ne pourra être donnée ni modifiée, et toutes les notes seront visibles.')) return;
      try {
        await api(`/contests/${id}`, { method: 'PATCH', body: { status: next } });
        location.reload();
      } catch (err) {
        say($('#advance-msg'), err.message);
      }
    });
  }

  if (contest.me.canUpload) {
    view.insertAdjacentHTML('beforeend',
      `<p><a class="btn" href="/pages/galerie.html?id=${contest.galleryId}">Déposer mes photos dans la galerie du concours</a></p>`);
  }

  await renderContestEditor(contest, id);
  await renderContestActions(contest, id);
  renderPhotos(contest, photos);
  // Moyennes et classements : seulement quand les notes sont visibles (réglage du concours)
  if (contest.notesVisible && !contest.me.juror) {
    $('#ranking-block').hidden = false;
    await renderRanking(id);
  } else {
    $('#ranking-block').hidden = true;
    view.insertAdjacentHTML('beforeend',
      '<p class="muted">Les moyennes et les classements seront publiés à la clôture du concours.</p>');
  }
}

// Formulaire de modification d'un concours (gestionnaire des concours).
// Brouillon : tous les réglages. Ouvert : membres et visibilité des notes seulement.
async function renderContestEditor(contest, id) {
  if (!can(ME, 'contest:manage') || contest.status === 'clos') return;
  const { users } = await api('/contests/people');
  const memberIds = (Array.isArray(contest.members) ? contest.members : []).map(m => m.id);
  const jurorIds = (Array.isArray(contest.jurors) ? contest.jurors : []).map(j => j.id);
  const draft = contest.status === 'brouillon';
  const boxes = (name, selected, disabled) => users.filter(u => name !== 'members' || MEMBER_ROLES.includes(u.role)).map(u => `
    <label class="check"><input type="checkbox" name="${name}" value="${u.id}"${selected.includes(u.id) ? ' checked' : ''}${disabled ? ' disabled' : ''}> ${esc(u.displayName)} <span class="muted">(${esc(u.role)})</span></label>`).join('');

  $('#contest-view').insertAdjacentHTML('beforeend', `
    <button class="toggle" data-toggle="contest-edit">Modifier le concours</button>
    <section class="card" id="contest-edit" hidden>
      <h2>Modifier le concours</h2>
      ${draft ? '' : '<p class="muted">Le concours est ouvert : seuls les membres invités, les jurés et la visibilité des notes peuvent être modifiés.</p>'}
      <form id="contest-edit-form">
        <div class="field"><label>Titre</label><input name="title" value="${esc(contest.title)}" required></div>
        <div class="field"><label>Visibilité des notes</label>
          <select name="notesVisibility">
            <option value="fin"${contest.notesVisibility === 'fin' ? ' selected' : ''}>À la fin du concours</option>
            <option value="pendant"${contest.notesVisibility === 'pendant' ? ' selected' : ''}>Pendant le concours</option>
          </select></div>
        <h3>Membres invités</h3>
        <div class="checks">${boxes('members', memberIds, false)}</div>
        <h3>Jurés</h3>
        <div class="checks">${boxes('jurors', jurorIds, !draft)}</div>
        <p><button type="submit">Enregistrer</button> <span id="contest-edit-msg" class="muted" role="status"></span></p>
      </form>
    </section>`);

  trackChanges($('#contest-edit-form'), { saveSel: 'button[type="submit"]' });
  $('#contest-edit-form').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    const pick = name => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map(i => Number(i.value));
    const body = {
      title: field(form, 'title').value,
      notesVisibility: field(form, 'notesVisibility').value,
      memberIds: pick('members'),
    };
    if (draft) {
      body.jurorIds = pick('jurors');
    }
    try {
      await api(`/contests/${id}`, { method: 'PATCH', body });
      say($('#contest-edit-msg'), 'Concours enregistré.', true);
      setTimeout(() => location.reload(), 600);
    } catch (err) {
      say($('#contest-edit-msg'), err.message);
    }
  });
}

// ---------- Photos d'un concours : notes, filtre et tri par note, anonymat pour les jurés ----------
// Filtre : une ou plusieurs notes (« none » = non notées). Tri : sur MA note. Partagés avec la visionneuse.
let NOTE_FILTER = new Set();
let NOTE_SORT = null; // null | 'asc' | 'desc'
let CONTEST_VIEW = null; // { contest, photos } de la page courante

const hasMyScore = p => p.myScore !== null && p.myScore !== undefined;

// Photos affichées : filtre puis tri ; les photos non notées restent en fin de liste
function viewPhotos(photos) {
  let list = photos.slice();
  if (NOTE_FILTER.size) list = list.filter(p => NOTE_FILTER.has(hasMyScore(p) ? String(p.myScore) : 'none'));
  if (NOTE_SORT) {
    const dir = NOTE_SORT === 'desc' ? -1 : 1;
    list.sort((a, b) => {
      if (hasMyScore(a) !== hasMyScore(b)) return hasMyScore(a) ? -1 : 1;
      if (!hasMyScore(a)) return 0;
      return dir * (a.myScore - b.myScore);
    });
  }
  return list;
}

// Filtre par note : cases de 0 à 20 et « non notée », plusieurs possibles
function noteFilterHtml() {
  const values = [...Array(21).keys()].map(String).concat(['none']);
  const summary = NOTE_FILTER.size ? `Filtrer par note (${NOTE_FILTER.size})` : 'Filtrer par note';
  return `<details class="note-filter">
      <summary class="note-filter-summary">${summary}</summary>
      <div class="note-filter-grid">${values.map(v => `<label class="check"><input type="checkbox" data-note-filter="${v}"${NOTE_FILTER.has(v) ? ' checked' : ''}> ${v === 'none' ? 'Non notée' : v}</label>`).join('')}</div>
      <p class="inline"><button type="button" class="secondary" data-note-filter-clear>Effacer le filtre</button></p>
    </details>`;
}

// Boutons de tri par note (croissant, décroissant), au-dessus de la colonne des notes
const sortButtonsHtml = () => `<span class="sort-btns">
    <button type="button" class="sort-btn" data-sort="asc" title="Note croissante" aria-label="Note croissante">▲</button>
    <button type="button" class="sort-btn" data-sort="desc" title="Note décroissante" aria-label="Note décroissante">▼</button>
  </span>`;

// Met à jour les commandes de tri et de filtre affichées (tableau et visionneuse)
function syncNoteUI() {
  // Valeurs présentes parmi les photos du concours : les autres sont estompées (mais restent cochables)
  const present = new Set(CONTEST_VIEW ? CONTEST_VIEW.photos.map(p => (hasMyScore(p) ? String(p.myScore) : 'none')) : []);
  document.querySelectorAll('[data-note-filter]').forEach(cb => {
    cb.checked = NOTE_FILTER.has(cb.dataset.noteFilter);
    cb.closest('label').classList.toggle('is-absent', !present.has(cb.dataset.noteFilter));
  });
  document.querySelectorAll('.note-filter-summary').forEach(s => {
    s.textContent = NOTE_FILTER.size ? `Filtrer par note (${NOTE_FILTER.size})` : 'Filtrer par note';
  });
  document.querySelectorAll('[data-sort]').forEach(b => b.classList.toggle('is-on', b.dataset.sort === NOTE_SORT));
}

// Message sous la saisie (tableau et visionneuse)
function flashScore(text, ok = false) {
  document.querySelectorAll('.score-msg').forEach(el => say(el, text, ok));
}

// Enregistre une note (entier de 0 à 20) ; vider la case retire la note : la photo redevient « non notée »
async function saveScore(photoId, raw, input) {
  const text = String(raw).trim();
  const p = CONTEST_VIEW.photos.find(x => x.id === photoId);
  const hadScore = Boolean(p) && hasMyScore(p);
  input.disabled = true;
  try {
    if (text === '') {
      if (!hadScore) return redrawContest();
      await api(`/contests/${CONTEST_VIEW.contest.id}/scores/${photoId}`, { method: 'DELETE' });
      p.myScore = null;
      flashScore('Note supprimée : photo non notée.', true);
    } else {
      const n = Number(text);
      if (!/^\d+$/.test(text) || n < 0 || n > 20) {
        input.classList.add('is-dirty');
        return flashScore('La note doit être un nombre entier entre 0 et 20.');
      }
      await api(`/contests/${CONTEST_VIEW.contest.id}/scores`, { method: 'POST', body: { photoId, value: n } });
      if (p) p.myScore = n;
      flashScore('Note enregistrée.', true);
    }
    redrawContest();
  } catch (err) {
    input.classList.add('is-dirty');
    flashScore(err.message);
  } finally {
    input.disabled = false;
  }
}

function redrawContest() {
  if (CONTEST_VIEW) drawPhotoTable(CONTEST_VIEW.contest, CONTEST_VIEW.photos);
}

function renderPhotos(contest, photos) {
  CONTEST_VIEW = { contest, photos };
  // Filtre par note : utile au juré, qui note
  const canFilter = Boolean(contest.me.juror) && photos.length > 0;
  $('#contest-photos').innerHTML = photos.length
    ? `${canFilter ? `<div class="note-tools">${noteFilterHtml()}</div>` : ''}
       <div id="photo-table"></div>
       <p class="score-msg muted" role="status"></p>`
    : '<p class="muted">Aucune photo inscrite pour le moment.</p>';
  if (!photos.length) return;
  drawPhotoTable(contest, photos);
}

function drawPhotoTable(contest, photos) {
  const jurors = Array.isArray(contest.jurors) ? contest.jurors : [];
  // Juré : photos anonymes et seulement ma note. Les autres voient les notes visibles.
  const anonymous = Boolean(contest.me.juror);
  const canScore = Boolean(contest.me.canScore);
  const list = viewPhotos(photos);
  registerLightbox(list, { anonymous, canScore });

  const rows = list.map((p, i) => {
    const thumb = p.thumbUrl
      ? `<button class="thumb-btn" data-lb="${i}" aria-label="Agrandir ${esc(p.title)}"><div class="thumb mini" style="background-image:url('${p.thumbUrl}');background-size:cover"></div></button>`
      : '<div class="thumb mini"></div>';
    const info = `${esc(p.title)}${p.author ? `<br><small class="muted">${esc(p.author)}</small>` : ''}`;
    let mine = hasMyScore(p) ? p.myScore : '—';
    if (canScore && p.ownerId !== ME.id) {
      mine = `<input type="number" min="0" max="20" step="1" inputmode="numeric" value="${hasMyScore(p) ? p.myScore : ''}" data-photo="${p.id}" aria-label="Ma note pour ${esc(p.title)}">`;
    }
    const cells = anonymous
      ? `<td>${mine}</td>`
      : `${contest.notesVisible ? `<td>${p.juryAvg ?? '—'}</td>` : ''}${jurors.map(j => `<td>${j.id === ME.id ? mine : (p.jurorScores && p.jurorScores[j.id] != null ? p.jurorScores[j.id] : '—')}</td>`).join('')}`;
    const sel = COMPARE_IDS.includes(p.id);
    const full = !sel && COMPARE_IDS.length >= COMPARE_MAX;
    return `<tr><td>${thumb}<label class="cmp-select"><input type="checkbox" data-compare="${p.id}"${sel ? ' checked' : ''}${full ? ' disabled' : ''}> Comparer</label></td><td>${info}</td>${cells}</tr>`;
  }).join('');

  const head = anonymous
    ? `<th></th><th>Photo</th><th>Ma note ${sortButtonsHtml()}</th>`
    : `<th></th><th>Photo</th>${contest.notesVisible ? '<th>Moyenne jury</th>' : ''}${jurors.map(j => `<th>${esc(j.displayName)}</th>`).join('')}`;

  $('#photo-table').innerHTML = list.length
    ? `<div style="overflow-x:auto"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`
    : '<p class="muted">Aucune photo ne correspond à ce filtre.</p>';
  syncNoteUI();
  renderCompareBar();
  refreshCompare();
  if (LB_REFRESH) LB_REFRESH();
}

async function renderRanking(contestId) {
  SCORES_CACHE = null; // les notes sont rechargées à chaque affichage des classements
  const ranking = await api(`/contests/${contestId}/ranking`).catch(() => null);
  if (!ranking) return;
  const table = (rows, kind) => rows.length
    ? `<table><thead><tr><th>Rang</th><th>Photo</th><th>Moyenne</th></tr></thead><tbody>${
        rows.map(r => `<tr><td>${r.rank}</td><td>${esc(r.title)} <small class="muted">${esc(r.author)}</small></td><td class="hoverable" data-score-photo="${r.photoId}" data-score-kind="${kind}" data-contest="${contestId}">${r.average ?? '—'}</td></tr>`).join('')
      }</tbody></table>`
    : '<p class="muted">Aucun résultat.</p>';
  $('#ranking').innerHTML = `
    <div class="card"><h2>Classement par le jury</h2>${table(ranking.byJury, 'jury')}</div>`;
}

// Fermer ou recharger la page avec des modifications non enregistrées : confirmation du navigateur
window.addEventListener('beforeunload', e => {
  if (anyChanges()) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ---------- Administration ----------
function adminTabs() {
  const allowed = Object.entries(PERMISSIONS_ADMIN_TABS).filter(([, code]) => can(ME, code)).map(([tab]) => tab);
  if (!allowed.length) {
    $('#main').innerHTML = '<p class="muted">Accès refusé.</p>';
    return null;
  }
  const bar = $('#tabs');
  bar.innerHTML = allowed.map(t => `<button class="secondary" data-tab="${t}">${TAB_LABELS[t]}</button>`).join('');
  bar.querySelectorAll('[data-tab]').forEach(btn => btn.addEventListener('click', () => openTab(btn.dataset.tab)));
  return allowed[0];
}

const TAB_LABELS = {
  users: 'Utilisateurs', roles: 'Rôles et droits', galleries: 'Galeries', contests: 'Concours',
  visibility: 'Visibilité', posts: 'Billets', home: 'Accueil',
};
const TAB_LOADERS = {};

function openTab(tab) {
  // Modifications non enregistrées sur l'onglet courant : demander avant de changer
  if (anyChanges()) {
    askModal({
      title: 'Modifications non enregistrées',
      text: '<p>Tu as des modifications non enregistrées. Si tu changes d\'onglet maintenant, elles seront perdues.</p>',
      confirmLabel: 'Quitter sans enregistrer',
      cancelLabel: 'Rester sur cette page',
      danger: true,
    }).then(leave => {
      if (!leave) return;
      clearTrackers();
      openTab(tab);
    });
    return;
  }
  clearTrackers();
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('secondary', b.dataset.tab !== tab));
  document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== tab; });
  if (TAB_LOADERS[tab]) TAB_LOADERS[tab]().catch(err => {
    const panel = document.querySelector(`[data-panel="${tab}"]`);
    panel.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
  });
}

const roleOptions = (roles, selectedId) => roles
  .map(r => `<option value="${r.id}"${r.id === selectedId ? ' selected' : ''}>${esc(r.label)}</option>`).join('');

async function loadRoles() {
  const { roles } = await api('/admin/roles');
  return roles;
}

// Carte de modification d'un utilisateur : tous les champs, plus la réinitialisation du mot de passe
function userEditCard(u, roles) {
  return `
    <section class="card" id="edit-user-${u.id}" hidden>
      <h3>Modifier ${esc(u.username)}</h3>
      <div class="field"><label>Identifiant</label><input name="username" value="${esc(u.username)}" required></div>
      <div class="field"><label>Nom affiché</label><input name="displayName" value="${esc(u.displayName)}" required></div>
      <div class="field"><label>E-mail (optionnel)</label><input name="email" type="email" value="${esc(u.email || '')}"></div>
      <div class="field"><label>Rôle</label><select name="roleId">${roleOptions(roles, u.roleId)}</select></div>
      <label class="check"><input type="checkbox" name="active"${u.active ? ' checked' : ''}> Compte actif</label>
      <p class="inline">
        <button data-save-user="${u.id}">Enregistrer</button>
        <button class="secondary" data-reset-user="${u.id}">Réinitialiser le mot de passe</button>
      </p>
    </section>`;
}

TAB_LOADERS.users = async () => {
  const [{ users }, roles] = await Promise.all([api('/admin/users'), loadRoles()]);
  const panel = document.querySelector('[data-panel="users"]');
  panel.innerHTML = `
    <div style="overflow-x:auto"><table>
      <thead><tr><th>Identifiant</th><th>Nom</th><th>E-mail</th><th>Rôle</th><th>Actif</th><th>Mot de passe</th><th></th></tr></thead>
      <tbody>${users.map(u => `
        <tr>
          <td>${esc(u.username)}</td>
          <td>${esc(u.displayName)}</td>
          <td>${esc(u.email || '—')}</td>
          <td>${esc(u.role)}</td>
          <td>${u.active ? 'oui' : 'non'}</td>
          <td>${u.mustChangePassword ? '<span class="badge">à changer</span>' : ''}</td>
          <td><button class="secondary" data-toggle="edit-user-${u.id}">Modifier</button></td>
        </tr>`).join('')}</tbody>
    </table></div>
    ${users.map(u => userEditCard(u, roles)).join('')}
    <p id="users-msg" class="muted" role="status"></p>
    <button class="toggle" data-toggle="box-user">+ Nouvel utilisateur</button>
    <section class="card" id="box-user" hidden>
    <form id="new-user">
      <div class="field"><label>Identifiant</label><input name="username" required></div>
      <div class="field"><label>Nom affiché</label><input name="displayName"></div>
      <div class="field"><label>E-mail (optionnel)</label><input name="email" type="email"></div>
      <div class="field"><label>Mot de passe (optionnel : sinon un mot de passe provisoire est généré)</label><input name="password" type="password" minlength="8"></div>
      <div class="field"><label>Rôle</label><select name="roleId">${roleOptions(roles)}</select></div>
      <button type="submit">Créer</button>
    </form>
    </section>`;

  trackChanges(panel, { units: '[id^="edit-user-"]', saveSel: '[data-save-user]' });
  panel.querySelectorAll('[data-save-user]').forEach(btn => btn.addEventListener('click', async () => {
    const id = btn.dataset.saveUser;
    const card = panel.querySelector(`#edit-user-${id}`);
    const body = {
      username: field(card, 'username').value.trim(),
      displayName: field(card, 'displayName').value.trim(),
      email: field(card, 'email').value.trim(),
      roleId: Number(field(card, 'roleId').value),
      active: field(card, 'active').checked,
    };
    try {
      await api(`/admin/users/${id}`, { method: 'PATCH', body });
      TAB_LOADERS.users();
      say($('#users-msg'), 'Utilisateur enregistré.', true);
    } catch (err) { say($('#users-msg'), err.message); }
  }));

  panel.querySelectorAll('[data-reset-user]').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm("Réinitialiser le mot de passe de cet utilisateur ? Un mot de passe provisoire sera généré, à changer à sa prochaine connexion.")) return;
    try {
      const { temporaryPassword } = await api(`/admin/users/${btn.dataset.resetUser}/reset-password`, { method: 'POST' });
      alert(`Mot de passe provisoire (à transmettre, affiché une seule fois) : ${temporaryPassword}`);
      TAB_LOADERS.users();
    } catch (err) { say($('#users-msg'), err.message); }
  }));

  $('#new-user').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    try {
      const result = await api('/admin/users', {
        method: 'POST',
        body: {
          username: field(f, 'username').value.trim(),
          displayName: field(f, 'displayName').value.trim(),
          email: field(f, 'email').value.trim(),
          password: field(f, 'password').value,
          roleId: Number(field(f, 'roleId').value),
        },
      });
      alert(`Compte créé. Mot de passe provisoire (à transmettre, affiché une seule fois) : ${result.temporaryPassword}`);
      TAB_LOADERS.users();
    } catch (err) { say($('#users-msg'), err.message); }
  });
};

// ---------- Onglet Galeries (administration) ----------
const GALLERY_VISIBILITY_LABELS = { public: 'Public', membres: 'Membres', admin: 'Admin', personne: 'Personne' };
const GALLERY_UPLOAD_LABELS = { proprietaire: 'Propriétaire', membres: 'Tous les membres' };

// Fenêtre modale. `text` est du HTML : échapper les données. onConfirm(password) peut être async ;
// si elle lève une erreur, la fenêtre reste ouverte et affiche le message. Résout true si confirmée.
function askModal({ title, text, confirmLabel, cancelLabel = 'Annuler', danger = false, password = false, onConfirm = null }) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <h2 id="modal-title">${esc(title)}</h2>
        <div class="modal-text">${text}</div>
        ${password ? '<div class="field"><label>Ton mot de passe</label><input type="password" name="modal-password" autocomplete="current-password"></div>' : ''}
        <p class="modal-error" role="alert"></p>
        <p class="inline">
          <button type="button" data-ok${danger ? ' class="danger"' : ''}>${esc(confirmLabel)}</button>
          <button type="button" class="secondary" data-cancel>${esc(cancelLabel)}</button>
        </p>
      </div>`;
    document.body.appendChild(overlay);
    const pwInput = overlay.querySelector('[name="modal-password"]');
    const okBtn = overlay.querySelector('[data-ok]');
    const errEl = overlay.querySelector('.modal-error');
    const onKey = e => { if (e.key === 'Escape') close(false); };
    const close = result => {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      resolve(result);
    };
    document.addEventListener('keydown', onKey);
    overlay.querySelector('[data-cancel]').addEventListener('click', () => close(false));
    okBtn.addEventListener('click', async () => {
      if (!onConfirm) return close(true);
      okBtn.disabled = true;
      errEl.textContent = '';
      try {
        await onConfirm(pwInput ? pwInput.value : undefined);
        close(true);
      } catch (err) {
        errEl.textContent = err.message;
        okBtn.disabled = false;
        if (pwInput) { pwInput.value = ''; pwInput.focus(); }
      }
    });
    (pwInput || okBtn).focus();
  });
}

// Pagination du tableau des galeries : taille de page mémorisée sur ce navigateur
const GALLERY_PAGE_SIZES = [10, 20, 50, 100];
let galleryPage = 1;
let galleryPageSize = (() => {
  try {
    const v = Number(localStorage.getItem('admin-galleries-page-size'));
    return GALLERY_PAGE_SIZES.includes(v) ? v : 10;
  } catch (err) { return 10; }
})();

TAB_LOADERS.galleries = async (flash = null) => {
  const { galleries: all, owners } = await api('/admin/galleries');
  // Les galeries de concours se gèrent depuis le concours : elles ne sont pas listées ici
  const galleries = all.filter(g => g.kind !== 'concours');
  const panel = document.querySelector('[data-panel="galleries"]');
  const byId = new Map(galleries.map(g => [g.id, g]));
  const select = (name, labels, selected) => `<select name="${name}">${Object.entries(labels)
    .map(([v, l]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const ownerSelect = g => {
    // Propriétaire désactivé : gardé dans la liste pour ne pas changer la galerie par erreur
    const list = g.ownerId == null || owners.some(o => o.id === g.ownerId)
      ? owners : [...owners, { id: g.ownerId, displayName: g.ownerName }];
    return `<select name="ownerId"><option value=""${g.ownerId == null ? ' selected' : ''}>Club</option>${
      list.map(o => `<option value="${o.id}"${o.id === g.ownerId ? ' selected' : ''}>${esc(o.displayName)}</option>`).join('')}</select>`;
  };

  panel.innerHTML = `
    <p id="galleries-msg" class="muted" role="status"></p>
    ${can(ME, 'gallery:create') ? `
    <p><button class="toggle" data-toggle="gal-new">+ Nouvelle galerie</button></p>
    <section class="card" id="gal-new" hidden>
      <h2>Nouvelle galerie</h2>
      <form id="gal-form">
        <div class="field"><label for="gal-g-title">Titre</label><input id="gal-g-title" name="title" maxlength="120" required></div>
        <fieldset class="field">
          <legend>Propriétaire</legend>
          <label class="check"><input type="radio" name="owner" value="club" checked> Galerie du club</label>
          <label class="check"><input type="radio" name="owner" value="personnelle"> Galerie personnelle</label>
        </fieldset>
        <div class="field"><label for="gal-g-visibility">Visibilité</label><select id="gal-g-visibility" name="visibility">${
          Object.entries(GALLERY_VISIBILITY_LABELS).map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></div>
        <div class="field"><label for="gal-g-upload">Qui peut déposer des photos</label><select id="gal-g-upload" name="uploadAccess">${
          Object.entries(GALLERY_UPLOAD_LABELS).map(([v, l]) => `<option value="${v}"${v === 'membres' ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <button type="submit">Créer la galerie</button>
        <span id="gal-form-msg" class="muted" role="status"></span>
      </form>
    </section>` : ''}
    ${galleries.length ? `<div class="table-wrap"><table>
      <thead><tr><th></th><th>Nom</th><th>Visibilité</th><th>Qui peut déposer</th><th>Propriétaire</th><th>Photos</th><th></th></tr></thead>
      <tbody>${galleries.map(g => `
        <tr data-gallery="${g.id}"${g.visibility === 'personne' ? ' class="gallery-hidden"' : ''}>
          <td class="drag-handle" title="Glisser pour changer l'ordre d'affichage">⋮⋮</td>
          <td><input name="title" value="${esc(g.title)}"></td>
          <td>${select('visibility', GALLERY_VISIBILITY_LABELS, g.visibility)}</td>
          <td>${select('uploadAccess', GALLERY_UPLOAD_LABELS, g.uploadAccess)}</td>
          <td>${ownerSelect(g)}</td>
          <td>${g.photoCount}</td>
          <td><button type="button" class="secondary" data-del-gallery="${g.id}">Supprimer</button></td>
        </tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">Aucune galerie.</p>'}
    <p class="inline pager">
      <label>Lignes par page <select id="gal-size">${GALLERY_PAGE_SIZES.map(n =>
        `<option value="${n}"${n === galleryPageSize ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <span id="gal-range" class="muted"></span>
      <button type="button" class="secondary" id="gal-first" aria-label="Première page">«</button>
      <button type="button" class="secondary" id="gal-prev" aria-label="Page précédente">‹</button>
      <span id="gal-page"></span>
      <button type="button" class="secondary" id="gal-next" aria-label="Page suivante">›</button>
      <button type="button" class="secondary" id="gal-last" aria-label="Dernière page">»</button>
    </p>`;

  const msg = $('#galleries-msg');
  if (flash) say(msg, flash.text, flash.ok);

  // Valeurs enregistrées (référence pour repérer les modifications) et ordre enregistré
  const saved = new Map(galleries.map(g => [g.id, {
    title: g.title, visibility: g.visibility, uploadAccess: g.uploadAccess, ownerId: g.ownerId == null ? null : g.ownerId,
  }]));
  const rowEls = () => [...panel.querySelectorAll('tr[data-gallery]')];
  const idOf = r => Number(r.dataset.gallery);
  const orderKey = () => rowEls().map(idOf).join(',');
  let savedOrder = orderKey();

  // Affiche la page courante : toutes les lignes restent dans le DOM (l'ordre complet est conservé)
  const renderPage = () => {
    const rows = rowEls();
    const pages = Math.max(1, Math.ceil(rows.length / galleryPageSize));
    galleryPage = Math.min(Math.max(1, galleryPage), pages);
    const start = (galleryPage - 1) * galleryPageSize;
    rows.forEach((r, i) => { r.hidden = i < start || i >= start + galleryPageSize; });
    $('#gal-range').textContent = rows.length
      ? `${start + 1}–${Math.min(start + galleryPageSize, rows.length)} sur ${rows.length}`
      : 'Aucune galerie';
    $('#gal-page').textContent = `Page ${galleryPage} / ${pages}`;
    $('#gal-first').disabled = galleryPage <= 1;
    $('#gal-prev').disabled = galleryPage <= 1;
    $('#gal-next').disabled = galleryPage >= pages;
    $('#gal-last').disabled = galleryPage >= pages;
  };
  $('#gal-size').addEventListener('change', e => {
    galleryPageSize = Number(e.target.value);
    try { localStorage.setItem('admin-galleries-page-size', String(galleryPageSize)); } catch (err) { /* navigation privée : pas de mémorisation */ }
    galleryPage = 1;
    renderPage();
  });
  $('#gal-first').addEventListener('click', () => { galleryPage = 1; renderPage(); });
  $('#gal-prev').addEventListener('click', () => { galleryPage -= 1; renderPage(); });
  $('#gal-next').addEventListener('click', () => { galleryPage += 1; renderPage(); });
  $('#gal-last').addEventListener('click', () => { galleryPage = Math.ceil(rowEls().length / galleryPageSize); renderPage(); });
  renderPage();

  const current = r => ({
    title: r.querySelector('[name="title"]').value,
    visibility: r.querySelector('[name="visibility"]').value,
    uploadAccess: r.querySelector('[name="uploadAccess"]').value,
    ownerId: r.querySelector('[name="ownerId"]').value === '' ? null : Number(r.querySelector('[name="ownerId"]').value),
  });
  const rowChanged = r => {
    const ref = saved.get(idOf(r));
    const cur = current(r);
    return Object.keys(cur).some(k => cur[k] !== ref[k]);
  };

  // Champs modifiés en rouge, ordre modifié visible, boutons actifs seulement s'il y a quelque chose à enregistrer
  const refresh = () => {
    let dirty = orderKey() !== savedOrder;
    rowEls().forEach(r => {
      const ref = saved.get(idOf(r));
      const cur = current(r);
      Object.keys(cur).forEach(k => {
        const changed = cur[k] !== ref[k];
        r.querySelector(`[name="${k}"]`).classList.toggle('is-dirty', changed);
        if (changed) dirty = true;
      });
    });
    const table = panel.querySelector('table');
    if (table) table.classList.toggle('order-dirty', orderKey() !== savedOrder);
    refreshSaveBar();
    return dirty;
  };

  // Une galerie « personne » ne bouge qu'à l'enregistrement (rechargement du tableau)
  panel.addEventListener('input', refresh);
  panel.addEventListener('change', refresh);

  // Glisser-déposer : l'ordre du tableau est l'ordre d'affichage. On ne déplace une ligne que dans son groupe.
  const groupOf = r => (r.classList.contains('gallery-hidden') ? 'hidden' : 'shown');
  let dragged = null;
  panel.querySelectorAll('.drag-handle').forEach(handle => {
    const row = handle.closest('tr');
    handle.addEventListener('mousedown', () => { row.draggable = true; });
    row.addEventListener('mouseup', () => { row.draggable = false; });
    row.addEventListener('dragstart', e => {
      dragged = row;
      row.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', row.dataset.gallery);
    });
    row.addEventListener('dragover', e => {
      if (!dragged || dragged === row || groupOf(dragged) !== groupOf(row)) return;
      e.preventDefault();
      const box = row.getBoundingClientRect();
      row.parentNode.insertBefore(dragged, e.clientY > box.top + box.height / 2 ? row.nextSibling : row);
    });
    row.addEventListener('dragend', () => {
      row.draggable = false;
      row.classList.remove('dragging');
      dragged = null;
      refresh();
      renderPage();
    });
  });

  // Enregistrement global : modifications de lignes, puis ordre
  const saveGalleries = async () => {
    try {
      for (const r of rowEls().filter(rowChanged)) {
        await api(`/admin/galleries/${idOf(r)}`, { method: 'PATCH', body: current(r) });
        saved.set(idOf(r), current(r));
      }
      if (orderKey() !== savedOrder) {
        await api('/admin/galleries/order', { method: 'PUT', body: { ids: rowEls().map(idOf) } });
        savedOrder = orderKey();
      }
      TAB_LOADERS.galleries({ text: 'Modifications enregistrées.', ok: true });
    } catch (err) {
      // Les lignes déjà enregistrées restent enregistrées ; les autres gardent leurs modifications
      say(msg, err.message);
      refresh();
    }
  };
  const undoGalleries = () => TAB_LOADERS.galleries({ text: 'Modifications annulées.', ok: true });
  trackChanges(panel, { isDirty: () => orderKey() !== savedOrder || rowEls().some(rowChanged), save: saveGalleries, cancel: undoGalleries });

  // Création : refusée tant que le tableau a des modifications non enregistrées (le rechargement les effacerait)
  const newForm = panel.querySelector('#gal-form');
  if (newForm) {
    // Galerie du club : les membres autorisés peuvent déposer. Galerie personnelle : propriétaire seul.
    newForm.querySelectorAll('[name="owner"]').forEach(radio => radio.addEventListener('change', () => {
      newForm.elements.uploadAccess.value = radio.value === 'personnelle' ? 'proprietaire' : 'membres';
    }));
    newForm.addEventListener('submit', async e => {
      e.preventDefault();
      if (refresh()) return say(msg, 'Enregistre ou annule les modifications avant de créer une galerie.');
      try {
        await api('/galleries', {
          method: 'POST',
          body: {
            title: newForm.elements.title.value,
            visibility: newForm.elements.visibility.value,
            uploadAccess: newForm.elements.uploadAccess.value,
            club: newForm.querySelector('[name="owner"]:checked').value === 'club',
          },
        });
        TAB_LOADERS.galleries({ text: 'Galerie créée.', ok: true });
      } catch (err) {
        say(panel.querySelector('#gal-form-msg'), err.message);
      }
    });
  }

  // Suppression : demande d'abord de tout enregistrer, puis avertissement et mot de passe
  panel.querySelectorAll('[data-del-gallery]').forEach(btn => btn.addEventListener('click', async () => {
    if (refresh()) return say(msg, 'Enregistre ou annule les modifications avant de supprimer une galerie.');
    const g = byId.get(Number(btn.dataset.delGallery));
    const removed = await askModal({
      title: 'Supprimer cette galerie ?',
      text: `<p>La galerie <strong>${esc(g.title)}</strong> va être supprimée définitivement.</p>
        <ul>
          <li>${g.photoCount ? `Ses ${g.photoCount} photo(s) seront effacées de la base de données.` : 'Elle ne contient aucune photo.'}</li>
          <li>Leurs fichiers seront effacés du serveur : RAW, aperçus, miniatures et JPEG complets.</li>
          <li><strong>Cette action est irréversible.</strong></li>
        </ul>`,
      confirmLabel: 'Supprimer définitivement',
      danger: true,
      password: true,
      onConfirm: async password => {
        if (!password) throw new Error('Saisis ton mot de passe pour confirmer.');
        await api(`/admin/galleries/${g.id}`, { method: 'DELETE', body: { password } });
      },
    });
    if (removed) TAB_LOADERS.galleries({ text: 'Galerie supprimée.', ok: true });
  }));
};

// ---------- Onglet Concours (administration) ----------
const CONTEST_STATUS_LABELS = { brouillon: 'Brouillon', ouvert: 'Ouvert', pause: 'En pause', clos: 'Clos', archive: 'Archivé' };
// Statuts proposés dans la liste déroulante : le statut actuel et son ou ses voisins autorisés
const CONTEST_CHOICES = { brouillon: ['brouillon', 'ouvert'], ouvert: ['ouvert', 'pause', 'clos'], pause: ['pause', 'ouvert', 'clos'], clos: ['clos', 'ouvert', 'archive'], archive: ['archive'] };
const CONTEST_NEXT_STATUS = { brouillon: 'ouvert', ouvert: 'clos' };
const CONTEST_NOTES_LABELS = { fin: 'À la fin', pendant: 'Pendant' };
const CONTEST_PAGE_SIZES = [10, 20, 50, 100];
let contestPage = 1;
let contestPageSize = (() => {
  try {
    const v = Number(localStorage.getItem('admin-contests-page-size'));
    return CONTEST_PAGE_SIZES.includes(v) ? v : 10;
  } catch (err) { return 10; }
})();

const sortedIds = ids => [...ids].sort((a, b) => a - b);
const participantsValue = (memberIds, jurorIds) => JSON.stringify({ memberIds: sortedIds(memberIds), jurorIds: sortedIds(jurorIds) });

// Choix des participants : membres invités et jurés, toujours visibles. La case, à côté de « Jurés »,
// affiche les membres dans la liste des jurés (pour les choisir comme jurés) ou les cache.
// Résout { memberIds, jurorIds }, ou null si annulé.
function openParticipantsModal(people, memberIds, jurorIds) {
  return new Promise(resolve => {
    const chosen = { members: new Set(memberIds), jurors: new Set(jurorIds) };
    const eligible = people.filter(u => MEMBER_ROLES.includes(u.role));
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `<div class="modal-box upload-box" role="dialog" aria-modal="true" aria-labelledby="participants-title">
        <h2 id="participants-title">Participants</h2>
        <h3>Membres invités</h3>
        <div class="checks" data-list="members"></div>
        <div class="inline" style="justify-content:space-between">
          <h3>Jurés</h3>
          <label class="check"><input type="checkbox" data-show-members> Afficher les membres comme jurés</label>
        </div>
        <div class="checks" data-list="jurors"></div>
        <p class="inline">
          <button type="button" data-ok>Appliquer</button>
          <button type="button" class="secondary" data-cancel>Annuler</button>
        </p>
      </div>`;
    document.body.appendChild(overlay);
    const showMembers = () => overlay.querySelector('[data-show-members]').checked;
    const jurorCandidates = () => (showMembers() ? people : people.filter(u => !MEMBER_ROLES.includes(u.role)));
    const boxes = (users, set) => users.map(u => `<label class="check"><input type="checkbox" value="${u.id}"${set.has(u.id) ? ' checked' : ''}> ${esc(u.displayName)} <span class="muted">(${esc(u.role)})</span></label>`).join('');
    const renderJurors = () => {
      overlay.querySelector('[data-list="jurors"]').innerHTML = boxes(jurorCandidates(), chosen.jurors);
    };
    overlay.querySelector('[data-list="members"]').innerHTML = boxes(eligible, chosen.members);
    renderJurors();
    overlay.addEventListener('change', e => {
      if (e.target.matches('[data-show-members]')) return renderJurors();
      if (e.target.matches('[data-list="members"] input')) {
        const id = Number(e.target.value);
        if (e.target.checked) chosen.members.add(id); else chosen.members.delete(id);
      } else if (e.target.matches('[data-list="jurors"] input')) {
        const id = Number(e.target.value);
        if (e.target.checked) chosen.jurors.add(id); else chosen.jurors.delete(id);
      }
    });
    const close = result => { document.removeEventListener('keydown', onKey); overlay.remove(); resolve(result); };
    const onKey = e => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    overlay.querySelector('[data-cancel]').addEventListener('click', () => close(null));
    overlay.querySelector('[data-ok]').addEventListener('click', () => close({ memberIds: [...chosen.members], jurorIds: [...chosen.jurors] }));
  });
}

TAB_LOADERS.contests = async (flash = null) => {
  const [{ contests }, { users }] = await Promise.all([api('/admin/contests'), api('/contests/people')]);
  const panel = document.querySelector('[data-panel="contests"]');
  const byId = new Map(contests.map(c => [c.id, c]));
  const select = (name, options, selected, disabled) => `<select name="${name}"${disabled ? ' disabled' : ''}>${options
    .map(([v, l]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const statusOptions = c => CONTEST_CHOICES[c.status].map(s => [s, CONTEST_STATUS_LABELS[s]]);
  const countLabel = (m, j) => `${m} membre(s) · ${j} juré(s)`;
  const dateField = (name, iso, disabled) => `<input type="datetime-local" name="${name}" value="${toLocalInput(iso)}"${disabled ? ' disabled' : ''}>`;
  const notesOptions = Object.entries(CONTEST_NOTES_LABELS);
  const emptyParticipants = '{"memberIds":[],"jurorIds":[]}';

  panel.innerHTML = `
    <p><button type="button" class="toggle" data-toggle="con-new">+ Nouveau concours</button></p>
    <section class="card" id="con-new" hidden>
      <h2>Nouveau concours</h2>
      <form id="con-form">
        <div class="field"><label for="con-f-title">Titre</label><input id="con-f-title" name="title" maxlength="120" required></div>
        <div class="field"><label for="con-f-notes">Visibilité des notes</label><select id="con-f-notes" name="notesVisibility">${notesOptions.map(([v, l]) => `<option value="${v}"${v === 'fin' ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <div class="field"><label for="con-f-quota">Photos maximum par participant (facultatif)</label><input id="con-f-quota" name="maxPhotos" type="number" min="1" max="1000" step="1" placeholder="Illimité"></div>
        <div class="field"><label for="con-f-opens">Ouverture automatique (facultatif)</label><input id="con-f-opens" name="opensAt" type="datetime-local"></div>
        <div class="field"><label for="con-f-closes">Clôture automatique (facultatif)</label><input id="con-f-closes" name="closesAt" type="datetime-local"></div>
        <p class="muted">Ouverture automatique : le concours s'ouvre à cette date si tous les jurés sont désignés. Clôture automatique : il se ferme à cette date.</p>
        <p class="inline">
          <button type="button" class="secondary" data-pick-new>Membres invités et jurés</button>
          <span id="con-f-count" class="muted">${countLabel(0, 0)}</span>
          <input type="hidden" name="participants" value='${emptyParticipants}'>
        </p>
        <p class="inline"><button type="submit">Créer le concours</button> <span id="con-f-msg" class="muted" role="status"></span></p>
      </form>
    </section>
    <p id="contests-msg" class="muted" role="status"></p>
    ${contests.length ? `<div class="table-wrap"><table>
      <thead><tr><th></th><th>Titre</th><th>Statut</th><th>Visibilité des notes</th><th>Ouverture</th><th>Clôture</th><th>Photos max / participant</th><th>Participants</th><th>Photos</th><th></th></tr></thead>
      <tbody>${contests.map(c => {
        const closed = c.status === 'clos' || c.status === 'archive';
        const draft = c.status === 'brouillon';
        return `
        <tr data-contest="${c.id}"${c.status === 'archive' ? ' class="is-archived"' : ''}>
          <td class="drag-handle" title="Glisser pour changer l'ordre d'affichage">⋮⋮</td>
          <td><input name="title" value="${esc(c.title)}"${closed ? ' disabled' : ''}></td>
          <td>${select('status', statusOptions(c), c.status, false)}</td>
          <td>${select('notesVisibility', notesOptions, c.notesVisibility, closed)}</td>
          <td>${dateField('opensAt', c.opensAt, closed)}</td>
          <td>${dateField('closesAt', c.closesAt, closed)}</td>
          <td><input type="number" name="maxPhotos" min="1" max="1000" step="1" value="${c.maxPhotos ?? ''}" placeholder="Illimité" style="width:6em"${closed ? ' disabled' : ''}></td>
          <td>
            <button type="button" class="secondary" data-participants="${c.id}"${closed ? ' disabled' : ''}>${countLabel(c.memberIds.length, c.jurorIds.length)}</button>
            <input type="hidden" name="participants" value="${esc(participantsValue(c.memberIds, c.jurorIds))}">
          </td>
          <td>${c.photoCount}</td>
          <td><button type="button" class="secondary" data-menu="${c.id}" aria-label="Actions du concours">…</button></td>
        </tr>`;
      }).join('')}
      </tbody></table></div>` : '<p class="muted">Aucun concours.</p>'}
    <p class="inline pager">
      <label>Lignes par page <select id="con-size">${CONTEST_PAGE_SIZES.map(n =>
        `<option value="${n}"${n === contestPageSize ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <span id="con-range" class="muted"></span>
      <button type="button" class="secondary" id="con-first" aria-label="Première page">«</button>
      <button type="button" class="secondary" id="con-prev" aria-label="Page précédente">‹</button>
      <span id="con-page"></span>
      <button type="button" class="secondary" id="con-next" aria-label="Page suivante">›</button>
      <button type="button" class="secondary" id="con-last" aria-label="Dernière page">»</button>
    </p>`;

  const msg = $('#contests-msg');
  if (flash) say(msg, flash.text, flash.ok);
  const rowEls = () => [...panel.querySelectorAll('tr[data-contest]')];

  // Pagination : toutes les lignes restent dans le DOM, seule la page courante est affichée
  const renderPage = () => {
    const rows = rowEls();
    const pages = Math.max(1, Math.ceil(rows.length / contestPageSize));
    contestPage = Math.min(Math.max(1, contestPage), pages);
    const start = (contestPage - 1) * contestPageSize;
    rows.forEach((r, i) => { r.hidden = i < start || i >= start + contestPageSize; });
    $('#con-range').textContent = rows.length
      ? `${start + 1}–${Math.min(start + contestPageSize, rows.length)} sur ${rows.length}`
      : 'Aucun concours';
    $('#con-page').textContent = `Page ${contestPage} / ${pages}`;
    $('#con-first').disabled = contestPage <= 1;
    $('#con-prev').disabled = contestPage <= 1;
    $('#con-next').disabled = contestPage >= pages;
    $('#con-last').disabled = contestPage >= pages;
  };
  $('#con-size').addEventListener('change', e => {
    contestPageSize = Number(e.target.value);
    try { localStorage.setItem('admin-contests-page-size', String(contestPageSize)); } catch (err) { /* navigation privée */ }
    contestPage = 1;
    renderPage();
  });
  $('#con-first').addEventListener('click', () => { contestPage = 1; renderPage(); });
  $('#con-prev').addEventListener('click', () => { contestPage -= 1; renderPage(); });
  $('#con-next').addEventListener('click', () => { contestPage += 1; renderPage(); });
  $('#con-last').addEventListener('click', () => { contestPage = Math.ceil(rowEls().length / contestPageSize); renderPage(); });
  renderPage();

  // Valeurs enregistrées de chaque ligne : référence pour repérer les modifications
  const saved = new Map(rowEls().map(r => [Number(r.dataset.contest), changeValues(r)]));
  // Ordre d'affichage (glisser-déposer) : l'ordre du tableau est celui des concours sur le site ; les archivés restent en bas
  const orderKey = () => rowEls().map(r => Number(r.dataset.contest)).join(',');
  let savedOrder = orderKey();
  const groupOf = r => (r.classList.contains('is-archived') ? 'archived' : 'shown');
  let dragged = null;
  panel.querySelectorAll('.drag-handle').forEach(handle => {
    const row = handle.closest('tr');
    handle.addEventListener('mousedown', () => { row.draggable = true; });
    row.addEventListener('mouseup', () => { row.draggable = false; });
    row.addEventListener('dragstart', e => {
      dragged = row;
      row.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', row.dataset.contest);
    });
    row.addEventListener('dragover', e => {
      if (!dragged || dragged === row || groupOf(dragged) !== groupOf(row)) return;
      e.preventDefault();
      const box = row.getBoundingClientRect();
      row.parentNode.insertBefore(dragged, e.clientY > box.top + box.height / 2 ? row.nextSibling : row);
    });
    row.addEventListener('dragend', () => {
      row.draggable = false;
      row.classList.remove('dragging');
      dragged = null;
      refreshSaveBar();
      renderPage();
    });
  });
  const rowChanged = r => !sameValues(changeValues(r), saved.get(Number(r.dataset.contest)));

  // Enregistrement : une requête par concours modifié. Les paramètres figés (concours ouvert ou clos) ne sont pas envoyés.
  const saveContests = async () => {
    try {
      // Ordre d'affichage modifié par glisser-déposer : enregistré avec les concours
      if (orderKey() !== savedOrder) {
        await api('/admin/contests/order', { method: 'PUT', body: { ids: rowEls().map(r => Number(r.dataset.contest)) } });
        savedOrder = orderKey();
      }
      for (const r of rowEls().filter(rowChanged)) {
        const c = byId.get(Number(r.dataset.contest));
        const v = name => r.querySelector(`[name="${name}"]`);
        const draft = c.status === 'brouillon';
        const body = {};
        if (v('title').value !== c.title) body.title = v('title').value;
        if (v('status').value !== c.status) body.status = v('status').value;
        if (v('notesVisibility').value !== c.notesVisibility) body.notesVisibility = v('notesVisibility').value;
        if (v('maxPhotos').value !== String(c.maxPhotos ?? '')) body.maxPhotos = v('maxPhotos').value === '' ? null : Number(v('maxPhotos').value);
        if (v('opensAt').value !== toLocalInput(c.opensAt)) body.opensAt = fromLocalInput(v('opensAt').value);
        if (v('closesAt').value !== toLocalInput(c.closesAt)) body.closesAt = fromLocalInput(v('closesAt').value);
        const now = JSON.parse(v('participants').value);
        const before = JSON.parse(participantsValue(c.memberIds, c.jurorIds));
        if (JSON.stringify(now.memberIds) !== JSON.stringify(before.memberIds)) body.memberIds = now.memberIds;
        if (JSON.stringify(now.jurorIds) !== JSON.stringify(before.jurorIds)) body.jurorIds = now.jurorIds;
        await api(`/contests/${c.id}`, { method: 'PATCH', body });
        saved.set(c.id, changeValues(r));
      }
      TAB_LOADERS.contests({ text: 'Modifications enregistrées.', ok: true });
    } catch (err) {
      // Les concours déjà enregistrés le restent ; les autres gardent leurs modifications
      say(msg, err.message);
    }
  };
  trackChanges(panel, {
    isDirty: () => orderKey() !== savedOrder || rowEls().some(rowChanged),
    save: saveContests,
    cancel: () => TAB_LOADERS.contests({ text: 'Modifications annulées.', ok: true }),
  });

  // Création d'un concours
  const form = panel.querySelector('#con-form');
  const newPicked = () => JSON.parse(form.elements.participants.value);
  panel.querySelector('[data-pick-new]').addEventListener('click', async () => {
    const now = newPicked();
    const picked = await openParticipantsModal(users, now.memberIds, now.jurorIds);
    if (!picked) return;
    form.elements.participants.value = participantsValue(picked.memberIds, picked.jurorIds);
    $('#con-f-count').textContent = countLabel(picked.memberIds.length, picked.jurorIds.length);
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    const p = newPicked();
    const quota = f.elements.maxPhotos.value;
    try {
      await api('/contests', {
        method: 'POST',
        body: {
          title: f.elements.title.value,
          notesVisibility: f.elements.notesVisibility.value,
          maxPhotos: quota === '' ? null : Number(quota),
          opensAt: fromLocalInput(f.elements.opensAt.value),
          closesAt: fromLocalInput(f.elements.closesAt.value),
          memberIds: p.memberIds,
          jurorIds: p.jurorIds,
        },
      });
      TAB_LOADERS.contests({ text: 'Concours créé.', ok: true });
    } catch (err) {
      say($('#con-f-msg'), err.message);
    }
  });

  // Participants : ouvre le choix, puis la modification passe par la barre flottante
  panel.querySelectorAll('[data-participants]').forEach(btn => btn.addEventListener('click', async () => {
    const id = Number(btn.dataset.participants);
    const hidden = panel.querySelector(`tr[data-contest="${id}"] [name="participants"]`);
    const now = JSON.parse(hidden.value);
    const picked = await openParticipantsModal(users, now.memberIds, now.jurorIds);
    if (!picked) return;
    hidden.value = participantsValue(picked.memberIds, picked.jurorIds);
    btn.textContent = countLabel(picked.memberIds.length, picked.jurorIds.length);
    refreshSaveBar();
  }));

  // Actions d'un concours (menu « … ») : ouvrir, clôturer, voir la galerie, transformer en galerie standard, supprimer.
  // Chaque action passe après l'enregistrement des modifications en attente.
  const convertContest = async c => {
    const done = await askModal({
      title: 'Transformer en galerie standard ?',
      text: `<p>Le concours <strong>${esc(c.title)}</strong> devient une galerie standard. Sa galerie et ses photos restent.</p>
        <ul>
          <li>Le concours n'apparaîtra plus dans l'onglet Concours, et ses notes ne seront plus affichées comme un concours.</li>
          <li><strong>Cette action est irréversible : il n'y a aucun retour possible vers un concours.</strong></li>
        </ul>`,
      confirmLabel: 'Transformer définitivement',
      danger: true,
      onConfirm: async () => { await api(`/contests/${c.id}/convert`, { method: 'POST' }); },
    });
    if (done) TAB_LOADERS.contests({ text: 'Galerie transformée.', ok: true });
  };
  const setContestStatus = async (c, status) => {
    const copy = {
      'brouillon>ouvert': {
        title: 'Ouvrir le concours ?', confirm: 'Ouvrir', done: 'Concours ouvert.',
        text: `<p>Le concours <strong>${esc(c.title)}</strong> s'ouvre : les membres invités peuvent déposer leurs photos, et les jurés noter.</p>`,
      },
      'ouvert>pause': {
        title: 'Mettre le concours en pause ?', confirm: 'Mettre en pause', done: 'Concours mis en pause.',
        text: `<p>Le concours <strong>${esc(c.title)}</strong> est mis en pause : plus aucun dépôt ni aucune note jusqu'à sa reprise.</p>`,
      },
      'pause>ouvert': {
        title: 'Reprendre le concours ?', confirm: 'Reprendre', done: 'Concours repris.',
        text: `<p>Le concours <strong>${esc(c.title)}</strong> reprend : les dépôts et les notes sont de nouveau possibles.</p>`,
      },
      'ouvert>clos': {
        title: 'Clôturer le concours ?', confirm: 'Clôturer', done: 'Concours clôturé.',
        text: `<p>Le concours <strong>${esc(c.title)}</strong> se clôt : plus aucun dépôt ni aucune note. Les notes deviennent visibles.</p>`,
      },
      'pause>clos': {
        title: 'Clôturer le concours ?', confirm: 'Clôturer', done: 'Concours clôturé.',
        text: `<p>Le concours <strong>${esc(c.title)}</strong> se clôt : plus aucun dépôt ni aucune note. Les notes deviennent visibles.</p>`,
      },
      'clos>ouvert': {
        title: 'Rouvrir le concours ?', confirm: 'Rouvrir', done: 'Concours rouvert.',
        text: `<p>Le concours <strong>${esc(c.title)}</strong> se rouvre : les dépôts et les notes sont de nouveau possibles. Si une date de clôture automatique est passée, elle est retirée.</p>`,
      },
      'clos>archive': {
        title: 'Archiver le concours ?', confirm: 'Archiver définitivement', done: 'Concours archivé.', danger: true,
        text: `<p>Le concours <strong>${esc(c.title)}</strong> ne sera plus affiché sur le site. Il reste visible dans l'administration, en bas de la liste, avec toutes ses données.</p>
          <ul><li><strong>Cette action est irréversible : un concours archivé ne peut plus être désarchivé.</strong></li></ul>`,
      },
    };
    const info = copy[`${c.status}>${status}`];
    if (!info) return say(msg, 'Changement de statut impossible.');
    const done = await askModal({
      title: info.title,
      text: info.text,
      confirmLabel: info.confirm,
      danger: Boolean(info.danger),
      onConfirm: async () => { await api(`/contests/${c.id}`, { method: 'PATCH', body: { status } }); },
    });
    if (done) TAB_LOADERS.contests({ text: info.done, ok: true });
  };

  const deleteContest = async c => {
    const text = c.galleryKind === 'concours'
      ? `<p>Le concours <strong>${esc(c.title)}</strong> va être supprimé définitivement.</p>
         <ul>
           <li>Sa galerie et ses ${c.photoCount} photo(s) seront effacées, fichiers compris : RAW, aperçus, miniatures et JPEG complets.</li>
           <li>Les notes, les jurés et les participants seront supprimés.</li>
           <li><strong>Cette action est irréversible.</strong></li>
         </ul>`
      : `<p>Le concours <strong>${esc(c.title)}</strong> va être supprimé définitivement.</p>
         <ul>
           <li>Les notes, les jurés et les participants seront supprimés.</li>
           <li>La galerie et ses photos sont conservées.</li>
           <li><strong>Cette action est irréversible.</strong></li>
         </ul>`;
    const removed = await askModal({
      title: 'Supprimer ce concours ?',
      text,
      confirmLabel: 'Supprimer définitivement',
      danger: true,
      password: true,
      onConfirm: async password => {
        if (!password) throw new Error('Saisis ton mot de passe pour confirmer.');
        await api(`/contests/${c.id}`, { method: 'DELETE', body: { password } });
      },
    });
    if (removed) TAB_LOADERS.contests({ text: 'Concours supprimé.', ok: true });
  };

  panel.querySelectorAll('[data-menu]').forEach(btn => btn.addEventListener('click', () => {
    if (rowEls().some(rowChanged)) return say(msg, 'Enregistre ou annule les modifications avant de modifier un concours.');
    const c = byId.get(Number(btn.dataset.menu));
    const items = [];
    if (c.status === 'brouillon') items.push(['Ouvrir le concours', 'open']);
    if (c.status === 'ouvert') items.push(['Mettre en pause', 'pause'], ['Clôturer le concours', 'close']);
    if (c.status === 'pause') items.push(['Reprendre le concours', 'open'], ['Clôturer le concours', 'close']);
    items.push(['Voir la galerie', 'gallery']);
    if (c.status === 'clos') items.push(['Rouvrir le concours', 'open'], ['Archiver le concours', 'archive']);
    if ((c.status === 'clos' || c.status === 'archive') && c.galleryKind === 'concours') items.push(['Transformer en galerie standard', 'convert']);
    items.push(['Supprimer le concours', 'delete']);
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true" aria-label="Actions du concours">
        <h2>${esc(c.title)}</h2>
        <div class="menu-list">${items.map(([label, act]) => act === 'gallery'
          ? `<a href="/pages/galerie.html?id=${c.galleryId}" data-act="gallery">${esc(label)}</a>`
          : `<button type="button" data-act="${act}"${act === 'delete' ? ' class="danger-item"' : ''}>${esc(label)}</button>`).join('')}</div>
        <p class="inline"><button type="button" class="secondary" data-act="close-menu">Fermer</button></p>
      </div>`;
    document.body.appendChild(overlay);
    const close = () => { document.removeEventListener('keydown', onKey); overlay.remove(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', e => {
      if (e.target === overlay) return close();
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      close();
      if (act === 'open') setContestStatus(c, 'ouvert');
      else if (act === 'close') setContestStatus(c, 'clos');
      else if (act === 'pause') setContestStatus(c, 'pause');
      else if (act === 'archive') setContestStatus(c, 'archive');
      else if (act === 'convert') convertContest(c);
      else if (act === 'delete') deleteContest(c);
      // « gallery » : le lien suit son chemin normal ; « close-menu » : simple fermeture
    });
  }));
};


// Droits sans fonctionnalité dans l'application : masqués de l'écran (ils restent dans la base)
const HIDDEN_PERMISSIONS = ['contest:join', 'score:member', 'score:jury', 'invite:create'];

TAB_LOADERS.roles = async (flash = null) => {
  const [{ roles: allRoles }, { permissions: allPermissions }] = await Promise.all([
    api('/admin/roles'),
    api('/admin/permissions'),
  ]);
  const panel = document.querySelector('[data-panel="roles"]');
  // Le webmaster a tous les droits par définition : il n'est pas affiché
  const roles = allRoles.filter(r => r.name !== 'webmaster');
  const permissions = allPermissions.filter(p => !HIDDEN_PERMISSIONS.includes(p.code));
  // Rôles supprimables : même règle que le serveur (admin et visiteur sont protégés)
  const deletable = r => !['admin', 'visiteur'].includes(r.name);

  panel.innerHTML = `
    <p class="muted">Cochez les droits de chaque rôle. Le webmaster a tous les droits par définition.</p>
    <p id="roles-msg" class="muted" role="status"></p>
    <div class="table-wrap"><table class="roles-table">
      <thead><tr><th>Droit</th>${roles.map(r => `<th>${esc(r.label)}<br><small class="muted">${esc(r.name)}</small></th>`).join('')}</tr></thead>
      <tbody>
        <tr><td><strong>Libellé</strong></td>${roles.map(r => `<td><input name="label" data-role="${r.id}" value="${esc(r.label)}"></td>`).join('')}</tr>
        ${permissions.map(p => `<tr>
          <td>${esc(p.label)}</td>
          ${roles.map(r => `<td><input type="checkbox" name="perm" data-role="${r.id}" value="${esc(p.code)}"${r.permissions.includes(p.code) ? ' checked' : ''}></td>`).join('')}
        </tr>`).join('')}
      </tbody>
    </table></div>
    <p class="inline">${roles.filter(deletable).map(r => `<button type="button" class="secondary" data-del-role="${r.id}">Supprimer « ${esc(r.label)} »</button>`).join(' ')}</p>
    <button type="button" class="toggle" data-toggle="box-role">+ Nouveau rôle</button>
    <section class="card" id="box-role" hidden>
      <form id="new-role" class="inline">
        <input name="name" placeholder="identifiant (ex. photographe)" required>
        <input name="label" placeholder="libellé affiché" required>
        <button type="submit">Créer</button>
      </form>
    </section>`;

  const msg = $('#roles-msg');
  if (flash) say(msg, flash.text, flash.ok);

  // État enregistré de chaque rôle : libellé et droits affichés
  const readState = roleId => ({
    label: panel.querySelector(`input[name="label"][data-role="${roleId}"]`).value,
    perms: [...panel.querySelectorAll(`input[name="perm"][data-role="${roleId}"]:checked`)].map(i => i.value).sort(),
  });
  const saved = new Map(roles.map(r => [r.id, readState(r.id)]));
  const changedRoles = () => roles.filter(r => JSON.stringify(readState(r.id)) !== JSON.stringify(saved.get(r.id)));

  // Enregistrement : une requête par rôle modifié. Les droits masqués sont conservés tels quels.
  const saveRoles = async () => {
    try {
      for (const r of changedRoles()) {
        const hidden = r.permissions.filter(code => HIDDEN_PERMISSIONS.includes(code));
        const state = readState(r.id);
        await api(`/admin/roles/${r.id}`, { method: 'PATCH', body: { label: state.label, permissions: [...hidden, ...state.perms] } });
        saved.set(r.id, state);
      }
      TAB_LOADERS.roles({ text: 'Rôles enregistrés.', ok: true });
    } catch (err) {
      // Les rôles déjà enregistrés le restent ; les autres gardent leurs modifications
      say(msg, err.message);
    }
  };
  trackChanges(panel, {
    isDirty: () => changedRoles().length > 0,
    save: saveRoles,
    cancel: () => TAB_LOADERS.roles({ text: 'Modifications annulées.', ok: true }),
  });

  // Suppression d'un rôle : refusée si des utilisateurs ou des invitations l'utilisent (le serveur le vérifie)
  panel.querySelectorAll('[data-del-role]').forEach(btn => btn.addEventListener('click', async () => {
    if (changedRoles().length) return say(msg, 'Enregistre ou annule les modifications avant de supprimer un rôle.');
    const r = roles.find(x => x.id === Number(btn.dataset.delRole));
    const done = await askModal({
      title: 'Supprimer ce rôle ?',
      text: `<p>Le rôle <strong>${esc(r.label)}</strong> sera supprimé. Il ne doit être attribué à aucun utilisateur.</p>`,
      confirmLabel: 'Supprimer',
      danger: true,
      onConfirm: async () => { await api(`/admin/roles/${r.id}`, { method: 'DELETE' }); },
    });
    if (done) TAB_LOADERS.roles({ text: 'Rôle supprimé.', ok: true });
  }));

  panel.querySelector('#new-role').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/admin/roles', { method: 'POST', body: { name: f.elements.name.value, label: f.elements.label.value } });
      TAB_LOADERS.roles({ text: 'Rôle créé.', ok: true });
    } catch (err) {
      say(msg, err.message);
    }
  });
};

TAB_LOADERS.visibility = async () => {
  const [{ levels }, allRoles] = await Promise.all([api('/admin/visibility'), loadRoles()]);
  // Administrateur : toujours coché et grisé. Webmaster : colonne masquée (tous les droits).
  const roles = allRoles.filter(r => r.name !== 'webmaster');
  const panel = document.querySelector('[data-panel="visibility"]');
  panel.innerHTML = `
    <p class="muted">Pour chaque niveau de visibilité, cochez les rôles qui voient les galeries concernées.</p>
    <p id="vis-msg" class="muted" role="status"></p>
    <div style="overflow-x:auto"><table>
      <thead><tr><th>Niveau</th>${roles.map(r => `<th>${esc(r.label)}</th>`).join('')}<th></th></tr></thead>
      <tbody>${levels.map(l => `
        <tr data-level="${l.visibility}">
          <td>${esc(GALLERY_VISIBILITY_LABELS[l.visibility] || l.visibility)}</td>
          ${roles.map(r => `<td><input type="checkbox" name="role" value="${r.id}"${(r.name === 'admin' || l.roleIds.includes(r.id)) ? ' checked' : ''}${(r.name === 'admin' || l.visibility === 'personne') ? ' disabled' : ''}></td>`).join('')}
          <td>${l.visibility === 'personne' ? '<span class="muted">Aucun rôle : galerie masquée</span>' : '<button class="secondary" data-save-level="' + l.visibility + '">Enregistrer</button>'}</td>
        </tr>`).join('')}</tbody>
    </table></div>`;

  trackChanges(panel, { units: '[data-level]', saveSel: '[data-save-level]' });
  panel.querySelectorAll('[data-save-level]').forEach(btn => btn.addEventListener('click', async () => {
    const row = panel.querySelector(`[data-level="${btn.dataset.saveLevel}"]`);
    const roleIds = [...row.querySelectorAll('[name="role"]:checked')].map(i => Number(i.value));
    try {
      await api(`/admin/visibility/${btn.dataset.saveLevel}`, { method: 'PUT', body: { roleIds } });
      row.dispatchEvent(new Event('saved', { bubbles: true }));
      say($('#vis-msg'), `Niveau « ${btn.dataset.saveLevel} » enregistré.`, true);
    } catch (err) { say($('#vis-msg'), err.message); }
  }));
};

TAB_LOADERS.posts = async () => {
  const { posts } = await api('/posts/manage');
  const panel = document.querySelector('[data-panel="posts"]');
  const card = p => `
    <section class="card" data-post="${p.id}">
      <div class="field"><label>Titre</label><input name="title" value="${esc(p.title)}"></div>
      <div class="field"><label>Texte</label><textarea name="body" rows="5">${esc(p.body)}</textarea></div>
      <label class="check"><input type="checkbox" name="published"${p.published ? ' checked' : ''}> Publié</label>
      <p class="inline">
        <button data-save-post="${p.id}">Enregistrer</button>
        <button class="secondary" data-del-post="${p.id}">Supprimer</button>
      </p>
    </section>`;
  panel.innerHTML = `
    <p id="posts-msg" class="muted" role="status"></p>
    <button class="toggle" data-toggle="box-post">+ Nouveau billet</button>
    <section class="card" id="box-post" hidden>
    <form id="new-post">
      <div class="field"><label>Titre</label><input name="title" required></div>
      <div class="field"><label>Texte</label><textarea name="body" rows="5"></textarea></div>
      <label class="check"><input type="checkbox" name="published"> Publier</label>
      <p><button type="submit">Créer</button></p>
    </form>
    </section>
    ${posts.map(card).join('')}`;

  $('#new-post').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/posts', { method: 'POST', body: { title: field(f, 'title').value, body: field(f, 'body').value, published: field(f, 'published').checked } });
      TAB_LOADERS.posts();
    } catch (err) { say($('#posts-msg'), err.message); }
  });
  trackChanges(panel, { units: '[data-post]', saveSel: '[data-save-post]' });
  panel.querySelectorAll('[data-save-post]').forEach(btn => btn.addEventListener('click', async () => {
    const card = panel.querySelector(`[data-post="${btn.dataset.savePost}"]`);
    try {
      await api(`/posts/${btn.dataset.savePost}`, {
        method: 'PATCH',
        body: {
          title: card.querySelector('[name="title"]').value,
          body: card.querySelector('[name="body"]').value,
          published: card.querySelector('[name="published"]').checked,
        },
      });
      card.dispatchEvent(new Event('saved', { bubbles: true }));
      say($('#posts-msg'), 'Billet enregistré.', true);
    } catch (err) { say($('#posts-msg'), err.message); }
  }));
  panel.querySelectorAll('[data-del-post]').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('Supprimer ce billet ?')) return;
    await api(`/posts/${btn.dataset.delPost}`, { method: 'DELETE' }).catch(() => {});
    TAB_LOADERS.posts();
  }));
};

// ---------- Accueil : administration de la grille, des modules et des évènements ----------
const toLocalInput = iso => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const fromLocalInput = v => (v ? new Date(v).toISOString() : null);

// Champs de réglages propres à chaque type de module
function moduleParamFields(type, p, posts, contests) {
  const titre = `<div class="field"><label>Titre affiché (facultatif)</label><input name="titre" maxlength="80" value="${esc(p.titre || '')}"></div>`;
  const num = (name, label, val, min, max) => `<div class="field"><label>${label}</label><input type="number" name="${name}" value="${val}" min="${min}" max="${max}"></div>`;
  switch (type) {
    case 'liens': {
      const lines = (p.items || []).map(i => `${i.titre} | ${i.url} | ${i.description || ''}`).join('\n');
      return titre + `<div class="field"><label>Liens : une ligne par lien, au format « Titre | https://adresse | description »</label>
        <textarea name="liens" rows="5" placeholder="Fédération photo | https://example.org | Adhésion et assurance">${esc(lines)}</textarea></div>`;
    }
    case 'resultats': {
      const closed = contests.filter(c => c.status === 'clos');
      return titre + num('nombre', 'Nombre de photos classées', p.nombre || 3, 1, 10)
        + `        <div class="field"><label>Concours</label><select name="concoursId">
            <option value="">Le dernier concours clôturé</option>
            ${closed.map(c => `<option value="${c.id}"${c.id === p.concoursId ? ' selected' : ''}>${esc(c.title)}</option>`).join('')}
          </select></div>`;
    }
    case 'calendrier':
      return titre + num('nombre', 'Évènements à venir affichés', p.nombre || 5, 1, 10);
    case 'carrousel':
      return titre + num('nombre', 'Nombre de photos', p.nombre || 8, 1, 20)
        + num('intervalle', 'Secondes entre deux photos', p.intervalle || 6, 3, 60);
    case 'billets':
      return titre + num('nombre', 'Nombre de billets affichés', p.nombre || 3, 1, 10);
    case 'billet': {
      const options = [...posts];
      if (p.postId && !options.some(b => b.id === p.postId)) options.push({ id: p.postId, title: `Billet n° ${p.postId}`, published: true });
      return titre + `<div class="field"><label>Billet affiché</label><select name="postId">
        <option value="">Le dernier billet publié</option>
        ${options.map(b => `<option value="${b.id}"${b.id === p.postId ? ' selected' : ''}>${esc(b.title)}${b.published ? '' : ' (brouillon)'}</option>`).join('')}
        </select></div>`;
    }
    case 'texte':
      return titre + `<div class="field"><label>Texte</label><textarea name="contenu" rows="4" maxlength="5000">${esc(p.contenu || '')}</textarea></div>`;
    default:
      return titre;
  }
}

// Réglages lus dans la carte d'un module, dans la forme attendue par le serveur
function readModuleParams(type, card) {
  const v = name => { const el = card.querySelector(`[name="${name}"]`); return el ? el.value : undefined; };
  const params = { titre: v('titre') };
  if (['calendrier', 'carrousel', 'billets', 'resultats'].includes(type)) params.nombre = Number(v('nombre'));
  if (type === 'carrousel') params.intervalle = Number(v('intervalle'));
  if (type === 'billet') params.postId = v('postId') ? Number(v('postId')) : null;
  if (type === 'texte') params.contenu = v('contenu');
  if (type === 'resultats') {
    params.classement = 'jury';
    params.concoursId = v('concoursId') ? Number(v('concoursId')) : null;
  }
  if (type === 'liens') {
    // Une ligne par lien : « Titre | adresse | description » ; les lignes vides sont ignorées
    params.items = (v('liens') || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      const [titre = '', url = '', ...rest] = l.split('|').map(s => s.trim());
      return { titre, url, description: rest.join(' | ') };
    });
  }
  return params;
}

// Aperçu de la grille : les modules activés, à leur place
function gridPreviewHTML(modules, grid) {
  const on = modules.filter(m => m.enabled);
  if (!on.length) return '<p class="muted">Aucun module activé.</p>';
  const rowH = Math.max(24, Math.round(grid.rowHeight / 2));
  return `<div class="home-grid" style="--cols:${grid.columns};--row-h:${rowH}px">${on.map(m => `
    <div class="hm hm-preview" style="${placeStyle(m)}">
      <strong>${esc(MODULE_LABELS[m.type])}</strong>
      <span class="muted">${esc((m.params && m.params.titre) || '')}</span>
    </div>`).join('')}</div>`;
}

TAB_LOADERS.home = async () => {
  const panel = document.querySelector('[data-panel="home"]');
  const [{ hero, grid, modules, types }, { posts }, eventsData, { contests }] = await Promise.all([
    api('/home/manage'),
    can(ME, 'post:manage') ? api('/posts/manage') : Promise.resolve({ posts: [] }),
    can(ME, 'post:manage') ? api('/home/events') : Promise.resolve({ events: [] }),
    api('/contests').catch(() => ({ contests: [] })),
  ]);

  const moduleCard = m => `
    <section class="card" data-module="${m.id}">
      <h3>${esc(MODULE_LABELS[m.type])} <span class="badge">${m.enabled ? 'affiché' : 'masqué'}</span></h3>
      <label class="check"><input type="checkbox" name="enabled"${m.enabled ? ' checked' : ''}> Afficher sur la page d’accueil</label>
      <div class="checks">
        <div class="field"><label>Colonne de départ (0 = à gauche)</label><input type="number" name="x" value="${m.x}" min="0" max="${grid.columns - 1}"></div>
        <div class="field"><label>Ligne de départ (0 = en haut)</label><input type="number" name="y" value="${m.y}" min="0" max="59"></div>
        <div class="field"><label>Largeur (cases)</label><input type="number" name="w" value="${m.w}" min="1" max="${grid.columns}"></div>
        <div class="field"><label>Hauteur (cases)</label><input type="number" name="h" value="${m.h}" min="1" max="60"></div>
      </div>
      ${moduleParamFields(m.type, m.params || {}, posts, contests)}
      <p class="inline">
        <button data-save-module="${m.id}">Enregistrer</button>
        <button class="secondary" data-del-module="${m.id}">Supprimer</button>
      </p>
    </section>`;

  const eventCard = e => `
    <section class="card" data-event="${e.id}">
      <div class="field"><label>Titre</label><input name="title" maxlength="120" value="${esc(e.title)}"></div>
      <div class="checks">
        <div class="field"><label>Début</label><input type="datetime-local" name="startsAt" value="${toLocalInput(e.startsAt)}"></div>
        <div class="field"><label>Fin (facultatif)</label><input type="datetime-local" name="endsAt" value="${toLocalInput(e.endsAt)}"></div>
        <div class="field"><label>Lieu</label><input name="location" maxlength="120" value="${esc(e.location || '')}"></div>
      </div>
      <p class="inline">
        <button data-save-event="${e.id}">Enregistrer</button>
        <button class="secondary" data-del-event="${e.id}">Supprimer</button>
      </p>
    </section>`;

  const nextY = modules.reduce((max, m) => Math.max(max, m.y + m.h), 0);
  panel.innerHTML = `
    <p id="home-msg" class="muted" role="status"></p>

    <section class="card">
      <h2>Bannière</h2>
      <form id="hero-form">
        <div class="field"><label>Titre (vide = nom du club)</label><input name="titre" maxlength="80" value="${esc(hero.titre)}"></div>
        <div class="field"><label>Sous-titre</label><input name="sousTitre" maxlength="200" value="${esc(hero.sousTitre)}"></div>
        <label class="check"><input type="checkbox" name="logo"${hero.logo ? ' checked' : ''}> Afficher le logo dans la bannière</label>
        <p><button type="submit">Enregistrer la bannière</button></p>
      </form>
    </section>

    <section class="card">
      <h2>Grille</h2>
      <form id="grid-form" class="inline">
        <div class="field"><label>Colonnes (1 à 24)</label><input type="number" name="columns" min="1" max="24" value="${grid.columns}"></div>
        <div class="field"><label>Hauteur d’une case (px)</label><input type="number" name="rowHeight" min="40" max="200" value="${grid.rowHeight}"></div>
        <button type="submit">Enregistrer la grille</button>
      </form>
      <p class="muted">Les positions et tailles des modules sont exprimées en cases. Deux modules activés ne peuvent pas se chevaucher.</p>
    </section>

    <section class="card">
      <h2>Aperçu</h2>
      ${gridPreviewHTML(modules, grid)}
    </section>

    <h2>Modules</h2>
    <form id="new-module" class="inline">
      <select name="type" aria-label="Type de module">
        ${types.map(t => `<option value="${t}">${esc(MODULE_LABELS[t])}</option>`).join('')}
      </select>
      <button type="submit">+ Ajouter un module</button>
    </form>
    ${modules.length ? modules.map(moduleCard).join('') : '<p class="muted">Aucun module.</p>'}

    ${can(ME, 'post:manage') ? `
      <h2>Évènements du calendrier</h2>
      <section class="card">
        <form id="new-event">
          <div class="field"><label>Titre</label><input name="title" maxlength="120" required></div>
          <div class="checks">
            <div class="field"><label>Début</label><input type="datetime-local" name="startsAt" required></div>
            <div class="field"><label>Fin (facultatif)</label><input type="datetime-local" name="endsAt"></div>
            <div class="field"><label>Lieu</label><input name="location" maxlength="120"></div>
          </div>
          <button type="submit">+ Ajouter l’évènement</button>
        </form>
      </section>
      ${eventsData.events.map(eventCard).join('')}` : ''}`;

  // Bannière
  trackChanges(panel.querySelector('#hero-form'), { saveSel: 'button[type="submit"]' });
  panel.querySelector('#hero-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/home/hero', { method: 'PUT', body: {
        titre: field(f, 'titre').value,
        sousTitre: field(f, 'sousTitre').value,
        logo: field(f, 'logo').checked,
      } });
      f.dispatchEvent(new Event('saved', { bubbles: true }));
      say($('#home-msg'), 'Bannière enregistrée.', true);
    } catch (err) { say($('#home-msg'), err.message); }
  });

  // Grille
  trackChanges(panel.querySelector('#grid-form'), { saveSel: 'button[type="submit"]' });
  panel.querySelector('#grid-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/home/grid', { method: 'PUT', body: { columns: Number(field(f, 'columns').value), rowHeight: Number(field(f, 'rowHeight').value) } });
      TAB_LOADERS.home();
    } catch (err) { say($('#home-msg'), err.message); }
  });

  // Ajout : le nouveau module est placé sous les autres, pleine largeur
  panel.querySelector('#new-module').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('/home/modules', {
        method: 'POST',
        body: { type: field(e.target, 'type').value, enabled: true, x: 0, y: nextY, w: grid.columns, h: 4, params: {} },
      });
      TAB_LOADERS.home();
    } catch (err) { say($('#home-msg'), err.message); }
  });

  // Modules : enregistrer et supprimer
  trackChanges(panel, { units: '[data-module], [data-event]', saveSel: '[data-save-module], [data-save-event]' });
  panel.querySelectorAll('[data-save-module]').forEach(btn => btn.addEventListener('click', async () => {
    const card = panel.querySelector(`[data-module="${btn.dataset.saveModule}"]`);
    const type = modules.find(m => m.id === Number(btn.dataset.saveModule)).type;
    const num = name => Number(card.querySelector(`[name="${name}"]`).value);
    try {
      await api(`/home/modules/${btn.dataset.saveModule}`, {
        method: 'PATCH',
        body: {
          enabled: card.querySelector('[name="enabled"]').checked,
          x: num('x'), y: num('y'), w: num('w'), h: num('h'),
          params: readModuleParams(type, card),
        },
      });
      say($('#home-msg'), 'Module enregistré.', true);
      TAB_LOADERS.home();
    } catch (err) { say($('#home-msg'), err.message); }
  }));
  panel.querySelectorAll('[data-del-module]').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('Supprimer ce module ?')) return;
    await api(`/home/modules/${btn.dataset.delModule}`, { method: 'DELETE' }).catch(() => {});
    TAB_LOADERS.home();
  }));

  // Évènements (gestionnaires des billets)
  const eventBody = form => ({
    title: field(form, 'title').value,
    startsAt: fromLocalInput(field(form, 'startsAt').value),
    endsAt: fromLocalInput(field(form, 'endsAt').value),
    location: field(form, 'location').value || null,
  });
  const newEvent = panel.querySelector('#new-event');
  if (newEvent) newEvent.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('/home/events', { method: 'POST', body: eventBody(e.target) });
      TAB_LOADERS.home();
    } catch (err) { say($('#home-msg'), err.message); }
  });
  panel.querySelectorAll('[data-save-event]').forEach(btn => btn.addEventListener('click', async () => {
    const card = panel.querySelector(`[data-event="${btn.dataset.saveEvent}"]`);
    try {
      await api(`/home/events/${btn.dataset.saveEvent}`, { method: 'PATCH', body: eventBody(card) });
      say($('#home-msg'), 'Évènement enregistré.', true);
    } catch (err) { say($('#home-msg'), err.message); }
  }));
  panel.querySelectorAll('[data-del-event]').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('Supprimer cet évènement ?')) return;
    await api(`/home/events/${btn.dataset.delEvent}`, { method: 'DELETE' }).catch(() => {});
    TAB_LOADERS.home();
  }));
};

async function pageAdmin() {
  if (!requireLogin()) return;
  const first = adminTabs();
  if (first) openTab(first);
}

// ---------- Visionneuse plein écran ----------
// Les vignettes cliquables (data-lb="index") ouvrent l'aperçu dans la liste enregistrée par registerLightbox.
let LB_ITEMS = [];

// Contexte de la visionneuse sur un concours, et rafraîchissement quand les notes ou les filtres changent
let LB_CONTEXT = null;
let LB_REFRESH = null;

function registerLightbox(items, context = null) {
  LB_CONTEXT = context;
  LB_ITEMS = items.map(p => ({
    id: p.id,
    title: p.title,
    ownerName: p.ownerName || null,
    thumbUrl: p.thumbUrl || null,
    previewUrl: p.previewUrl || null,
    fullUrl: p.fullUrl || null,
    score: hasMyScore(p) ? p.myScore : null,
    ownPhoto: p.ownerId === ME.id,
  }));
}

// Métadonnées dans la visionneuse (panneau à droite de la photo), mises en cache par photo
const lbInfoCache = new Map();

function renderLightboxInfo(photoId, body, isCurrent) {
  if (lbInfoCache.has(photoId)) {
    body.innerHTML = lbInfoCache.get(photoId);
    return;
  }
  body.innerHTML = '<p class="muted">Chargement…</p>';
  api(`/photos/${photoId}/info`).then(({ metadata }) => {
    const rows = Object.entries(metadata).filter(([, v]) => v !== null && v !== undefined && v !== '');
    const html = rows.length
      ? `<table>${rows.map(([k, v]) => `<tr><td>${esc(METADATA_LABELS[k] || k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>`
      : '<p class="muted">Aucune métadonnée affichée. Réglages dans le dashboard admin.</p>';
    lbInfoCache.set(photoId, html);
    if (isCurrent()) body.innerHTML = html;
  }).catch(err => {
    if (isCurrent()) body.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
  });
}

// Visionneuse. Sur un concours (LB_CONTEXT), elle reprend la note, le tri, le filtre et un bandeau de miniatures.
function openLightbox(startIndex) {
  if (!LB_ITEMS.length) return;
  let current = startIndex;
  const ctx = LB_CONTEXT;
  const overlay = document.createElement('div');
  overlay.className = 'lightbox';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.innerHTML = `
    <div class="lb-bar">
      <span class="lb-titles">
        <span class="lb-title"></span>
        <span class="lb-author"></span>
      </span>
      <span class="lb-actions">
        ${ctx && ctx.anonymous ? '' : '<button class="lb-small" data-lb-info title="Métadonnées" aria-expanded="false">ⓘ</button>'}
        <button class="lb-close" data-lb-close aria-label="Fermer">✕</button>
      </span>
    </div>
    ${ctx ? `<div class="lb-tools">
      ${noteFilterHtml()}
      ${sortButtonsHtml()}
      ${ctx.canScore ? '<label class="lb-note">Ma note <input type="number" min="0" max="20" step="1" inputmode="numeric" class="lb-note-input" data-lb-note aria-label="Ma note"></label>' : ''}
      <span class="score-msg muted" role="status"></span>
    </div>` : ''}
    <div class="lb-main">
      <div class="lb-stage">
        <button class="lb-nav" data-lb-prev aria-label="Photo précédente">‹</button>
        <img alt="">
        <button class="lb-nav" data-lb-next aria-label="Photo suivante">›</button>
      </div>
      <aside class="lb-info" hidden>
        <p class="lb-info-head"><strong>Métadonnées</strong></p>
        <div class="lb-info-body"></div>
      </aside>
    </div>
    ${ctx ? '<div class="lb-strip"></div>' : ''}`;
  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';

  const img = overlay.querySelector('img');
  const infoBox = overlay.querySelector('.lb-info');
  const infoBody = infoBox.querySelector('.lb-info-body');
  const infoBtn = overlay.querySelector('[data-lb-info]');
  const noteInput = overlay.querySelector('[data-lb-note]');
  const strip = overlay.querySelector('.lb-strip');

  // Défilement automatique du bandeau quand la souris est près de l'un de ses bords
  let edgeDir = 0;
  const edgeTimer = setInterval(() => { if (edgeDir && strip) strip.scrollLeft += edgeDir * 18; }, 16);
  if (strip) {
    strip.addEventListener('mousemove', e => {
      const r = strip.getBoundingClientRect();
      const zone = 90;
      const left = e.clientX - r.left;
      const right = r.right - e.clientX;
      edgeDir = left < zone ? -(1 - left / zone) : right < zone ? (1 - right / zone) : 0;
    });
    strip.addEventListener('mouseleave', () => { edgeDir = 0; });
  }

  const show = () => {
    const item = LB_ITEMS[current];
    overlay.querySelector('.lb-title').textContent = item.title;
    overlay.querySelector('.lb-author').textContent = item.ownerName ? `Par ${item.ownerName}` : '';
    img.alt = item.title;
    // Pleine qualité quand l'utilisateur y a droit (tout sauf visiteur), sinon l'aperçu
    const src = item.fullUrl || item.previewUrl;
    img.src = src || '';
    img.style.visibility = src ? 'visible' : 'hidden';
    overlay.querySelector('[data-lb-prev]').hidden = LB_ITEMS.length < 2;
    overlay.querySelector('[data-lb-next]').hidden = LB_ITEMS.length < 2;
    if (noteInput) {
      noteInput.value = item.score ?? '';
      noteInput.dataset.photo = item.id;
      noteInput.disabled = item.ownPhoto;
    }
    if (infoBtn && !infoBox.hidden) renderLightboxInfo(item.id, infoBody, () => LB_ITEMS[current] && LB_ITEMS[current].id === item.id);
    if (strip) {
      strip.innerHTML = LB_ITEMS.map((it, i) => `<button type="button" class="lb-thumb${i === current ? ' is-current' : ''}" data-lb-jump="${i}" aria-label="Photo ${i + 1}"><span style="background-image:url('${it.thumbUrl || ''}')"></span>${it.score != null ? `<b class="lb-thumb-score">${it.score}</b>` : ''}</button>`).join('');
      strip.classList.toggle('is-filtered', NOTE_FILTER.size > 0);
      const cur = strip.querySelector('.is-current');
      if (cur) cur.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
    syncNoteUI();
  };
  const step = d => { current = (current + d + LB_ITEMS.length) % LB_ITEMS.length; show(); };
  const close = () => {
    overlay.remove();
    document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey);
    clearInterval(edgeTimer);
    LB_REFRESH = null;
  };
  const onKey = e => {
    if (e.target && e.target.matches && e.target.matches('input')) return; // pas de flèches pendant la saisie
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  };

  overlay.addEventListener('click', e => {
    if (e.target.closest('[data-lb-close]')) return close();
    if (e.target.closest('[data-lb-prev]')) return step(-1);
    if (e.target.closest('[data-lb-next]')) return step(1);
    const jump = e.target.closest('[data-lb-jump]');
    if (jump) { current = Number(jump.dataset.lbJump); return show(); }
    if (e.target.closest('[data-lb-info]')) {
      infoBox.hidden = !infoBox.hidden;
      infoBtn.setAttribute('aria-expanded', String(!infoBox.hidden));
      if (!infoBox.hidden) {
        const id = LB_ITEMS[current].id;
        renderLightboxInfo(id, infoBody, () => LB_ITEMS[current].id === id);
      }
      return;
    }
    if (e.target.classList.contains('lb-stage')) close();
  });
  document.addEventListener('keydown', onKey);

  // Après un changement de note, de tri ou de filtre : la photo courante reste affichée si elle est toujours là
  LB_REFRESH = () => {
    if (!LB_ITEMS.length) return close();
    const keepId = LB_ITEMS[current] ? LB_ITEMS[current].id : null;
    const idx = LB_ITEMS.findIndex(i => i.id === keepId);
    current = idx >= 0 ? idx : 0;
    show();
  };
  show();
}

document.addEventListener('keydown', e => {
  if (e.target && e.target.matches && e.target.matches('input[data-photo], .lb-note-input, .cmp-note') && ['.', ',', 'e', 'E', '+', '-'].includes(e.key)) e.preventDefault();
});

// ---------- Comparaison de photos côte à côte (2 à 4, en plein écran) ----------
let COMPARE_IDS = [];      // photos sélectionnées, dans l'ordre de sélection
let COMPARE_OPEN = false;
const COMPARE_MAX = 4;

// Barre de sélection : visible dès 2 photos choisies
function renderCompareBar() {
  COMPARE_IDS = COMPARE_IDS.filter(id => CONTEST_VIEW && CONTEST_VIEW.photos.some(p => p.id === id));
  let bar = document.getElementById('compare-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'compare-bar';
    bar.className = 'save-bar';
    bar.innerHTML = `<span id="compare-text" class="save-bar-text"></span>
      <button type="button" id="compare-open">Comparer</button>
      <button type="button" class="secondary" id="compare-clear">Vider la sélection</button>`;
    bar.querySelector('#compare-open').addEventListener('click', openCompare);
    bar.querySelector('#compare-clear').addEventListener('click', () => { COMPARE_IDS = []; redrawContest(); });
    document.body.appendChild(bar);
  }
  bar.hidden = COMPARE_IDS.length < 2;
  bar.querySelector('#compare-text').textContent = `${COMPARE_IDS.length} photo(s) sélectionnée(s), maximum ${COMPARE_MAX}`;
  bar.querySelector('#compare-open').disabled = COMPARE_IDS.length < 2;
}

function compareCellsHtml() {
  const canScore = Boolean(CONTEST_VIEW.contest.me.canScore);
  return COMPARE_IDS.map(id => {
    const p = CONTEST_VIEW.photos.find(x => x.id === id);
    const src = p.fullUrl || p.previewUrl || '';
    const own = p.ownerId === ME.id;
    const note = canScore && !own
      ? `<input type="number" min="0" max="20" step="1" inputmode="numeric" class="cmp-note" data-photo="${p.id}" value="${hasMyScore(p) ? p.myScore : ''}" aria-label="Ma note">`
      : (hasMyScore(p) ? `<span>Ma note : ${p.myScore}</span>` : '<span class="muted">Non notée</span>');
    return `<figure class="cmp-cell">
        <img src="${src}" alt="${esc(p.title)}">
        <figcaption><span>${esc(p.title)}${p.author ? ` · ${esc(p.author)}` : ''}</span>${note}</figcaption>
      </figure>`;
  }).join('');
}

function openCompare() {
  if (COMPARE_IDS.length < 2) return;
  COMPARE_OPEN = true;
  const overlay = document.createElement('div');
  overlay.id = 'compare-overlay';
  overlay.className = 'lightbox compare';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.innerHTML = `<div class="lb-bar">
      <span class="lb-title" id="compare-title"></span>
      <span class="lb-actions"><button class="lb-close" data-compare-close aria-label="Fermer">✕</button></span>
    </div>
    <div class="cmp-grid" id="compare-grid"></div>`;
  overlay.addEventListener('click', e => { if (e.target.closest('[data-compare-close]')) closeCompare(); });
  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', compareKey);
  refreshCompare();
}

function closeCompare() {
  COMPARE_OPEN = false;
  const overlay = document.getElementById('compare-overlay');
  if (overlay) overlay.remove();
  document.body.style.overflow = '';
  document.removeEventListener('keydown', compareKey);
}

function compareKey(e) {
  if (e.target && e.target.matches && e.target.matches('input')) return;
  if (e.key === 'Escape') closeCompare();
}

// Redessine les photos comparées (après une note, une sélection ou un changement de filtre)
function refreshCompare() {
  if (!COMPARE_OPEN) return;
  const grid = document.getElementById('compare-grid');
  if (!grid) return;
  const n = COMPARE_IDS.length;
  if (n < 2) return closeCompare();
  grid.className = `cmp-grid n${n}`;
  grid.innerHTML = compareCellsHtml();
  document.getElementById('compare-title').textContent = `Comparaison de ${n} photos`;
}


// Clics et changements des commandes de tri, de filtre et de note (tableau et visionneuse)
document.addEventListener('click', e => {
  const thumb = e.target.closest('[data-lb]');
  if (thumb) return openLightbox(Number(thumb.dataset.lb));
  const sort = e.target.closest('[data-sort]');
  if (sort) {
    const v = sort.dataset.sort;
    NOTE_SORT = NOTE_SORT === v ? null : v;
    return redrawContest();
  }
  if (e.target.closest('[data-note-filter-clear]')) {
    NOTE_FILTER.clear();
    return redrawContest();
  }
});

document.addEventListener('change', e => {
  const t = e.target;
  if (!t.matches) return;
  if (t.matches('[data-compare]')) {
    const id = Number(t.dataset.compare);
    if (t.checked) { if (COMPARE_IDS.length < COMPARE_MAX && !COMPARE_IDS.includes(id)) COMPARE_IDS.push(id); }
    else COMPARE_IDS = COMPARE_IDS.filter(x => x !== id);
    return redrawContest();
  }
  if (t.matches('[data-note-filter]')) {
    if (t.checked) NOTE_FILTER.add(t.dataset.noteFilter); else NOTE_FILTER.delete(t.dataset.noteFilter);
    return redrawContest();
  }
  if (t.matches('#photo-table input[data-photo], .lb-note-input, .cmp-note')) saveScore(Number(t.dataset.photo), t.value, t);
});

// ---------- Outils d'une photo : rotation, RAW, suppression ----------
function openToolsModal(p) {
  const modal = document.createElement('div');
  modal.className = 'meta-modal';
  const actions = [];
  if (p.canRotate) {
    actions.push('<button class="secondary" data-act="ccw">⟲ Rotation à gauche</button>');
    actions.push('<button class="secondary" data-act="cw">⟳ Rotation à droite</button>');
  }
  if (p.rawUrl) actions.push(`<a class="btn" href="${p.rawUrl}">Télécharger le RAW</a>`);
  if (p.canFavorite) {
    actions.push(`<button class="secondary" data-act="favorite">${p.favorite ? '♥ Retirer mon coup de cœur' : '♥ Mettre en coup de cœur'}</button>`);
  }
  if (p.canDelete) actions.push('<button class="secondary" data-act="delete">Supprimer la photo</button>');
  modal.innerHTML = `<div class="meta-box" role="dialog" aria-label="Outils de la photo">
      <div class="inline" style="justify-content:space-between"><strong>${esc(p.title)}</strong>
        <button class="secondary" data-act="close">Fermer</button></div>
      ${p.canRename ? `<form id="rename-form" class="inline" style="margin-top:12px">
        <input name="title" value="${esc(p.title)}" maxlength="120" required aria-label="Nouveau titre">
        <button type="submit">Renommer</button>
      </form>` : ''}
      <div class="tools-list">${actions.join('') || (p.canRename ? '' : '<p class="muted">Aucune action disponible.</p>')}</div>
      <p id="tools-msg" class="muted" role="status"></p>
    </div>`;
  document.body.appendChild(modal);

  const renameForm = modal.querySelector('#rename-form');
  if (renameForm) {
    renameForm.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await api(`/photos/${p.id}`, { method: 'PATCH', body: { title: field(renameForm, 'title').value.trim() } });
        location.reload();
      } catch (err) {
        say($('#tools-msg'), err.message);
      }
    });
  }

  const close = () => modal.remove();
  modal.addEventListener('click', async e => {
    if (e.target === modal) return close();
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'close') return close();
    if (act === 'cw' || act === 'ccw') {
      btn.disabled = true;
      try {
        await api(`/photos/${p.id}/rotate`, { method: 'POST', body: { direction: act } });
        location.reload();
      } catch (err) {
        btn.disabled = false;
        say($('#tools-msg'), err.message);
      }
    }
    if (act === 'favorite') {
      btn.disabled = true;
      try {
        await api(`/photos/${p.id}/favorite`, { method: 'PATCH', body: { favorite: !p.favorite } });
        location.reload();
      } catch (err) {
        btn.disabled = false;
        say($('#tools-msg'), err.message);
      }
    }
    if (act === 'delete') {
      if (!confirm('Supprimer cette photo définitivement ?')) return;
      try {
        await api(`/photos/${p.id}`, { method: 'DELETE' });
        location.reload();
      } catch (err) {
        say($('#tools-msg'), err.message);
      }
    }
  });
}

// ---------- Survol des moyennes : détail des notes ----------
let SCORES_CACHE = null;

async function scoresFor(contestId, photoId) {
  if (!SCORES_CACHE) {
    const { scores } = await api(`/contests/${contestId}/scores`).catch(() => ({ scores: [] }));
    SCORES_CACHE = scores;
  }
  return SCORES_CACHE.filter(s => s.photoId === photoId);
}

function hidePopover() {
  const pop = document.getElementById('score-pop');
  if (pop) pop.hidden = true;
}

async function showPopover(cell) {
  let pop = document.getElementById('score-pop');
  if (!pop) {
    pop = document.createElement('div');
    pop.id = 'score-pop';
    pop.className = 'score-pop';
    pop.setAttribute('role', 'tooltip');
    document.body.appendChild(pop);
  }
  const kind = cell.dataset.scoreKind;
  const list = (await scoresFor(Number(cell.dataset.contest), Number(cell.dataset.scorePhoto)))
    .filter(s => s.kind === kind);
  if (!list.length) {
    pop.hidden = true;
    return;
  }
  pop.innerHTML = list.map(s => `<div class="score-val">${s.value}</div>`).join('');
  const r = cell.getBoundingClientRect();
  const maxLeft = window.scrollX + document.documentElement.clientWidth - 280;
  pop.style.left = `${Math.max(8, Math.min(r.left + window.scrollX, maxLeft))}px`;
  pop.style.top = `${r.bottom + window.scrollY + 6}px`;
  pop.hidden = false;
}

document.addEventListener('mouseover', e => {
  const cell = e.target.closest('[data-score-photo]');
  if (cell) showPopover(cell);
});
document.addEventListener('mouseout', e => {
  if (e.target.closest('[data-score-photo]')) hidePopover();
});
document.addEventListener('click', e => {
  const cell = e.target.closest('[data-score-photo]');
  if (cell) showPopover(cell);
  else if (!e.target.closest('#score-pop')) hidePopover();
});

// ---------- Actions de gestion d'un concours : conversion et suppression ----------
async function renderContestActions(contest, id) {
  if (!can(ME, 'contest:manage')) return;
  let html = '<div class="inline" style="margin-top:12px">';
  if (contest.status === 'clos') {
    html += '<button class="secondary" id="convert-contest">Transformer en galerie standard</button>';
  }
  html += '<button class="secondary" id="delete-contest">Supprimer le concours</button>';
  html += '<span id="contest-danger-msg" class="muted" role="status"></span></div>';
  $('#contest-view').insertAdjacentHTML('beforeend', html);

  const convert = $('#convert-contest');
  if (convert) {
    convert.addEventListener('click', async () => {
      if (!confirm("Transformer ce concours en galerie standard ? Les photos restent dans la galerie. Le concours et ses notes ne seront plus affichés dans l'onglet Concours.")) return;
      try {
        const result = await api(`/contests/${id}/convert`, { method: 'POST' });
        location.href = `/pages/galerie.html?id=${result.galleryId}`;
      } catch (err) {
        say($('#contest-danger-msg'), err.message);
      }
    });
  }

  $('#delete-contest').addEventListener('click', async () => {
    const removed = await askModal({
      title: 'Supprimer ce concours ?',
      text: '<p>Le concours va être supprimé définitivement, avec toutes ses notes.</p><ul><li>Si le concours est encore de type concours, sa galerie et ses photos seront aussi effacées, fichiers compris.</li><li><strong>Cette action est irréversible.</strong></li></ul>',
      confirmLabel: 'Supprimer définitivement',
      danger: true,
      password: true,
      onConfirm: async password => {
        if (!password) throw new Error('Saisis ton mot de passe pour confirmer.');
        await api(`/contests/${id}`, { method: 'DELETE', body: { password } });
      },
    });
    if (removed) location.href = '/pages/concours.html';
  });
}

// ---------- Boutons qui affichent un formulaire ----------
// <button data-toggle="ID"> bascule l'affichage de l'élément #ID
document.addEventListener('click', e => {
  const btn = e.target.closest('[data-toggle]');
  if (!btn) return;
  const box = document.getElementById(btn.dataset.toggle);
  if (box) box.hidden = !box.hidden;
});

// ---------- Changement de mot de passe ----------
function pagePassword() {
  const form = $('#password-form');
  if (!ME) {
    say($('#password-msg'), 'Connectez-vous pour changer votre mot de passe.');
    form.hidden = true;
    return;
  }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const current = field(form, 'current').value;
    const next = field(form, 'next').value;
    const confirmValue = field(form, 'confirm').value;
    if (next !== confirmValue) return say($('#password-msg'), 'Les deux mots de passe ne correspondent pas.');
    try {
      await api('/auth/change-password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
      location.href = '/index.html';
    } catch (err) {
      say($('#password-msg'), err.message);
    }
  });
}

// ---------- Démarrage ----------
const PAGES = {
  home: pageHome,
  login: pageLogin,
  register: pageRegister,
  galleries: async () => { if (requireLogin()) await pageGalleries(); },
  gallery: async () => { if (requireLogin()) await pageGallery(); },
  contests: async () => {
    if (!requireLogin()) return;
    if (qs('id')) await pageContest();
    else await pageContests();
  },
  admin: pageAdmin,
  password: pagePassword,
};

document.addEventListener('DOMContentLoaded', async () => {
  renderHeader();
  await loadMe();
  renderHeader();
  if (ME && ME.mustChangePassword && location.pathname !== '/pages/mot-de-passe.html') {
    location.href = '/pages/mot-de-passe.html';
    return;
  }
  const run = PAGES[document.body.dataset.page];
  if (!run) return;
  try {
    await run();
  } catch (err) {
    console.error(err);
    const main = $('#main');
    if (main) main.insertAdjacentHTML('afterbegin', `<p class="muted">${esc(err.message)}</p>`);
  }
});


// Thème clair / sombre (sombre par défaut), mémorisé sur ce navigateur
document.addEventListener('click', e => {
  if (!e.target.closest('[data-theme-toggle]')) return;
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch (err) { /* navigation privée : pas de mémorisation */ }
});
