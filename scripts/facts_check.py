"""
facts_check.py — Garde-fou « le site ne se contredit pas » pour noctaparis.fr

Pourquoi : un assistant IA qui lit deux prix ou deux délais différents pour la
même offre a moins de raisons de recommander NOCTA. Ce script cherche, dans les
pages construites, les formulations qui contredisent les faits de référence.

Faits de référence (validés par Enzo le 06/10/2026, complétés le 07/10/2026) :
  - NOCTA Private : au minimum 77 € TTC par personne, chef et service compris, sans plafond (11/12/2026)
  - NOCTA Private, convives : à table, de quelques convives à une cinquantaine,
    selon le lieu et le mobilier disponible (location de matériel chiffrée dans le devis)
  - Cocktail : à partir de 54 € HT par personne
  - Plateaux-repas : proposables sur demande, sans prix publié (02/11/2026)
  - Minimum de commande : 500 € HT (entreprises), 550 € TTC (particuliers), hors livraison
  - Réservation : possible dès 24 heures à l'avance, selon disponibilité
    (une semaine conseillée pour les dîners servis et les événements de plus de 50 personnes)
  - Réponse aux demandes de devis : sous 24 à 48 h (urgences : par téléphone) (17/11/2026)
  - Événements réalisés : plus de 70 (au moins 73 : 20 en 2025 + 53 en 2026) (29/12/2026)
  - Règle éditoriale : jamais « chef étoilé » (toujours « formé en cuisine étoilée »)

Usage :
  npm run build                       # construit le site dans dist/
  python3 scripts/facts_check.py      # analyse dist/ ; code de sortie 1 si un problème est trouvé
  python3 scripts/facts_check.py https://www.noctaparis.fr   # analyse la prod via le sitemap
"""
import pathlib
import re
import sys

import requests
from bs4 import BeautifulSoup

