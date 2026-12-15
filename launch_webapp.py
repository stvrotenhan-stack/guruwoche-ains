"""
Startet den lokalen Webserver für GuRu-Woche Interaktiv auf einem freien Port
und öffnet die App automatisch im Standard-Browser.
"""

from __future__ import annotations

import functools
import http.server
import socket
import socketserver
import threading
import time
import webbrowser
from pathlib import Path

WEB_DIR = Path(__file__).resolve().parent / "web"


def find_free_port(start: int = 8080, end: int = 8099) -> int:
    for port in range(start, end + 1):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    return 0


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


def main(open_browser: bool = True) -> None:
    if not WEB_DIR.exists():
        raise SystemExit(f"[FEHLER] Ordner nicht gefunden: {WEB_DIR}")

    port = find_free_port(8080, 8099)
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(WEB_DIR))
    httpd = ReusableTCPServer(("127.0.0.1", port), handler)
    actual_port = httpd.server_address[1]
    url = f"http://localhost:{actual_port}/"

    print("=" * 60)
    print("  GuRu-Woche Interaktiv (AINS Fortbildungs-Web-App)")
    print("=" * 60)
    print(f"  App-Adresse: {url}")
    print("  Tipp: Dieses Fenster geoeffnet lassen, solange du die App nutzt.")
    print("  Beenden mit Strg+C.")
    print("=" * 60)

    if open_browser:
        def _open():
            time.sleep(0.4)
            webbrowser.open(url)

        threading.Thread(target=_open, daemon=True).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nServer beendet.")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    import sys

    no_browser = "--no-browser" in sys.argv
    main(open_browser=not no_browser)
