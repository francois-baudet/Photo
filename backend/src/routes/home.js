// Page d'accueil modulaire.
//  - Bannière (réglage « home_hero ») : textes, logo, photo de fond, hauteur, alignement, voile, boutons.
//  - Grille (réglage « home_grid ») : colonnes, hauteur d'une case, espacement, largeur de la page.
//  - Modules : chacun occupe une zone (x, y, w, h en cases) et a ses réglages (params) :
//      * réglages d'apparence communs à tous les types (style, couleur, alignement, marges, animation…) ;
//      * réglages propres au type (nombre d'éléments, source, affichage…).
//  - Évènements : alimentent le calendrier (permission post:manage).
// Règles : aucun module ne sort de la grille, et deux modules activés ne se chevauchent jamais.
// Compatibilité : les anciens réglages restent valides, les nouveaux champs ont des valeurs par défaut.
const router = require('express').Router();
const { query } = require('../db/pool');
const { attachUser, requireAuth, requirePermission } = require('../middlewares/auth');

const TYPES = [
  'calendrier', 'carrousel', 'billet', 'billets', 'texte', 'liens', 'resultats',
  'photo', 'galeries', 'chiffres', 'concours', 'bouton', 'titre',
  'presentation', 'video', 'carte', 'contact', 'compte', 'faq', 'separateur',
  'photographes', 'coups_de_coeur', 'activite',
];
const RESEAUX = ['facebook', 'instagram', 'flickr', 'youtube', 'site'];
const MAX_FAQ = 30;

// Vidéo : adresse YouTube, Vimeo ou Dailymotion convertie en lecteur intégrable (null si non reconnue)
function videoEmbed(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.replace(/^www\.|^m\./, '');
  const clean = id => (id && /^[\w-]{4,40}$/.test(id) ? id : null);
  let id;
  if (host === 'youtu.be') id = clean(u.pathname.slice(1));
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = clean(u.searchParams.get('v')) || clean((u.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/) || [])[1]);
  }
  if (id) return `https://www.youtube-nocookie.com/embed/${id}`;
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const v = (u.pathname.match(/(\d{5,12})/) || [])[1];
    return v ? `https://player.vimeo.com/video/${v}` : null;
  }
  if (host === 'dailymotion.com' || host === 'dai.ly') {
    const d = clean(host === 'dai.ly' ? u.pathname.slice(1) : (u.pathname.match(/\/video\/([^_/]+)/) || [])[1]);
    return d ? `https://www.dailymotion.com/embed/video/${d}` : null;
  }
  return null;
}
const MAX_LINKS = 20;
const DEFAULT_GRID = { columns: 12, rowHeight: 80, gap: 24, largeur: 'normale' };
const MAX_ROWS = 60;
const MAX_ID = 2147483647;

// Apparence commune aux modules
const STYLES = ['carte', 'transparent', 'contour', 'accent', 'sombre', 'verre'];
const COULEURS = ['rouge', 'taupe', 'gris', 'vert', 'or'];
const ALIGNS = ['gauche', 'centre', 'droite'];
const PADDINGS = ['aucune', 'compacte', 'normale', 'large'];
const TITRE_TAILLES = ['petit', 'normal', 'grand'];
const ANIMATIONS = ['aucune', 'fondu', 'montee', 'zoom'];
const CHIFFRES = ['membres', 'galeries', 'photos', 'concours', 'evenements'];

const bad = (res, error) => res.status(400).json({ error });
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

// Lecteur de réglages : chaque méthode valide une clé, applique la valeur par défaut si elle est absente,
// et lève une erreur portant un code lisible par l'interface.
class ParamError extends Error {}
function reader(p) {
  const absent = k => p[k] === undefined || p[k] === null || p[k] === '';
  return {
    oneOf(k, list, def, code) {
      if (absent(k)) return def;
      if (!list.includes(p[k])) throw new ParamError(code);
      return p[k];
    },
    int(k, min, max, def, code) {
      if (absent(k)) return def;
      if (!isInt(p[k], min, max)) throw new ParamError(code);
      return p[k];
    },
    id(k, code) {
      if (absent(k)) return null;
      if (!isInt(p[k], 1, MAX_ID)) throw new ParamError(code);
      return p[k];
    },
    bool(k, def, code) {
      if (p[k] === undefined || p[k] === null) return def;
      if (typeof p[k] !== 'boolean') throw new ParamError(code);
      return p[k];
    },
    str(k, max, code) {
      if (p[k] === undefined || p[k] === null) return '';
      if (typeof p[k] !== 'string' || p[k].length > max) throw new ParamError(code);
      return p[k].trim();
    },
  };
}

// Adresse de lien : http(s) ou chemin interne au site (« /pages/galeries.html »)
function checkUrl(url) {
  if (typeof url !== 'string' || !url.trim() || url.length > 300) return null;
  const u = url.trim();
  if (u.startsWith('/') && !u.startsWith('//')) return u;
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch { return null; }
}

// ---------- Grille ----------
async function loadGrid() {
  const { rows } = await query("SELECT value FROM settings WHERE key = 'home_grid'");
  const v = rows[0] ? rows[0].value : {};
  return {
    columns: isInt(v.columns, 1, 24) ? v.columns : DEFAULT_GRID.columns,
    rowHeight: isInt(v.rowHeight, 40, 200) ? v.rowHeight : DEFAULT_GRID.rowHeight,
    gap: isInt(v.gap, 0, 48) ? v.gap : DEFAULT_GRID.gap,
    largeur: ['etroite', 'normale', 'large', 'pleine'].includes(v.largeur) ? v.largeur : DEFAULT_GRID.largeur,
  };
}

async function loadModules() {
  const { rows } = await query(
    'SELECT id, type, enabled, x, y, w, h, params FROM home_modules ORDER BY y, x, id'
  );
  return rows;
}

// ---------- Bannière ----------
const HERO_FONDS = ['auto', 'galerie', 'photo', 'aleatoire', 'uni'];
const HERO_HAUTEURS = ['petite', 'moyenne', 'grande', 'plein'];

