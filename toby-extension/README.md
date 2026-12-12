# Toby Chrome Extension (`toby-extension/`)

Zero-server, CSP-exempt Chrome Extension that connects directly to **Nitin's Cozy Agent Loft** (https://nitinjv18.github.io/JobAgent/) and **Render** (https://jobagent-inj9.onrender.com).

## 1-Time Install (30 Seconds on Any PC)
1. Open Chrome and go to `chrome://extensions`
2. Turn on **Developer mode** (top-right toggle)
3. Click **Load unpacked** and select the `toby-extension` folder inside your `JobAgent` repo.

## What Happens Automatically
- Click **`👨‍💻 Fill with Toby`** on any role in Toby's sidebar on **https://nitinjv18.github.io/JobAgent/** (or click **✨ Tailor This Page** in the popup on any job posting).
- Chrome opens the Greenhouse / Ashby / Lever / SmartRecruiters / Workday / Oracle Cloud / BambooHR / Workable / iCIMS tab, **fetches your exact tailored 1-page Resume PDF & Cover Letter PDF automatically**, drops them into the file upload boxes, fills every standard field + dropdown locally first ($0) and uses `gemini-3.5-flash-lite` Vision AI only for remaining custom questions, and pauses right before **Submit**!
- Click **`✅ Mark Applied in Sheet`** right in the floating green banner once you submit!
