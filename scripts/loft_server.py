"""
Nitin's Cozy Agent Loft — Unified Cloud (Render) & Local 3D Workspace Server.

Serves office/ AND exposes live API endpoints so clicking "▶ Run Lauren Now" in the 3D loft
actually starts Lauren's full workflow, animates her live through every stage, updates your
Google Drive + Live Sheet Tracker, and emails your Gmail digest!

Runtime modes (auto-detected):
  - Cloud / Render mode (when GEMINI_API_KEY is set or running on Render with PORT):
      Runs `scripts/lauren_cloud.py` directly inside the server process.
  - Local Antigravity mode (on Nitin's Windows PC without GEMINI_API_KEY):
      Spawns `agentapi new-conversation` for Lauren.

Usage:
  Render: python scripts/loft_server.py
  Local:  python scripts/loft_server.py --port 5173 --open
"""

from __future__ import annotations

import argparse
import datetime as dt
import functools
import json
import os
import shutil
import subprocess
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
OFFICE_DIR = ROOT_DIR / "office"
LOG_FILE = ROOT_DIR / "output" / "last_ondemand_run.log"

# When launched silently via pythonw.exe on Windows, sys.stdout/sys.stderr are None,
# which causes BaseHTTPRequestHandler.log_message() to crash on the first request.
if sys.stdout is None or sys.stderr is None:
    _bridge_log = ROOT_DIR / "output" / "loft_bridge.log"
    _bridge_log.parent.mkdir(parents=True, exist_ok=True)
    _log_fh = _bridge_log.open("a", encoding="utf-8", buffering=1)
    if sys.stdout is None:
        sys.stdout = _log_fh
    if sys.stderr is None:
        sys.stderr = _log_fh

if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from ats_sources import normalize_url  # noqa: E402
from telemetry import emit_lauren_state, emit_toby_state  # noqa: E402
from toby import _drive_id_from_url, load_apply_queue, load_apply_queue_with_stats  # noqa: E402


