---
name: daily-job-hunter
description: Run Nitin Jeremiah Vedanand's daily 24-hour US job deep-search, ATS PDF resume + cover letter tailoring pipeline, and Gmail digest delivery inside c:/Users/nitin/OneDrive/Desktop/JobAgent.
---

# Daily JobAgent Workflow

This skill orchestrates the end-to-end daily job search and application-tailoring run for **Nitin Jeremiah Vedanand**.

## Absolute Rules
1. **Strict Truthfulness**: NEVER fabricate employers, titles, dates, degrees, GPAs, certifications, skills, or numerical metrics. Every bullet and claim in every resume and cover letter MUST be grounded directly in:
   - `c:/Users/nitin/OneDrive/Desktop/JobAgent/profile/base_resume.md`
   - `c:/Users/nitin/OneDrive/Desktop/JobAgent/profile/portfolio_summary.md`
   - `c:/Users/nitin/OneDrive/Desktop/JobAgent/profile/portfolio.json` (for deeper case study details when needed)
2. **24-Hour Freshness & Deduplication**: Only report US roles opened/posted within the last 24 hours that have NOT already been recorded in `history/seen_jobs.json`.
3. **Every Matched Job Gets Tailored PDFs**: For EVERY matched job in the day's run, generate both a **1-page ATS-friendly tailored Resume PDF** and a **1-page tailored Cover Letter PDF**.
4. **Windows Gmail CLI Safety**: Always use `--body-file` with UTF-8 files created by `write_file` (never inline multiline `--body`), avoid `"` and bare `%` in `--subject`, and fall back to `gmail mutate create-draft` if `gmail mutate send-with-attachment` is blocked in unattended mode (`AGY_UNATTENDED`).

## Step-by-Step Procedure

### Step 1: Load Candidate Profile & Preferences
Read:
- `c:/Users/nitin/OneDrive/Desktop/JobAgent/profile/preferences.yaml`
- `c:/Users/nitin/OneDrive/Desktop/JobAgent/profile/base_resume.md`
- `c:/Users/nitin/OneDrive/Desktop/JobAgent/profile/portfolio_summary.md`

Determine today's local date (`YYYY-MM-DD`, Eastern Time) and create `c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/`.

### Step 2: Hybrid 24-Hour Deep Search (Live ATS + Deep Web)
Run **both** discovery channels to maximize coverage and freshness:

1. **Live Official ATS Feeds (exact `< 24h` timestamps, direct links, full JDs)**:
   ```powershell
   python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py fetch-live --hours 24 --only-new --out c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/live_ats_jobs.json
   ```
   Read `live_ats_jobs.json` to inspect every newly posted role and its full job description snippet.

2. **Deep Web Search (`search_web`) across the wider US market**:
   Run focused `search_web` queries covering all 5 target tracks posted within the last 24 hours (filtering for US locations and excluding security-clearance-only roles):
   - Product Management (PM, APM, Technical PM, AI PM, Product Operations — New Grad 2027, Associate, Mid, Senior)
   - Program & Project Management (Program Manager, TPM, Technical Project Manager, Delivery Manager)
   - Business Analytics & Strategy (Business Analyst, Product Analyst, BizOps, Strategy & Operations)
   - Supply Chain & Operations Management (Supply Chain Manager/Analyst, Operations Program Manager, PLM Manager)
   - Adjacent Management & Rotational Programs (Leadership Development Programs, Chief of Staff, Associate Engineering Manager, Implementation/Solutions Manager)
   
   Target direct company career pages and ATS domains (`boards.greenhouse.io`, `jobs.ashbyhq.com`, `jobs.lever.co`, `myworkdayjobs.com`, `linkedin.com/jobs/view`, `builtin.com`, `wellfound.com`). Verify each web-discovered role is a real, active US posting from the last 24 hours with a direct apply URL.

3. **Merge & Deduplicate**:
   Combine the qualified live ATS roles and web-discovered roles into `output/YYYY-MM-DD/candidates_raw.json`, then deduplicate against history:
   ```powershell
   python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py check-seen --file c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/candidates_raw.json --out c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/candidates_new.json
   ```
   Score each new role from `1.0` to `10.0` on fit with Nitin's background (MEM @ NC State 3.9 GPA, CSPO®, 4 years combined software/product/analytics/operations experience, 11 portfolio case studies across AI/Product/Supply Chain/PLM/Systems). Keep all strong, relevant US matches (exclude roles requiring 10+ years, US citizenship/clearance, or non-US locations).

