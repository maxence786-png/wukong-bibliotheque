# Wukong — Bibliothèque technique (V4.5)

## Structure
Tous les fichiers sont à la racine : `index.html`, `styles.css`, `app.js`, `sw.js`, `manifest.webmanifest`, `icon.svg`, `supabase-schema.sql` et `README.md`.

## Fonctionnalités V4.5
- Fiches techniques, médias locaux, favoris, catégories, filtres et recherche.
- Modification d'une fiche existante en conservant ses médias.
- Alerte avant création d'une fiche portant le même nom dans la même catégorie.
- Recherche élargie aux étapes, grades et sources.
- Analyse locale améliorée des textes collés : nom, description, étapes, objectifs, points clés, erreurs/corrections, matériel et références si les libellés sont présents. Les informations complémentaires sont signalées ; aucune donnée absente n'est inventée. Ce n'est pas une IA connectée.
- Recherche dans le catalogue initial des extraits documentaires.
- Import local de PDF, consultation, export JSON et import prudent qui ignore les doublons au lieu d'écraser les fiches existantes.
- Stockage IndexedDB, PWA et cache hors ligne de l'interface.

## Limites
- Les extraits fédéraux intégrés constituent un catalogue initial limité, pas une extraction exhaustive des documents fédéraux.
- Pas encore d'OCR des PDF scannés, d'extraction exhaustive PDF, de rapprochement sémantique ou de synchronisation entre instructeurs.
- L'analyse de texte repose sur des règles locales, pas sur une IA.
- Fiches, médias et PDF restent dans le navigateur de chaque appareil.
- Le schéma SQL est préparatoire et non connecté à l'application.
- Ne pas publier de documents fédéraux protégés ni de clés secrètes dans le dépôt. Faire des sauvegardes JSON régulières.

## Publication
GitHub Pages : branche `main`, dossier `/(root)`. Le service worker V4.5 renouvelle le cache hors ligne.
