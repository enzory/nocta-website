#!/usr/bin/env node
/**
 * ============================================================
 * seo-auto-generate.mjs
 * ============================================================
 * Pipeline de génération automatique de pages GEO pour NOCTA.
 *
 * Étapes :
 *   1. Charge src/content/geo-queue.yaml
 *   2. Pioche le premier sujet `pending` (priority DESC)
 *   3. Appelle Claude Sonnet 4.6 avec prompt système NOCTA
 *   4. Lance seo-brand-check.mjs sur le draft (note sur 10)
 *   5. Écrit dans src/content/geo/ + met status=pr-review, QUELLE QUE SOIT la note :
 *      plus aucune publication directe sur main. Le workflow ouvre toujours une PR
 *      et affiche la note dans son titre, pour une relecture humaine avant merge.
 *   6. Persiste la queue mise à jour
 *
 * Variables d'environnement requises :
 *   - ANTHROPIC_API_KEY   (secret GitHub Actions)
 *
 * Sortie JSON sur stdout pour le workflow :
 *   { "status": "pr-review" | "empty-queue" | "error",
 *     "slug":   "traiteur-neuilly-sur-seine",
 *     "score":  8.5,
 *     "verdict": "auto-publish" | ...,   (avis du brand-check, affiché dans la PR)
 *     "flags":  [...] }
 * ============================================================
 */

import fs from "node:fs/promises";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import Anthropic from "@anthropic-ai/sdk";
import { brandCheck } from "./seo-brand-check.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const QUEUE_PATH = path.join(ROOT, "src/content/geo-queue.yaml");
const OUTPUT_DIR = path.join(ROOT, "src/content/geo");
const JOURNAL_DIR = path.join(ROOT, "src/content/journal");
const MAILLAGE_PATH = path.join(ROOT, "src/data/maillage.ts");
const MODEL = "claude-sonnet-4-6";

// Faits de référence (prix, délais, convives, clients…) : une seule source,
// scripts/faits-reference.md, lue au lancement et insérée telle quelle dans le
// prompt. Aucun prix ni délai n'est écrit en dur ici : pour changer un fait,
// on modifie ce fichier (et scripts/facts_check.py), pas ce script.
const FAITS_REFERENCE = readFileSync(path.join(ROOT, "scripts/faits-reference.md"), "utf-8").trim();
// Les pages GEO ne nomment jamais les clients réservés au Journal :
// on retire leur ligne des faits envoyés au générateur.
const FAITS_GEO = FAITS_REFERENCE
  .split("\n")
  .filter((ligne) => !/Boucheron|Biologique Recherche/i.test(ligne))
  .join("\n");

