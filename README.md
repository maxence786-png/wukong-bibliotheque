## V10.164 — diagnostic complet des morceaux IndexedDB

Le diagnostic V10.163 est renforcé : il compare les références de médias aux morceaux réellement stockés, relève les groupes de morceaux présents sans référence dans le lot, les références incompatibles vers un même stockage et les métadonnées impossibles à vérifier. Les nombres de morceaux et d’octets réellement retrouvés sont conservés même en cas d’intégrité incomplète. Le scan reste strictement en lecture seule et n’exporte aucun Blob ni contenu média.

## V10.163 — contrôle d’intégrité des médias d’un ancien lot\n\nAjout d’un diagnostic en lecture seule accessible depuis le Centre de maintenance pour les files actives sans bilan historique. Il vérifie les morceaux IndexedDB de chaque vidéo, PDF et descriptif conservé, compare les noms de base vidéo/PDF, distingue les PDF isolés et signale les tâches sans identifiants source. L’export ne contient aucun média, contenu PDF/vidéo ni clé API et ne modifie aucune donnée. Il permet de décider si une reconstruction prudente du manifeste est techniquement envisageable avant toute réanalyse Gemini.\n\n## V10.162 — détection fiable des quotas Gemini\n\nCorrection d’un échappement excessif dans la détection des erreurs de quota : un HTTP 429 est désormais reconnu même lorsque le message du serveur ne contient ni « quota » ni `RESOURCE_EXHAUSTED`. Le détecteur est isolé et testé sur HTTP 429 seul, messages de quota, `RESOURCE_EXHAUSTED` et erreurs réseau ordinaires. La pause s’applique uniquement aux erreurs de quota ; les erreurs réseau restent distinctes.\n\n## V10.161 — arrêt automatique en cas de quota Gemini

Les réponses HTTP 429 ne sont plus retentées quatre fois à quelques secondes d’intervalle : le quota n’est pas une panne réseau temporaire. Dès qu’une tâche rencontre un quota ou `RESOURCE_EXHAUSTED`, son erreur est conservée et la file Gemini se met automatiquement en pause. Les PDF suivants ne sont pas envoyés, ce qui évite de multiplier les requêtes inutiles et les erreurs. La reprise reste manuelle, après le délai indiqué par Google. Aucun média ni résultat déjà enregistré n’est supprimé.

## V10.159 — intégrité des identifiants source

Le contrôle de cohérence des lots vérifie désormais que chaque ligne du manifeste possède un identifiant source non vide et unique. Un manifeste qui répète un identifiant ou qui comporte une source sans identifiant est refusé avant la réanalyse Gemini, même si les nombres de lignes et de tâches semblent correspondre. Cette vérification protège notamment contre les reconstructions de bilan dont les compteurs seraient exacts mais la provenance ambiguë.

## V10.158 — diagnostic des erreurs Gemini

L’export structurel par lot inclut désormais les messages d’erreur Gemini, d’import et de lecture PDF, tronqués et expurgés des formats courants de clés API et jetons Bearer. Il calcule aussi le nombre d’erreurs Gemini et le nombre d’erreurs compatibles avec un quota/rate limit (HTTP 429, RESOURCE_EXHAUSTED, etc.). Aucune clé API ni aucun contenu média n’est ajouté au rapport. Cela permet de distinguer les problèmes de quota des incohérences de tâches sans déclencher d’analyse.

## V10.157 — classification ZIP exclusive des sources

La préparation classe désormais chaque source une seule fois. L’extension de fichier est prioritaire sur le type MIME lorsqu’ils se contredisent, puis le type MIME sert de solution de repli. Cela empêche qu’un fichier mal étiqueté soit compté simultanément comme vidéo et PDF et génère deux tâches pour une seule source. Aucun traitement automatique ne supprime ou ne fusionne les fichiers ; les sources sont conservées et préparées selon leur catégorie retenue. Des tests couvrent les conflits d’extension et de type MIME.

## V10.156 — diagnostic ciblé des lots ZIP

Ajout d’un export JSON structurel par lot, accessible depuis le centre de maintenance pour les files actives sans bilan historique. Le rapport détaille les tâches, les identifiants de sources, les associations vidéo/PDF/descriptifs, les empreintes disponibles, les répétitions et les écarts entre compteurs annoncés et observés. Il n’embarque aucun octet ni contenu de média, n’expose aucune clé API et ne modifie ni ne supprime aucune donnée. Les chevauchements sont signalés sans déduplication automatique.

## V10.155 — récupération prudente des bilans de files actives
- Le centre de maintenance détecte les files actives dont le bilan historique est absent.
- Reconstruction uniquement si chaque tâche possède ses identifiants sources, si les compteurs d’origine concordent et si les sources distinctes correspondent exactement au nombre extrait.
- Les sources reconstruites sont explicitement marquées « à identifier » : aucun nom, type, taille ni rôle de fichier n’est inventé.
- Tout écart de tâches (ex. 378 conservées pour 377 annoncées) bloque la reconstruction. Aucun média n’est supprimé et Gemini n’est pas relancé.
- Le bilan est marqué comme reconstruit depuis les marqueurs locaux et exige un nouveau précontrôle.

## V10.154 — réconciliation obligatoire avant réanalyse
- Le précontrôle Gemini compare maintenant le manifeste, les résultats et toutes les tâches conservées du lot.
- Il exige un seul identifiant de lot, un bilan historique disponible et une sauvegarde réussie.
- Les identifiants sont comparés en ensembles uniques : une 378e tâche non reliée à un manifeste de 377 bloque la réanalyse.
- Les tâches déjà intégrées sont prises en compte via les résultats du bilan ; elles ne sont pas réimportées.
- En cas d’écart, le panneau affiche le nombre attendu, le nombre observé et les contrôles en échec. Aucun envoi Gemini ne démarre.
- Le lot ne peut être relancé qu’après concordance des compteurs, intégrité des PDF, disponibilité du stockage et clé Gemini.

## V10.153 — récupération vérifiée et relance des lots ZIP
- Le diagnostic recherche désormais le bilan d’un lot dans l’historique complet, pas seulement dans le dernier bilan affiché.
- Les lots interrompus dont le manifeste et les associations sont complets disposent d’une action « Contrôler et récupérer ce lot ».
- Avant activation, chaque source vidéo/PDF/descriptif référencée est relue depuis IndexedDB ; les tailles et les PDF sont validés.
- Les tâches sont réactivées en une transaction groupée. Une file concurrente d’un autre lot bloque l’opération ; aucun lot n’est mélangé.
- Une anomalie, une source absente, un bilan manquant ou une écriture impossible laisse le lot en quarantaine sans supprimer les médias.
- Après récupération, la file est prête pour le contrôle préalable Gemini existant ; l’analyse ne démarre qu’après action explicite.
- Aucun test réel Android n’est revendiqué. Le lot historique de 377 fichiers reste à valider sur l’appareil.

## V10.152 — diagnostic groupé des lots ZIP interrompus
- Le centre de maintenance regroupe les préparations ZIP interrompues par identifiant de lot.
- Il compare le manifeste disponible, le nombre de sources, les tâches conservées et les associations sources/tâches.
- Un manifeste absent, partiel ou incohérent est explicitement bloquant ; les lots restent hors de la file active.
- Même lorsque la structure paraît cohérente, aucune activation n’est déclenchée : chaque média doit encore passer son contrôle d’intégrité avant toute reprise future.
- La liste de prévisualisation est plus compacte sur mobile et conserve un défilement interne limité.
- Aucun média, travail temporaire ou bilan n’est supprimé ou fusionné.

