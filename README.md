# Wukong — Bibliothèque technique (V3.0)

Application web progressive (PWA) en français pour documenter les techniques de l'école Wukong.

## Structure simplifiée

Tous les fichiers nécessaires au fonctionnement sont à la racine du dépôt :
- `index.html` : structure de l'application.
- `styles.css` : interface et affichage responsive.
- `app.js` : fonctionnalités et stockage local.
- `sw.js` : cache et fonctionnement hors ligne.
- `manifest.webmanifest` : installation sur téléphone.
- `icon.svg` : icône de l'application.
- `supabase-schema.sql` : schéma de préparation pour une future base collaborative.

Aucun sous-dossier n'est nécessaire. Cette organisation facilite les modifications directes des fichiers depuis GitHub.

## Fonctionnalités présentes

- Accueil avec 12 familles techniques.
- Fiches techniques, médias locaux, favoris, recherche et filtres.
- Pré-remplissage à partir d'un texte collé par règles locales. Ce n'est pas une IA connectée ; les champs doivent être vérifiés.
- Catalogue de documents fédéraux et extraits de référence proposés comme brouillons.
- Import local de PDF et consultation sur l'appareil.
- Sauvegarde et restauration JSON des fiches, médias et documents.
- Stockage IndexedDB, installation PWA et cache hors ligne de l'interface.

## Publication GitHub Pages

Le dépôt doit publier la branche `main`, dossier racine `/(root)`. Après chaque mise à jour, le service worker V3 supprime les anciens caches de l'application afin de limiter les problèmes de version obsolète.

## Données et limites actuelles

- Les fiches, médias et PDF restent dans le navigateur de chaque appareil. Ils ne sont pas encore synchronisés entre instructeurs.
- Les PDF fédéraux ne sont pas inclus dans le dépôt. Chaque instructeur importe localement les documents dont il dispose. Ne republiez pas de documents protégés sans autorisation.
- Le pré-remplissage est une aide locale par règles de repérage, pas une analyse IA. Il ne traduit pas le chinois et ne doit pas inventer les informations absentes.
- Les PDF scannés ne bénéficient pas encore d'un OCR intégré.
- Une sauvegarde JSON régulière est recommandée : le navigateur peut limiter ou supprimer le stockage local.
- Le schéma SQL est préparatoire et n'est pas connecté à l'application. Les politiques d'écriture, les invitations et les droits devront être sécurisés et testés avant toute mise en service collaborative.
- Ne jamais placer de clé secrète ou de clé `service_role` dans le dépôt GitHub ou le code du navigateur.

## Évolutions prévues

1. Extraction documentaire exhaustive avec pages, fédération, discipline et niveau.
2. Détection et rapprochement des doublons entre documents et fiches.
3. OCR pour les PDF scannés.
4. Analyse IA sécurisée côté serveur.
5. Comptes instructeurs, droits et synchronisation des fiches.
6. Synchronisation sélective des médias et gestion du stockage.