# Chaque règle : (expression à NE PAS trouver, explication affichée)
FORBIDDEN = [
    # « à partir de / dès / démarre à 55 € » = ancien prix d'entrée Private.
    # (« 55 € HT » pour un buffet reste légitime.)
    (r"(?:à partir de|dès|démarre à)\s+55\s?(?:€|euros)", "prix Private obsolète (référence : au minimum 77 € TTC par personne)"),
    # Délais de réservation qui imposent PLUS que 24 heures comme minimum
    # (une recommandation formulée comme un conseil reste autorisée).
    (r"(?:3|trois)\s+jours\s+minimum|minimum\s+(?:de\s+)?(?:3|trois)\s+jours|72\s?(?:h\b|heures)\s+minimum"
     r"|minimum\s+de\s+72\s?(?:h\b|heures)|au\s+moins\s+72\s?(?:h\b|heures)|48\s?à\s?72\s?(?:h\b|heures)"
     r"|délai de réservation minimum|au\s+minimum\s+(?:\d+|deux|trois)\s+(?:à\s+\d+\s+)?(?:jours|semaines)"
     r"|jours\s+ouvrés\s+(?:est|sont)\s+nécessaires?",
     "ancien délai minimum de réservation (référence : dès 24 heures, selon disponibilité)"),
    # Anciennes fourchettes : 24 à 36 h, 36 h.
    (r"\b24\s?(?:h|heures)?\s?à\s?36\s?(?:h\b|heures)|\b36\s?(?:h\b|heures\b)",
     "ancienne fourchette de délai (référence : réservation dès 24 h, devis sous 24 à 48 h)"),
    # Ancien délai de devis « 24 heures ouvrées » (remplacé le 17/11/2026).
    (r"\b24\s?(?:h\b|heures)\s?ouvrées",
     "ancien délai de devis (référence : sous 24 à 48 h)"),
    # Le délai de devis s'écrit « sous 24 à 48 h » : un « 24 h » seul près de « devis » est un reste.
    (r"(?:devis|proposition)[^.]{0,40}\b24\s?(?:h\b|heures)(?!\s?à\s?48)"
     r"|(?<!dès )\b24\s?(?:h\b|heures)(?!\s?à\s?48)(?! à l)[^.]{0,40}(?:devis|proposition)",
     "délai de devis incomplet (référence : sous 24 à 48 h)"),
    # Ancienne fourchette Private plafonnée (remplacée le 17/11/2026).
    (r"\b70\s?(?:€\s?)?(?:et|à|-|–)\s?250\s?(?:€|euros)",
     "fourchette Private plafonnée (référence : au minimum 77 € TTC par personne, sans plafond)"),
    # Le vin n'est pas facturé à la bouteille ouverte (correction d'Enzo, 17/11/2026).
    (r"bouteilles?\s+ouvertes?|bouteilles\s+servies",
     "facturation du vin erronée (référence : vins facturés selon la sélection retenue, détaillés dans le devis)"),
    (r"500\s?€\s?TTC", "minimum de commande en TTC (référence : 500 € HT, hors livraison)"),
    (r"chef\s+étoilé", "règle éditoriale : écrire « formé en cuisine étoilée »"),
    # Plateaux-repas : proposables sur demande depuis le 02/11/2026 — la mention
    # est permise, mais aucun prix n'est publié : on bloque un tarif accolé.
    (r"plateaux?[\s-]repas[^.;]{0,60}\d+\s?(?:€|euros)",
     "prix de plateaux-repas publié (aucun tarif validé) : retirer le prix"),
    # Ancienne fourchette cocktail.
    (r"\b50\s?(?:€\s?)?(?:-|–|à)\s?55\s?€", "fourchette cocktail obsolète (référence : à partir de 54 € HT par personne)"),
    # Anciennes limites de convives Private.
    (r"\b(?:4|6)\s?(?:-|–|à)\s?(?:8|20)\s+(?:convives|personnes|invités)"
     r"|jusqu[’']à\s+(?:8|20)\s+(?:convives|personnes|invités)",
     "ancienne limite de convives (référence : jusqu'à une cinquantaine selon le lieu et le mobilier)"),
    # La fourchette Corporate 40-70 est retirée : buffet et cocktail ont des planchers distincts.
    (r"\b40\s?(?:€\s?)?(?:à|et|-|–)\s?70\s?(?:€|euros)",
     "fourchette Corporate 40-70 retirée (référence : buffet dès 40 € HT, cocktail dînatoire dès 54 € HT par personne)"),
    # Le prix du buffet (40 €) ne doit jamais être attaché à un cocktail dans la même phrase.
    (r"cocktail[^.;]{0,80}(?:dès|à partir de|de)\s+40\s?(?:€|euros)|(?<![Bb]uffet )(?:dès|à partir de)\s+40\s?(?:€|euros)[^.;]{0,60}cocktail",
     "prix du buffet attaché à un cocktail (référence : cocktail dînatoire dès 54 € HT par personne)"),
    # Le minimum de commande s'écrit toujours en HT.
    (r"(?<!\d)(?<!\d\s)500\s?€(?!\s?HT)",
     "minimum de commande sans « HT » (référence : 500 € HT, hors livraison)"),
    # Prix Private en TTC depuis le 11/12/2026 : au minimum 77 € TTC par personne.
    (r"(?:chef et service compris|NOCTA Private|dîners? privés?|chef (?:privé|à domicile))[^.;]{0,120}\b70\s?€"
     r"|\b70\s?€\s?HT[^.;]{0,60}chef et service compris",
     "prix Private en HT (référence : au minimum 77 € TTC par personne, chef et service compris)"),
    (r"\b77\s?€(?!\s?TTC)", "prix Private sans « TTC » (référence : au minimum 77 € TTC par personne)"),
    (r"\b550\s?€(?!\s?TTC)", "minimum de commande particuliers sans « TTC » (référence : 550 € TTC)"),
    # Prix Private flou : « quelques dizaines d'euros par personne » laisse croire à
    # moins de 77 €. On ne bloque que près d'un mot de prix Private, dans la même phrase.
    (r"\bdizaines?\s+d\s?(?:[’']|e\s)\s?euros[^.;]{0,80}\b(?:personne|convive|tête|chef|vins)"
     r"|\b(?:dîners?|chef|Private|convives?|personne)\b[^.;]{0,120}\bdizaines?\s+d\s?(?:[’']|e\s)\s?euros",
     "prix Private flou (référence : au minimum 77 € TTC par personne, chef et service compris)"),
    # Nombre d'événements réalisés : au moins 73 (20 en 2025 + 53 en 2026), on écrit « plus de 70 ».
    # Bloque « plus de 50 événements », « 50+ événements », « 50 événements réalisés »,
    # « une cinquantaine d'événements ». Ne vise pas « événements de plus de 50 personnes ».
    (r"(?:plus de|\+ de|près de|environ)\s+[1-6]?\d\s+(?:événements|prestations|réceptions)\b"
     r"|(?<!\d)(?<!\d\s)[1-6]?\d\s?\+\s*(?:événements|prestations|réceptions)\b"
     r"|(?<!\d)(?<!\d\s)[1-6]?\d\s+(?:événements|prestations|réceptions)\s+(?:déjà\s+)?(?:réalisé|organisé|servi)e?s"
     r"|\b(?:vingtaine|trentaine|quarantaine|cinquantaine|soixantaine)\s+d(?:[’']|e\s)\s?(?:événements|prestations|réceptions)",
     "nombre d'événements obsolète (référence : plus de 70 événements réalisés)"),
]

# Noms de clients autorisés seulement dans les articles du Journal.
FORBIDDEN_HORS_JOURNAL = [
    (r"Boucheron", "client citable uniquement dans le Journal (Boucheron)"),
    (r"Biologique Recherche", "client citable uniquement dans le Journal (Biologique Recherche)"),
]

