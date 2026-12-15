"""
Zentraler Einstiegspunkt zum Aktualisieren der interaktiven GuRu-Woche Web-App.

Verwendung:
    uv run python -m pipeline.update_week
    uv run python -m pipeline.update_week --url https://www.notfallguru.de/blog/guruwoche-2026-10-11
    uv run python -m pipeline.update_week --fetch-only

Ablauf:
1. Lädt die neueste (oder angegebene) GuruWoche über den Smart Content Router.
2. Speichert das geprüfte Roh-Paket mit Quellen-Ampel unter `pipeline/inbox/YYYY-MM-DD_raw.json`.
3. Wenn `GEMINI_API_KEY` gesetzt ist (und nicht `--fetch-only`), erzeugt Gemini direkt das
   schemavalidierte interaktive Wochen-JSON unter `web/data/weeks/YYYY-MM-DD.json`.
4. Aktualisiert automatisch `web/data/weeks/index.json` (die bisherige Woche wandert ins Archiv).
"""

from __future__ import annotations

import argparse
import json
import os
from datetime import datetime
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

from pipeline.fetcher import fetch_guruwoche_bundle
from pipeline.schema import WeekEdition
from pipeline.validate import WEEKS_DIR, validate_and_rebuild_index

INBOX_DIR = Path(__file__).resolve().parent / "inbox"


def transform_with_gemini(raw_bundle: dict, api_key: str) -> WeekEdition:
    """Transformiert geprüfte Rohquellen streng quellentreu in das interaktive Web-App-Schema."""
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key)
    schema_json = json.dumps(WeekEdition.model_json_schema(), ensure_ascii=False, indent=2)

    prompt = f"""
Du bist ein leitender Notfall- und Intensivmediziner (AINS) und medizinischer Didaktiker.
Verwandle das folgende geprüfte Roh-Paket einer Notfallguru-Woche in ein interaktives
Lernpaket im exakt vorgegebenen JSON-Schema.

STRIKTE QUALITÄTS- UND SICHERHEITSREGELN (ANTI-HALLUZINATION):
1. Verwende AUSSCHLIESSLICH Zahlen, Studiengrößen, Dosierungen und Empfehlungen, die
   tatsächlich im jeweiligen Roh-Text (`full_text`, `abstract`, `tables`, `guru_teaser`) vorkommen.
2. Wenn `access_status` == "blocked" oder "abstract_only", übernimm diesen Status ehrlich in
   `source.status` und erfinde KEINE fehlenden Studienergebnisse oder Dosierungen!
3. Sonderformate (`route` == "survey_or_event") werden als `kind: "ticker"` kompakt mit
   Relevanz-Einordnung abgebildet.
4. Für jedes `deep_dive`-Thema erstelle:
   - eine realistische Mini-Fallsimulation (`clinical_case`, 3 Optionen mit klarem Feedback),
   - 1–2 `dogma_flips` (Alte Praxis vs. Neue Evidenz),
   - wo inhaltlich sinnvoll ein `interactive_tool` (`selector`, `checklist` oder `dosing_cards`),
   - getrennte Praxis-Punkte für `perspectives.physician` und `perspectives.nursing`,
   - 1–2 prägnante `flashcards` für die Wiederholung.
5. Sprache: Klar, präzise, professionell auf Deutsch für Ärzt:innen und Pflegefachkräfte (ZNA/ITS).

JSON-Schema:
{schema_json}

Geprüftes Roh-Paket:
{json.dumps(raw_bundle, ensure_ascii=False)[:120000]}
"""

    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            temperature=0.15,
        ),
    )

    text = response.text.strip()
    if text.startswith("```json"):
        text = text[7:]
    if text.endswith("```"):
        text = text[:-3]

    parsed = json.loads(text)
    parsed["week_id"] = raw_bundle["week_id"]
    parsed["guruwoche_url"] = raw_bundle["guruwoche_url"]
    parsed["generated_at"] = datetime.now().isoformat(timespec="seconds")
    return WeekEdition.model_validate(parsed)


def run_update(custom_url: Optional[str] = None, fetch_only: bool = False) -> None:
    load_dotenv()
    INBOX_DIR.mkdir(parents=True, exist_ok=True)
    WEEKS_DIR.mkdir(parents=True, exist_ok=True)

    raw_bundle = fetch_guruwoche_bundle(custom_url=custom_url)
    week_id = raw_bundle["week_id"]
    raw_path = INBOX_DIR / f"{week_id}_raw.json"
    raw_path.write_text(json.dumps(raw_bundle, ensure_ascii=False, indent=2), encoding="utf-8")

    # Kurzes Qualitäts-Audit ausgeben
    counts = {"fulltext": 0, "abstract_only": 0, "ticker": 0, "blocked": 0}
    for it in raw_bundle["items"]:
        st = it["scraped"]["access_status"]
        counts[st] = counts.get(st, 0) + 1

    print("\n" + "=" * 60)
    print(f"ROH-PAKET GESPEICHERT: {raw_path}")
    print(
        f"Quellen-Ampel: {counts['fulltext']} Volltext | {counts['abstract_only']} Abstract | "
        f"{counts['ticker']} Ticker | {counts['blocked']} Blockiert"
    )
    print("=" * 60)

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if fetch_only or not api_key:
        if not fetch_only:
            print(
                "[Hinweis] GEMINI_API_KEY ist leer. Das geprüfte Roh-Paket liegt bereit für "
                "die Aufbereitung über Antigravity oder nach Hinterlegen eines API-Keys."
            )
        return

    print("[Pipeline] Erzeuge interaktives Wochen-JSON via Gemini API...")
    edition = transform_with_gemini(raw_bundle, api_key)
    out_path = WEEKS_DIR / f"{edition.week_id}.json"
    out_path.write_text(edition.model_dump_json(indent=2), encoding="utf-8")
    print(f"[Pipeline] Interaktive Woche gespeichert: {out_path}")
    validate_and_rebuild_index()


def main() -> None:
    parser = argparse.ArgumentParser(description="Update pipeline für die interaktive GuRu-Woche Web-App")
    parser.add_argument("--url", type=str, default=None, help="Bestimmte GuruWoche-URL verarbeiten")
    parser.add_argument("--fetch-only", action="store_true", help="Nur Quellen abrufen & prüfen")
    args = parser.parse_args()
    run_update(custom_url=args.url, fetch_only=args.fetch_only)


if __name__ == "__main__":
    main()
