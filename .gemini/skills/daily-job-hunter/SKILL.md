---
name: daily-job-hunter
description: Run Nitin Jeremiah Vedanand's JobAgent v2.0 daily 24-hour US job deep-search (Greenhouse, Ashby, Lever, Workday, SmartRecruiters, SimplifyJobs + web), ATS keyword audit, 4x parallel 1-page PDF generation, Google Drive auto-upload, LinkedIn alumni outreach, Gmail digest delivery, application tracker sync, and GitHub sync.
---

# Daily JobAgent v2.0 Workflow

This skill orchestrates the end-to-end daily job search, application tailoring, cloud delivery, and CRM tracking workflow for **Nitin Jeremiah Vedanand**.

## Absolute Rules
1. **Strict Truthfulness**: NEVER fabricate employers, titles, dates, degrees, GPAs, certifications, skills, or numerical metrics. Every bullet and claim MUST come strictly from:
   - `c:/Users/nitin/OneDrive/Desktop/JobAgent/profile/base_resume.md`
   - `c:/Users/nitin/OneDrive/Desktop/JobAgent/profile/portfolio_summary.md`
   - `c:/Users/nitin/OneDrive/Desktop/JobAgent/profile/project_urls.json` (ALWAYS link every project on tailored resumes to its exact unique portfolio URL `https://nitinjv18.github.io/pm-portfolio/projects/<id>`, never the generic homepage!)
   - `c:/Users/nitin/OneDrive/Desktop/JobAgent/profile/portfolio.json`
2. **24-Hour Freshness & Strict Filtering**: Only include US roles opened in the last 24 hours not yet in `history/seen_jobs.json`. Auto-exclude roles requiring `8+ years` experience, US citizenship, security clearances, or explicitly stating no visa sponsorship. Tag every kept role as **`Bullseye Fit`**, **`Strong Fit`**, or **`Smart Stretch`**.
3. **Mandatory Company Research + Human, Witty, Casual, Dash-Free Cover Letters**:
   - Before writing cover letters, run `search_web` for EVERY unique hiring company's recent product launches, news, and strategy.
   - Write in a sharp, warm, witty, casual human voice (zero corporate clichés like "I am thrilled to apply" or "aligns seamlessly").
   - **STRICTLY ZERO DASHES** anywhere in cover letters or LinkedIn DMs (no em dashes, en dashes, or hyphens).
4. **Every Matched Job Gets Tailored 1-Page PDFs + ATS Audit + Drive Links + LinkedIn Outreach**.
5. **Windows Gmail CLI Safety**: Always use `--body-file` with UTF-8 files (never inline multiline `--body`), avoid `"` and bare `%` in `--subject`, and fall back to `gmail mutate create-draft` if `send-with-attachment` is blocked under `AGY_UNATTENDED`.

## Step-by-Step Procedure

