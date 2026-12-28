# Checklist de test réel — import ZIP massif sur Android

**Version visée :** développement 10.86  
**Branche :** `feature/import-zip-bulk`  
**PR :** #70 — brouillon, non fusionnée  
**Statut :** procédure mise à jour pour V10.86 ; aucun test réel Samsung/Android n'a encore été effectué.

> Important : la version publique 10.68 ne contient pas les changements de cette branche. Ne pas utiliser la bibliothèque publique pour conclure que les nouvelles fonctions ZIP sont testées. Effectuer cette checklist uniquement lorsqu'une prévisualisation de la branche 10.72 est disponible, ou après accord explicite de publication.

## Avant de commencer

- [ ] Exporter une sauvegarde Wukong depuis l'application et vérifier que le fichier est bien présent dans Téléchargements.
- [ ] Conserver les ZIP d'origine ; travailler sur des copies.
- [ ] Vérifier qu'il reste suffisamment d'espace libre sur le téléphone.
- [ ] Fermer les autres onglets Wukong et applications lourdes.
- [ ] Préparer un petit lot de test (quelques dizaines de Mo au départ), puis un lot plus important seulement si le premier réussit.
- [ ] Noter le navigateur, la version Android, la taille des ZIP et le nombre de fichiers inclus.

## Lot de test conseillé

Préparer deux archives ZIP, avec des noms d'archives distincts, qui contiennent :

- une vidéo et sa fiche PDF avec des noms très proches ;
- une seconde vidéo partageant volontairement un même PDF ;
- une vidéo avec deux PDF candidats possibles ;
- un PDF sans vidéo correspondante ;
- deux fichiers de même nom mais de contenus différents ;
- un descriptif TXT ou MD ;
- quelques fichiers parasites macOS (`__MACOSX`, `._*`) et un fichier d'extension non prise en charge.

Pour contrôler l'isolation, préparer aussi deux archives portant volontairement le même nom, mais contenant des contenus différents. Les sélectionner depuis deux dossiers distincts si le sélecteur Android le permet.

## Tests fonctionnels

### 1. Sélection et catégorie globale
- [ ] Sélectionner plusieurs ZIP dans la même préparation.
- [ ] Vérifier que l'application exige une catégorie globale avant de préparer les archives.
- [ ] Choisir une catégorie et lancer la préparation.
- [ ] Vérifier que les fiches extraites héritent de cette catégorie.
- [ ] Modifier la catégorie d'une seule fiche dans la prévisualisation et vérifier que les autres ne changent pas.

### 2. Associations PDF / vidéos
- [ ] Vérifier l'association par nom et chemin lorsque les correspondances sont évidentes.
- [ ] Vérifier qu'une correspondance approximative demande confirmation.
- [ ] Vérifier qu'une correspondance ambiguë propose les candidats et permet d'en sélectionner plusieurs.
- [ ] Vérifier qu'un PDF commun proposé à plusieurs vidéos demande une confirmation distincte pour chaque partage.
- [ ] Vérifier qu'un PDF orphelin reste visible et peut être rattaché ensuite.
- [ ] Vérifier qu'un PDF d'une archive ne s'associe pas automatiquement à une vidéo d'une autre archive.
- [ ] Vérifier que deux ZIP homonymes restent isolés, même si leurs chemins internes sont identiques.

### 3. Doublons
- [ ] Ajouter deux vidéos réellement identiques dans le même lot : une seule fiche vidéo doit être conservée, avec ajout éventuel des nouveaux PDF.
- [ ] Ajouter deux vidéos différentes ayant le même nom et la même taille : elles ne doivent pas être fusionnées.
- [ ] Ajouter un PDF déjà présent dans la bibliothèque : vérifier qu'il n'est pas ajouté deux fois à la même fiche.
- [ ] Partager volontairement un PDF existant avec une autre fiche et vérifier la demande de confirmation.
- [ ] Vérifier que les fichiers distincts provenant de deux ZIP ne sont pas supprimés sur la seule base de leur nom, taille ou date.

### 4. Prévisualisation et enregistrement
- [ ] Vérifier le nombre de vidéos, PDF, descriptifs, associations ambiguës et PDF orphelins affichés.
- [ ] Importer d'abord une ou deux fiches.
- [ ] Ouvrir les fiches enregistrées et vérifier la lecture de la vidéo et de chaque PDF.
- [ ] Vérifier que les fiches déjà enregistrées ne disparaissent pas si une fiche suivante échoue.
- [ ] Vider la file temporaire et vérifier que les fiches enregistrées restent dans la bibliothèque.

## Échecs mémorisés et reprise ciblée — V10.75

- [ ] Provoquer une erreur d’enregistrement sur un élément de test (sans remplir volontairement le stockage).
- [ ] Vérifier que le motif de l’erreur reste affiché après fermeture complète puis réouverture de l’application.
- [ ] Relancer uniquement cet élément après correction du problème.
- [ ] Vérifier qu’après réussite, l’ancien message d’erreur disparaît et que la fiche est marquée comme enregistrée.

## Tests de reprise après interruption

Effectuer ces essais uniquement avec le petit lot de test et après sauvegarde.

- [ ] Pendant l'indexation : interrompre la page avant la fin, rouvrir l'application et vérifier que l'ancienne file est toujours présente.
- [ ] Pendant l'extraction : interrompre l'application après le début de la sauvegarde d'un fichier, puis rouvrir ; aucun travail incomplet ne doit être présenté comme prêt.
- [ ] Pendant la préparation : interrompre avant la validation finale ; l'ancien lot doit rester disponible.
- [ ] Après validation du nouveau lot : fermer puis rouvrir ; le nouveau lot doit être présent et les anciens travaux retirés ne doivent pas réapparaître.
- [ ] Pendant l'import d'une fiche : interrompre après l'enregistrement d'une fiche, puis rouvrir ; la fiche doit être dans la bibliothèque et la file doit proposer la reprise des éléments restants.
- [ ] Après import réussi : rouvrir ; les morceaux temporaires résiduels doivent être nettoyés sans supprimer la fiche enregistrée.
- [ ] Si un nettoyage échoue, vérifier que l'application conserve l'information nécessaire pour retenter au prochain démarrage.

Ne pas provoquer volontairement un remplissage complet du stockage du téléphone. Un test de quota réel doit être fait uniquement sur un appareil de test et avec des données non précieuses.

## Sécurité et fichiers refusés

- [ ] Vérifier qu'une archive chiffrée est refusée avec un message compréhensible.
- [ ] Vérifier qu'une archive contenant un chemin dangereux est refusée.
- [ ] Vérifier que les liens symboliques sont refusés.
- [ ] Vérifier que les fichiers macOS parasites et extensions non prises en charge sont ignorés.
- [ ] Vérifier que l'échec d'une archive ne supprime pas l'ancienne file.
- [ ] Vérifier qu'une erreur de stockage indique clairement comment reprendre.

## Résultat à consigner

| Information | Résultat |
|---|---|
| Téléphone / Android | À renseigner |
| Navigateur et version | À renseigner |
| Version Wukong testée | À renseigner |
| Nombre et taille des ZIP | À renseigner |
| Nombre de vidéos / PDF | À renseigner |
| Import simple | À tester |
| Associations et doublons | À tester |
| Reprise après fermeture | À tester |
| Lecture vidéo et PDF | À tester |
| Erreurs rencontrées | À renseigner |

**Critère de validation :** ne considérer l'import ZIP comme validé sur Android qu'après réussite des tests de sélection, association, sauvegarde, lecture et reprise après fermeture sur le téléphone réel.
