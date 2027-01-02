// src/data/receptions.ts
// Réceptions présentées sur /receptions — source unique de la liste et des pages
// de détail (/receptions/<slug>). Ajouter une réception = ajouter une entrée ici.
//
// Règles : uniquement ce qui a été servi, sans prix, sans nom de client,
// sans quantité de bouteilles. En cas de doute, omettre.

export interface Plat {
  temps?: string;   // « Entrée », « Plat »… au-dessus du plat
  plat: string;
  detail?: string;
  variante?: string; // version servie à un régime particulier
  note?: string;    // annotation manuscrite
}

export interface Partie {
  titre: string;
  intro?: string;
  plats: Plat[];
  texte?: string;   // phrase en fin de partie
}

export interface Reception {
  slug: string;
  date: string;
  convives: number;
  titre: string;
  resume: string;       // texte de la liste
  titreSeo: string;
  description: string;  // meta description
  lienDevis: string;
  parties: Partie[];
}

// De la plus récente à la plus ancienne.
export const receptions: Reception[] = [
  {
    slug: 'cocktail-salle-gaveau-17-decembre',
    date: 'Jeudi 17 décembre 2026',
    convives: 80,
    titre: 'Cocktail à la Salle Gaveau',
    resume: 'Six bouchées par personne, servies au plateau avant le concert, puis le champagne à l’entracte.',
    titreSeo: 'Cocktail à la Salle Gaveau, 17 décembre 2026 | NOCTA',
    description: 'Les bouchées et les boissons d’un cocktail de 80 convives servi par NOCTA à la Salle Gaveau, à Paris, le jeudi 17 décembre 2026.',
    lienDevis: '/contact?projet=corporate',
    parties: [
      {
        titre: 'Les bouchées',
        intro: 'Six par personne, servies au plateau avant le concert.',
        plats: [
          { plat: 'Gougère au comté' },
          { plat: 'Tartelette champignons-thym' },
          { plat: 'Blinis au saumon fumé' },
          { plat: 'Tartelette avocat-passion' },
          { plat: 'Croque-truffe' },
          { plat: 'Pain d’épices', detail: 'Foie gras, chutney de figues' },
        ],
      },
      {
        titre: 'Les boissons',
        plats: [
          { plat: 'Champagne Extra Brut', detail: 'Olivier Marteaux', note: 'aussi à l’entracte' },
          { plat: 'Vouvray blanc' },
          { plat: 'Altura 350 rouge' },
          { plat: 'Citronnade maison et eaux infusées' },
        ],
      },
    ],
  },
  {
    slug: 'diner-anniversaire-appartement-27-novembre',
    date: 'Vendredi 27 novembre 2026',
    convives: 16,
    titre: 'Dîner d’anniversaire dans un appartement',
    resume: 'Six amuse-bouches à l’apéritif, un carpaccio de bar, une pintade fermière d’Auvergne avec tombée d’épinards et carottes glacées, puis un chariot de quatre desserts choisis par les hôtes.',
    titreSeo: 'Dîner d’anniversaire en appartement, Paris 2026 | NOCTA',
    description: 'Le menu d’un dîner d’anniversaire de 16 convives servi par NOCTA dans un appartement parisien, le vendredi 27 novembre 2026.',
    lienDevis: '/contact?projet=private',
    parties: [
      {
        titre: 'L’apéritif',
        intro: 'Six amuse-bouches par personne.',
        plats: [
          { plat: 'Tartelette foie gras, confiture de figue', note: 'deux par personne' },
          { plat: 'Gougère au vieux comté', note: 'deux par personne' },
          { plat: 'Blini au saumon, crème montée' },
          { plat: 'Tartelette avocat-passion' },
        ],
      },
      {
        titre: 'Le dîner',
        plats: [
          { temps: 'Entrée', plat: 'Carpaccio de bar', detail: 'Fruit de la passion, baies roses' },
          { temps: 'Plat', plat: 'Pintade fermière d’Auvergne', detail: 'Tombée d’épinards, carottes glacées, jus de volaille aux graines de moutarde, condiment praliné noisette' },
        ],
      },
      {
        // Desserts choisis par le client : ne les attribuer ni à NOCTA ni à un pâtissier.
        titre: 'Le chariot de desserts',
        intro: 'Quatre desserts choisis par les hôtes.',
        plats: [
          { plat: 'Tarte Marrakech' },
          { plat: 'Tarte Tatin yuzu' },
          { plat: 'Flan pâtissier vanille' },
          { plat: 'Bûche millefeuille' },
        ],
      },
      {
        titre: 'Le pain et le fromage',
        plats: [
          { plat: 'Pain de Maxime Frédéric' },
          { plat: 'Fromage de Laurent Dubois' },
        ],
      },
      {
        // Phrase validée par Enzo : ne pas reformuler.
        titre: 'Les vins',
        intro: 'Champagne et rouges de la cave des hôtes, Châteauneuf-du-Pape blanc 2023 du Clos du Mont-Olivet apporté par NOCTA.',
        plats: [],
      },
    ],
  },
  {
    slug: 'diner-216-faubourg-19-novembre',
    date: 'Jeudi 19 novembre 2026',
    convives: 14,
    titre: 'Dîner privé au 216 Faubourg',
    resume: 'Deux bouchées à l’arrivée, puis un œuf parfait aux girolles, un magret de canard et une pavlova saveur Tatin.',
    titreSeo: 'Dîner privé au 216 Faubourg, 19 novembre 2026 | NOCTA',
    description: 'Le menu et les vins d’un dîner privé de 14 convives servi par NOCTA au 216 Faubourg, à Paris, le jeudi 19 novembre 2026.',
    lienDevis: '/contact?projet=private',
    parties: [
      {
        titre: 'Les bouchées',
        intro: 'Deux par personne, à l’arrivée.',
        plats: [
          { plat: 'Gougère au comté' },
          { plat: 'Endive, houmous, noix', variante: 'En version végétarienne : betterave, crème de betterave au sésame' },
        ],
      },
      {
        titre: 'Le menu',
        plats: [
          { temps: 'Entrée', plat: 'Œuf parfait', detail: 'Girolles, sabayon balsamique' },
          { temps: 'Plat', plat: 'Magret de canard', detail: 'Sauce cassis, légumes d’automne' },
          { temps: 'Dessert', plat: 'Pavlova saveur Tatin' },
        ],
      },
      {
        // Le sabayon et la pavlova du menu contenaient du lait : ne pas écrire
        // « sans lait » à côté. L'allergie est dite une seule fois sur la page.
        titre: 'Les assiettes adaptées',
        intro: 'Trois convives sur quatorze avaient besoin d’autre chose : aucun ne mangeait de viande, deux ne mangeaient pas non plus de produits de la mer, et le troisième avait une allergie au lait.',
        plats: [
          { temps: 'Entrée', plat: 'Poireau étuvé', detail: 'Champignons, œuf parfait, pain brûlé', note: 'pour un convive' },
          { temps: 'Plat', plat: 'Betterave rôtie', detail: 'Sauce cassis, légumes d’automne', note: 'pour les trois' },
          { temps: 'Dessert', plat: 'Pavlova, yaourt coco, poire pochée', note: 'pour un convive' },
        ],
        texte: 'Pour le reste, ils ont mangé comme toute la table. Un autre convive ne mangeait pas de porc : le menu lui convenait tel quel.',
      },
      {
        titre: 'Les vins',
        plats: [
          { plat: 'Beaujolais-Villages blanc 2024', detail: 'Jean-Claude Lapalu' },
          { plat: 'Terrasses du Larzac rouge 2021', detail: 'Domaine du Pas de l’Escalette' },
        ],
      },
    ],
  },
];
