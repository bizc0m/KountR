# Changelog

## V2.2 — 2026-12-01 : gestes sur smartphone

- Glisser vers le haut ou le bas sur le chiffre d’une tuile règle la valeur ; une bulle montre la valeur en direct, enregistrée au lâcher en une seule entrée.
- Le pas s’ajuste à la vitesse du doigt : un cran par 22 px, ×2 puis ×4 quand on glisse vite (0,25 h → 1 h pour le sommeil). Limites min/max respectées.
- Valeur habituelle : médiane des 7 derniers jours renseignés (deux au moins), affichée « ≈ » sur une journée vide ; le glisser part d’elle, et le menu rapide propose « ≈ valeur : confirmer ». Rien n’est enregistré sans geste.
- Appui long : les tuiles tremblent comme sur l’iPhone ; on les fait glisser pour les réordonner, ou on les dépose sur un onglet pour les y déplacer. Toucher une tuile ouvre son menu ; OK, Échap ou un toucher dans le vide termine. Verrouillé, l’appui long ouvre le menu rapide comme avant.
- Glisser à gauche ou à droite change d’onglet.
- Correctif : sur téléphone, le bandeau « Installer l’app » écrasait les onglets à une largeur nulle ; ils ont leur propre ligne.
- Vibrations courtes sur Android ; animation remplacée par un contour quand « réduire les animations » est actif.

## Dev — 2026-09-03

- Ajout des actions « Enregistrer et fermer » en haut et en bas des menus.
- Transformation de la sélection de sauvegarde en outliner.
- Sélection des compteurs et sections de configuration exportés.
- Ajout des rappels et envois via `mailto:`.
- Ajout des configurations JSON et thèmes personnalisés.
- Renommage de TallyCounter en COUNTr.
- Correction du placement exact dans la grille.

## TallyCounter V2 — 2026-09-02

- Première version suivie : compteurs, onglets, objectifs, historique et préférences.
