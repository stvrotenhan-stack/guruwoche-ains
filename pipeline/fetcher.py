"""
Smart Content Router & Qualitäts-Gate für die Notfallguru-Woche.

Behebt alle Schwachstellen des alten Scrapers:
- Nutzt offizielle Wissenschafts-APIs (Crossref & Europe PMC) für DOI-Paper
- Nutzt Playwright (echten Browser) als Fallback bei JavaScript-Portalen (AWMF) & Bot-Schutz (403)
- Intelligenter PDF-Scanner statt blindem Abbruch nach Seite 15
- YouTube-Untertitel-/Transkript-Abruf (falls Paket installiert)
- Striktes Qualitäts-Gate gegen leere Seiten, Redirects und versteckte Blockaden
"""

from __future__ import annotations

import io
import re
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

import requests
from bs4 import BeautifulSoup

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/130.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7",
}

GARBAGE_MARKERS = (
    "just a moment",
    "enable javascript",
    "checking your browser",
    "access denied",
    "redirecting",
    "please verify you are a human",
    "cloudflare",
)

CLINICAL_PDF_KEYWORDS = (
    "empfehlung",
    "kernaussage",
    "zusammenfassung",
    "therapie",
    "dosierung",
    "akut",
    "notfall",
    "algorithmus",
    "statement",
    "konsens",
    "red flag",
    "indikation",
    "kontraindikation",
    "behandlung",
)


def classify_url(url: str, teaser_text: str = "") -> str:
    """Typisiert einen Ziel-Link nach unseren Content-Routing-Regeln."""
    u = url.lower()
    t = teaser_text.lower()

    if any(k in u for k in ("surveymonkey", "umfrage", "webinare", "zoom.us", "eventbrite")):
        return "survey_or_event"
    if any(k in t for k in ("umfrage", "webinar", "jahrestagung", "kongress", "forum notfallmedizin")):
        return "survey_or_event"
    if "awmf.org" in u:
        return "awmf_guideline"
    if any(k in u for k in ("youtube.com", "youtu.be")):
        return "youtube"
    if any(k in u for k in ("podigee.io", "spotify.com/episode", "podcasts.apple.com", "podcast")):
        return "podcast"
    if "notfallguru.de" in u:
        return "notfallguru_internal"
    if any(
        k in u
        for k in (
            "doi.org",
            "frontiersin.org",
            "link.springer.com",
            "pubmed.ncbi.nlm.nih.gov",
            "pmc.ncbi.nlm.nih.gov",
            "europepmc.org",
            "nejm.org",
            "thelancet.com",
            "sciencedirect.com",
            "onlinelibrary.wiley.com",
            "bmj.com",
            "jamanetwork.com",
            "nature.com",
        )
    ):
        return "scientific_paper"
    return "foamed_blog"


def extract_doi(url: str, html: str = "") -> Optional[str]:
    """Extrahiert eine DOI aus URL oder HTML-Metadaten."""
    pattern = r"(10\.\d{4,9}/[-._;()/:A-Za-z0-9]+)"
    m = re.search(pattern, urllib.parse.unquote(url))
    if m:
        return m.group(1).rstrip("/full").rstrip("/pdf").rstrip(".")
    if html:
        m2 = re.search(r'name=["\']citation_doi["\']\s+content=["\']([^"\']+)["\']', html, re.I)
        if m2:
            return m2.group(1).strip()
    return None


def fetch_scientific_metadata(doi: str) -> Dict[str, Any]:
    """Fragt Crossref & Europe PMC ab – stabil und immun gegen HTML-Layoutänderungen."""
    meta: Dict[str, Any] = {"doi": doi, "authors": [], "abstract": "", "journal": "", "published": ""}
    try:
        r = requests.get(f"https://api.crossref.org/works/{urllib.parse.quote(doi)}", timeout=10)
        if r.status_code == 200:
            msg = r.json().get("message", {})
            titles = msg.get("title", [])
            if titles:
                meta["title"] = titles[0]
            journals = msg.get("container-title", [])
            if journals:
                meta["journal"] = journals[0]
            authors = []
            for a in msg.get("author", [])[:8]:
                name = f"{a.get('given', '')} {a.get('family', '')}".strip()
                if name:
                    authors.append(name)
            meta["authors"] = authors
            if msg.get("abstract"):
                meta["abstract"] = BeautifulSoup(msg["abstract"], "lxml").get_text(" ", strip=True)
            issued = msg.get("issued", {}).get("date-parts", [[]])[0]
            if issued:
                meta["published"] = "-".join(str(x) for x in issued)
    except Exception:
        pass

    # Europe PMC liefert oft sauberere Abstracts & Open-Access-Hinweise
    try:
        epmc_url = (
            "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
            f"?query=DOI:{urllib.parse.quote(doi)}&format=json&resultType=core"
        )
        r2 = requests.get(epmc_url, timeout=10)
        if r2.status_code == 200:
            results = r2.json().get("resultList", {}).get("result", [])
            if results:
                rec = results[0]
                if not meta["abstract"] and rec.get("abstractText"):
                    meta["abstract"] = BeautifulSoup(rec["abstractText"], "lxml").get_text(" ", strip=True)
                if not meta["journal"] and rec.get("journalTitle"):
                    meta["journal"] = rec["journalTitle"]
                if not meta["authors"] and rec.get("authorString"):
                    meta["authors"] = [rec["authorString"]]
                meta["is_open_access"] = rec.get("isOpenAccess") == "Y"
                if rec.get("pmcid"):
                    meta["pmcid"] = rec["pmcid"]
    except Exception:
        pass

    return meta


