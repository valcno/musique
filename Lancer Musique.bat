@echo off
rem Lance le petit serveur local puis ouvre Musique dans le navigateur.
rem Garde toujours la meme adresse : ta bibliotheque est liee a elle.
cd /d "%~dp0"
start "Musique (serveur)" /min python -m http.server 8020 --bind 127.0.0.1
timeout /t 1 /nobreak >nul
start "" "http://127.0.0.1:8020/"