def _toby_smart_fill_gemini(payload: dict) -> dict:
    """
    Lightweight multimodal Smart Fill using Gemini 2.5 Flash over pure urllib.request
    (0 MB extra SDK RAM on Render Free Tier!). Inspects both the visible viewport screenshot
    and the structured list of unfilled DOM fields to return exact fill actions.
    """
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        return {"ok": False, "error": "GEMINI_API_KEY not configured"}

    fields = payload.get("fields") or []
    if not fields:
        return {"ok": True, "actions": []}

    profile_path = ROOT_DIR / "toby" / "profile.yaml"
    profile_txt = profile_path.read_text(encoding="utf-8") if profile_path.exists() else ""
    job = payload.get("job") or {}
    page_url = str(payload.get("page_url") or "")
    page_title = str(payload.get("page_title") or "")

    prompt = (
        "You are Toby, an expert job application form-filling assistant for Nitin Jeremiah Vedanand.\n"
        "You are looking at a screenshot of a live job application form AND a JSON list of currently UNFILLED visible fields.\n"
        "Use BOTH the visual layout in the screenshot and the field metadata to decide what to fill for each field.\n\n"
        "STRICT RULES:\n"
        "1. NEVER fabricate employers, degrees, certifications, or metrics. Use ONLY facts from Candidate Profile below.\n"
        "2. NEVER fill passwords, OTP codes, SSN, bank details, or CAPTCHA fields — omit them.\n"
        "3. NEVER include a Submit button action.\n"
        "4. If a phone field has a separate Country code dropdown next to it, put '984-382-9995' (no +1) in Phone and select 'United States' in Country. Otherwise put '+1 9843829995'.\n"
        "5. For any website / portfolio / personal link field, use 'https://nitinjv.me/'.\n"
        "6. For work authorization: legally authorized in US = Yes; require sponsorship (H-1B/visa now or future) = Yes; willing to relocate / hybrid / onsite = Yes.\n"
        "7. For EEO / voluntary self-id: Gender = Male / Man, Hispanic/Latino = No, Race = South Asian or Asian, Veteran = Not a protected veteran, Disability = No.\n"
        "8. For 'Previously worked at <Company>?' or 'Have relatives at <Company>?' = No.\n"
        "9. For 'How did you hear about us?' = Company Website / Careers Page / Job Board / LinkedIn.\n"
        "10. For dropdowns/radios/button-groups that provide an 'options' list, pick the EXACT option text from 'options' that best matches.\n"
        "11. For searchable comboboxes with no pre-listed options, set action='select', value='<target option text>', and search='<short search text to type>'.\n"
        "12. Skip truly open-ended essay questions (like 'Why do you want to work here?' > 1 sentence) unless it's a short factual field (like expected graduation 'May 2027', GPA '3.9', notice period 'Immediate / May 2027', years of experience '2').\n\n"
        f"CURRENT JOB: {job.get('company', '')} — {job.get('title', '')} ({page_title} | {page_url})\n\n"
        f"CANDIDATE PROFILE:\n{profile_txt}\n\n"
        f"UNFILLED FIELDS JSON:\n{json.dumps(fields[:45], ensure_ascii=False)}\n\n"
        "Return ONLY JSON matching this schema:\n"
        '{"actions": [{"id": "tf_0", "action": "type" | "select" | "click" | "check", "value": "string", "search": "optional string for searchable combobox"}]}'
    )

    inputs: list[dict] = [{"type": "text", "text": prompt}]
    shot = str(payload.get("screenshot_b64") or "").strip()
    if shot:
        if "," in shot[:60]:
            shot = shot.split(",", 1)[1]
        inputs.append({"type": "image", "data": shot, "mime_type": "image/jpeg"})

    model = os.environ.get("TOBY_VISION_MODEL", os.environ.get("GEMINI_MODEL", "gemini-4-hydrogen")).strip() or "gemini-4-hydrogen"
    endpoint = "https://generativelanguage.googleapis.com/v1beta/interactions"
    req_body = {
        "model": model,
        "input": inputs,
    }
    try:
        req = urllib.request.Request(
            endpoint,
            data=json.dumps(req_body).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": api_key,
                "Api-Revision": "2026-05-20",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        text_chunks: list[str] = []

        def _collect_text(node: object) -> None:
            if isinstance(node, dict):
                if node.get("type") == "text" and isinstance(node.get("text"), str):
                    text_chunks.append(node["text"])
                elif isinstance(node.get("output_text"), str):
                    text_chunks.append(node["output_text"])
                for k in ("steps", "outputs", "content", "parts", "message"):
                    if k in node:
                        _collect_text(node[k])
            elif isinstance(node, list):
                for item in node:
                    _collect_text(item)

        _collect_text(raw)
        text = "\n".join(text_chunks).strip()
        if not text:
            return {"ok": False, "error": f"Empty text in response steps={str(raw.get('steps'))[:240]}"}
        # Extract JSON object even if wrapped in markdown fences or prose
        s_idx = text.find("{")
        e_idx = text.rfind("}")
        if s_idx != -1 and e_idx > s_idx:
            text = text[s_idx : e_idx + 1]
        parsed = json.loads(text)
        actions = parsed.get("actions") if isinstance(parsed, dict) else []
        if not isinstance(actions, list):
            actions = []
        return {"ok": True, "model": model, "actions": actions}
    except urllib.error.HTTPError as exc:
        err_body = ""
        try:
            err_body = exc.read().decode("utf-8", errors="ignore")[:220]
        except Exception:
            pass
        return {"ok": False, "error": f"HTTP {exc.code}: {err_body or exc}"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)[:260]}