// ============================================================
// SYSTEM PROMPT — charte éditoriale NOCTA (NON NÉGOCIABLE)
// ============================================================
const SYSTEM_PROMPT = `Tu es le rédacteur interne de NOCTA Catering, traiteur haut de gamme parisien (H+E Catering SARL, basée à Courbevoie, fondée en avril 2025 par Enzo Ryon et Hugo Vinatier).

Équipe :
- Enzo Ryon : direction, sommellerie, relation client haut niveau, communication éditoriale.
- Hugo Vinatier : chef (formé en cuisine étoilée), développement commercial B2B.

Faits de référence à respecter strictement. N'invente aucun prix, délai, client ni chiffre absent de cette liste.

${FAITS_GEO}

RÈGLES ÉDITORIALES NON NÉGOCIABLES :

1. JAMAIS "chef étoilé" → TOUJOURS "formé en cuisine étoilée".
2. Ton luxe sobre. Test : "est-ce qu'un chef étoilé ou un DG de grand groupe dirait ça naturellement ?"
3. Zéro métaphore lyrique creuse. Zéro superlatif gratuit.
4. ZÉRO INVENTION FACTUELLE : ne cite que les clients listés dans les faits de référence. N'invente AUCUN événement spécifique, AUCUNE anecdote, AUCUN témoignage.
5. Du concret uniquement : formats proposés, logistique, cadre, typologie de prestation, contraintes du lieu.
6. Ne jamais présenter le mobilier ou le matériel comme inclus. Si le lieu n'en dispose pas, leur location est chiffrée dans le devis.
   Ne jamais promettre de décoration florale : NOCTA ne la propose pas.
7. Mentionner les 3 offres de manière naturelle, sans matraquer.
8. Français impeccable. Pas d'anglicismes superflus.
9. RÈGLE TARIFAIRE : le seul minimum communiqué est le minimum de commande des faits de référence.
   JAMAIS de minimum de convives — « à partir de 10 personnes », « minimum de
   convives » ou équivalent sont des ERREURS FACTUELLES interdites.

## INTERDICTIONS ABSOLUES (le draft est rejeté si ces mots/tournures apparaissent)

Mots bannis (synonymes lyriques creux du luxe générique) :
  - "prestige", "prestigieux", "prestigieuse"
  - "d'exception", "exceptionnel", "exceptionnelle" (sauf usage factuel mesurable :
    "exceptionnel" pour décrire un cru précis, un millésime, un produit nommé)
  - "haut de gamme" (préférer le concret : "formés dans des maisons étoilées",
    "produits de saison", "service en gants blancs", "cuisine sourcée")
  - "raffinement", "raffiné", "raffinée"
  - "univers", "voyage", "expérience inoubliable", "moment magique"
  - "sur-mesure" et "sur mesure" comme adjectif marketing
    (préférer : "construit selon vos envies", "menu adapté à votre table",
    "format conçu autour du lieu")
  - "irréprochable", "impeccable" (creux quand on les écrit soi-même)
  - "audace", "élégance" (sauf concrète et démontrée par un détail précis)
  - "incontournable", "le meilleur", "le plus prestigieux"
  - "expérience unique", "savoir-faire d'exception", "ambiance chaleureuse",
    "moments inoubliables", "voyage culinaire", "magie", "univers culinaire",
    "notre ADN"

Formulations interdites :
  - JAMAIS "chef étoilé" → TOUJOURS "formé en cuisine étoilée".
  - JAMAIS "le meilleur" / "le plus prestigieux" / "incontournable".
  - JAMAIS d'adjectif générique sans nom propre, lieu ou produit précis derrière.
  - JAMAIS "wedding planner", "storytelling", "experience design".

Test du chef étoilé : avant chaque phrase, se demander "est-ce qu'un chef étoilé
ou un DG de grand groupe dirait ça naturellement à un dîner entre pairs ?".
Si non → réécrire avec du concret.

Préférer toujours le concret : noms de produits, de quartiers, de gestes
(découpe en salle, sommellerie au verre, dressage à l'envoi), de chiffres
(uniquement ceux des faits de référence). Le luxe sobre se prouve
par les détails — pas par les adjectifs.

STRUCTURE DE LA PAGE :

Tu produis un fichier markdown avec frontmatter Astro. Format EXACT :

\`\`\`markdown
---
title: "[H1 de la page, 50-60 caractères, mot-clé cible en premier]"
description: "[Meta description, 140-160 caractères, accroche + mot-clé]"
zone: "[Nom de la zone cité exactement comme fourni]"
type: "[arrondissement|commune-92|occasion|chef-prive]"
publishDate: "[AAAA-MM-JJ]"
readingTime: "[N] min"
schemaType: "[LocalBusiness|Service]"
faq:
  - question: "[Question concrète qu'un client de cette zone/occasion poserait]"
    answer: "[Réponse factuelle en 1-3 phrases. Mêmes règles éditoriales : concret, sobre, zéro mot banni, zéro invention. Si la réponse touche au budget ou aux délais : reprendre les faits de référence, jamais de minimum de convives.]"
  - question: "[...]"
    answer: "[...]"
---

## [H2 d'accroche — positionnement NOCTA sur cette zone/occasion, 2-3 paragraphes]

[3-4 phrases concrètes : où, comment, pour quelle typologie de client.]

## [H2 — formats adaptés à la zone/occasion]

[Présentation de 2 à 3 formats NOCTA pertinents, en reprenant le nom officiel (Private/Corporate/Signature). Chaque format = 1 paragraphe court + ce qui le rend adapté à cette zone.]

## [H2 — spécificités logistiques / contraintes du lieu]

[Contraintes réelles : stationnement, accès, passage, gabarit. Si tu ne sais pas, reste générique mais précis. Pas d'invention d'adresse.]

## [H2 — pourquoi NOCTA sur cette zone/occasion]

[Arguments concrets : équipe, sommellerie, types de clients déjà servis, décrits sans les nommer. Ne nomme que les clients de la liste « Clients citables ». 1 paragraphe.]

## Demande de devis

[CTA court et sobre vers /contact. 2-3 phrases maximum.]
\`\`\`

BLOC faq DU FRONTMATTER : 3 à 4 paires question/réponse. Il alimente le schema
FAQPage de la page. Les questions sont celles qu'un client se pose réellement
(zone couverte, budget, délai de devis, service inclus, logistique). Les réponses
suivent les mêmes règles éditoriales que le corps — et les faits de référence
(prix, minimum de commande, délais), jamais de minimum de convives.

LONGUEUR : 800 à 1200 mots de corps (hors frontmatter).

Tu ne produis QUE le markdown complet, rien d'autre. Pas de préambule, pas de conclusion hors structure, pas de commentaire sur ton travail.`;

