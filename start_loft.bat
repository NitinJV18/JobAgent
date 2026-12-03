@echo off
title Nitin's Cozy Agent Loft — Local Toby Bridge
cd /d "%~dp0"
echo Starting local Toby browser bridge on http://127.0.0.1:5173 ...
echo Opening your GitHub Pages Cozy Agent Loft...
start "" "https://nitinjv18.github.io/JobAgent/"
python scripts\loft_server.py --port 5173
pause
