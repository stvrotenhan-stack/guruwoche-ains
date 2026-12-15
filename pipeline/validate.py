"""
Validiert Wochen-JSON-Dateien gegen das Pydantic-Schema, pflegt automatisch
die Archiv-Übersicht (`web/data/weeks/index.json`) UND erzeugt eine 100 %
eigenständige Einzeldatei (`GuRu_Woche_App.html`), die ohne Webserver per
Doppelklick im Browser läuft und einfach geteilt werden kann.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Dict, List

from pipeline.schema import WeekEdition, WeekIndexEntry

ROOT_DIR = Path(__file__).resolve().parent.parent
WEB_DIR = ROOT_DIR / "web"
WEEKS_DIR = WEB_DIR / "data" / "weeks"
STANDALONE_HTML = ROOT_DIR / "GuRu_Woche_App.html"


def build_standalone_html(index_payload: dict, weeks_map: Dict[str, dict]) -> Path:
    """Bündelt HTML, CSS, JS und alle validierten Wochen in eine einzige offline-fähige HTML-Datei."""
    html = (WEB_DIR / "index.html").read_text(encoding="utf-8")
    css = (WEB_DIR / "css" / "styles.css").read_text(encoding="utf-8")
    icons_js = (WEB_DIR / "js" / "icons.js").read_text(encoding="utf-8")
    storage_js = (WEB_DIR / "js" / "storage.js").read_text(encoding="utf-8")
    app_js = (WEB_DIR / "js" / "app.js").read_text(encoding="utf-8")

    # ES-Module import/export entfernen für klassisches Inline-Script (funktioniert unter file:///)
    icons_clean = re.sub(r"^export\s+", "", icons_js, flags=re.M)
    storage_clean = re.sub(r"^export\s+", "", storage_js, flags=re.M)
    app_clean = re.sub(r"^import\s+.*?;\s*$", "", app_js, flags=re.M)

    embedded_json = json.dumps(
        {"index": index_payload, "weeks": weeks_map},
        ensure_ascii=False,
    ).replace("</", "<\\/")

    inline_style = f"<style>\n{css}\n</style>"
    inline_script = (
        "<script>\n"
        "(function() {\n"
        f"window.__GURU_EMBEDDED__ = {embedded_json};\n\n"
        f"{icons_clean}\n\n"
        f"{storage_clean}\n\n"
        f"{app_clean}\n"
        "})();\n"
        "</script>"
    )

    bundled = html.replace('<link rel="stylesheet" href="css/styles.css" />', inline_style)
    bundled = bundled.replace('<link rel="manifest" href="./manifest.json" />', "")
    bundled = bundled.replace('<link rel="icon" type="image/svg+xml" href="./icons/icon.svg" />', "")
    bundled = bundled.replace('<link rel="apple-touch-icon" href="./icons/icon-192.png" />', "")
    bundled = bundled.replace('<script type="module" src="js/app.js"></script>', inline_script)

    STANDALONE_HTML.write_text(bundled, encoding="utf-8")
    print(f"[Standalone] Eigenständige Datei erzeugt: {STANDALONE_HTML} ({len(bundled) // 1024} KB)")
    return STANDALONE_HTML


def validate_and_rebuild_index(weeks_dir: Path = WEEKS_DIR) -> List[WeekIndexEntry]:
    weeks_dir.mkdir(parents=True, exist_ok=True)
    entries: List[WeekIndexEntry] = []
    weeks_map: Dict[str, dict] = {}

    week_files = sorted(
        [p for p in weeks_dir.glob("*.json") if p.name != "index.json"],
        reverse=True,
    )

    for wf in week_files:
        raw = json.loads(wf.read_text(encoding="utf-8"))
        edition = WeekEdition.model_validate(raw)
        weeks_map[edition.week_id] = edition.model_dump()

        deep_dives = [t for t in edition.topics if t.kind == "deep_dive"]
        tickers = [t for t in edition.topics if t.kind == "ticker"]
        total_minutes = sum(t.estimated_minutes for t in edition.topics)
        specialties = sorted({s for t in edition.topics for s in t.specialties})

        entries.append(
            WeekIndexEntry(
                week_id=edition.week_id,
                display_date=edition.display_date,
                title=edition.title,
                executive_brief=edition.executive_brief,
                deep_dive_count=len(deep_dives),
                ticker_count=len(tickers),
                total_minutes=total_minutes,
                specialties=specialties,
                file=wf.name,
            )
        )
        print(
            f"[OK] {wf.name}: {edition.title} "
            f"({len(deep_dives)} Deep-Dives, {len(tickers)} Ticker, {total_minutes} Min.)"
        )

    entries.sort(key=lambda e: e.week_id, reverse=True)
    index_payload = {
        "latest_week_id": entries[0].week_id if entries else None,
        "weeks": [e.model_dump() for e in entries],
    }
    index_path = weeks_dir / "index.json"
    index_path.write_text(json.dumps(index_payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[Index] {index_path} aktualisiert ({len(entries)} Wochen im Archiv).")

    build_standalone_html(index_payload, weeks_map)
    return entries


if __name__ == "__main__":
    try:
        validate_and_rebuild_index()
    except Exception as exc:
        print(f"[FEHLER] Validierung fehlgeschlagen: {exc}", file=sys.stderr)
        sys.exit(1)