## V10.151 — conservation des médias lors des interruptions
- Les écritures de fichiers classiques et les extractions ZIP ne suppriment plus les morceaux déjà écrits lorsqu’une erreur ou une vérification d’intégrité survient.
- Les métadonnées de chaque vidéo, PDF, descriptif et PDF candidat sont enregistrées progressivement dans le marqueur de préparation dès que possible.
- En cas d’échec avant activation, les travaux sont conservés en état interrompu et isolés de la file active ; l’ancienne file et son bilan restent prioritaires.
- Le centre de maintenance peut inventorier les fichiers complets ou partiels conservés, permettre leur vérification et guider leur réparation.
- Les morceaux incomplets ne sont jamais considérés comme un média valide. Aucun test réel Android n’est prétendu.

## V10.150 — vérification réelle des médias temporaires et ergonomie de la file
- Après chaque écriture par morceaux (fichier classique ou entrée ZIP), l’application relit les enregistrements IndexedDB et vérifie le nombre de morceaux, leur ordre, leur taille et le total d’octets avant de déclarer la préparation terminée.
- La relecture des fichiers temporaires utilise le même calcul de cohérence ; un morceau manquant, dupliqué, désordonné ou tronqué déclenche une erreur explicite sans effacer la file ni masquer le problème.
- La navigation des grandes files conserve les filtres et raccourcis début/fin visibles pendant le défilement, avec des cibles tactiles plus confortables sur mobile.
- Aucun média, fiche ou travail existant n’est supprimé ; aucun test réel sur Android n’est prétendu.

## V10.149 — contrôle obligatoire avant réanalyse

- Ajoute un précontrôle avant toute réanalyse Gemini : présence de la clé, disponibilité IndexedDB, existence des tâches sauvegardées, lecture et validation PDF par PDF, test transactionnel d’écriture et estimation de l’espace libre.
- Le lancement est bloqué si un contrôle essentiel échoue. Le précontrôle ne modifie ni fiches ni médias ; le test d’écriture IndexedDB ajoute et retire un marqueur dans la même transaction.
- La réanalyse demande une confirmation explicite et sauvegarde atomiquement une copie des champs existants avant de réinitialiser les statuts.
- Chaque fiche réanalysée propose « Restaurer la fiche précédente » ; la sauvegarde est conservée après fermeture de l’application.
- Version visible et cache PWA actualisés. Les tests Android réels restent à effectuer.

## V10.148 — réanalyse des PDF du lot et file compacte

- Ajout d’une action explicite pour relancer l’analyse Gemini de tous les PDF exploitables encore présents dans la file, y compris ceux dont l’analyse précédente était déjà marquée terminée.
- La réanalyse est sauvegardée élément par élément dans IndexedDB et reste interruptible/reprenable ; les erreurs restent visibles et les PDF sources ne sont pas supprimés.
- La réanalyse ne réimporte pas les vidéos et ne modifie pas directement les fiches déjà enregistrées dans la bibliothèque.
- La fenêtre de la file est réduite (230 px, 190 px sur mobile), avec défilement interne, filtres conservés et raccourcis Début / Fin.
- Les tests automatisés contrôlent la présence de la réanalyse forcée, sa persistance et la navigation compacte. Aucun essai réel Android n’est présumé.

## V10.146 — réconciliation stricte des lots ZIP

- Un manifeste absent ou incomplet est désormais signalé comme anomalie lorsque le bilan annonce des fichiers extraits.
- Le nombre d’éléments annoncés est comparé aux identifiants de tâches explicitement présents dans le manifeste, sans compensation par des résultats ou travaux orphelins.
- Détection des résultats sans source, travaux stockés sans source, tâches du manifeste introuvables et identifiants dupliqués.
- La réconciliation vérifie aussi que le bilan recalculé a bien été sauvegardé localement ; un échec maintient l’état « à vérifier ».
- Les écarts sont signalés sans supprimer ni corriger automatiquement les fichiers ou les tâches.

## V10.145 — pause immédiate si le bilan d’import ne peut plus être sauvegardé

- Après chaque résultat, l’application vérifie la sauvegarde locale du bilan.
- Si cette sauvegarde échoue (notamment en cas de quota localStorage atteint), le lot est immédiatement marqué comme suspendu et aucun élément suivant n’est traité.
- Les marqueurs IndexedDB et les fichiers non traités restent conservés pour permettre une reprise après résolution du problème de stockage.
- Cette protection complète la conservation des marqueurs déjà mise en place : elle évite de continuer à créer des fiches alors que le bilan ne peut plus suivre.
- Les audits automatisés vérifient la pause immédiate. Ils ne remplacent pas un essai réel sur Android.

## V10.144 — isoler les préparations ZIP interrompues

- Les tâches créées pendant la préparation d’un ZIP portent `activationState: staging` jusqu’à la validation atomique du nouveau lot.
- Si l’application se ferme avant cette validation, les éléments temporaires sont conservés dans le diagnostic mais exclus de la file active.
- L’ancienne file reste ainsi la seule file importable ; les fichiers d’une préparation incomplète ne peuvent pas être mélangés avec elle.
- Une préparation non activée est signalée séparément et n’est pas proposée comme un import prêt à reprendre. Il faut recontrôler puis réimporter l’archive complète.
- Après validation, les tâches passent ensemble à `activationState: active`.

## V10.143 — sécuriser l’activation des lots ZIP

- La sauvegarde du bilan initial est désormais obligatoire avant le remplacement de la file de travail, pour les ZIP vidéo et les ZIP composés uniquement de PDF.
- En cas d’échec de sauvegarde, la préparation est abandonnée et l’ancienne file est conservée.
- La sauvegarde du bilan local restaure les deux anciennes entrées si l’une des écritures échoue ; si la validation de la nouvelle file échoue après sauvegarde, le bilan précédent est restauré.
- Aucun média ou fichier de l’ancienne file n’est supprimé avant la validation complète du nouveau lot.

## V10.142 — récupération prudente après interruption

- Lorsqu’un import interrompu doit reconstruire son résultat depuis le marqueur IndexedDB, seuls les statuts connus (`saved`, `duplicate`, `review`, `error`) sont conservés.
- Un statut absent ou inconnu devient « à vérifier » avec `statusNeedsReview: true` ; il n’est jamais présenté par défaut comme une fiche intégrée.
- Le nom du fichier descriptif est également repris dans le bilan lorsque la tâche ne contient ni vidéo ni PDF.
- Aucun média n’est supprimé et le marqueur reste conservé si le bilan ne peut pas être sauvegardé.

## V10.141 — récupération prudente des résultats d’import

- Lorsqu’un marqueur local indique qu’un travail est terminé mais que son statut d’origine est absent ou inconnu, la reconstruction du bilan le classe « à vérifier » plutôt que « intégré ».
- Le résultat reconstitué porte un indicateur explicite de vérification manuelle ; les statuts connus (intégré, doublon, à vérifier, erreur) restent conservés.
- Le diagnostic précise que les statuts inconnus ne sont jamais validés automatiquement.
- Aucun média n’est supprimé, aucun fichier n’est réimporté et aucune fiche existante n’est remplacée.

## V10.137 — navigation directe depuis le manifeste ZIP

- Les contrôles de version des exports de réconciliation et du manifeste sont alignés sur la version 10.137.\n\n- Depuis le manifeste de réconciliation, chaque association confirmée et chaque candidat dispose d’un accès direct à sa tâche dans la file d’import.\n- L’ouverture réinitialise les filtres de file, fait défiler jusqu’à la tâche et la met brièvement en évidence.\n- Les candidats restent à confirmer dans la file : cette navigation ne rattache aucun PDF et ne modifie aucune fiche.\n- Si la tâche n’est plus dans la file active, un message l’indique sans altérer le bilan.\n- Aucun média, document ou résultat d’import n’est supprimé.\n\n## V10.136 — outils de bibliothèque plus clairs

