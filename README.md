# Wukong — Bibliothèque technique (V7.2)

## Préremplissage automatique des fiches
- Les descriptifs TXT, MD, JSON, CSV, SRT et VTT sont analysés localement lors de la préparation du lot.
- Les champs détectés (nom, catégorie, description, étapes, objectifs, points techniques, erreurs, matériel, chinois et pinyin lorsqu'ils sont explicitement présents) sont préremplis avant validation.
- Le PDF associé est conservé avec la vidéo. Son extraction complète et l'analyse visuelle de la vidéo nécessitent le service Muse sécurisé : le bouton d'analyse envoie la vidéo, le PDF et le descriptif au backend configuré.
- Aucune traduction ou donnée chinoise absente n'est inventée.

## Import massif
- Sélection multiple de vidéos, PDF et fiches texte, y compris via sélection de dossier.
- Association uniquement par nom exact après retrait de l'extension ; plus aucun rapprochement approximatif.
- Priorité au chemin relatif exact lors d'un import de dossier ; sinon le nom exact doit être unique.
- Les associations ambiguës sont signalées et bloquent la ligne concernée.
- Enregistrement séquentiel avec progression, compteur d'erreurs et possibilité de retenter les éléments non importés pendant la session.
- Détection du même fichier vidéo par nom, taille et date de modification.

Exemple : `Cle_bras_01.mp4` ↔ `Cle_bras_01.pdf`.

## Conseils pour environ 1 000 vidéos
- Procéder par lots de 50 à 100 vidéos.
- Garder l'application ouverte pendant la préparation et l'enregistrement.
- Vérifier les associations ambiguës ou sans PDF.
- Exporter une sauvegarde après chaque lot réussi.
- Les fichiers restent dans IndexedDB sur cet appareil. La capacité dépend du navigateur, du téléphone et de l'espace libre ; 1 000 vidéos peuvent dépasser le stockage disponible.
- La progression reste en mémoire pendant la session : après fermeture ou actualisation, sélectionner de nouveau les fichiers et préparer le lot.

## Limites
- Muse exige un endpoint serveur sécurisé et une clé Meta côté serveur.
- Les vidéos Instagram ne sont pas téléchargées automatiquement.
- La synchronisation entre instructeurs n'est pas activée.

Publication : dépôt GitHub Pages `maxence786-png/wukong-bibliotheque`.
