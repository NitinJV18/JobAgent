# Deploying Nitin's Cozy Agent Loft + Lauren on Render

Deploy the entire 3D Cozy Agent Loft and Lauren's live cloud runner on Render in ~3 minutes so clicking **▶ Run Lauren Now** from your phone or laptop actually runs the full search, researches companies, generates 1-page ATS PDFs, updates your Drive + Live Sheet, and emails you — even when your PC is off!

## Step 1: Create the Render Web Service
1. Go to https://dashboard.render.com/
2. Click **New + → Blueprint** (or **New + → Web Service**) and connect your private GitHub repo **`NitinJV18/JobAgent`**.
3. Render automatically detects `render.yaml` and `Dockerfile` (Docker runtime, Virginia region — right next to Raleigh!).

## Step 2: Add Your Environment Variables in Render
In your Render service's **Environment** tab, add:

1. **`GEMINI_API_KEY`** *(Required)* — Your Gemini API key from https://aistudio.google.com/apikey (powers Lauren & Toby with strictly Flash-only models: `gemini-3.5-flash-lite` + `gemini-3.8-flash` promo with automatic Jan 1, 2027 switch to `gemini-3.5-flash-lite`).
2. **`RESEND_API_KEY`** *(Required for email delivery on Render Free tier)* — Render Free blocks outbound SMTP ports 465/587, so Lauren sends over HTTPS Port 443 via Resend's free tier (3,000 emails/month, zero domain DNS needed when emailing your own Resend signup email `nitinjvedanand@gmail.com`!). Sign up with `nitinjvedanand@gmail.com` at https://resend.com/api-keys → **Create API Key** → paste as `RESEND_API_KEY`. *(Gmail SMTP via `GMAIL_APP_PASSWORD` still works automatically on Render Paid plans or locally.)*
3. **`GOOGLE_SERVICE_ACCOUNT_JSON`** *(Optional — enables cloud Drive PDF uploads + Live Google Sheet auto-updates)*:
   - In Google Cloud Console → IAM & Admin → Service Accounts → Create Service Account → Keys → Create JSON Key.
   - Enable **Google Drive API** and **Google Sheets API** in that GCP project.
   - Share your `JobAgent` Drive folder (`1dF63tiZM_5i9aRZdKAGVLp-Z9isWFD3q`) and your `JobAgent Application Tracker` Sheet (`1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg`) as **Editor** with the Service Account's `...@...iam.gserviceaccount.com` email.
   - Paste the full single-line JSON into `GOOGLE_SERVICE_ACCOUNT_JSON`.

*(All other env vars — `GEMINI_TAILOR_MODEL`, `GEMINI_FAST_MODEL`, `TOBY_VISION_MODEL`, `TOBY_GEMINI_MODEL`, `RECIPIENT_EMAIL`, `DRIVE_ROOT_FOLDER_ID`, `TRACKER_SHEET_ID` — are pre-filled automatically from `render.yaml`!)*

## Step 3: Enable Free Daily 9:00 AM Cloud Auto-Runs
Once Render gives you your live URL (e.g., `https://nitin-agent-loft.onrender.com`):
1. Open https://github.com/NitinJV18/JobAgent/settings/secrets/actions
2. Click **New repository secret**:
   - Name: `RENDER_LOFT_URL`
   - Value: `https://nitin-agent-loft.onrender.com` *(your exact Render URL)*
3. Every morning at **9:00 AM Eastern**, `.github/workflows/daily-9am-render-trigger.yml` will wake Render and trigger Lauren automatically!