- Le panneau « Outils de bibliothèque » regroupe les fonctions de gestion et reste distinct de l'exploration des techniques.
- Le contrôle qualité complet est accessible directement depuis ce panneau, sans devoir activer la sélection multiple.
- L'accès aux fiches archivées est toujours visible et indépendant de la sélection.
- Le bouton « Gérer plusieurs fiches » active un mode dédié ; les cases à cocher restent absentes en consultation normale.
- Les actions groupées sont organisées par étapes : sélectionner, classer par catégories, préparer des corrections IA, archiver/restaurer ou modifier la difficulté.
- Des explications précisent le périmètre des opérations et rappellent que les médias sont conservés.
- Toutes les opérations restent locales à la bibliothèque ; aucune fiche n'est modifiée automatiquement par le contrôle qualité ou l'IA.

## V10.135 — mode de sélection discret

- La bibliothèque n’affiche plus les cases à cocher sur les fiches en consultation normale.
- Un bouton « Gérer plusieurs fiches » active un mode dédié ; les cases et les actions groupées n’apparaissent que dans ce mode.
- Le panneau « Actions sur la sélection » est ouvert dans ce mode et affiche le nombre de fiches sélectionnées.
- « Quitter la sélection » masque les contrôles et vide la sélection, sans toucher aux fiches.
- L’affichage des fiches et la navigation restent épurés hors de ce mode.

## V10.134 — recherche et filtres du manifeste ZIP

- Recherche instantanée dans les noms de fichiers, les fiches associées et les candidats.
- Filtre par état : intégré, doublon/complété, à vérifier, erreur, attente, candidat ou sans association.
- Les associations affichent maintenant le titre lisible de la fiche en plus de son identifiant et de son résultat.
- Les candidats affichent également le titre de leur élément de file.
- Correction de la version figée dans l’export JSON de réconciliation.
- Filtrage local dans le navigateur, sans réseau ni modification des données ; aucun média supprimé.

## V10.133 — affichage intégral du manifeste ZIP

- La réconciliation propose désormais une rubrique repliable listant chaque fichier source du ZIP.
- Chaque entrée affiche son nom, son type, son état, les tâches associées et les candidats à confirmer.
- Les sources correctement intégrées sont visibles au même titre que les anomalies, pour contrôler le lot sans devoir exporter le CSV.
- Les détails restent repliés par défaut pour préserver la lisibilité sur téléphone.
- Aucun média, PDF, fiche ou historique local n’est supprimé.

## V10.132 — fiabilisation du bilan de réconciliation

- Le compteur des sources intégrées est désormais calculé à partir des statuts réconciliés, y compris les associations multiples.
- Le statut final réconcilié est conservé dans chaque entrée du manifeste.
- Le bilan expose aussi le nombre de PDF candidats à confirmer.
- L'export JSON indique désormais la version réelle 10.132 au lieu d'une ancienne version figée.
- Ajout de contrôles automatisés sur ces compteurs et sur la version exportée.

## V10.131 — rapprochement assisté par identifiants et dossiers

- Le rapprochement PDF/vidéo exploite désormais les numéros présents dans les noms et chemins de fichiers.
- Les termes significatifs communs et les dossiers parents partagés renforcent le score, sans suffire seuls à déclencher une association.
- Un identifiant numérique différent n'est pas considéré comme une correspondance.
- Toute correspondance non exacte reste à confirmer par l'instructeur.
- Les associations entre ZIP différents restent strictement isolées.

## V10.130 — bilan et export CSV des associations partagées

- Le bilan du lot distingue désormais les PDF réellement isolés des PDF proposés comme candidats à confirmer.
- Le CSV du manifeste affiche toutes les tâches liées à chaque fichier source, les candidats, et le résultat individuel de chaque association.
- Un PDF partagé entre plusieurs vidéos n'est plus réduit à une seule ligne d'association dans l'export.
- Compatibilité maintenue avec les anciens bilans qui ne contiennent qu'un seul identifiant de tâche.
- Aucun média ou document existant n'est supprimé.

## V10.129 — traçabilité des associations multiples dans les imports ZIP

- Le manifeste source conserve désormais toutes les fiches associées à un même fichier, et non plus seulement la première.
- Les PDF simplement proposés comme candidats ambigus sont distingués des PDF réellement sélectionnés.
- Lors d'une sélection manuelle, le manifeste est mis à jour avec les associations confirmées.
- La réconciliation calcule l'état d'un fichier partagé à partir de tous les travaux concernés et conserve le détail de chaque association.
- Les anciens champs de compatibilité restent présents pour les bilans déjà enregistrés.
- Aucun fichier, PDF, vidéo ou fiche existante n'est supprimé.

## V10.128 — Rapprochement plus précis des PDF dans un ZIP

- Lorsque plusieurs PDF se trouvent dans le même dossier qu'une vidéo, le système compare désormais leurs noms avant de conclure à une ambiguïté.
- Une fiche au nom nettement plus proche peut être proposée ; les égalités et les scores trop proches restent signalés comme ambigus.
- Les associations par similarité restent à confirmer par l'instructeur.
- L'interface affiche le score de rapprochement et précise lorsque le candidat provient du même dossier.
- Les fiches communes uniques du dossier restent réutilisables par plusieurs vidéos ; les archives ZIP différentes restent strictement séparées.
- Aucun document ni média existant n'est supprimé ou remplacé.

## V10.122 — Filtre dédié aux PDF isolés dans la file d’importation

- Ajout d’un filtre « PDF isolés » pour retrouver rapidement les documents PDF sans vidéo correspondante dans la file.
- Le compteur est calculé directement depuis les éléments PDF isolés ; les éléments restent conservés dans la file et ne sont ni modifiés ni supprimés par le filtre.
- Les filtres existants (doublons, sans titre, à contrôler et en échec / à reprendre) restent inchangés.
- Le cache PWA est renouvelé pour forcer le chargement de cette version.

## V10.68 — Fiabilisation du mode hors connexion PDF

- Le service worker précharge désormais les deux dépendances PDF.js utilisées par l'application (script et worker), avec une version explicitement épinglée.
- Ces ressources externes sont mises en cache séparément : leur indisponibilité pendant l'installation ne bloque pas la mise à jour du shell de l'application.
- En mode hors connexion, le lecteur PDF peut réutiliser les ressources PDF.js si leur préchargement a réussi lors d'une connexion précédente.
- Les autres domaines et les appels API ne sont pas ajoutés au cache externe.
- Le cache PWA et l'indication de version passent en V10.68.
- Limite : le préchargement reste dépendant d'une première installation/mise à jour en ligne et des règles CORS du CDN ; il ne transforme pas les appels Gemini en fonctionnalités hors connexion.

## Portée de cette version
Cette version améliore le cache des dépendances PDF.js. Elle ne prétend pas activer la synchronisation entre instructeurs : les données de bibliothèque restent locales à chaque appareil. Les tests automatisés vérifient la présence et la cohérence du mécanisme, mais un essai réel hors connexion sur Android et iPad reste nécessaire.

## V10.47 — Niveaux, objectifs par étape et duplication des parcours
- Chaque parcours peut être classé Débutant, Intermédiaire ou Avancé.
- Chaque technique du parcours peut recevoir un objectif pédagogique précis.
- Les parcours existants peuvent être dupliqués pour créer une variante sans modifier l’original.
- Les parcours affichent désormais leur niveau et les objectifs renseignés.
- Les métadonnées sont enregistrées dans les fiches locales ; aucun média ni contenu technique existant n’est supprimé.

## V10.46 — Créateur visuel de parcours pédagogiques
- Création d’un parcours nommé, sélection de techniques et organisation de leur ordre avec des commandes simples.
- Modification et suppression d’un parcours sans supprimer les fiches ni leurs médias.
- Les parcours personnalisés sont enregistrés dans les fiches locales ; les relations fondamentales/applications/variantes existantes restent inchangées.
- Cache PWA et version visible renouvelés en V10.46.