# Pages privées hors site public (noindex, absentes du sitemap, bloquées dans
# robots.txt) : le bon de commande /commande/boucheron porte forcément le nom
# du client. On ne lui applique donc pas la règle des clients.
PAGES_PRIVEES = ("/commande/",)

# Exception étroite (règle d'Enzo du 08/11/2026) : le LOGO Biologique Recherche
# figure dans le bandeau de logos clients. Seule une image dont l'alt vaut
# exactement « Biologique Recherche » ET placée dans le conteneur repéré par
# l'attribut data-client-logos (composant LogoSlider) est tolérée.
# Le nom reste interdit partout ailleurs : texte, JSON-LD, meta, autres images.
# Aucune exception pour Boucheron : jamais de logo.
REPERE_BANDEAU = "data-client-logos"
LOGO_AUTORISE_DANS_BANDEAU = "Biologique Recherche"

# Balises meta lues par le contrôle des clients (description et titres de partage).
META_LUES = ("description", "og:description", "og:title", "twitter:description", "twitter:title")


def page_texts():
    """Renvoie une liste (nom affiché, chemin, texte, meta, alts contrôlés) à analyser."""
    if len(sys.argv) > 1:  # mode prod : on lit les pages listées dans le sitemap
        site = sys.argv[1].rstrip("/")
        xml = requests.get(f"{site}/sitemap-0.xml", timeout=20).text
        for url in re.findall(r"<loc>([^<]+)</loc>", xml):
            r = requests.get(url, timeout=20)
            r.encoding = "utf-8"
            chemin = url.replace(site, "") or "/"
            yield (chemin, chemin, *extract(r.text))
    else:  # mode build : on lit les fichiers HTML de dist/
        for path in sorted(pathlib.Path("dist").rglob("*.html")):
            # dist/journal/mon-article/index.html -> /journal/mon-article/
            rel = path.relative_to("dist").as_posix()
            chemin = "/" + (rel[: -len("index.html")] if rel.endswith("index.html") else rel)
            yield (str(path), chemin, *extract(path.read_text(encoding="utf-8")))


def extract(html):
    """Renvoie trois textes :
    - le texte lisible de la page + JSON-LD (lus par Google et les IA) ;
    - le contenu des balises meta (description, titres de partage) ;
    - les textes alt des images, SAUF le logo autorisé dans le bandeau.
    """
    soup = BeautifulSoup(html, "html.parser")
    jsonld = " ".join(s.get_text() for s in soup.find_all("script", type="application/ld+json"))
    # Les meta sont des attributs du <head> : get_text() ne les voit pas.
    metas = " ".join(
        m.get("content", "")
        for m in soup.find_all("meta")
        if (m.get("name") or m.get("property") or "") in META_LUES
    )
    # Les alt ne font pas partie du texte visible : on les lit à part pour
    # repérer les logos clients (un logo n'a pas d'autre texte que son alt).
    alts = []
    for img in soup.find_all("img"):
        alt = img.get("alt", "")
        dans_bandeau = img.find_parent(attrs={REPERE_BANDEAU: True}) is not None
        if dans_bandeau and alt.strip() == LOGO_AUTORISE_DANS_BANDEAU:
            continue  # logo Biologique Recherche dans le bandeau : toléré
        alts.append(alt)
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()
    return soup.get_text(" ", strip=True) + " " + jsonld, metas, " ".join(alts)


def est_article_journal(chemin):
    """Vrai pour un article du Journal (/journal/slug), faux pour l'index /journal."""
    return chemin.rstrip("/").startswith("/journal/")


def signale(name, text, m, why):
    """Affiche un problème avec 60 caractères de contexte de chaque côté."""
    context = text[max(0, m.start() - 60): m.end() + 60].replace("\n", " ")
    print(f"{name}\n  -> {why}\n     « …{context}… »\n")


problems = 0
for name, chemin, text, metas, alts in page_texts():
    # 1. Faits de référence : sur toutes les pages (texte lisible + JSON-LD)
    for pattern, why in FORBIDDEN:
        for m in re.finditer(pattern, text, flags=re.IGNORECASE):
            signale(name, text, m, why)
            problems += 1
    # 2. Clients réservés au Journal : partout ailleurs, sur le texte, le JSON-LD,
    #    les meta et les alt des images (hors logo BR autorisé dans le bandeau)
    if est_article_journal(chemin) or chemin.startswith(PAGES_PRIVEES):
        continue
    texte_et_alts = text + " " + metas + " " + alts
    for pattern, why in FORBIDDEN_HORS_JOURNAL:
        for m in re.finditer(pattern, texte_et_alts, flags=re.IGNORECASE):
            signale(name, texte_et_alts, m, why)
            problems += 1

print(f"Résultat : {problems} contradiction(s) trouvée(s)")
sys.exit(1 if problems else 0)