// Réglages de la bannière, complétés par les valeurs par défaut
async function loadHero() {
  const { rows } = await query(
    "SELECT key, value FROM settings WHERE key IN ('home_hero', 'club_name')"
  );
  const byKey = Object.fromEntries(rows.map(r => [r.key, r.value]));
  const h = isObj(byKey.home_hero) ? byKey.home_hero : {};
  const clubName = typeof byKey.club_name === 'string' ? byKey.club_name : 'Club photo';
  const pick = (v, list, def) => (list.includes(v) ? v : def);
  return {
    afficher: h.afficher !== false,
    titre: typeof h.titre === 'string' && h.titre.trim() ? h.titre.trim() : clubName,
    sousTitre: typeof h.sousTitre === 'string' ? h.sousTitre : 'Galeries, concours et actualités du club.',
    logo: h.logo !== false,
    fond: pick(h.fond, HERO_FONDS, 'auto'),
    galerieId: isInt(h.galerieId, 1, MAX_ID) ? h.galerieId : null,
    photoId: isInt(h.photoId, 1, MAX_ID) ? h.photoId : null,
    hauteur: pick(h.hauteur, HERO_HAUTEURS, 'grande'),
    align: pick(h.align, ['gauche', 'centre'], 'gauche'),
    position: pick(h.position, ['haut', 'centre', 'bas'], 'bas'),
    voile: isInt(h.voile, 0, 90) ? h.voile : 50,
    slash: h.slash !== false,
    decoupe: h.decoupe !== false,
    effet: pick(h.effet, ['aucun', 'zoom'], 'aucun'),
    boutons: Array.isArray(h.boutons) ? h.boutons.filter(b => isObj(b) && b.libelle && b.url).slice(0, 2) : [],
  };
}

// Galeries visibles pour l'utilisateur courant (mêmes règles que la liste des galeries)
const VISIBLE_GALLERY = `g.kind = 'classique' AND (g.owner_id = $2 OR EXISTS (
    SELECT 1 FROM visibility_access va JOIN roles r ON r.id = va.role_id
     WHERE va.visibility = g.visibility AND r.name = $1))`;

// Photo de fond de la bannière, choisie selon le réglage et toujours visible pour le visiteur
async function heroImage(hero, user) {
  if (!hero.afficher || hero.fond === 'uni') return null;
  const base = `SELECT p.id FROM photos p JOIN galleries g ON g.id = p.gallery_id
                 WHERE p.preview_path IS NOT NULL AND ${VISIBLE_GALLERY}`;
  const params = [user.role, user.id];
  let sql;
  if (hero.fond === 'photo' && hero.photoId) {
    sql = `${base} AND p.id = $3`; params.push(hero.photoId);
  } else if (hero.fond === 'galerie' && hero.galerieId) {
    sql = `${base} AND g.id = $3 ORDER BY p.created_at LIMIT 1`; params.push(hero.galerieId);
  } else if (hero.fond === 'aleatoire') {
    sql = `${base} ORDER BY random() LIMIT 1`;
  } else {
    // Automatique : première photo de la première galerie, dans l'ordre du club
    sql = `${base} ORDER BY g.sort_order, g.created_at DESC, p.created_at LIMIT 1`;
  }
  const { rows } = await query(sql, params);
  return rows[0] ? `/api/photos/${rows[0].id}/preview` : null;
}

// Valide les réglages de la bannière (les champs absents gardent leur valeur actuelle)
function checkHero(body, current) {
  const p = { ...current, ...(isObj(body) ? body : {}) };
  const r = reader(p);
  if (typeof p.titre !== 'string' || p.titre.length > 80) throw new ParamError('titre_banniere_invalide');
  if (typeof p.sousTitre !== 'string' || p.sousTitre.length > 300) throw new ParamError('sous_titre_invalide');
  if (typeof p.logo !== 'boolean') throw new ParamError('logo_invalide');
  const boutons = p.boutons === undefined ? [] : p.boutons;
  if (!Array.isArray(boutons) || boutons.length > 2) throw new ParamError('boutons_invalides');
  const cleanButtons = boutons.map(b => {
    if (!isObj(b) || typeof b.libelle !== 'string' || !b.libelle.trim() || b.libelle.length > 40) {
      throw new ParamError('bouton_libelle_invalide');
    }
    const url = checkUrl(b.url);
    if (!url) throw new ParamError('bouton_url_invalide');
    return { libelle: b.libelle.trim(), url, style: ['plein', 'contour'].includes(b.style) ? b.style : 'plein' };
  });
  return {
    afficher: r.bool('afficher', true, 'affichage_invalide'),
    titre: p.titre.trim(),
    sousTitre: p.sousTitre.trim(),
    logo: p.logo,
    fond: r.oneOf('fond', HERO_FONDS, 'auto', 'fond_invalide'),
    galerieId: r.id('galerieId', 'galerie_invalide'),
    photoId: r.id('photoId', 'photo_invalide'),
    hauteur: r.oneOf('hauteur', HERO_HAUTEURS, 'grande', 'hauteur_banniere_invalide'),
    align: r.oneOf('align', ['gauche', 'centre'], 'gauche', 'alignement_invalide'),
    position: r.oneOf('position', ['haut', 'centre', 'bas'], 'bas', 'position_texte_invalide'),
    voile: r.int('voile', 0, 90, 50, 'voile_invalide'),
    slash: r.bool('slash', true, 'slash_invalide'),
    decoupe: r.bool('decoupe', true, 'decoupe_invalide'),
    effet: r.oneOf('effet', ['aucun', 'zoom'], 'aucun', 'effet_invalide'),
    boutons: cleanButtons,
  };
}

// ---------- Modules : réglages ----------

