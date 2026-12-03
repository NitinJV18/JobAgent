"""
Nitin's Cozy Agent Loft — Local 3D Workspace Server & Live Lauren Runner.

Serves office/ on http://localhost:5173 AND exposes local API endpoints so clicking
"Run Lauren Now" inside the 3D Cozy Agent Loft genuinely triggers Lauren via Antigravity's
`agentapi new-conversation` CLI, animates her live through every stage, and emails the digest!

Usage:
  python scripts/loft_server.py
  python scripts/loft_server.py --port 5173 --open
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
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
OFFICE_DIR = ROOT_DIR / "office"
LOG_FILE = ROOT_DIR / "output" / "last_ondemand_run.log"

if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from telemetry import emit_lauren_state  # noqa: E402

LAUREN_ONDEMAND_PROMPT = (
    "Run an on-demand Daily JobAgent v2.0 workflow as Lauren for Nitin Jeremiah Vedanand. "
    "First read the full procedure in c:/Users/nitin/OneDrive/Desktop/JobAgent/.gemini/skills/daily-job-hunter/SKILL.md, "
    "along with profile/preferences.yaml, profile/base_resume.md, profile/portfolio_summary.md, and profile/project_urls.json. "
    "Step 1: Run bare gmail readonly search for recent application/interview emails and pass the output to sync-tracker --gmail-json. "
    "Step 2: Execute 6-source live discovery (fetch-live --hours 24 --only-new) plus targeted search_web queries for US roles opened in the last 24 hours "
    "(with a minor preference boost for Raleigh, Durham, RTP, Charlotte, and North Carolina roles while keeping strong nationwide US roles; exclude 8+ years floors and explicit no-sponsorship/clearance roles). "
    "Deduplicate with check-seen. "
    "Step 3: Run search_web company research for every unique hiring company's recent launches and strategy. "
    "Step 4: Build batch_specs.json with strictly truthful tailored 1-page ATS resumes (linking every project directly to its unique URL in profile/project_urls.json), "
    "human/witty/casual/company-researched 1-page cover letters with STRICTLY ZERO DASHES, jd_text for ATS keyword auditing, and copy-ready zero-dash LinkedIn DMs for the top 5 roles, "
    "then render all PDFs in parallel using render-batch --workers 4. "
    "Step 5: Upload PDFs to Google Drive (/JobAgent/YYYY-MM-DD/, root ID 1dF63tiZM_5i9aRZdKAGVLp-Z9isWFD3q) using bare gdrive mutate mkdir and gdrive mutate upload, "
    "then run attach-drive-links and record-jobs. Next run two-way Google Sheets sync on tracker spreadsheet 1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg "
    "(bare gsheets readonly read Applications!A2:P1000 --json -> prepare-sheet-sync -> bare gsheets mutate batch when batch_ops_count > 0), then run package-day. "
    "Step 6: Deliver the phone-friendly HTML digest + ZIP to nitinjvedanand@gmail.com via gmail mutate send-with-attachment --ignore-sharing-checks "
    "(falling back to gmail mutate create-draft --ignore-sharing-checks if unattended send is blocked; follow C:/Users/nitin/.gemini/config/plugins/gmail/skills/gmail/SKILL.md for Windows quoting), "
    "and push updated history/tracker/office telemetry to GitHub via git-sync."
)


class RunState:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.running = False
        self.started_at: dt.datetime | None = None
        self.last_exit_code: int | None = None
        self.last_error: str = ""

    def to_dict(self) -> dict:
        with self.lock:
            elapsed = int((dt.datetime.now(dt.timezone.utc) - self.started_at).total_seconds()) if self.started_at and self.running else 0
            return {
                "running": self.running,
                "started_at": self.started_at.isoformat() if self.started_at else None,
                "elapsed_sec": elapsed,
                "last_exit_code": self.last_exit_code,
                "last_error": self.last_error,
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


def _run_lauren_worker(agentapi_path: str) -> None:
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
            emit_lauren_state(
                "idle",
                "Finished with a snag — check output/last_ondemand_run.log!",
                progress=1.0,
                log_entry=f"On-demand run exited with code {code}",
            )
    except Exception as exc:
        with RUN_STATE.lock:
            RUN_STATE.last_exit_code = -1
            RUN_STATE.last_error = str(exc)
            RUN_STATE.running = False
        emit_lauren_state(
            "idle",
            "Oops, hit an error launching the run. Ready to try again!",
            progress=1.0,
            log_entry=f"Launch error: {exc}",
        )


class CozyLoftHandler(SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        # Never cache live state JSON or API responses
        if self.path.startswith("/state/") or self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        super().end_headers()

    def _send_json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload, indent=2).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path.startswith("/api/health"):
            self._send_json(200, {
                "ok": True,
                "mode": "live_local",
                "agentapi_available": bool(find_agentapi()),
                "lauren": RUN_STATE.to_dict(),
            })
            return
        if self.path.startswith("/api/lauren/status"):
            self._send_json(200, RUN_STATE.to_dict())
            return
        super().do_GET()

    def do_POST(self) -> None:
        if self.path.startswith("/api/lauren/run"):
            agentapi_path = find_agentapi()
            if not agentapi_path:
                self._send_json(503, {
                    "started": False,
                    "error": "Antigravity CLI (agentapi) was not found on this machine.",
                })
                return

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

            # Immediately kick Lauren into live searching animation in the 3D loft!
            emit_lauren_state(
                state="searching",
                thought_bubble="On it! Launching live 24h US + Raleigh/NC job hunt now...",
                progress=0.08,
                log_entry="On-demand run triggered from 3D Cozy Agent Loft",
            )

            t = threading.Thread(target=_run_lauren_worker, args=(agentapi_path,), daemon=True)
            t.start()

            self._send_json(202, {
                "started": True,
                "message": "Lauren is on the move! Watch her live in the loft — your Gmail digest & Sheet will update when she finishes.",
            })
            return

        self._send_json(404, {"error": "Not found"})


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Nitin's Cozy Agent Loft local bridge server")
    parser.add_argument("--port", type=int, default=5173)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--open", action="store_true", help="Open browser automatically")
    args = parser.parse_args()

    handler = functools.partial(CozyLoftHandler, directory=str(OFFICE_DIR))
    server = ThreadingHTTPServer((args.host, args.port), handler)
    url = f"http://localhost:{args.port}"
    print(f"Cozy Agent Loft live at {url} (agentapi={'OK' if find_agentapi() else 'MISSING'})")
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Cozy Agent Loft server.")


if __name__ == "__main__":
    main()
