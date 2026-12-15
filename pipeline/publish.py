"""
Veröffentlicht aktualisierte GuRu-Wochen-Daten automatisch über GitHub Pages.

Ablauf:
1. Staged ausschließlich `web/data/weeks/` (niemals `.env` oder lokale Hilfsdateien).
2. Erstellt bei Änderungen einen sauberen Git-Commit (`Update GuRu-Woche <week_id>`).
3. Pusht auf `origin main`, wodurch die GitHub Action `.github/workflows/deploy-pages.yml`
   die PWA innerhalb von ca. 15-30 Sekunden automatisch auf GitHub Pages aktualisiert.
4. Wartet (optional) bis `APP_PUBLIC_URL/data/weeks/index.json` die neue Woche live ausliefert,
   damit die anschließende Pixel-10-Push-Nachricht sofort auf die aktuelle Ausgabe führt.

Verwendung:
    .\\.venv\\Scripts\\python.exe -m pipeline.publish
    .\\.venv\\Scripts\\python.exe -m pipeline.publish --no-wait
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Optional

import requests
from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent.parent
WEEKS_DIR = ROOT_DIR / "web" / "data" / "weeks"
DEFAULT_GIT_PATHS = [
    r"C:\Program Files\Git\cmd\git.exe",
    r"C:\Program Files (x86)\Git\cmd\git.exe",
]


def find_git() -> str:
    git_bin = shutil.which("git")
    if git_bin:
        return git_bin
    for candidate in DEFAULT_GIT_PATHS:
        if Path(candidate).exists():
            return candidate
    raise FileNotFoundError("git.exe wurde weder im PATH noch unter C:\\Program Files\\Git gefunden.")


def run_git(git_bin: str, *args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [git_bin, *args],
        cwd=str(ROOT_DIR),
        text=True,
        encoding="utf-8",
        errors="replace",
        capture_output=True,
        check=check,
    )


def wait_for_live_week(public_url: str, expected_week_id: str, timeout_s: int = 120) -> bool:
    index_url = f"{public_url.rstrip('/')}/data/weeks/index.json"
    deadline = time.time() + timeout_s
    print(f"[Publish] Prüfe Live-Auslieferung unter {index_url} (erwarte {expected_week_id})...")
    while time.time() < deadline:
        try:
            resp = requests.get(f"{index_url}?t={int(time.time())}", timeout=10)
            if resp.ok:
                data = resp.json()
                if data.get("latest_week_id") == expected_week_id:
                    print(f"[Publish] Live bestätigt! {expected_week_id} ist auf GitHub Pages abrufbar.")
                    return True
        except Exception:
            pass
        time.sleep(5)
    print(f"[Publish] Hinweis: GitHub Pages baut noch (Timeout nach {timeout_s}s); Push war erfolgreich.")
    return False


def publish(wait: bool = True, stage_all_web: bool = False) -> bool:
    load_dotenv()
    git_bin = find_git()

    index_path = WEEKS_DIR / "index.json"
    if not index_path.exists():
        raise FileNotFoundError(f"index.json fehlt: {index_path}")
    index_data = json.loads(index_path.read_text(encoding="utf-8"))
    latest_week_id: str = index_data.get("latest_week_id", "latest")

    target_path = "web/" if stage_all_web else "web/data/weeks/"
    run_git(git_bin, "add", target_path)

    diff_check = run_git(git_bin, "diff", "--cached", "--quiet", check=False)
    if diff_check.returncode == 0:
        print(f"[Publish] Keine neuen Änderungen in {target_path} zum Committen.")
    else:
        commit_msg = f"Update GuRu-Woche {latest_week_id}"
        commit_res = run_git(git_bin, "commit", "-m", commit_msg)
        print(f"[Publish] Commit erstellt: {commit_msg}")
        if commit_res.stdout.strip():
            print(commit_res.stdout.strip())

    push_res = run_git(git_bin, "push", "origin", "main")
    print("[Publish] Erfolgreich zu GitHub (`origin main`) gepusht.")
    if push_res.stderr.strip():
        print(push_res.stderr.strip())

    public_url: Optional[str] = os.getenv("APP_PUBLIC_URL", "").strip() or None
    if wait and public_url:
        return wait_for_live_week(public_url, latest_week_id)
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description="Pusht neue GuRu-Woche zu GitHub Pages")
    parser.add_argument("--no-wait", action="store_true", help="Nicht auf Live-Schaltung warten")
    parser.add_argument("--all-web", action="store_true", help="Gesamten Ordner web/ statt nur web/data/weeks/ stagen")
    args = parser.parse_args()
    try:
        publish(wait=not args.no_wait, stage_all_web=args.all_web)
    except subprocess.CalledProcessError as exc:
        print(f"[Publish] Git-Fehler (Exit {exc.returncode}):\n{exc.stdout}\n{exc.stderr}", file=sys.stderr)
        sys.exit(exc.returncode)


if __name__ == "__main__":
    main()