// Liens : une liste { titre, url, description, image? }. Adresse http(s) ou chemin du site
// (ex. un PDF du gestionnaire de fichiers) ; image : logo facultatif, même règle.
function checkLinks(items) {
  if (!Array.isArray(items) || items.length > MAX_LINKS) return { error: 'liens_invalides' };
  const out = [];
  for (const it of items) {
    if (!it || typeof it !== 'object' || typeof it.titre !== 'string' || !it.titre.trim() || it.titre.length > 80) {
      return { error: 'liens_invalides' };
    }
    const url = checkUrl(it.url);
    if (!url) return { error: 'lien_url_invalide' };
    let image = '';
    if (it.image) {
      image = checkUrl(it.image);
      if (!image) return { error: 'lien_image_invalide' };
    }
    if (it.description !== undefined && (typeof it.description !== 'string' || it.description.length > 200)) {
      return { error: 'liens_invalides' };
    }
    out.push({ titre: it.titre.trim(), url, description: (it.description || '').trim(), ...(image ? { image } : {}) });
  }
  return { items: out };
}

// Réglages d'un module : apparence commune + réglages du type. Renvoie { params } ou { error }.
function checkParams(type, input) {
  const p = isObj(input) ? input : {};
  const r = reader(p);
  const out = {};
  try {
    // Titre et chapeau (facultatifs)
    if (p.titre !== undefined && p.titre !== null) {
      if (typeof p.titre !== 'string' || p.titre.length > 80) return { error: 'titre_module_invalide' };
      if (p.titre.trim()) out.titre = p.titre.trim();
    }
    const chapo = r.str('chapo', 300, 'chapo_invalide');
    if (chapo) out.chapo = chapo;

    // Apparence commune
    out.style = r.oneOf('style', STYLES, 'carte', 'style_invalide');
    out.couleur = r.oneOf('couleur', COULEURS, 'rouge', 'couleur_invalide');
    out.align = r.oneOf('align', ALIGNS, 'gauche', 'alignement_invalide');
    out.padding = r.oneOf('padding', PADDINGS, 'normale', 'marges_invalides');
    out.titreTaille = r.oneOf('titreTaille', TITRE_TAILLES, 'normal', 'taille_titre_invalide');
    out.animation = r.oneOf('animation', ANIMATIONS, 'aucune', 'animation_invalide');
    out.masquerMobile = r.bool('masquerMobile', false, 'mobile_invalide');
    out.fondPhotoId = r.id('fondPhotoId', 'photo_fond_invalide');

    switch (type) {
      case 'calendrier':
        out.nombre = r.int('nombre', 1, 20, 5, 'nombre_invalide');
        out.grille = r.bool('grille', true, 'grille_invalide');
        // Ancien réglage « grille » décoché = liste seule
        out.affichage = r.oneOf('affichage', ['mois_liste', 'liste', 'mois'], out.grille ? 'mois_liste' : 'liste', 'affichage_invalide');
        out.agenda = r.bool('agenda', true, 'agenda_invalide');
        break;
      case 'carrousel':
        out.nombre = r.int('nombre', 1, 30, 8, 'nombre_invalide');
        out.intervalle = r.int('intervalle', 3, 60, 6, 'intervalle_invalide');
        out.galerieId = r.id('galerieId', 'galerie_invalide');
        out.ordre = r.oneOf('ordre', ['recentes', 'anciennes', 'aleatoire'], 'recentes', 'ordre_photos_invalide');
        out.affichage = r.oneOf('affichage', ['diaporama', 'mosaique', 'bande'], 'diaporama', 'affichage_invalide');
        out.ajustement = r.oneOf('ajustement', ['remplir', 'entier'], 'remplir', 'ajustement_invalide');
        out.transition = r.oneOf('transition', ['fondu', 'glisse', 'zoom'], 'fondu', 'transition_photos_invalide');
        out.legende = r.bool('legende', true, 'legende_invalide');
        out.auto = r.bool('auto', true, 'defilement_invalide');
        out.navigation = r.bool('navigation', true, 'navigation_invalide');
        out.points = r.bool('points', true, 'points_invalides');
        out.progression = r.bool('progression', true, 'progression_invalide');
        out.pleinEcran = r.bool('pleinEcran', true, 'plein_ecran_invalide');
        break;
      case 'billets':
        out.nombre = r.int('nombre', 1, 10, 3, 'nombre_invalide');
        out.extrait = r.int('extrait', 0, 2000, 0, 'extrait_invalide');
        out.colonnes = r.int('colonnes', 1, 3, 1, 'colonnes_module_invalides');
        out.auteur = r.bool('auteur', true, 'auteur_invalide');
        out.affichage = r.oneOf('affichage', ['liste', 'cartes', 'chronologie'], 'liste', 'affichage_invalide');
        out.lireSuite = r.bool('lireSuite', true, 'lire_suite_invalide');
        break;
      case 'billet':
        out.postId = r.id('postId', 'billet_invalide'); // null : le dernier billet publié
        out.extrait = r.int('extrait', 0, 2000, 0, 'extrait_invalide');
        out.auteur = r.bool('auteur', true, 'auteur_invalide');
        out.lireSuite = r.bool('lireSuite', true, 'lire_suite_invalide');
        break;
      case 'texte':
        if (p.contenu !== undefined && (typeof p.contenu !== 'string' || p.contenu.length > 5000)) {
          return { error: 'contenu_invalide' };
        }
        out.contenu = p.contenu || '';
        out.taille = r.oneOf('taille', ['petit', 'normal', 'grand', 'citation'], 'normal', 'taille_texte_invalide');
        out.miseEnForme = r.bool('miseEnForme', true, 'mise_en_forme_invalide');
        out.colonnes = r.int('colonnes', 1, 3, 1, 'colonnes_module_invalides');
        out.lettrine = r.bool('lettrine', false, 'lettrine_invalide');
        out.auteurCitation = r.str('auteurCitation', 120, 'auteur_citation_invalide');
        break;
      case 'liens': {
        const { items, error } = checkLinks(p.items === undefined ? [] : p.items);
        if (error) return { error };
        out.items = items;
        out.affichage = r.oneOf('affichage', ['liste', 'boutons', 'cartes', 'logos'], 'liste', 'affichage_invalide');
        out.nouvelOnglet = r.bool('nouvelOnglet', true, 'onglet_invalide');
        break;
      }
      case 'resultats':
        out.nombre = r.int('nombre', 1, 10, 3, 'nombre_invalide');
        // Résultats par le jury uniquement (les membres ne notent plus)
        if (p.classement !== undefined && p.classement !== 'jury') return { error: 'classement_invalide' };
        out.classement = 'jury';
        out.concoursId = r.id('concoursId', 'concours_invalide'); // null : le dernier concours clos
        out.vignettes = r.bool('vignettes', false, 'vignettes_invalides');
        out.podium = r.bool('podium', false, 'podium_invalide');
        out.notes = r.bool('notes', true, 'notes_invalides');
        break;
      case 'photo':
        out.choix = r.oneOf('choix', ['recente', 'aleatoire', 'premiere', 'photo'], 'recente', 'choix_invalide');
        out.galerieId = r.id('galerieId', 'galerie_invalide');
        out.photoId = r.id('photoId', 'photo_invalide');
        out.ajustement = r.oneOf('ajustement', ['remplir', 'entier'], 'remplir', 'ajustement_invalide');
        out.legende = r.bool('legende', true, 'legende_invalide');
        out.lien = r.bool('lien', true, 'lien_invalide');
        break;
      case 'galeries':
        out.nombre = r.int('nombre', 1, 12, 4, 'nombre_invalide');
        out.ordre = r.oneOf('ordre', ['club', 'recentes'], 'club', 'ordre_galeries_invalide');
        out.affichage = r.oneOf('affichage', ['mosaique', 'couverture', 'liste'], 'mosaique', 'affichage_invalide');
        out.colonnes = r.int('colonnes', 1, 6, 2, 'colonnes_module_invalides');
        break;
      case 'chiffres': {
        const el = p.elements === undefined ? ['membres', 'galeries', 'photos', 'concours'] : p.elements;
        if (!Array.isArray(el) || !el.length || el.some(e => !CHIFFRES.includes(e))) return { error: 'chiffres_invalides' };
        out.elements = CHIFFRES.filter(e => el.includes(e));
        break;
      }
      case 'concours':
        out.nombre = r.int('nombre', 1, 6, 3, 'nombre_invalide');
        out.pause = r.bool('pause', true, 'pause_invalide');
        out.dates = r.bool('dates', true, 'dates_invalides');
        break;
      case 'bouton': {
        out.texte = r.str('texte', 500, 'texte_invalide');
        out.libelle = r.str('libelle', 40, 'libelle_invalide') || 'Découvrir';
        if (p.url === undefined || p.url === null || p.url === '') out.url = '/pages/galeries.html';
        else {
          out.url = checkUrl(p.url);
          if (!out.url) return { error: 'bouton_url_invalide' };
        }
        out.nouvelOnglet = r.bool('nouvelOnglet', false, 'onglet_invalide');
        out.taille = r.oneOf('taille', ['normal', 'grand'], 'normal', 'taille_texte_invalide');
        break;
      }
      case 'titre':
        out.trait = r.bool('trait', true, 'trait_invalide');
        break;
      case 'presentation': {
        out.photoId = r.id('photoId', 'photo_invalide');
        out.texte = r.str('texte', 3000, 'texte_long_invalide');
        out.image = r.oneOf('image', ['gauche', 'droite', 'haut'], 'gauche', 'position_image_invalide');
        out.proportion = r.oneOf('proportion', ['tiers', 'moitie', 'deux-tiers'], 'moitie', 'proportion_invalide');
        out.libelle = r.str('libelle', 40, 'libelle_invalide');
        if (p.url === undefined || p.url === null || p.url === '') out.url = '';
        else if (!(out.url = checkUrl(p.url))) return { error: 'bouton_url_invalide' };
        break;
      }
      case 'video': {
        out.url = r.str('url', 300, 'video_invalide');
        out.embed = out.url ? videoEmbed(out.url) : null;
        if (out.url && !out.embed) return { error: 'video_invalide' };
        out.format = r.oneOf('format', ['16:9', '4:3', '1:1', '9:16'], '16:9', 'format_invalide');
        out.legende = r.str('legende', 200, 'legende_texte_invalide');
        break;
      }
      case 'carte': {
        const coord = (k, min, max) => {
          if (p[k] === undefined || p[k] === null || p[k] === '') return null;
          if (typeof p[k] !== 'number' || !Number.isFinite(p[k]) || p[k] < min || p[k] > max) throw new ParamError('coordonnees_invalides');
          return Math.round(p[k] * 1e6) / 1e6;
        };
        out.lat = coord('lat', -90, 90);
        out.lon = coord('lon', -180, 180);
        if ((out.lat === null) !== (out.lon === null)) return { error: 'coordonnees_invalides' };
        out.zoom = r.int('zoom', 3, 19, 15, 'zoom_invalide');
        out.adresse = r.str('adresse', 300, 'adresse_invalide');
        out.itineraire = r.bool('itineraire', true, 'itineraire_invalide');
        break;
      }
      case 'contact': {
        out.adresse = r.str('adresse', 300, 'adresse_invalide');
        out.email = r.str('email', 120, 'email_invalide');
        if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) return { error: 'email_invalide' };
        out.telephone = r.str('telephone', 40, 'telephone_invalide');
        out.reunions = r.str('reunions', 500, 'reunions_invalides');
        const res = isObj(p.reseaux) ? p.reseaux : {};
        out.reseaux = {};
        for (const k of RESEAUX) {
          if (!res[k]) continue;
          const url = checkUrl(res[k]);
          if (!url || url.startsWith('/')) return { error: 'reseau_invalide' };
          out.reseaux[k] = url;
        }
        break;
      }
      case 'compte': {
        out.source = r.oneOf('source', ['evenement', 'date'], 'evenement', 'source_invalide');
        out.date = null;
        if (p.date) {
          if (typeof p.date !== 'string' || Number.isNaN(Date.parse(p.date))) return { error: 'date_invalide' };
          out.date = new Date(p.date).toISOString();
        }
        if (out.source === 'date' && !out.date) return { error: 'date_invalide' };
        out.libelle = r.str('libelle', 80, 'libelle_compte_invalide');
        out.fin = r.str('fin', 120, 'fin_compte_invalide');
        out.secondes = r.bool('secondes', true, 'secondes_invalides');
        break;
      }
      case 'faq': {
        const items = p.items === undefined ? [] : p.items;
        if (!Array.isArray(items) || items.length > MAX_FAQ) return { error: 'faq_invalide' };
        out.items = [];
        for (const it of items) {
          if (!isObj(it) || typeof it.question !== 'string' || !it.question.trim() || it.question.length > 200
            || typeof it.reponse !== 'string' || it.reponse.length > 2000) return { error: 'faq_invalide' };
          out.items.push({ question: it.question.trim(), reponse: it.reponse.trim() });
        }
        out.premiereOuverte = r.bool('premiereOuverte', false, 'faq_invalide');
        break;
      }
      case 'separateur':
        out.forme = r.oneOf('forme', ['trait', 'slash', 'points', 'vide'], 'slash', 'forme_invalide');
        break;
      case 'photographes':
        out.nombre = r.int('nombre', 1, 24, 8, 'nombre_invalide');
        out.ordre = r.oneOf('ordre', ['photos', 'recents', 'alpha'], 'photos', 'ordre_photographes_invalide');
        out.vignette = r.bool('vignette', true, 'vignettes_invalides');
        break;
      case 'coups_de_coeur':
        // Mêmes réglages d'affichage que le module « Photos »
        out.nombre = r.int('nombre', 1, 30, 8, 'nombre_invalide');
        out.intervalle = r.int('intervalle', 3, 60, 6, 'intervalle_invalide');
        out.galerieId = r.id('galerieId', 'galerie_invalide');
        out.ordre = r.oneOf('ordre', ['recentes', 'anciennes', 'aleatoire'], 'aleatoire', 'ordre_photos_invalide');
        out.affichage = r.oneOf('affichage', ['diaporama', 'mosaique', 'bande'], 'mosaique', 'affichage_invalide');
        out.ajustement = r.oneOf('ajustement', ['remplir', 'entier'], 'remplir', 'ajustement_invalide');
        out.transition = r.oneOf('transition', ['fondu', 'glisse', 'zoom'], 'fondu', 'transition_photos_invalide');
        out.legende = r.bool('legende', true, 'legende_invalide');
        out.auto = r.bool('auto', true, 'defilement_invalide');
        out.navigation = r.bool('navigation', true, 'navigation_invalide');
        out.points = r.bool('points', true, 'points_invalides');
        out.progression = r.bool('progression', true, 'progression_invalide');
        out.pleinEcran = r.bool('pleinEcran', true, 'plein_ecran_invalide');
        break;
      case 'activite':
        out.nombre = r.int('nombre', 1, 15, 6, 'nombre_invalide');
        out.vignettes = r.bool('vignettes', true, 'vignettes_invalides');
        break;
    }
  } catch (err) {
    if (err instanceof ParamError) return { error: err.message };
    throw err;
  }
  return { params: out };
}

