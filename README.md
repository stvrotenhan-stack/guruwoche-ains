# 🩺 GuRu-Woche Interaktiv · AINS Fortbildungs-Web-App

Interaktive Lern-Web-App zur wöchentlichen **Notfallguru-Woche** für Ärzt:innen und Pflegefachkräfte in Notaufnahme, Intensivstation, Anästhesie und Rettungsdienst (AINS).

Statt passiver PDFs oder starrer Folien macht die App jede GuRu-Woche aktiv erlebbar – mit **Mini-Fallsimulationen**, **3D-Dogma-Flip-Karten**, **interaktiven Praxis-Tools**, **Rollen-Perspektiven (Ärztlich / Pflege & Team)**, **Spaced-Repetition-Lernkarten**, **Nachtdienst-Modus** und **durchsuchbarem Wochen-Archiv**.

---

## 🚀 Web-App starten (1 Klick, ohne Terminal)

1. Doppelklick auf **`start_webapp.bat`** im Projektordner.
2. Der Browser öffnet sich automatisch unter `http://localhost:8080`.
3. Alle Lernfortschritte, abgehakten Checklisten und gemerkten Kitteltaschen-Lernkarten werden lokal im Browser gespeichert (kein Account nötig).

> **Tipp zum Teilen im privaten Kreis / Klinik-Team:** Der gesamte Ordner `web/` ist eine reine statische Web-App ohne Build-Schritt. Du kannst ihn später einfach per Drag & Drop (z. B. Netlify Drop, GitHub Pages oder Cloudflare Pages) als privaten Web-Link online stellen.

---

## 🔄 Neue GuRu-Woche einspielen (Pipeline & Archivierung)

Die Daten-Pipeline unter `pipeline/` arbeitet nach einem strengen **Smart Content Routing & Qualitäts-Gate**:
* **Open-Access-Paper (DOI):** Nutzt Crossref & Europe PMC APIs für verifizierte Metadaten/Abstracts plus Volltext-Extraktion.
* **AWMF-Leitlinien:** Nutzt Playwright für das JavaScript-Register und scannt PDFs gezielt nach klinischen Empfehlungen statt blind nach Seite 15 abzubrechen.
* **FOAMed-Blogs:** Automatischer Playwright-Fallback bei Bot-Schutz (HTTP 403 / Cloudflare).
* **Anti-Halluzinations-Ampel:** Jede Quelle zeigt ehrlich an, ob `Volltext`, `Abstract/Shownotes`, `Praxis-Ticker` oder `Blockiert` ausgewertet wurde.

### Befehle
```bash
# 1. Neue GuruWoche abrufen & prüfen (mit optionalem Gemini-JSON-Build)
uv run python -m pipeline.update_week

# 2. Bestimmte Ausgabe abrufen (nur Roh-Quellen-Paket in pipeline/inbox/)
uv run python -m pipeline.update_week --url https://www.notfallguru.de/blog/guruwoche-YYYY-MM-DD --fetch-only

# 3. Wochen-JSONs streng validieren & Archiv-Index (`web/data/weeks/index.json`) automatisch neu bauen
uv run python -m pipeline.validate
```

Sobald eine neue Datei `web/data/weeks/YYYY-MM-DD.json` validiert ist, erscheint sie automatisch als **Aktuelle Ausgabe** – und alle vorherigen Wochen wandern automatisch ins durchsuchbare **Archiv**.

---

## 📁 Projektstruktur

```text
├── start_webapp.bat                # 1-Klick-Start für Windows
├── web/                            # Reine statische Web-App (kein Build-Schritt nötig)
│   ├── index.html                  # App-Grundgerüst
│   ├── css/styles.css              # Tagdienst- & Nachtdienst-Design + A4-Druckansicht
│   ├── js/
│   │   ├── app.js                  # Interaktive SPA-Logik (Fälle, Flips, Tools, Suche)
│   │   ├── storage.js              # Lokale Persistenz & Spaced-Repetition-Planer
│   │   └── icons.js                # Inline-SVG-Icons (offline-fähig)
│   └── data/weeks/
│       ├── index.json              # Automatisch gepflegtes Wochen-Archiv
│       ├── 2026-10-11.json         # Aktuelle Ausgabe (6 Deep-Dives, 3 Ticker)
│       └── 2026-10-04.json         # Archiv-Ausgabe (3 Deep-Dives, 4 Ticker)
└── pipeline/                       # Neue modulare Quellen- & Validierungs-Pipeline
    ├── schema.py                   # Striktes Pydantic-Datenmodell
    ├── fetcher.py                  # Smart Content Router & Qualitäts-Gate
    ├── validate.py                 # Schema-Validierung & Archiv-Index-Builder
    └── update_week.py              # CLI für wöchentliche Updates
```