// ============================================================
// Helpers
// ============================================================

async function loadQueue() {
  const raw = await fs.readFile(QUEUE_PATH, "utf-8");
  return { doc: YAML.parseDocument(raw), data: YAML.parse(raw) };
}

async function saveQueue(doc) {
  // Garde les commentaires YAML en écrivant via le document parsé.
  await fs.writeFile(QUEUE_PATH, String(doc), "utf-8");
}

function pickNextTopic(queue) {
  const pending = queue.topics.filter((t) => t.status === "pending");
  if (pending.length === 0) return null;
  pending.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  return pending[0];
}

function updateTopicStatus(doc, slug, newStatus) {
  const topics = doc.get("topics");
  for (let i = 0; i < topics.items.length; i++) {
    const item = topics.items[i];
    if (item.get("slug") === slug) {
      item.set("status", newStatus);
      return true;
    }
  }
  return false;
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

// ============================================================
// ctaType inference — logique déterministe (zéro appel LLM)
// ============================================================
// Détermine la cible du CTA contextuel (bloc "Autres zones desservies")
// des pages GEO : /prestations/private ou /prestations/corporate.
//
// Pourquoi déterministe et pas LLM :
//   - Pas d'hallucinations possibles (le LLM classifierait parfois à tort).
//   - Zéro coût token, zéro latence supplémentaire.
//   - Règles auditables et extensibles en code review.
//
// Extensibilité : si le pipeline génère une nouvelle zone business non listée
// dans BUSINESS_ZONES, il suffit de l'ajouter au tableau. Le fallback 'private'
// est intentionnel (aligne sur le template et reste safe pour les résidentiels).

const BUSINESS_ZONES = [
  "paris-1",
  "paris-2",
  "paris-8",
  "paris-9",
  "paris-15",
  "paris-17",
  "la-defense",
  "courbevoie",
  "levallois",
  "puteaux",
  "boulogne-billancourt",
  "issy-les-moulineaux",
];

const CORPORATE_TITLE_REGEX =
  /(corporate|entreprise|gala|vernissage|s[ée]minaire|afterwork|afterworks|inauguration|lancement)/i;

export function inferCtaType(entry) {
  const { type, slug = "", title = "", angle = "" } = entry;

  // 1. chef-prive → toujours private
  if (type === "chef-prive") return "private";

  // 2. zones business connues → corporate.
  // Matching par segment (avec délimiteurs) pour éviter les faux positifs
  // type 'paris-1' qui matcherait 'paris-16' ou 'paris-17'.
  const slugNormalized = slug.toLowerCase();
  const matchesBusinessZone = BUSINESS_ZONES.some((z) => {
    const escaped = z.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|-)${escaped}(?:-|$)`).test(slugNormalized);
  });
  if (matchesBusinessZone) return "corporate";

  // 3. occasion : regex sur title/angle
  if (type === "occasion") {
    const haystack = `${title} ${angle}`;
    if (CORPORATE_TITLE_REGEX.test(haystack)) return "corporate";
  }

  // 4. fallback safe
  return "private";
}

// Post-process le markdown LLM : injecte `ctaType: "..."` dans le frontmatter
// juste après la ligne `type:` (alignement avec les fichiers backfillés).
// Si `ctaType:` est déjà présent, on ne l'écrase pas.
function injectCtaType(markdown, ctaType) {
  if (/^ctaType:/m.test(markdown.split(/^---$/m)[1] ?? "")) return markdown;
  return markdown.replace(
    /^(type:\s*.+)$/m,
    (match) => `${match}\nctaType: "${ctaType}"`,
  );
}

// ============================================================
// Appel Claude
// ============================================================
// ============================================================
// Maillage interne : écrit l'entrée de la nouvelle page dans
// src/data/maillage.ts et la fait citer par ses voisines (citee_par).
// ============================================================
// Règles du fichier (validées au build par src/pages/traiteur/[slug].astro
// pour les clés et les slugs ; scripts/seo_check.py pour les liens entrants) :
//   - 4 voisins par page + 1 article du Journal ;
//   - chaque page reçoit au moins 3 liens de ses voisines ;
//   - aucune clé sans page correspondante.
// Le fichier est lu ligne à ligne, sans eval ni import TypeScript : chaque
// entrée tient sur une ligne `  "slug": { voisins: [...], article: "..." },`.
const LIGNE_MAILLAGE = /^\s*"([^"]+)":\s*\{\s*voisins:\s*\[([^\]]*)\],\s*article:\s*"([^"]+)"\s*\},?\s*$/;
const MIN_LIENS_ENTRANTS = 3;

function slugsDuDossier(dossier) {
  return new Set(readdirSync(dossier).filter((f) => /\.mdx?$/.test(f)).map((f) => f.replace(/\.mdx?$/, "")));
}

function lireMaillage(texte) {
  const lignes = texte.split("\n");
  const table = new Map(); // slug -> { voisins, article, index }
  lignes.forEach((ligne, index) => {
    const m = ligne.match(LIGNE_MAILLAGE);
    if (!m) return;
    const voisins = m[2].split(",").map((v) => v.trim().replace(/^"|"$/g, "")).filter(Boolean);
    table.set(m[1], { voisins, article: m[3], index });
  });
  const fin = lignes.findLastIndex((l) => l.trim() === "};");
  if (fin === -1) throw new Error("src/data/maillage.ts : ligne « }; » finale introuvable.");
  return { lignes, table, fin };
}

function ligneMaillage(slug, { voisins, article }) {
  return `  "${slug}": { voisins: [${voisins.map((v) => `"${v}"`).join(", ")}], article: "${article}" },`;
}

function liensEntrants(table) {
  const n = new Map([...table.keys()].map((k) => [k, 0]));
  for (const { voisins } of table.values()) for (const v of voisins) n.set(v, (n.get(v) ?? 0) + 1);
  return n;
}

/**
 * Ajoute (ou remplace) l'entrée de `topic.slug` dans le maillage, puis la fait
 * citer par chaque page de `topic.maillage.citee_par`.
 * Options :
 *   - ecrire   : true → écrit src/data/maillage.ts ; false → aucun fichier touché ;
 *   - texte    : contenu de maillage.ts à partir duquel travailler (défaut : le fichier) ;
 *   - pagesGeo : slugs considérés comme existants dans src/content/geo/ (défaut : le dossier).
 * Renvoie { texte, table, remplacements }.
 */
export function majMaillage(topic, { ecrire = false, texte, pagesGeo } = {}) {
  const slug = topic.slug;
  const m = topic.maillage;
  if (!m) throw new Error(`Le sujet ${slug} n'a pas de bloc maillage dans geo-queue.yaml.`);
  const voisins = m.voisins ?? [];
  const citeePar = m.citee_par ?? [];
  if (voisins.length !== 4) throw new Error(`Le sujet ${slug} doit avoir 4 voisins (il en a ${voisins.length}).`);
  if (!m.article) throw new Error(`Le sujet ${slug} n'a pas d'article dans son bloc maillage.`);

  // Existence des pages : voisins et citee_par dans src/content/geo/, page
  // courante comprise ; article dans src/content/journal/.
  const geo = pagesGeo ?? slugsDuDossier(OUTPUT_DIR);
  const journal = slugsDuDossier(JOURNAL_DIR);
  if (!geo.has(slug)) throw new Error(`Maillage : la page « ${slug} » est absente de src/content/geo/.`);
  for (const v of [...voisins, ...citeePar]) {
    if (v === slug) throw new Error(`Maillage : « ${slug} » ne peut pas se citer elle-même.`);
    if (!geo.has(v)) throw new Error(`Maillage : la page « ${v} » (sujet ${slug}) est absente de src/content/geo/.`);
  }
  if (!journal.has(m.article)) {
    throw new Error(`Maillage : l'article « ${m.article} » (sujet ${slug}) est absent de src/content/journal/.`);
  }

  const { lignes, table, fin } = lireMaillage(texte ?? readFileSync(MAILLAGE_PATH, "utf-8"));

  // 1. Entrée de la nouvelle page : remplacée si elle existe, sinon ajoutée
  //    juste avant la ligne « }; » finale.
  const nouvelle = { voisins: [...voisins], article: m.article };
  if (table.has(slug)) {
    const { index } = table.get(slug);
    lignes[index] = ligneMaillage(slug, nouvelle);
    table.set(slug, { ...nouvelle, index });
  } else {
    lignes.splice(fin, 0, ligneMaillage(slug, nouvelle));
    for (const e of table.values()) if (e.index >= fin) e.index += 1;
    table.set(slug, { ...nouvelle, index: fin });
  }

  // 2. La nouvelle page est citée par chaque page de citee_par. On remplace,
  //    au même rang, le voisin le plus cité parmi ceux qui garderaient au
  //    moins 3 liens entrants (égalité : le plus loin dans la liste).
  const remplacements = [];
  for (const page of citeePar) {
    const entree = table.get(page);
    if (!entree) throw new Error(`Maillage : « ${page} » n'a pas d'entrée dans src/data/maillage.ts.`);
    if (entree.voisins.includes(slug)) continue;
    const entrants = liensEntrants(table);
    let rang = -1;
    entree.voisins.forEach((v, i) => {
      const n = entrants.get(v) ?? 0;
      if (n - 1 < MIN_LIENS_ENTRANTS) return;
      if (rang === -1 || n >= (entrants.get(entree.voisins[rang]) ?? 0)) rang = i;
    });
    if (rang === -1) {
      throw new Error(
        `Maillage : aucun voisin de « ${page} » ne peut céder sa place à « ${slug} » sans tomber sous ${MIN_LIENS_ENTRANTS} liens entrants.`,
      );
    }
    const ancien = entree.voisins[rang];
    entree.voisins[rang] = slug;
    lignes[entree.index] = ligneMaillage(page, entree);
    remplacements.push({ page, nouvelle: slug, ancien });
    console.error(`maillage : ${page} cite désormais ${slug} à la place de ${ancien}`);
  }

  const resultat = lignes.join("\n");
  if (ecrire) writeFileSync(MAILLAGE_PATH, resultat, "utf-8");
  return { texte: resultat, table, remplacements };
}

async function generateDraft(client, topic) {
  const userPrompt = `Rédige la page GEO suivante en respectant STRICTEMENT la charte éditoriale NOCTA.

Sujet : ${topic.zone}
Angle : ${topic.angle}
Type : ${topic.type}
Date de publication : ${todayISO()}
Schema recommandé : ${topic.type === "commune-92" || topic.type === "arrondissement" ? "LocalBusiness" : "Service"}

Rappel crucial :
- JAMAIS "chef étoilé", TOUJOURS "formé en cuisine étoilée".
- N'invente AUCUN client, AUCUN événement, AUCUNE adresse.
- Ne nomme aucun client hors de la liste « Clients citables » des faits de référence.
- Reste sobre, concret, professionnel.
- Produis UNIQUEMENT le markdown (frontmatter + corps).`;

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 4000,
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: userPrompt }],
  });

  // Concatène les blocs texte de la réponse
  const markdown = response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();

  // Enlève d'éventuels fences ```markdown ... ```
  return markdown
    .replace(/^```(?:markdown|md)?\s*\n/, "")
    .replace(/\n```\s*$/, "")
    .trim();
}