def fetch_html_with_playwright(url: str, wait_ms: int = 3500) -> Tuple[str, str]:
    """Lädt JavaScript-lastige oder Bot-geschützte Seiten über echten Headless-Browser."""
    try:
        from playwright.sync_api import sync_playwright

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(user_agent=HEADERS["User-Agent"], locale="de-DE")
            page = context.new_page()
            page.goto(url, wait_until="domcontentloaded", timeout=25000)
            page.wait_for_timeout(wait_ms)
            final_url = page.url
            html = page.content()
            browser.close()
            return final_url, html
    except Exception as e:
        print(f"     [Playwright Fallback Hinweis] {e}")
        return url, ""


def extract_smart_pdf_text(pdf_bytes: bytes, max_chars: int = 24000) -> Tuple[str, str]:
    """
    Intelligenter PDF-Scanner für lange Leitlinien:
    Statt nach Seite 15 blind abzubrechen, bewertet der Scanner bis zu 80 Seiten
    nach medizinischen Kernbegriffen (Empfehlungen, Dosierungen, Therapie, Akutmanagement).
    """
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(pdf_bytes))
    total_pages = len(reader.pages)
    scored_pages: List[Tuple[int, int, str]] = []

    scan_limit = min(total_pages, 80)
    for idx in range(scan_limit):
        txt = (reader.pages[idx].extract_text() or "").strip()
        if len(txt) < 80:
            continue
        lower = txt.lower()
        score = sum(lower.count(kw) * 3 for kw in CLINICAL_PDF_KEYWORDS)
        # Bevorzuge frühe Zusammenfassungs-Seiten leicht, aber nicht blind Deckblätter
        if idx in (1, 2, 3, 4):
            score += 2
        scored_pages.append((score, idx, txt))

    # Wähle Top-Seiten nach klinischem Informationsgehalt und sortiere sie wieder in Lesereihenfolge
    scored_pages.sort(key=lambda x: x[0], reverse=True)
    selected = sorted(scored_pages[:14], key=lambda x: x[1])

    chunks = [f"[PDF-Seite {idx + 1}/{total_pages}]\n{txt}" for _, idx, txt in selected]
    combined = "\n\n".join(chunks)[:max_chars]
    note = f"PDF ausgewertet ({len(selected)} klinisch relevanteste von {total_pages} Seiten gescannt)"
    return combined, note


