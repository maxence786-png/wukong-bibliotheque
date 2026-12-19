# Wukong — Bibliothèque technique (V7.0)

## Nouveautés V7
- Relecture individuelle de chaque vidéo avant import : nom, catégorie, description et étapes modifiables.
- Champ de lien source Instagram / YouTube conservé dans la fiche.
- Les éléments importés sont marqués comme terminés dans le lot et ne sont pas retraités lors d'un nouvel appui.
- Les doublons sont ignorés ; les erreurs d'enregistrement restent identifiables et peuvent être retentées sans reprendre les éléments réussis.
- Les résultats Muse peuvent être relus et corrigés avant validation dans la bibliothèque.
- Conservation des vidéos, PDF et fiches descriptives locales dans la fiche.

## Fonctionnement et limites
- Les associations vidéo/PDF/texte reposent sur les noms de fichiers : elles doivent être vérifiées.
- La progression du lot est conservée pendant la session courante. Si l'application est fermée ou actualisée, il faut sélectionner de nouveau les fichiers et préparer le lot.
- L'analyse Muse réelle exige toujours un endpoint serveur sécurisé et une clé Meta configurée côté serveur. Le dépôt GitHub Pages ne contient pas de clé et ne fournit pas ce backend.
- Les vidéos/Reels Instagram ne sont pas téléchargés automatiquement. Fournir un MP4 que l'association est autorisée à conserver.
- Les fichiers restent dans IndexedDB sur cet appareil. La synchronisation entre instructeurs n'est pas activée. Faire des lots raisonnables et des sauvegardes régulières.
- Les champs générés par IA doivent être vérifiés par un instructeur. Aucun nom chinois ni pinyin ne doit être inventé.

## Publication
Déployer les fichiers à la racine du dépôt GitHub Pages `maxence786-png/wukong-bibliotheque`. Après publication, fermer puis rouvrir l'application installée ou actualiser la PWA.
