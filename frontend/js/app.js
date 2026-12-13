/* Front du club photo, branché sur l'API.
   Session par cookie HttpOnly : rien n'est stocké dans le navigateur.
   Chaque page appelle sa fonction selon l'attribut data-page du <body>. */

const API = '/api';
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
const METADATA_LABELS = {
  camera: 'Boîtier', lens: 'Objectif', iso: 'ISO', aperture: 'Ouverture',
  shutter: 'Vitesse', focal_length: 'Focale', date: 'Date',
};
const ERRORS = {
  nom_contact_invalide: 'Indiquez votre nom (80 caractères maximum).',
  sujet_invalide: 'Indiquez un sujet (120 caractères maximum).',
  message_invalide: 'Écrivez un message (4 000 caractères maximum).',
  trop_de_messages: 'Trop de messages envoyés récemment. Réessayez dans une heure.',
  destinataires_invalides: 'Adresses invalides : 5 au maximum, séparées par des virgules.',
  destinataire_manquant: 'Enregistrez d’abord une adresse de réception.',
  envoi_non_configure: 'Le serveur d’envoi d’e-mails n’est pas configuré.',
  envoi_impossible: 'Le serveur d’envoi a refusé ou n’a pas répondu. Le détail est dans le journal de l’API.',
  sujets_invalides: 'Sujets invalides : 12 au maximum, 120 caractères chacun.',
  merci_invalide: 'Message de remerciement trop long (300 caractères maximum).',
  chevauchement_visiteurs: 'Deux modules se chevauchent dans la disposition des visiteurs.',
  accueil_non_masquable: 'L’accueil ne peut pas être masqué : choisissez Public ou Privé.',
  rubrique_reservee: 'Cette rubrique n’est pas ouverte à tous.',
  page_systeme: 'Cette page fait partie du site : seuls sa visibilité et son menu se règlent.',
  concours_introuvable: 'Ce concours n’existe pas, ou vous n’y avez pas accès.',
  page_introuvable: 'Cette page n’existe pas, ou vous n’y avez pas accès.',
  adresse_page_invalide: 'Adresse invalide : utilisez des lettres, des chiffres et des tirets.',
  adresse_page_prise: 'Cette adresse est déjà utilisée par une autre page (corbeille comprise).',
  libelle_menu_invalide: 'Libellé du menu : 30 caractères maximum.',
  dernier_gestionnaire: 'Impossible : le site doit garder au moins un administrateur ou un webmaster actif.',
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
  lien_url_invalide: 'Adresse de lien invalide : https://… ou chemin du site commençant par /.',
  classement_invalide: 'Classement invalide.',
  concours_invalide: 'Concours invalide.',
  titre_banniere_invalide: 'Titre de la bannière invalide (80 caractères maximum).',
  sous_titre_invalide: 'Sous-titre invalide (300 caractères maximum).',
  logo_invalide: 'Réglage du logo invalide.',
  disposition_invalide: 'Disposition invalide.',
  module_inconnu: 'Module introuvable : rechargez la page.',
  espacement_invalide: 'Espace entre les modules invalide (0 à 48 px).',
  largeur_invalide: 'Largeur de page invalide.',
  affichage_invalide: 'Affichage invalide.',
  fond_invalide: 'Source de la photo de fond invalide.',
  galerie_invalide: 'Galerie invalide.',
  photo_invalide: 'Photo invalide.',
  photo_fond_invalide: 'Photo de fond invalide.',
  hauteur_banniere_invalide: 'Hauteur de bannière invalide.',
  alignement_invalide: 'Alignement invalide.',
  position_texte_invalide: 'Position du texte invalide.',
  voile_invalide: 'Voile invalide (0 à 90 %).',
  slash_invalide: 'Réglage de la barre oblique invalide.',
  decoupe_invalide: 'Réglage de la découpe invalide.',
  effet_invalide: 'Effet invalide.',
  boutons_invalides: 'Deux boutons au maximum.',
  bouton_libelle_invalide: 'Texte de bouton invalide (40 caractères maximum).',
  bouton_url_invalide: 'Lien de bouton invalide : https://… ou chemin du site commençant par /.',
  chapo_invalide: 'Texte d’introduction invalide (300 caractères maximum).',
  style_invalide: 'Style invalide.',
  couleur_invalide: 'Couleur invalide.',
  marges_invalides: 'Marges invalides.',
  taille_titre_invalide: 'Taille de titre invalide.',
  animation_invalide: 'Animation invalide.',
  mobile_invalide: 'Réglage mobile invalide.',
  ordre_photos_invalide: 'Ordre des photos invalide.',
  ordre_galeries_invalide: 'Ordre des galeries invalide.',
  ajustement_invalide: 'Cadrage invalide.',
  transition_photos_invalide: 'Transition invalide.',
  colonnes_module_invalides: 'Nombre de colonnes invalide.',
  extrait_invalide: 'Longueur d’extrait invalide (0 à 2000).',
  taille_texte_invalide: 'Taille invalide.',
  chiffres_invalides: 'Choisissez au moins un chiffre.',
  texte_invalide: 'Texte invalide (500 caractères maximum).',
  libelle_invalide: 'Texte du bouton invalide (40 caractères maximum).',
  texte_long_invalide: 'Texte invalide (3000 caractères maximum).',
  position_image_invalide: 'Place de la photo invalide.',
  proportion_invalide: 'Largeur de la photo invalide.',
  video_invalide: 'Adresse de vidéo non reconnue : lien YouTube, Vimeo ou Dailymotion.',
  format_invalide: 'Format invalide.',
  legende_texte_invalide: 'Légende invalide (200 caractères maximum).',
  lien_image_invalide: 'Logo invalide : adresse https://… ou /api/files/….',
  coordonnees_invalides: 'Coordonnées invalides : deux nombres, latitude puis longitude (ex. 43.6463, 0.5857).',
  zoom_invalide: 'Zoom invalide (3 à 19).',
  adresse_invalide: 'Adresse invalide (300 caractères maximum).',
  telephone_invalide: 'Téléphone invalide (40 caractères maximum).',
  reunions_invalides: 'Réunions : 500 caractères maximum.',
  reseau_invalide: 'Lien de réseau social invalide : il doit commencer par https://.',
  source_invalide: 'Source du compte à rebours invalide.',
  libelle_compte_invalide: 'Libellé invalide (80 caractères maximum).',
  fin_compte_invalide: 'Message de fin invalide (120 caractères maximum).',
  faq_invalide: 'Questions invalides : 30 au maximum, une question par ligne avant le « | ».',
  forme_invalide: 'Forme invalide.',
  ordre_photographes_invalide: 'Ordre invalide.',
  aucun_fichier_accepte: 'Aucun fichier accepté : formats autorisés images, PDF, documents, vidéos, sons et ZIP.',
  nom_invalide: 'Nom de fichier invalide.',
  pas_dans_la_corbeille: 'Mettez d’abord le fichier à la corbeille.',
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
  note_invalide: 'Note invalide (0 à 20).',
  photo_hors_concours: 'Cette photo n’est pas dans le concours.',
  photo_non_autorisee: 'Vous ne pouvez inscrire que vos propres photos.',
  photos_invalides: 'Sélectionnez au moins une photo.',
  notes_non_visibles: 'Les notes ne sont pas encore visibles.',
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
// Gestion du site : administrateurs et webmasters (le serveur contrôle chaque action)
const isManager = () => Boolean(ME && ME.manager);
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
// Pages du menu que la personne peut voir (Galeries et Concours compris). Le dernier menu reçu est gardé le temps
// de la visite, pour s'afficher sans attendre ; le serveur le corrige aussitôt.
const HOME_LINK = [{ href: '/index.html', label: 'Accueil' }];
let MENU_PAGES = (() => {
  try { return JSON.parse(sessionStorage.getItem('menu')) || HOME_LINK; } catch (err) { return HOME_LINK; }
})();
function refreshMenu() {
  return api('/pages').then(({ pages, footer }) => {
    MENU_PAGES = pages;
    renderFooter(footer);
    try { sessionStorage.setItem('menu', JSON.stringify(pages)); } catch (err) { /* navigation privée */ }
    renderHeader();
  }).catch(() => {});
}

// Pied de page : nom du club et pages cochées « pied de page » dans Administration → Pages
function renderFooter(links) {
  const el = $('footer.site');
  if (!el) return;
  el.innerHTML = `<span>ASCG Photo</span>${links.length
    ? `<nav aria-label="Pied de page">${links.map(l => `<a href="${esc(l.href)}">${esc(l.label)}</a>`).join('')}</nav>` : ''}`;
}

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

  const links = MENU_PAGES.map(p => [p.href, esc(p.label)]);
  if (isManager()) links.push(['/pages/admin.html', 'Administration']);

  nav.innerHTML = links
    .map(([href, label]) => `<a href="${href}"${here === href ? ' aria-current="page"' : ''}>${label}</a>`)
    .join('');

  const status = $('#user-status');
  if (!status) return;
  status.innerHTML = ME
    ? `<span class="who">${esc(ME.displayName)}</span> <span class="badge">${esc(ME.roleLabel)}</span> · <a href="#" id="logout">Déconnexion</a>`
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

// Rubrique fermée à cette personne (visibilité réglée dans Administration → Pages) : vrai si l'erreur a été affichée
function sectionClosed(err) {
  if (err.code !== 'rubrique_reservee') return false;
  $('#main').innerHTML = `<p class="muted">${ME ? 'Cette rubrique n’est pas accessible avec votre compte.' : 'Connectez-vous pour accéder à cette page. <a href="/pages/login.html">Connexion</a>'}</p>`;
  return true;
}

function requireLogin() {
  if (ME) return true;
  const main = $('#main');
  if (main) main.innerHTML = '<p class="muted">Connectez-vous pour accéder à cette page. <a href="/pages/login.html">Connexion</a></p>';
  return false;
}

// ---------- Accueil : bannière et grille de modules ----------
const MODULE_LABELS = {
  calendrier: 'Calendrier', carrousel: 'Photos (carrousel, mosaïque, bande)', billet: 'Billet',
  billets: 'Liste de billets', texte: 'Texte libre',
  liens: 'Partenaires et liens utiles', resultats: 'Résultats du concours',
  photo: 'Photo à la une', galeries: 'Galeries', chiffres: 'Chiffres clés',
  concours: 'Concours en cours', bouton: 'Appel à l’action (bouton)', titre: 'Titre de section',
  presentation: 'Présentation (photo et texte)', video: 'Vidéo', carte: 'Carte et lieu',
  contact: 'Contact et réseaux sociaux', compte: 'Compte à rebours', faq: 'Questions fréquentes',
  separateur: 'Séparateur', photographes: 'Photographes du club', coups_de_coeur: 'Coups de cœur',
  activite: 'Activité récente', formulaire: 'Formulaire de contact',
};
// Date relative courte : « aujourd'hui », « hier », « il y a 3 jours », sinon la date
const relTime = d => {
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  return days <= 0 ? 'aujourd’hui' : days === 1 ? 'hier' : days < 30 ? `il y a ${days} jours` : fmtDate(d);
};
const RESEAUX_LABELS = { facebook: 'Facebook', instagram: 'Instagram', flickr: 'Flickr', youtube: 'YouTube', site: 'Site web' };
const fmtDateTime = d => (d ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '');
const HOME_WIDTHS = { etroite: '960px', normale: '1280px', large: '1600px', pleine: '100vw' };

// Position d'un module dans la grille : variables lues par le CSS (.hm)
const placeStyle = m => `--x:${m.x};--y:${m.y};--w:${m.w};--h:${m.h};--order:${m.y * 100 + m.x}`;

// Classes d'apparence d'un module (réglages communs à tous les types)
function moduleLook(m) {
  const p = m.params || {};
  const cls = [
    'hm', `hm-${m.type}`, `hm-s-${p.style || 'carte'}`, `hm-c-${p.couleur || 'rouge'}`,
    `hm-a-${p.align || 'gauche'}`, `hm-p-${p.padding || 'normale'}`, `hm-t-${p.titreTaille || 'normal'}`,
  ];
  if (p.masquerMobile) cls.push('hm-hide-mobile');
  if (p.animation && p.animation !== 'aucune') cls.push('hm-anim', `hm-anim-${p.animation}`);
  const bg = m.data && m.data.fondUrl;
  if (bg) cls.push('hm-has-bg');
  return { cls: cls.join(' '), style: placeStyle(m) + (bg ? `;--hm-bg:url('${bg}')` : '') };
}

// Bannière : photo de fond, hauteur, alignement, voile, découpe, boutons
function renderHero(el, hero) {
  if (hero.afficher === false) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.className = [
    'hero', `hero-h-${hero.hauteur || 'grande'}`, `hero-a-${hero.align || 'gauche'}`, `hero-v-${hero.position || 'bas'}`,
    hero.slash === false ? 'hero-no-slash' : '', hero.decoupe === false ? 'hero-no-cut' : '',
    hero.effet === 'zoom' ? 'hero-zoom' : '', hero.image ? '' : 'hero-plain',
  ].filter(Boolean).join(' ');
  el.style.setProperty('--hero-voile', String((hero.voile ?? 50) / 100));
  const buttons = (hero.boutons || []).map(b => `
    <a class="hero-btn${b.style === 'contour' ? ' is-outline' : ''}" href="${esc(b.url)}"${/^https?:/.test(b.url) ? ' target="_blank" rel="noopener"' : ''}>${esc(b.libelle)}</a>`).join('');
  el.innerHTML = `
    ${hero.image ? `<div class="hero-bg" style="background-image:url('${hero.image}')"></div>` : ''}
    <div class="hero-inner">
      ${hero.logo ? '<img class="hero-logo" src="/assets/logo/logo.png" alt="">' : ''}
      <h1>${esc(hero.titre)}</h1>
      ${hero.sousTitre ? `<p>${esc(hero.sousTitre)}</p>` : ''}
      ${buttons ? `<div class="hero-actions">${buttons}</div>` : ''}
    </div>`;
}

// ?vue=visiteur dans l'adresse : aperçu de la page telle que la voit une personne sans compte
const visitorView = () => (qs('vue') === 'visiteur' ? '?vue=visiteur' : '');

async function pageHome() {
  const { hero, grid, modules } = await api(`/home${visitorView()}`).catch(err => {
    if (err.code === 'rubrique_reservee') throw err;
    return {
    hero: { titre: 'Club photo', sousTitre: '', logo: false }, grid: { columns: 12, rowHeight: 80, gap: 24 }, modules: [],
    };
  });
  document.title = hero.titre;
  renderLayout({ hero, grid, modules }, 'Aucun module n’est activé sur la page d’accueil.');
}

// Page créée depuis l'administration : /p/<adresse>
async function pageCustom() {
  const slug = location.pathname.startsWith('/p/') ? decodeURIComponent(location.pathname.slice(3)).replace(/\/+$/, '') : (qs('p') || '');
  let data;
  try {
    data = await api(`/pages/view/${encodeURIComponent(slug)}${visitorView()}`);
  } catch (err) {
    $('#hero').hidden = true;
    $('#home-grid').innerHTML = `<h1>Page introuvable</h1><p class="muted">${esc(err.message)}${ME ? '' : ' <a href="/pages/login.html">Connexion</a>'}</p>`;
    return;
  }
  document.title = `${data.page.title} · ASCG Photo`;
  renderLayout(data, 'Cette page est vide pour le moment.');
  if (data.page.canEdit) {
    $('#main').insertAdjacentHTML('beforeend', `<p class="page-edit"><a class="btn secondary" href="/pages/admin.html?page=${data.page.id}#pages/pages">Modifier cette page</a>${
      data.page.visibility === 'public' ? '' : ` <span class="badge">${esc(GALLERY_VISIBILITY_LABELS[data.page.visibility])}</span>`}</p>`);
  }
}

const FLOW_TYPES = ['texte', 'titre', 'separateur', 'faq', 'formulaire', 'contact', 'liens', 'bouton'];

// Bannière et modules, pour l'accueil et pour les pages
function renderLayout({ hero, grid, modules }, emptyText) {
  if (ME && visitorView()) {
    $('#main').insertAdjacentHTML('beforeend', `<p class="visitor-view">Aperçu : disposition des visiteurs. <a href="${esc(location.pathname)}">Quitter l’aperçu</a></p>`);
  }
  renderHero($('#hero'), hero);
  $('#main').style.setProperty('--max', HOME_WIDTHS[grid.largeur] || HOME_WIDTHS.normale);
  // Page faite seulement de textes et de formulaires : les rangées grandissent avec leur contenu, sans barre de défilement
  const flow = modules.every(m => FLOW_TYPES.includes(m.type));
  $('#home-grid').innerHTML = modules.length
    ? `<div class="home-grid${flow ? ' is-flow' : ''}" style="--cols:${grid.columns};--row-h:${grid.rowHeight}px;--hg-gap:${grid.gap ?? 24}px">${
        modules.map(m => {
          const look = moduleLook(m);
          return `<section class="${look.cls}" style="${look.style}">${moduleHTML(m)}</section>`;
        }).join('')
      }</div>`
    : `<p class="muted">${emptyText}</p>`;
  // Vignettes inaccessibles pour ce visiteur : on les retire plutôt que d'afficher une image cassée
  $('#home-grid').querySelectorAll('img').forEach(img => img.addEventListener('error', () => img.remove()));
  setupCarousels();
  setupCalendars();
  setupHomeEffects();
  setupCountdowns();
}

// Comptes à rebours : mis à jour chaque seconde, message de fin une fois la date passée
function setupCountdowns() {
  const boxes = [...document.querySelectorAll('[data-countdown]')];
  if (!boxes.length) return;
  const tick = () => boxes.forEach(box => {
    const left = new Date(box.dataset.countdown) - Date.now();
    if (left <= 0) {
      box.querySelector('.hm-count-units').innerHTML = `<p class="hm-count-end">${esc(box.dataset.fin)}</p>`;
      return;
    }
    const s = Math.floor(left / 1000);
    const values = { jours: Math.floor(s / 86400), heures: Math.floor(s / 3600) % 24, minutes: Math.floor(s / 60) % 60, secondes: s % 60 };
    box.querySelectorAll('[data-unit]').forEach(u => {
      u.querySelector('strong').textContent = String(values[u.dataset.unit]).padStart(u.dataset.unit === 'jours' ? 1 : 2, '0');
    });
  });
  tick();
  setInterval(tick, 1000);
}

// Extrait d'un texte : coupé au dernier mot avant la limite (0 = texte entier)
const excerpt = (text, max) => {
  if (!max || !text || text.length <= max) return text || '';
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20))}…`;
};

// Contenu d'un module, selon son type (données déjà résolues par le serveur)
function moduleHTML(m) {
  const P = m.params || {};
  const D = m.data || {};
  const head = (P.titre && m.type !== 'titre' ? `<h2 class="hm-title">${esc(P.titre)}</h2>` : '')
    + (P.chapo && m.type !== 'titre' ? `<p class="hm-chapo">${esc(P.chapo)}</p>` : '');
  const empty = text => `${head}<p class="muted">${text}</p>`;
  // Billet : date en pastille, texte mis en forme, « Lire la suite » qui déplie le texte complet
  const post = p => {
    const short = excerpt(p.body, P.extrait);
    const cut = short !== (p.body || '');
    const d = p.publishedAt ? new Date(p.publishedAt) : null;
    return `<article class="hm-post">
      ${d ? `<time class="hm-date" datetime="${esc(p.publishedAt)}"><b>${d.getDate()}</b>${esc(d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', ''))}</time>` : ''}
      <div class="hm-post-main">
        <h3>${esc(p.title)}</h3>
        <div class="hm-post-body hm-rich">${richText(cut ? short : p.body)}</div>
        ${cut && P.lireSuite !== false ? `<div class="hm-post-full hm-rich" hidden>${richText(p.body)}</div>
          <button type="button" class="hm-more" data-more>Lire la suite</button>` : ''}
        ${P.auteur === false ? '' : `<p class="muted hm-meta">${esc(p.author)}${d ? ` · ${relTime(p.publishedAt)}` : ''}</p>`}
      </div>
    </article>`;
  };
  switch (m.type) {
    case 'titre':
      return `<div class="hm-section">
        <h2 class="hm-section-title${P.trait === false ? '' : ' with-slash'}">${esc(P.titre || '')}</h2>
        ${P.chapo ? `<p class="hm-chapo">${esc(P.chapo)}</p>` : ''}</div>`;
    case 'calendrier':
      return head + calendarHTML(D.events || [], P);
    case 'carrousel':
      return head + carouselHTML(m);
    case 'billet':
      return D.post ? head + `<div class="hm-posts">${post(D.post)}</div>` : empty('Pas encore de billet.');
    case 'billets':
      return (D.posts || []).length
        ? head + `<div class="hm-posts is-${P.affichage || 'liste'}" style="--pcols:${P.affichage === 'chronologie' ? 1 : P.colonnes || 1}">${D.posts.map(post).join('')}</div>`
        : empty('Pas encore de billet.');
    case 'texte': {
      const body = P.miseEnForme === false ? `<p>${esc(P.contenu || '')}</p>` : richText(P.contenu || '');
      if (P.taille === 'citation') {
        return head + `<blockquote class="hm-quote"><div class="hm-rich">${body}</div>${P.auteurCitation ? `<cite>— ${esc(P.auteurCitation)}</cite>` : ''}</blockquote>`;
      }
      return head + `<div class="hm-text hm-rich hm-text-${P.taille || 'normal'}${P.lettrine ? ' has-dropcap' : ''}" style="--tcols:${P.colonnes || 1}">${body}</div>`;
    }
    case 'liens': {
      const items = P.items || [];
      if (!items.length) return empty('Aucun lien pour le moment.');
      const a = i => `href="${esc(i.url)}"${P.nouvelOnglet !== false && /^https?:/.test(i.url) ? ' target="_blank" rel="noopener"' : ''}`;
      const host = i => (/^https?:/.test(i.url) ? new URL(i.url).hostname.replace(/^www\./, '') : 'sur ce site');
      const logo = (i, cls) => (i.image
        ? `<span class="${cls}"><img src="${esc(i.image)}" alt="" loading="lazy"></span>`
        : `<span class="${cls} is-initial">${esc(i.titre.charAt(0).toUpperCase())}</span>`);
      if (P.affichage === 'boutons') {
        return head + `<div class="hm-link-buttons">${items.map(i => `<a class="hm-pill" ${a(i)} title="${esc(i.description || '')}">${esc(i.titre)}</a>`).join('')}</div>`;
      }
      if (P.affichage === 'logos') {
        return head + `<div class="hm-logos">${items.map(i => `
          <a class="hm-logo" ${a(i)} title="${esc(i.description || i.titre)}">${logo(i, 'hm-logo-img')}<span>${esc(i.titre)}</span></a>`).join('')}</div>`;
      }
      if (P.affichage === 'cartes') {
        return head + `<div class="hm-link-cards">${items.map(i => `
          <a class="hm-link-card" ${a(i)}>${logo(i, 'hm-link-logo')}<strong>${esc(i.titre)}</strong>${i.description ? `<span>${esc(i.description)}</span>` : ''}<em>${esc(host(i))} ↗</em></a>`).join('')}</div>`;
      }
      return head + `<ul class="hm-link-list">${items.map(i => `
        <li><a ${a(i)}>${logo(i, 'hm-link-dot')}<span><strong>${esc(i.titre)}</strong>${i.description ? `<small class="muted">${esc(i.description)}</small>` : ''}</span><em aria-hidden="true">↗</em></a></li>`).join('')}</ul>`;
    }
    case 'resultats': {
      if (!D.contest) return empty('Aucun concours clôturé pour le moment.');
      const ranking = D.ranking || [];
      const intro = `<p class="muted hm-meta"><a href="/pages/concours.html?id=${D.contest.id}">${esc(D.contest.title)}</a> · classement du jury</p>`;
      if (!ranking.length) return head + intro + '<p class="muted">Aucune note pour ce concours.</p>';
      const bar = p => (P.notes === false ? '' : `<span class="result-bar" aria-hidden="true"><i style="width:${Math.min(100, (p.average / 20) * 100)}%"></i></span>`);
      const thumb = (p, cls = 'result-thumb') => (P.vignettes ? `<img class="${cls}" src="${p.thumbUrl}" alt="" loading="lazy">` : '');
      const row = p => `
        <li class="rank-${p.rank}"><span class="result-rank">${p.rank}</span>${thumb(p)}
          <span class="result-who">${esc(p.title || 'Sans titre')} <small class="muted">${esc(p.author)}</small>${bar(p)}</span>
          <strong class="result-score">${p.average}<small>/20</small></strong></li>`;
      if (!P.podium) return head + intro + `<ol class="result-list">${ranking.map(row).join('')}</ol>`;
      // Podium : 2e, 1er, 3e côte à côte, puis la suite du classement
      const top = [1, 0, 2].map(i => ranking[i]).filter(Boolean);
      return head + intro + `<div class="podium">${top.map(p => `
          <div class="podium-step step-${p.rank}">
            ${P.vignettes ? thumb(p, 'podium-thumb') : `<span class="podium-medal">${['🥇', '🥈', '🥉'][p.rank - 1]}</span>`}
            <strong>${esc(p.title || 'Sans titre')}</strong><small class="muted">${esc(p.author)}</small>
            <span class="podium-score">${p.average}</span>
            <div class="podium-block">${p.rank}</div>
          </div>`).join('')}</div>
        ${ranking.length > 3 ? `<ol class="result-list" start="4">${ranking.slice(3).map(row).join('')}</ol>` : ''}`;
    }
    case 'photo': {
      const p = D.photo;
      if (!p) return empty('Aucune photo visible pour le moment.');
      const img = `<img src="${p.previewUrl}" alt="${esc(p.title || '')}" loading="lazy">`;
      return head + `
        <figure class="hm-photo fit-${P.ajustement || 'remplir'}">
          ${P.lien === false ? img : `<a href="/pages/galerie.html?id=${p.galleryId}">${img}</a>`}
          ${P.legende === false ? '' : `<figcaption><strong>${esc(p.title || 'Sans titre')}</strong> <span>${esc(p.author || '')} · ${esc(p.galleryTitle || '')}</span></figcaption>`}
        </figure>`;
    }
    case 'galeries': {
      const list = D.galleries || [];
      if (!list.length) return empty('Aucune galerie visible pour le moment.');
      const href = g => `/pages/galerie.html?id=${g.id}`;
      if (P.affichage === 'liste') {
        return head + `<ul class="hm-gal-list">${list.map(g => `
          <li><a href="${href(g)}">${esc(g.title)}</a> <span class="muted">${g.photoCount} photo(s)</span></li>`).join('')}</ul>`;
      }
      return head + `<div class="hm-galleries" style="--gcols:${P.colonnes || 2}">${list.map(g => {
        const ids = (g.thumbIds || []).slice(0, P.affichage === 'couverture' ? 1 : 4);
        const cover = ids.length
          ? `<div class="gcard-cover n${ids.length}">${ids.map(id => `<span style="background-image:url('/api/photos/${id}/thumb')"></span>`).join('')}</div>`
          : '<div class="gcard-cover empty">Aucune photo</div>';
        return `<a class="gcard hm-gcard${P.affichage === 'couverture' ? ' is-cover' : ''}" href="${href(g)}">${cover}
          <div class="gcard-body"><span class="gcard-title">${esc(g.title)}</span>
          <span class="gcard-meta">${authorsLabel(g.authors)}${g.photoCount} photo(s)</span></div></a>`;
      }).join('')}</div>`;
    }
    case 'chiffres': {
      const labels = { membres: 'membres', galeries: 'galeries', photos: 'photos', concours: 'concours', evenements: 'évènements à venir' };
      const c = D.chiffres || {};
      return head + `<div class="hm-stats">${(P.elements || Object.keys(labels)).map(k => `
        <div class="hm-stat"><strong data-count="${Number(c[k]) || 0}">${Number(c[k]) || 0}</strong><span>${labels[k]}</span></div>`).join('')}</div>`;
    }
    case 'concours': {
      const list = D.contests || [];
      if (!list.length) return empty('Aucun concours en cours.');
      const left = d => {
        const days = Math.ceil((new Date(d) - Date.now()) / 86400000);
        return days > 1 ? `clôture dans ${days} jours` : days === 1 ? 'clôture demain' : 'clôture aujourd’hui';
      };
      return head + `<ul class="hm-contests">${list.map(c => `
        <li><a href="/pages/concours.html?id=${c.id}"><strong>${esc(c.title)}</strong></a>
          <span class="badge${c.status === 'ouvert' ? ' is-ok' : ''}">${c.status === 'ouvert' ? 'ouvert' : 'en pause'}</span>
          <span class="muted">${c.photoCount} photo(s)${P.dates !== false && c.closesAt ? ` · ${left(c.closesAt)} (${fmtDate(c.closesAt)})` : ''}</span></li>`).join('')}</ul>`;
    }
    case 'bouton':
      return head + `<div class="hm-cta">
        ${P.texte ? `<p>${esc(P.texte)}</p>` : ''}
        <a class="hm-cta-btn${P.taille === 'grand' ? ' is-big' : ''}" href="${esc(P.url || '/')}"${P.nouvelOnglet ? ' target="_blank" rel="noopener"' : ''}>${esc(P.libelle || 'Découvrir')} →</a>
      </div>`;
    case 'presentation': {
      const p = D.photo;
      const ext = /^https?:/.test(P.url || '') ? ' target="_blank" rel="noopener"' : '';
      return `<div class="hm-pres img-${P.image || 'gauche'} prop-${P.proportion || 'moitie'}${p ? '' : ' no-img'}">
        ${p ? `<div class="hm-pres-img"><img src="${p.previewUrl}" alt="${esc(p.title || '')}" loading="lazy"></div>` : ''}
        <div class="hm-pres-text">${head}
          ${P.texte ? `<div class="hm-text">${esc(P.texte)}</div>` : ''}
          ${P.libelle && P.url ? `<p><a class="hm-cta-btn" href="${esc(P.url)}"${ext}>${esc(P.libelle)} →</a></p>` : ''}
        </div></div>`;
    }
    case 'video':
      if (!P.embed) return empty('Aucune vidéo choisie.');
      return head + `<div class="hm-video" style="--ratio:${(P.format || '16:9').replace(':', ' / ')}">
          <iframe src="${esc(P.embed)}" title="${esc(P.titre || 'Vidéo')}" loading="lazy" allowfullscreen
            allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin"></iframe>
        </div>${P.legende ? `<p class="muted hm-meta">${esc(P.legende)}</p>` : ''}`;
    case 'carte': {
      if (P.lat === null || P.lat === undefined) return empty(P.adresse ? esc(P.adresse) : 'Aucun lieu indiqué.');
      const d = 0.006 * Math.pow(2, 15 - (P.zoom || 15));
      const bbox = [P.lon - d * 1.6, P.lat - d, P.lon + d * 1.6, P.lat + d].map(v => v.toFixed(6)).join('%2C');
      return head + `<div class="hm-map"><iframe title="Carte" loading="lazy"
          src="https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&amp;layer=mapnik&amp;marker=${P.lat}%2C${P.lon}"></iframe></div>
        ${P.adresse ? `<p class="hm-meta">${esc(P.adresse)}</p>` : ''}
        ${P.itineraire === false ? '' : `<p class="hm-meta"><a href="https://www.openstreetmap.org/directions?to=${P.lat}%2C${P.lon}" target="_blank" rel="noopener">Itinéraire ↗</a></p>`}`;
    }
    case 'formulaire':
      return head + contactFormHTML(m);
    case 'contact': {
      const R = P.reseaux || {};
      const rows = [
        P.adresse && ['Adresse', esc(P.adresse)],
        P.email && ['E-mail', `<a href="mailto:${esc(P.email)}">${esc(P.email)}</a>`],
        P.telephone && ['Téléphone', `<a href="tel:${esc(P.telephone.replace(/[^\d+]/g, ''))}">${esc(P.telephone)}</a>`],
        P.reunions && ['Réunions', esc(P.reunions)],
      ].filter(Boolean);
      const nets = Object.keys(RESEAUX_LABELS).filter(k => R[k])
        .map(k => `<a class="hm-pill" href="${esc(R[k])}" target="_blank" rel="noopener">${RESEAUX_LABELS[k]}</a>`).join('');
      if (!rows.length && !nets) return empty('Coordonnées à compléter.');
      return head + `${rows.length ? `<dl class="hm-contact">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` : ''}
        ${nets ? `<div class="hm-link-buttons">${nets}</div>` : ''}`;
    }
    case 'compte': {
      const target = P.source === 'date' ? P.date : D.event && D.event.startsAt;
      const label = P.libelle || (P.source !== 'date' && D.event ? D.event.title : '');
      if (!target) return empty('Aucun évènement à venir.');
      const units = ['jours', 'heures', 'minutes', ...(P.secondes === false ? [] : ['secondes'])];
      return head + `<div class="hm-countdown" data-countdown="${esc(target)}" data-fin="${esc(P.fin || 'C’est maintenant !')}">
          ${label ? `<p class="hm-count-label">${esc(label)}</p>` : ''}
          <div class="hm-count-units">${units.map(u => `<div data-unit="${u}"><strong>–</strong><span>${u}</span></div>`).join('')}</div>
          <p class="muted hm-meta">${fmtDateTime(target)}${P.source !== 'date' && D.event && D.event.location ? ` · ${esc(D.event.location)}` : ''}</p>
        </div>`;
    }
    case 'faq': {
      const items = P.items || [];
      if (!items.length) return empty('Aucune question pour le moment.');
      return head + `<div class="hm-faq">${items.map((i, k) => `
        <details${k === 0 && P.premiereOuverte ? ' open' : ''}><summary>${esc(i.question)}</summary><div class="hm-text">${esc(i.reponse)}</div></details>`).join('')}</div>`;
    }
    case 'separateur':
      return head + `<div class="hm-sep sep-${P.forme || 'slash'}" role="separator"></div>`;
    case 'photographes': {
      const list = D.photographers || [];
      if (!list.length) return empty('Aucun photographe pour le moment.');
      return head + `<ul class="hm-people">${list.map(p => `
        <li>${P.vignette !== false && p.lastPhotoId
          ? `<span class="hm-avatar" style="background-image:url('/api/photos/${p.lastPhotoId}/thumb')"></span>`
          : `<span class="hm-avatar is-initial">${esc((p.name || '?').charAt(0).toUpperCase())}</span>`}
          <span><strong>${esc(p.name)}</strong><small class="muted">${p.photoCount} photo(s)</small></span></li>`).join('')}</ul>`;
    }
    case 'coups_de_coeur':
      return (D.photos || []).length ? head + carouselHTML(m) : empty('Aucun coup de cœur pour le moment.');
    case 'activite': {
      const list = D.activity || [];
      if (!list.length) return empty('Aucune activité récente.');
      return head + `<ul class="hm-activity">${list.map(a => `
        <li><div><strong>${esc(a.author)}</strong> a ajouté ${a.count} photo${a.count > 1 ? 's' : ''} dans
          <a href="/pages/galerie.html?id=${a.galleryId}">${esc(a.galleryTitle)}</a> <small class="muted">· ${relTime(a.at)}</small></div>
          ${P.vignettes === false ? '' : `<div class="hm-act-thumbs">${(a.photoIds || []).map(id => `
            <a href="/pages/galerie.html?id=${a.galleryId}"><img src="/api/photos/${id}/thumb" alt="" loading="lazy"></a>`).join('')}</div>`}</li>`).join('')}</ul>`;
    }
    default:
      return head;
  }
}

// Formulaire de contact. « precision » est un piège à robots, invisible et hors du parcours au clavier.
function contactFormHTML(m) {
  const P = m.params || {};
  const id = name => `cf-${m.id}-${name}`;
  const subject = (P.sujets || []).length
    ? `<select id="${id('subject')}" name="subject" required><option value="">Choisir…</option>${P.sujets.map(s => `<option>${esc(s)}</option>`).join('')}</select>`
    : `<input id="${id('subject')}" name="subject" maxlength="120" required>`;
  return `<form class="contact-form" data-contact-form data-merci="${esc(P.merci || 'Merci, votre message est bien envoyé. Nous vous répondrons par e-mail.')}">
      <div class="contact-form-row">
        <div class="field"><label for="${id('name')}">Votre nom</label><input id="${id('name')}" name="name" maxlength="80" autocomplete="name" required value="${esc(ME ? ME.displayName : '')}"></div>
        <div class="field"><label for="${id('email')}">Votre e-mail</label><input id="${id('email')}" name="email" type="email" maxlength="120" autocomplete="email" required value="${esc((ME && ME.email) || '')}"></div>
      </div>
      <div class="field"><label for="${id('subject')}">Sujet</label>${subject}</div>
      <div class="field"><label for="${id('message')}">Message</label><textarea id="${id('message')}" name="message" rows="7" maxlength="4000" required></textarea></div>
      <div class="contact-form-trap" aria-hidden="true"><label>Ne pas remplir <input name="precision" tabindex="-1" autocomplete="off"></label></div>
      <p class="muted contact-form-note">Votre nom, votre e-mail et votre message servent uniquement à vous répondre.${
        (m.data || {}).mentions ? ` <a href="${esc(m.data.mentions)}">Mentions légales</a>` : ''}</p>
      <p class="inline"><button type="submit">Envoyer</button> <span class="form-error" role="alert"></span></p>
    </form>`;
}

document.addEventListener('submit', async e => {
  const form = e.target.closest('[data-contact-form]');
  if (!form) return;
  e.preventDefault();
  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  say(form.querySelector('.form-error'), '');
  try {
    await api('/contact', {
      method: 'POST',
      body: Object.fromEntries(['name', 'email', 'subject', 'message', 'precision'].map(k => [k, field(form, k).value])),
    });
    const done = document.createElement('p');
    done.className = 'contact-form-done';
    done.setAttribute('role', 'status');
    done.tabIndex = -1;
    done.textContent = form.dataset.merci;
    form.replaceWith(done);
    done.focus();
  } catch (err) {
    say(form.querySelector('.form-error'), err.message);
    btn.disabled = false;
  }
});

// Texte mis en forme simplement : **gras**, *italique*, [lien](adresse), ## intertitre, - liste,
// 1. liste numérotée, > citation. Tout est échappé avant : aucun HTML saisi n'est interprété.
function richText(src) {
  const inline = t => esc(t)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?![\s*])(.+?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/(?!\/))[^\s)]+)\)/g,
      (m, label, url) => `<a href="${url}"${/^https?:/.test(url) ? ' target="_blank" rel="noopener"' : ''}>${label}</a>`);
  const out = [];
  let para = [];
  let list = null;
  const flush = () => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
    if (list) out.push(`<${list.tag}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  String(src || '').split('\n').forEach(raw => {
    const line = raw.trim();
    let mt;
    if (!line) return flush();
    if ((mt = line.match(/^(#{2,3})\s+(.*)$/))) { flush(); out.push(`<h${mt[1].length + 1}>${inline(mt[2])}</h${mt[1].length + 1}>`); return; }
    if ((mt = line.match(/^>\s?(.*)$/))) { flush(); out.push(`<blockquote>${inline(mt[1])}</blockquote>`); return; }
    if ((mt = line.match(/^(?:[-•]|\*(?=\s))\s+(.*)$/)) || (mt = line.match(/^\d+[.)]\s+(.*)$/))) {
      const tag = /^\d/.test(line) ? 'ol' : 'ul';
      if (para.length || (list && list.tag !== tag)) flush();
      if (!list) list = { tag, items: [] };
      list.items.push(mt[1]);
      return;
    }
    if (list) flush();
    para.push(line);
  });
  flush();
  return out.join('');
}

// « Lire la suite » des billets (un seul écouteur pour toute la page)
document.addEventListener('click', e => {
  const btn = e.target.closest('[data-more]');
  if (!btn) return;
  const main = btn.closest('.hm-post-main');
  const open = main.querySelector('.hm-post-full').hidden;
  main.querySelector('.hm-post-full').hidden = !open;
  main.querySelector('.hm-post-body').hidden = open;
  btn.textContent = open ? 'Réduire' : 'Lire la suite';
});

// Calendrier : mois navigable, jours à évènements cliquables, prochains évènements, ajout à l'agenda (.ics)
const CAL_REGISTRY = [];
function calendarHTML(events, P = {}) {
  const idx = CAL_REGISTRY.push({ events, P }) - 1;
  const now = new Date();
  const aff = P.affichage || (P.grille === false ? 'liste' : 'mois_liste');
  return `<div class="hm-cal is-${aff}" data-cal="${idx}" data-y="${now.getFullYear()}" data-m="${now.getMonth()}">
    ${aff === 'liste' ? '' : `<div class="cal-head">
        <button type="button" class="cal-nav" data-cal-nav="-1" aria-label="Mois précédent">‹</button>
        <strong class="cal-month" aria-live="polite"></strong>
        <button type="button" class="cal-nav" data-cal-nav="1" aria-label="Mois suivant">›</button>
      </div>
      <div class="cal-grid"></div>`}
    ${aff === 'mois' ? '' : '<div class="cal-agenda"></div>'}
  </div>`;
}

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const fmtTime = d => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

function renderCalendar(root) {
  const { events, P } = CAL_REGISTRY[root.dataset.cal];
  const y = Number(root.dataset.y);
  const mo = Number(root.dataset.m);
  const sel = root.dataset.day ? Number(root.dataset.day) : null;
  const now = new Date();
  const grid = root.querySelector('.cal-grid');
  if (grid) {
    const first = new Date(y, mo, 1);
    root.querySelector('.cal-month').textContent = first.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    const inMonth = events.filter(e => { const d = new Date(e.startsAt); return d.getFullYear() === y && d.getMonth() === mo; });
    const days = new Map();
    inMonth.forEach(e => { const k = new Date(e.startsAt).getDate(); days.set(k, (days.get(k) || 0) + 1); });
    const offset = (first.getDay() + 6) % 7;
    const count = new Date(y, mo + 1, 0).getDate();
    grid.innerHTML = ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map(d => `<span class="cal-weekday">${d}</span>`).join('')
      + '<span></span>'.repeat(offset)
      + Array.from({ length: count }, (_, i) => {
        const day = i + 1;
        const date = new Date(y, mo, day);
        const cls = ['cal-cell', sameDay(date, now) ? 'cal-today' : '', days.has(day) ? 'cal-event' : '',
          sel === day ? 'is-selected' : '', date < new Date(now.getFullYear(), now.getMonth(), now.getDate()) ? 'is-past' : ''].filter(Boolean).join(' ');
        return days.has(day)
          ? `<button type="button" class="${cls}" data-day="${day}" title="${days.get(day)} évènement(s)">${day}</button>`
          : `<span class="${cls}">${day}</span>`;
      }).join('');
    // Navigation limitée aux mois pour lesquels on a les évènements (mois précédent à un an)
    const index = (y - now.getFullYear()) * 12 + mo - now.getMonth();
    root.querySelector('[data-cal-nav="-1"]').disabled = index <= -1;
    root.querySelector('[data-cal-nav="1"]').disabled = index >= 11;
  }
  const agenda = root.querySelector('.cal-agenda');
  if (!agenda) return;
  let list;
  let title = '';
  if (sel) {
    list = events.filter(e => sameDay(new Date(e.startsAt), new Date(y, mo, sel)));
    title = `<p class="cal-agenda-title">${esc(new Date(y, mo, sel).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }))}
      <button type="button" class="cal-all" data-cal-all>Tous les évènements</button></p>`;
  } else {
    list = events.filter(e => new Date(e.endsAt || e.startsAt) >= now).slice(0, P.nombre || 5);
  }
  agenda.innerHTML = title + (list.length
    ? `<ul class="cal-list">${list.map(e => {
        const d = new Date(e.startsAt);
        const hours = `${fmtTime(e.startsAt)}${e.endsAt && sameDay(d, new Date(e.endsAt)) ? `–${fmtTime(e.endsAt)}` : ''}`;
        return `<li class="cal-item">
          <time class="hm-date" datetime="${esc(e.startsAt)}"><b>${d.getDate()}</b>${esc(d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', ''))}</time>
          <div><strong>${esc(e.title)}</strong>
            <small class="muted">${esc(d.toLocaleDateString('fr-FR', { weekday: 'long' }))} · ${hours}${e.location ? ` · ${esc(e.location)}` : ''}</small></div>
          ${P.agenda === false ? '' : `<button type="button" class="cal-ics" data-ics="${events.indexOf(e)}" title="Ajouter à mon agenda" aria-label="Ajouter « ${esc(e.title)} » à mon agenda">＋</button>`}
        </li>`;
      }).join('')}</ul>`
    : `<p class="muted">${sel ? 'Aucun évènement ce jour-là.' : 'Aucun évènement à venir.'}</p>`);
}

// Fichier .ics pour ajouter un évènement à son agenda (téléphone, Outlook, Google Agenda…)
function downloadIcs(ev) {
  const f = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const end = ev.endsAt || new Date(new Date(ev.startsAt).getTime() + 2 * 3600e3).toISOString();
  const txt = v => String(v || '').replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ASCG Photo//FR', 'BEGIN:VEVENT',
    `UID:evenement-${ev.id}@${location.hostname}`, `DTSTAMP:${f(new Date())}`, `DTSTART:${f(ev.startsAt)}`, `DTEND:${f(end)}`,
    `SUMMARY:${txt(ev.title)}`, ev.location ? `LOCATION:${txt(ev.location)}` : null, 'END:VEVENT', 'END:VCALENDAR']
    .filter(Boolean).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  a.download = `${(ev.title || 'evenement').replace(/[^\w\u00C0-\u017F -]+/g, '').trim() || 'evenement'}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function setupCalendars() {
  document.querySelectorAll('[data-cal]').forEach(root => {
    renderCalendar(root);
    root.addEventListener('click', e => {
      const nav = e.target.closest('[data-cal-nav]');
      const day = e.target.closest('[data-day]');
      const ics = e.target.closest('[data-ics]');
      if (nav) {
        const d = new Date(Number(root.dataset.y), Number(root.dataset.m) + Number(nav.dataset.calNav), 1);
        root.dataset.y = d.getFullYear();
        root.dataset.m = d.getMonth();
        delete root.dataset.day;
      } else if (day) {
        if (root.dataset.day === day.dataset.day) delete root.dataset.day; else root.dataset.day = day.dataset.day;
      } else if (e.target.closest('[data-cal-all]')) {
        delete root.dataset.day;
      } else if (ics) {
        downloadIcs(CAL_REGISTRY[root.dataset.cal].events[Number(ics.dataset.ics)]);
        return;
      } else return;
      renderCalendar(root);
    });
  });
}

// Photos : diaporama (fondu, glissé ou zoom), mosaïque de vignettes ou bande défilante
function carouselHTML(m) {
  const P = m.params || {};
  const photos = (m.data && m.data.photos) || [];
  if (!photos.length) return '<p class="muted">Aucune photo visible pour le moment.</p>';
  const caption = p => (P.legende === false ? '' : `<figcaption><strong>${esc(p.title || '')}</strong>${p.author ? ` <span>${esc(p.author)}</span>` : ''}${p.galleryTitle ? ` <span>· ${esc(p.galleryTitle)}</span>` : ''}</figcaption>`);
  const link = p => `/pages/galerie.html?id=${p.galleryId}`;
  if (P.affichage === 'mosaique') {
    return `<div class="hm-mosaic">${photos.map(p => `
      <a href="${link(p)}" title="${esc(p.title || '')}"><img src="${p.thumbUrl}" alt="${esc(p.title || '')}" loading="lazy">${
        P.legende === false ? '' : `<span class="hm-mosaic-cap">${esc(p.title || '')}</span>`}</a>`).join('')}</div>`;
  }
  if (P.affichage === 'bande') {
    return `<div class="hm-strip${P.auto === false ? '' : ' is-auto'}" style="--dur:${photos.length * (P.intervalle || 6)}s"><div class="hm-strip-track">${
      [...photos, ...(P.auto === false ? [] : photos)].map(p => `
        <a href="${link(p)}"><figure><img src="${p.previewUrl}" alt="${esc(p.title || '')}" loading="lazy">${caption(p)}</figure></a>`).join('')}</div></div>`;
  }
  const auto = P.auto !== false && photos.length > 1;
  return `
    <div class="carousel car-${P.transition || 'fondu'} fit-${P.ajustement || 'remplir'}" data-carousel data-interval="${P.intervalle || 6}"
      data-auto="${auto ? 1 : 0}" tabindex="0" aria-roledescription="carrousel" aria-label="${esc(P.titre || 'Photos')}">
      <div class="car-stage">${photos.map((p, i) => `
        <figure class="car-slide${i === 0 ? ' is-active' : ''}" aria-hidden="${i === 0 ? 'false' : 'true'}">
          <img src="${p.previewUrl}" alt="${esc(p.title || '')}" loading="${i === 0 ? 'eager' : 'lazy'}" draggable="false">
          ${caption(p)}
        </figure>`).join('')}
        ${auto && P.progression !== false ? '<span class="car-progress"><i></i></span>' : ''}
        ${P.navigation === false || photos.length < 2 ? '' : `
          <button type="button" class="car-arrow is-prev" data-car="prev" aria-label="Photo précédente">‹</button>
          <button type="button" class="car-arrow is-next" data-car="next" aria-label="Photo suivante">›</button>`}
        ${P.pleinEcran === false ? '' : '<button type="button" class="car-full" data-car="full" aria-label="Plein écran" title="Plein écran">⤢</button>'}
      </div>
      ${P.points === false || photos.length < 2 ? '' : `<div class="car-dots" role="tablist">${photos.map((_, i) => `
        <button type="button" data-car-dot="${i}" aria-label="Photo ${i + 1}"${i === 0 ? ' class="is-on"' : ''}></button>`).join('')}</div>`}
    </div>`;
}

// Diaporamas : défilement automatique (pause au survol, au focus et hors écran), flèches, points,
// glisser du doigt, flèches du clavier, plein écran
function setupCarousels() {
  document.querySelectorAll('[data-carousel]').forEach(root => {
    const slides = [...root.querySelectorAll('.car-slide')];
    const dots = [...root.querySelectorAll('[data-car-dot]')];
    const bar = root.querySelector('.car-progress > i');
    const duration = Number(root.dataset.interval) * 1000;
    let current = 0;
    let elapsed = 0;
    let hover = false;
    let visible = true;
    const show = n => {
      current = (n + slides.length) % slides.length;
      slides.forEach((s, k) => { s.classList.toggle('is-active', k === current); s.setAttribute('aria-hidden', k === current ? 'false' : 'true'); });
      dots.forEach((d, k) => d.classList.toggle('is-on', k === current));
      elapsed = 0;
      if (bar) bar.style.width = '0%';
    };
    root.addEventListener('click', e => {
      const b = e.target.closest('[data-car], [data-car-dot]');
      if (!b) return;
      if (b.dataset.carDot !== undefined) show(Number(b.dataset.carDot));
      else if (b.dataset.car === 'prev') show(current - 1);
      else if (b.dataset.car === 'next') show(current + 1);
      else if (b.dataset.car === 'full') {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (root.requestFullscreen) root.requestFullscreen().catch(() => {});
      }
    });
    root.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') show(current - 1);
      if (e.key === 'ArrowRight') show(current + 1);
    });
    // Glisser du doigt (ou de la souris) sur la photo
    let startX = null;
    const stage = root.querySelector('.car-stage');
    stage.addEventListener('pointerdown', e => { if (!e.target.closest('button')) startX = e.clientX; });
    stage.addEventListener('pointerup', e => {
      if (startX === null) return;
      const dx = e.clientX - startX;
      startX = null;
      if (Math.abs(dx) > 40) show(current + (dx < 0 ? 1 : -1));
    });
    root.addEventListener('mouseenter', () => { hover = true; });
    root.addEventListener('mouseleave', () => { hover = false; });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; }).observe(root);
    }
    if (root.dataset.auto !== '1') return;
    const STEP = 100;
    setInterval(() => {
      if (hover || !visible || document.hidden || root.contains(document.activeElement)) return;
      elapsed += STEP;
      if (bar) bar.style.width = `${Math.min(100, (elapsed / duration) * 100)}%`;
      if (elapsed >= duration) show(current + 1);
    }, STEP);
  });
}

// Apparition des modules au défilement, et chiffres qui s'incrémentent
function setupHomeEffects() {
  const animated = [...document.querySelectorAll('.hm-anim, .hm-stat strong[data-count]')];
  const reveal = el => {
    el.classList.add('is-in');
    if (el.dataset.count === undefined) return;
    const target = Number(el.dataset.count);
    const start = performance.now();
    const step = t => {
      const k = Math.min(1, (t - start) / 1200);
      el.textContent = Math.round(target * (1 - Math.pow(1 - k, 3))).toLocaleString('fr-FR');
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    animated.forEach(el => el.classList.add('is-in'));
    return;
  }
  const io = new IntersectionObserver(entries => entries.forEach(e => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    reveal(e.target);
  }), { threshold: 0.15 });
  animated.forEach(el => io.observe(el));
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
// Auteurs des photos d'une galerie : le nom s'il est seul, sinon leur nombre
const authorsLabel = names => (!names || !names.length ? '' : `${names.length === 1 ? esc(names[0]) : `${names.length} auteurs`} · `);

async function refreshGalleries() {
  const { galleries } = await api('/galleries');
  $('#gallery-list').innerHTML = galleries.length
    ? galleries.map(g => {
        // Couverture en mosaïque : 1 grande et jusqu'à 3 petites (charte « Chambre noire »)
        const ids = (g.thumbIds || []).slice(0, 4);
        const cover = ids.length
          ? `<div class="gcard-cover n${ids.length}">${ids.map(id => `<span style="background-image:url('/api/photos/${id}/thumb')"></span>`).join('')}</div>`
          : '<div class="gcard-cover empty">Aucune photo</div>';
        return `
        <a class="card gallery-link gcard" href="/pages/galerie.html?id=${g.id}">
          ${cover}
          <div class="gcard-body">
            <span class="gcard-title">${esc(g.title)}</span>
            <span class="gcard-meta">${authorsLabel(g.authors)}${g.photoCount} photo(s) <span class="badge">${esc(GALLERY_VISIBILITY_LABELS[g.visibility])}</span></span>
          </div>
        </a>`;
      }).join('')
    : '<p class="muted">Aucune galerie accessible.</p>';
}

async function pageGalleries() {
  await refreshGalleries();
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
    if (sectionClosed(err)) return;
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
    if (sectionClosed(err)) return;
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
    ${contest.jurors && contest.jurors.length ? `<p class="muted">Jurés : ${contest.jurors.map(j => esc(j.displayName)).join(', ') || '—'}</p>` : ''}
    ${contest.members && Array.isArray(contest.members) ? `<p class="muted">Membres invités : ${contest.members.map(m => esc(m.displayName)).join(', ') || '—'}</p>` : ''}
    <div id="contest-actions"></div>`;

  if (isManager() && !['clos', 'archive'].includes(contest.status)) {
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
  if (contest.notesVisible && !contest.me.anonymous) {
    $('#ranking-block').hidden = false;
    await renderRanking(id);
  } else {
    $('#ranking-block').hidden = true;
    view.insertAdjacentHTML('beforeend',
      '<p class="muted">Les moyennes et les classements seront publiés à la clôture du concours.</p>');
  }
}

// Formulaire de modification d'un concours (gestionnaire des concours).
// Mêmes règles que l'administration : tout est modifiable tant que le concours n'est pas terminé.
async function renderContestEditor(contest, id) {
  if (!isManager() || ['clos', 'archive'].includes(contest.status)) return;
  const { users } = await api('/contests/people');
  const memberIds = (Array.isArray(contest.members) ? contest.members : []).map(m => m.id);
  const jurorIds = (Array.isArray(contest.jurors) ? contest.jurors : []).map(j => j.id);
  const boxes = (name, selected) => users.filter(u => name !== 'members' || MEMBER_ROLES.includes(u.role)).map(u => `
    <label class="check"><input type="checkbox" name="${name}" value="${u.id}"${selected.includes(u.id) ? ' checked' : ''}> ${esc(u.displayName)} <span class="muted">(${esc(u.role)})</span></label>`).join('');

  $('#contest-view').insertAdjacentHTML('beforeend', `
    <button class="toggle" data-toggle="contest-edit">Modifier le concours</button>
    <section class="card" id="contest-edit" hidden>
      <h2>Modifier le concours</h2>
      <form id="contest-edit-form">
        <div class="field"><label>Titre</label><input name="title" value="${esc(contest.title)}" required></div>
        <div class="field"><label>Visibilité des notes</label>
          <select name="notesVisibility">
            <option value="fin"${contest.notesVisibility === 'fin' ? ' selected' : ''}>À la fin du concours</option>
            <option value="pendant"${contest.notesVisibility === 'pendant' ? ' selected' : ''}>Pendant le concours</option>
          </select></div>
        <h3>Membres invités</h3>
        <div class="checks">${boxes('members', memberIds)}</div>
        <h3>Jurés</h3>
        <div class="checks">${boxes('jurors', jurorIds)}</div>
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
      jurorIds: pick('jurors'),
    };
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
  const anonymous = Boolean(contest.me.anonymous);
  const canScore = Boolean(contest.me.canScore);
  const list = viewPhotos(photos);
  registerLightbox(list, { anonymous, canScore });

  const rows = list.map((p, i) => {
    const thumb = p.thumbUrl
      ? `<button class="thumb-btn" data-lb="${i}" aria-label="Agrandir ${esc(p.title)}"><div class="thumb mini" style="background-image:url('${p.thumbUrl}');background-size:cover"></div></button>`
      : '<div class="thumb mini"></div>';
    const info = `${esc(p.title)}${p.author ? `<br><small class="muted">${esc(p.author)}</small>` : ''}`;
    let mine = hasMyScore(p) ? p.myScore : '—';
    if (canScore) {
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
// Menus thématiques ; chaque menu a ses sous-onglets (même présentation que l'accueil).
// Sous-onglet : [clé, libellé, panneau]
const ADMIN_MENUS = [
  { key: 'pages', label: 'Pages', items: [
    ['pages', 'Pages', 'pages'],
    ['billets', 'Billets', 'posts'],
    ['evenements', 'Évènements', 'events'],
  ] },
  { key: 'messages', label: 'Messages', items: [
    ['messages', 'Messages', 'messages'],
  ] },
  { key: 'galeries', label: 'Galeries', items: [
    ['galeries', 'Galeries', 'galleries'],
    ['concours', 'Concours', 'contests'],
  ] },
  { key: 'fichiers', label: 'Fichiers', items: [
    ['fichiers', 'Fichiers du site', 'files'],
  ] },
  { key: 'membres', label: 'Membres', items: [
    ['utilisateurs', 'Utilisateurs', 'users'],
    ['roles', 'Rôles et accès', 'roles'],
  ] },
];
let ADMIN_ALLOWED = [];   // menus et sous-onglets accessibles à l'utilisateur
let ADMIN_CURRENT = null; // { menu, item, panel }
const TAB_LOADERS = {};

// Construit la barre des menus ; renvoie le menu et le sous-onglet demandés dans l'adresse (#menu/sous-onglet)
function adminTabs() {
  ADMIN_ALLOWED = isManager() ? ADMIN_MENUS : [];
  if (!ADMIN_ALLOWED.length) {
    $('#main').innerHTML = '<p class="muted">Accès refusé.</p>';
    return null;
  }
  const bar = $('#tabs');
  bar.innerHTML = ADMIN_ALLOWED.map(m => `<button class="secondary" data-menu="${m.key}">${m.label}</button>`).join('');
  bar.querySelectorAll('[data-menu]').forEach(btn => btn.addEventListener('click', () => {
    PAGE_EDITED = null; // le menu « Pages » ramène toujours à la liste
    openAdmin(btn.dataset.menu);
  }));
  const [menu, item] = decodeURIComponent(location.hash.slice(1)).split('/');
  return { menu, item };
}

// Menu et sous-onglet actifs : boutons, sous-onglets et adresse de la page
function setAdminCurrent(menu, item) {
  ADMIN_CURRENT = { menu: menu.key, item: item[0], panel: item[2] };
  $('#tabs').querySelectorAll('[data-menu]').forEach(b => b.classList.toggle('secondary', b.dataset.menu !== menu.key));
  const sub = $('#subtabs');
  sub.hidden = menu.items.length < 2;
  sub.innerHTML = menu.items.map(i => `
    <button type="button" data-item="${i[0]}"${i[0] === item[0] ? ' class="is-on"' : ''}>${i[1]}</button>`).join('');
  sub.querySelectorAll('[data-item]').forEach(b => b.addEventListener('click', () => openAdmin(menu.key, b.dataset.item)));
  history.replaceState(null, '', `#${menu.key}/${item[0]}`);
}

function openAdmin(menuKey, itemKey) {
  const menu = ADMIN_ALLOWED.find(m => m.key === menuKey) || ADMIN_ALLOWED[0];
  const item = menu.items.find(i => i[0] === itemKey) || menu.items[0];
  const [, , panelKey] = item;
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
      openAdmin(menu.key, item[0]);
    });
    return;
  }
  clearTrackers();
  setAdminCurrent(menu, item);
  document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== panelKey; });
  if (TAB_LOADERS[panelKey]) TAB_LOADERS[panelKey]().catch(err => {
    const panel = document.querySelector(`[data-panel="${panelKey}"]`);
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
          <td>${esc((roles.find(r => r.id === u.roleId) || {}).label || u.role)}</td>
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
      <div class="field"><label>Rôle</label><select name="roleId">${roleOptions(roles, (roles.find(r => r.name === 'membre') || {}).id)}</select></div>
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
const GALLERY_VISIBILITY_LABELS = { public: 'Public', prive: 'Privé', masque: 'Masqué' };
const GALLERY_UPLOAD_LABELS = { membres: 'Tous les membres', gestionnaires: 'Administrateurs seulement' };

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
  const { galleries: all } = await api('/admin/galleries');
  // Les galeries de concours se gèrent depuis le concours : elles ne sont pas listées ici
  const galleries = all.filter(g => g.kind !== 'concours');
  const panel = document.querySelector('[data-panel="galleries"]');
  const byId = new Map(galleries.map(g => [g.id, g]));
  const select = (name, labels, selected) => `<select name="${name}">${Object.entries(labels)
    .map(([v, l]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  panel.innerHTML = `
    <p id="galleries-msg" class="muted" role="status"></p>
    <p><button class="toggle" data-toggle="gal-new">+ Nouvelle galerie</button></p>
    <section class="card" id="gal-new" hidden>
      <h2>Nouvelle galerie</h2>
      <form id="gal-form">
        <div class="field"><label for="gal-g-title">Titre</label><input id="gal-g-title" name="title" maxlength="120" required></div>
        <div class="field"><label for="gal-g-visibility">Visibilité</label><select id="gal-g-visibility" name="visibility">${
          Object.entries(GALLERY_VISIBILITY_LABELS).map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></div>
        <div class="field"><label for="gal-g-upload">Qui peut déposer des photos</label><select id="gal-g-upload" name="uploadAccess">${
          Object.entries(GALLERY_UPLOAD_LABELS).map(([v, l]) => `<option value="${v}"${v === 'membres' ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <button type="submit">Créer la galerie</button>
        <span id="gal-form-msg" class="muted" role="status"></span>
      </form>
    </section>
    ${galleries.length ? `<div class="table-wrap"><table>
      <thead><tr><th></th><th>Nom</th><th>Visibilité</th><th>Qui peut déposer</th><th>Auteurs des photos</th><th>Photos</th><th></th></tr></thead>
      <tbody>${galleries.map(g => `
        <tr data-gallery="${g.id}"${g.visibility === 'masque' ? ' class="gallery-hidden"' : ''}>
          <td class="drag-handle" title="Glisser pour changer l'ordre d'affichage">⋮⋮</td>
          <td><input name="title" value="${esc(g.title)}"></td>
          <td>${select('visibility', GALLERY_VISIBILITY_LABELS, g.visibility)}</td>
          <td>${select('uploadAccess', GALLERY_UPLOAD_LABELS, g.uploadAccess)}</td>
          <td title="${esc(g.authors.join(', '))}">${g.authors.length > 2 ? `${g.authors.length} auteurs` : esc(g.authors.join(', ')) || '—'}</td>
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
    title: g.title, visibility: g.visibility, uploadAccess: g.uploadAccess,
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

  // Une galerie masquée ne bouge qu'à l'enregistrement (rechargement du tableau)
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


// Rôles et accès : rappel des règles du site (fixes, voir backend/src/services/access.js)
TAB_LOADERS.roles = async () => {
  const yes = '<span aria-label="oui">✓</span>';
  const no = '<span class="muted" aria-label="non">—</span>';
  const roles = ['Webmaster', 'Administrateur', 'Membre', 'Juge', 'Visiteur'];
  const rules = [
    ['Voir les galeries publiques', [1, 1, 1, 1, 1]],
    ['Voir les galeries privées', [1, 1, 1, 0, 0]],
    ['Entrer dans la page Concours quand elle est privée', [1, 1, 1, 1, 0]],
    ['Voir les galeries masquées', [1, 1, 0, 0, 0]],
    ['Déposer et télécharger des photos', [1, 1, 1, 0, 0]],
    ['Être invité à participer à un concours', [0, 1, 1, 0, 0]],
    ['Être désigné juré d’un concours', [0, 1, 1, 1, 1]],
    ['Gérer le site (administration)', [1, 1, 0, 0, 0]],
  ];
  document.querySelector('[data-panel="roles"]').innerHTML = `
    <p class="muted">Les règles sont les mêmes pour tout le site. Le rôle de chaque compte se choisit dans l’onglet Utilisateurs.</p>
    <div class="table-wrap"><table class="roles-table">
      <thead><tr><th></th>${roles.map(r => `<th>${r}</th>`).join('')}</tr></thead>
      <tbody>${rules.map(([label, values]) => `<tr><td>${label}</td>${values.map(v => `<td>${v ? yes : no}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>
    <section class="card">
      <h2>Visibilité d’une galerie ou d’une page</h2>
      <ul>
        <li><strong>Public</strong> : tout le monde, même sans compte.</li>
        <li><strong>Privé</strong> : les membres, les administrateurs et les webmasters.</li>
        <li><strong>Masqué</strong> : elle n’apparaît nulle part sur le site. Seuls les administrateurs et les webmasters peuvent l’ouvrir par son adresse.</li>
      </ul>
      <h2>Concours</h2>
      <ul>
        <li><strong>Brouillon</strong> : visible des administrateurs et des webmasters.</li>
        <li><strong>En cours</strong> : visible aussi des membres invités et des jurés. Les jurés ne voient ni les auteurs ni les moyennes.</li>
        <li><strong>Clos</strong> : visible aussi de tous les membres, et des visiteurs si la page Concours est publique. Les jurés voient les résultats ; les photos ne peuvent plus être ajoutées ni supprimées.</li>
        <li><strong>Noter</strong> : toute personne désignée juré du concours, quel que soit son rôle.</li>
      </ul>
    </section>`;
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

// ---------- Accueil : administration de la bannière, de la mise en page, des modules et des évènements ----------
const toLocalInput = iso => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const fromLocalInput = v => (v ? new Date(v).toISOString() : null);
let HOME_SUBTAB = 'banniere';

// Constructeurs de champs
const fNum = (name, label, val, min, max, hint = '') => `<div class="field"><label>${label}</label><input type="number" name="${name}" value="${val ?? ''}" min="${min}" max="${max}">${hint ? `<small class="muted">${hint}</small>` : ''}</div>`;
const fSel = (name, label, options, val) => `<div class="field"><label>${label}</label><select name="${name}">${
  options.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(val ?? '') ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;
const fChk = (name, label, on) => `<label class="check"><input type="checkbox" name="${name}"${on ? ' checked' : ''}> ${label}</label>`;
const fTxt = (name, label, val, max, ph = '') => `<div class="field"><label>${label}</label><input name="${name}" maxlength="${max}" value="${esc(val || '')}" placeholder="${esc(ph)}"></div>`;
const fArea = (name, label, val, max, rows = 4, ph = '') => `<div class="field"><label>${label}</label><textarea name="${name}" rows="${rows}" maxlength="${max}" placeholder="${esc(ph)}">${esc(val || '')}</textarea></div>`;
const when = (cond, html) => `<div data-when="${cond}">${html}</div>`;

// Champ « photo » : numéro de photo, vignette et sélecteur visuel
const photoField = (name, label, val) => `
  <div class="field photo-field"><label>${label}</label>
    <div class="inline">
      <span class="pf-thumb"${val ? ` style="background-image:url('/api/photos/${val}/thumb')"` : ''}></span>
      <input type="number" class="pf-input" name="${name}" value="${val || ''}" min="1" placeholder="aucune">
      <button type="button" class="secondary" data-pick-photo>Choisir…</button>
      <button type="button" class="secondary" data-clear-photo aria-label="Retirer la photo">×</button>
    </div>
  </div>`;

// Fenêtre de choix d'une photo, galerie par galerie. Renvoie l'identifiant choisi ou null.
function pickPhoto(galleries) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box photo-picker" role="dialog" aria-modal="true" aria-label="Choisir une photo">
        <h2>Choisir une photo</h2>
        <div class="field"><label>Galerie</label><select data-pp-gal>${galleries.map(g => `
          <option value="${g.id}">${esc(g.title)} · ${g.photoIds.length} photo(s)${g.visibility === 'public' ? '' : ` · ${esc(GALLERY_VISIBILITY_LABELS[g.visibility])}`}</option>`).join('')}</select></div>
        <div class="pp-grid" data-pp-grid></div>
        <p class="muted">Seuls les visiteurs qui ont accès à la galerie verront la photo.</p>
        <p class="inline"><button type="button" class="secondary" data-pp-cancel>Annuler</button></p>
      </div>`;
    const sel = overlay.querySelector('[data-pp-gal]');
    const grid = overlay.querySelector('[data-pp-grid]');
    const fill = () => {
      const g = galleries.find(x => String(x.id) === sel.value);
      grid.innerHTML = g && g.photoIds.length
        ? g.photoIds.map(id => `<button type="button" class="pp-item" data-pp="${id}" style="background-image:url('/api/photos/${id}/thumb')" aria-label="Photo ${id}"></button>`).join('')
        : '<p class="muted">Aucune photo dans cette galerie.</p>';
    };
    const onKey = e => { if (e.key === 'Escape') close(null); };
    const close = v => { document.removeEventListener('keydown', onKey); overlay.remove(); resolve(v); };
    sel.addEventListener('change', fill);
    grid.addEventListener('click', e => { const b = e.target.closest('[data-pp]'); if (b) close(Number(b.dataset.pp)); });
    overlay.querySelector('[data-pp-cancel]').addEventListener('click', () => close(null));
    overlay.addEventListener('click', e => { if (e.target === overlay) close(null); });
    document.addEventListener('keydown', onKey);
    fill();
    document.body.appendChild(overlay);
  });
}

// Affiche ou masque les champs qui dépendent d'un autre (data-when="nom:valeur1,valeur2")
function applyConditions(root) {
  root.querySelectorAll('[data-when]').forEach(el => {
    const [name, values] = el.dataset.when.split(':');
    const scope = el.parentElement.closest('[data-module], form') || root;
    const ctl = scope.querySelector(`[name="${name}"]`);
    if (!ctl) return;
    const value = ctl.type === 'checkbox' ? String(ctl.checked) : ctl.value;
    el.hidden = !values.split(',').includes(value);
  });
}

// Options partagées
const OPT_STYLES = [['carte', 'Carte (suit le thème)'], ['transparent', 'Sans fond'], ['contour', 'Contour seul'],
  ['accent', 'Couleur pleine'], ['sombre', 'Toujours sombre'], ['verre', 'Verre dépoli']];
const OPT_COULEURS = [['rouge', 'Rouge'], ['taupe', 'Taupe'], ['gris', 'Gris'], ['vert', 'Vert'], ['or', 'Or']];
const OPT_ALIGNS = [['gauche', 'À gauche'], ['centre', 'Centré'], ['droite', 'À droite']];
const OPT_PADDINGS = [['aucune', 'Aucune'], ['compacte', 'Compactes'], ['normale', 'Normales'], ['large', 'Larges']];
const OPT_TITRES = [['petit', 'Petit'], ['normal', 'Normal'], ['grand', 'Grand']];
const OPT_ANIMS = [['aucune', 'Aucune'], ['fondu', 'Fondu'], ['montee', 'Montée'], ['zoom', 'Zoom']];
const OPT_FIT = [['remplir', 'Remplir le cadre (recadrée)'], ['entier', 'Photo entière']];
const CHIFFRES_LABELS = { membres: 'Membres', galeries: 'Galeries', photos: 'Photos', concours: 'Concours', evenements: 'Évènements à venir' };
// Hauteur proposée à l'ajout, selon le type de module (en cases)
const MODULE_DEFAULT_H = {
  titre: 1, bouton: 3, chiffres: 2, liens: 3, photo: 5, carrousel: 5, galeries: 5,
  separateur: 1, compte: 3, faq: 4, contact: 4, carte: 5, video: 5, presentation: 5,
  photographes: 4, coups_de_coeur: 5, activite: 5, formulaire: 6,
};

// Réglages « Contenu » propres à chaque type de module
function moduleContentFields(type, p, { posts, contests, galleries }) {
  const galOptions = [['', 'Toutes les galeries visibles'], ...galleries.map(g => [g.id, g.title])];
  const titre = fTxt('titre', type === 'titre' ? 'Titre de la section' : 'Titre affiché (facultatif)', p.titre, 80)
    + fTxt('chapo', 'Texte d’introduction (facultatif)', p.chapo, 300);
  switch (type) {
    case 'calendrier':
      return titre + `<div class="checks">
          ${fSel('affichage', 'Affichage', [['mois_liste', 'Mois et prochains évènements'], ['liste', 'Prochains évènements seulement'], ['mois', 'Mois seulement']], p.affichage || (p.grille === false ? 'liste' : 'mois_liste'))}
          ${when('affichage:mois_liste,liste', fNum('nombre', 'Évènements à venir affichés', p.nombre || 5, 1, 20))}
        </div>${fChk('agenda', 'Bouton « Ajouter à mon agenda » (fichier .ics)', p.agenda !== false)}
        <p class="muted">Le mois se parcourt avec ‹ › ; un clic sur un jour coloré affiche ses évènements.</p>`;
    case 'carrousel':
      return titre + `<div class="checks">
          ${fSel('affichage', 'Affichage', [['diaporama', 'Diaporama'], ['mosaique', 'Mosaïque de vignettes'], ['bande', 'Bande défilante']], p.affichage)}
          ${fSel('galerieId', 'Photos de', galOptions, p.galerieId)}
          ${fSel('ordre', 'Ordre', [['recentes', 'Les plus récentes'], ['anciennes', 'Les plus anciennes'], ['aleatoire', 'Au hasard']], p.ordre)}
          ${fNum('nombre', 'Nombre de photos', p.nombre || 8, 1, 30)}
        </div>
        ${when('affichage:diaporama,bande', `<div class="checks">
          ${fNum('intervalle', 'Secondes par photo', p.intervalle || 6, 3, 60)}
          ${when('affichage:diaporama', fSel('transition', 'Transition', [['fondu', 'Fondu'], ['glisse', 'Glissé'], ['zoom', 'Zoom lent']], p.transition))}
          ${when('affichage:diaporama', fSel('ajustement', 'Cadrage', OPT_FIT, p.ajustement))}
        </div>
        ${fChk('auto', 'Défilement automatique', p.auto !== false)}`)}
        ${fChk('legende', 'Afficher les légendes', p.legende !== false)}
        ${when('affichage:diaporama', `<div class="inline">
          ${fChk('navigation', 'Flèches ‹ ›', p.navigation !== false)}
          ${fChk('points', 'Points de navigation', p.points !== false)}
          ${fChk('progression', 'Barre de progression', p.progression !== false)}
          ${fChk('pleinEcran', 'Bouton plein écran', p.pleinEcran !== false)}
        </div>`)}`;
    case 'billets':
      return titre + `<div class="checks">
          ${fSel('affichage', 'Affichage', [['liste', 'Liste'], ['cartes', 'Cartes'], ['chronologie', 'Chronologie']], p.affichage)}
          ${fNum('nombre', 'Nombre de billets', p.nombre || 3, 1, 10)}
          ${when('affichage:liste,cartes', fNum('colonnes', 'Colonnes', p.colonnes || 1, 1, 3))}
          ${fNum('extrait', 'Longueur de l’extrait', p.extrait || 0, 0, 2000, '0 = texte entier')}
        </div>${fChk('lireSuite', '« Lire la suite » pour déplier le texte complet', p.lireSuite !== false)}
        ${fChk('auteur', 'Afficher l’auteur et la date', p.auteur !== false)}`;
    case 'billet': {
      const options = [...posts];
      if (p.postId && !options.some(b => b.id === p.postId)) options.push({ id: p.postId, title: `Billet n° ${p.postId}`, published: true });
      return titre + `<div class="checks">
          ${fSel('postId', 'Billet affiché', [['', 'Le dernier billet publié'], ...options.map(b => [b.id, b.title + (b.published ? '' : ' (brouillon)')])], p.postId)}
          ${fNum('extrait', 'Longueur de l’extrait', p.extrait || 0, 0, 2000, '0 = texte entier')}
        </div>${fChk('lireSuite', '« Lire la suite » pour déplier le texte complet', p.lireSuite !== false)}
        ${fChk('auteur', 'Afficher l’auteur et la date', p.auteur !== false)}`;
    }
    case 'texte':
      return titre + fArea('contenu', 'Texte', p.contenu, 5000, 7, '## Intertitre\nUn paragraphe avec du **gras**, de l’*italique* et un [lien](https://…).\n- un point\n- un autre point')
        + '<p class="muted">Mise en forme : **gras**, *italique*, [texte du lien](https://… ou /api/files/…), ## intertitre, - liste, 1. liste numérotée, &gt; citation.</p>'
        + `<div class="checks">
          ${fSel('taille', 'Taille du texte', [['petit', 'Petit'], ['normal', 'Normal'], ['grand', 'Grand'], ['citation', 'Citation']], p.taille)}
          ${when('taille:petit,normal,grand', fNum('colonnes', 'Colonnes', p.colonnes || 1, 1, 3))}
          ${when('taille:citation', fTxt('auteurCitation', 'Auteur de la citation', p.auteurCitation, 120))}
        </div>
        ${fChk('miseEnForme', 'Appliquer la mise en forme', p.miseEnForme !== false)}
        ${when('taille:petit,normal,grand', fChk('lettrine', 'Lettrine (grande première lettre)', !!p.lettrine))}`;
    case 'liens': {
      const lines = (p.items || []).map(i => [i.titre, i.url, i.description || '', ...(i.image ? [i.image] : [])].join(' | ')).join('\n');
      return titre + fArea('liens', 'Liens : une ligne par lien, « Titre | adresse | description | logo »', lines, 20000, 6, 'Fédération photo | https://example.org | Adhésion et assurance | /api/files/3/logo.png')
        + '<p class="muted">L’adresse peut être un site (https://…) ou un fichier du site (/api/files/…). Le logo est facultatif : copiez le lien d’une image depuis Administration → Fichiers.</p>'
        + `<div class="checks">${fSel('affichage', 'Affichage', [['liste', 'Liste'], ['boutons', 'Boutons'], ['cartes', 'Cartes'], ['logos', 'Mur de logos']], p.affichage)}</div>`
        + fChk('nouvelOnglet', 'Ouvrir les sites externes dans un nouvel onglet', p.nouvelOnglet !== false);
    }
    case 'resultats': {
      const closed = contests.filter(c => c.status === 'clos');
      return titre + `<div class="checks">
          ${fSel('concoursId', 'Concours', [['', 'Le dernier concours clôturé'], ...closed.map(c => [c.id, c.title])], p.concoursId)}
          ${fNum('nombre', 'Photos classées', p.nombre || 3, 1, 10)}
        </div>${fChk('podium', 'Podium pour les 3 premiers', !!p.podium)}
        ${fChk('vignettes', 'Afficher les vignettes des photos', !!p.vignettes)}
        ${fChk('notes', 'Barres de note sur 20', p.notes !== false)}`;
    }
    case 'photo':
      return titre + `<div class="checks">
          ${fSel('choix', 'Photo affichée', [['recente', 'La plus récente'], ['aleatoire', 'Au hasard (change à chaque visite)'], ['premiere', 'La première'], ['photo', 'Une photo précise']], p.choix)}
          ${when('choix:recente,aleatoire,premiere', fSel('galerieId', 'Dans', galOptions, p.galerieId))}
          ${fSel('ajustement', 'Cadrage', OPT_FIT, p.ajustement)}
        </div>
        ${when('choix:photo', photoField('photoId', 'Photo', p.photoId))}
        ${fChk('legende', 'Afficher la légende', p.legende !== false)}${fChk('lien', 'Ouvrir la galerie au clic', p.lien !== false)}`;
    case 'galeries':
      return titre + `<div class="checks">
          ${fSel('affichage', 'Affichage', [['mosaique', 'Cartes en mosaïque'], ['couverture', 'Cartes avec une photo'], ['liste', 'Liste simple']], p.affichage)}
          ${fSel('ordre', 'Ordre', [['club', 'Ordre du club'], ['recentes', 'Les plus récentes']], p.ordre)}
          ${fNum('nombre', 'Nombre de galeries', p.nombre || 4, 1, 12)}
          ${when('affichage:mosaique,couverture', fNum('colonnes', 'Colonnes', p.colonnes || 2, 1, 6))}
        </div>`;
    case 'chiffres': {
      const on = p.elements || ['membres', 'galeries', 'photos', 'concours'];
      return titre + `<div class="field"><label>Chiffres affichés</label><div class="inline">${
        Object.entries(CHIFFRES_LABELS).map(([k, l]) => fChk(`el-${k}`, l, on.includes(k))).join('')}</div></div>`;
    }
    case 'concours':
      return titre + `<div class="checks">${fNum('nombre', 'Nombre de concours', p.nombre || 3, 1, 6)}</div>`
        + fChk('pause', 'Inclure les concours en pause', p.pause !== false)
        + fChk('dates', 'Afficher la date de clôture', p.dates !== false);
    case 'bouton':
      return titre + fArea('texte', 'Texte d’accroche (facultatif)', p.texte, 500, 2) + `<div class="checks">
          ${fTxt('libelle', 'Texte du bouton', p.libelle || 'Découvrir', 40)}
          ${fTxt('url', 'Lien (https://… ou /pages/…)', p.url || '/pages/galeries.html', 300)}
          ${fSel('taille', 'Taille', [['normal', 'Normal'], ['grand', 'Grand']], p.taille)}
        </div>${fChk('nouvelOnglet', 'Ouvrir dans un nouvel onglet', !!p.nouvelOnglet)}`;
    case 'titre':
      return titre + fChk('trait', 'Barre oblique de la charte devant le titre', p.trait !== false);
    case 'presentation':
      return titre + photoField('photoId', 'Photo', p.photoId)
        + fArea('texte', 'Texte', p.texte, 3000, 5) + `<div class="checks">
          ${fSel('image', 'Place de la photo', [['gauche', 'À gauche'], ['droite', 'À droite'], ['haut', 'Au-dessus']], p.image)}
          ${fSel('proportion', 'Largeur de la photo', [['tiers', 'Un tiers'], ['moitie', 'La moitié'], ['deux-tiers', 'Deux tiers']], p.proportion)}
          ${fTxt('libelle', 'Bouton : texte (facultatif)', p.libelle, 40, 'En savoir plus')}
          ${fTxt('url', 'Bouton : lien', p.url, 300, '/pages/galeries.html')}
        </div>`;
    case 'video':
      return titre + fTxt('url', 'Adresse de la vidéo (YouTube, Vimeo ou Dailymotion)', p.url, 300, 'https://www.youtube.com/watch?v=…')
        + `<div class="checks">${fSel('format', 'Format', [['16:9', 'Paysage 16:9'], ['4:3', 'Classique 4:3'], ['1:1', 'Carré'], ['9:16', 'Portrait 9:16']], p.format)}</div>`
        + fTxt('legende', 'Légende (facultatif)', p.legende, 200);
    case 'carte':
      return titre + `<div class="checks">
          <div class="field"><label>Coordonnées (latitude, longitude)</label>
            <input name="coords" value="${p.lat !== null && p.lat !== undefined ? `${p.lat}, ${p.lon}` : ''}" placeholder="43.6463, 0.5857">
            <small class="muted">Sur openstreetmap.org ou Google Maps : clic droit sur le lieu, puis copier les coordonnées.</small></div>
          ${fNum('zoom', 'Zoom (3 = pays, 19 = rue)', p.zoom || 15, 3, 19)}
        </div>` + fArea('adresse', 'Adresse affichée', p.adresse, 300, 2)
        + fChk('itineraire', 'Lien « Itinéraire »', p.itineraire !== false);
    case 'formulaire':
      return titre + fArea('sujets', 'Sujets proposés, un par ligne (vide = sujet libre)', (p.sujets || []).join('\n'), 1600, 4, 'Adhésion\nPartenariat\nAutre demande')
        + fTxt('merci', 'Message affiché après l’envoi (facultatif)', p.merci, 300, 'Merci, votre message est bien envoyé. Nous vous répondrons par e-mail.')
        + '<p class="muted">Les messages arrivent dans <a href="#messages/messages" data-go-messages>Administration → Messages</a>, où se règle aussi l’adresse e-mail de réception.</p>';
    case 'contact': {
      const R = p.reseaux || {};
      return titre + fArea('adresse', 'Adresse', p.adresse, 300, 2) + `<div class="checks">
          ${fTxt('email', 'E-mail', p.email, 120)}
          ${fTxt('telephone', 'Téléphone', p.telephone, 40)}
        </div>` + fArea('reunions', 'Réunions et horaires', p.reunions, 500, 2, 'Tous les jeudis à 20 h 30, salle…')
        + `<div class="checks">${Object.entries(RESEAUX_LABELS).map(([k, l]) => fTxt(`res-${k}`, l, R[k], 300, 'https://…')).join('')}</div>`;
    }
    case 'compte':
      return titre + `<div class="checks">
          ${fSel('source', 'Compte à rebours jusqu’à', [['evenement', 'Le prochain évènement du calendrier'], ['date', 'Une date précise']], p.source)}
          ${when('source:date', `<div class="field"><label>Date et heure</label><input type="datetime-local" name="date" value="${toLocalInput(p.date)}"></div>`)}
          ${fTxt('libelle', 'Libellé (vide = titre de l’évènement)', p.libelle, 80)}
          ${fTxt('fin', 'Message une fois la date passée', p.fin, 120, 'C’est maintenant !')}
        </div>` + fChk('secondes', 'Afficher les secondes', p.secondes !== false);
    case 'faq': {
      const lines = (p.items || []).map(i => `${i.question} | ${i.reponse.replace(/\n/g, ' ')}`).join('\n');
      return titre + fArea('faq', 'Une ligne par question, au format « Question ? | Réponse »', lines, 70000, 6, 'Comment adhérer ? | Venez nous rencontrer un jeudi soir.')
        + fChk('premiereOuverte', 'Première réponse dépliée', !!p.premiereOuverte);
    }
    case 'separateur':
      return titre + fSel('forme', 'Forme', [['slash', 'Barre oblique de la charte'], ['trait', 'Trait fin'], ['points', 'Trois points'], ['vide', 'Espace vide']], p.forme);
    case 'photographes':
      return titre + `<div class="checks">
          ${fNum('nombre', 'Nombre de photographes', p.nombre || 8, 1, 24)}
          ${fSel('ordre', 'Ordre', [['photos', 'Les plus de photos'], ['recents', 'Dernière photo ajoutée'], ['alpha', 'Alphabétique']], p.ordre)}
        </div>` + fChk('vignette', 'Afficher leur dernière photo en vignette', p.vignette !== false);
    case 'coups_de_coeur':
      return `<p class="muted">Photos marquées « coup de cœur » par leur auteur.</p>`
        + moduleContentFields('carrousel', { ...p, affichage: p.affichage || 'mosaique', ordre: p.ordre || 'aleatoire' }, { posts, contests, galleries });
    case 'activite':
      return titre + `<div class="checks">${fNum('nombre', 'Nombre de lignes', p.nombre || 6, 1, 15)}</div>`
        + fChk('vignettes', 'Afficher les vignettes', p.vignettes !== false);
    default:
      return titre;
  }
}

// Réglages « Apparence », communs à tous les modules
function moduleLookFields(p) {
  return `<div class="checks">
      ${fSel('style', 'Style', OPT_STYLES, p.style || 'carte')}
      ${fSel('couleur', 'Couleur d’accent', OPT_COULEURS, p.couleur || 'rouge')}
      ${fSel('align', 'Alignement du texte', OPT_ALIGNS, p.align || 'gauche')}
      ${fSel('padding', 'Marges intérieures', OPT_PADDINGS, p.padding || 'normale')}
      ${fSel('titreTaille', 'Taille du titre', OPT_TITRES, p.titreTaille || 'normal')}
      ${fSel('animation', 'Apparition au défilement', OPT_ANIMS, p.animation || 'aucune')}
    </div>
    ${photoField('fondPhotoId', 'Photo de fond (facultatif, assombrie pour la lisibilité)', p.fondPhotoId)}
    ${fChk('masquerMobile', 'Masquer sur téléphone', !!p.masquerMobile)}`;
}

// Réglages lus dans la carte d'un module, dans la forme attendue par le serveur
function readModuleParams(type, card) {
  const el = name => card.querySelector(`[name="${name}"]`);
  const v = name => (el(name) ? el(name).value : undefined);
  const b = name => (el(name) ? el(name).checked : undefined);
  const n = name => (v(name) === undefined || v(name) === '' ? undefined : Number(v(name)));
  const id = name => (v(name) ? Number(v(name)) : null);
  const params = {
    titre: v('titre'), chapo: v('chapo'),
    style: v('style'), couleur: v('couleur'), align: v('align'), padding: v('padding'),
    titreTaille: v('titreTaille'), animation: v('animation'),
    masquerMobile: b('masquerMobile'), fondPhotoId: id('fondPhotoId'),
  };
  switch (type) {
    case 'calendrier': Object.assign(params, { affichage: v('affichage'), grille: v('affichage') !== 'liste', nombre: n('nombre'), agenda: b('agenda') }); break;
    case 'carrousel':
    case 'coups_de_coeur':
      Object.assign(params, {
        affichage: v('affichage'), galerieId: id('galerieId'), ordre: v('ordre'), nombre: n('nombre'),
        intervalle: n('intervalle'), transition: v('transition'), ajustement: v('ajustement'),
        auto: b('auto'), legende: b('legende'), navigation: b('navigation'),
        points: b('points'), progression: b('progression'), pleinEcran: b('pleinEcran'),
      });
      break;
    case 'billets': Object.assign(params, { affichage: v('affichage'), nombre: n('nombre'), colonnes: n('colonnes'), extrait: n('extrait'), auteur: b('auteur'), lireSuite: b('lireSuite') }); break;
    case 'billet': Object.assign(params, { postId: id('postId'), extrait: n('extrait'), auteur: b('auteur'), lireSuite: b('lireSuite') }); break;
    case 'texte':
      Object.assign(params, { contenu: v('contenu'), taille: v('taille'), colonnes: n('colonnes'), auteurCitation: v('auteurCitation'), miseEnForme: b('miseEnForme'), lettrine: b('lettrine') });
      break;
    case 'liens':
      // Une ligne par lien : « Titre | adresse | description » ; les lignes vides sont ignorées
      params.items = (v('liens') || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => {
        // « Titre | adresse | description | logo » : le dernier champ est un logo s'il ressemble à une adresse
        const parts = l.split('|').map(s => s.trim());
        const image = parts.length >= 4 && /^(https?:\/\/|\/)/.test(parts[parts.length - 1]) ? parts.pop() : '';
        const [titre = '', url = '', ...rest] = parts;
        return { titre, url, description: rest.join(' | '), ...(image ? { image } : {}) };
      });
      params.affichage = v('affichage');
      params.nouvelOnglet = b('nouvelOnglet');
      break;
    case 'resultats':
      Object.assign(params, { classement: 'jury', concoursId: id('concoursId'), nombre: n('nombre'), vignettes: b('vignettes'), podium: b('podium'), notes: b('notes') });
      break;
    case 'photo':
      Object.assign(params, { choix: v('choix'), galerieId: id('galerieId'), photoId: id('photoId'), ajustement: v('ajustement'), legende: b('legende'), lien: b('lien') });
      break;
    case 'galeries': Object.assign(params, { affichage: v('affichage'), ordre: v('ordre'), nombre: n('nombre'), colonnes: n('colonnes') }); break;
    case 'chiffres': params.elements = Object.keys(CHIFFRES_LABELS).filter(k => b(`el-${k}`)); break;
    case 'concours': Object.assign(params, { nombre: n('nombre'), pause: b('pause'), dates: b('dates') }); break;
    case 'bouton': Object.assign(params, { texte: v('texte'), libelle: v('libelle'), url: v('url'), taille: v('taille'), nouvelOnglet: b('nouvelOnglet') }); break;
    case 'titre': params.trait = b('trait'); break;
    case 'presentation':
      Object.assign(params, { photoId: id('photoId'), texte: v('texte'), image: v('image'), proportion: v('proportion'), libelle: v('libelle'), url: v('url') });
      break;
    case 'video': Object.assign(params, { url: v('url'), format: v('format'), legende: v('legende') }); break;
    case 'carte': {
      // « 43.64, 0.58 » : virgule ou point-virgule entre les deux nombres ; champ vide = pas de carte
      const parts = (v('coords') || '').trim().split(/\s*[,;]\s*|\s+/).filter(Boolean).map(Number);
      Object.assign(params, {
        lat: parts.length === 2 ? parts[0] : null, lon: parts.length === 2 ? parts[1] : null,
        zoom: n('zoom'), adresse: v('adresse'), itineraire: b('itineraire'),
      });
      if (parts.length && (parts.length !== 2 || parts.some(Number.isNaN))) params.lat = 'invalide';
      break;
    }
    case 'formulaire':
      Object.assign(params, { sujets: (v('sujets') || '').split('\n').map(l => l.trim()).filter(Boolean), merci: v('merci') });
      break;
    case 'contact':
      Object.assign(params, {
        adresse: v('adresse'), email: v('email'), telephone: v('telephone'), reunions: v('reunions'),
        reseaux: Object.fromEntries(Object.keys(RESEAUX_LABELS).map(k => [k, v(`res-${k}`)]).filter(([, u]) => u)),
      });
      break;
    case 'compte':
      Object.assign(params, { source: v('source'), date: fromLocalInput(v('date')), libelle: v('libelle'), fin: v('fin'), secondes: b('secondes') });
      break;
    case 'faq':
      params.items = (v('faq') || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => {
        const [question = '', ...rest] = l.split('|').map(s => s.trim());
        return { question, reponse: rest.join(' | ') };
      });
      params.premiereOuverte = b('premiereOuverte');
      break;
    case 'separateur': params.forme = v('forme'); break;
    case 'photographes': Object.assign(params, { nombre: n('nombre'), ordre: v('ordre'), vignette: b('vignette') }); break;
    case 'activite': Object.assign(params, { nombre: n('nombre'), vignettes: b('vignettes') }); break;
  }
  return params;
}

// Éditeur de disposition : chaque module est une boîte qu'on déplace (glisser) ou redimensionne (poignée)
// Deux dispositions selon le profil : membres (champs enabled, x, y, w, h), visiteurs (venabled, vx, vy, vw, vh)
const LAYOUTS = {
  membres: { label: 'Membres', prefix: '', help: 'Ce que voient les membres et les administrateurs.' },
  visiteurs: { label: 'Visiteurs', prefix: 'v', help: 'Ce que voient les personnes sans compte et les juges.' },
};
let LAYOUT_VIEW = 'membres'; // disposition affichée dans l'éditeur
const collide = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function layoutEditorHTML(modules, grid, key) {
  return `<div class="hg-editor" data-layout="${key}" style="--cols:${grid.columns};--row-h:${Math.max(22, Math.round(grid.rowHeight / 2.5))}px">${modules.map(m => `
    <div class="hg-item" data-item="${m.id}" title="Glisser pour déplacer, poignée pour redimensionner, clic pour régler">
      <strong>${esc(MODULE_LABELS[m.type] || m.type)}</strong>
      <span>${esc((m.params && m.params.titre) || '')}</span>
      <small class="hg-size"></small>
      <i class="hg-handle" data-resize aria-hidden="true"></i>
    </div>`).join('')}</div>`;
}

function setupLayoutEditor(editor, zone, columns, openCard) {
  const { prefix } = LAYOUTS[editor.dataset.layout];
  const GAP = 6;
  const clampN = (v, min, max) => Math.max(min, Math.min(max, v));
  const card = id => zone.querySelector(`[data-module="${id}"]`);
  const posOf = id => {
    const c = card(id);
    return Object.fromEntries(['x', 'y', 'w', 'h'].map(k => [k, Number(c.querySelector(`[name="${prefix}${k}"]`).value) || 0]));
  };
  const enabledOf = id => card(id).querySelector(`[name="${prefix}enabled"]`).checked;
  // Report des champs des cartes vers l'éditeur, et repérage des chevauchements
  const sync = () => {
    const items = [...editor.querySelectorAll('[data-item]')].map(el => ({ el, ...posOf(el.dataset.item), on: enabledOf(el.dataset.item) }));
    let maxY = 0;
    items.forEach(a => {
      ['x', 'y', 'w', 'h'].forEach(k => a.el.style.setProperty(`--${k}`, a[k]));
      a.el.classList.toggle('is-off', !a.on);
      a.el.querySelector('.hg-size').textContent = `${a.w} × ${a.h}`;
      maxY = Math.max(maxY, a.y + a.h);
      const overlap = items.some(b => b !== a && b.on && collide(a, b));
      a.el.classList.toggle('is-bad', a.x + a.w > columns || (a.on && overlap));
      const sum = card(a.el.dataset.item).querySelector(`[data-place="${editor.dataset.layout}"]`);
      sum.textContent = a.on ? `colonne ${a.x + 1}, ligne ${a.y + 1} · ${a.w} × ${a.h}` : 'non affiché';
    });
    editor.style.setProperty('--rows', String(Math.min(60, maxY + 4)));
  };
  const setPos = (id, p) => {
    const c = card(id);
    Object.entries(p).forEach(([k, v]) => { c.querySelector(`[name="${prefix}${k}"]`).value = v; });
    c.dispatchEvent(new Event('input', { bubbles: true }));
    sync();
  };
  editor.addEventListener('pointerdown', e => {
    const el = e.target.closest('[data-item]');
    if (!el || e.button > 0) return;
    e.preventDefault();
    const id = el.dataset.item;
    const start = posOf(id);
    const resize = !!e.target.closest('[data-resize]');
    const rect = editor.getBoundingClientRect();
    const cellW = (rect.width - GAP * (columns - 1)) / columns + GAP;
    const cellH = parseFloat(getComputedStyle(editor).getPropertyValue('--row-h')) + GAP;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let moved = false;
    el.setPointerCapture(e.pointerId);
    el.classList.add('is-drag');
    const move = ev => {
      const dx = Math.round((ev.clientX - x0) / cellW);
      const dy = Math.round((ev.clientY - y0) / cellH);
      if (!dx && !dy && !moved) return;
      moved = true;
      setPos(id, resize
        ? { w: clampN(start.w + dx, 1, columns - start.x), h: clampN(start.h + dy, 1, 60 - start.y) }
        : { x: clampN(start.x + dx, 0, columns - start.w), y: clampN(start.y + dy, 0, 60 - start.h) });
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.classList.remove('is-drag');
      if (!moved) openCard(id);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
  const ids = () => [...editor.querySelectorAll('[data-item]')].map(el => el.dataset.item);
  const shownItems = except => ids().filter(id => id !== except && enabledOf(id)).map(id => ({ id, ...posOf(id) }));
  const onField = e => {
    const name = e.target.name;
    // Un module qui apparaît sur une place déjà prise descend en bas
    if (name === `${prefix}enabled` && e.type === 'change' && e.target.checked) {
      const id = e.target.closest('[data-module]').dataset.module;
      const others = shownItems(id);
      const p = posOf(id);
      if (others.some(o => collide(p, o))) setPos(id, { y: Math.min(60 - p.h, Math.max(...others.map(o => o.y + o.h))) });
    }
    if (['enabled', 'x', 'y', 'w', 'h'].some(k => name === prefix + k)) sync();
  };
  // Remonte chaque module affiché tant que la place au-dessus est libre
  const compact = () => {
    const placed = [];
    shownItems().sort((a, b) => a.y - b.y || a.x - b.x).forEach(m => {
      while (m.y > 0 && !placed.some(o => collide({ ...m, y: m.y - 1 }, o))) m.y -= 1;
      placed.push(m);
      setPos(m.id, { y: m.y });
    });
  };
  // Reprend les modules affichés et les places de l'autre disposition
  const copyFrom = other => ids().forEach(id => {
    const get = k => card(id).querySelector(`[name="${other}${k}"]`);
    card(id).querySelector(`[name="${prefix}enabled"]`).checked = get('enabled').checked;
    setPos(id, Object.fromEntries(['x', 'y', 'w', 'h'].map(k => [k, get(k).value])));
  });
  zone.addEventListener('input', onField);
  zone.addEventListener('change', onField);
  sync();
  return { sync, compact, copyFrom };
}

// Éditeur de bannière, grille et modules d'une page (l'accueil garde ses réglages à part : pas de ?page)
async function loadLayoutEditor(page) {
  const panel = document.querySelector('[data-panel="pages"]');
  const isHome = page.system === 'accueil';
  const suffix = isHome ? '' : `?page=${page.id}`;
  // Le message affiché (« Module ajouté… ») est repris après le rechargement
  const reload = async () => {
    const { textContent, style } = $('#home-msg');
    await loadLayoutEditor(page);
    say($('#home-msg'), textContent, !!style.color);
  };
  const [{ hero, grid, modules, types, galleries }, { posts }, { contests }] = await Promise.all([
    api(`/home/manage${suffix}`),
    api('/posts/manage'),
    api('/contests').catch(() => ({ contests: [] })),
  ]);
  const ctx = { posts, contests, galleries };
  const galOptions = galleries.map(g => [g.id, g.title]);

  const moduleCard = m => {
    const p = m.params || {};
    return `
    <details class="card hm-admin" data-module="${m.id}">
      <summary>
        <span class="hm-admin-type">${esc(MODULE_LABELS[m.type] || m.type)}</span>
        <span class="muted">${esc(p.titre || '')}</span>
        ${Object.entries(LAYOUTS).map(([k, l]) => `<small class="muted hm-admin-pos">${l.label} : <span data-place="${k}"></span></small>`).join('')}
      </summary>
      <div class="hm-admin-body">
        <fieldset><legend>Contenu</legend>${moduleContentFields(m.type, p, ctx)}</fieldset>
        <fieldset><legend>Apparence</legend>${moduleLookFields(p)}</fieldset>
        <fieldset><legend>Place dans la grille</legend>
          ${Object.entries(LAYOUTS).map(([k, { label, prefix }]) => {
            const pl = prefix ? m.visitor : m;
            return `<div data-card-layout="${k}">
            ${fChk(`${prefix}enabled`, `Afficher dans la disposition « ${label} »`, pl.enabled)}
            ${when(`${prefix}enabled:true`, `<div class="checks">
              ${fNum(`${prefix}x`, 'Colonne de départ (0 = à gauche)', pl.x, 0, grid.columns - 1)}
              ${fNum(`${prefix}y`, 'Ligne de départ (0 = en haut)', pl.y, 0, 59)}
              ${fNum(`${prefix}w`, 'Largeur (cases)', pl.w, 1, grid.columns)}
              ${fNum(`${prefix}h`, 'Hauteur (cases)', pl.h, 1, 60)}
            </div>`)}
          </div>`;
          }).join('')}
        </fieldset>
        <p class="inline">
          <button type="button" class="secondary" data-dup-module="${m.id}">Dupliquer</button>
          <button type="button" class="secondary danger-text" data-del-module="${m.id}">Supprimer le module</button>
        </p>
      </div>
    </details>`;
  };

  const heroButton = (i, b = {}) => `<div class="checks">
      ${fTxt(`b${i}Libelle`, `Bouton ${i} : texte`, b.libelle, 40, i === 1 ? 'Voir les galeries' : 'Nous rejoindre')}
      ${fTxt(`b${i}Url`, `Bouton ${i} : lien`, b.url, 300, i === 1 ? '/pages/galeries.html' : 'https://…')}
      ${fSel(`b${i}Style`, `Bouton ${i} : style`, [['plein', 'Plein'], ['contour', 'Contour']], b.style)}
    </div>`;

  // Place d'un nouveau module : en bas de chaque disposition
  const atBottom = (w, h, shown) => {
    const at = (places, enabled) => ({ enabled, x: 0, y: Math.min(60 - h, places.reduce((max, p) => Math.max(max, p.y + p.h), 0)), w, h });
    return { ...at(modules, shown === 'membres'), visitor: at(modules.map(m => m.visitor), shown === 'visiteurs') };
  };
  const subtabs = [['banniere', 'Bannière'], ['page', 'Mise en page'], ['modules', `Modules (${modules.length})`]];
  if (!subtabs.some(([k]) => k === HOME_SUBTAB)) HOME_SUBTAB = 'banniere';

  panel.innerHTML = `<div class="home-admin">
    <div class="page-head">
      <h2>${esc(page.title)}</h2>
      <span class="inline">
        <button type="button" class="secondary" data-back-pages>← Toutes les pages</button>
        <a class="btn secondary" href="${pageHref(page)}" target="_blank" rel="noopener">Voir la page ↗</a>
        ${page.visibility === 'public' ? `<a class="btn secondary" href="${pageHref(page)}?vue=visiteur" target="_blank" rel="noopener">Voir comme un visiteur ↗</a>` : ''}
      </span>
    </div>
    <nav class="subtabs" aria-label="Parties de la page">${subtabs.map(([k, l]) => `<button type="button" data-part="${k}">${l}</button>`).join('')}</nav>
    <p id="home-msg" class="muted" role="status"></p>

    <div data-subpanel="banniere">
      <section class="hero hero-preview" id="hero-preview"></section>
      <form id="hero-form" class="card">
        <fieldset><legend>Textes</legend>
          ${fChk('afficher', 'Afficher la bannière', hero.afficher !== false)}
          ${fTxt('titre', isHome ? 'Titre (vide = nom du club)' : 'Titre (vide = titre de la page)', hero.titre, 80)}
          ${fTxt('sousTitre', 'Sous-titre', hero.sousTitre, 300)}
          ${fChk('logo', 'Afficher le logo', hero.logo)}
        </fieldset>
        <fieldset><legend>Boutons (facultatifs)</legend>
          ${heroButton(1, hero.boutons[0])}${heroButton(2, hero.boutons[1])}
        </fieldset>
        <fieldset><legend>Photo de fond</legend>
          <div class="checks">
            ${fSel('fond', 'Source', [['auto', 'Automatique : 1re photo de la 1re galerie'], ['galerie', '1re photo d’une galerie'], ['photo', 'Une photo précise'], ['aleatoire', 'Au hasard à chaque visite'], ['uni', 'Aucune (fond uni)']], hero.fond)}
            ${when('fond:galerie', fSel('galerieId', 'Galerie', [['', '—'], ...galOptions], hero.galerieId))}
            ${fSel('effet', 'Effet', [['aucun', 'Aucun'], ['zoom', 'Zoom lent']], hero.effet)}
          </div>
          ${when('fond:photo', photoField('photoId', 'Photo', hero.photoId))}
          <div class="field"><label>Voile sombre sur la photo : <output data-voile>${hero.voile}</output> %</label>
            <input type="range" name="voile" min="0" max="90" step="5" value="${hero.voile}"></div>
        </fieldset>
        <fieldset><legend>Mise en forme</legend>
          <div class="checks">
            ${fSel('hauteur', 'Hauteur', [['petite', 'Petite'], ['moyenne', 'Moyenne'], ['grande', 'Grande'], ['plein', 'Plein écran']], hero.hauteur)}
            ${fSel('align', 'Alignement', [['gauche', 'À gauche'], ['centre', 'Centré']], hero.align)}
            ${fSel('position', 'Position du texte', [['haut', 'En haut'], ['centre', 'Au milieu'], ['bas', 'En bas']], hero.position)}
          </div>
          ${fChk('slash', 'Barre oblique rouge de la charte', hero.slash)}
          ${fChk('decoupe', 'Bas de bannière découpé en biais', hero.decoupe)}
        </fieldset>
        <p><button type="submit">Enregistrer la bannière</button></p>
      </form>
    </div>

    <div data-subpanel="page">
      <form id="grid-form" class="card">
        <h2>Grille</h2>
        <div class="checks">
          ${fNum('columns', 'Colonnes (1 à 24)', grid.columns, 1, 24)}
          ${fNum('rowHeight', 'Hauteur d’une case (px)', grid.rowHeight, 40, 200)}
          ${fNum('gap', 'Espace entre les modules (px)', grid.gap, 0, 48)}
          ${fSel('largeur', 'Largeur de la page', [['etroite', 'Étroite (960 px)'], ['normale', 'Normale (1280 px)'], ['large', 'Large (1600 px)'], ['pleine', 'Toute la largeur de l’écran']], grid.largeur)}
        </div>
        <p class="muted">La grille est commune aux deux dispositions (membres et visiteurs). Positions et tailles des modules sont exprimées en cases. Deux modules affichés ne peuvent pas se chevaucher.</p>
        <button type="submit">Enregistrer la grille</button>
      </form>
    </div>

    <div data-subpanel="modules" id="modules-zone">
      <section class="card">
        <h2>Disposition</h2>
        <p class="muted">Glissez une boîte pour la déplacer, tirez sa poignée (coin bas droit) pour la redimensionner, cliquez pour ouvrir ses réglages.
          Une boîte hachurée n’est pas affichée dans cette disposition ; une boîte rouge chevauche un autre module.</p>
        ${modules.length ? `<nav class="subtabs" aria-label="Disposition affichée">${Object.entries(LAYOUTS).map(([k, l]) => `<button type="button" data-layout-tab="${k}">${l.label}</button>`).join('')}</nav>
        ${Object.entries(LAYOUTS).map(([k, l]) => `<p class="muted" data-layout-help="${k}">${l.help}</p>`).join('')}
        ${Object.keys(LAYOUTS).map(k => layoutEditorHTML(modules, grid, k)).join('')}
        <p class="inline">
          <button type="button" class="secondary" data-compact>Supprimer les espaces vides</button>
          <button type="button" class="secondary" data-copy-layout></button>
        </p>` : '<p class="muted">Aucun module.</p>'}
      </section>
      <form id="new-module" class="card inline">
        <div class="field"><label>Nouveau module</label><select name="type">
          ${types.map(t => `<option value="${t}">${esc(MODULE_LABELS[t] || t)}</option>`).join('')}
        </select></div>
        ${fSel('largeurNouveau', 'Largeur', [[grid.columns, 'Toute la largeur'], [Math.max(1, Math.round(grid.columns / 2)), 'La moitié'], [Math.max(1, Math.round(grid.columns / 3)), 'Un tiers'], [Math.max(1, Math.round(grid.columns / 4)), 'Un quart']], grid.columns)}
        <button type="submit">+ Ajouter</button>
      </form>
      <div class="inline hm-admin-tools">
        <button type="button" class="secondary" data-open-all>Tout déplier</button>
        <button type="button" class="secondary" data-close-all>Tout replier</button>
      </div>
      ${modules.map(moduleCard).join('')}
    </div>

    </div>`;

  const msg = $('#home-msg');
  // Écouteurs posés sur le contenu (recréé à chaque chargement), pas sur le panneau : pas d'accumulation
  const root = panel.querySelector('.home-admin');
  // Sous-onglets
  const showSub = key => {
    HOME_SUBTAB = key;
    panel.querySelectorAll('[data-subpanel]').forEach(s => { s.hidden = s.dataset.subpanel !== key; });
    panel.querySelectorAll('[data-part]').forEach(b => b.classList.toggle('is-on', b.dataset.part === key));
  };
  showSub(HOME_SUBTAB);
  panel.querySelectorAll('[data-part]').forEach(b => b.addEventListener('click', () => showSub(b.dataset.part)));
  panel.querySelector('[data-back-pages]').addEventListener('click', () => { PAGE_EDITED = null; openAdmin('pages', 'pages'); });

  // Champs conditionnels et champs « photo » (toute la page)
  applyConditions(panel);
  root.addEventListener('change', () => applyConditions(root));
  root.addEventListener('input', e => {
    if (!e.target.matches('.pf-input')) return;
    const thumb = e.target.parentElement.querySelector('.pf-thumb');
    thumb.style.backgroundImage = e.target.value ? `url('/api/photos/${Number(e.target.value)}/thumb')` : '';
  });
  root.addEventListener('click', async e => {
    const pick = e.target.closest('[data-pick-photo], [data-clear-photo]');
    if (!pick) return;
    const input = pick.parentElement.querySelector('.pf-input');
    const id = pick.matches('[data-clear-photo]') ? null : await pickPhoto(galleries);
    if (id === null && !pick.matches('[data-clear-photo]')) return;
    input.value = id || '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // ----- Bannière : aperçu en direct -----
  const heroForm = panel.querySelector('#hero-form');
  const heroBody = f => ({
    afficher: field(f, 'afficher').checked,
    titre: field(f, 'titre').value,
    sousTitre: field(f, 'sousTitre').value,
    logo: field(f, 'logo').checked,
    fond: field(f, 'fond').value,
    galerieId: field(f, 'galerieId').value ? Number(field(f, 'galerieId').value) : null,
    photoId: field(f, 'photoId').value ? Number(field(f, 'photoId').value) : null,
    hauteur: field(f, 'hauteur').value,
    align: field(f, 'align').value,
    position: field(f, 'position').value,
    voile: Number(field(f, 'voile').value),
    slash: field(f, 'slash').checked,
    decoupe: field(f, 'decoupe').checked,
    effet: field(f, 'effet').value,
    boutons: [1, 2].map(i => ({
      libelle: field(f, `b${i}Libelle`).value.trim(),
      url: field(f, `b${i}Url`).value.trim(),
      style: field(f, `b${i}Style`).value,
    })).filter(b => b.libelle || b.url),
  });
  const previewImage = h => {
    if (h.fond === 'uni') return null;
    if (h.fond === 'photo') return h.photoId ? `/api/photos/${h.photoId}/preview` : null;
    const g = h.fond === 'galerie' ? galleries.find(x => x.id === h.galerieId) : galleries.find(x => x.photoIds.length);
    return g && g.photoIds.length ? `/api/photos/${g.photoIds[0]}/preview` : null;
  };
  const heroPreview = () => {
    const h = heroBody(heroForm);
    const el = panel.querySelector('#hero-preview');
    if (!h.afficher) {
      el.className = 'hero-preview-off card';
      el.innerHTML = '<p class="muted">La bannière est masquée : la page commence directement par les modules.</p>';
      return;
    }
    renderHero(el, { ...h, titre: h.titre || (isHome ? 'Nom du club' : page.title), image: previewImage(h) });
    el.classList.add('hero-preview');
    panel.querySelector('[data-voile]').textContent = h.voile;
  };
  heroPreview();
  heroForm.addEventListener('input', heroPreview);
  heroForm.addEventListener('change', heroPreview);
  trackChanges(heroForm, { saveSel: 'button[type="submit"]' });
  heroForm.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api(`/home/hero${suffix}`, { method: 'PUT', body: heroBody(heroForm) });
      heroForm.dispatchEvent(new Event('saved', { bubbles: true }));
      say(msg, 'Bannière enregistrée.', true);
    } catch (err) { say(msg, err.message); }
  });

  // ----- Grille -----
  const gridForm = panel.querySelector('#grid-form');
  trackChanges(gridForm, { saveSel: 'button[type="submit"]' });
  gridForm.addEventListener('submit', async e => {
    e.preventDefault();
    const num = name => Number(field(gridForm, name).value);
    try {
      await api(`/home/grid${suffix}`, { method: 'PUT', body: { columns: num('columns'), rowHeight: num('rowHeight'), gap: num('gap'), largeur: field(gridForm, 'largeur').value } });
      say(msg, 'Grille enregistrée.', true);
      reload();
    } catch (err) { say(msg, err.message); }
  });

  // ----- Modules -----
  const zone = panel.querySelector('#modules-zone');
  const cards = () => [...zone.querySelectorAll('[data-module]')];
  const openCard = id => {
    const c = zone.querySelector(`[data-module="${id}"]`);
    c.open = true;
    c.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const editors = Object.fromEntries([...zone.querySelectorAll('.hg-editor')].map(el => [el.dataset.layout, setupLayoutEditor(el, zone, grid.columns, openCard)]));
  const syncEditor = () => Object.values(editors).forEach(e => e.sync());
  const showLayout = key => {
    LAYOUT_VIEW = key;
    zone.querySelectorAll('[data-layout-tab]').forEach(b => b.classList.toggle('is-on', b.dataset.layoutTab === key));
    zone.querySelectorAll('.hg-editor').forEach(el => { el.hidden = el.dataset.layout !== key; });
    zone.querySelectorAll('[data-layout-help]').forEach(el => { el.hidden = el.dataset.layoutHelp !== key; });
    zone.querySelector('[data-copy-layout]').textContent = key === 'membres' ? 'Copier la disposition des visiteurs' : 'Copier la disposition des membres';
  };
  if (modules.length) {
    zone.querySelectorAll('[data-layout-tab]').forEach(b => b.addEventListener('click', () => showLayout(b.dataset.layoutTab)));
    zone.querySelector('[data-compact]').addEventListener('click', () => editors[LAYOUT_VIEW].compact());
    zone.querySelector('[data-copy-layout]').addEventListener('click', () => editors[LAYOUT_VIEW].copyFrom(LAYOUT_VIEW === 'membres' ? 'v' : ''));
    showLayout(LAYOUT_VIEW);
  }
  zone.querySelector('[data-open-all]').addEventListener('click', () => cards().forEach(c => { c.open = true; }));
  zone.querySelector('[data-close-all]').addEventListener('click', () => cards().forEach(c => { c.open = false; }));

  // Une seule sauvegarde pour tous les modules : d'abord la disposition (vérifiée d'un bloc), puis les réglages modifiés
  const reference = new Map(cards().map(c => [c, changeValues(c)]));
  const changedCards = () => cards().filter(c => !sameValues(changeValues(c), reference.get(c)));
  trackChanges(zone, {
    isDirty: () => changedCards().length > 0,
    save: async () => {
      const changed = changedCards();
      if (!changed.length) return;
      const placeOf = (c, prefix) => ({
        enabled: c.querySelector(`[name="${prefix}enabled"]`).checked,
        ...Object.fromEntries(['x', 'y', 'w', 'h'].map(k => [k, Number(c.querySelector(`[name="${prefix}${k}"]`).value)])),
      });
      try {
        await api(`/home/layout${suffix}`, {
          method: 'PUT',
          body: { modules: cards().map(c => ({
            id: Number(c.dataset.module), ...placeOf(c, ''), visitor: placeOf(c, 'v'),
          })) },
        });
        for (const c of changed) {
          const m = modules.find(x => x.id === Number(c.dataset.module));
          try {
            await api(`/home/modules/${m.id}${suffix}`, { method: 'PATCH', body: { params: readModuleParams(m.type, c) } });
          } catch (err) {
            c.open = true;
            throw new Error(`${MODULE_LABELS[m.type]} : ${err.message}`);
          }
        }
        say(msg, 'Modules enregistrés.', true);
        reload();
      } catch (err) { say(msg, err.message); throw err; }
    },
    cancel: () => {
      changedCards().forEach(c => restoreValues(c, reference.get(c)));
      applyConditions(panel);
      syncEditor();
    },
  });

  // Ajout : dans la disposition ouverte, sous les autres modules, avec la largeur choisie
  panel.querySelector('#new-module').addEventListener('submit', async e => {
    e.preventDefault();
    const type = field(e.target, 'type').value;
    if (anyChanges() && !(await askModal({
      title: 'Modifications non enregistrées',
      text: '<p>Ajouter un module recharge cet onglet : les modifications non enregistrées seront perdues.</p>',
      confirmLabel: 'Continuer',
    }))) return;
    try {
      await api(`/home/modules${suffix}`, {
        method: 'POST',
        body: { type, ...atBottom(Number(field(e.target, 'largeurNouveau').value), MODULE_DEFAULT_H[type] || 4, LAYOUT_VIEW), params: {} },
      });
      say(msg, `Module « ${MODULE_LABELS[type]} » ajouté en bas de la disposition « ${LAYOUTS[LAYOUT_VIEW].label} », non affiché dans l’autre.`, true);
      clearTrackers();
      reload();
    } catch (err) { say(msg, err.message); }
  });

  zone.querySelectorAll('[data-dup-module]').forEach(btn => btn.addEventListener('click', async () => {
    const m = modules.find(x => x.id === Number(btn.dataset.dupModule));
    try {
      await api(`/home/modules${suffix}`, { method: 'POST', body: { type: m.type, ...atBottom(m.w, m.h, null), params: m.params } });
      say(msg, 'Copie ajoutée en bas, non affichée : placez-la puis affichez-la.', true);
      clearTrackers();
      reload();
    } catch (err) { say(msg, err.message); }
  }));
  zone.querySelectorAll('[data-del-module]').forEach(btn => btn.addEventListener('click', async () => {
    const m = modules.find(x => x.id === Number(btn.dataset.delModule));
    const ok = await askModal({
      title: 'Supprimer ce module ?',
      text: `<p>Le module « ${esc(MODULE_LABELS[m.type])}${m.params && m.params.titre ? ` · ${esc(m.params.titre)}` : ''} » et ses réglages seront supprimés. Les photos, billets et évènements ne sont pas touchés.</p>
        <p class="muted">Il disparaîtra des deux dispositions. Pour simplement le retirer de l’une, décochez plutôt « Afficher dans la disposition ».</p>`,
      confirmLabel: 'Supprimer le module',
      danger: true,
    });
    if (!ok) return;
    await api(`/home/modules/${m.id}${suffix}`, { method: 'DELETE' }).catch(err => say(msg, err.message));
    clearTrackers();
    reload();
  }));

}

// ---------- Administration : évènements du calendrier ----------
TAB_LOADERS.events = async () => {
  const panel = document.querySelector('[data-panel="events"]');
  const { events } = await api('/home/events');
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

  panel.innerHTML = `
    <p id="events-msg" class="muted" role="status"></p>
    <section class="card">
      <h2>Nouvel évènement du calendrier</h2>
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
    ${events.map(eventCard).join('')}`;

  const msg = $('#events-msg');
  const eventBody = form => ({
    title: field(form, 'title').value,
    startsAt: fromLocalInput(field(form, 'startsAt').value),
    endsAt: fromLocalInput(field(form, 'endsAt').value),
    location: field(form, 'location').value || null,
  });
  panel.querySelector('#new-event').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('/home/events', { method: 'POST', body: eventBody(e.target) });
      TAB_LOADERS.events();
    } catch (err) { say(msg, err.message); }
  });
  trackChanges(panel, { units: '[data-event]', saveSel: '[data-save-event]' });
  panel.querySelectorAll('[data-save-event]').forEach(btn => btn.addEventListener('click', async () => {
    const card = panel.querySelector(`[data-event="${btn.dataset.saveEvent}"]`);
    try {
      await api(`/home/events/${btn.dataset.saveEvent}`, { method: 'PATCH', body: eventBody(card) });
      card.dispatchEvent(new Event('saved', { bubbles: true }));
      say(msg, 'Évènement enregistré.', true);
    } catch (err) { say(msg, err.message); }
  }));
  panel.querySelectorAll('[data-del-event]').forEach(btn => btn.addEventListener('click', async () => {
    if (!(await askModal({ title: 'Supprimer cet évènement ?', text: '<p>L’évènement sera retiré du calendrier.</p>', confirmLabel: 'Supprimer', danger: true }))) return;
    await api(`/home/events/${btn.dataset.delEvent}`, { method: 'DELETE' }).catch(err => say(msg, err.message));
    TAB_LOADERS.events();
  }));
};

// ---------- Administration : messages du formulaire de contact ----------
// Nombre de messages non lus, sur le bouton du menu
function showUnread(n) {
  const btn = $('#tabs [data-menu="messages"]');
  if (btn) btn.textContent = n ? `Messages (${n})` : 'Messages';
}
// Lien d'un réglage de module vers l'onglet Messages
document.addEventListener('click', e => {
  if (!e.target.closest('[data-go-messages]')) return;
  e.preventDefault();
  openAdmin('messages');
});
const MAIL_STATUS = {
  en_attente: 'e-mail en cours d’envoi', envoye: 'copié par e-mail',
  echec: 'e-mail non envoyé', non_configure: 'pas d’envoi par e-mail',
};

TAB_LOADERS.messages = async (flash = null) => {
  const panel = document.querySelector('[data-panel="messages"]');
  const { recipients, mailConfigured, messages, total } = await api('/contact/manage');
  showUnread(messages.filter(m => !m.readAt).length);
  const reply = m => `mailto:${encodeURIComponent(m.email)}?subject=${encodeURIComponent(`Re: ${m.subject}`)}`;

  panel.innerHTML = `<div class="messages-admin">
    <p data-msg class="muted" role="status"></p>
    <section class="card" data-contact-settings>
      <h2>Réception par e-mail</h2>
      ${fTxt('recipients', 'Adresse qui reçoit les messages (plusieurs : séparées par des virgules, 5 au maximum)', recipients.join(', '), 620, 'contact@exemple.fr')}
      ${mailConfigured ? '' : '<p class="form-error">Le serveur d’envoi n’est pas encore configuré : les messages arrivent ici, mais aucun e-mail ne part. Renseignez SMTP_HOST, SMTP_USER, SMTP_PASSWORD et MAIL_FROM dans le fichier .env du serveur, puis relancez l’API.</p>'}
      <p class="inline">
        <button type="button" data-save-contact>Enregistrer</button>
        <button type="button" class="secondary" data-test-mail${recipients.length && mailConfigured ? '' : ' disabled'}>Envoyer un e-mail d’essai</button>
      </p>
    </section>
    <h2>Messages reçus</h2>
    ${total > messages.length ? `<p class="muted">Les ${messages.length} plus récents sur ${total}.</p>` : ''}
    ${messages.map(m => `
      <details class="card message-card${m.readAt ? '' : ' is-unread'}" data-message="${m.id}">
        <summary>
          <strong>${esc(m.subject)}</strong>
          <span>${esc(m.name)}</span>
          ${m.readAt ? '' : '<span class="badge" data-unread>non lu</span>'}
          <small class="muted">${fmtDateTime(m.createdAt)} · ${MAIL_STATUS[m.mailStatus]}</small>
        </summary>
        <p class="muted">De : ${esc(m.name)} · ${esc(m.email)}</p>
        <p class="message-body">${esc(m.body)}</p>
        <p class="inline">
          <a class="btn secondary" href="${reply(m)}">Répondre</a>
          <button type="button" class="secondary" data-unread-message>Marquer comme non lu</button>
          <button type="button" class="secondary danger-text" data-del-message>Supprimer</button>
        </p>
      </details>`).join('') || '<p class="muted">Aucun message pour le moment.</p>'}
  </div>`;

  const root = panel.querySelector('.messages-admin');
  const msg = root.querySelector('[data-msg]');
  if (flash) say(msg, flash, true);
  const run = fn => async () => { try { await fn(); } catch (err) { say(msg, err.message); } };
  const reload = text => { clearTrackers(); return TAB_LOADERS.messages(text); };
  const settings = root.querySelector('[data-contact-settings]');
  trackChanges(root, { units: '[data-contact-settings]', saveSel: '[data-save-contact]' });

  settings.querySelector('[data-save-contact]').addEventListener('click', run(async () => {
    const list = field(settings, 'recipients').value.split(/[\s,;]+/).filter(Boolean);
    await api('/contact/settings', { method: 'PUT', body: { recipients: list } });
    await reload(list.length ? 'Adresse de réception enregistrée.' : 'Aucune adresse : les messages arrivent seulement ici.');
  }));
  settings.querySelector('[data-test-mail]').addEventListener('click', run(async () => {
    if (anyChanges()) { say(msg, 'Enregistrez d’abord l’adresse.'); return; }
    say(msg, 'Envoi en cours…');
    await api('/contact/test', { method: 'POST' });
    say(msg, `E-mail d’essai envoyé à ${recipients.join(', ')}.`, true);
  }));

  const unread = () => root.querySelectorAll('.is-unread').length;
  const mark = async (card, read) => {
    await api(`/contact/messages/${card.dataset.message}`, { method: 'PATCH', body: { read } });
    card.classList.toggle('is-unread', !read);
    const badge = card.querySelector('[data-unread]');
    if (read && badge) badge.remove();
    if (!read && !badge) card.querySelector('summary strong').insertAdjacentHTML('afterend', '<span class="badge" data-unread>non lu</span>');
    showUnread(unread());
  };
  root.querySelectorAll('[data-message]').forEach(card => {
    // Ouvrir un message le marque comme lu
    card.addEventListener('toggle', run(async () => {
      if (card.open && card.classList.contains('is-unread')) await mark(card, true);
    }));
    card.querySelector('[data-unread-message]').addEventListener('click', run(async () => {
      card.open = false;
      await mark(card, false);
    }));
    card.querySelector('[data-del-message]').addEventListener('click', run(async () => {
      const ok = await askModal({
        title: 'Supprimer ce message ?',
        text: `<p>Le message de ${esc(messages.find(m => m.id === Number(card.dataset.message)).name)} sera effacé définitivement du site. La copie reçue par e-mail n’est pas touchée.</p>`,
        confirmLabel: 'Supprimer le message',
        danger: true,
      });
      if (!ok) return;
      await api(`/contact/messages/${card.dataset.message}`, { method: 'DELETE' });
      card.remove();
      showUnread(unread());
      say(msg, 'Message supprimé.', true);
    }));
  });
};

// ---------- Administration : pages du site ----------
// Liste des pages (titre, adresse, visibilité, menu, ordre, corbeille). « Modifier le contenu » ouvre
// l'éditeur de l'accueil sur la page choisie.
const pageHref = p => (p.system === 'accueil' ? '/index.html' : p.system ? `/pages/${p.system}.html` : `/p/${p.slug}`);
let PAGE_EDITED = Number(qs('page')) || null; // page ouverte dans l'éditeur (identifiant)

// Modèles de départ : modules ajoutés à la création [type, colonne, ligne, largeur, hauteur, réglages]
const PAGE_MODELS = {
  vide: ['Vide', []],
  texte: ['Texte', [['texte', 0, 0, 12, 6, { titre: 'Présentation' }]]],
  club: ['Présentation du club', [['presentation', 0, 0, 12, 5, { titre: 'Le club' }], ['chiffres', 0, 5, 12, 3, {}], ['galeries', 0, 8, 12, 5, { titre: 'Nos galeries' }]]],
  contact: ['Contact', [['formulaire', 0, 0, 7, 7, { titre: 'Nous écrire' }], ['contact', 7, 0, 5, 3, { titre: 'Nos coordonnées' }], ['carte', 7, 3, 5, 4, { titre: 'Nous trouver' }]]],
  faq: ['Questions fréquentes', [['faq', 0, 0, 12, 7, { titre: 'Questions fréquentes' }]]],
};

TAB_LOADERS.pages = async (flash = null) => {
  const panel = document.querySelector('[data-panel="pages"]');
  const { pages } = await api('/pages/manage');
  const edited = pages.find(p => p.id === PAGE_EDITED && !p.deletedAt && (!p.system || p.system === 'accueil'));
  if (edited) return loadLayoutEditor(edited);
  PAGE_EDITED = null;

  const live = pages.filter(p => !p.deletedAt);
  const trash = pages.filter(p => p.deletedAt);
  // Pages du site : l'accueil se compose comme les autres ; Galeries et Concours ont un contenu automatique
  const SYSTEM_HELP = {
    accueil: '<strong>Public</strong> : tout le monde. <strong>Privé</strong> : toute personne connectée ; les autres voient une invitation à se connecter.',
    galeries: '<strong>Public</strong> : les visiteurs voient les galeries publiques. <strong>Privé</strong> : réservé aux membres. <strong>Masqué</strong> : administrateurs et webmasters seulement. Chaque galerie garde en plus sa propre visibilité.',
    concours: '<strong>Public</strong> : les visiteurs voient les concours clos et leur classement. <strong>Privé</strong> : membres, juges et jurés. <strong>Masqué</strong> : administrateurs et webmasters seulement ; les jurés ne peuvent alors plus noter.',
  };
  const visibility = (val, system) => fSel('visibility', 'Visibilité',
    Object.entries(GALLERY_VISIBILITY_LABELS).filter(([v]) => system !== 'accueil' || v !== 'masque'), val);

  panel.innerHTML = `<div class="pages-admin">
    <p class="muted">Chaque page se compose avec les mêmes modules que l’accueil. Une page masquée n’est visible que des administrateurs et des webmasters : pratique pour la préparer.</p>
    <p data-msg class="muted" role="status"></p>
    <p><button type="button" class="toggle" data-toggle="box-page">+ Nouvelle page</button></p>
    <section class="card" id="box-page" hidden>
      <form data-new-page>
        ${fTxt('title', 'Titre', '', 80, 'Ex. : Le club')}
        <div class="checks">
          ${fSel('model', 'Modèle de départ', Object.entries(PAGE_MODELS).map(([k, [l]]) => [k, l]), 'texte')}
          ${visibility('masque')}
        </div>
        ${fChk('inMenu', 'Afficher dans le menu du site', true)}
        <button type="submit">Créer la page</button>
      </form>
    </section>
    ${live.map((p, i) => `
      <section class="card page-card" data-page-id="${p.id}">
        <div class="page-card-head">
          <span class="page-card-order">
            <button type="button" class="secondary" data-move="-1" aria-label="Monter « ${esc(p.title)} »"${i === 0 ? ' disabled' : ''}>↑</button>
            <button type="button" class="secondary" data-move="1" aria-label="Descendre « ${esc(p.title)} »"${i === live.length - 1 ? ' disabled' : ''}>↓</button>
          </span>
          <strong>${esc(p.title)}</strong>
          <span class="badge">${esc(GALLERY_VISIBILITY_LABELS[p.visibility])}</span>
          ${p.inMenu ? `<span class="badge">${p.visibility === 'masque' ? 'menu : après publication' : 'dans le menu'}</span>` : ''}
          ${p.inFooter ? `<span class="badge">${p.visibility === 'masque' ? 'pied de page : après publication' : 'pied de page'}</span>` : ''}
          <small class="muted">${p.system ? 'page du site' : ''}${p.system === 'accueil' ? ' · ' : ''}${p.system && p.system !== 'accueil' ? '' : `${p.moduleCount} module(s)`}</small>
        </div>
        ${p.system ? `<p class="muted">${SYSTEM_HELP[p.system]}</p>` : ''}
        <div class="checks">
          ${p.system ? '' : fTxt('title', 'Titre', p.title, 80) + fTxt('slug', 'Adresse : /p/…', p.slug, 60)}
          ${visibility(p.visibility, p.system)}
          ${fTxt('menuLabel', 'Libellé dans le menu (vide = titre)', p.menuLabel, 30)}
        </div>
        ${fChk('inMenu', 'Afficher dans le menu du site', p.inMenu)}
        ${fChk('inFooter', 'Afficher dans le pied de page', p.inFooter)}
        <p class="inline">
          <button type="button" data-save-page>Enregistrer</button>
          ${p.system && p.system !== 'accueil' ? '' : '<button type="button" data-edit-page>Modifier le contenu</button>'}
          <a class="btn secondary" href="${pageHref(p)}" target="_blank" rel="noopener">Voir ↗</a>
          ${p.system ? '' : `<button type="button" class="secondary" data-copy-page>Dupliquer</button>
          <button type="button" class="secondary danger-text" data-trash-page>Mettre à la corbeille</button>`}
        </p>
      </section>`).join('')}
    ${trash.length ? `<h2>Corbeille</h2>${trash.map(p => `
      <section class="card page-card is-trash" data-trashed="${p.id}">
        <strong>${esc(p.title)}</strong> <small class="muted">/p/${esc(p.slug)} · ${p.moduleCount} module(s)</small>
        <p class="inline">
          <button type="button" class="secondary" data-restore-page>Restaurer</button>
          <button type="button" class="secondary danger-text" data-delete-page>Supprimer définitivement</button>
        </p>
      </section>`).join('')}` : ''}
  </div>`;

  const root = panel.querySelector('.pages-admin');
  const msg = root.querySelector('[data-msg]');
  if (flash) say(msg, flash, true);
  const reload = text => {
    clearTrackers();
    refreshMenu();
    return TAB_LOADERS.pages(text);
  };
  // Les actions qui rechargent la liste préviennent si des champs modifiés seraient perdus
  const safe = async () => !anyChanges() || askModal({
    title: 'Modifications non enregistrées',
    text: '<p>Cette action recharge la liste : les modifications non enregistrées seront perdues.</p>',
    confirmLabel: 'Continuer',
  });
  const run = fn => async e => {
    try { await fn(e); } catch (err) { say(msg, err.message); }
  };

  trackChanges(root, { units: '[data-page-id]', saveSel: '[data-save-page]' });

  root.querySelector('[data-new-page]').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    const modules = PAGE_MODELS[field(f, 'model').value][1];
    await run(async () => {
      if (!(await safe())) return;
      const { page } = await api('/pages', {
        method: 'POST',
        body: { title: field(f, 'title').value, visibility: field(f, 'visibility').value, inMenu: field(f, 'inMenu').checked },
      });
      for (const [type, x, y, w, h, params] of modules) {
        await api(`/home/modules?page=${page.id}`, { method: 'POST', body: { type, x, y, w, h, params } });
      }
      // La page s'ouvre directement sur ses modules
      PAGE_EDITED = page.id;
      HOME_SUBTAB = 'modules';
      await reload();
    })();
  });

  root.querySelectorAll('[data-page-id]').forEach(card => {
    const id = Number(card.dataset.pageId);
    const p = live.find(x => x.id === id);
    const on = (sel, fn) => card.querySelectorAll(sel).forEach(b => b.addEventListener('click', run(fn)));
    on('[data-save-page]', async () => {
      await api(`/pages/${id}`, {
        method: 'PATCH',
        body: {
          ...(p.system ? {} : { title: field(card, 'title').value, slug: field(card, 'slug').value }),
          visibility: field(card, 'visibility').value,
          menuLabel: field(card, 'menuLabel').value, inMenu: field(card, 'inMenu').checked,
          inFooter: field(card, 'inFooter').checked,
        },
      });
      card.dispatchEvent(new Event('saved', { bubbles: true }));
      say(msg, 'Page enregistrée.', true);
      // Plusieurs pages peuvent être enregistrées d'un coup : la liste est rechargée une fois tout enregistré
      if (!anyChanges()) await reload('Page enregistrée.');
    });
    on('[data-edit-page]', async () => {
      if (!(await safe())) return;
      PAGE_EDITED = id;
      HOME_SUBTAB = 'modules';
      await reload();
    });
    on('[data-move]', async e => {
      if (!(await safe())) return;
      const ids = live.map(x => x.id);
      const i = ids.indexOf(id);
      const j = i + Number(e.currentTarget ? e.currentTarget.dataset.move : e.target.closest('[data-move]').dataset.move);
      [ids[i], ids[j]] = [ids[j], ids[i]];
      await api('/pages/order', { method: 'PUT', body: { ids } });
      await reload('Ordre enregistré.');
    });
    on('[data-copy-page]', async () => {
      if (!(await safe())) return;
      await api(`/pages/${id}/dupliquer`, { method: 'POST' });
      await reload('Copie créée, masquée et hors du menu.');
    });
    on('[data-trash-page]', async () => {
      const ok = await askModal({
        title: 'Mettre cette page à la corbeille ?',
        text: `<p>« ${esc(p.title)} » ne sera plus accessible ni dans le menu. Rien n’est effacé : vous pourrez la restaurer.</p>`,
        confirmLabel: 'Mettre à la corbeille',
        danger: true,
      });
      if (!ok) return;
      await api(`/pages/${id}/corbeille`, { method: 'POST' });
      await reload('Page mise à la corbeille.');
    });
  });

  root.querySelectorAll('[data-trashed]').forEach(card => {
    const id = Number(card.dataset.trashed);
    const p = trash.find(x => x.id === id);
    card.querySelector('[data-restore-page]').addEventListener('click', run(async () => {
      if (!(await safe())) return;
      await api(`/pages/${id}/restaurer`, { method: 'POST' });
      await reload('Page restaurée.');
    }));
    card.querySelector('[data-delete-page]').addEventListener('click', run(async () => {
      const ok = await askModal({
        title: 'Supprimer définitivement cette page ?',
        text: `<p>« ${esc(p.title)} », sa bannière et ses modules seront effacés. Les photos, fichiers et billets ne sont pas touchés. <strong>Cette action est irréversible.</strong></p>`,
        confirmLabel: 'Supprimer définitivement',
        danger: true,
        password: true,
        onConfirm: password => api(`/pages/${id}`, { method: 'DELETE', body: { password } }),
      });
      if (ok) await reload('Page supprimée.');
    }));
  });
};

// ---------- Administration : fichiers du site ----------
// Envoi par glisser-déposer, dossiers, recherche, filtres par type, lien à copier,
// renommage et changement de dossier (barre « Enregistrer »), corbeille récupérable.
const FILE_KINDS = [
  ['tous', 'Tous les types', () => true],
  ['images', 'Images', m => m.startsWith('image/')],
  ['documents', 'Documents', m => /^(application|text)\//.test(m) && m !== 'application/zip'],
  ['medias', 'Vidéos et sons', m => /^(video|audio)\//.test(m)],
  ['archives', 'Archives ZIP', m => m === 'application/zip'],
];
const FILES_VIEW = { folder: null, kind: 'tous', q: '', trash: false };
const fmtSize = n => (n < 1024 ? `${n} o`
  : n < 1048576 ? `${Math.round(n / 1024)} Ko`
  : n < 1073741824 ? `${(n / 1048576).toFixed(1).replace('.', ',')} Mo`
  : `${(n / 1073741824).toFixed(2).replace('.', ',')} Go`);
const fileExt = name => ((name.match(/\.([a-z0-9]{1,5})$/i) || [])[1] || '?').toUpperCase();
const fileKindClass = m => (m.startsWith('image/') ? 'img' : m === 'application/pdf' ? 'pdf' : /^(video|audio)\//.test(m) ? 'media'
  : /sheet|excel|csv/.test(m) ? 'sheet' : /presentation|powerpoint/.test(m) ? 'slides' : m === 'application/zip' ? 'zip' : 'doc');

TAB_LOADERS.files = async () => {
  const panel = document.querySelector('[data-panel="files"]');
  const S = FILES_VIEW;
  const { files, folders, stats, accept, maxSize } = await api(`/files${S.trash ? '?corbeille=1' : ''}`);
  const mode = (() => { try { return localStorage.getItem('filesMode') || 'grille'; } catch (e) { return 'grille'; } })();
  if (S.folder !== null && S.folder !== '' && !folders.some(f => f.folder === S.folder)) S.folder = null;

  const card = f => `
    <article class="file-card" data-file="${f.id}" data-folder="${esc(f.folder)}" data-mime="${esc(f.mime)}">
      <a class="file-thumb" href="${f.url}" target="_blank" rel="noopener" title="Ouvrir">${f.thumbUrl
        ? `<img src="${f.thumbUrl}" alt="" loading="lazy">`
        : `<span class="file-icon kind-${fileKindClass(f.mime)}">${esc(fileExt(f.name))}</span>`}</a>
      <div class="file-info">
        ${S.trash
          ? `<strong class="file-title">${esc(f.name)}</strong><small class="muted">${f.folder ? `Dossier ${esc(f.folder)} · ` : ''}mis à la corbeille le ${fmtDate(f.deletedAt)}</small>`
          : `<input class="file-title" name="name" value="${esc(f.name)}" maxlength="200" aria-label="Nom du fichier">
             <input class="file-folder" name="folder" list="files-folders" value="${esc(f.folder)}" maxlength="80" placeholder="Sans dossier" aria-label="Dossier">`}
        <small class="muted file-meta">${esc(fileExt(f.name))} · ${fmtSize(f.size)}${f.width ? ` · ${f.width} × ${f.height}` : ''} · ${fmtDate(f.createdAt)}${f.uploadedBy ? ` · ${esc(f.uploadedBy)}` : ''}</small>
      </div>
      <div class="file-actions">${S.trash ? `
        <button type="button" class="secondary" data-restore="${f.id}">Restaurer</button>
        <button type="button" class="secondary danger-text" data-destroy="${f.id}">Supprimer définitivement</button>` : `
        <button type="button" class="secondary" data-copy="${f.id}" title="Copier l’adresse du fichier">Copier le lien</button>
        <a class="btn secondary" href="${f.url}?download" title="Télécharger">⇩</a>
        <button type="button" class="secondary" data-trash="${f.id}" title="Mettre à la corbeille">Corbeille</button>
        <button type="button" data-save-file="${f.id}">Enregistrer</button>`}
      </div>
    </article>`;

  const folderChips = () => {
    const counts = new Map();
    let root = 0;
    files.forEach(f => { if (f.folder) counts.set(f.folder, (counts.get(f.folder) || 0) + 1); else root++; });
    const chip = (value, label, n) => `<button type="button" class="${(S.folder === value) ? '' : 'secondary'}" data-folder-chip="${value === null ? '*' : esc(value)}">${esc(label)} <small>${n}</small></button>`;
    return chip(null, 'Tous', files.length) + (root && counts.size ? chip('', 'Sans dossier', root) : '')
      + [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'fr')).map(([k, n]) => chip(k, k, n)).join('');
  };

  panel.innerHTML = `<div class="files-admin">
    <div class="page-head">
      <p class="files-stats"><strong>${stats.count}</strong> fichier(s) · ${fmtSize(stats.size)}</p>
      <div class="inline">
        <div class="view-modes" role="group" aria-label="Affichage">
          <button type="button" data-mode="grille"${mode === 'grille' ? ' class="is-on"' : ''}>Grille</button>
          <button type="button" data-mode="liste"${mode === 'liste' ? ' class="is-on"' : ''}>Liste</button>
        </div>
        <button type="button" class="secondary" data-trash-view>${S.trash ? '← Retour aux fichiers' : `Corbeille (${stats.trash})`}</button>
      </div>
    </div>
    <p id="files-msg" class="muted" role="status"></p>
    ${S.trash
      ? '<p class="muted">Les fichiers de la corbeille ne sont plus accessibles sur le site. Vous pouvez les restaurer à tout moment ; la suppression définitive demande votre mot de passe.</p>'
      : `<label class="file-drop" data-drop>
          <input type="file" multiple accept="${esc(accept.join(','))}" hidden data-file-input>
          <strong>Déposez vos fichiers ici</strong> <span>ou cliquez pour les choisir</span>
          <small class="muted">Images, PDF, documents bureautiques, vidéos, sons, ZIP · ${fmtSize(maxSize)} maximum par fichier</small>
          <span class="file-progress" hidden><span></span></span>
        </label>
        <div class="inline files-dest">
          <label for="files-dest">Envoyer dans le dossier</label>
          <input id="files-dest" list="files-folders" maxlength="80" placeholder="Sans dossier (ou nom d’un nouveau dossier)" value="${esc(S.folder || '')}">
        </div>`}
    <datalist id="files-folders">${folders.map(f => `<option value="${esc(f.folder)}">`).join('')}</datalist>
    <div class="files-tools">
      ${S.trash ? '' : `<nav class="filters files-folders" aria-label="Dossiers"></nav>`}
      <div class="inline">
        <input type="search" data-q value="${esc(S.q)}" placeholder="Rechercher un fichier…" aria-label="Rechercher">
        <select data-kind aria-label="Type de fichier">${FILE_KINDS.map(([k, l]) => `<option value="${k}"${k === S.kind ? ' selected' : ''}>${l}</option>`).join('')}</select>
      </div>
    </div>
    <div class="files-list mode-${mode}" data-list>${files.map(card).join('')}</div>
    <p class="muted" data-empty hidden>${S.trash ? 'La corbeille est vide.' : 'Aucun fichier ne correspond.'}</p>
  </div>`;

  const root = panel.querySelector('.files-admin');
  const list = root.querySelector('[data-list]');
  const msg = root.querySelector('#files-msg');
  const byId = id => files.find(f => f.id === Number(id));

  // Filtres : dossier, type, recherche (les cartes restent dans la page, seules certaines sont masquées)
  const applyFilters = () => {
    const kind = FILE_KINDS.find(k => k[0] === S.kind) || FILE_KINDS[0];
    const q = S.q.trim().toLowerCase();
    let shown = 0;
    list.querySelectorAll('[data-file]').forEach(el => {
      const f = byId(el.dataset.file);
      const ok = (S.trash || S.folder === null || f.folder === S.folder) && kind[2](f.mime)
        && (!q || f.name.toLowerCase().includes(q) || f.folder.toLowerCase().includes(q));
      el.hidden = !ok;
      if (ok) shown++;
    });
    root.querySelector('[data-empty]').hidden = shown > 0;
    const nav = root.querySelector('.files-folders');
    if (nav) {
      nav.innerHTML = folderChips();
      nav.querySelectorAll('[data-folder-chip]').forEach(b => b.addEventListener('click', () => {
        S.folder = b.dataset.folderChip === '*' ? null : b.dataset.folderChip;
        const dest = root.querySelector('#files-dest');
        if (dest && !anyChanges()) dest.value = S.folder || '';
        applyFilters();
      }));
    }
  };
  applyFilters();
  root.querySelector('[data-q]').addEventListener('input', e => { S.q = e.target.value; applyFilters(); });
  root.querySelector('[data-kind]').addEventListener('change', e => { S.kind = e.target.value; applyFilters(); });
  root.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
    try { localStorage.setItem('filesMode', b.dataset.mode); } catch (e) { /* navigation privée */ }
    list.className = `files-list mode-${b.dataset.mode}`;
    root.querySelectorAll('[data-mode]').forEach(x => x.classList.toggle('is-on', x === b));
  }));
  root.querySelector('[data-trash-view]').addEventListener('click', () => {
    const go = () => { S.trash = !S.trash; clearTrackers(); TAB_LOADERS.files(); };
    if (!anyChanges()) return go();
    askModal({ title: 'Modifications non enregistrées', text: '<p>Les renommages non enregistrés seront perdus.</p>', confirmLabel: 'Continuer', danger: true })
      .then(ok => { if (ok) go(); });
  });

  // Lien public à copier (adresse complète)
  list.addEventListener('click', async e => {
    const btn = e.target.closest('[data-copy]');
    if (!btn) return;
    const url = location.origin + byId(btn.dataset.copy).url;
    try {
      await navigator.clipboard.writeText(url);
      say(msg, `Lien copié : ${url}`, true);
    } catch (err) {
      window.prompt('Copiez le lien :', url);
    }
  });

  if (S.trash) {
    list.querySelectorAll('[data-restore]').forEach(b => b.addEventListener('click', async () => {
      try { await api(`/files/${b.dataset.restore}/restaurer`, { method: 'POST' }); TAB_LOADERS.files(); } catch (err) { say(msg, err.message); }
    }));
    list.querySelectorAll('[data-destroy]').forEach(b => b.addEventListener('click', () => {
      const f = byId(b.dataset.destroy);
      askModal({
        title: 'Supprimer définitivement ?',
        text: `<p>« ${esc(f.name)} » sera effacé du serveur. <strong>Cette action est irréversible</strong> : les pages qui utilisent ce fichier afficheront un lien cassé.</p>`,
        confirmLabel: 'Supprimer définitivement',
        danger: true,
        password: true,
        onConfirm: password => api(`/files/${f.id}`, { method: 'DELETE', body: { password } }),
      }).then(ok => { if (ok) TAB_LOADERS.files(); });
    }));
    return;
  }

  // Renommage et changement de dossier : barre flottante « Enregistrer / Annuler »
  trackChanges(list, { units: '[data-file]', saveSel: '[data-save-file]' });
  list.querySelectorAll('[data-save-file]').forEach(btn => btn.addEventListener('click', async () => {
    const el = list.querySelector(`[data-file="${btn.dataset.saveFile}"]`);
    try {
      const { file } = await api(`/files/${btn.dataset.saveFile}`, {
        method: 'PATCH',
        body: { name: field(el, 'name').value, folder: field(el, 'folder').value },
      });
      Object.assign(byId(file.id), file);
      field(el, 'name').value = file.name;
      field(el, 'folder').value = file.folder;
      el.querySelector('.file-thumb').href = file.url;
      el.dispatchEvent(new Event('saved', { bubbles: true }));
      say(msg, 'Fichier enregistré. Les liens déjà utilisés restent valides.', true);
      applyFilters();
    } catch (err) { say(msg, err.message); }
  }));

  // Corbeille : le fichier disparaît du site mais reste récupérable
  list.querySelectorAll('[data-trash]').forEach(b => b.addEventListener('click', async () => {
    const f = byId(b.dataset.trash);
    try {
      await api(`/files/${f.id}/corbeille`, { method: 'POST' });
      list.querySelector(`[data-file="${f.id}"]`).remove();
      files.splice(files.indexOf(f), 1);
      stats.count--; stats.size -= f.size; stats.trash++;
      root.querySelector('.files-stats').innerHTML = `<strong>${stats.count}</strong> fichier(s) · ${fmtSize(stats.size)}`;
      root.querySelector('[data-trash-view]').textContent = `Corbeille (${stats.trash})`;
      say(msg, `« ${f.name} » est dans la corbeille.`, true);
      applyFilters();
      refreshSaveBar();
    } catch (err) { say(msg, err.message); }
  }));

  // Envoi : glisser-déposer ou choix, avec barre de progression
  const drop = root.querySelector('[data-drop]');
  const input = root.querySelector('[data-file-input]');
  const bar = drop.querySelector('.file-progress');
  const send = list0 => {
    const chosen = [...list0];
    if (!chosen.length) return;
    if (anyChanges()) { say(msg, 'Enregistrez ou annulez d’abord vos modifications en cours.'); return; }
    const okExt = new Set(accept);
    const refused = chosen.filter(f => !okExt.has((f.name.match(/\.[^.]+$/) || [''])[0].toLowerCase()) || f.size > maxSize);
    const good = chosen.filter(f => !refused.includes(f));
    if (!good.length) { say(msg, `Format non accepté ou fichier trop volumineux : ${refused.map(f => f.name).join(', ')}`); return; }
    const form = new FormData();
    form.append('folder', root.querySelector('#files-dest').value);
    form.append('count', String(good.length));
    good.forEach(f => form.append('files', f, f.name));
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API}/files`);
    xhr.withCredentials = true;
    bar.hidden = false;
    drop.classList.add('is-busy');
    xhr.upload.addEventListener('progress', e => {
      if (e.lengthComputable) bar.firstElementChild.style.width = `${Math.round((e.loaded / e.total) * 100)}%`;
    });
    xhr.addEventListener('loadend', () => {
      drop.classList.remove('is-busy');
      bar.hidden = true;
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch (e) { /* réponse vide */ }
      if (xhr.status >= 200 && xhr.status < 300) {
        S.folder = root.querySelector('#files-dest').value.trim() || (S.folder === null ? null : '');
        TAB_LOADERS.files().then(() => say($('#files-msg'),
          `${data.files.length} fichier(s) envoyé(s).${refused.length ? ` Refusé(s) : ${refused.map(f => f.name).join(', ')}.` : ''}`, true));
      } else {
        say(msg, msgFor(data));
      }
    });
    xhr.send(form);
  };
  const msgFor = data => (data && data.error && ERRORS[data.error]) || 'L’envoi a échoué.';
  input.addEventListener('change', () => { send(input.files); input.value = ''; });
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('is-over'); }));
  drop.addEventListener('drop', e => send(e.dataTransfer.files));
};

async function pageAdmin() {
  if (!requireLogin()) return;
  const wanted = adminTabs();
  if (!wanted) return;
  openAdmin(wanted.menu, wanted.item);
  if (wanted.menu !== 'messages') api('/contact/unread').then(r => showUnread(r.unread)).catch(() => {});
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
    const note = canScore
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
  if (!isManager()) return;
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
  // Galeries et Concours : le serveur applique la visibilité de la rubrique
  galleries: pageGalleries,
  gallery: pageGallery,
  page: pageCustom,
  contests: async () => {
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
  refreshMenu();
  if (ME && ME.mustChangePassword && location.pathname !== '/pages/mot-de-passe.html') {
    location.href = '/pages/mot-de-passe.html';
    return;
  }
  const run = PAGES[document.body.dataset.page];
  if (!run) return;
  try {
    await run();
  } catch (err) {
    if (sectionClosed(err)) return;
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