def clean_article_html(html: str) -> Tuple[str, str, List[str], List[str]]:
    """Extrahiert bereinigten Haupttext, Titel, Tabellen-Texte und Autoren aus HTML."""
    soup = BeautifulSoup(html, "lxml")

    authors = [m.get("content", "").strip() for m in soup.find_all("meta", {"name": "citation_author"}) if m.get("content")]
    og_title_el = soup.find("meta", property="og:title")
    og_title = og_title_el.get("content", "").strip() if og_title_el and og_title_el.get("content") else ""

    for tag in soup.find_all(["nav", "header", "footer", "aside", "script", "style", "noscript", "form", "svg", "iframe"]):
        tag.decompose()

    # Nur echte Sidebar/Kommentar-Container entfernen – niemals äußere Layout-Wrapper wie "has-sidebar" oder "content-sidebar-wrap"!
    noisy_re = re.compile(r"^(?:comments?|sidebar|widget|cookie|newsletter|share-buttons|related-posts)(?:[-_].*)?$", re.I)
    for noisy in list(soup.find_all(["div", "section"])):
        if not getattr(noisy, "attrs", None):
            continue
        classes = noisy.get("class") or []
        if any(noisy_re.match(c) for c in classes) and not any(
            keep in " ".join(classes).lower() for keep in ("content", "main", "article", "entry", "post-body", "wrapper")
        ):
            noisy.decompose()

    main_container = (
        soup.find("div", class_=re.compile(r"c-article-body|entry-content|post-content|article-body|rich-text", re.I))
        or soup.find("article")
        or soup.find("main")
        or soup.body
        or soup
    )

    h1_el = main_container.find("h1") or soup.find("h1")
    h1_text = h1_el.get_text(" ", strip=True) if h1_el else ""
    title_tag = soup.find("title")
    title = h1_text if (h1_text and h1_text.lower() not in ("sidebar", "menu", "navigation")) else (
        og_title or (title_tag.get_text(" ", strip=True) if title_tag else "")
    )

    tables_text: List[str] = []
    for tbl in main_container.find_all("table")[:4]:
        rows = []
        for tr in tbl.find_all("tr")[:15]:
            cells = [c.get_text(" ", strip=True) for c in tr.find_all(["th", "td"])]
            if any(cells):
                rows.append(" | ".join(cells))
        if rows:
            tables_text.append("\n".join(rows))

    paragraphs = []
    for el in main_container.find_all(["h2", "h3", "h4", "p", "li"]):
        txt = el.get_text(" ", strip=True)
        if len(txt) >= 20:
            prefix = "## " if el.name in ("h2", "h3") else ""
            paragraphs.append(f"{prefix}{txt}")

    # Duplikate entfernen unter Erhalt der Reihenfolge
    seen = set()
    deduped = []
    for p in paragraphs:
        if p not in seen:
            seen.add(p)
            deduped.append(p)

    full_text = "\n\n".join(deduped)[:24000]
    return title, full_text, authors, tables_text


def looks_like_garbage(text: str) -> bool:
    """Qualitäts-Gate: Erkennt Bot-Blockaden, Redirect-Hüllen und leere Seiten."""
    stripped = text.strip()
    if len(stripped) < 350:
        return True
    lower = stripped[:1000].lower()
    if any(marker in lower for marker in GARBAGE_MARKERS) and len(stripped) < 1500:
        return True
    return False


def fetch_youtube_transcript(url: str) -> Tuple[str, str]:
    """Versucht YouTube-Untertitel/Transkript über youtube_transcript_api auszulesen."""
    m = re.search(r"(?:v=|youtu\.be/)([A-Za-z0-9_-]{11})", url)
    if not m:
        return "", "Keine gültige YouTube-Video-ID erkannt"
    video_id = m.group(1)
    try:
        from youtube_transcript_api import YouTubeTranscriptApi

        transcript_list = YouTubeTranscriptApi.get_transcript(video_id, languages=["de", "en"])
        text = " ".join(chunk["text"] for chunk in transcript_list)
        return text[:20000], f"YouTube-Transkript erfolgreich ausgelesen ({len(text)} Zeichen)"
    except ImportError:
        return "", "youtube-transcript-api nicht installiert (nur Metadaten erfasst)"
    except Exception as e:
        return "", f"Kein YouTube-Transkript verfügbar ({type(e).__name__})"


