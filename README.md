# JobAgent — Daily 9 AM Job Search & Application Tailoring Agent

Built on **Antigravity** for **Nitin Jeremiah Vedanand**.

Every day at **9:00 AM (`America/New_York`)**, the `Daily JobAgent (9 AM)` scheduled automation:
1. Queries official live ATS boards (Greenhouse, Ashby, Lever) AND deep-searches the web for US roles opened in the **last 24 hours** across:
   - Product Management (PM, APM, Technical PM, AI PM, Product Ops)
   - Program & Project Management (Program Manager, TPM, Project Manager, Delivery Manager)
   - Business Analytics & Strategy (Business Analyst, Product Analyst, BizOps, Strategy & Ops)
   - Supply Chain & Operations Management (Supply Chain Manager/Analyst, Operations Manager, PLM)
   - Adjacent Management & Leadership Development roles
2. Filters out previously reported jobs (`history/seen_jobs.json`) and roles requiring US citizenship/security clearances.
3. Researches every hiring company's latest launches, products, and strategy via web search, then generates a **1-page ATS-friendly tailored Resume PDF** and a **human, witty, casual, company-researched 1-page Cover Letter PDF (with strictly zero dashes)** for **every single matched job**, grounded strictly in your real base resume and 11 portfolio case studies.
4. Packages everything into `output/YYYY-MM-DD/` (`jobs_report.md`, `email_digest.html`, per-job PDF folders, and a single ZIP archive of all PDFs) and delivers the daily digest to `nitinjvedanand@gmail.com` via Gmail.

## Workspace Layout
- `profile/base_resume.md` — Editable structured text of your base resume (original PDF copied at `profile/Nitin_Jeremiah_Vedanand_Resume.pdf`).
- `profile/portfolio_summary.md` & `profile/portfolio.json` — All 11 case studies and leadership/certification records extracted from `https://nitinjv18.github.io/pm-portfolio/`.
- `profile/preferences.yaml` — Target tracks, experience levels, locations, exclusions, and delivery settings. Edit anytime to refine future runs!
- `scripts/jobagent.py` — Live ATS fetcher, URL deduplicator, auto-fit 1-page HTML-to-PDF renderer (via headless Chrome/Edge), and daily digest/ZIP packager.
- `.gemini/skills/daily-job-hunter/SKILL.md` — Agent playbook executed every morning at 9:00 AM.
- `history/seen_jobs.json` — Persistent deduplication log.
- `output/YYYY-MM-DD/` — Daily reports, tailored PDFs, and ZIP archives.