## V10.45 — Vue d’ensemble des parcours techniques
- Nouvel écran « Parcours techniques » accessible depuis le menu principal.
- Regroupe les fiches reliées et affiche les relations sous forme d’arborescence à partir des liens pédagogiques définis manuellement.
- Affiche les compteurs de parcours, techniques et relations, avec une recherche par nom ou catégorie.
- Chaque technique de l’arborescence ouvre sa fiche ; les liens et contenus locaux ne sont pas modifiés par l’affichage.
- Correction du suivi de la fiche actuellement ouverte pour les actions sur les liens.
- Version visible et cache PWA renouvelés en V10.45.

## V10.44 — Parcours pédagogique entre techniques
- Chaque fiche peut être reliée manuellement à une technique fondamentale, à une application ou à une variante.
- Les relations sont visibles dans les deux sens depuis les fiches concernées, avec un accès direct à chaque technique.
- Les liens peuvent être retirés sans supprimer les fiches ni leurs médias.
- Aucun classement pédagogique n’est inventé ou appliqué automatiquement ; les relations restent sous le contrôle de l’instructeur.
- Version visible et cache PWA renouvelés en V10.44.

## V10.43 — exploration guidée et techniques liées
- Ajout de raccourcis de recherche pour les gestes courants et les catégories les plus représentées dans la bibliothèque ; les raccourcis déclenchent directement la recherche ou le filtre.
- Ajout d'une section « Techniques liées » dans chaque fiche, fondée sur les catégories partagées et les mots techniques communs.
- Les suggestions sont calculées localement à partir des fiches actives ; elles ne modifient aucune donnée et n'envoient rien à Gemini.
- Navigation directe d'une technique liée vers sa fiche, avec conservation du fonctionnement habituel du bouton retour.
- Mise à jour du cache PWA et de la version visible.

## V10.42 — recherche intelligente et filtres combinés
- La recherche couvre le titre, les noms chinois et pinyin, les catégories, mots-clés, descriptions, étapes, objectifs, points techniques, erreurs, matériel, sources et noms de médias.
- Recherche tolérante aux accents, à la ponctuation et aux petites fautes de frappe ; prise en compte de synonymes martiaux français/anglais (ex. balayage/sweep, poignet/wrist, armbar/clé de bras).
- Les résultats sont classés par pertinence, avec priorité aux titres, noms chinois/pinyin et catégories ; tous les termes utiles de la requête doivent correspondre.
- Filtres combinables : catégorie, difficulté et présence d’une vidéo, d’un PDF, d’une image ou absence de média.
- Le filtre de médias et la recherche restent locaux ; aucune donnée n’est envoyée à Gemini et aucune fiche n’est modifiée.
- Cache PWA et version visible renouvelés en V10.42.

## V10.41 — audit intelligent des classements
- Gemini compare les catégories déjà présentes au contenu technique réel de chaque fiche.
- Les fiches signalées comme potentiellement mal classées ou incomplètes apparaissent dans le contrôle avec un niveau de priorité, la confiance et une explication courte.
- La proposition correspond à un classement final recommandé ; les catégories ne sont jamais modifiées sans validation explicite.
- Les fiches validées en V10.38 ou avant sont réexaminées une fois avec cette nouvelle logique ; les contrôles suivants ne retraitent pas une fiche inchangée.
- L’analyse conserve les catégories multiples et les fiches sans source exploitable restent non modifiées.
- Version visible et cache PWA renouvelés en V10.41.

## V10.38 — sélection groupée des classements IA
- Dans le contrôle des catégories, ajout de « Tout sélectionner » pour cocher en un geste toutes les propositions valides, y compris les propositions de confiance moyenne ou faible déjà disponibles.
- Ajout de « Tout désélectionner » pour reprendre la validation fiche par fiche.
- Les propositions sans catégorie exploitable, ignorées ou déjà appliquées ne sont jamais sélectionnées.
- La sélection reste mémorisée dans la file de contrôle ; aucune catégorie n’est modifiée avant validation explicite.
- Version visible et cache PWA renouvelés en V10.38.

## V10.37 — navigation simplifiée et contrôle des classements
- Dans Explorer la bibliothèque, la recherche et les filtres restent immédiatement visibles ; les actions de gestion groupée, IA, archivage et contrôle sont regroupées dans un panneau repliable « Outils de bibliothèque ».
- Présentation plus compacte sur téléphone, avec filtres sur une ligne dédiée sous la recherche.
- Le contrôle qualité repère désormais les catégories inconnues ou répétées dans les fiches et propose une vérification manuelle ou une amélioration IA fiche par fiche.
- Aucun classement n’est modifié automatiquement ; les données et médias existants sont conservés.
- Version visible et cache PWA V10.37.

## V10.36 — rapprochement guidé des médias vidéo / PDF
- Le contrôle qualité permet de rechercher un média complémentaire dans les autres fiches locales.
- Les candidats sont classés par proximité indicative du nom et catégorie, puis sélectionnés manuellement.
- La copie ajoute les fichiers à la fiche cible sans écraser ses informations ; les fiches sources et leurs originaux restent inchangés.
- Les médias déjà présents dans la fiche cible sont ignorés.
- Version visible et cache PWA renouvelés en V10.36.

## V10.35 — Assistant de correction fiche par fiche
- Depuis le contrôle qualité, lancement d’une proposition IA sur une fiche précise sans devoir la sélectionner dans la bibliothèque.
- Les propositions restent comparables et cochables champ par champ ; rien n’est appliqué avant confirmation.
- Avant validation, chaque champ sélectionné est comparé à sa valeur au moment de l’analyse : si la fiche a changé entre-temps, ce champ est ignoré pour éviter d’écraser une modification récente.
- Les médias (vidéos, PDF et autres fichiers) ne sont jamais envoyés par cette fonction ni modifiés lors de l’application des champs.
- La sélection multiple existante pour l’amélioration IA reste disponible.
- Version visible et cache PWA renouvelés en V10.35.

## V10.34 — Diagnostic guidé de fiabilité des fiches et médias
- Le contrôle qualité distingue les champs manquants (titre, catégorie, description, étapes, points techniques) pour aider à compléter chaque fiche.
- Les médias sont vérifiés pour repérer les fichiers absents, vides, impossibles à lire sur un petit échantillon, les noms manquants et les incohérences entre extension et type MIME.
- Les fiches contenant une vidéo sans PDF, ou un PDF sans vidéo, sont signalées comme associations à vérifier ; ce sont des alertes indicatives, pas des erreurs certaines.
- Chaque anomalie propose d’ouvrir directement la fiche concernée pour une correction manuelle.
- Le contrôle reste consultatif : aucune fiche ni aucun média n’est modifié, déplacé ou supprimé.
- Version visible et cache PWA renouvelés en V10.34.

## V10.33 — Rapprochement et nettoyage sécurisé des médias
- Dans la comparaison de deux fiches, chaque média nouveau peut être copié vers la fiche de référence.
- Par défaut, la copie conserve le média original dans la fiche source.
- Une option distincte permet de demander le retrait du média source après copie ; elle est décochée par défaut et déclenche une confirmation explicite avant toute modification.
- La fiche source elle-même est toujours conservée. Les champs textuels, titres et catégories existants ne sont pas remplacés.
- Version visible et cache PWA renouvelés en V10.33.