def _load_lauren_sheet_summary() -> dict:
    """Read live Google Sheet Applications!A2:P1000 and compute Lauren's latest batch metrics + jobs."""
    sa_raw = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON", "").strip()
    if not sa_raw:
        return {"ok": False, "error": "GOOGLE_SERVICE_ACCOUNT_JSON not configured"}
    try:
        from google.oauth2 import service_account
        from googleapiclient.discovery import build
        from toby import _extract_url

        sa_info = json.loads(sa_raw)
        creds = service_account.Credentials.from_service_account_info(
            sa_info,
            scopes=["https://www.googleapis.com/auth/spreadsheets.readonly"],
        )
        sheets = build("sheets", "v4", credentials=creds, cache_discovery=False)
        sheet_id = os.environ.get("TRACKER_SHEET_ID", "1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg")
        resp = sheets.spreadsheets().values().get(
            spreadsheetId=sheet_id,
            range="Applications!A2:P1000",
            valueRenderOption="FORMULA",
        ).execute()
        raw_rows = resp.get("values") or []

        parsed_rows: list[dict] = []
        for idx, r in enumerate(raw_rows, start=2):
            if len(r) < 5:
                continue
            company = str(r[3] if len(r) > 3 else "").strip()
            title = str(r[4] if len(r) > 4 else "").strip()
            if not company and not title:
                continue
            date_raw = r[2] if len(r) > 2 else ""
            if isinstance(date_raw, (int, float)) or (isinstance(date_raw, str) and date_raw.strip().isdigit() and int(date_raw.strip()) > 30000):
                date_found = (dt.date(1899, 12, 30) + dt.timedelta(days=int(float(date_raw)))).isoformat()
            else:
                date_found = str(date_raw).strip()
            status = str(r[1] if len(r) > 1 else "To Apply").strip()
            url = _extract_url(r[15] if len(r) > 15 else "") or _extract_url(r[5] if len(r) > 5 else "")
            res_url = _extract_url(r[6] if len(r) > 6 else "")
            cl_url = _extract_url(r[7] if len(r) > 7 else "")
            score = r[8] if len(r) > 8 else ""
            tier = str(r[9] if len(r) > 9 else "Strong Fit").strip()
            ats_raw = str(r[10] if len(r) > 10 else "").strip().replace("%", "")
            ats_num: int | None = None
            try:
                v = float(ats_raw)
                ats_num = round(v * 100) if 0 < v <= 1 else round(v)
            except Exception:
                ats_num = None
            loc = str(r[12] if len(r) > 12 else "").strip()
            nc_local = any(k in loc.lower() for k in ("raleigh", "durham", "cary", "charlotte", "north carolina", ", nc"))
            parsed_rows.append({
                "row": idx,
                "date_found": date_found,
                "status": status,
                "company": company,
                "title": title,
                "url": url,
                "resume_drive_url": res_url,
                "cover_letter_drive_url": cl_url,
                "match_score": score,
                "tier": tier,
                "ats_match_pct": ats_num,
                "location": loc,
                "nc_local": nc_local,
            })

        dates = sorted({r["date_found"] for r in parsed_rows if r["date_found"]})
        latest_date = dates[-1] if dates else dt.date.today().isoformat()
        latest_jobs = [r for r in parsed_rows if r["date_found"] == latest_date]
        if not latest_jobs:
            latest_jobs = parsed_rows[-15:]

        bullseye = sum(1 for j in latest_jobs if "bullseye" in (j.get("tier") or "").lower())
        ats_vals = [j["ats_match_pct"] for j in latest_jobs if isinstance(j.get("ats_match_pct"), int)]
        avg_ats = round(sum(ats_vals) / len(ats_vals)) if ats_vals else 0

        return {
            "ok": True,
            "last_run_date": latest_date,
            "metrics": {
                "jobs_today": len(latest_jobs),
                "pdfs_today": len(latest_jobs) * 2,
                "bullseye_count": bullseye,
                "avg_ats_pct": avg_ats,
                "total_tracked": len(parsed_rows),
            },
            "recent_jobs": latest_jobs,
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc)[:220]}


def _skip_sheet_row(row_num: int) -> bool:
    """Set Applications!B{row_num} = 'Skipped' directly via Service Account."""
    sa_raw = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON", "").strip()
    if not sa_raw or not row_num:
        return False
    try:
        from google.oauth2 import service_account
        from googleapiclient.discovery import build

        sa_info = json.loads(sa_raw)
        creds = service_account.Credentials.from_service_account_info(
            sa_info,
            scopes=["https://www.googleapis.com/auth/spreadsheets"],
        )
        sheets = build("sheets", "v4", credentials=creds, cache_discovery=False)
        sheet_id = os.environ.get("TRACKER_SHEET_ID", "1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg")
        sheets.spreadsheets().values().update(
            spreadsheetId=sheet_id,
            range=f"Applications!B{row_num}",
            valueInputOption="USER_ENTERED",
            body={"values": [["Skipped"]]},
        ).execute()
        return True
    except Exception:
        return False


