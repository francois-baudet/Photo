// Règles d'accès du site, toutes réunies ici.
//
// Rôles (fixes) :
//  - webmaster, admin : toute la gestion du site ;
//  - membre           : voit le public et le privé, dépose et télécharge des photos ;
//  - juge             : voit le public, et les concours où il est désigné juré ;
//  - visiteur         : voit le public (c'est aussi le rôle d'une personne non connectée).
// Noter un concours ne dépend pas du rôle : il faut être désigné juré de ce concours.
//
// Visibilités d'une galerie ou d'une page :
//  - public : tout le monde ;
//  - prive  : membres et gestionnaires ;
//  - masque : n'apparaît nulle part sur le site ; seuls les gestionnaires peuvent l'ouvrir.
// Les galeries n'ont pas de propriétaire : ce sont les photos qui ont un auteur (photos.owner_id).
//
// L'accueil et les rubriques Galeries et Concours sont des pages « système » (table pages, colonne system) :
// leur visibilité vaut pour toute la rubrique. En « prive », l'accueil s'ouvre à tout compte connecté, et
// Concours aussi aux juges et aux jurés désignés.
const { query } = require('../db/pool');

const ROLES = ['webmaster', 'admin', 'membre', 'juge', 'visiteur'];
const MANAGER_ROLES = ['webmaster', 'admin'];
const CONTRIBUTOR_ROLES = ['webmaster', 'admin', 'membre'];
const VISIBILITIES = ['public', 'prive', 'masque'];

const isManager = user => MANAGER_ROLES.includes(user.role);
// Dépose des photos, télécharge les fichiers et voit le privé
const isContributor = user => CONTRIBUTOR_ROLES.includes(user.role);
// Auteur d'une photo
const owns = (photo, user) => user.id !== null && photo.owner_id === user.id;

// Galeries affichées sur le site (liste, accueil) : condition SQL sur « g », $1 = rôle.
const LISTED_GALLERY = `(g.kind = 'classique' AND (g.visibility = 'public' OR (g.visibility = 'prive'
    AND $1::text IN (${CONTRIBUTOR_ROLES.map(r => `'${r}'`).join(', ')}))))`;

const contestFrozen = contest => contest.status === 'clos' || contest.status === 'archive';

// Ouvrir une page du site (masquée : gestionnaires seulement)
const canViewPage = (page, user) => isManager(user) || page.visibility === 'public'
  || (page.visibility === 'prive'
    && (isContributor(user) || (page.system === 'accueil' && user.id !== null)
      || (page.system === 'concours' && (user.role === 'juge' || user.juror === true))));

// Page système : 'accueil', 'galeries' ou 'concours'
async function sectionPage(name) {
  const { rows } = await query('SELECT visibility, system FROM pages WHERE system = $1', [name]);
  return rows[0] || { visibility: 'prive', system: name };
}
const canOpenSection = async (name, user) => isManager(user) || canViewPage(await sectionPage(name), user);

// Droits d'une personne sur un concours
async function contestAccess(contest, user) {
  const { rows } = await query(
    `SELECT EXISTS (SELECT 1 FROM contest_jurors WHERE contest_id = $1 AND user_id = $2) AS juror,
            EXISTS (SELECT 1 FROM contest_members WHERE contest_id = $1 AND user_id = $2) AS member`,
    [contest.id, user.id]
  );
  const { juror, member } = rows[0];
  const manager = isManager(user);
  const frozen = contestFrozen(contest);
  const contributor = isContributor(user);
  // Terminé : visible des membres, ou de tout le monde si la rubrique Concours est publique
  const results = frozen && (contributor || (await sectionPage('concours')).visibility === 'public');
  return {
    juror,
    member,
    // Brouillon : gestionnaires. En cours : jurés et invités aussi. Terminé : voir « results ».
    canView: manager || (contest.status !== 'brouillon' && (juror || member)) || results,
    // Noms des jurés et note de chacun : jamais pour un simple visiteur
    detailed: contributor || juror,
    // Un juré ne connaît ni les auteurs ni les moyennes tant que le concours n'est pas terminé
    anonymous: juror && !frozen,
    canScore: juror && contest.status === 'ouvert',
    // Dépôt : invités quand le concours est ouvert ; les gestionnaires peuvent aussi préparer un brouillon
    canUpload: (manager && ['brouillon', 'ouvert'].includes(contest.status))
      || (member && contributor && contest.status === 'ouvert'),
  };
}

// Concours dont la galerie est la galerie de concours donnée (null pour une galerie classique)
async function contestOf(gallery) {
  if (gallery.kind !== 'concours') return null;
  const { rows } = await query('SELECT * FROM contests WHERE gallery_id = $1', [gallery.id]);
  return rows[0] || null;
}

// Ouvrir une galerie et ses photos
async function canView(gallery, user) {
  if (isManager(user)) return true;
  const contest = await contestOf(gallery);
  if (contest) return (await contestAccess(contest, user)).canView;
  if (gallery.visibility === 'public') return true;
  return gallery.visibility === 'prive' && isContributor(user);
}

// Photos anonymes pour cette personne (juré d'un concours non terminé)
async function isAnonymousFor(gallery, user) {
  const contest = await contestOf(gallery);
  return Boolean(contest) && (await contestAccess(contest, user)).anonymous;
}

// Déposer des photos dans une galerie
async function canUploadTo(gallery, user) {
  if (!isContributor(user)) return false;
  const contest = await contestOf(gallery);
  if (contest) return (await contestAccess(contest, user)).canUpload;
  if (isManager(user)) return true;
  return gallery.upload_access === 'membres' && canView(gallery, user);
}

// Renommer, tourner ou supprimer une photo : son auteur et les gestionnaires
const canEditPhoto = (photo, user) => isManager(user) || owns(photo, user);

module.exports = {
  ROLES, MANAGER_ROLES, CONTRIBUTOR_ROLES, VISIBILITIES, LISTED_GALLERY,
  isManager, isContributor, owns, contestFrozen, contestAccess, contestOf,
  canView, canViewPage, canOpenSection, isAnonymousFor, canUploadTo, canEditPhoto,
};