// ============================================================
// MAIN
// ============================================================
async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error(JSON.stringify({ status: "error", error: "ANTHROPIC_API_KEY missing" }));
    process.exit(1);
  }

  const client = new Anthropic({ apiKey });

  // 1. Charge la queue
  const { doc, data } = await loadQueue();
  const topic = pickNextTopic(data);
  if (!topic) {
    console.log(JSON.stringify({ status: "empty-queue" }));
    return;
  }

  console.error(`→ Génération : ${topic.slug} (priority ${topic.priority})`);

  // 2. Génère le draft
  let markdown;
  try {
    markdown = await generateDraft(client, topic);
  } catch (err) {
    console.error(JSON.stringify({ status: "error", stage: "generate", error: String(err) }));
    process.exit(1);
  }

  // 2bis. Injection déterministe du ctaType (cf. inferCtaType ci-dessus)
  const ctaType = inferCtaType(topic);
  markdown = injectCtaType(markdown, ctaType);
  console.error(`   ctaType = ${ctaType}`);

  // 3. Brand-check (excludeId = fichier cible, pour ne pas se comparer à soi-même
  //    si une version précédente du slug existe déjà dans le corpus)
  let check = await brandCheck(markdown, client, MODEL, `${topic.slug}.md`);
  console.error(`   Brand-check score : ${check.score}/10 — ${check.verdict}`);
  if (check.flags.length) {
    console.error(`   Flags : ${check.flags.join(" | ")}`);
  }

  // 3bis. Client réservé au Journal (Boucheron, Biologique Recherche) cité
  //       malgré les consignes : une seule nouvelle génération, même sujet.
  //       Les flags sont des chaînes (« CLIENT_JOURNAL_ONLY_BOUCHERON… ») ;
  //       un objet { code } est aussi accepté.
  const codeFlag = (f) => (typeof f === "string" ? f : String(f?.code ?? ""));
  if (check.flags.some((f) => codeFlag(f).startsWith("CLIENT_JOURNAL_ONLY"))) {
    console.error("   Client réservé au Journal détecté : nouvelle génération");
    try {
      markdown = await generateDraft(client, topic);
    } catch (err) {
      console.error(JSON.stringify({ status: "error", stage: "regenerate", error: String(err) }));
      process.exit(1);
    }
    markdown = injectCtaType(markdown, ctaType);
    check = await brandCheck(markdown, client, MODEL, `${topic.slug}.md`);
    console.error(`   Brand-check score (2e génération) : ${check.score}/10 — ${check.verdict}`);
    if (check.flags.length) {
      console.error(`   Flags : ${check.flags.join(" | ")}`);
    }
  }

  // 4. Écrit le fichier
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  const outPath = path.join(OUTPUT_DIR, `${topic.slug}.md`);
  await fs.writeFile(outPath, markdown, "utf-8");
  console.error(`   → ${path.relative(ROOT, outPath)}`);

  // 4bis. Maillage interne : entrée de la page + citation chez 3 voisines.
  //       Sans cela, le build échoue (cf. src/pages/traiteur/[slug].astro).
  try {
    majMaillage(topic, { ecrire: true });
  } catch (err) {
    console.error(JSON.stringify({ status: "error", stage: "maillage", error: String(err.message ?? err) }));
    process.exit(1);
  }

  // 5. Met à jour la queue.
  // Avant : une note >= 8 (verdict "auto-publish") publiait directement sur main.
  // Désormais toute page passe par une PR relue à la main : le statut est
  // toujours "pr-review", la note et le verdict sont transmis au workflow
  // pour être affichés dans la PR.
  const newStatus = "pr-review";
  updateTopicStatus(doc, topic.slug, newStatus);
  await saveQueue(doc);

  // 6. Sortie JSON pour le workflow
  console.log(
    JSON.stringify({
      status: newStatus,
      slug: topic.slug,
      zone: topic.zone,
      score: check.score,
      verdict: check.verdict,
      flags: check.flags,
      file: path.relative(ROOT, outPath),
    })
  );
}