// Vérifie que tous les modules tiennent dans la grille, et qu'aucun module activé ne chevauche un autre.
// Renvoie un code d'erreur ou null.
function layoutError(modules, columns) {
  for (const m of modules) {
    if (m.x + m.w > columns) return 'hors_grille';
    if (m.y + m.h > MAX_ROWS) return 'hors_grille';
  }
  const on = modules.filter(m => m.enabled);
  for (let i = 0; i < on.length; i++) {
    for (let j = i + 1; j < on.length; j++) {
      const a = on[i];
      const b = on[j];
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) return 'chevauchement';
    }
  }
  return null;
}

// ---------- Modules : données pour la page publique ----------
const photoOut = p => ({
  id: p.id,
  title: p.title,
  galleryId: p.galleryId,
  galleryTitle: p.galleryTitle,
  author: p.author,
  thumbUrl: `/api/photos/${p.id}/thumb`,
  previewUrl: `/api/photos/${p.id}/preview`,
});
const PHOTO_COLUMNS = `p.id, p.title, g.id AS "galleryId", g.title AS "galleryTitle", u.display_name AS author`;

async function moduleData(m, user) {
  const P = m.params || {};
  const data = {};
  // Photo de fond du module (si elle est visible pour le visiteur)
  if (P.fondPhotoId) {
    const { rows } = await query(
      `SELECT p.id FROM photos p JOIN galleries g ON g.id = p.gallery_id
        WHERE p.id = $3 AND p.preview_path IS NOT NULL AND ${VISIBLE_GALLERY}`,
      [user.role, user.id, P.fondPhotoId]
    );
    if (rows[0]) data.fondUrl = `/api/photos/${rows[0].id}/preview`;
  }

  if (m.type === 'calendrier') {
    const { rows } = await query(
      `SELECT id, title, starts_at AS "startsAt", ends_at AS "endsAt", location
         FROM events
        WHERE starts_at >= date_trunc('month', now()) - interval '1 month' AND starts_at < now() + interval '12 months'
        ORDER BY starts_at LIMIT 500`
    );
    return { ...data, events: rows };
  }
  if (m.type === 'carrousel' || m.type === 'coups_de_coeur') {
    // Mêmes règles que la galerie : photos des galeries visibles pour le rôle courant, ou dont on est propriétaire.
    // Coups de cœur : seulement les photos que leur auteur a marquées comme telles.
    const order = { anciennes: 'p.created_at ASC', aleatoire: 'random()' }[P.ordre] || 'p.created_at DESC';
    const favorite = m.type === 'coups_de_coeur' ? 'AND p.favorite' : '';
    const { rows } = await query(
      `SELECT ${PHOTO_COLUMNS}
         FROM photos p
         JOIN galleries g ON g.id = p.gallery_id
         JOIN users u ON u.id = p.owner_id
        WHERE p.preview_path IS NOT NULL AND ${VISIBLE_GALLERY}
          AND ($4::int IS NULL OR g.id = $4) ${favorite}
        ORDER BY ${order}
        LIMIT $3`,
      [user.role, user.id, P.nombre || 8, P.galerieId ?? null]
    );
    return { ...data, photos: rows.map(photoOut) };
  }
  if (m.type === 'presentation') {
    if (!P.photoId) return data;
    const { rows } = await query(
      `SELECT ${PHOTO_COLUMNS} FROM photos p
         JOIN galleries g ON g.id = p.gallery_id JOIN users u ON u.id = p.owner_id
        WHERE p.id = $3 AND p.preview_path IS NOT NULL AND ${VISIBLE_GALLERY}`,
      [user.role, user.id, P.photoId]
    );
    return { ...data, photo: rows[0] ? photoOut(rows[0]) : null };
  }
  if (m.type === 'compte' && P.source !== 'date') {
    const { rows } = await query(
      `SELECT title, starts_at AS "startsAt", location FROM events
        WHERE starts_at > now() ORDER BY starts_at LIMIT 1`
    );
    return { ...data, event: rows[0] || null };
  }
  if (m.type === 'photographes') {
    // Auteurs de photos visibles (comptes actifs, hors webmaster), avec leur dernière photo
    const order = { recents: 'last DESC', alpha: 'lower(u.display_name)' }[P.ordre] || '"photoCount" DESC, last DESC';
    const { rows } = await query(
      `SELECT u.id, u.display_name AS name, COUNT(p.id)::int AS "photoCount", MAX(p.created_at) AS last,
              (array_agg(p.id ORDER BY p.created_at DESC))[1] AS "lastPhotoId"
         FROM photos p
         JOIN galleries g ON g.id = p.gallery_id
         JOIN users u ON u.id = p.owner_id AND u.active
         JOIN roles r ON r.id = u.role_id AND r.name <> 'webmaster'
        WHERE p.thumb_path IS NOT NULL AND ${VISIBLE_GALLERY}
        GROUP BY u.id
        ORDER BY ${order}
        LIMIT $3`,
      [user.role, user.id, P.nombre || 8]
    );
    return { ...data, photographers: rows.map(({ last, ...r }) => r) };
  }
  if (m.type === 'activite') {
    // Derniers dépôts, regroupés par galerie, auteur et jour
    const { rows } = await query(
      `SELECT g.id AS "galleryId", g.title AS "galleryTitle", u.display_name AS author,
              COUNT(*)::int AS count, MAX(p.created_at) AS at,
              (array_agg(p.id ORDER BY p.created_at DESC))[1:4] AS "photoIds"
         FROM photos p
         JOIN galleries g ON g.id = p.gallery_id
         JOIN users u ON u.id = p.owner_id
        WHERE p.thumb_path IS NOT NULL AND ${VISIBLE_GALLERY}
        GROUP BY g.id, u.id, date_trunc('day', p.created_at)
        ORDER BY at DESC
        LIMIT $3`,
      [user.role, user.id, P.nombre || 6]
    );
    return { ...data, activity: rows };
  }
  if (m.type === 'photo') {
    const order = { aleatoire: 'random()', premiere: 'g.sort_order, p.created_at ASC' }[P.choix] || 'p.created_at DESC';
    const byId = P.choix === 'photo' && P.photoId;
    const { rows } = await query(
      `SELECT ${PHOTO_COLUMNS}
         FROM photos p
         JOIN galleries g ON g.id = p.gallery_id
         JOIN users u ON u.id = p.owner_id
        WHERE p.preview_path IS NOT NULL AND ${VISIBLE_GALLERY}
          AND ($3::int IS NULL OR g.id = $3)
          AND ($4::int IS NULL OR p.id = $4)
        ORDER BY ${order}
        LIMIT 1`,
      [user.role, user.id, byId ? null : (P.galerieId ?? null), byId ? P.photoId : null]
    );
    return { ...data, photo: rows[0] ? photoOut(rows[0]) : null };
  }
  if (m.type === 'galeries') {
    const order = P.ordre === 'recentes' ? 'g.created_at DESC' : 'g.sort_order, g.created_at DESC';
    const { rows } = await query(
      `SELECT g.id, g.title, COALESCE(u.display_name, 'Club') AS author,
              (SELECT COUNT(*)::int FROM photos p WHERE p.gallery_id = g.id) AS "photoCount",
              (SELECT COALESCE(array_agg(t.id ORDER BY t.created_at), '{}')
                 FROM (SELECT p.id, p.created_at FROM photos p
                        WHERE p.gallery_id = g.id AND p.thumb_path IS NOT NULL
                        ORDER BY p.created_at LIMIT 4) t) AS "thumbIds"
         FROM galleries g
         LEFT JOIN users u ON u.id = g.owner_id
        WHERE ${VISIBLE_GALLERY}
        ORDER BY ${order}
        LIMIT $3`,
      [user.role, user.id, P.nombre || 4]
    );
    return { ...data, galleries: rows };
  }
  if (m.type === 'chiffres') {
    const { rows } = await query(
      `SELECT
         (SELECT COUNT(*)::int FROM users u JOIN roles r ON r.id = u.role_id
           WHERE u.active AND r.name IN ('membre', 'admin')) AS membres,
         (SELECT COUNT(*)::int FROM galleries g WHERE ${VISIBLE_GALLERY}) AS galeries,
         (SELECT COUNT(*)::int FROM photos p JOIN galleries g ON g.id = p.gallery_id WHERE ${VISIBLE_GALLERY}) AS photos,
         (SELECT COUNT(*)::int FROM contests WHERE status <> 'brouillon') AS concours,
         (SELECT COUNT(*)::int FROM events WHERE starts_at >= now()) AS evenements`,
      [user.role, user.id]
    );
    return { ...data, chiffres: rows[0] };
  }
  if (m.type === 'concours') {
    const statuses = P.pause === false ? ['ouvert'] : ['ouvert', 'pause'];
    const { rows } = await query(
      `SELECT c.id, c.title, c.status, c.opens_at AS "opensAt", c.closes_at AS "closesAt",
              (SELECT COUNT(*)::int FROM photos p WHERE p.gallery_id = c.gallery_id) AS "photoCount"
         FROM contests c
        WHERE c.status = ANY($1::text[])
        ORDER BY c.sort_order, c.id DESC
        LIMIT $2`,
      [statuses, P.nombre || 3]
    );
    return { ...data, contests: rows };
  }
  if (m.type === 'billets') {
    const { rows } = await query(
      `SELECT p.id, p.title, p.body, p.published_at AS "publishedAt", u.display_name AS author
         FROM posts p JOIN users u ON u.id = p.author_id
        WHERE p.published
        ORDER BY p.published_at DESC NULLS LAST, p.id DESC
        LIMIT $1`,
      [P.nombre || 3]
    );
    return { ...data, posts: rows };
  }
  if (m.type === 'billet') {
    const { rows } = await query(
      `SELECT p.id, p.title, p.body, p.published_at AS "publishedAt", u.display_name AS author
         FROM posts p JOIN users u ON u.id = p.author_id
        WHERE p.published AND ($1::int IS NULL OR p.id = $1)
        ORDER BY p.published_at DESC NULLS LAST, p.id DESC
        LIMIT 1`,
      [P.postId ?? null]
    );
    return { ...data, post: rows[0] || null };
  }
  if (m.type === 'resultats') {
    // Classement d'un concours clos : le dernier, ou celui choisi. Les notes sont publiées à la clôture.
    const { rows: found } = await query(
      `SELECT id, title FROM contests
        WHERE status = 'clos' AND ($1::int IS NULL OR id = $1)
        ORDER BY id DESC LIMIT 1`,
      [P.concoursId ?? null]
    );
    const contest = found[0];
    if (!contest) return { ...data, contest: null, ranking: [] };
    const { rows } = await query(
      `SELECT p.id, p.title, u.display_name AS author, ROUND(AVG(s.value), 1)::float AS average
         FROM scores s
         JOIN photos p ON p.id = s.photo_id
         JOIN users u ON u.id = p.owner_id
        WHERE s.contest_id = $1 AND s.scorer_kind = $2
        GROUP BY p.id, u.display_name
        ORDER BY average DESC, p.id
        LIMIT $3`,
      [contest.id, 'jury', P.nombre || 3]
    );
    return {
      ...data,
      contest: { id: contest.id, title: contest.title },
      classement: 'jury',
      ranking: rows.map((r, i) => ({ rank: i + 1, ...r, thumbUrl: `/api/photos/${r.id}/thumb` })),
    };
  }
  return data;
}

