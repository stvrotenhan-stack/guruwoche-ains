"""
Sendet native Android-Push-Benachrichtigungen aufs Pixel 10 über die kostenlose
Open-Source-App `ntfy` (https://ntfy.sh).

Einmalige Einrichtung auf dem Pixel 10 (1 Minute):
1. Kostenlose App "ntfy" aus dem Google Play Store installieren.
2. Auf "+" tippen und den eigenen privaten Kanalnamen aus `.env` (`NTFY_TOPIC`) abonnieren.
3. Fertig! Bei jedem wöchentlichen Update vibriert dein Pixel 10 und öffnet per Tipp direkt die App.

Verwendung:
    uv run python -m pipeline.notify --test
    uv run python -m pipeline.notify
    uv run python -m pipeline.notify --week 2026-12-13
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Optional

import requests
from dotenv import load_dotenv

WEEKS_DIR = Path(__file__).resolve().parent.parent / "web" / "data" / "weeks"


def send_ntfy_push(
    title: str,
    message: str,
    click_url: Optional[str] = None,
    tags: str = "stethoscope,sparkles",
    priority: str = "default",
) -> bool:
    load_dotenv()
    topic = os.getenv("NTFY_TOPIC", "").strip()
    server = os.getenv("NTFY_SERVER", "https://ntfy.sh").strip().rstrip("/")

    if not topic:
        print("[Notify] FEHLER: NTFY_TOPIC ist in .env nicht gesetzt.", file=sys.stderr)
        return False

    endpoint = f"{server}/{topic}"
    headers = {
        "Title": title.encode("utf-8"),
        "Tags": tags,
        "Priority": priority,
    }
    if click_url:
        headers["Click"] = click_url
        headers["Actions"] = f"view, GuRu-Woche oeffnen, {click_url}, clear=true"

    resp = requests.post(endpoint, data=message.encode("utf-8"), headers=headers, timeout=15)
    resp.raise_for_status()
    print(f"[Notify] Push-Benachrichtigung erfolgreich an {endpoint} gesendet (HTTP {resp.status_code}).")
    return True


def notify_week(week_id: Optional[str] = None) -> bool:
    load_dotenv()
    index_path = WEEKS_DIR / "index.json"
    if not index_path.exists():
        raise FileNotFoundError(f"Archiv-Index nicht gefunden: {index_path}")

    index_data = json.loads(index_path.read_text(encoding="utf-8"))
    target_week_id = week_id or index_data.get("latest_week_id")
    if not target_week_id:
        raise ValueError("Keine Woche im Index gefunden.")

    week_path = WEEKS_DIR / f"{target_week_id}.json"
    week = json.loads(week_path.read_text(encoding="utf-8"))

    deep_dives = [t for t in week.get("topics", []) if t.get("kind") == "deep_dive"]
    total_mins = sum(t.get("estimated_minutes", 2) for t in week.get("topics", []))

    top_lines = "\n".join(f"• {t['title']}" for t in deep_dives[:4])
    body = (
        f"Die neue Ausgabe ist bereit ({len(deep_dives)} interaktive Deep-Dives, ca. {total_mins} Min.):\n"
        f"{top_lines}"
    )

    public_url = os.getenv("APP_PUBLIC_URL", "").strip().rstrip("/")
    click_url = f"{public_url}/?week={target_week_id}" if public_url else None

    return send_ntfy_push(
        title=f"Neue {week['title']} ist da!",
        message=body,
        click_url=click_url,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Sendet Android-Push-Benachrichtigungen über ntfy.sh")
    parser.add_argument("--test", action="store_true", help="Sendet eine Test-Push-Nachricht aufs Pixel 10")
    parser.add_argument("--week", type=str, default=None, help="Bestimmte week_id (z. B. 2026-12-13)")
    args = parser.parse_args()

    if args.test:
        load_dotenv()
        public_url = os.getenv("APP_PUBLIC_URL", "").strip() or None
        send_ntfy_push(
            title="GuRu-Woche Interaktiv · Test erfolgreich!",
            message="Dein Pixel 10 empfängt ab sofort jeden Montag um 18:00 Uhr automatisch die neue GuRu-Woche.",
            click_url=public_url,
            tags="white_check_mark,stethoscope",
        )
    else:
        notify_week(week_id=args.week)


if __name__ == "__main__":
    main()