def scrape_single_source(url: str, teaser_text: str) -> Dict[str, Any]:
    """Routet eine Quelle intelligent, prüft die Qualität und erstellt ein transparentes Audit."""
    route = classify_url(url, teaser_text)
    print(f"  -> [{route}] {url}")

    record: Dict[str, Any] = {
        "url": url,
        "final_url": url,
        "route": route,
        "title": "",
        "authors": [],
        "journal": "",
        "published_date": "",
        "doi": None,
        "secondary_url": None,
        "abstract": "",
        "full_text": "",
        "tables": [],
        "access_status": "blocked",
        "audit_note": "",
    }

    # 1. Sonderformate (Umfragen, Webinare, Kongresse) -> Kompakter Praxis-Ticker
    if route == "survey_or_event":
        try:
            r = requests.get(url, headers=HEADERS, timeout=10)
            if r.status_code == 200:
                t, txt, _, _ = clean_article_html(r.text)
                record["title"] = t
                record["full_text"] = txt[:3000]
        except Exception:
            pass
        record["access_status"] = "ticker"
        record["audit_note"] = "Sonderformat (Umfrage/Fortbildung) – kompakt als Praxis-Ticker erfasst"
        return record

    # 2. YouTube -> Transkript + Metadaten
    if route == "youtube":
        transcript, note = fetch_youtube_transcript(url)
        try:
            r = requests.get(url, headers=HEADERS, timeout=10)
            if r.status_code == 200:
                soup = BeautifulSoup(r.text, "lxml")
                og_t = soup.find("meta", property="og:title")
                og_d = soup.find("meta", property="og:description")
                record["title"] = og_t["content"] if og_t and og_t.get("content") else ""
                record["abstract"] = og_d["content"] if og_d and og_d.get("content") else ""
        except Exception:
            pass
        if len(transcript) > 400:
            record["full_text"] = transcript
            record["access_status"] = "fulltext"
            record["audit_note"] = note
        else:
            record["access_status"] = "abstract_only"
            record["audit_note"] = note
        return record

    # 3. Wissenschaftliche Paper -> Zuerst Crossref/EuropePMC + dann Volltext
    if route == "scientific_paper":
        doi = extract_doi(url)
        if doi:
            meta = fetch_scientific_metadata(doi)
            record["doi"] = doi
            record["title"] = meta.get("title", "")
            record["authors"] = meta.get("authors", [])
            record["journal"] = meta.get("journal", "")
            record["published_date"] = meta.get("published", "")
            record["abstract"] = meta.get("abstract", "")

    # 4. AWMF-Leitlinien -> Playwright für JS-Register + PDF-Kurz-/Langfassung
    if route == "awmf_guideline":
        final_url, html = fetch_html_with_playwright(url, wait_ms=4000)
        record["final_url"] = final_url
        if html:
            soup = BeautifulSoup(html, "lxml")
            pdf_candidates: List[Tuple[int, str, str]] = []
            for a in soup.find_all("a", href=True):
                href = urllib.parse.urljoin(final_url, a["href"])
                label = a.get_text(" ", strip=True)
                comb = f"{label} {href}".lower()
                if ".pdf" in comb:
                    prio = 1 if "kurzfassung" in comb else (2 if "langfassung" in comb else 3)
                    pdf_candidates.append((prio, label, href))
            pdf_candidates.sort(key=lambda x: x[0])

            for _, label, pdf_url in pdf_candidates[:2]:
                try:
                    pr = requests.get(pdf_url, headers=HEADERS, timeout=20)
                    if pr.status_code == 200 and pr.content[:4] == b"%PDF":
                        pdf_text, pdf_note = extract_smart_pdf_text(pr.content)
                        if len(pdf_text) > 500:
                            record["secondary_url"] = pdf_url
                            record["full_text"] = pdf_text
                            record["access_status"] = "fulltext"
                            record["audit_note"] = f"AWMF-Leitlinie ({label or 'PDF'}): {pdf_note}"
                            return record
                except Exception:
                    continue

            t, txt, _, _ = clean_article_html(html)
            record["title"] = t or record["title"]
            record["full_text"] = txt
            record["access_status"] = "abstract_only" if len(txt) > 300 else "blocked"
            record["audit_note"] = "AWMF-Detailseite erfasst; kein PDF direkt ladbar"
            return record

    # 5. Standard-HTTP-Abruf mit automatischem Playwright-Fallback bei 403/JS-Hülle
    html = ""
    status_code = 0
    try:
        r = requests.get(url, headers=HEADERS, timeout=15, allow_redirects=True)
        status_code = r.status_code
        record["final_url"] = r.url
        if "application/pdf" in r.headers.get("content-type", "").lower() or r.url.lower().endswith(".pdf"):
            pdf_text, pdf_note = extract_smart_pdf_text(r.content)
            record["full_text"] = pdf_text
            record["access_status"] = "fulltext"
            record["audit_note"] = pdf_note
            return record
        if r.status_code == 200:
            html = r.text
    except Exception as e:
        record["audit_note"] = f"HTTP-Fehler: {type(e).__name__}"

    title, full_text, html_authors, tables = clean_article_html(html) if html else ("", "", [], [])

    if status_code in (401, 403) or looks_like_garbage(full_text):
        print(f"     -> Qualitäts-Gate ausgelöst (HTTP {status_code}, {len(full_text)} Zeichen). Versuche Playwright...")
        final_url, pw_html = fetch_html_with_playwright(url)
        if pw_html:
            record["final_url"] = final_url
            pw_title, pw_text, pw_authors, pw_tables = clean_article_html(pw_html)
            if len(pw_text) > len(full_text):
                title, full_text, html_authors, tables = pw_title, pw_text, pw_authors, pw_tables

    record["title"] = record["title"] or title
    if not record["authors"] and html_authors:
        record["authors"] = html_authors
    record["tables"] = tables

    # Endgültige Qualitäts-Ampel bestimmen
    if not looks_like_garbage(full_text):
        record["full_text"] = full_text
        record["access_status"] = "fulltext"
        record["audit_note"] = f"Volltext bereinigt ausgelesen ({len(full_text):,} Zeichen, {len(tables)} Tabellen)"
    elif len(record["abstract"]) > 150:
        record["access_status"] = "abstract_only"
        record["audit_note"] = "Volltext nicht frei zugänglich / blockiert – verifizierter Abstract über Fach-API ausgewertet"
    else:
        record["access_status"] = "blocked"
        record["audit_note"] = (
            f"Zugriff eingeschränkt (HTTP {status_code or 'Timeout'}) – nur Notfallguru-Teaser verfügbar; "
            "keine ungeprüften Details ergänzt"
        )

    return record


