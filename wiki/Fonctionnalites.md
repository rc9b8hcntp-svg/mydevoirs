# Fonctionnalités

## Gérer ses devoirs

- Ajouter, modifier, supprimer des devoirs (titre, matière, date, priorité, notes).
- Trois types : devoir, contrôle, exposé.
- Durée estimée et répétition (chaque jour, chaque semaine ou chaque mois).
- Cocher un devoir quand il est fait.
- Filtres : À faire, En retard, Cette semaine, Terminés, Tous.
- Recherche, filtre par matière, tri par date, priorité, matière ou ajout récent, ordre personnalisé en glissant.
- Sélection multiple.
- Notes et coefficients : la moyenne de chaque matière apparaît dans les statistiques.

## Matières

Des matières prédéfinies avec une couleur chacune (Maths, Français, Histoire-Géo, Anglais, SVT…). On peut en ajouter, en retirer et changer leur couleur dans **Paramètres → Matières**, ou directement dans « Nouveau devoir ».

## Affichage

- Vue **liste** ou **calendrier**, par mois ou par semaine (du lundi au vendredi). Les devoirs prennent la couleur de leur matière, et un clic sur un jour permet d'en ajouter un.
- Affichage **Classique** ou **Îles** (voir plus bas).
- Page d'accueil avec un anneau de progression de la semaine (affichage classique).
- **Notes** : un onglet carnet pour écrire des notes libres.
- Thème clair, sombre ou automatique, et huit couleurs principales.
- **Notes /20** : un onglet pour noter tes résultats (sur 20 ou un autre barème, avec coefficient). Il calcule la moyenne de chaque matière et ta moyenne générale, et trace l'évolution de tes notes. Les notes des contrôles et exposés y sont reprises.
- **Mini-widget** toujours visible (en retard, aujourd'hui, demain, avec des cases à cocher et les sous-tâches), avec une barre de progression du jour, un champ d'ajout rapide (« Maths ex 5 vendredi ! »), un bouton « Annuler » après avoir coché, des sections repliables et un mode réduit. Épinglable au-dessus des autres fenêtres.

## Affichage « Îles »

Un deuxième affichage, à activer dans **Paramètres → Apparence → Affichage → Îles**. L'affichage classique reste celui par défaut.

- **Une île par matière**, flottant dans un ciel nuageux (ciel de nuit en thème sombre). Les îles sont créées à partir de ta liste de matières.
- **La taille suit le travail** : la surface d'une île est proportionnelle à son nombre de devoirs (selon le filtre et la recherche en cours). Les petites îles gardent une taille minimale pour rester lisibles.
- Le chiffre sur une île est son nombre de devoirs ; il est rouge s'il y a du retard.
- **Un clic sur une île** ouvre la liste de ses devoirs à côté de la carte, avec les mêmes actions que la liste classique (cocher, modifier, dupliquer, supprimer, minuteur, sélection multiple, tri).
- L'île **Tout** regroupe tous les devoirs. Sa taille ne change pas.
- Des raccourcis en haut de la carte : en retard, aujourd'hui et demain, cette semaine, part de la semaine terminée.
- **Avancement Semestriel** : part des devoirs datés du semestre qui sont terminés (de septembre à janvier, puis de février à août).
- Le calendrier reste accessible avec le bouton **Calendrier**.

Le décor dépend du nom de la matière :

| Matière | Décor |
|---|---|
| Maths | Pyramide avec des chiffres |
| SVT, Biologie | Serre |
| Physique, Chimie, Sciences | Observatoire |
| Histoire, Géographie, EMC, Philosophie | Temple |
| Français, Littérature | Maison avec des livres |
| Anglais, Espagnol, Allemand, Latin, LV1, LV2… | Maison des langues |
| Informatique, NSI, SNT | Maison avec un écran |
| Technologie | Atelier avec des engrenages |
| EPS, Sport | Terrain de sport |
| Arts plastiques, Dessin | Maison avec une palette |
| Musique, Chant | Maison avec des notes de musique |
| Autre matière | Maison avec un drapeau à sa couleur |

## Ajout rapide

Touche `Q`, puis une phrase, par exemple « maths ex 5 p 42 demain urgent 1h #groupe ». La matière, la date, la priorité, la durée et les étiquettes sont reconnues, avec un aperçu en direct.

## Modèles et emploi du temps

- Modèles de devoirs avec étapes prêtes (exposé, contrôle, lecture…), modifiables, et tu peux créer les tiens.
- Import d'un emploi du temps depuis un fichier CSV, TXT, ICS ou JSON (**Paramètres → Matières / Emploi du temps**).

## Rappels

- Rappel quotidien par notification (18:00 par défaut), avec les devoirs à rendre aujourd'hui, demain ou dans la semaine, et ceux en retard.
- Un rappel par devoir la veille de l'échéance, avec les boutons « Marquer fait » et « Rappeler demain » dans la notification.
- Rappel du matin, mode vacances (coupe les rappels entre deux dates) et choix du son.
- L'appli peut rester dans la zone de notification quand on ferme la fenêtre, et se lancer au démarrage de Windows.

## Organisation et confort

- **Corbeille** de 30 jours avec restauration ; `Ctrl` + `Z` annule.
- **Archive automatique** des devoirs terminés depuis plus de N mois, consultable et restaurable. Les statistiques les comptent toujours.
- **Synchronisation** entre ordinateurs via un dossier partagé (OneDrive, Dropbox, clé USB…). La modification la plus récente gagne.
- **Code de verrouillage** avec verrouillage automatique après inactivité. Il masque l'appli mais ne chiffre pas `devoirs.json`.
- Interface en **français** et en **English**.
- Impression de la liste ou enregistrement en PDF.