## V10.32 — Audit global des médias vidéo et PDF
- Le contrôle qualité recherche les PDF identiques entre fiches grâce à leur empreinte SHA-256 lorsque le navigateur le permet.
- Les vidéos sont comparées par nom normalisé et taille ; ces correspondances restent indicatives et doivent être vérifiées.
- L'audit inclut aussi les fiches archivées et affiche les fiches et fichiers concernés avec un accès direct à chaque fiche.
- Aucun média n'est supprimé, déplacé, fusionné ou remplacé : le contrôle est strictement consultatif.
- Le contrôle existant des titres, contenus similaires, fiches incomplètes et intégrité des médias est conservé.
- Version visible et cache PWA renouvelés en V10.32.

## V10.31 — Détection des doublons dans les imports massifs vidéo + PDF
- Les vidéos déjà présentes sont repérées par nom normalisé et taille, avec recours à l'empreinte d'import enregistrée.
- L'utilisateur peut compléter la fiche existante avec les nouveaux médias sans remplacer son contenu, ou choisir de créer une fiche distincte.
- Les PDF associés sont comparés par empreinte SHA-256 aux documents déjà conservés, même si leur nom a changé.
- Un PDF déjà présent n'est pas ajouté une seconde fois ; l'application indique dans quelle fiche il est conservé.
- Le traitement reste local ; aucune vidéo n'est envoyée à Gemini.

## V10.30 — Détection des PDF identiques par empreinte SHA-256
- Avant de rattacher un PDF isolé, l’application compare son empreinte au contenu des PDF déjà présents dans les fiches locales.
- Si le même document est déjà dans la fiche choisie, il n’est pas ajouté une seconde fois.
- Si le document est déjà présent dans une autre fiche, l’application indique où il est conservé et bloque le doublon.
- Les fichiers de même nom mais de contenu différent restent distingués grâce à leur empreinte réelle.
- Si le navigateur ne permet pas le calcul SHA-256, le contrôle complémentaire est ignoré ; les autres contrôles existants restent actifs.

## V10.29 — Rattacher les PDF sans vidéo correspondante
- Les PDF non associés à une vidéo sont conservés comme éléments séparés dans la file locale, y compris lors d'une sélection contenant uniquement des PDF.
- Chaque PDF isolé peut être rattaché manuellement à une fiche existante depuis la file d'import.
- Le rattachement ajoute le document aux médias de la fiche sans remplacer son titre, sa description, ses étapes, ses catégories ni ses autres médias.
- Les éléments PDF isolés sont restaurés après fermeture et restent dans la file jusqu'à son nettoyage explicite.

## V10.27 — Association vidéo / PDF plus fiable
- L'import en lot essaie désormais, dans l'ordre, le chemin exact, le nom exact puis une correspondance de nom proche fondée sur les mots communs.
- Les correspondances approximatives ne sont proposées que si le score est suffisamment élevé et distinct des autres candidats ; en cas d'ambiguïté, aucun PDF n'est associé automatiquement.
- La file indique la méthode de rapprochement utilisée pour chaque PDF.
- Les PDF présents dans le lot mais sans vidéo correspondante sont désormais signalés nommément au bilan de préparation.
- Les anciens lots sauvegardés restent compatibles ; aucune fiche, aucun PDF et aucune vidéo déjà enregistrés ne sont supprimés.

## V10.26 — Comparaison et rapprochement sécurisé des fiches
- Depuis les paires d'exercices similaires du contrôle qualité, comparaison des deux fiches et choix du sens de rapprochement.
- Transfert au choix des champs absents (description, étapes, objectifs, points techniques, erreurs fréquentes, matériel, noms chinois/pinyin, sources et mots-clés), des catégories manquantes et des médias non déjà associés.
- Aucun champ déjà renseigné n'est écrasé ; le titre n'est jamais remplacé.
- La fiche source reste intégralement conservée. Aucune suppression ni fusion destructive.
- Validation explicite des cases avant transfert ; cache et version PWA renouvelés.

## V10.25 — Contrôle qualité et intégrité de la bibliothèque
- Le contrôle local repère les titres strictement identiques, les exercices dont le contenu paraît proche, les fiches incomplètes et les anomalies de médias (fichier manquant/illisible, média sans nom, média répété dans une fiche).
- Les paires similaires affichent une proximité indicative et deux liens pour examiner chaque fiche ; ce résultat est une aide au tri, pas une décision de fusion.
- Les fiches incomplètes et les anomalies médias peuvent être ouvertes directement pour vérification.
- Le contrôle est local, sans appel Gemini, et ne modifie ni ne supprime aucune fiche ou média.
- Version visible et cache PWA renouvelés en V10.25.

## V10.24 — Détection prudente des exercices similaires et association des médias
- À l'ajout manuel et à l'import vidéo en lot, comparaison locale des titres, du contenu technique, des catégories et de l'identité des fichiers.
- Les correspondances potentielles sont signalées avant toute action ; l'instructeur choisit de conserver une fiche distincte ou d'associer uniquement les nouveaux médias à une fiche existante.
- L'association n'écrase jamais le titre, la description, les étapes, les catégories ou les médias déjà présents ; les fichiers identiques ne sont pas ajoutés deux fois.
- Aucune fiche n'est fusionnée ou supprimée automatiquement. Les originaux restent conservés.
- Version visible et cache PWA renouvelés en V10.24.

## V10.23 — Assistant d'amélioration des fiches
- Sélectionner des fiches dans la bibliothèque puis demander une préparation de corrections Gemini (8 fiches maximum par lancement).
- L'IA propose des améliorations de titre, description, étapes, objectifs, points techniques, erreurs fréquentes, matériel, difficulté et mots-clés.
- Chaque champ est présenté avec sa valeur actuelle et sa proposition ; seuls les champs cochés sont enregistrés après validation.
- Aucune modification automatique : les fiches originales restent intactes si l'analyse échoue ou ne trouve pas de preuve suffisante.
- Les médias ne sont pas transmis dans cette analyse ; le texte technique déjà disponible est utilisé.
- Version visible et cache PWA V10.23.

## V10.22 — Archivage réversible et contrôle qualité
- Archivage groupé des fiches sélectionnées, sans suppression des données ou médias.
- Filtre pour afficher les fiches archivées et possibilité de les restaurer en lot.
- Contrôle local des doublons potentiels par titre normalisé.
- Repérage des fiches sans titre exploitable, sans catégorie ou sans description/points techniques, avec accès direct à la fiche.
- Version visible et cache PWA V10.22.

## V10.21 — Gestion groupée de la bibliothèque
- Sélection individuelle des fiches depuis les cartes de la bibliothèque.
- Sélection en un clic de tous les résultats actuellement filtrés, ou désélection globale.
- Ajout et retrait de plusieurs catégories sur toutes les fiches sélectionnées.
- Modification groupée du niveau de difficulté.
- Les médias et les autres champs des fiches sont conservés ; une confirmation est demandée avant chaque opération.

## V10.20 — Sauvegardes compatibles multicatégories
- À la restauration d'une sauvegarde, les catégories multiples sont normalisées et conservées, y compris pour les anciennes fiches qui ne possédaient qu'une seule catégorie.
- La détection des doublons compare les catégories réellement associées à chaque fiche, au lieu de ne regarder que la catégorie principale.
- Les catégories et médias déjà présents ne sont jamais remplacés par une sauvegarde importée ; les doublons sont ignorés.

## V10.20 — Sauvegardes compatibles multicatégories
- À l’ajout individuel, Gemini vérifie automatiquement le titre français et les catégories après l’enregistrement local.
- À l’import en masse, chaque fiche est traitée séquentiellement : titre puis catégories ; les vidéos ne sont jamais envoyées à Gemini.
- Les titres français déjà corrects sont conservés ; les titres vides, génériques ou anglais peuvent être remplacés par une proposition suffisamment fiable.
- Les catégories proposées avec confiance moyenne ou élevée sont ajoutées aux catégories déjà présentes, sans effacer les choix manuels.
- En cas de quota, d’absence de clé ou de données insuffisantes, les fiches et médias restent enregistrés et les vérifications incomplètes peuvent être reprises dans le Centre de contrôle.

