# Master Rule: Never Exceed Render Free Tier Limits

The hosted backend (`https://jobagent-inj9.onrender.com`, `Dockerfile`, `scripts/loft_server.py`, `scripts/lauren_cloud.py`, `scripts/ats_sources.py`) runs on **Render Free Tier** (512 MB RAM hard cap, 0.1 CPU, ephemeral filesystem, 15-minute inactivity spin-down, 750 free instance hours/month).

You MUST follow these non-negotiable constraints on every change:

1. **RAM Cap (Strict 512 MB Container Limit):**
   - **NEVER** install or launch Chromium/Playwright/Chrome in `Dockerfile` or on Render (use lightweight `weasyprint` only).
   - **NEVER** run `lauren_cloud.py` in-process inside `loft_server.py` — always run Lauren in **two sequential isolated subprocesses** (`LAUREN_PHASE=tailor` exits completely so Linux reclaims 100% of `google-genai` + ATS RAM before `LAUREN_PHASE=deliver` starts WeasyPrint).
   - **NEVER** spawn parallel WeasyPrint/PDF worker processes on Render (`max_workers=1`, render sequentially).
   - Keep ATS board fetch concurrency on Render at **`max_workers <= 2`** (`scripts/ats_sources.py`), and explicitly `del` large intermediate lists (`fetched`, `candidates`, `research_map`, `tailored_map`) + `gc.collect()` between stages.
   - **NEVER** call `googleapiclient.discovery.build()` inside the long-lived `loft_server.py` process (each `discovery.build(..., cache_discovery=False)` leaks ~15–25 MB of Discovery schema + httplib2 objects per call and will OOM-kill Render in minutes). Always use the single cached OAuth2 Service Account bearer token (`_get_google_bearer_token()`) + Python's built-in `urllib.request` REST calls.
   - Keep `loft_server.py` lightweight (< 50 MB steady-state RSS, verified via `/api/health` `server_rss_mb`) with a unified TTL-cached `/api/loft/sync` endpoint and zero heavy global caches.

2. **Ephemeral Disk (Wiped on Every Sleep / Redeploy):**
   - **NEVER** rely on Render's local `/app/output/` filesystem for permanent storage of PDFs, state, or seen-job history.
   - Persist daily PDFs permanently to the orphan GitHub `pdfs` branch (`GITHUB_TOKEN`) or Google Drive, and deduplicate against the Live Google Sheet (`Applications!P2:P2000`).

3. **Spin-Down, Cold Starts & Free Instance Hours (750 hrs/mo):**
   - **NEVER** add 24/7 keep-alive pingers or cron jobs that ping Render every 5–14 minutes (let Render sleep when idle so monthly hours stay well under 750 hrs).
   - Only keep Render awake **during an active daily run** (e.g. `.github/workflows/daily-9am-render-trigger.yml` polling `/api/lauren/status` until `running == false`, capped by `timeout-minutes: 15`).
   - Frontend calls from GitHub Pages (`office/app.js`) must gracefully handle 30–50s Render cold starts without falling back to fake demo runs.
