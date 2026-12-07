'use strict';
/** Copie des onglets du Google Sheet (valeurs affichées le 6 décembre 2026). */
module.exports = function fixtures() {
  return {
    'Paramètres': [
      ['Paramètres du site de location'],
      [],
      ['Paramètre', 'Valeur'],
      ['Adresses mail autorisées', 'etu.unice.fr, etu.univ-cotedazur.fr'],
      ["Durée maximale d'une location (jours)", '14'],
      ['Validité du code reçu par mail (minutes)', '10'],
      ['Le site se souvient de la personne pendant (jours)', '30'],
      ['Emails des admins', 'admin@bds-test.fr'],
      ["Annulation d'une réservation", "Par un admin, depuis l'espace admin"],
      [],
      ['Créneaux au local (retrait et retour)'],
      ['Jour', 'De', 'À'],
      ['Jeudi', '13:30', '17:30']
    ],
    'Tarifs': [
      ['Grille tarifaire de location'],
      ["Prix pour un week-end (2 jours d'utilisation). Les autres durées utilisent les coefficients de la partie DURÉE."],
      [],
      ['SKIS'], ['Gamme', 'Prix'], ['Très bas de gamme', '8€'], ['Bas de gamme', '10€'], ['Moyenne gamme', '13€'], ['Haut de gamme', '15€'], ['Mauvais état', '-2€'],
      [],
      ['CHAUSSURES'], ['Gamme', 'Prix'], ['Très bas de gamme', '4€'], ['Bas de gamme', '5€'], ['Moyenne gamme', '7€'], ['Haut de gamme', '10€'], ['Mauvais état', '-1€'],
      [],
      ['AUTRES ARTICLES'], ['Article', 'Prix'], ['Casque', '3€'], ['Snowboard', '11€'], ['Bâtons', '0€'],
      [],
      ['DURÉE'],
      ["Jours d'utilisation", 'Coefficient', 'Exemple : pack bas de gamme', 'Exemple : pack moyenne gamme'],
      ['1', '0,80', '12€', '16€'], ['2', '1,00', '15€', '20€'], ['3', '1,35', '20€', '27€'], ['4', '1,65', '25€', '33€'],
      ['5', '1,90', '29€', '38€'], ['6', '2,10', '32€', '42€'], ['7', '2,25', '34€', '45€'],
      ['Par jour au-delà de 7', '0,15']
    ],
    'Réservations': [
      ['N° réservation', 'Créée le', 'Nom', 'Email', 'Téléphone', 'Taille (cm)', 'Poids (kg)', 'Niveau', 'Article (N°)', 'Catégorie',
        'Début', 'Fin', 'Jours', 'Prix', 'Retrait', 'Retour prévu', 'Paiement', 'Payé', 'Statut', 'Réglage DIN', 'État au retour', 'Remarques']
    ],
    'Skis': [
      ['N°', 'Taille (cm)', 'Marque', 'Coloris', 'Gamme', 'État', 'Prix week-end', 'À farter', 'Statut', 'Loué à', 'Contact', 'Date de sortie', 'Retour prévu', 'Remarques'],
      ['SKI-01', 149, 'Rossignol', 'Blanc', 'Bas de gamme', 'Mauvais', 8, 'Oui', 'Disponible'],
      ['SKI-02', 153, 'K2', 'Bleu', 'Bas de gamme', 'Bon', 10, 'Oui', 'Disponible'],
      ['SKI-03', 157, 'Atomic', 'Bleu', 'Bas de gamme', 'Mauvais', 8, 'Oui', 'Disponible'],
      ['SKI-04', 157, 'Atomic', 'Rouge', 'Moyenne gamme', 'Correct', 13, 'Oui', 'Disponible'],
      ['SKI-05', 158, 'Dynastar', 'Noir, orange', 'Moyenne gamme', 'Correct', 13, 'Oui', 'Disponible'],
      ['SKI-06', 163, 'Head', 'Vert', 'Bas de gamme', 'Bon', 10, 'Oui', 'Disponible'],
      ['SKI-07', 163, "Wed'ze", 'Noir, vert', 'Bas de gamme', 'Bon', 10, 'Oui', 'Disponible'],
      ['SKI-08', 175, 'Elan Nexar E-Rise', 'Vert, gris, blanc', 'Moyenne gamme', 'Correct', 13, 'Oui', 'Disponible'],
      ['SKI-09', 180, 'Fischer', 'Rouge, blanc', 'Moyenne gamme', 'Bon', 13, 'Oui', 'Disponible'],
      ['SKI-10', 183, 'Völkl P60', 'Orange', 'Bas de gamme', 'Correct', 10, 'Oui', 'Disponible'],
      ['SKI-11', 184, 'Rossignol Pirate', 'Blanc, bleu', 'Bas de gamme', 'Bon', 10, 'Oui', 'Disponible']
    ],
    'Chaussures': [
      ['N°', 'Pointure (EU)', 'Mondopoint', 'Semelle (mm)', 'Marque', 'Coloris', 'Gamme', 'État', 'Prix week-end', 'Statut', 'Loué à', 'Contact', 'Date de sortie', 'Retour prévu', 'Remarques'],
      ['CHA-01', '35-36', '225-235', 278, 'Rossignol', 'Jaune, marron, paillettes', 'Très bas de gamme', 'Correct', 4, 'Disponible'],
      ['CHA-02', '37-38', '240-245', 283, 'Nordica', 'Blanc, rouge', 'Bas de gamme', 'Correct', 5, 'Disponible'],
      ['CHA-03', 38, 245, 288, 'Rossignol', 'Jaune fluo', 'Moyenne gamme', 'Correct', 7, 'Disponible'],
      ['CHA-04', '38-39', '250-255', 295, 'Fischer', 'Jaune, noir mat', 'Moyenne gamme', 'Bon', 7, 'Disponible'],
      ['CHA-05', '38-39', '250-255', 295, 'Salomon', 'Noir, blanc, petit arc-en-ciel', 'Bas de gamme', 'Correct', 5, 'Disponible'],
      ['CHA-06', 39, 255, 298, 'Lange Venus Air', 'Bleu marine', 'Bas de gamme', 'Correct', 5, 'Disponible'],
      ['CHA-07', 41, '', '330-335', 'Salomon', 'Noir, violet, rose fluo', 'Très bas de gamme', 'Mauvais', 3, 'Disponible'],
      ['CHA-08', '42-43', '270-275', 315, 'Nordica', 'Rouge, noir', 'Bas de gamme', 'Correct', 5, 'Disponible'],
      ['CHA-09', '43-44', '280-285', 325, "Wed'ze", 'Noir, bordeaux', 'Bas de gamme', 'Mauvais', 4, 'Disponible'],
      ['CHA-10', 44, '', '', 'Salomon', 'Bleu, gris', 'Haut de gamme', 'Très bon', 10, 'Disponible'],
      ['CHA-11', 44, 285, 328, 'Rossignol', 'Noir mat, orange fluo', 'Haut de gamme', 'Très bon', 10, 'Disponible'],
      ['CHA-12', 45, 295, '', 'Rossignol', 'Gris, rouge', 'Bas de gamme', 'Correct', 5, 'Disponible'],
      ['CHA-13', '46-47', '300-305', '', 'Salomon', 'Gris', 'Bas de gamme', 'Correct', 5, 'Disponible']
    ],
    'Bâtons': [
      ['N°', 'Longueur (cm)', 'Marque', 'État', 'Prix week-end', 'Statut', 'Loué à', 'Contact', 'Date de sortie', 'Retour prévu', 'Remarques'],
      ['BAT-01', '', '', '', 0, 'Disponible'], ['BAT-02', '', '', '', 0, 'Disponible'], ['BAT-03', '', '', '', 0, 'Disponible'],
      ['BAT-04', '', '', '', 0, 'Disponible'], ['BAT-05', '', '', '', 0, 'Disponible'], ['BAT-06', '', '', '', 0, 'Disponible'],
      ['BAT-07', '', '', '', 0, 'Disponible']
    ],
    'Casques': [
      ['N°', 'Taille', 'Marque', 'Coloris', 'Gamme', 'État', 'Prix week-end', 'Statut', 'Loué à', 'Contact', 'Date de sortie', 'Retour prévu', 'Remarques'],
      ['CAS-01', 'M', '', '', 'Moyenne à bas de gamme', 'Correct', 3, 'Disponible'],
      ['CAS-02', 'M', '', '', 'Moyenne à bas de gamme', 'Correct', 3, 'Disponible']
    ],
    'Snowboards': [
      ['N°', 'Taille (cm)', 'Marque', 'Coloris', 'Gamme', 'État', 'Prix week-end', 'Fixations', 'Statut', 'Loué à', 'Contact', 'Date de sortie', 'Retour prévu', 'Remarques'],
      ['SNO-01', '', 'Quechua', 'Bleu ciel', 'Bas de gamme', 'Bon', 11, '2 fixations', 'Disponible']
    ]
  };
};