# Wukong — Bibliothèque technique (V10.20)

## Import vidéo + fiche PDF déjà analysée
- Les vidéos et PDF sont associés automatiquement par chemin ou nom exact.
- PDF.js lit localement le texte des PDF et préremplit nom, catégorie, difficulté, description, étapes, objectifs, points techniques, erreurs/corrections, matériel, nom chinois et pinyin quand ces informations sont présentes.
- Tous les champs sont modifiables avant l'enregistrement.
- La vidéo est conservée comme média original associé à la fiche. L'application ne l'envoie à aucun moteur IA et ne l'analyse pas.
- Le PDF original et le texte extrait sont conservés avec la fiche.
- Gemini est facultatif et complète les champs depuis le PDF uniquement ; aucune vidéo n'est envoyée. Aucune clé Muse n'est utilisée.
- La lecture locale nécessite PDF.js chargé depuis CDN et fonctionne sur les PDF contenant du texte. Les PDF scannés sans couche texte nécessitent Gemini ou un OCR.

## Précautions
- Les médias restent dans IndexedDB sur l'appareil ; exporter régulièrement une sauvegarde.
- Le complément Gemini transmet le PDF à Google et peut entraîner des coûts.
- La clé Gemini saisie dans le navigateur reste accessible au code exécuté sur cet appareil.
- Commencer par 5 à 10 paires avant les gros lots ; le stockage mobile peut limiter le volume.

## V10.1 — version visible et actualisation PWA
- Harmonisation des numéros de version affichés dans l'application et dans cette documentation.
- Cache PWA renouvelé (V10.1) pour forcer le chargement des fichiers actualisés.
- Aucune modification ni suppression de la bibliothèque locale.


## V10.2 — fiabilisation des titres
- Détection élargie des titres anglais et réexamen des fiches déjà marquées comme vérifiées lorsqu'un titre semble anglais.
- Suggestions anglaises rejetées : une proposition qui reste anglaise ne peut pas être validée par erreur.
- Sélection groupée de toutes les propositions disponibles, y compris les niveaux de confiance moyens ou faibles, avec possibilité de tout désélectionner.
- Saisie manuelle possible lorsqu'aucune proposition française fiable n'est fournie.
- Nettoyage automatique des résultats obsolètes correspondant à des fiches déjà validées en français.
- Cache PWA renouvelé (V10.2). Aucune suppression de fiche ni de média.


## V10.5 — pause réelle et relecture complète des titres
- Pause et arrêt interrompent immédiatement la requête Gemini en cours ; la fiche interrompue reste dans la file et peut être reprise.
- Une relance complète de la vérification des titres repasse sur toutes les fiches, y compris celles déjà validées.
- Les titres inchangés sont également présentés comme vérifiés afin de rendre visible l'étendue de la relecture.
- Réinitialiser la vérification n'efface jamais les fiches ni les médias.
- Cache PWA renouvelé (V10.5).


## V10.6 — titres descriptifs et couverture complète
- Titres courts mais plus informatifs : action + contexte ou cible lorsque les sources le confirment.
- Exemples : « Projection sur saisie de coup de pied circulaire », « Clé de poignet sur saisie », « Coup de pied circulaire ».
- Chaque fiche de la bibliothèque produit une proposition ou une ligne à compléter manuellement, même si aucune information écrite exploitable n'est disponible.
- Aucune précision technique ne doit être inventée ; l'absence de source est signalée.
- Version de relecture des titres et cache PWA renouvelés en V10.6.


## V10.7 — examen direct des techniques et traduction fidèle
- Chaque proposition de titre dispose d'un bouton « Voir la technique » pour ouvrir la fiche complète.
- Le retour depuis la fiche ramène directement au contrôle des titres.
- Les titres anglais doivent être traduits simplement et fidèlement en français, sans ajout de précision ni reformulation descriptive.
- Les titres français corrects sont conservés.
- Version visible et cache PWA renouvelés en V10.9.


## V10.9 — contrôle des titres simplifié et persistant
- Les fiches examinées sont mémorisées individuellement avec une empreinte de leur titre et de leurs informations techniques.
- Les titres validés ou ignorés ne réapparaissent plus dans les contrôles suivants tant que la fiche n'a pas changé.
- Une modification du titre ou des informations techniques rend uniquement cette fiche à nouveau vérifiable.
- Les titres déjà corrects sont automatiquement marqués comme examinés et ne génèrent plus de proposition inutile.
- Les propositions françaises suffisamment fiables sont présélectionnées ; la sélection globale ignore les propositions vides ou anglaises.
- L'écran ne conserve que l'essentiel : titre actuel, proposition, validation, ouverture de la fiche et possibilité d'ignorer.
- La réinitialisation de la liste conserve les validations et exclusions déjà mémorisées.
- Version visible et cache PWA renouvelés en V10.9.


## V10.9 — libellé de relance clarifié
- Après une analyse terminée, le bouton indique toujours « Analyser les nouvelles fiches » : il ne suggère plus à tort de relancer toute la bibliothèque.


## V10.10 — recherche de titre à partir du contenu technique
- La recherche de titre exploite en priorité la description, les points techniques, le déroulement, les objectifs et les corrections.
- Si la première proposition est vide, une seconde demande ciblée cherche un titre descriptif dans ces champs.
- Les requêtes Gemini sujettes aux limitations temporaires (429/5xx) sont réessayées avec un délai progressif.
- Aucun titre n'est inventé si les informations ne permettent pas d'identifier le geste.
- Version de relecture et cache PWA renouvelés en V10.9.

- Les erreurs précédentes d'une fiche sont automatiquement retirées dès qu'une nouvelle tentative aboutit, afin que le compteur reflète les échecs encore non résolus.


## V10.10 — génération des titres à partir des informations techniques
- Extraction élargie et tolérante des champs description, points techniques, consignes, étapes, objectifs, corrections et champs complémentaires similaires.
- Prise en charge des valeurs structurées (listes/objets) au lieu de les ignorer.
- Deuxième génération ciblée si la première réponse est vide, anglaise ou simplement répétitive d'un titre faible.
- Les fiches sans proposition restent éligibles à une nouvelle analyse au lieu d'être considérées comme définitivement traitées.
- Cache PWA et version de contrôle renouvelés.


## V10.11 — récupération renforcée des titres
- Recherche élargie dans les champs techniques connus et les variantes de champs importés.
- Si la première analyse textuelle ne trouve pas de titre fiable, Gemini examine aussi le PDF associé, même lorsqu'une description partielle existe déjà.
- Une seconde tentative textuelle exploite ensuite les informations récupérées.
- Les fiches sans proposition restent réexaminables ; les titres français déjà validés restent protégés.
- Les médias et les données locales ne sont pas supprimés.


## V10.12 — réparation du classement automatique des catégories
- Rétablissement de la consigne Gemini de classement qui manquait et provoquait un arrêt immédiat.
- Première analyse de toutes les fiches, même si une catégorie est déjà renseignée.
- Les catégories existantes ne sont pas modifiées automatiquement : les propositions différentes sont présentées pour validation.
- Mémorisation de l'analyse par contenu pour éviter de retraiter les mêmes fiches ; le bouton de réinitialisation relance un cycle complet.
- Analyse du PDF associé en complément des champs texte et nouvelle tentative si la catégorie renvoyée n'est pas valide.


