@echo off
title Nitin's Cozy Agent Loft (Local Dev Preview)
cd /d "%~dp0"
python scripts\loft_server.py --port 5173 --open
pause
