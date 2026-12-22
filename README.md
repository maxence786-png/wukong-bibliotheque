# Wukong — Bibliothèque technique (V7.4)

## Deux moteurs d'analyse IA
- Choix entre Gemini, Muse de Meta, ou comparaison des deux moteurs.
- Les clés API sont saisies dans l'application et conservées dans le stockage local du navigateur ; elles ne sont jamais intégrées au dépôt GitHub.
- Analyse directe depuis le navigateur : aucun Worker ou hébergeur intermédiaire n'est requis.
- Les fichiers vidéo et PDF sont envoyés au fournisseur sélectionné pour l'analyse ; les copies temporaires sont supprimées via l'API lorsque cela est possible.
- En mode comparaison, Gemini sert de préremplissage principal ; un panneau affiche les deux réponses côte à côte avant import et les résultats sont conservés dans la fiche importée.
- Les champs restent à vérifier par l'instructeur avant validation.

## Limites et sécurité
- Cette architecture sans serveur est adaptée à un prototype personnel, pas à une application publique multi-utilisateurs : les clés API côté navigateur sont exposées à l'utilisateur du navigateur et peuvent être récupérées. Ne pas partager les clés ; définir des quotas et surveiller les coûts.
- Les fichiers sont transmis directement à Google ou Meta. Le stockage de la bibliothèque reste local dans IndexedDB.
- Gemini utilise le modèle gemini-3.8-flash et son API Files/GenerateContent. Muse utilise muse-spark-1.3, Files API et Responses API. Les formats et quotas dépendent des fournisseurs.
- Muse nécessite des vidéos MP4 pour cette intégration. Les limites de taille, de durée, les quotas, la disponibilité CORS et la facturation doivent être validés en test réel.
- Les clés et résultats ne sont pas inclus dans le code source public. Les clés enregistrées dans localStorage restent toutefois accessibles au code exécuté dans la même origine.
- L'import de lots reste séquentiel ; commencer par 5 à 10 vidéos de test, puis augmenter progressivement. Ne pas lancer 1 000 analyses d'un coup.

## Stockage local
- Vidéos et PDF originaux conservés localement dans IndexedDB.
- Exporter régulièrement une sauvegarde JSON et vérifier l'espace disponible sur l'appareil.