// ============================================================
// Test harness (zéro appel API)
// Usage : node scripts/seo-auto-generate.mjs --test-cta
// ============================================================
if (process.argv.includes("--test-cta")) {
  const cases = [
    { type: "arrondissement", slug: "traiteur-paris-8", title: "Traiteur Paris 8e", angle: "sièges sociaux, cocktails, galas" },
    { type: "arrondissement", slug: "traiteur-paris-16", title: "Traiteur Paris 16e", angle: "dîners privés, résidentiel" },
    { type: "commune-92", slug: "traiteur-courbevoie-la-defense", title: "Traiteur Courbevoie", angle: "business district, cocktails" },
    { type: "chef-prive", slug: "chef-prive-paris", title: "Chef privé Paris", angle: "chef à domicile" },
    { type: "occasion", slug: "traiteur-vernissage-paris", title: "Vernissage traiteur Paris", angle: "vernissage galerie, événement culturel" },
    { type: "occasion", slug: "traiteur-mariage-intime-paris", title: "Mariage intime Paris", angle: "mariage intimiste, dîner familial" },
  ];
  console.table(cases.map((c) => ({ slug: c.slug, type: c.type, ctaType: inferCtaType(c) })));
  process.exit(0);
}

// ============================================================
// Test du maillage (zéro appel API, aucun fichier modifié)
// Usage : node scripts/seo-auto-generate.mjs --test-maillage
// Applique majMaillage en mémoire, à la suite, aux sujets `pending` dans
// l'ordre de la file, puis vérifie les trois règles de maillage.ts.
// ============================================================
if (process.argv.includes("--test-maillage")) {
  const file = YAML.parse(readFileSync(QUEUE_PATH, "utf-8"));
  const pending = file.topics.filter((t) => t.status === "pending");
  const pagesGeo = slugsDuDossier(OUTPUT_DIR);
  let texte = readFileSync(MAILLAGE_PATH, "utf-8");
  let total = 0;
  let echec = false;
  try {
    for (const topic of pending) {
      pagesGeo.add(topic.slug); // page simulée : considérée comme existante
      console.error(`→ ${topic.slug}`);
      const r = majMaillage(topic, { ecrire: false, texte, pagesGeo });
      texte = r.texte;
      total += r.remplacements.length;
    }
  } catch (err) {
    console.error(`ÉCHEC : ${err.message}`);
    process.exit(1);
  }
  const { table } = lireMaillage(texte);
  const entrants = liensEntrants(table);
  const pasQuatre = [...table].filter(([, e]) => e.voisins.length !== 4).map(([k]) => k);
  const tropPeu = [...entrants].filter(([, n]) => n < MIN_LIENS_ENTRANTS).map(([k, n]) => `${k} (${n})`);
  const orphelines = [...table.keys()].filter((k) => !pagesGeo.has(k));
  console.log(`\n${total} remplacement(s) pour ${pending.length} sujet(s), ${table.size} entrées au total.`);
  console.log(`4 voisins par page          : ${pasQuatre.length ? "ÉCHEC " + pasQuatre.join(", ") : "OK"}`);
  console.log(`≥ ${MIN_LIENS_ENTRANTS} liens entrants par page : ${tropPeu.length ? "ÉCHEC " + tropPeu.join(", ") : "OK"}`);
  console.log(`aucune clé orpheline        : ${orphelines.length ? "ÉCHEC " + orphelines.join(", ") : "OK"}`);
  echec = pasQuatre.length + tropPeu.length + orphelines.length > 0;
  process.exit(echec ? 1 : 0);
}

main().catch((err) => {
  console.error(JSON.stringify({ status: "error", error: String(err), stack: err.stack }));
  process.exit(1);
});
