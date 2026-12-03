"""
Live Agent Telemetry Emitter for Nitin's 3D Virtual Workspace ("Agent Loft").

Writes sanitized, PII-free status snapshots to:
  office/public/state/agents.json

Safe for both local live watching and GitHub Pages builds (never includes phone numbers,
personal emails, or raw resume text — only Lauren's state, animation, thought bubble,
run metrics, and today's job titles/companies/scores/links).
"""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
STATE_FILE = ROOT_DIR / "office" / "state" / "agents.json"

DEFAULT_SHEET_URL = "https://docs.google.com/spreadsheets/d/1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg/edit"
DEFAULT_DRIVE_URL = "https://drive.google.com/drive/folders/1dF63tiZM_5i9aRZdKAGVLp-Z9isWFD3q"

STATE_ANIMATION_MAP = {
    "idle": "sip_coffee",
    "searching": "scan_radar",
    "tailoring": "typing_fast",
    "uploading": "cloud_sync",
    "delivering": "mail_run",
    "checking_mail": "check_inbox",
    "celebrating": "celebrate_bounce",
    "filling": "typing_forms",
    "waiting_user": "wave_help",
}


def default_toby_state() -> dict[str, Any]:
    return {
        "id": "toby",
        "name": "Toby",
        "role": "Application Copilot",
        "desk": "desk-2",
        "accent": "#10b981",
        "state": "idle",
        "animation": "sip_coffee",
        "thought_bubble": "Ready whenever you want me to fill out roles from Lauren's sheet.",
        "progress": 1.0,
        "schedule": "On-Demand Copilot",
        "current_job": "",
        "metrics": {
            "queue_count": 22,
            "prepped_today": 0,
            "waiting_on_you": 0,
            "submitted_total": 0,
        },
        "links": {
            "tracker_sheet": DEFAULT_SHEET_URL,
            "drive_folder": DEFAULT_DRIVE_URL,
        },
        "queue_preview": [],
        "activity_log": [],
    }


def load_agents_state() -> dict[str, Any]:
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {
        "workspace_name": "Nitin's Cozy Agent Loft",
        "updated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "agents": {
            "lauren": {
                "id": "lauren",
                "name": "Lauren",
                "role": "Job Search & Application Strategist",
                "desk": "desk-1",
                "accent": "#f472b6",
                "state": "idle",
                "animation": "sip_coffee",
                "thought_bubble": "Coffee's fresh. Ready whenever you want me to check new openings.",
                "progress": 1.0,
                "schedule": "Daily at 9:00 AM ET",
                "last_run_date": "",
                "metrics": {
                    "jobs_today": 0,
                    "pdfs_today": 0,
                    "bullseye_count": 0,
                    "avg_ats_pct": 0,
                    "total_tracked": 0,
                    "applied_count": 0,
                    "interview_count": 0,
                },
                "links": {
                    "tracker_sheet": DEFAULT_SHEET_URL,
                    "drive_folder": DEFAULT_DRIVE_URL,
                },
                "recent_jobs": [],
                "activity_log": [],
            },
            "toby": default_toby_state(),
        },
    }


def emit_lauren_state(
    state: str,
    thought_bubble: str,
    progress: float = 1.0,
    metrics: dict[str, Any] | None = None,
    links: dict[str, str] | None = None,
    recent_jobs: list[dict[str, Any]] | None = None,
    last_run_date: str | None = None,
    log_entry: str | None = None,
) -> dict[str, Any]:
    data = load_agents_state()
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    data["updated_at"] = now_iso

    lauren = data.setdefault("agents", {}).setdefault("lauren", {})
    lauren["id"] = "lauren"
    lauren["name"] = "Lauren"
    lauren["role"] = "Job Search & Application Strategist"
    lauren["desk"] = "desk-1"
    lauren["accent"] = "#f472b6"
    lauren["state"] = state
    lauren["animation"] = STATE_ANIMATION_MAP.get(state, "sip_coffee")
    lauren["thought_bubble"] = thought_bubble
    lauren["progress"] = round(max(0.0, min(1.0, float(progress))), 2)
    lauren["schedule"] = "Daily at 9:00 AM ET"
    lauren["updated_at"] = now_iso

    if last_run_date:
        lauren["last_run_date"] = last_run_date
    if metrics:
        lauren.setdefault("metrics", {}).update(metrics)
    if links:
        lauren.setdefault("links", {}).update({k: v for k, v in links.items() if v})
    if recent_jobs is not None:
        # Strictly sanitize: only public-safe job metadata
        lauren["recent_jobs"] = [
            {
                "company": j.get("company", ""),
                "title": j.get("title", ""),
                "track": j.get("track", ""),
                "tier": j.get("tier", "Strong Fit"),
                "match_score": j.get("match_score", 0),
                "ats_match_pct": j.get("ats_match_pct"),
                "location": j.get("location", ""),
                "nc_local": bool(j.get("nc_local")),
                "url": j.get("url", ""),
                "resume_drive_url": j.get("resume_drive_url", ""),
                "cover_letter_drive_url": j.get("cover_letter_drive_url", ""),
            }
            for j in recent_jobs[:20]
        ]

    logs = lauren.setdefault("activity_log", [])
    if log_entry:
        logs.insert(0, {"time": now_iso, "state": state, "message": log_entry})
        lauren["activity_log"] = logs[:12]

    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    return data


def emit_toby_state(
    state: str,
    thought_bubble: str,
    progress: float = 1.0,
    current_job: str | None = None,
    metrics: dict[str, Any] | None = None,
    queue_preview: list[dict[str, Any]] | None = None,
    log_entry: str | None = None,
) -> dict[str, Any]:
    data = load_agents_state()
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    data["updated_at"] = now_iso

    toby = data.setdefault("agents", {}).setdefault("toby", default_toby_state())
    toby["id"] = "toby"
    toby["name"] = "Toby"
    toby["role"] = "Application Copilot"
    toby["desk"] = "desk-2"
    toby["accent"] = "#10b981"
    toby["state"] = state
    toby["animation"] = STATE_ANIMATION_MAP.get(state, "sip_coffee")
    toby["thought_bubble"] = thought_bubble
    toby["progress"] = round(max(0.0, min(1.0, float(progress))), 2)
    toby["schedule"] = "On-Demand Copilot"
    toby["updated_at"] = now_iso

    if current_job is not None:
        toby["current_job"] = current_job
    if metrics:
        toby.setdefault("metrics", {}).update(metrics)
    if queue_preview is not None:
        toby["queue_preview"] = [
            {
                "row": j.get("row"),
                "company": j.get("company", ""),
                "title": j.get("title", ""),
                "match_score": j.get("match_score", ""),
                "tier": j.get("tier", "Strong Fit"),
                "ats_match_pct": j.get("ats_match_pct", ""),
                "location": j.get("location", ""),
                "url": j.get("url", ""),
                "resume_url": j.get("resume_url", ""),
                "cover_letter_url": j.get("cover_letter_url", ""),
            }
            for j in queue_preview[:15]
        ]

    logs = toby.setdefault("activity_log", [])
    if log_entry:
        logs.insert(0, {"time": now_iso, "state": state, "message": log_entry})
        toby["activity_log"] = logs[:12]

    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    return data
