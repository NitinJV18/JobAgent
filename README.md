# Nitin's Cozy Agent Loft (`JobAgent` Monorepo)

A cozy 3D virtual workspace (`office/`) powered by real Antigravity agents — starting with **Lauren**, your daily 9:00 AM Job Search & Application Strategist!

## Live 3D Virtual Workspace (`office/`)
- Built with zero-build-step pure ES Modules + **Three.js** (`office/`), deployable automatically via **GitHub Pages** (`.github/workflows/deploy-pages.yml`).
- Features **Lauren** at Desk #1 with live animated states (`Coffee Break`, `Deep Search` radar, `Tailoring PDFs` floating pages, `9 AM Mail Run` pneumatic cloud chute, and `Celebrate!` confetti), **Mochi the Office Cat** (click to pet!), Morning/Sunset/Night lighting moods, a live analog clock, and Open Desks #2 & #3 ready for future agents.
- **Live Cloud Cozy Agent Loft (Render):** https://jobagent-inj9.onrender.com — Always-on 3D loft + live `▶ Run Lauren Now` cloud runner (`scripts/lauren_cloud.py` running strictly Flash-only Gemini models — `gemini-3.5-flash-lite` + `gemini-3.8-flash` intro promo with automatic Jan 1, 2027 switch to `gemini-3.5-flash-lite`, Google Search grounding, WeasyPrint 1-page PDFs, Resend email, and Google Sheets sync) + daily 9:00 AM ET GitHub Actions cron (`.github/workflows/daily-9am-render-trigger.yml`). See [RENDER_SETUP.md](RENDER_SETUP.md).
- **Run locally with live "▶ Run Lauren Now" button:** Double-click `start_loft.bat` (or run `python scripts/loft_server.py --port 5173 --open`) -> open `http://localhost:5173`. Clicking **▶ Run Lauren Now** spawns a real Antigravity run for Lauren, animates her live across every stage, updates your Google Sheet & Drive, and emails your Gmail digest!
- **Live telemetry:** Every time Lauren runs, `scripts/telemetry.py` writes PII-free state & metrics into `office/state/agents.json` and pushes it to GitHub so the 3D loft stays in sync!

---

## Agent #1: Lauren (Daily 9 AM Job Search & Application Strategist)

Every day at **9:00 AM (`America/New_York`)**, Lauren runs end to end:

1. **6-Source 24-Hour US Discovery + Deep Web Search**: Queries live official feeds across **Greenhouse**, **Ashby**, **Lever**, **Workday (Fortune 500)**, **SmartRecruiters (Fortune 500)**, and **SimplifyJobs New-Grad** plus `search_web` across Product Management, Program/Project Management, Business Analytics/Strategy, Supply Chain/Operations, and Adjacent Management tracks.
2. **Strict Auto-Filtering & Reachability Tiers**: Auto-skips already-seen URLs, roles requiring `8+ years`, US citizenship/security clearances, and explicit no-sponsorship postings. Classifies every match as **`Bullseye Fit`**, **`Strong Fit`**, or **`Smart Stretch`**.
3. **Mandatory Company Research + Human, Witty, Casual, Dash-Free Cover Letters**: Researches every hiring company's latest launches and strategy via web search, then generates a **1-page ATS Resume PDF** and a **1-page casual, witty, zero-dash Cover Letter PDF** for every single matched role — grounded strictly in your real resume and 11 portfolio case studies.
4. **ATS Keyword Match Audit + 4x Faster Parallel PDF Rendering**: Audits each tailored resume against extracted JD keywords (`ATS Match %` + flags any missed truthful skills) and renders all PDFs concurrently via headless Chrome.
5. **Phone-Friendly Google Drive Auto-Upload + Gmail Digest**: Uploads all daily PDFs to `Google Drive / JobAgent / YYYY-MM-DD/` and delivers a responsive Gmail HTML digest with direct **`Apply` | `Resume` | `Cover Letter`** buttons, a backup ZIP archive, 1-click **NC State / VIT / Amdocs LinkedIn Alumni** links, and copy-ready LinkedIn DMs for the top 5 roles.
6. **Live Auto-Updating Google Sheet Tracker + Gmail Reply Sync + GitHub Sync**: Auto-appends every new role into your live Google Sheet (**JobAgent Application Tracker** inside `Google Drive / JobAgent/`) with clickable **Applied? checkboxes**, status dropdowns, 1-tap `Apply` / `Resume PDF` / `Cover Letter PDF` links, and a live formula **Dashboard** tab. Two-way sync preserves every checkbox you tick manually, scans Gmail for interviews/assessments/confirmations, and auto-pushes `history/seen_jobs.json` and `tracker/applications.csv` to GitHub.

## Workspace Layout
- `profile/` — `base_resume.md`, `Nitin_Jeremiah_Vedanand_Resume.pdf`, `portfolio_summary.md`, `portfolio.json`, `preferences.yaml`
- `scripts/`
  - `jobagent.py` — Unified CLI (`fetch-live`, `check-seen`, `audit-ats`, `render-bundle`, `render-batch`, `upload-drive`, `package-day`, `record-jobs`, `sync-tracker`, `git-sync`)
  - `ats_sources.py` — 6-source live ATS/tracker discovery + YoE/sponsorship filters
  - `ats_audit.py` — ATS keyword match auditor, zero-dash enforcer, LinkedIn alumni link builder
  - `drive_and_tracker.py` — Google Drive uploader, `tracker/applications.csv` CRM, Gmail reply sync, GitHub sync
- `tracker/applications.csv` — Persistent job application CRM synced with Gmail
- `history/seen_jobs.json` — Persistent URL deduplication database
- `.gemini/skills/daily-job-hunter/SKILL.md` — Daily 9 AM agent playbook
- `.gemini/rules/auto-push.md` — Workspace rule to commit & push changes to `NitinJV18/JobAgent`
- `output/YYYY-MM-DD/` — Local daily reports, PDFs, HTML digests, and ZIP archives (gitignored)