### Step 1: Load Profile & Sync Application Tracker Pipeline
Read `profile/preferences.yaml`, `profile/base_resume.md`, and `profile/portfolio_summary.md`.
Sync existing application statuses against Gmail replies/interviews using bare `gmail` (so Antigravity's plugin OAuth applies cleanly):
```powershell
gmail readonly search "newer_than:30d (application OR interview OR recruiter OR assessment) -subject:JobAgent" --max 30 --json | Set-Content -Path "c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/gmail_recent.json" -Encoding UTF8
python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py sync-tracker --gmail-json c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/gmail_recent.json
```

### Step 2: 6-Source Live ATS + Deep Web Discovery (Last 24 Hours)
1. **Live Multi-Source ATS & Tracker Fetcher** (Greenhouse, Ashby, Lever, Workday Fortune 500, SmartRecruiters Fortune 500, SimplifyJobs New-Grad):
   ```powershell
   python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py fetch-live --hours 24 --only-new --out c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/live_ats_jobs.json
   ```
2. **Deep Web Search (`search_web`)** across the broader US market for roles opened in the last 24 hours across Product Management, Program/Project Management, Business Analytics/Strategy, Supply Chain/Operations, and Rotational/LDP tracks — including a dedicated **Raleigh / Durham / Research Triangle / Charlotte / North Carolina** local sweep. Give North Carolina local roles a minor **+0.4 fit score preference** and tag them `nc_local: true` (while keeping all strong nationwide US & Remote roles).
3. **Merge & Deduplicate**:
   Combine qualified matches into `output/YYYY-MM-DD/candidates_raw.json` and deduplicate via:
   ```powershell
   python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py check-seen --file c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/candidates_raw.json --out c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/candidates_new.json
   ```

### Step 3: Mandatory Company Research (`search_web`)
For every unique company in `candidates_new.json`, run `search_web` queries for recent (2025/2026) launches, acquisitions, metrics, and team focus areas so every cover letter and top-5 LinkedIn DM references genuine, timely company specifics.

### Step 4: Parallel Batch Tailoring, ATS Audit & 1-Page PDF Generation
Build `output/YYYY-MM-DD/batch_specs.json` containing an array of `{ "meta": { ... }, "spec": { "company", "role", "jd_text", "resume": { ... }, "cover_letter": { ... } } }` objects for **every matched role**:
- Include `jd_text` so `render-batch` automatically runs the **ATS Keyword Match Audit** and reports `ats_match_pct` + any `ats_missing_truthful` skills.
- Include `tier` (`Bullseye Fit` / `Strong Fit` / `Smart Stretch`).
- For the **top 5 highest-scoring matches**, include a copy-ready `linkedin_dm` (2 sentences, casual, witty, researched, strictly ZERO dashes) to send to an NC State / VIT / Amdocs alumnus or hiring manager.

Render all PDFs in parallel (4x faster via concurrent headless Chrome):
```powershell
python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py render-batch --specs c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/batch_specs.json --date YYYY-MM-DD --workers 4
```
If any role flags `ats_missing_truthful` keywords that genuinely belong on Nitin's resume, fold them in cleanly and re-render that role with `render-bundle`.

### Step 5: Google Drive Auto-Upload, Packaging & Tracker Logging
1. Upload the day's PDFs to `Google Drive / JobAgent / YYYY-MM-DD/` using **bare `gdrive`** (never via a Python subprocess, so Antigravity's OAuth applies cleanly). Space uploads gently (e.g., 1s pause + retry once on 403 rateLimitExceeded), save `{filename: drive_id}` into `drive_uploads.json`, and attach the Drive links:
   ```powershell
   # Root JobAgent Drive Folder ID: 1dF63tiZM_5i9aRZdKAGVLp-Z9isWFD3q
   # Create YYYY-MM-DD subfolder via: gdrive mutate mkdir "YYYY-MM-DD" --parent 1dF63tiZM_5i9aRZdKAGVLp-Z9isWFD3q
   # Upload each PDF via: gdrive mutate upload <pdf> --parent <DAY_FOLDER_ID>
   python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py attach-drive-links --day-folder-id <DAY_FOLDER_ID> --uploads-json c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/drive_uploads.json --jobs-json c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/daily_jobs.json
   ```
   *(If Drive temporarily rate-limits, continue gracefully — the day folder link and backup ZIP attachment still ensure every PDF is delivered.)*
2. Record all jobs into `history/seen_jobs.json` AND `tracker/applications.csv`:
   ```powershell
   python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py record-jobs --file c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/daily_jobs.json --date YYYY-MM-DD
   ```
3. **Two-Way Sync with the Live Google Sheet Tracker** (`1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg` — preserves every checkbox Nitin ticked manually, pulls ticked statuses back into `tracker/applications.csv`, appends ONLY brand-new daily jobs with fresh checkboxes & clickable links, and patches Gmail-detected interview/assessment/reply updates):
   ```powershell
   gsheets readonly read 1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg "Applications!A2:P1000" --json | Set-Content -Path "c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/sheet_existing.json" -Encoding UTF8
   python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py prepare-sheet-sync --date YYYY-MM-DD --sheet-json c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/sheet_existing.json --jobs-json c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/daily_jobs.json --out-batch c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/sheet_sync_batch.json
   gsheets mutate batch 1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg -f c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/sheet_sync_batch.json
   ```
4. Build `jobs_report.md`, phone-friendly `email_digest.html` (with live Tracker Sheet link, Pipeline Pulse banner, Fit/Tier/ATS badges, direct Drive PDF links, 1-click LinkedIn Alumni links, and top-5 DMs), and the backup ZIP:
   ```powershell
   python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py package-day --date YYYY-MM-DD --jobs-json c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/daily_jobs.json
   ```

### Step 6: Deliver Gmail Digest & Sync History/Tracker to GitHub
1. Send the HTML digest with backup ZIP attached (include `--ignore-sharing-checks` since the Drive links belong to Nitin's own account; fall back to `create-draft` if `AGY_UNATTENDED` blocks direct send):
   ```powershell
   gmail mutate send-with-attachment --ignore-sharing-checks --to "nitinjvedanand@gmail.com" --subject "Daily JobAgent Digest YYYY-MM-DD - N New US Roles" --body-file "c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/email_digest.html" --html --file "c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/Nitin_JobAgent_YYYY-MM-DD_Tailored_PDFs.zip"
   ```
   Fallback if blocked:
   ```powershell
   gmail mutate create-draft --ignore-sharing-checks --to "nitinjvedanand@gmail.com" --subject "Daily JobAgent Digest YYYY-MM-DD - N New US Roles" --body-file "c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/email_digest.html" --html --file "c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/Nitin_JobAgent_YYYY-MM-DD_Tailored_PDFs.zip"
   ```
2. Commit and push updated `history/seen_jobs.json` and `tracker/applications.csv` to GitHub (`origin main`):
   ```powershell
   python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py git-sync --message "Daily JobAgent run YYYY-MM-DD (N roles)"
   ```