### Step 2.5: Mandatory Company Research (Before Writing Any Cover Letter)
For EVERY unique company in `candidates_new.json`, run targeted `search_web` queries to pull concrete, recent (2025/2026) company context:
- Recent product launches, acquisitions, major metrics, or market expansions
- Specific initiatives tied to the hiring team (e.g., DoorDash Labs Dot robot, Datadog DDOT + Fleet Automation, Fivetran + dbt Labs merger, OpenAI ChatGPT Ads / OneGov, etc.)
- Company culture or strategic challenges the role directly solves

### Step 3: Tailor & Render 1-Page ATS PDFs for Every Matched Job
For **every** matched job in `candidates_new.json`:
1. Select the **3–4 most relevant portfolio projects/case studies** from `profile/portfolio_summary.md` that map directly to the role's domain:
   - *Supply Chain / Operations / Manufacturing / PLM*: highlight **NexaFlow Logistics (Cascade Interceptor)**, **Caterpillar Throughput-as-a-Service**, **Tesla Cybertruck PLM**, **JWST & CSA Program Risk Governance**.
   - *Product Management / GTM / B2B SaaS / AI PM*: highlight **FitSeal (PIL Scan-to-Fit SaaS)**, **OpenAI ChatGPT Business ("The Missing Middle")**, **NVIDIA Rubin Platform**, **Inside Alex's Brain (NCSU AI Simulator)**, **PresentSir**.
   - *Business Analytics / Data / ML / EdTech / Healthcare*: highlight **Student-AI Math Performance Prediction & Educator Triage**, **Clinical NLP Medical Note De-Identification**, **EEG Cognitive State Classification**, **Dreams Clues Power BI/SQL Analytics**.
   - *Program / Project / Engineering Management*: highlight **NC State 52+ Club Operations & Compliance**, **Amdocs Agile/Scrum 25% Velocity & 90%+ Sprint KPI**, **JWST & CSA Governance**, **PresentSir End-to-End Delivery**, **Moving from Developer to Engineering Manager (HRCI/SHRM)**.
2. Tailor work-experience bullet phrasing and skills grouping to naturally reflect the JD's terminology while keeping all facts and numbers 100% accurate.
3. Write a **human, witty, casual, deeply researched Cover Letter** (3–4 short paragraphs):
   - **Research first**: Open with a sharp, specific observation about the company's real recent product launch, strategy, or challenge uncovered in Step 2.5.
   - **Voice**: Conversational, warm, light wit, zero stiff corporate clichés (NEVER write "I am thrilled to apply", "I am writing to express my interest", or "aligns seamlessly"). Sound like a smart engineer turned manager grabbing coffee with the hiring manager.
   - **STRICTLY ZERO DASHES**: Use NO em dashes (`—`), NO en dashes (`–`), and NO hyphens (`-`) anywhere in the cover letter greeting, body paragraphs, or sign-off! (`jobagent.py` also enforces this automatically.)
   - **Grounded evidence**: Connect the company's real challenge to 2–3 concrete metrics from Nitin's real jobs and 1–2 directly matching portfolio case studies.