def discover_latest_guruwoche_url() -> str:
    """Findet zuverlässig die datumsmäßig neueste GuruWoche über RSS-Feed UND Blog-Übersicht."""
    candidates: Dict[str, str] = {}
    date_re = re.compile(r"/blog/guruwoche-(\d{4}-\d{2}-\d{2})")

    # 1. RSS-Feed prüfen
    try:
        r = requests.get("https://www.notfallguru.de/blog/rss.xml", headers=HEADERS, timeout=12)
        if r.status_code == 200:
            root = ET.fromstring(r.text)
            for item in root.findall("./channel/item"):
                l = item.find("link")
                if l is not None and l.text:
                    m = date_re.search(l.text.strip())
                    if m:
                        candidates[m.group(1)] = l.text.strip()
    except Exception as e:
        print(f"[Warnung] RSS-Abruf fehlgeschlagen: {e}")

    # 2. Blog-Übersichtsseite ebenfalls prüfen (falls RSS zeitverzögert cached)
    try:
        r = requests.get("https://www.notfallguru.de/blog", headers=HEADERS, timeout=12)
        if r.status_code == 200:
            soup = BeautifulSoup(r.text, "lxml")
            for a in soup.find_all("a", href=date_re):
                href = urllib.parse.urljoin("https://www.notfallguru.de", a["href"])
                m = date_re.search(href)
                if m:
                    candidates[m.group(1)] = href
    except Exception as e:
        print(f"[Warnung] Blog-Abruf fehlgeschlagen: {e}")

    if not candidates:
        raise RuntimeError("Keine GuruWoche auf notfallguru.de/blog gefunden.")

    newest_date = max(candidates.keys())
    return candidates[newest_date]


def fetch_guruwoche_bundle(custom_url: Optional[str] = None) -> Dict[str, Any]:
    """Lädt eine komplette GuruWoche und routet jeden Link durch das Qualitäts-Gate."""
    target_url = custom_url or discover_latest_guruwoche_url()
    print(f"[Pipeline] Lade GuruWoche: {target_url}")

    r = requests.get(target_url, headers=HEADERS, timeout=15)
    r.raise_for_status()
    soup = BeautifulSoup(r.text, "lxml")

    h1 = soup.find("h1")
    title = h1.get_text(" ", strip=True) if h1 else "Notfallguru GuruWoche"

    time_el = soup.find("time")
    display_date = time_el.get_text(" ", strip=True) if time_el else ""
    m_date = re.search(r"(\d{4}-\d{2}-\d{2})", target_url)
    week_id = m_date.group(1) if m_date else datetime.now().strftime("%Y-%m-%d")

    rich_text = soup.find("section", class_=re.compile(r"rich-text")) or soup.find("main") or soup
    items: List[Dict[str, Any]] = []
    current_category = "Allgemein"

    for el in rich_text.find_all(["p", "h2", "h3", "ul", "ol"]):
        if el.name in ("p", "h2", "h3"):
            txt = el.get_text(" ", strip=True)
            if any(e in txt for e in ("🧠", "🩻", "🎧", "📘", "Wissenschaft", "News", "Fälle", "Intern")):
                current_category = txt
        elif el.name in ("ul", "ol"):
            for li in el.find_all("li", recursive=False):
                raw_text = li.get_text(" ", strip=True)
                links = [
                    {"text": a.get_text(" ", strip=True), "url": urllib.parse.urljoin(target_url, a["href"])}
                    for a in li.find_all("a", href=True)
                ]
                if not links:
                    continue
                main_url = links[0]["url"]
                scraped = scrape_single_source(main_url, raw_text)
                items.append(
                    {
                        "category": current_category,
                        "guru_teaser": raw_text,
                        "all_links": links,
                        "scraped": scraped,
                    }
                )

    return {
        "week_id": week_id,
        "display_date": display_date or week_id,
        "title": title,
        "guruwoche_url": target_url,
        "fetched_at": datetime.now().isoformat(timespec="seconds"),
        "items": items,
    }
