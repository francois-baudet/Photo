-- 022 : nouveaux types de modules d'accueil (photo à la une, galeries, chiffres clés, concours en cours,
-- appel à l'action, titre de section, présentation, vidéo, carte, contact, compte à rebours, FAQ,
-- séparateur, photographes, coups de cœur, activité récente).
-- Ne modifie aucune donnée : seule la liste des types autorisés s'élargit (les anciens restent valides).
ALTER TABLE home_modules DROP CONSTRAINT IF EXISTS home_modules_type_check;
ALTER TABLE home_modules ADD CONSTRAINT home_modules_type_check
  CHECK (type IN (
    'calendrier', 'carrousel', 'billet', 'billets', 'texte', 'liens', 'resultats',
    'photo', 'galeries', 'chiffres', 'concours', 'bouton', 'titre',
    'presentation', 'video', 'carte', 'contact', 'compte', 'faq', 'separateur',
    'photographes', 'coups_de_coeur', 'activite'
  ));