// GET /api/home : bannière, grille et modules activés, avec leurs données (public)
router.get('/', attachUser, async (req, res) => {
  const hero = await loadHero();
  hero.image = await heroImage(hero, req.user);
  const grid = await loadGrid();
  const modules = (await loadModules()).filter(m => m.enabled);
  const out = [];
  for (const m of modules) {
    out.push({ id: m.id, type: m.type, x: m.x, y: m.y, w: m.w, h: m.h, params: m.params, data: await moduleData(m, req.user) });
  }
  res.json({ hero, grid, modules: out });
});

// PUT /api/home/hero  { titre, sousTitre, logo, fond?, galerieId?, photoId?, hauteur?, align?, position?,
//                       voile?, slash?, decoupe?, effet?, boutons?, afficher? }
router.put('/hero', requireAuth, requirePermission('settings:manage'), async (req, res) => {
  let hero;
  try {
    hero = checkHero(req.body, await loadHero());
  } catch (err) {
    if (err instanceof ParamError) return bad(res, err.message);
    throw err;
  }
  await query(
    `INSERT INTO settings (key, value) VALUES ('home_hero', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(hero)]
  );
  res.json({ ok: true });
});

// ---------- Administration (settings:manage) ----------

// GET /api/home/manage : réglages bruts, plus les galeries (pour choisir une source de photos)
router.get('/manage', requireAuth, requirePermission('settings:manage'), async (req, res) => {
  const { rows: galleries } = await query(
    `SELECT g.id, g.title, g.visibility,
            (SELECT COALESCE(array_agg(t.id ORDER BY t.created_at), '{}')
               FROM (SELECT p.id, p.created_at FROM photos p
                      WHERE p.gallery_id = g.id AND p.thumb_path IS NOT NULL
                      ORDER BY p.created_at LIMIT 60) t) AS "photoIds"
       FROM galleries g WHERE g.kind = 'classique'
      ORDER BY g.sort_order, g.created_at DESC`
  );
  res.json({ hero: await loadHero(), grid: await loadGrid(), modules: await loadModules(), types: TYPES, galleries });
});

// PUT /api/home/grid  { columns, rowHeight, gap?, largeur? }
router.put('/grid', requireAuth, requirePermission('settings:manage'), async (req, res) => {
  const current = await loadGrid();
  const { columns, rowHeight } = req.body || {};
  const gap = req.body && req.body.gap !== undefined ? req.body.gap : current.gap;
  const largeur = req.body && req.body.largeur !== undefined ? req.body.largeur : current.largeur;
  if (!isInt(columns, 1, 24)) return bad(res, 'colonnes_invalides');
  if (!isInt(rowHeight, 40, 200)) return bad(res, 'hauteur_invalide');
  if (!isInt(gap, 0, 48)) return bad(res, 'espacement_invalide');
  if (!['etroite', 'normale', 'large', 'pleine'].includes(largeur)) return bad(res, 'largeur_invalide');
  const error = layoutError(await loadModules(), columns);
  if (error) return bad(res, error === 'hors_grille' ? 'grille_trop_etroite' : error);
  await query(
    `INSERT INTO settings (key, value) VALUES ('home_grid', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify({ columns, rowHeight, gap, largeur })]
  );
  res.json({ ok: true });
});

