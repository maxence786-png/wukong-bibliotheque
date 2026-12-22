# Backend Muse Spark — Wukong V7.3

Le fichier muse-worker.js est un Cloudflare Worker qui reçoit un MP4, son PDF optionnel et son descriptif, les transmet à Meta Model API, demande une fiche martiale structurée, puis supprime les fichiers temporaires Meta après la réponse.

Modèle : muse-spark-1.3. Documentation officielle : https://dev.meta.ai/docs/muse-spark ; https://dev.meta.ai/docs/media-understanding ; https://dev.meta.ai/docs/file-handling.

## Déploiement requis
GitHub Pages ne déploie pas le Worker. Créer un Worker Cloudflare et y coller muse-worker.js. Ajouter dans les secrets du Worker :
- META_API_KEY : clé Meta Model API.
- MUSE_ACCESS_TOKEN : code privé choisi pour protéger l'accès au Worker.
- APP_ORIGIN : variable texte facultative, par défaut https://maxence786-png.github.io.

Dans l'application, renseigner l'URL HTTPS du Worker et le même MUSE_ACCESS_TOKEN dans « Code d’accès ». La clé META_API_KEY ne doit jamais être publiée dans GitHub ou dans l'application.

## Limites
- Limite volontaire du Worker : 90 Mo par MP4/PDF.
- L'application analyse les éléments un par un, pas 100 en parallèle.
- Meta Files API accepte des fichiers jusqu'à 1 GiB ; les PDF sont traités sur les 100 premières pages texte et 50 premières pages images.
- Les fichiers temporaires sont supprimés après analyse ; l'original reste dans la bibliothèque locale après import.
- Les appels API sont payants. Tester un seul clip avant un gros lot.
- Vérifier les fiches IA avant toute utilisation pédagogique.
- Le code partagé protège simplement le Worker ; il ne remplace pas une authentification multi-utilisateur.

Le client V7.3 et le code du Worker sont dans GitHub. Le Worker doit encore être déployé et configuré avec les secrets pour que l'analyse réelle fonctionne.
