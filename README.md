# Wukong — Bibliothèque technique (V2)

PWA française pour documenter les techniques de l'école Wukong.

## Fonctionnalités V2
- Accueil visuel avec les 12 familles techniques.
- Fiches techniques, médias locaux, favoris, recherche et filtres.
- Pré-remplissage depuis un texte copié-collé : repérage local des libellés, lignes et listes. Ce mécanisme n'est pas une IA et chaque champ doit être vérifié.
- Catalogue documentaire de départ : FFKDA CSDGE technique 2026-2027, FFAEMC Règlement spécifique Kungfu (septembre 2025), FFAEMC Règlement spécifique Wushu sportif Taolu (novembre 2022).
- Huit extraits de référentiels avec fédération, grade et page imprimée, proposés comme brouillons de fiches à valider.
- Import manuel des PDF sur l'appareil, consultation locale, rattachement des fiches à un document et à une page.
- Sauvegarde JSON des fiches, médias et documents importés.
- Stockage IndexedDB, PWA et cache hors ligne de l'interface.

## Installation / publication
Déployer le contenu de ce dossier à la racine du dépôt GitHub Pages (`main` / `/(root)`). Ne téléverser ni le ZIP ni le dossier parent.

## Important
- Les PDF fédéraux ne sont pas inclus dans ce dépôt. Le catalogue référence les documents mais chaque instructeur doit importer localement le PDF dont il dispose. Ne republiez pas de documents fédéraux sans autorisation.
- Le pré-remplissage de texte est une aide locale par règles de repérage, pas une analyse IA. Il ne traduit pas le chinois et n'invente pas les informations absentes.
- Les fiches, médias et PDF restent dans le navigateur/appareil courant. Pas encore de comptes, synchronisation entre instructeurs, synchronisation cloud des vidéos ou service IA distant.
- Faire des sauvegardes JSON régulières. Le stockage du navigateur peut être limité ou supprimé par le système.
- Ne jamais placer de clé secrète ou clé `service_role` dans le dépôt GitHub ou le code du navigateur.