## V10.13 — catégories multiples par exercice
- Une fiche peut appartenir à plusieurs catégories, par exemple Projections + Applications martiales + Combat.
- Gemini propose un ensemble de catégories justifiées par la description, les étapes, les points techniques, les objectifs et le PDF associé.
- L'instructeur peut cocher ou décocher chaque catégorie avant validation ; aucune catégorie n'est appliquée sans validation.
- La sélection manuelle de plusieurs catégories est disponible dans le formulaire d'une fiche.
- La recherche par catégorie retrouve une fiche dès qu'elle appartient à la catégorie choisie.
- Les fiches et sauvegardes antérieures restent compatibles : leur catégorie existante est reprise comme catégorie unique. Aucune donnée ni média local n'est supprimé.
- Cache PWA renouvelé en V10.13.


### V10.13.1 — aperçu d'une fiche pendant le classement
- Ajout du bouton « Voir la technique » pour chaque proposition de classement automatique des catégories.
- Le bouton ouvre la fiche complète avec ses informations et médias, puis le retour ramène directement à la liste de classement des catégories.
- Cache PWA renouvelé pour forcer la mise à jour de l'interface.


### V10.14 — affichage compact des catégories
- La liste de classement affiche d'abord uniquement les catégories proposées sous forme de pastilles.
- Les autres catégories sont masquées dans « Modifier les catégories » et restent accessibles à la demande.
- Le nombre de catégories sélectionnées est indiqué pour chaque exercice.
- Aucun changement des fiches ni des classements déjà enregistrés ; seule la présentation est simplifiée.
- Cache PWA renouvelé en V10.14.


## V10.41 — Contrôle de complétude des fiches
- Le contrôle qualité repère aussi les titres génériques, les champs contenant uniquement un texte indicatif et les descriptions/étapes/objectifs/points techniques trop courts.
- Les champs signalés sont présentés individuellement pour guider la correction. Les propositions IA existantes restent soumises à validation champ par champ.
- Fiabilisation de la seconde tentative de catégorisation : elle redemande les indicateurs de classement incohérent et normalise les booléens reçus. Une fiche sans aucun élément exploitable reste à examiner plutôt que d’être considérée comme correctement classée.
- Aucun contenu ni média n’est modifié automatiquement.


## V10.41 — Tableau de bord du contrôle qualité
- Le contrôle qualité affiche un tableau de bord compact avec un compteur par famille d’anomalies : doublons de titres, fiches similaires, fiches à compléter, intégrité média, associations vidéo/PDF, médias répétés et classements.
- Chaque compteur actif permet d’accéder directement à la section correspondante. Les catégories sans anomalie restent désactivées.
- Le bilan indique aussi le nombre de fiches distinctes concernées, sans additionner plusieurs fois une fiche qui présente plusieurs anomalies.
- Contrôle en lecture seule : aucune fiche ni aucun média n’est modifié automatiquement.


## V10.48 — Audit technique et tests automatisés
- Ajout d'un audit Node.js exécutable localement et dans GitHub Actions : syntaxe JavaScript, cohérence des versions, unicité des identifiants HTML, sélecteurs DOM statiques, ressources du service worker et configuration PWA.
- Contrôle de non-régression du stockage local : la base IndexedDB et ses magasins doivent rester présents ; l'audit échoue si une suppression globale de base ou une suppression de magasin apparaît dans le code.
- Vérification automatique à chaque pull request et mise à jour de la branche principale.
- Aucun changement des fiches, documents ou médias stockés sur les appareils.


## V10.49 — Sécurisation des écritures IndexedDB
- Les enregistrements et suppressions de fiches, documents et tâches d'import ne sont confirmés qu'après l'événement `complete` de la transaction IndexedDB.
- Les erreurs et annulations de transaction sont propagées à l'appelant au lieu de signaler prématurément une réussite.
- La connexion réagit aux changements de version et signale les mises à niveau bloquées sans supprimer ni réinitialiser la base.
- Version de schéma IndexedDB inchangée : aucune migration destructive et aucune modification des données existantes.


## V10.50 — Sauvegardes et restaurations sécurisées
- Export complet des fiches, vidéos, images, PDF et documents fédéraux, avec comptage des éléments et gestion explicite des erreurs de lecture.
- Validation intégrale du JSON et des données médias avant toute écriture ; les fichiers mal formés sont refusés.
- Confirmation récapitulative avant restauration et import atomique des fiches et documents dans une transaction IndexedDB multi-magasins.
- Les doublons sont ignorés ; les fiches et documents existants ne sont jamais remplacés.


## V10.51 — Fiabilisation des imports en lot
- L'ancienne file temporaire n'est supprimée qu'après la préparation et l'enregistrement complet du nouveau lot ; une annulation, un manque d'espace ou une erreur de lecture conserve l'ancienne file.
- Les nouveaux éléments temporaires sont nettoyés si la préparation échoue.
- L'enregistrement d'une fiche importée et le passage de son élément de file à « importé » sont effectués dans une même transaction IndexedDB.
- Une erreur d'automatisation IA après l'enregistrement ne présente plus la fiche comme perdue : elle reste enregistrée et l'analyse pourra être reprise dans Contrôle.


## V10.52 — Fiabilisation des appels Gemini
- Ajout de délais d'attente réseau configurés pour les vérifications de clé, les générations IA, l'envoi et le suivi des PDF ainsi que leur suppression temporaire.
- L'analyse PDF manuelle reprend automatiquement les erreurs temporaires (429, 5xx et délais dépassés) avec une attente progressive.
- Les interruptions demandées restent distinctes des délais dépassés ; le nettoyage des fichiers PDF temporaires reste exécuté en fin d'analyse.


## V10.53 — Navigation et contrôles d'interface
- La navigation vérifie qu'une vue cible existe avant de modifier l'état de l'interface ; un lien obsolète affiche un message au lieu de provoquer une erreur JavaScript.
- Ajout de contrôles automatiques vérifiant les destinations de tous les liens de navigation et le typage explicite des boutons à l'intérieur des formulaires.
- Aucun changement des fiches ou médias.


## Correctif du contrôle qualité
- Les assertions IndexedDB vérifient maintenant les constantes réellement utilisées par l'application (`DB_NAME`, `STORE`, `DOC_STORE`, `JOB_STORE`) au lieu d'attendre des chaînes littérales dans l'appel `indexedDB.open`.
- Le workflow automatique est limité aux push sur `main` : une seule vérification après intégration, sans doublon à chaque mise à jour d'une pull request.


## V10.54 — Diagnostic du stockage local
- La rubrique Stockage affiche une estimation d'utilisation et de quota lorsque le navigateur l'autorise, ainsi que l'état de conservation persistante.
- Compte les médias associés et signale les références de fichiers absentes dans les fiches et documents.
- Affiche la file d'import et propose une actualisation manuelle du diagnostic.
- Diagnostic strictement en lecture seule : aucune demande de permission, suppression, déplacement ou réécriture de données.

## V10.55 — Récupération en cas d'échec au démarrage
- Une erreur d'initialisation affiche un panneau explicite avec le détail technique et une action de rechargement.
- Les erreurs de demande de conservation persistante sont journalisées sans interrompre le fonctionnement général.
- Le rechargement reprend le démarrage depuis le début ; aucune réinitialisation de la base ni suppression de données n'est effectuée.


## V10.56 — Validation des PDF avant enregistrement
- Vérification du nom/type, de la taille non nulle et de la signature `%PDF-` dans les premiers octets avant stockage.
- Contrôle appliqué aux imports de documents fédéraux, aux PDF des imports en lot et aux PDF isolés à rattacher.
- Un fichier refusé ne remplace pas un document existant et ne remplace pas l'ancienne file d'import.


## V10.57 — Export de sauvegarde guidé
- L'export indique l'avancement des fiches, médias et documents traités.
- Les sauvegardes volumineuses déclenchent un avertissement mémoire avant de commencer.
- Le bouton est protégé contre les doubles lancements et toujours réactivé en fin d'opération.
- Les erreurs sont affichées avec leur cause ; l'export reste non destructif et ne modifie aucune donnée locale.