def _download_drive_pdf(file_id: str) -> tuple[bytes | None, str]:
    """Download a tailored PDF + its exact Drive filename via Service Account (read-only uses 0 quota!)."""
    sa_raw = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON", "").strip()
    if not sa_raw or not file_id:
        return None, ""
    try:
        from google.oauth2 import service_account
        from googleapiclient.discovery import build

        sa_info = json.loads(sa_raw)
        creds = service_account.Credentials.from_service_account_info(
            sa_info,
            scopes=["https://www.googleapis.com/auth/drive.readonly"],
        )
        drive = build("drive", "v3", credentials=creds, cache_discovery=False)
        meta = drive.files().get(fileId=file_id, fields="name").execute()
        filename = (meta.get("name") or "").strip()
        data = drive.files().get_media(fileId=file_id).execute()
        return data, filename
    except Exception:
        return None, ""

LAUREN_ONDEMAND_PROMPT = (
    "You are Lauren, Nitin Jeremiah Vedanand's Job Search and Application Strategist. "
    "Execute a full on-demand run right now by reading and following every step in "
    "c:/Users/nitin/OneDrive/Desktop/JobAgent/.gemini/skills/daily-job-hunter/SKILL.md, "
    "along with profile/preferences.yaml, profile/base_resume.md, profile/portfolio_summary.md, and profile/project_urls.json. "
    "Fetch newly opened US jobs from the last 24 hours (with a minor preference boost for Raleigh, RTP, Charlotte, and North Carolina), "
    "research each company, craft strictly truthful 1-page ATS resumes with unique project URLs and witty casual zero-dash cover letters, "
    "render PDFs in parallel via render-batch, upload PDFs to Google Drive, sync the live Google Sheet tracker, "
    "email the HTML digest and ZIP to nitinjvedanand@gmail.com, and push updated state to GitHub."
)


class RunState:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.running = False
        self.started_at: dt.datetime | None = None
        self.last_exit_code: int | None = None
        self.last_result: dict | None = None
        self.last_error: str = ""

    def to_dict(self) -> dict:
        with self.lock:
            elapsed = (
                int((dt.datetime.now(dt.timezone.utc) - self.started_at).total_seconds())
                if self.started_at and self.running
                else 0
            )
            return {
                "running": self.running,
                "started_at": self.started_at.isoformat() if self.started_at else None,
                "elapsed_sec": elapsed,
                "last_exit_code": self.last_exit_code,
                "last_error": self.last_error,
                "last_result": self.last_result,
            }


RUN_STATE = RunState()


def find_agentapi() -> str | None:
    found = shutil.which("agentapi") or shutil.which("agentapi.bat")
    if found:
        return found
    default_win = Path.home() / ".gemini" / "antigravity" / "bin" / "agentapi.bat"
    if default_win.exists():
        return str(default_win)
    return None


def detect_engine() -> tuple[str, list[str]]:
    """Return (engine_name, missing_env_vars)."""
    has_gemini = bool(os.environ.get("GEMINI_API_KEY", "").strip())
    is_render = bool(os.environ.get("RENDER", "").strip() or os.environ.get("PORT", "").strip())

    if has_gemini or is_render:
        missing = []
        if not has_gemini:
            missing.append("GEMINI_API_KEY")
        has_email = bool(
            os.environ.get("RESEND_API_KEY", "").strip()
            or os.environ.get("EMAIL_WEBHOOK_URL", "").strip()
            or os.environ.get("GMAIL_APP_PASSWORD", "").strip()
        )
        if not has_email:
            missing.append("RESEND_API_KEY")
        return ("gemini_cloud", missing)

    if find_agentapi():
        return ("agentapi_local", [])

    return ("unconfigured", ["GEMINI_API_KEY", "GMAIL_APP_PASSWORD"])


