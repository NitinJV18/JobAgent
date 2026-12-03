@echo off
title Nitin's Cozy Agent Loft (Lauren Live Server)
cd /d "%~dp0"
python scripts\loft_server.py --port 5173 --open
pause
