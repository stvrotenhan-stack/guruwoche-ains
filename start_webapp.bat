@echo off
title GuRu-Woche Interaktiv - Web-App
cd /d "%~dp0"

if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" launch_webapp.py
) else (
    python launch_webapp.py
)

if errorlevel 1 (
    echo.
    echo [HINWEIS] Falls der lokale Server nicht gestartet werden konnte,
    echo oeffne einfach direkt die Datei "GuRu_Woche_App.html" per Doppelklick!
    echo.
    pause
)