def _parse_trailing_json(stdout: str) -> dict | None:
    txt = (stdout or "").strip()
    if not txt:
        return None
    idx = txt.rfind("\n{")
    cand = txt[idx + 1:] if idx != -1 else txt
    try:
        return json.loads(cand)
    except Exception:
        return None


def _run_cloud_worker(hours: int = 24) -> None:
    """
    Run Lauren in TWO sequential isolated subprocesses so peak RAM stays <250MB on 512MB Render Free:
      Phase 1 (LAUREN_PHASE=tailor):  ATS search + Gemini scoring/research/tailoring -> exits & frees 100% RAM.
      Phase 2 (LAUREN_PHASE=deliver): Fresh tiny Python process -> WeasyPrint PDFs + Sheet sync + Resend email.
    """
    try:
        env1 = os.environ.copy()
        env1["SEARCH_HOURS"] = str(hours)
        env1["LAUREN_PHASE"] = "tailor"
        p1 = subprocess.run(
            [sys.executable, str(SCRIPT_DIR / "lauren_cloud.py")],
            cwd=str(ROOT_DIR),
            env=env1,
            capture_output=True,
            text=True,
            timeout=600,
        )
        res1 = _parse_trailing_json(p1.stdout)
        if p1.returncode != 0 or not (res1 and res1.get("ok")):
            err = str((res1 or {}).get("error") or (p1.stderr or p1.stdout)[-300:] or f"Phase 1 exit {p1.returncode}")
            with RUN_STATE.lock:
                RUN_STATE.last_result = res1
                RUN_STATE.last_exit_code = p1.returncode or 1
                RUN_STATE.last_error = err
                RUN_STATE.running = False
            return

        state_file = (res1 or {}).get("state_file")
        if not state_file or not Path(state_file).exists():
            # Zero new jobs found in Phase 1 (clean completion!)
            with RUN_STATE.lock:
                RUN_STATE.last_result = res1
                RUN_STATE.last_exit_code = 0
                RUN_STATE.last_error = ""
                RUN_STATE.running = False
            return

        # Phase 1 has completely exited -> Linux has reclaimed 100% of google-genai + ATS memory!
        env2 = os.environ.copy()
        env2["LAUREN_PHASE"] = "deliver"
        env2["LAUREN_STATE_FILE"] = str(state_file)
        p2 = subprocess.run(
            [sys.executable, str(SCRIPT_DIR / "lauren_cloud.py")],
            cwd=str(ROOT_DIR),
            env=env2,
            capture_output=True,
            text=True,
            timeout=600,
        )
        res2 = _parse_trailing_json(p2.stdout)
        ok = p2.returncode == 0 and bool((res2 or {}).get("ok"))
        err_msg = "" if ok else str((res2 or {}).get("error") or (p2.stderr or p2.stdout)[-300:] or f"Phase 2 exit {p2.returncode}")
        with RUN_STATE.lock:
            RUN_STATE.last_result = res2
            RUN_STATE.last_exit_code = 0 if ok else (p2.returncode or 1)
            RUN_STATE.last_error = err_msg
            RUN_STATE.running = False
    except Exception as exc:
        with RUN_STATE.lock:
            RUN_STATE.last_exit_code = -1
            RUN_STATE.last_error = str(exc)
            RUN_STATE.running = False
        emit_lauren_state("idle", f"Hit an error: {str(exc)[:110]}", progress=1.0, log_entry=f"Cloud error: {exc}")


def _run_agentapi_worker(agentapi_path: str) -> None:
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    today = dt.date.today().isoformat()
    cmd = [
        agentapi_path,
        "new-conversation",
        f"--title=Lauren On-Demand Job Hunt ({today})",
        "--",
        LAUREN_ONDEMAND_PROMPT,
    ]
    try:
        with LOG_FILE.open("w", encoding="utf-8") as lf:
            lf.write(f"[{dt.datetime.now().isoformat()}] Starting Lauren via {agentapi_path}\n")
            lf.flush()
            proc = subprocess.run(
                cmd,
                cwd=str(ROOT_DIR),
                stdout=lf,
                stderr=subprocess.STDOUT,
                text=True,
                timeout=900,
            )
            code = proc.returncode
        with RUN_STATE.lock:
            RUN_STATE.last_exit_code = code
            RUN_STATE.last_error = "" if code == 0 else f"agentapi exited with code {code}"
            RUN_STATE.running = False
        if code != 0:
            emit_lauren_state("idle", "Run stopped early — check the local run log for details.", progress=1.0)
    except Exception as exc:
        with RUN_STATE.lock:
            RUN_STATE.last_exit_code = -1
            RUN_STATE.last_error = str(exc)
            RUN_STATE.running = False
        emit_lauren_state("idle", "Couldn't start the run — check the local log.", progress=1.0)