// Lit et valide les champs de position d'un module (pour la création et la modification)
function readPosition(body, current) {
  const pick = (key) => (body[key] !== undefined ? body[key] : current[key]);
  const pos = { x: pick('x'), y: pick('y'), w: pick('w'), h: pick('h') };
  if (!isInt(pos.x, 0, 23) || !isInt(pos.y, 0, MAX_ROWS - 1)) return { error: 'position_invalide' };
  if (!isInt(pos.w, 1, 24) || !isInt(pos.h, 1, MAX_ROWS)) return { error: 'taille_invalide' };
  return { pos };
}

// POST /api/home/modules  { type, enabled?, x, y, w, h, params? }
router.post('/modules', requireAuth, requirePermission('settings:manage'), async (req, res) => {
  const body = req.body || {};
  if (!TYPES.includes(body.type)) return bad(res, 'type_inconnu');
  const { pos, error: posError } = readPosition(body, { x: 0, y: 0, w: 4, h: 4 });
  if (posError) return bad(res, posError);
  const { params, error: paramError } = checkParams(body.type, body.params);
  if (paramError) return bad(res, paramError);
  const enabled = body.enabled === undefined ? true : body.enabled;
  if (typeof enabled !== 'boolean') return bad(res, 'activation_invalide');

  const grid = await loadGrid();
  const modules = await loadModules();
  const error = layoutError([...modules, { ...pos, enabled }], grid.columns);
  if (error) return bad(res, error);

  const { rows } = await query(
    `INSERT INTO home_modules (type, enabled, x, y, w, h, params)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [body.type, enabled, pos.x, pos.y, pos.w, pos.h, JSON.stringify(params)]
  );
  res.status(201).json({ id: rows[0].id });
});

// PATCH /api/home/modules/:id  { enabled?, x?, y?, w?, h?, params? }
router.patch('/modules/:id', requireAuth, requirePermission('settings:manage'), async (req, res) => {
  const id = Number(req.params.id);
  const modules = await loadModules();
  const current = modules.find(m => m.id === id);
  if (!current) return res.status(404).json({ error: 'introuvable' });

  const body = req.body || {};
  const { pos, error: posError } = readPosition(body, current);
  if (posError) return bad(res, posError);
  const enabled = body.enabled === undefined ? current.enabled : body.enabled;
  if (typeof enabled !== 'boolean') return bad(res, 'activation_invalide');
  const { params, error: paramError } = checkParams(current.type, body.params !== undefined ? body.params : current.params);
  if (paramError) return bad(res, paramError);

  const grid = await loadGrid();
  const others = modules.filter(m => m.id !== id);
  const error = layoutError([...others, { ...pos, enabled, id }], grid.columns);
  if (error) return bad(res, error);

  await query(
    'UPDATE home_modules SET enabled = $1, x = $2, y = $3, w = $4, h = $5, params = $6 WHERE id = $7',
    [enabled, pos.x, pos.y, pos.w, pos.h, JSON.stringify(params), id]
  );
  res.json({ ok: true });
});

// PUT /api/home/layout  { modules: [{ id, x, y, w, h, enabled? }] } : place et active plusieurs modules d'un coup
// (glisser-déposer dans l'aperçu). Tout est vérifié avant d'écrire quoi que ce soit.
router.put('/layout', requireAuth, requirePermission('settings:manage'), async (req, res) => {
  const list = req.body && req.body.modules;
  if (!Array.isArray(list) || !list.length) return bad(res, 'disposition_invalide');
  const modules = await loadModules();
  const next = modules.map(m => ({ ...m }));
  for (const item of list) {
    const m = next.find(x => x.id === (item && item.id));
    if (!m) return bad(res, 'module_inconnu');
    const { pos, error } = readPosition(item, m);
    if (error) return bad(res, error);
    if (item.enabled !== undefined && typeof item.enabled !== 'boolean') return bad(res, 'activation_invalide');
    Object.assign(m, pos, item.enabled !== undefined ? { enabled: item.enabled } : {});
  }
  const grid = await loadGrid();
  const error = layoutError(next, grid.columns);
  if (error) return bad(res, error);
  for (const m of next) {
    await query('UPDATE home_modules SET enabled = $1, x = $2, y = $3, w = $4, h = $5 WHERE id = $6',
      [m.enabled, m.x, m.y, m.w, m.h, m.id]);
  }
  res.json({ ok: true });
});

// DELETE /api/home/modules/:id
router.delete('/modules/:id', requireAuth, requirePermission('settings:manage'), async (req, res) => {
  await query('DELETE FROM home_modules WHERE id = $1', [Number(req.params.id)]);
  res.json({ ok: true });
});

// ---------- Évènements (post:manage) ----------

function readEvent(body) {
  const { title, startsAt, endsAt, location } = body || {};
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) return { error: 'titre_invalide' };
  if (typeof startsAt !== 'string' || Number.isNaN(Date.parse(startsAt))) return { error: 'date_invalide' };
  if (endsAt && (typeof endsAt !== 'string' || Number.isNaN(Date.parse(endsAt)) || Date.parse(endsAt) < Date.parse(startsAt))) {
    return { error: 'fin_invalide' };
  }
  if (location !== undefined && location !== null && (typeof location !== 'string' || location.length > 120)) {
    return { error: 'lieu_invalide' };
  }
  return { event: { title: title.trim(), startsAt, endsAt: endsAt || null, location: location || null } };
}

// GET /api/home/events : tous les évènements, du plus récent au plus ancien
router.get('/events', requireAuth, requirePermission('post:manage'), async (req, res) => {
  const { rows } = await query(
    `SELECT id, title, starts_at AS "startsAt", ends_at AS "endsAt", location
       FROM events ORDER BY starts_at DESC LIMIT 500`
  );
  res.json({ events: rows });
});

// POST /api/home/events  { title, startsAt, endsAt?, location? }
router.post('/events', requireAuth, requirePermission('post:manage'), async (req, res) => {
  const { event, error } = readEvent(req.body);
  if (error) return bad(res, error);
  const { rows } = await query(
    `INSERT INTO events (title, starts_at, ends_at, location, created_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [event.title, event.startsAt, event.endsAt, event.location, req.user.id]
  );
  res.status(201).json({ id: rows[0].id });
});

// PATCH /api/home/events/:id  (mêmes champs que la création)
router.patch('/events/:id', requireAuth, requirePermission('post:manage'), async (req, res) => {
  const { event, error } = readEvent(req.body);
  if (error) return bad(res, error);
  const { rowCount } = await query(
    `UPDATE events SET title = $1, starts_at = $2, ends_at = $3, location = $4 WHERE id = $5`,
    [event.title, event.startsAt, event.endsAt, event.location, Number(req.params.id)]
  );
  if (!rowCount) return res.status(404).json({ error: 'introuvable' });
  res.json({ ok: true });
});

// DELETE /api/home/events/:id
router.delete('/events/:id', requireAuth, requirePermission('post:manage'), async (req, res) => {
  await query('DELETE FROM events WHERE id = $1', [Number(req.params.id)]);
  res.json({ ok: true });
});

module.exports = router;
