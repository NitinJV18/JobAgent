# Toby — Application Copilot (Desk #2)

Toby is Agent #2 in **Nitin's Cozy Agent Loft**. He works right across the rug from Lauren at **Desk #2** and takes the unticked (`To Apply`) roles Lauren logs in your Live Google Sheet (`JobAgent Application Tracker`), fills out each application form as far as possible, attaches Lauren's exact tailored 1-page Resume PDF and Cover Letter PDF, fetches Greenhouse/Ashby/Lever email verification codes straight from Gmail when needed, and pauses to ask you whenever you need to intervene (CAPTCHA, Workday login, custom question, or final **Submit**).

## How to Ask Toby to Work

In Antigravity chat, just say things like:
- *"Hey Toby, fill out the top 3 unticked jobs from Lauren's sheet."*
- *"Toby, prep my application for Datadog Product Manager II."*
- *"Toby, show me what's next in my apply queue."*

## Files
- [profile.yaml](file:///c:/Users/nitin/OneDrive/Desktop/JobAgent/toby/profile.yaml) — Nitin's structured autofill answers & safety rules (never clicks final Submit, never bypasses CAPTCHAs).
- [toby.py](file:///c:/Users/nitin/OneDrive/Desktop/JobAgent/scripts/toby.py) — CLI helper for reading Lauren's Sheet queue, staging tailored PDFs, emitting Desk #2 3D Loft telemetry, and marking roles `Applied` once you submit.
- [SKILL.md](file:///c:/Users/nitin/OneDrive/Desktop/JobAgent/.gemini/skills/toby-apply-copilot/SKILL.md) — Toby's full Antigravity copilot workflow.