4. Write the job's JSON spec to `output/YYYY-MM-DD/<index>_<Company>_<Role>/spec.json` using this schema:
   ```json
   {
     "company": "Company Name",
     "role": "Exact Role Title",
     "resume": {
       "header": {
         "name": "Nitin Jeremiah Vedanand",
         "location": "Raleigh, NC",
         "phone": "984-382-9995",
         "email": "nitinjvedanand@gmail.com",
         "academic_email": "njvedana@ncsu.edu",
         "linkedin": "https://www.linkedin.com/in/nitinjv/",
         "portfolio": "https://nitinjv18.github.io/pm-portfolio/"
       },
       "summary": "Optional 2-line tailored positioning summary.",
       "education": [
         {
           "school": "North Carolina State University",
           "location": "Raleigh, NC",
           "dates": "Aug 2025 - May 2027",
           "degree": "Master of Engineering Management (MEM)",
           "gpa": "3.9/4.0",
           "coursework": "Relevant courses from base profile"
         },
         {
           "school": "Vellore Institute of Technology",
           "location": "Vellore, India",
           "dates": "Aug 2019 - Aug 2023",
           "degree": "B.Tech in Computer Science Engineering with Business Systems",
           "gpa": "3.4/4.0"
         }
       ],
       "experience": [
         {
           "title": "Role Title",
           "company": "Company",
           "location": "City, State/Country",
           "dates": "Dates",
           "bullets": ["Tailored truthful bullet with **bolded metrics**."]
         }
       ],
       "projects": [
         {
           "name": "Project Name",
           "subtitle": "Short descriptor",
           "url": "Optional link",
           "dates": "Optional period",
           "bullets": ["Concise impact bullet with **bolded metrics**."]
         }
       ],
       "certifications": [
         "Certified Scrum Product Owner (CSPO) - Scrum Alliance",
         "Aha! Product Management Professional Certificate",
         "Moving from Developer to Engineering Manager - HRCI & SHRM Accredited"
       ],
       "leadership": [
         "**Centre Lead & PR/Design, ANOKHA-NGO (2019-2023):** Managed 15+ volunteers...",
         "**Community & Events Coordinator, Zealous (2023-2025):** Hosted conferences for 60+ participants..."
       ],
       "skills": [
         {"category": "Product & Strategy", "items": "..."},
         {"category": "Technical & Analytics", "items": "..."}
       ]
     },
     "cover_letter": {
       "company": "Company Name",
       "role": "Exact Role Title",
       "date": "Month DD, YYYY",
       "greeting": "Dear Company Name Hiring Team,",
       "paragraphs": ["Para 1...", "Para 2...", "Para 3...", "Para 4..."],
       "closing": "Sincerely,"
     }
   }
   ```
5. Render both PDFs (guaranteed 1 page each via automatic font/margin fit):
   ```powershell
   python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py render-bundle --spec <spec.json> --out-dir <job_folder>
   ```

### Step 4: Package Daily Report, HTML Digest & ZIP Archive
Write `output/YYYY-MM-DD/daily_jobs.json` containing the array of all matched jobs with `company`, `title`, `track`, `location`, `url`, `published_at`, `match_score`, `h1b_note`, `fit_reason`, `projects_highlighted`, `resume_pdf`, `cover_letter_pdf`, and `folder`.

Run:
```powershell
python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py package-day --date YYYY-MM-DD --jobs-json c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/daily_jobs.json
```

Record all processed jobs into history so tomorrow's run never repeats them:
```powershell
python c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/jobagent.py record-jobs --file c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/daily_jobs.json
```

### Step 5: Deliver Gmail Digest to `nitinjvedanand@gmail.com`
Try sending the HTML digest email with the ZIP of all tailored PDFs attached:
```powershell
gmail mutate send-with-attachment --to "nitinjvedanand@gmail.com" --subject "Daily JobAgent Digest YYYY-MM-DD - N New US Roles" --body-file "c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/email_digest.html" --html --file "c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/Nitin_JobAgent_YYYY-MM-DD_Tailored_PDFs.zip"
```
If `send-with-attachment` fails because `AGY_UNATTENDED` blocks direct sending in background automation mode, immediately fall back to creating a Gmail draft with the exact same HTML body and ZIP attachment so it is waiting at the top of Nitin's Gmail Drafts at 9:00 AM:
```powershell
gmail mutate create-draft --to "nitinjvedanand@gmail.com" --subject "Daily JobAgent Digest YYYY-MM-DD - N New US Roles" --body-file "c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/email_digest.html" --html --file "c:/Users/nitin/OneDrive/Desktop/JobAgent/output/YYYY-MM-DD/Nitin_JobAgent_YYYY-MM-DD_Tailored_PDFs.zip"
```

### Step 6: Concise Summary Output
Finish with a clean Markdown summary listing every job found, its match score, direct apply link, whether the Gmail digest was sent or saved as a draft, and the local `output/YYYY-MM-DD/` path.
