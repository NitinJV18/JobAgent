# JobAgent v2.0 — Daily 9 AM Autonomous Job Search, Tailoring & Outreach Agent

Built on **Antigravity** for **Nitin Jeremiah Vedanand** (`nitinjvedanand@gmail.com`).

Every day at **9:00 AM (`America/New_York`)**, the `Daily JobAgent (9 AM)` scheduled automation runs end to end:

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
