# Connexion sécurisée à Muse Spark — contrat V6

## État
L'application V6 inclut le client d'appel, mais **aucun proxy Meta n'est déployé par ce commit**. Le champ « Adresse du service sécurisé Muse » attend l'URL HTTPS d'un backend contrôlé par l'association.

## Contrat HTTP attendu
- Méthode : POST
- Content-Type : multipart/form-data (le navigateur le définit)
- Champs :
  - `video` : fichier vidéo original (requis)
  - `pdf` : document PDF associé (facultatif)
  - `descriptor` : fichier texte Muse (facultatif)
  - `task`, `language`, `instructions` : consigne d'analyse.
- Réponse : JSON, soit directement un objet technique, soit `{ "technique": { ... } }` ou `{ "structured": { ... } }`.

## Champs JSON recommandés
`name, category, difficulty, description, steps, objectives, technicalCues, commonMistakes, equipment, chinese, pinyin, confidence, uncertainties, timestamps, sourceNotes`.

Le backend doit séparer explicitement :
1. observations visuelles de la vidéo ;
2. informations extraites du PDF ;
3. hypothèses / éléments non vérifiables.

Ne jamais compléter un nom chinois ou un pinyin par supposition. Les informations inconnues doivent rester vides et être listées dans `uncertainties`.

## Sécurité et prochaine étape
1. Créer un backend (par exemple une fonction serveur Supabase Edge ou Cloudflare Worker).
2. Définir la clé Meta dans les secrets serveur, jamais dans le dépôt GitHub ou dans l'application.
3. Vérifier les types MIME, la taille maximale, l'authentification, les quotas et les limites de coût.
4. Appeler l'API Meta Files pour téléverser le MP4 et le PDF, puis l'API Responses en utilisant les identifiants de fichiers renvoyés.
5. Retourner à l'application le JSON structuré conforme au contrat ci-dessus.
6. Tester avec une vidéo d'exemple et son PDF avant les lots de 200–300 éléments.

Le proxy devra utiliser uniquement la documentation Meta officielle et respecter les limites de taille, de conservation et de traitement indiquées par Meta. Les fichiers envoyés à Meta peuvent quitter l'appareil : obtenir l'accord nécessaire avant tout envoi.