## V10.58 — Restauration guidée
- Affiche les étapes de lecture, de vérification, de confirmation et d'enregistrement de la sauvegarde.
- Avertit avant de lire un fichier JSON de sauvegarde supérieur à 200 Mo.
- Affiche les erreurs JSON et les erreurs de validation sans masquer leur cause.
- La restauration reste atomique et n'écrase pas les fiches ou documents existants.


## V10.59 — Contrôle des PDF dans les sauvegardes
- La restauration vérifie désormais la signature réelle des PDF contenus dans les fiches et les documents fédéraux.
- Un PDF corrompu ou renommé est refusé avant la transaction IndexedDB ; les données existantes restent intactes.


## V10.60 — Import en lot tolérant aux quotas indisponibles
- Une indisponibilité de navigator.storage.estimate ne bloque plus automatiquement la préparation d’un lot.
- Un avertissement de prudence apparaît pour les lots supérieurs à 500 Mo lorsque le quota ne peut pas être vérifié.


## V10.61 — Repli du lecteur PDF plus explicite
- Le lecteur indique le nom et la taille du document en cas d’échec de PDF.js.
- Le lien d’ouverture externe reste disponible et le fichier original n’est jamais modifié.


## V10.63 — Progression de lecture PDF clarifiée
- Le lecteur annonce la page en cours et le nombre total de pages pendant le rendu.
- Les messages d’erreur de lecture restent visibles dans la zone du document.


## V10.64 — Accessibilité du lecteur PDF
- Les changements de page et états de rendu sont annoncés aux lecteurs d’écran.
- La navigation PDF conserve ses boutons avec libellés accessibles.


## V10.65 — Erreurs du lecteur PDF accessibles
- Les erreurs d’ouverture PDF sont exposées comme alertes accessibles.
- L’action d’ouverture externe reste proposée après un échec du lecteur intégré.


## V10.66 — Repli PWA sur le cache en cas de réponse serveur invalide
- Si le serveur renvoie une erreur HTTP pour une ressource de l’application, le service worker tente désormais la version locale en cache.
- Le fonctionnement hors ligne et le mécanisme de mise à jour restent conservés.


## V10.62 — Protection mémoire du lecteur PDF
- Le rendu PDF limite le canvas à environ 16 millions de pixels et réduit automatiquement sa densité pour les pages très grandes.

## V10.67 — Audit final et consolidation
- Consolidation des contrôles de sauvegarde, PDF, quotas de stockage et repli PWA.
- Aucun effacement de données ni migration IndexedDB.


## V10.123 — bilan clair des vidéos et PDF isolés
- Le bilan d'import distingue le nombre de vidéos à intégrer et les PDF isolés à rattacher à une fiche.
- Les PDF isolés ne sont plus comptés comme des vidéos en attente et ne maintiennent plus artificiellement l'import vidéo dans un état « non terminé ».
- Le bouton d'intégration des vidéos est désactivé lorsqu'il ne reste que des PDF isolés ; les documents restent conservés dans la file pour rattachement manuel.
- Aucun média, PDF, fiche ou élément de file n'est supprimé par cette clarification.


## V10.124 — suggestions prudentes pour les PDF isolés
- La file compare le nom de chaque PDF isolé aux titres des techniques déjà enregistrées.
- Une suggestion n'est affichée que si la correspondance est suffisamment solide et non ambiguë.
- La fiche suggérée est présélectionnée, mais le rattachement reste manuel et demande confirmation : aucun PDF n'est associé automatiquement.
- Si plusieurs fiches sont trop proches, aucune suggestion n'est faite ; le choix manuel reste disponible.
- Les fiches existantes ne sont jamais remplacées.


### V10.125 — création d’une fiche depuis un PDF isolé
Un PDF isolé peut directement créer une nouvelle fiche technique, avec un titre prérempli depuis le nom du fichier et une catégorie à choisir. Le document est validé et les doublons sont contrôlés avant l’enregistrement. La fiche conserve le PDF original ; son contenu technique reste à compléter. En cas d’échec, le PDF reste dans la file.


### V10.126 — analyse IA des PDF isolés
Les PDF isolés peuvent être analysés individuellement avec Gemini avant la création d’une fiche. Les propositions de titre, catégorie, description, étapes, objectifs, points techniques, erreurs, matériel, nom chinois et pinyin sont modifiables. Le texte extrait localement et le résultat IA sont conservés dans la fiche ; l’instructeur doit relire et valider les informations. Seul le PDF est envoyé à Gemini, jamais la vidéo. En cas d’échec, le document reste dans la file.


### V10.127 — analyse Gemini en lot des PDF isolés
Le bouton global d’analyse Gemini traite désormais aussi les PDF isolés, en plus des PDF associés aux vidéos. La progression, la pause et la reprise incluent ces documents. Chaque analyse reste indépendante, le résultat est sauvegardé dans la file et le PDF demeure disponible en cas d’erreur. Les vidéos ne sont jamais envoyées à Gemini.


## V10.138 — récupération des bilans d’import manquants
- Le diagnostic local repère les travaux marqués comme intégrés dont l’identifiant est absent des résultats du bilan correspondant.
- L’instructeur peut reconstruire un bilan à partir des marqueurs IndexedDB, avec les statuts, noms, références de fiches et associations sources encore disponibles.
- La reconstruction est explicite, ne relance pas l’import et ne supprime aucun média ni marqueur.
- Les sources dont les métadonnées détaillées ne sont plus disponibles sont signalées comme reconstruites à partir des informations locales restantes.


## V10.139 — contrôle de cohérence des compteurs d’import
- Le bilan compare le nombre de sources extraites au nombre de lignes du manifeste.
- Il compare le nombre d’éléments de file annoncé au nombre d’identifiants de tâches uniques retrouvés dans les résultats, les travaux conservés et les associations du manifeste.
- Il signale les résultats dupliqués, les statuts inconnus et les tâches du manifeste sans résultat ni travail local.
- Les écarts sont visibles dans un panneau dédié et ne déclenchent aucune suppression ni correction automatique.


## V10.140 — contrôle préalable du lot ZIP
- Avant d’activer un nouveau lot, le manifeste est comparé aux fichiers extraits et aux identifiants de tâches préparées.
- Les identifiants de sources et de tâches doivent être uniques.
- Chaque tâche préparée doit être référencée par au moins une source ; aucune association ne peut viser une tâche inexistante.
- En cas d’écart, l’activation du nouveau lot est refusée et l’ancien import reste conservé. Aucun média n’est supprimé.


## V10.147 — tests comportementaux de réconciliation ZIP
- Extraction d’un calcul de cohérence pur et réutilisable : les tests exécutent la même logique que l’application, sans IndexedDB ni modification des données.
- Détection des manifestes absents ou incomplets, y compris pour les anciens bilans qui contiennent des résultats/travaux mais aucune provenance vérifiable.
- Contrôle des associations multiples par identifiant de tâche unique, des résultats/travaux orphelins, des identifiants invalides ou dupliqués et des statuts inconnus.
- Un travail interrompu sans résultat reste une tâche en attente ; il ne devient ni une réussite ni une erreur par défaut.
- L’échec de sauvegarde du bilan empêche toujours le statut « cohérent ».
- Version visible et cache PWA renouvelés en V10.147. Les données locales et les médias ne sont pas modifiés.


## V10.165 — comptabilisation complète du stockage
- Le statut global d’intégrité reste négatif si des groupes de morceaux orphelins subsistent ou si des identifiants de tâches sont dupliqués.
- Ajout du total d’octets des morceaux orphelins et d’un indicateur `storageFullyAccounted` distinct.
- Tests automatisés des états sain, orphelin et identifiants dupliqués.
- Aucun média ni donnée locale n’est modifié ou supprimé.