class CozyLoftHandler(SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        origin = self.headers.get("Origin", "*")
        self.send_header("Access-Control-Allow-Origin", origin if origin else "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Expose-Headers", "X-Filename, Content-Disposition")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        if self.path.startswith("/state/") or self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        super().end_headers()

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.end_headers()

    def _send_json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload, indent=2).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path.startswith("/pdfs/"):
            rel_raw = urllib.parse.unquote(self.path[len("/pdfs/"):].split("?", 1)[0]).lstrip("/")
            pdf_root = (ROOT_DIR / "output").resolve()
            target = (pdf_root / rel_raw).resolve()
            if str(target).startswith(str(pdf_root)) and target.is_file() and target.suffix.lower() in (".pdf", ".zip"):
                data = target.read_bytes()
                ctype = "application/pdf" if target.suffix.lower() == ".pdf" else "application/zip"
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            self._send_json(404, {"error": "PDF not found"})
            return
        if self.path.startswith("/api/health"):
            engine, missing = detect_engine()
            is_render = bool(os.environ.get("RENDER", "").strip() or os.environ.get("PORT", "").strip())
            self._send_json(200, {
                "ok": True,
                "mode": "cloud_render" if is_render else "live_local",
                "engine": engine,
                "ready": len(missing) == 0 and engine != "unconfigured",
                "missing_env": missing,
                "drive_sheets_enabled": bool(os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON", "").strip()),
                "github_pdf_storage": bool(os.environ.get("GITHUB_TOKEN", "").strip()),
                "lauren": RUN_STATE.to_dict(),
            })
            return
        if self.path.startswith("/api/lauren/status"):
            self._send_json(200, RUN_STATE.to_dict())
            return
        if self.path.startswith("/api/lauren/sheet-summary"):
            res = _load_lauren_sheet_summary()
            self._send_json(200 if res.get("ok") else 502, res)
            return
        if self.path.startswith("/api/toby/queue"):
            source, jobs, applied_count, total_count = load_apply_queue_with_stats()
            self._send_json(200, {
                "ok": True,
                "source": source,
                "count": len(jobs),
                "applied_count": applied_count,
                "total_count": total_count,
                "jobs": jobs[:50],
            })
            return
        if self.path.startswith("/api/toby/match"):
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            target_url = (qs.get("url") or [""])[0].strip()
            norm_target = normalize_url(target_url)
            _, jobs = load_apply_queue()
            matched = None
            for j in jobs:
                if norm_target and normalize_url(j.get("url", "")) == norm_target:
                    matched = j
                    break
            if not matched and target_url:
                for j in jobs:
                    ju = (j.get("url") or "").strip()
                    if ju and (ju in target_url or target_url in ju):
                        matched = j
                        break
            self._send_json(200, {"ok": bool(matched), "job": matched})
            return
        if self.path.startswith("/api/toby/pdf"):
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            raw_url = (qs.get("url") or [""])[0].strip()
            file_id = (qs.get("file_id") or [""])[0].strip() or _drive_id_from_url(raw_url)
            pdf_bytes: bytes | None = None
            pdf_name = ""
            if file_id:
                pdf_bytes, pdf_name = _download_drive_pdf(file_id)
            if not pdf_bytes and raw_url.startswith("https://raw.githubusercontent.com/NitinJV18/JobAgent/"):
                try:
                    gh_headers = {"User-Agent": "Toby-PDF-Proxy"}
                    gh_tok = os.environ.get("GITHUB_TOKEN", "").strip()
                    if gh_tok:
                        gh_headers["Authorization"] = f"Bearer {gh_tok}"
                    req = urllib.request.Request(raw_url, headers=gh_headers)
                    with urllib.request.urlopen(req, timeout=20) as resp:
                        pdf_bytes = resp.read()
                    pdf_name = urllib.parse.unquote(Path(urllib.parse.urlsplit(raw_url).path).name)
                except Exception:
                    pdf_bytes = None
            if not pdf_bytes and raw_url and "/pdfs/" in raw_url:
                rel_raw = urllib.parse.unquote(raw_url.split("/pdfs/", 1)[1].split("?", 1)[0]).lstrip("/")
                pdf_root = (ROOT_DIR / "output").resolve()
                target = (pdf_root / rel_raw).resolve()
                if str(target).startswith(str(pdf_root)) and target.is_file() and target.suffix.lower() == ".pdf":
                    pdf_bytes = target.read_bytes()
                    pdf_name = target.name
            if not pdf_bytes:
                self._send_json(404, {"error": "PDF not found or Drive read unavailable"})
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
            self.send_header("Content-Length", str(len(pdf_bytes)))
            if pdf_name:
                safe_name = pdf_name.replace('"', "").replace("\r", "").replace("\n", "")
                disposition = "attachment" if (qs.get("download") or [""])[0] in ("1", "true", "yes") else "inline"
                self.send_header("X-Filename", safe_name)
                self.send_header("Content-Disposition", f'{disposition}; filename="{safe_name}"')
            elif (qs.get("download") or [""])[0] in ("1", "true", "yes"):
                self.send_header("Content-Disposition", 'attachment; filename="Nitin_Vedanand_Document.pdf"')
            self.end_headers()
            self.wfile.write(pdf_bytes)
            return
        super().do_GET()

    def do_POST(self) -> None:
        if self.path.startswith("/api/lauren/run"):
            engine, missing = detect_engine()
            if engine == "gemini_cloud" and "GEMINI_API_KEY" in missing:
                self._send_json(503, {
                    "started": False,
                    "error": "Add GEMINI_API_KEY (and GMAIL_APP_PASSWORD) in your Render Environment Variables first!",
                })
                return
            if engine == "unconfigured":
                self._send_json(503, {
                    "started": False,
                    "error": "Set GEMINI_API_KEY or run locally with Antigravity to trigger Lauren.",
                })
                return

            # Parse optional JSON body (e.g., {"hours": 24})
            hours = 24
            try:
                clen = int(self.headers.get("Content-Length", "0"))
                if clen > 0:
                    body = json.loads(self.rfile.read(clen).decode("utf-8", errors="ignore"))
                    if isinstance(body, dict) and body.get("hours"):
                        hours = int(body["hours"])
            except Exception:
                pass

            with RUN_STATE.lock:
                if RUN_STATE.running:
                    self._send_json(409, {
                        "started": False,
                        "message": "Lauren is already mid-hunt! Watch her live in the loft.",
                        "status": RUN_STATE.to_dict(),
                    })
                    return
                RUN_STATE.running = True
                RUN_STATE.started_at = dt.datetime.now(dt.timezone.utc)
                RUN_STATE.last_exit_code = None
                RUN_STATE.last_error = ""
                RUN_STATE.last_result = None

            emit_lauren_state(
                state="searching",
                thought_bubble="On it — checking today's new US and NC openings now...",
                progress=0.08,
                log_entry=f"Run started from Cozy Agent Loft ({engine})",
            )

            if engine == "gemini_cloud":
                t = threading.Thread(target=_run_cloud_worker, args=(hours,), daemon=True)
            else:
                t = threading.Thread(target=_run_agentapi_worker, args=(find_agentapi(),), daemon=True)
            t.start()

            self._send_json(202, {
                "started": True,
                "engine": engine,
                "message": "Lauren is on the move! Watch her live in the loft — your Gmail digest & Sheet will update when she finishes.",
            })
            return

        if self.path.startswith("/api/toby/smart-fill"):
            try:
                clen = int(self.headers.get("Content-Length", "0"))
                if clen > 3_500_000:
                    self._send_json(413, {"ok": False, "error": "Payload too large"})
                    return
                body = json.loads(self.rfile.read(clen).decode("utf-8", errors="ignore")) if clen > 0 else {}
            except Exception as exc:
                self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
                return
            res = _toby_smart_fill_gemini(body if isinstance(body, dict) else {})
            self._send_json(200 if res.get("ok") else 502, res)
            return

        if self.path.startswith("/api/toby/skip"):
            row_num = 0
            company = ""
            try:
                clen = int(self.headers.get("Content-Length", "0"))
                if clen > 0:
                    body = json.loads(self.rfile.read(clen).decode("utf-8", errors="ignore"))
                    if isinstance(body, dict):
                        row_num = int(body.get("row") or 0)
                        company = str(body.get("company") or "").strip()
            except Exception:
                pass
            if not row_num:
                self._send_json(400, {"ok": False, "error": "Missing row number"})
                return
            ok = _skip_sheet_row(row_num)
            source, jobs, applied_count, total_count = load_apply_queue_with_stats()
            self._send_json(200 if ok else 502, {
                "ok": ok,
                "message": f"Skipped {company} in Live Sheet!" if ok else "Failed to update Sheet",
                "source": source,
                "count": len(jobs),
                "applied_count": applied_count,
                "total_count": total_count,
                "jobs": jobs[:50],
            })
            return

        if self.path.startswith("/api/toby/mark-applied"):
            row_num = 0
            company = ""
            title = ""
            url = ""
            try:
                clen = int(self.headers.get("Content-Length", "0"))
                if clen > 0:
                    body = json.loads(self.rfile.read(clen).decode("utf-8", errors="ignore"))
                    if isinstance(body, dict):
                        row_num = int(body.get("row") or 0)
                        company = str(body.get("company") or "").strip()
                        title = str(body.get("title") or "").strip()
                        url = str(body.get("url") or "").strip()
            except Exception:
                pass
            if not row_num:
                self._send_json(400, {"ok": False, "error": "Missing row number"})
                return

            batch_file = ROOT_DIR / "toby" / "mark_applied_batch.json"
            proc = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPT_DIR / "toby.py"),
                    "mark-applied",
                    "--row",
                    str(row_num),
                    "--company",
                    company,
                    "--title",
                    title,
                    "--url",
                    url,
                    "--out-batch",
                    str(batch_file),
                ],
                cwd=str(ROOT_DIR),
                capture_output=True,
                text=True,
                timeout=25,
            )
            source, jobs, applied_count, total_count = load_apply_queue_with_stats()
            emit_toby_state(
                state="celebrating",
                thought_bubble=f"Checked off {company} in your Live Sheet! {len(jobs)} unticked left.",
                queue_count=len(jobs),
                submitted_total=applied_count,
                queue_preview=jobs[:25],
                log_entry=f"Marked Row {row_num} ({company}) Applied via Loft/Extension",
            )
            self._send_json(200, {
                "ok": proc.returncode == 0,
                "message": f"Marked {company} as Applied!",
                "source": source,
                "count": len(jobs),
                "applied_count": applied_count,
                "total_count": total_count,
                "jobs": jobs[:50],
            })
            return

        self._send_json(404, {"error": "Not found"})


def main() -> None:
    default_port = int(os.environ.get("PORT", "5173"))
    default_host = "0.0.0.0" if os.environ.get("PORT") or os.environ.get("RENDER") else "127.0.0.1"

    parser = argparse.ArgumentParser(description="Run Nitin's Cozy Agent Loft server (Render & Local)")
    parser.add_argument("--port", type=int, default=default_port)
    parser.add_argument("--host", default=default_host)
    parser.add_argument("--open", action="store_true", help="Open browser automatically")
    args = parser.parse_args()

    engine, missing = detect_engine()
    handler = functools.partial(CozyLoftHandler, directory=str(OFFICE_DIR))
    server = ThreadingHTTPServer((args.host, args.port), handler)
    url = f"http://localhost:{args.port}"
    print(f"Cozy Agent Loft listening on http://{args.host}:{args.port} | engine={engine} | missing_env={missing}", flush=True)
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Cozy Agent Loft server.")


if __name__ == "__main__":
    main()
