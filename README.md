# Wukong — Bibliothèque technique (V6.0)

## Nouveautés V6
- Import groupé de vidéos, PDF associés et fiches descriptives texte.
- Association automatique vidéo/PDF/texte par nom de fichier, avec vérification visuelle avant import.
- Conservation locale des fichiers originaux séparément dans la fiche.
- Préparation d'un appel à un service Muse sécurisé : envoi vidéo + PDF + texte, consigne d'extraction martiale en français, réception de champs structurés.
- Conservation du résultat brut Muse, du niveau de confiance, des incertitudes et des repères temporels retournés par le service.
- Les champs générés restent à vérifier par l'instructeur ; les noms chinois et pinyin ne doivent pas être inventés.
- Les anciens imports texte et la bibliothèque existante sont conservés.

## Connexion Muse : état réel
L'interface V6 sait appeler un endpoint HTTPS externe configuré dans l'importeur. **Le proxy serveur Meta n'est pas encore déployé ni relié à un compte Meta dans ce dépôt.** Sans endpoint compatible, l'analyse Muse ne fonctionnera pas ; l'import et la conservation locale des vidéos/PDF restent utilisables.
Le service doit accepter une requête HTTP POST multipart/form-data avec les champs `video`, `pdf` (facultatif), `descriptor` (facultatif), `task`, `language`, `instructions`. Il doit retourner un JSON structuré, directement ou dans `technique` / `structured`.
Ne jamais mettre une clé Meta dans le JavaScript, dans GitHub Pages ou dans le champ d'adresse du service. Le secret doit rester dans les variables d'environnement du backend.
Voir `MUSE-BACKEND.md` pour le contrat technique et les étapes restantes.

## Limites à connaître
- Le navigateur ne télécharge pas automatiquement les Reels Instagram à partir d'une URL. Il faut fournir un MP4 que l'utilisateur est autorisé à conserver.
- Le service Muse n'est pas encore déployé : l'analyse IA réelle nécessite un backend sécurisé et une clé API Meta.
- Les PDF et vidéos sont conservés dans IndexedDB sur cet appareil ; les gros lots peuvent atteindre les limites du navigateur. Faire des lots raisonnables et exporter des sauvegardes.
- L'import ne synchronise pas les médias entre instructeurs.
- L'analyse IA doit être vérifiée par un instructeur avant diffusion.

## Déploiement
Publier les fichiers à la racine du dépôt GitHub Pages `maxence786-png/wukong-bibliotheque`. Après publication, fermer puis rouvrir l'application ou actualiser la PWA pour charger la version 6.
