"""
Nitin's Cozy Agent Loft — Zero-Leak Cloud (Render Free Tier) & Local 3D Workspace Server.

Key Render Free Tier (512 MB RAM) guarantees:
  - ZERO `googleapiclient.discovery.build()` calls in this long-lived server process
    (discovery.build leaks ~15-25 MB per call). All Google Sheets & Drive calls use a single
    cached OAuth2 Service Account bearer token + Python's built-in `urllib.request`.
  - Unified `GET /api/loft/sync` with a 5-second TTL cache serves BOTH Lauren & Toby from
    one tiny Sheets REST call, keeping idle & steady-state RSS at ~30-45 MB (<10% of 512 MB).
  - Lauren runs in two sequential isolated subprocesses (`tailor` -> exit -> `deliver`).
  - Toby AI Smart Fill calls Gemini Interactions REST API directly via `urllib.request`.

Usage:
  Render: python scripts/loft_server.py
  Local:  python scripts/loft_server.py --port 5173 --open
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import functools
import gc
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
import zlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
OFFICE_DIR = ROOT_DIR / "office"
LOG_FILE = ROOT_DIR / "output" / "last_ondemand_run.log"
DEFAULT_SHEET_ID = os.environ.get("TRACKER_SHEET_ID", "1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg")


def _enforce_flash_model(raw_model: str, fallback: str = "gemini-3.5-flash-lite") -> str:
    """Guarantee only cost-efficient Gemini Flash / Flash-Lite models run in daily production."""
    m = (raw_model or "").strip()
    if not m or m.lower() == "auto":
        return fallback
    if os.environ.get("ALLOW_NON_FLASH_MODELS", "").strip() in ("1", "true", "yes"):
        return m
    if "flash" not in m.lower():
        return fallback
    return m


def _get_active_flash_models(today: dt.date | None = None) -> dict[str, Any]:
    d = today or dt.date.today()
    auto_tailor = "gemini-3.8-flash" if d <= dt.date(2026, 12, 31) else "gemini-3.5-flash-lite"
    return {
        "flash_only_enforced": os.environ.get("ALLOW_NON_FLASH_MODELS", "").strip() not in ("1", "true", "yes"),
        "lauren_tailor": _enforce_flash_model(os.environ.get("GEMINI_TAILOR_MODEL", "auto"), auto_tailor),
        "lauren_fast": _enforce_flash_model(os.environ.get("GEMINI_FAST_MODEL", "gemini-3.5-flash-lite"), "gemini-3.5-flash-lite"),
        "toby_vision": _enforce_flash_model(
            os.environ.get("TOBY_VISION_MODEL", os.environ.get("GEMINI_FAST_MODEL", "gemini-3.5-flash-lite")),
            "gemini-3.5-flash-lite",
        ),
        "toby_dm": _enforce_flash_model(os.environ.get("TOBY_GEMINI_MODEL", "gemini-3.5-flash-lite"), "gemini-3.5-flash-lite"),
    }

# When launched silently via pythonw.exe on Windows, sys.stdout/sys.stderr are None.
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

from ats_audit import sanitize_no_dashes  # noqa: E402
from ats_sources import CHRISTIAN_ORG_REGEX, is_grad_or_early_career, is_senior_edge_title, normalize_url  # noqa: E402
from telemetry import emit_lauren_state, emit_toby_state  # noqa: E402
from toby import _drive_id_from_url, _extract_url, load_apply_queue_with_stats  # noqa: E402


# ---------------------------------------------------------------------------
# Zero-leak Process Memory Telemetry & Cached Google Service Account Bearer Token
# ---------------------------------------------------------------------------
def _get_process_rss_mb() -> float:
    """Return current process RSS in MB on Linux (0.0 on Windows)."""
    try:
        status = Path("/proc/self/status").read_text(encoding="utf-8")
        for line in status.splitlines():
            if line.startswith("VmRSS:"):
                kb = int(line.split()[1])
                return round(kb / 1024.0, 1)
    except Exception:
        pass
    return 0.0


_GOOGLE_CRED_LOCK = threading.Lock()
_GOOGLE_CREDS: Any = None
_GOOGLE_REQ: Any = None


def _get_google_bearer_token() -> str | None:
    """
    Maintain ONE cached google.oauth2 Service Account Credentials instance and refresh its
    bearer token only when expired (~once/hour). Uses ~0 MB per request vs ~20 MB leaked
    by googleapiclient.discovery.build().
    """
    global _GOOGLE_CREDS, _GOOGLE_REQ
    sa_raw = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON", "").strip()
    if not sa_raw:
        return None
    with _GOOGLE_CRED_LOCK:
        try:
            if _GOOGLE_CREDS is None:
                from google.auth.transport.requests import Request
                from google.oauth2 import service_account

                sa_info = json.loads(sa_raw)
                _GOOGLE_CREDS = service_account.Credentials.from_service_account_info(
                    sa_info,
                    scopes=[
                        "https://www.googleapis.com/auth/spreadsheets",
                        "https://www.googleapis.com/auth/drive.readonly",
                    ],
                )
                _GOOGLE_REQ = Request()
            if not _GOOGLE_CREDS.valid or not _GOOGLE_CREDS.token:
                _GOOGLE_CREDS.refresh(_GOOGLE_REQ)
            return str(_GOOGLE_CREDS.token)
        except Exception:
            return None


def _google_rest_json(url: str, method: str = "GET", body: dict | None = None, timeout: int = 18) -> dict | None:
    token = _get_google_bearer_token()
    if not token:
        return None
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
        "User-Agent": "CozyLoft-ZeroLeak/2.0",
    }
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json; charset=utf-8"
        data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _download_drive_pdf(file_id: str) -> tuple[bytes | None, str]:
    """Download a tailored PDF + its exact Drive filename via zero-leak Drive REST API."""
    if not file_id:
        return None, ""
    token = _get_google_bearer_token()
    if not token:
        return None, ""
    headers = {"Authorization": f"Bearer {token}", "User-Agent": "CozyLoft-PDF/2.0"}
    try:
        meta_url = f"https://www.googleapis.com/drive/v3/files/{urllib.parse.quote(file_id)}?fields=name"
        meta = _google_rest_json(meta_url, method="GET", timeout=15) or {}
        filename = str(meta.get("name") or "").strip()

        media_url = f"https://www.googleapis.com/drive/v3/files/{urllib.parse.quote(file_id)}?alt=media"
        req = urllib.request.Request(media_url, headers=headers, method="GET")
        with urllib.request.urlopen(req, timeout=25) as resp:
            data = resp.read()
        return data, filename
    except Exception:
        return None, ""


# ---------------------------------------------------------------------------
# Unified Live Sheet Snapshot (5-second TTL cache — serves BOTH Lauren & Toby!)
# ---------------------------------------------------------------------------
_SHEET_CACHE_LOCK = threading.Lock()
_SHEET_CACHE_TS: float = 0.0
_SHEET_CACHE_DATA: dict | None = None
_SHEET_CACHE_TTL_SEC: float = 5.0


def _invalidate_sheet_cache() -> None:
    global _SHEET_CACHE_TS, _SHEET_CACHE_DATA
    with _SHEET_CACHE_LOCK:
        _SHEET_CACHE_TS = 0.0
        _SHEET_CACHE_DATA = None


def _parse_sheet_date(raw_val: Any) -> str:
    if isinstance(raw_val, (int, float)) or (
        isinstance(raw_val, str) and raw_val.strip().isdigit() and int(raw_val.strip()) > 30000
    ):
        try:
            return (dt.date(1899, 12, 30) + dt.timedelta(days=int(float(raw_val)))).isoformat()
        except Exception:
            pass
    return str(raw_val or "").strip()


def _parse_ats_pct(raw_val: Any) -> int | None:
    s = str(raw_val or "").strip().replace("%", "")
    if not s:
        return None
    try:
        v = float(s)
        return round(v * 100) if 0 < v <= 1 else round(v)
    except Exception:
        return None


def _extract_action_date(item: dict[str, Any]) -> dt.date | None:
    """Extract the most accurate applied/status date (from Last Email note, falling back to Date Found)."""
    for field in (item.get("last_email") or "", item.get("date_found") or ""):
        m = re.search(r"(20\d{2}-\d{2}-\d{2})", str(field))
        if m:
            try:
                return dt.date.fromisoformat(m.group(1))
            except Exception:
                pass
    return None


def _detect_ats_platform_meta(raw_url: str) -> tuple[str, str]:
    u = str(raw_url or "").lower()
    if not u:
        return ("other", "🌐 Other")
    if "greenhouse.io" in u or "gh_jid=" in u:
        return ("greenhouse", "🌿 Greenhouse")
    if "myworkdayjobs.com" in u or "myworkday.com" in u or re.search(r"wd\d+\.myworkday", u):
        return ("workday", "⚙️ Workday")
    if "ashbyhq.com" in u:
        return ("ashby", "⚡ Ashby")
    if "lever.co" in u:
        return ("lever", "🔧 Lever")
    if "smartrecruiters.com" in u:
        return ("smartrecruiters", "📋 SmartRecruiters")
    if "linkedin.com" in u:
        return ("linkedin", "💼 LinkedIn")
    if "joinhandshake.com" in u:
        return ("handshake", "🤝 Handshake")
    if "bamboohr.com" in u:
        return ("bamboohr", "🏢 BambooHR")
    if "workable.com" in u:
        return ("workable", "🧩 Workable")
    if "icims.com" in u:
        return ("icims", "🏛️ iCIMS")
    if "oraclecloud.com" in u:
        return ("oracle", "☁️ Oracle")
    return ("other", "🌐 Other")


def _ats_score_band_meta(ats_pct: Any) -> tuple[str, str]:
    if ats_pct is None or ats_pct == "":
        return ("under_85", "⚠️ <85% / Unscored")
    try:
        v = float(str(ats_pct).replace("%", "").strip())
        if 0 < v <= 1:
            v *= 100.0
    except Exception:
        return ("under_85", "⚠️ <85% / Unscored")
    if v >= 95:
        return ("95_plus", "🔥 95–100% ATS")
    if v >= 90:
        return ("90_94", "✅ 90–94% ATS")
    if v >= 85:
        return ("85_89", "📊 85–89% ATS")
    return ("under_85", "⚠️ <85% / Unscored")


def _compute_funnel_analytics(all_jobs: list[dict[str, Any]]) -> dict[str, Any]:
    today = dt.date.today()
    counts = {
        "total": len(all_jobs),
        "to_apply": 0,
        "applied_active": 0,
        "assessment": 0,
        "interview": 0,
        "offer": 0,
        "rejected": 0,
        "withdrawn": 0,
        "skipped": 0,
        "applied_total": 0,
    }

    def _blank_bucket(label: str) -> dict[str, Any]:
        return {"label": label, "total": 0, "applied": 0, "active": 0, "interviews": 0, "rejected": 0}

    by_cat = {
        "faith": _blank_bucket("✝️ Faith"),
        "nc": _blank_bucket("📍 NC Local"),
        "other": _blank_bucket("🌐 Other"),
    }
    by_sen = {
        "grad": _blank_bucket("🎓 Grad / Assoc"),
        "mid": _blank_bucket("💼 Mid-Level"),
        "senior": _blank_bucket("⚡ Senior Edge"),
    }
    by_platform: dict[str, dict[str, Any]] = {}
    by_ats_band: dict[str, dict[str, Any]] = {
        "95_plus": _blank_bucket("🔥 95–100% ATS"),
        "90_94": _blank_bucket("✅ 90–94% ATS"),
        "85_89": _blank_bucket("📊 85–89% ATS"),
        "under_85": _blank_bucket("⚠️ <85% / Unscored"),
    }
    ghosted_jobs: list[dict[str, Any]] = []
    celebration_events: list[dict[str, Any]] = []
    rejected_rows: list[dict[str, Any]] = []
    oldest_active_days = 0
    approaching_ghosted = 0
    applied_7d = 0
    rejected_7d = 0
    added_7d = 0

    for j in all_jobs:
        st_low = str(j.get("status") or "To Apply").strip().lower()
        bucket = j.get("bucket") or "to_apply"
        cat_key = "faith" if j.get("is_christian_org") else ("nc" if j.get("nc_local") else "other")
        title = j.get("title") or ""
        sen_key = "grad" if is_grad_or_early_career(title) else ("senior" if is_senior_edge_title(title) else "mid")
        plat_key, plat_lbl = _detect_ats_platform_meta(j.get("url") or "")
        if plat_key not in by_platform:
            by_platform[plat_key] = _blank_bucket(plat_lbl)
        band_key, _ = _ats_score_band_meta(j.get("ats_match_pct"))

        by_cat[cat_key]["total"] += 1
        by_sen[sen_key]["total"] += 1
        by_platform[plat_key]["total"] += 1
        by_ats_band[band_key]["total"] += 1

        # Track weekly velocity
        try:
            df = dt.date.fromisoformat(str(j.get("date_found") or "")[:10])
            if (today - df).days <= 7:
                added_7d += 1
        except Exception:
            pass

        act_dt = _extract_action_date(j)
        days_since = (today - act_dt).days if act_dt else 0

        if bucket == "skipped":
            counts["skipped"] += 1
            continue
        if bucket == "to_apply":
            counts["to_apply"] += 1
            continue

        # Applied bucket (active, assessment, interview, offer, rejected, withdrawn)
        counts["applied_total"] += 1
        by_cat[cat_key]["applied"] += 1
        by_sen[sen_key]["applied"] += 1
        by_platform[plat_key]["applied"] += 1
        by_ats_band[band_key]["applied"] += 1
        if act_dt and days_since <= 7 and st_low != "rejected":
            applied_7d += 1

        if st_low == "rejected":
            counts["rejected"] += 1
            by_cat[cat_key]["rejected"] += 1
            by_sen[sen_key]["rejected"] += 1
            by_platform[plat_key]["rejected"] += 1
            by_ats_band[band_key]["rejected"] += 1
            if act_dt and days_since <= 7:
                rejected_7d += 1
            rejected_rows.append({
                "row": j["row"],
                "company": j["company"],
                "title": j["title"],
                "last_email": j.get("last_email") or "",
            })
        elif st_low in ("assessment", "interview", "offer"):
            counts[st_low] += 1
            by_cat[cat_key]["interviews"] += 1
            by_sen[sen_key]["interviews"] += 1
            by_platform[plat_key]["interviews"] += 1
            by_ats_band[band_key]["interviews"] += 1
            celebration_events.append({
                "row": j["row"],
                "company": j["company"],
                "title": j["title"],
                "status": j["status"],
                "last_email": j.get("last_email") or "",
                "url": j.get("url") or "",
            })
        elif st_low == "withdrawn":
            counts["withdrawn"] += 1
        else:
            counts["applied_active"] += 1
            by_cat[cat_key]["active"] += 1
            by_sen[sen_key]["active"] += 1
            by_platform[plat_key]["active"] += 1
            by_ats_band[band_key]["active"] += 1
            if act_dt:
                oldest_active_days = max(oldest_active_days, days_since)
                if days_since >= 14:
                    ghosted_jobs.append({
                        "row": j["row"],
                        "company": j["company"],
                        "title": j["title"],
                        "url": j.get("url") or "",
                        "days_waiting": days_since,
                        "applied_date": act_dt.isoformat(),
                        "is_christian_org": bool(j.get("is_christian_org")),
                        "nc_local": bool(j.get("nc_local")),
                    })
                elif days_since >= 10:
                    approaching_ghosted += 1

    def _finalize_rates(bucket_map: dict[str, dict[str, Any]]) -> None:
        for b in bucket_map.values():
            app = int(b.get("applied") or 0)
            ints = int(b.get("interviews") or 0)
            rejs = int(b.get("rejected") or 0)
            b["interview_rate_pct"] = round((ints / app) * 100) if app > 0 else 0
            b["response_rate_pct"] = round(((ints + rejs) / app) * 100) if app > 0 else 0

    _finalize_rates(by_cat)
    _finalize_rates(by_sen)
    _finalize_rates(by_platform)
    _finalize_rates(by_ats_band)

    sorted_platforms = dict(
        sorted(
            ((k, v) for k, v in by_platform.items() if v["total"] > 0),
            key=lambda kv: (kv[1]["applied"], kv[1]["total"]),
            reverse=True,
        )
    )
    filtered_ats_bands = {k: v for k, v in by_ats_band.items() if v["total"] > 0}

    total_interviews = counts["assessment"] + counts["interview"] + counts["offer"]
    app_tot = counts["applied_total"]
    best_plat = ""
    plat_with_int = [v for v in sorted_platforms.values() if v["interviews"] > 0]
    if plat_with_int:
        best_plat = max(plat_with_int, key=lambda v: (v["interview_rate_pct"], v["interviews"]))["label"]

    ghosted_jobs.sort(key=lambda x: x["days_waiting"], reverse=True)
    return {
        "counts": counts,
        "by_category": by_cat,
        "by_seniority": by_sen,
        "by_platform": sorted_platforms,
        "by_ats_band": filtered_ats_bands,
        "conversion_summary": {
            "applied_total": app_tot,
            "response_rate_pct": round(((total_interviews + counts["rejected"]) / app_tot) * 100) if app_tot > 0 else 0,
            "interview_rate_pct": round((total_interviews / app_tot) * 100) if app_tot > 0 else 0,
            "best_platform_label": best_plat,
        },
        "ghosted_jobs": ghosted_jobs[:25],
        "ghosted_count": len(ghosted_jobs),
        "approaching_ghosted_count": approaching_ghosted,
        "oldest_active_days": oldest_active_days,
        "celebration_events": celebration_events,
        "rejected_rows": rejected_rows,
        "week_velocity": {
            "added_7d": added_7d,
            "applied_7d": applied_7d,
            "rejected_7d": rejected_7d,
        },
    }


def _build_snapshot_from_rows(raw_rows: list[list[Any]], source: str) -> dict:
    all_jobs: list[dict[str, Any]] = []
    unticked_jobs: list[dict[str, Any]] = []
    applied_jobs: list[dict[str, Any]] = []
    skipped_jobs: list[dict[str, Any]] = []

    for idx, r in enumerate(raw_rows, start=2):
        if len(r) < 5:
            continue
        company = str(r[3] if len(r) > 3 else "").strip()
        title = str(r[4] if len(r) > 4 else "").strip()
        if not company and not title:
            continue

        applied_raw = str(r[0] if len(r) > 0 else "").strip().upper()
        status = str(r[1] if len(r) > 1 else "To Apply").strip() or "To Apply"
        date_found = _parse_sheet_date(r[2] if len(r) > 2 else "")
        url = _extract_url(r[15] if len(r) > 15 else "") or _extract_url(r[5] if len(r) > 5 else "")
        res_url = _extract_url(r[6] if len(r) > 6 else "")
        cl_url = _extract_url(r[7] if len(r) > 7 else "")
        score = r[8] if len(r) > 8 else ""
        tier = str(r[9] if len(r) > 9 else "Strong Fit").strip()
        ats_num = _parse_ats_pct(r[10] if len(r) > 10 else "")
        track = str(r[11] if len(r) > 11 else "").strip()
        loc = str(r[12] if len(r) > 12 else "").strip()
        h1b = str(r[13] if len(r) > 13 else "").strip()
        last_email = str(r[14] if len(r) > 14 else "").strip()
        nc_local = any(
            k in loc.lower()
            for k in (
                "raleigh", "durham", "cary", "chapel hill", "morrisville", "apex",
                "research triangle", "rtp", "charlotte", "greensboro", "winston-salem",
                "asheville", "wilmington", "boone", "north carolina", ", nc", "nc -",
            )
        )
        is_faith_org = bool(CHRISTIAN_ORG_REGEX.search(company) or CHRISTIAN_ORG_REGEX.search(title))

        st_low = status.lower()
        is_skipped = st_low in ("skipped", "skip", "not interested", "passed", "pass", "archived", "closed")
        is_applied = (not is_skipped) and (
            applied_raw in ("TRUE", "YES", "1", "CHECKED")
            or st_low in ("applied", "assessment", "interview", "offer", "rejected", "withdrawn")
        )
        bucket = "skipped" if is_skipped else ("applied" if is_applied else "to_apply")

        item = {
            "row": idx,
            "date_found": date_found,
            "status": status,
            "bucket": bucket,
            "applied": is_applied,
            "company": company,
            "title": title,
            "url": url,
            "resume_url": res_url,
            "cover_letter_url": cl_url,
            "resume_drive_url": res_url,
            "cover_letter_drive_url": cl_url,
            "match_score": score,
            "tier": tier,
            "ats_match_pct": ats_num,
            "track": track,
            "location": loc,
            "h1b_note": h1b,
            "last_email": last_email,
            "nc_local": nc_local,
            "is_christian_org": is_faith_org,
        }
        all_jobs.append(item)
        if bucket == "skipped":
            skipped_jobs.append(item)
        elif bucket == "applied":
            applied_jobs.append(item)
        else:
            unticked_jobs.append(item)

    dates = sorted({j["date_found"] for j in all_jobs if j["date_found"]}, reverse=True)
    latest_date = dates[0] if dates else dt.date.today().isoformat()
    latest_jobs = [j for j in all_jobs if j["date_found"] == latest_date] if dates else all_jobs[-15:]

    bullseye = sum(1 for j in latest_jobs if "bullseye" in (j.get("tier") or "").lower())
    ats_vals = [j["ats_match_pct"] for j in latest_jobs if isinstance(j.get("ats_match_pct"), int)]
    avg_ats = round(sum(ats_vals) / len(ats_vals)) if ats_vals else 0
    analytics = _compute_funnel_analytics(all_jobs)

    return {
        "ok": True,
        "source": source,
        "synced_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "server_rss_mb": _get_process_rss_mb(),
        "analytics": analytics,
        "lauren": {
            "last_run_date": latest_date,
            "dates": dates,
            "metrics": {
                "jobs_today": len(latest_jobs),
                "pdfs_today": len(latest_jobs) * 2,
                "bullseye_count": bullseye,
                "avg_ats_pct": avg_ats,
                "total_tracked": len(all_jobs),
            },
            "recent_jobs": list(reversed(latest_jobs)),
            "all_jobs": list(reversed(all_jobs))[:250],
        },
        "toby": {
            "count": len(unticked_jobs),
            "applied_count": len(applied_jobs),
            "skipped_count": len(skipped_jobs),
            "total_count": len(all_jobs),
            "jobs": list(reversed(unticked_jobs))[:200],
            "applied_jobs": list(reversed(applied_jobs))[:150],
            "skipped_jobs": list(reversed(skipped_jobs))[:100],
        },
    }


def _get_live_sheet_snapshot(force: bool = False) -> dict:
    """Fetch unified Lauren + Toby Sheet state via zero-leak REST API with 5s TTL cache."""
    global _SHEET_CACHE_TS, _SHEET_CACHE_DATA
    now = time.monotonic()
    if not force:
        with _SHEET_CACHE_LOCK:
            if _SHEET_CACHE_DATA is not None and (now - _SHEET_CACHE_TS) < _SHEET_CACHE_TTL_SEC:
                snap = dict(_SHEET_CACHE_DATA)
                snap["server_rss_mb"] = _get_process_rss_mb()
                return snap

    sheet_id = os.environ.get("TRACKER_SHEET_ID", DEFAULT_SHEET_ID)
    api_url = (
        f"https://sheets.googleapis.com/v4/spreadsheets/{urllib.parse.quote(sheet_id)}"
        "/values/Applications!A2:P1000?valueRenderOption=FORMULA"
    )
    try:
        resp = _google_rest_json(api_url, method="GET", timeout=18)
        if resp is not None:
            snap = _build_snapshot_from_rows(resp.get("values") or [], source="google_sheets_rest")
            with _SHEET_CACHE_LOCK:
                _SHEET_CACHE_TS = time.monotonic()
                _SHEET_CACHE_DATA = snap
            return snap
    except Exception as exc:
        # Return cached snapshot if temporarily unreachable, else local fallback
        with _SHEET_CACHE_LOCK:
            if _SHEET_CACHE_DATA is not None:
                return dict(_SHEET_CACHE_DATA)
        err_msg = str(exc)[:180]
    else:
        err_msg = "GOOGLE_SERVICE_ACCOUNT_JSON not configured"

    # Local fallback (e.g., running locally on Windows without Service Account env var)
    source, jobs, applied_c, total_c = load_apply_queue_with_stats()
    return {
        "ok": True,
        "source": source,
        "warning": err_msg,
        "synced_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "server_rss_mb": _get_process_rss_mb(),
        "lauren": {
            "last_run_date": dt.date.today().isoformat(),
            "dates": [],
            "metrics": {
                "jobs_today": len(jobs),
                "pdfs_today": len(jobs) * 2,
                "bullseye_count": sum(1 for j in jobs if "bullseye" in (j.get("tier") or "").lower()),
                "avg_ats_pct": 0,
                "total_tracked": total_c,
            },
            "recent_jobs": jobs[:25],
            "all_jobs": jobs[:60],
        },
        "toby": {
            "count": len(jobs),
            "applied_count": applied_c,
            "skipped_count": 0,
            "total_count": total_c,
            "jobs": jobs[:60],
            "applied_jobs": [],
            "skipped_jobs": [],
        },
    }


def _update_sheet_range(range_a1: str, values: list[list[Any]]) -> bool:
    """Update a Google Sheet range via zero-leak Sheets REST API and invalidate cache."""
    sheet_id = os.environ.get("TRACKER_SHEET_ID", DEFAULT_SHEET_ID)
    url = (
        f"https://sheets.googleapis.com/v4/spreadsheets/{urllib.parse.quote(sheet_id)}"
        f"/values/{urllib.parse.quote(range_a1, safe='!:')}?valueInputOption=USER_ENTERED"
    )
    try:
        res = _google_rest_json(url, method="PUT", body={"values": values}, timeout=18)
        _invalidate_sheet_cache()
        return res is not None
    except Exception:
        return False


def _mark_sheet_row_applied(row_num: int) -> bool:
    """Update Applied checkbox, Status, and timestamp note in ONE Sheets batchUpdate call (~2x faster)."""
    today = dt.date.today().isoformat()
    sheet_id = os.environ.get("TRACKER_SHEET_ID", DEFAULT_SHEET_ID)
    url = (
        f"https://sheets.googleapis.com/v4/spreadsheets/{urllib.parse.quote(sheet_id)}"
        "/values:batchUpdate"
    )
    body = {
        "valueInputOption": "USER_ENTERED",
        "data": [
            {"range": f"Applications!A{row_num}:B{row_num}", "values": [[True, "Applied"]]},
            {"range": f"Applications!O{row_num}", "values": [[f"Applied via Toby on {today}"]]},
        ],
    }
    try:
        res = _google_rest_json(url, method="POST", body=body, timeout=18)
        _invalidate_sheet_cache()
        return res is not None
    except Exception:
        return False


def _skip_sheet_row(row_num: int) -> bool:
    return _update_sheet_range(f"Applications!A{row_num}:B{row_num}", [[False, "Skipped"]])


def _skip_sheet_rows_batch(row_nums: list[int], note: str = "") -> int:
    """Batch-mark multiple closed/dead rows as Skipped in ONE Google Sheets REST call (0 MB extra RAM)."""
    clean_rows = sorted({int(r) for r in (row_nums or []) if int(r) >= 2})[:80]
    if not clean_rows:
        return 0
    sheet_id = os.environ.get("TRACKER_SHEET_ID", DEFAULT_SHEET_ID)
    url = (
        f"https://sheets.googleapis.com/v4/spreadsheets/{urllib.parse.quote(sheet_id)}"
        "/values:batchUpdate"
    )
    data_entries: list[dict[str, Any]] = []
    clean_note = str(note or "").strip()[:120]
    for r in clean_rows:
        data_entries.append({"range": f"Applications!A{r}:B{r}", "values": [[False, "Skipped"]]})
        if clean_note:
            data_entries.append({"range": f"Applications!O{r}", "values": [[clean_note]]})
    try:
        res = _google_rest_json(
            url,
            method="POST",
            body={"valueInputOption": "USER_ENTERED", "data": data_entries},
            timeout=20,
        )
        _invalidate_sheet_cache()
        return len(clean_rows) if res is not None else 0
    except Exception:
        return 0


# ---------------------------------------------------------------------------
# Dead-Link / Closed-Posting Checker (ATS-Native Public APIs + Safe HTML Probe)
# ---------------------------------------------------------------------------
_LINK_HEALTH_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_LINK_HEALTH_LOCK = threading.Lock()
_LINK_HEALTH_TTL_SEC = 1800.0  # 30 minutes
_LINK_HEALTH_MAX = 320

_CLOSED_BODY_RE = re.compile(
    r"no\s+longer\s+accepting\s+applications|"
    r"this\s+job(?:\s+posting)?\s+is\s+no\s+longer\s+(?:available|open|active)|"
    r"this\s+(?:position|role|opening)\s+(?:has\s+been\s+filled|is\s+no\s+longer\s+(?:available|open))|"
    r"job\s+posting\s+(?:has\s+expired|not\s+found|is\s+closed)|"
    r"posting\s+is\s+(?:closed|no\s+longer\s+available)|"
    r"sorry,?\s+(?:but\s+)?we\s+couldn'?t\s+find\s+that\s+(?:page|job)|"
    r"the\s+page\s+you\s+are\s+looking\s+for\s+doesn'?t\s+exist",
    re.I,
)
_LINK_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


def _http_probe(url: str, timeout: float = 8.0, accept: str = "*/*", max_bytes: int = 65536) -> tuple[int, str]:
    """Lightweight built-in urllib probe returning (status_code, body_snippet). Status 0 on network/timeout error."""
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": _LINK_UA,
            "Accept": accept,
            "Accept-Language": "en-US,en;q=0.9",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            code = int(getattr(resp, "status", 200) or 200)
            body = resp.read(max_bytes).decode("utf-8", errors="ignore")
            return (code, body)
    except urllib.error.HTTPError as he:
        try:
            body = he.read(min(max_bytes, 16384)).decode("utf-8", errors="ignore")
        except Exception:
            body = ""
        return (int(he.code or 0), body)
    except Exception:
        return (0, "")


def _check_single_job_link(
    raw_url: str,
    ashby_boards_cache: dict[str, set[str] | None],
    ashby_lock: threading.Lock,
) -> dict[str, Any]:
    """
    Conservative closed-posting detector:
      - Returns status: 'open' | 'closed' | 'unknown'
      - Uses official public JSON APIs for Greenhouse, Lever, Ashby, SmartRecruiters, Workday CXS, and LinkedIn guest API
      - NEVER falsely marks auth-walled/rate-limited (401/403/429/999/timeout) pages as closed!
    """
    checked_at = dt.datetime.now(dt.timezone.utc).isoformat()
    url = str(raw_url or "").strip()
    if not url or not re.match(r"^https?://", url, re.I):
        return {"status": "unknown", "reason": "No URL", "checked_at": checked_at}

    try:
        parsed = urllib.parse.urlsplit(url)
    except Exception:
        return {"status": "unknown", "reason": "Invalid URL", "checked_at": checked_at}

    host = (parsed.netloc or "").lower()
    path = parsed.path or ""
    qs = urllib.parse.parse_qs(parsed.query)

    # 1. Handshake requires SSO login -> never falsely mark closed
    if "joinhandshake.com" in host:
        return {"status": "unknown", "reason": "Handshake requires login", "checked_at": checked_at}

    # 2. Greenhouse (official public boards-api or embed endpoint)
    gh_board_m = re.match(r"^/([^/]+)/jobs/(\d{6,12})\b", path, re.I)
    if ("greenhouse.io" in host) and gh_board_m and gh_board_m.group(1).lower() != "embed":
        slug, jid = gh_board_m.group(1), gh_board_m.group(2)
        code, body = _http_probe(
            f"https://boards-api.greenhouse.io/v1/boards/{urllib.parse.quote(slug)}/jobs/{jid}",
            accept="application/json",
        )
        if code in (404, 410):
            return {"status": "closed", "reason": "Greenhouse posting closed (404)", "checked_at": checked_at}
        if code == 200 and '"id"' in body:
            return {"status": "open", "reason": "Active on Greenhouse", "checked_at": checked_at}
        return {"status": "unknown", "reason": f"Greenhouse status {code or 'timeout'}", "checked_at": checked_at}

    gh_jid = (qs.get("gh_jid") or qs.get("token") or [""])[0].strip()
    if gh_jid and re.fullmatch(r"\d{6,12}", gh_jid) and ("gh_jid" in qs or "greenhouse.io" in host):
        code, body = _http_probe(f"https://boards.greenhouse.io/embed/job_app?token={gh_jid}", accept="text/html")
        if code in (404, 410) or (code == 200 and _CLOSED_BODY_RE.search(body)):
            return {"status": "closed", "reason": "Greenhouse embed posting closed", "checked_at": checked_at}
        if code == 200 and ("first_name" in body or "application_form" in body or "job-post" in body):
            return {"status": "open", "reason": "Active on Greenhouse", "checked_at": checked_at}
        return {"status": "unknown", "reason": "Greenhouse embed check inconclusive", "checked_at": checked_at}

    # 3. Lever (official public postings JSON API)
    if "lever.co" in host:
        lev_m = re.match(r"^/([^/]+)/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b", path, re.I)
        if lev_m:
            co, uid = lev_m.group(1), lev_m.group(2)
            api_host = "api.eu.lever.co" if ".eu.lever.co" in host else "api.lever.co"
            code, body = _http_probe(
                f"https://{api_host}/v0/postings/{urllib.parse.quote(co)}/{uid}",
                accept="application/json",
            )
            if code in (404, 410):
                return {"status": "closed", "reason": "Lever posting closed (404)", "checked_at": checked_at}
            if code == 200 and '"id"' in body:
                return {"status": "open", "reason": "Active on Lever", "checked_at": checked_at}
            return {"status": "unknown", "reason": f"Lever status {code or 'timeout'}", "checked_at": checked_at}

    # 4. Ashby (official public posting-api board JSON, cached per company per batch!)
    if "ashbyhq.com" in host:
        ash_m = re.match(r"^/([^/]+)/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b", path, re.I)
        if ash_m:
            co, uid = ash_m.group(1), ash_m.group(2).lower()
            co_key = co.lower()
            with ashby_lock:
                board_ids = ashby_boards_cache.get(co_key, "__MISS__")
            if board_ids == "__MISS__":
                code, body = _http_probe(
                    f"https://api.ashbyhq.com/posting-api/job-board/{urllib.parse.quote(co)}",
                    accept="application/json",
                    max_bytes=524288,
                )
                parsed_ids: set[str] | None = None
                if code == 200 and body:
                    try:
                        data = json.loads(body)
                        if isinstance(data, dict) and isinstance(data.get("jobs"), list):
                            parsed_ids = set()
                            for item in data["jobs"]:
                                if not isinstance(item, dict):
                                    continue
                                for field in ("id", "jobUrl", "applyUrl"):
                                    val = str(item.get(field) or "")
                                    for found in re.findall(
                                        r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
                                        val,
                                        re.I,
                                    ):
                                        parsed_ids.add(found.lower())
                    except Exception:
                        parsed_ids = None
                with ashby_lock:
                    ashby_boards_cache[co_key] = parsed_ids
                board_ids = parsed_ids
            if isinstance(board_ids, set):
                if uid in board_ids:
                    return {"status": "open", "reason": "Active on Ashby", "checked_at": checked_at}
                return {"status": "closed", "reason": "Removed from Ashby job board", "checked_at": checked_at}

    # 5. SmartRecruiters (official public postings API or OneClick page)
    if "smartrecruiters.com" in host:
        sr_pub = re.match(r"^/([^/]+)/(\d{8,20}|[0-9a-f-]{20,})\b", path, re.I)
        if sr_pub and sr_pub.group(1).lower() != "oneclick-ui":
            co, pid = sr_pub.group(1), sr_pub.group(2)
            code, body = _http_probe(
                f"https://api.smartrecruiters.com/v1/companies/{urllib.parse.quote(co)}/postings/{urllib.parse.quote(pid)}",
                accept="application/json",
            )
            if code in (404, 410):
                return {"status": "closed", "reason": "SmartRecruiters posting closed (404)", "checked_at": checked_at}
            if code == 200:
                if re.search(r'"status"\s*:\s*"(?:ARCHIVED|CANCELLED|CLOSED|PRIVATE)"', body, re.I):
                    return {"status": "closed", "reason": "SmartRecruiters posting archived", "checked_at": checked_at}
                if '"id"' in body:
                    return {"status": "open", "reason": "Active on SmartRecruiters", "checked_at": checked_at}
        elif re.match(r"^/oneclick-ui/company/([^/]+)/publication/([0-9a-f-]{12,})\b", path, re.I):
            code, body = _http_probe(clean_url, accept="text/html")
            if code in (404, 410):
                return {"status": "closed", "reason": "SmartRecruiters OneClick posting closed (404)", "checked_at": checked_at}
            if code == 200 and body:
                if re.search(r"position\s+has\s+been\s+filled|no\s+longer\s+accepting|job\s+(?:not\s+found|is\s+closed)", body, re.I):
                    return {"status": "closed", "reason": "SmartRecruiters OneClick posting closed", "checked_at": checked_at}
                if "oc-app-root" in body.lower() or "smartrecruiters" in body.lower():
                    return {"status": "open", "reason": "Active on SmartRecruiters OneClick", "checked_at": checked_at}

    # 5b. BambooHR (public JSON careers list API)
    if "bamboohr.com" in host:
        bm = re.match(r"^/careers/(\d+)\b", path, re.I)
        if bm:
            jid = bm.group(1)
            code, body = _http_probe(f"https://{host}/careers/list", accept="application/json", max_bytes=262144)
            if code == 200 and body:
                try:
                    bdata = json.loads(body)
                    if isinstance(bdata, dict) and isinstance(bdata.get("result"), list):
                        active_ids = {str(it.get("id") or "") for it in bdata["result"] if isinstance(it, dict)}
                        if jid in active_ids:
                            return {"status": "open", "reason": "Active on BambooHR", "checked_at": checked_at}
                        return {"status": "closed", "reason": "Removed from BambooHR careers", "checked_at": checked_at}
                except Exception:
                    pass

    # 5c. Workable (public shortcode widget API)
    if "workable.com" in host:
        wm = re.match(r"^/([^/]+)/j/([a-z0-9]+)\b", path, re.I)
        if wm:
            co, sc = wm.group(1), wm.group(2)
            code, body = _http_probe(
                f"https://apply.workable.com/api/v2/accounts/{urllib.parse.quote(co)}/jobs/{urllib.parse.quote(sc)}",
                accept="application/json",
            )
            if code in (404, 410):
                return {"status": "closed", "reason": "Workable posting closed (404)", "checked_at": checked_at}
            if code == 200 and '"shortcode"' in body:
                return {"status": "open", "reason": "Active on Workable", "checked_at": checked_at}

    # 6. Workday (public CXS job JSON endpoint -> conservative on 403/429/timeout)
    if "myworkdayjobs.com" in host or "myworkday.com" in host:
        tenant = host.split(".")[0]
        clean_p = re.sub(r"^/[a-z]{2}-[a-z]{2}/", "/", path, flags=re.I)
        clean_p = re.sub(r"/apply(?:/.*)?$", "", clean_p, flags=re.I).rstrip("/")
        wd_m = re.match(r"^/([^/]+)/(?:job|details)/(.+)$", clean_p, re.I)
        if tenant and wd_m:
            site_slug, job_rest = wd_m.group(1), wd_m.group(2)
            cxs_url = f"https://{host}/wday/cxs/{urllib.parse.quote(tenant)}/{urllib.parse.quote(site_slug)}/job/{job_rest}"
            code, body = _http_probe(cxs_url, accept="application/json")
            if code in (404, 410):
                return {"status": "closed", "reason": "Workday posting closed (404)", "checked_at": checked_at}
            if code == 200 and "jobPostingInfo" in body:
                if re.search(r'"canApply"\s*:\s*false', body, re.I):
                    return {"status": "closed", "reason": "Workday no longer accepting applications", "checked_at": checked_at}
                return {"status": "open", "reason": "Active on Workday", "checked_at": checked_at}
            return {"status": "unknown", "reason": f"Workday check skipped ({code or 'timeout'})", "checked_at": checked_at}

    # 7. LinkedIn (public guest jobPosting endpoint -> conservative on 429/999)
    if "linkedin.com" in host:
        li_m = re.search(r"/jobs/view/(?:[^/?#]*-)?(\d{7,12})\b", path)
        if not li_m:
            cur_id = (qs.get("currentJobId") or [""])[0].strip()
            li_id = cur_id if re.fullmatch(r"\d{7,12}", cur_id) else ""
        else:
            li_id = li_m.group(1)
        if li_id:
            code, body = _http_probe(
                f"https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{li_id}",
                accept="text/html",
            )
            if code in (404, 410):
                return {"status": "closed", "reason": "LinkedIn posting removed (404)", "checked_at": checked_at}
            if code == 200:
                if "no longer accepting applications" in body.lower() or "closed-job" in body.lower():
                    return {"status": "closed", "reason": "LinkedIn: No longer accepting applications", "checked_at": checked_at}
                if "top-card-layout" in body or "apply-button" in body or "description__text" in body:
                    return {"status": "open", "reason": "Active on LinkedIn", "checked_at": checked_at}
            return {"status": "unknown", "reason": f"LinkedIn check skipped ({code or 'rate-limit'})", "checked_at": checked_at}

    # 8. Generic safe HTTP/HTML probe (ONLY flags explicit 404/410 or unmistakable closed copy)
    code, body = _http_probe(url, timeout=7.0, accept="text/html,application/xhtml+xml")
    if code in (404, 410):
        return {"status": "closed", "reason": f"Posting not found ({code})", "checked_at": checked_at}
    if code == 200:
        if _CLOSED_BODY_RE.search(body):
            return {"status": "closed", "reason": "Posting marked closed on page", "checked_at": checked_at}
        return {"status": "open", "reason": "Page reachable", "checked_at": checked_at}
    return {"status": "unknown", "reason": f"Site check inconclusive ({code or 'timeout'})", "checked_at": checked_at}


_OUTREACH_DM_CACHE: dict[str, dict[str, Any]] = {}
_OUTREACH_DM_LOCK = threading.Lock()


def _fallback_outreach_dms(company: str, title: str, is_faith: bool = False) -> dict[str, str]:
    """Warm, human, zero-dash <280 char outreach templates if Gemini is unavailable."""
    comp = (company or "your team").strip()
    role = (title or "this role").strip()
    if is_faith:
        alumni = (
            f"Hi! Fellow NC State grad student here (MEM '27). I just applied for the {role} role at {comp} "
            f"and love how your team pairs great work with real ministry impact. Would love to connect and hear what you enjoy most about working there!"
        )
        recruiter = (
            f"Hi! I am finishing my Master of Engineering Management at NC State (4 yrs SWE and program ops) "
            f"and just applied for the {role} role at {comp}. Your mission really resonates with my church and campus ministry background, and I would love to connect!"
        )
    else:
        alumni = (
            f"Hi! Fellow Wolfpack member here finishing my Master of Engineering Management at NC State (May 2027). "
            f"I just applied for the {role} role at {comp} and would love to connect and hear about your experience on the team!"
        )
        recruiter = (
            f"Hi! I am an NC State Master of Engineering Management candidate (May 2027, 4 yrs SWE and ops background) "
            f"who just applied for the {role} opening at {comp}. Would love to connect and share a quick project I built that relates closely to the team."
        )
    followup = (
        f"Thanks so much for connecting! I recently applied for the {role} role at {comp} after building several product and operations case studies during my grad program at NC State. "
        f"If you ever have 10 minutes for a quick chat about what the team looks for, I would really appreciate it."
    )
    return {
        "alumni_note": sanitize_no_dashes(alumni)[:295],
        "recruiter_note": sanitize_no_dashes(recruiter)[:295],
        "followup_note": sanitize_no_dashes(followup)[:480],
    }


def _generate_outreach_dms(payload: dict[str, Any]) -> dict[str, Any]:
    """Generate 1-click <280 char NC State Alumni + Recruiter LinkedIn DMs using Flash-Lite + cached company research."""
    company = str(payload.get("company") or "").strip()
    title = str(payload.get("title") or "").strip()
    track = str(payload.get("track") or "").strip()
    is_faith = bool(payload.get("is_christian_org"))
    angle = str(payload.get("angle") or "").strip()[:160]
    force = bool(payload.get("force"))
    if not company:
        return {"ok": False, "error": "Missing company name"}

    cache_key = f"{company.lower()}::{title.lower()}::{angle.lower()}"
    if not force:
        with _OUTREACH_DM_LOCK:
            cached = _OUTREACH_DM_CACHE.get(cache_key)
            if cached:
                return {"ok": True, "cached": True, **cached}

    # Pull cached 14-day company research from disk/GitHub cache (fast, $0!) if present
    research_snippet = ""
    try:
        cache_path = ROOT_DIR / "output" / "company_research_cache.json"
        if cache_path.exists():
            cdata = json.loads(cache_path.read_text(encoding="utf-8"))
            ck = re.sub(r"[\s,]+(?:inc|llc|ltd|corp|corporation|plc)\.?\s*$", "", company.lower().split("/")[0].strip())
            ck = re.sub(r"[^a-z0-9]+", "", ck)
            entry = cdata.get(ck) if isinstance(cdata, dict) else None
            if isinstance(entry, dict) and entry.get("summary"):
                research_snippet = str(entry["summary"])[:600]
    except Exception:
        pass

    fallback = _fallback_outreach_dms(company, title, is_faith=is_faith)
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        return {"ok": True, "source": "template", **fallback}

    faith_hint = (
        "This is a Christian / faith-based organization: warmly and naturally mention Nitin's Raleigh church/worship/campus ministry involvement without sounding preachy. "
        if is_faith
        else ""
    )
    angle_hint = f"Extra user angle to include: {angle}\n" if angle else ""
    prompt = (
        "Write 3 genuine, warm, casual LinkedIn messages for Nitin Jeremiah Vedanand "
        "(NC State Master of Engineering Management graduating May 2027, 3.9 GPA; 2 yrs SWE & Agile OKRs at Amdocs; "
        "Program Manager Assistant at NC State; portfolio at nitinjv.me).\n"
        f"Target company: {company}\n"
        f"Target role: {title or 'Product / Operations role'}\n"
        f"Track: {track or 'Product / Operations'}\n"
        f"{faith_hint}{angle_hint}"
        f"Company context (optional hook, use only if natural): {research_snippet or 'None'}\n\n"
        "STRICT RULES:\n"
        "1. `alumni_note`: <= 275 characters (LinkedIn connection request limit is 300!). Friendly Wolfpack-to-Wolfpack tone.\n"
        "2. `recruiter_note`: <= 275 characters. Direct, respectful, grounded, zero fluff.\n"
        "3. `followup_note`: 2-3 short sentences (<= 420 chars) to send after they accept.\n"
        "4. Sound 100% human. NEVER use AI buzzwords (delve, leverage, synergy, thrilled, passionate, resonate, spearhead, tapestry).\n"
        "5. STRICTLY ZERO dashes anywhere (no em dashes, en dashes, or hyphens).\n\n"
        'Return ONLY valid JSON: {"alumni_note": "...", "recruiter_note": "...", "followup_note": "..."}'
    )
    model = _enforce_flash_model(os.environ.get("TOBY_GEMINI_MODEL", "gemini-3.5-flash-lite"), "gemini-3.5-flash-lite")
    try:
        req_body: dict[str, Any] = {
            "model": model,
            "input": prompt,
            "store": False,
        }
        if "flash-lite" in model.lower():
            req_body["generation_config"] = {"thinking_level": "minimal"}
        req = urllib.request.Request(
            "https://generativelanguage.googleapis.com/v1beta/interactions",
            data=json.dumps(req_body).encode("utf-8"),
            headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=18) as resp:
            raw_json = json.loads(resp.read().decode("utf-8"))
        out_txt = ""
        for item in raw_json.get("outputs") or []:
            if isinstance(item, dict) and item.get("text"):
                out_txt += str(item["text"])
        m = re.search(r"\{[\s\S]*\}", out_txt)
        parsed = json.loads(m.group(0)) if m else {}
        if isinstance(parsed, dict) and parsed.get("alumni_note") and parsed.get("recruiter_note"):
            res = {
                "alumni_note": sanitize_no_dashes(str(parsed["alumni_note"]).strip())[:295],
                "recruiter_note": sanitize_no_dashes(str(parsed["recruiter_note"]).strip())[:295],
                "followup_note": sanitize_no_dashes(str(parsed.get("followup_note") or fallback["followup_note"]).strip())[:480],
                "source": model,
            }
            with _OUTREACH_DM_LOCK:
                if len(_OUTREACH_DM_CACHE) >= 60:
                    _OUTREACH_DM_CACHE.pop(next(iter(_OUTREACH_DM_CACHE)))
                _OUTREACH_DM_CACHE[cache_key] = res
            return {"ok": True, "cached": False, **res}
    except Exception:
        pass
    return {"ok": True, "source": "template", **fallback}


def _check_job_links_batch(items: list[dict[str, Any]], force: bool = False) -> dict[str, Any]:
    """Check up to 60 queued job links concurrently with a 30-min bounded in-memory cache."""
    clean_items: list[tuple[str, str]] = []
    for it in (items or [])[:60]:
        if not isinstance(it, dict):
            continue
        row_key = str(it.get("row") or "").strip()
        u = str(it.get("url") or "").strip()
        if row_key and u:
            clean_items.append((row_key, u))

    now_mono = time.monotonic()
    results: dict[str, dict[str, Any]] = {}
    to_fetch: list[tuple[str, str]] = []

    with _LINK_HEALTH_LOCK:
        for row_key, u in clean_items:
            cached = _LINK_HEALTH_CACHE.get(u)
            if not force and cached and (now_mono - cached[0]) < _LINK_HEALTH_TTL_SEC:
                results[row_key] = dict(cached[1])
            else:
                to_fetch.append((row_key, u))

    if to_fetch:
        ashby_boards_cache: dict[str, set[str] | None] = {}
        ashby_lock = threading.Lock()
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            fut_map = {
                pool.submit(_check_single_job_link, u, ashby_boards_cache, ashby_lock): (row_key, u)
                for row_key, u in to_fetch
            }
            for fut in concurrent.futures.as_completed(fut_map):
                row_key, u = fut_map[fut]
                try:
                    res = fut.result()
                except Exception:
                    res = {
                        "status": "unknown",
                        "reason": "Check failed",
                        "checked_at": dt.datetime.now(dt.timezone.utc).isoformat(),
                    }
                results[row_key] = res
                with _LINK_HEALTH_LOCK:
                    if len(_LINK_HEALTH_CACHE) >= _LINK_HEALTH_MAX:
                        oldest_key = min(_LINK_HEALTH_CACHE.items(), key=lambda kv: kv[1][0])[0]
                        _LINK_HEALTH_CACHE.pop(oldest_key, None)
                    _LINK_HEALTH_CACHE[u] = (time.monotonic(), res)

    summary = {"open": 0, "closed": 0, "unknown": 0}
    for v in results.values():
        st = v.get("status", "unknown")
        summary[st] = summary.get(st, 0) + 1
    return {"ok": True, "results": results, "summary": summary, "checked_count": len(results)}


def _restore_sheet_row(row_num: int) -> bool:
    return _update_sheet_range(f"Applications!A{row_num}:B{row_num}", [[False, "To Apply"]])


_VALID_SHEET_STATUSES = {
    "to apply": ("To Apply", False),
    "applied": ("Applied", True),
    "assessment": ("Assessment", True),
    "interview": ("Interview", True),
    "offer": ("Offer", True),
    "rejected": ("Rejected", True),
    "withdrawn": ("Withdrawn", True),
    "skipped": ("Skipped", False),
}


def _set_sheet_row_status(row_num: int, raw_status: str) -> tuple[bool, str]:
    entry = _VALID_SHEET_STATUSES.get(str(raw_status or "").strip().lower())
    if not entry:
        return (False, "")
    canonical, applied_flag = entry
    ok = _update_sheet_range(f"Applications!A{row_num}:B{row_num}", [[applied_flag, canonical]])
    return (ok, canonical)


# ---------------------------------------------------------------------------
# Toby AI-First Multimodal Smart Fill (Direct Interactions REST — 0 MB SDK RAM)
# ---------------------------------------------------------------------------
_CANDIDATE_CONTEXT_FULL_CACHE: str | None = None
_CANDIDATE_CONTEXT_LEAN_CACHE: str | None = None


def _get_candidate_ai_context(lean: bool = False) -> str:
    """Return lean profile-only context (~3 KB, 72% fewer tokens) for simple form pages, or full context for essay/textarea pages."""
    global _CANDIDATE_CONTEXT_FULL_CACHE, _CANDIDATE_CONTEXT_LEAN_CACHE
    if lean:
        if _CANDIDATE_CONTEXT_LEAN_CACHE is not None:
            return _CANDIDATE_CONTEXT_LEAN_CACHE
        prof = ROOT_DIR / "toby" / "profile.yaml"
        _CANDIDATE_CONTEXT_LEAN_CACHE = ("PROFILE:\n" + prof.read_text(encoding="utf-8")) if prof.exists() else ""
        return _CANDIDATE_CONTEXT_LEAN_CACHE

    if _CANDIDATE_CONTEXT_FULL_CACHE is not None:
        return _CANDIDATE_CONTEXT_FULL_CACHE
    parts: list[str] = []
    prof = ROOT_DIR / "toby" / "profile.yaml"
    if prof.exists():
        parts.append("PROFILE:\n" + prof.read_text(encoding="utf-8"))
    resume = ROOT_DIR / "profile" / "base_resume.md"
    if resume.exists():
        parts.append("RESUME FACTS (strictly factual, never invent anything outside this):\n" + resume.read_text(encoding="utf-8")[:4400])
    port = ROOT_DIR / "profile" / "portfolio_summary.md"
    if port.exists():
        # Strip verbose Problem essays so full context stays crisp and cache-friendly (~2.8 KB)
        raw_p = port.read_text(encoding="utf-8")
        compact_lines = [ln for ln in raw_p.splitlines() if not ln.strip().startswith("**Problem:**")]
        parts.append("PORTFOLIO & AUTHENTIC BACKGROUND (use selectively when relevant):\n" + "\n".join(compact_lines)[:2800])
    _CANDIDATE_CONTEXT_FULL_CACHE = "\n\n".join(parts)
    return _CANDIDATE_CONTEXT_FULL_CACHE


def _humanize_prose_value(val: str) -> str:
    """Clean accidental em/en-dashes or mid-sentence hyphen pauses from free-text prose answers."""
    if not val:
        return val
    # Leave URLs, emails, phone numbers, dates, and short option values untouched
    if val.startswith(("http://", "https://")) or len(val) < 42:
        return val
    return sanitize_no_dashes(val)


_PDF_TEXT_CACHE: dict[str, tuple[str, str]] = {}
_PDF_TEXT_CACHE_LOCK = threading.Lock()


def _extract_pdf_text_pure(data: bytes) -> str:
    """Zero-dependency pure-Python PDF text extractor supporting BOTH PDF 1.4 and PDF 1.7 /ObjStm (Linux/Windows WeasyPrint)."""
    if not data:
        return ""
    objs: dict[int, bytes] = {}
    for m in re.finditer(rb"(\d+)\s+\d+\s+obj\b(.*?)endobj", data, re.S):
        objs[int(m.group(1))] = m.group(2)

    def _get_stream(obj_bytes: bytes) -> bytes:
        sm = re.search(rb"stream\r?\n(.*?)\r?\nendstream", obj_bytes, re.S)
        if not sm:
            return b""
        raw = sm.group(1)
        if b"/FlateDecode" in obj_bytes:
            try:
                return zlib.decompress(raw)
            except Exception:
                return b""
        return raw

    # Unpack PDF 1.5+ /ObjStm compressed object streams (used by Linux Render WeasyPrint 62+!)
    for _oid, ob in list(objs.items()):
        if b"/ObjStm" in ob:
            fm = re.search(rb"/First\s+(\d+)", ob)
            nm = re.search(rb"/N\s+(\d+)", ob)
            dec = _get_stream(ob)
            if fm and nm and dec:
                first = int(fm.group(1))
                n = int(nm.group(1))
                hdr = dec[:first].decode("latin1", errors="ignore").split()
                pairs = [(int(hdr[i]), int(hdr[i + 1])) for i in range(0, min(len(hdr) - 1, n * 2), 2)]
                for idx, (sub_id, rel_off) in enumerate(pairs):
                    start = first + rel_off
                    end = first + pairs[idx + 1][1] if idx + 1 < len(pairs) else len(dec)
                    objs[sub_id] = dec[start:end]

    def _parse_cmap(cmap_bytes: bytes) -> dict[int, str]:
        txt = cmap_bytes.decode("latin1", errors="ignore")
        mp: dict[int, str] = {}
        for sec in re.findall(r"beginbfchar(.*?)endbfchar", txt, re.S):
            for a, b in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", sec):
                try:
                    mp[int(a, 16)] = bytes.fromhex(b).decode("utf-16-be", errors="ignore")
                except Exception:
                    pass
        for sec in re.findall(r"beginbfrange(.*?)endbfrange", txt, re.S):
            for a, b, dst, arr in re.findall(
                r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]+)\])",
                sec,
            ):
                start, end = int(a, 16), int(b, 16)
                if dst:
                    base = int(dst, 16)
                    for offset, gid in enumerate(range(start, end + 1)):
                        try:
                            mp[gid] = chr(base + offset)
                        except Exception:
                            pass
                elif arr:
                    for offset, hx in enumerate(re.findall(r"<([0-9A-Fa-f]+)>", arr)):
                        try:
                            mp[start + offset] = bytes.fromhex(hx).decode("utf-16-be", errors="ignore")
                        except Exception:
                            pass
        return mp

    font_cmaps: dict[int, dict[int, str]] = {}
    fallback_cmap: dict[int, str] = {}
    for oid, ob in objs.items():
        if b"/ToUnicode" in ob:
            tu = re.search(rb"/ToUnicode\s+(\d+)\s+\d+\s+R", ob)
            if tu:
                cm = _parse_cmap(_get_stream(objs.get(int(tu.group(1)), b"")))
                fallback_cmap.update(cm)
                font_cmaps[oid] = cm

    if not fallback_cmap:
        for ob in objs.values():
            dec = _get_stream(ob)
            if b"begincmap" in dec:
                fallback_cmap.update(_parse_cmap(dec))

    name_to_cmap: dict[str, dict[int, str]] = {}
    for ob in objs.values():
        if b"/Font" in ob:
            for fm in re.finditer(rb"/([A-Za-z0-9_.-]+)\s+(\d+)\s+\d+\s+R", ob):
                fname = fm.group(1).decode("latin1")
                foid = int(fm.group(2))
                if foid in font_cmaps:
                    name_to_cmap[fname] = font_cmaps[foid]

    blocks: list[str] = []
    for ob in objs.values():
        dec = _get_stream(ob)
        if b"BT" not in dec or (b"Tj" not in dec and b"TJ" not in dec):
            continue
        txt = dec.decode("latin1", errors="ignore")
        cur_cmap = fallback_cmap
        for bt in re.findall(r"BT(.*?)ET", txt, re.S):
            parts: list[str] = []
            prev_y: float | None = None
            for m in re.finditer(
                r"/([A-Za-z0-9_.-]+)\s+[\d.]+\s+Tf"
                r"|<([0-9A-Fa-f]+)>\s*Tj"
                r"|\[(.*?)\]\s*TJ"
                r"|(?:-?\d+(?:\.\d+)?\s+){4}(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+Tm"
                r"|(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+Td",
                bt,
                re.S,
            ):
                fname, tj_hex, tj_arr, _tmx, tmy, _tdx, tdy = m.groups()
                if fname and fname in name_to_cmap:
                    cur_cmap = name_to_cmap[fname]
                elif tmy is not None:
                    cur_y = float(tmy)
                    if prev_y is not None:
                        dy = abs(cur_y - prev_y)
                        if dy > 26.5:
                            parts.append("\n\n")
                        elif dy > 4.0:
                            parts.append("\n")
                    prev_y = cur_y
                elif tdy is not None and abs(float(tdy)) > 2.0:
                    parts.append("\n")
                elif tj_hex:
                    step = 4 if len(tj_hex) >= 4 and len(tj_hex) % 4 == 0 else 2
                    for i in range(0, len(tj_hex), step):
                        parts.append(cur_cmap.get(int(tj_hex[i : i + step], 16), ""))
                elif tj_arr:
                    for tok in re.finditer(r"<([0-9A-Fa-f]+)>|(-?\d+(?:\.\d+)?)", tj_arr):
                        hx, kern = tok.groups()
                        if hx:
                            step = 4 if len(hx) >= 4 and len(hx) % 4 == 0 else 2
                            for i in range(0, len(hx), step):
                                parts.append(cur_cmap.get(int(hx[i : i + step], 16), ""))
                        elif kern and float(kern) < -180:
                            parts.append(" ")
            s = unicodedata.normalize("NFKC", "".join(parts)).strip()
            if s:
                blocks.append(s)
    return "\n\n".join(blocks)


def _extract_cover_letter_body(raw_text: str) -> str:
    """Strip letterhead, date, salutation, and sign-off from an extracted Cover Letter PDF so it reads as clean essay paragraphs."""
    if not raw_text:
        return ""
    raw_lines = [ln.strip() for ln in raw_text.splitlines()]
    # Join wrapped lines inside paragraphs, separating paragraphs cleanly
    paragraphs: list[str] = []
    cur: list[str] = []
    for ln in raw_lines:
        if not ln:
            if cur:
                paragraphs.append(" ".join(cur))
                cur = []
            continue
        # Detect short header/salutation/closing lines as standalone blocks
        is_salutation = bool(re.match(r"^(?:hi|hello|dear)\s+.+,$", ln, re.I))
        is_closing = bool(re.match(r"^(?:cheers|sincerely|warm\s+regards|best\s+regards|best|thanks|thank\s+you|kind\s+regards|respectfully),?$", ln, re.I))
        is_header = bool(
            re.match(r"^nitin\s+jeremiah\s+vedanand$", ln, re.I)
            or "nitinjvedanand@gmail.com" in ln.lower()
            or re.match(r"^re:\s*", ln, re.I)
            or re.match(r"^(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2},\s+\d{4}$", ln, re.I)
        )
        if is_salutation or is_closing or is_header:
            if cur:
                paragraphs.append(" ".join(cur))
                cur = []
            paragraphs.append(ln)
        else:
            cur.append(ln)
            # WeasyPrint renders each <p> in its own BT...ET block, joined by \n — detect sentence-ending short lines as paragraph breaks
            if len(ln) < 76 and ln.endswith((".", "!", "?")):
                paragraphs.append(" ".join(cur))
                cur = []
    if cur:
        paragraphs.append(" ".join(cur))

    # Locate body between salutation and closing
    start_idx = 0
    for idx, p in enumerate(paragraphs):
        if re.match(r"^(?:hi|hello|dear)\s+.+,$", p, re.I):
            start_idx = idx + 1
            break
    end_idx = len(paragraphs)
    for idx in range(start_idx, len(paragraphs)):
        if re.match(r"^(?:cheers|sincerely|warm\s+regards|best\s+regards|best|thanks|thank\s+you|kind\s+regards|respectfully),?$", paragraphs[idx], re.I):
            end_idx = idx
            break
    body_paras = [re.sub(r"\s+", " ", p).strip() for p in paragraphs[start_idx:end_idx] if len(p.strip()) >= 35]
    if not body_paras:
        body_paras = [re.sub(r"\s+", " ", p).strip() for p in paragraphs if len(p.strip()) >= 55]
    return "\n\n".join(body_paras)[:3200]


def _fetch_pdf_bytes_and_name(raw_url: str, file_id: str = "") -> tuple[bytes | None, str]:
    raw_url = (raw_url or "").strip()
    fid = (file_id or "").strip() or _drive_id_from_url(raw_url)
    pdf_bytes: bytes | None = None
    pdf_name = ""
    if fid:
        pdf_bytes, pdf_name = _download_drive_pdf(fid)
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
    return (pdf_bytes, pdf_name)


def _get_cover_letter_text_for_url(raw_url: str) -> tuple[str, str]:
    """Return (full_text, clean_body_paragraphs) for a tailored Cover Letter PDF URL with tiny 12-item LRU cache."""
    raw_url = (raw_url or "").strip()
    if not raw_url:
        return ("", "")
    with _PDF_TEXT_CACHE_LOCK:
        cached = _PDF_TEXT_CACHE.get(raw_url)
        if cached is not None:
            return cached
    pdf_bytes, _ = _fetch_pdf_bytes_and_name(raw_url)
    if not pdf_bytes:
        return ("", "")
    full_txt = _extract_pdf_text_pure(pdf_bytes)
    body_txt = _extract_cover_letter_body(full_txt)
    with _PDF_TEXT_CACHE_LOCK:
        if len(_PDF_TEXT_CACHE) >= 12:
            _PDF_TEXT_CACHE.pop(next(iter(_PDF_TEXT_CACHE)))
        _PDF_TEXT_CACHE[raw_url] = (full_txt, body_txt)
    return (full_txt, body_txt)


def _toby_smart_fill_gemini(payload: dict) -> dict:
    """
    AI-First Multimodal Form Filler using Gemini Interactions REST API over built-in urllib.request
    (0 MB extra SDK RAM on Render Free Tier!). Inspects BOTH the visible viewport screenshot AND
    the rich structured DOM field map (labels, section headers, types, options, required flags)
    plus the live job description snippet so answers are accurate, genuine, and human-sounding.
    """
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        return {"ok": False, "error": "GEMINI_API_KEY not configured"}

    fields = payload.get("fields") or []
    if not fields:
        return {"ok": True, "actions": []}

    job = payload.get("job") or {}
    page_url = str(payload.get("page_url") or "")
    page_title = str(payload.get("page_title") or "")
    page_context = str(payload.get("page_context") or "").strip()[:2000]
    has_country_dropdown = bool(payload.get("has_country_dropdown"))

    # Detect whether this page needs full Resume + Portfolio + Cover Letter prose (essays, or Experience/Education date fields!)
    has_essay_fields = any(
        f.get("kind") == "textarea"
        or (f.get("kind") in ("text", "search") and len(str(f.get("label") or "")) > 48)
        for f in fields
    )
    needs_full_resume = has_essay_fields or any(
        re.search(r"experien|employer|educat|start\s*date|end\s*date|\bmonth\b|\byear\b", f"{f.get('section', '')} {f.get('label', '')}", re.I)
        for f in fields
    )

    # Load Lauren's tailored Cover Letter text ONLY when essay/textarea fields exist (saves ~1,000 tokens on simple pages!)
    cover_letter_text = str(payload.get("cover_letter_text") or "").strip()[:3200] if has_essay_fields else ""
    if has_essay_fields and not cover_letter_text:
        cl_url = str(job.get("cover_letter_url") or job.get("cover_letter_drive_url") or "").strip()
        if cl_url:
            _, cover_letter_text = _get_cover_letter_text_for_url(cl_url)

    # Move ALL static Toby rules + Nitin's static profile/resume/portfolio into `system_instruction`
    # so consecutive applications hit Gemini's automatic 90% OFF implicit context caching!
    system_inst = (
        "You are Toby, Nitin Jeremiah Vedanand's AI Application Copilot.\n"
        "You are given a live screenshot of a job application page, a snippet of the job page text, an optional tailored Cover Letter, and a structured JSON map of all visible form fields.\n"
        "Analyze BOTH the visual layout (what fields sit next to each other, section headings, checkboxes, dropdowns) AND the JSON field metadata, then output exact fill actions.\n\n"
        "NON-NEGOTIABLE RULES:\n"
        "1. NEVER fabricate employers, degrees, certifications, dates, or metrics. Use ONLY facts from Candidate Context.\n"
        "2. NEVER fill passwords, OTP codes, SSN, bank info, CAPTCHAs, or click Submit.\n"
        "3. PHONE & COUNTRY RULE: If a separate Country code dropdown IS present, select 'United States' (or 'United States +1') in Country and put '984-382-9995' (NO +1) in Phone. Otherwise put '+1 9843829995' in Phone (unless the screenshot shows a +1 country flag prefix next to the phone box, in which case put '984-382-9995').\n"
        "4. WEBSITE / PORTFOLIO / OTHER LINK: Always use 'https://nitinjv.me/' (LinkedIn: 'https://www.linkedin.com/in/nitinjv/', GitHub: 'https://github.com/NitinJV18').\n"
        "5. WORK AUTHORIZATION, VISA, CITIZENSHIP, RELOCATION & AVAILABILITY:\n"
        "    - Legally authorized to work in the US = 'Yes'; Current visa status = 'F-1'; STEM-OPT eligible = 'Yes' (NC State MEM is STEM-designated, 36-month STEM OPT); Require sponsorship now or in the future (H-1B) = 'Yes'.\n"
        "    - Country of Citizenship = 'India'.\n"
        "    - Strict Graduation Date = 'May 2027' (strictly graduating May 2027; do NOT claim he is extending graduation past May 2027). Earliest Full-Time Start Date = 'May 11, 2027' ('2027-05-11' for date inputs).\n"
        "    - Relocation, Work Mode (Onsite / Hybrid / Remote), and Travel = Open to all ('Yes'). Valid US driver's license & reliable transportation = 'Yes'.\n"
        "    - Hub / Current Residency & State-List questions: Nitin currently resides in Raleigh, North Carolina (NC)! For 'Do you live/reside in any of the following states: <list>?' carefully check if 'NC' or 'North Carolina' is in that exact list — if NC is NOT listed, answer 'No'; if NC IS listed, answer 'Yes'. For 'Do you currently reside in or near one of the locations listed in the job posting?', answer 'Yes' ONLY if the posting/options include Raleigh, Durham, Charlotte, North Carolina, or Remote (or if the question asks about willingness to relocate); if it asks strictly whether he CURRENTLY resides in another state's hub (e.g. CA/TX/IL) with no NC/Remote match, answer 'No'. If a follow-up 'Please select the location' dropdown provides 'options', pick the exact North Carolina / Raleigh / Remote option from 'options'.\n"
        "    - Languages Spoken: English (Fluent/Native), Tamil (Fluent), Kannada (Fluent/Conversational), Chinese (Average/Conversational).\n"
        "    - Expected Compensation / Salary: $90,000 to $120,000 depending on role level (pick a realistic figure or range matching the job: e.g. $95,000-$105,000 for New Grad / APM / Associate roles; $105,000-$120,000 for Mid-Level PM / BizOps / EM roles; ~$35-$45/hr if internship hourly rate is requested). If asked specifically for MINIMUM salary expectations, output '90000'. If the field expects a single number, output a clean number (e.g. '90000' for minimum, or '100000'/'110000' for target).\n"
        "6. VOLUNTARY SELF-ID / EEO & U.S. STANDARD DEMOGRAPHICS (CRITICAL — NEVER GET VETERAN OR RACE WRONG):\n"
        "    - Gender / Gender Identity = 'Male' or 'Man' (NEVER Female or Woman). Pronouns = 'He/Him'.\n"
        "    - Sexual Orientation = 'Heterosexual' (or 'Straight' if listed).\n"
        "    - Transgender (not specified in Candidate Context) = 'I don\\'t wish to answer' / 'Decline To Self Identify'.\n"
        "    - Hispanic or Latino = 'No' / 'Not Hispanic or Latino'. CRITICAL: If 'I am Hispanic or Latino.' is a standalone CHECKBOX, LEAVE IT UNCHECKED (never emit action='check' on it!).\n"
        "    - Race/Ethnicity = If options split Asian into East/South/Southeast Asian, choose 'South Asian'. Otherwise choose 'Asian' / 'Asian (United States of America)' / 'Asian (Not Hispanic or Latino)'. If Race/Ethnicity is a set of CHECKBOXES, emit action='check' ONLY on the 'Asian' checkbox and NEVER check 'American Indian or Alaska Native', 'Black or African American', 'Native Hawaiian or other Pacific Islander', 'White', 'Two or more races', or 'Prefer Not to Disclose'.\n"
        "    - Protected Veteran / Veteran or Active Member = Nitin is NOT a veteran at all! Prefer 'No, I am not a veteran or active member' or 'I am not a veteran' FIRST; only use 'I am not a protected veteran' if neither is an option. STRICTLY NEVER pick 'I identify as a veteran, just not a protected veteran' or 'I identify as one or more of the classifications of protected veterans' or any affirmative veteran option!\n"
        "    - Disability = 'No, I do not have a disability' or 'No' (if checkboxes/radios, check ONLY 'No, I do not have a disability'). For Disability / Voluntary Self-ID (Form CC-305) signature fields: Name = 'Nitin Jeremiah Vedanand', and Date / Date Signed / Today's Date MUST ALWAYS be TODAY'S DATE (provided below — NEVER use graduation date or start date!).\n"
        "7. SCREENING, COMPLIANCE & COMPANY HISTORY:\n"
        "    - 'Have you ever been employed by <Company> or its subsidiaries?', 'Currently employed by <Company>?', 'Are you currently working for <Company> as a contractor, consultant, or Agency Temporary?', 'Current contractor?', 'Previously worked at <Company>?', 'Former employee?', 'Relatives at <Company>?', 'Government official?', 'Bound by any active non-compete or non-solicitation agreement?' = 'No' (or exact negative option like 'Never been a contractor or an employee' when listed in options).\n"
        "    - 'Highest level of education completed?' = 'Bachelors Degree' / 'Bachelor\\'s Degree' (completed Aug 2023; Master's is currently in progress graduating May 2027). If asked 'Highest degree pursuing / expected', choose 'Master\\'s Degree'.\n"
        "    - 'At least 18 years old?' = 'Yes'. 'Willing to complete background check / drug screening?' = 'Yes'.\n"
        "    - 'How did you hear / learn about this opportunity?' = pick exact careers-page or LinkedIn option from 'options' (e.g. '<Company> Careers Page', 'Company Website', 'LinkedIn', 'Job Board (Other)').\n"
        "    - SMS / WhatsApp / Text recruiting communications consent = 'Yes'. AI Policy / acknowledgment questions = 'Yes'.\n"
        "8. EDUCATION, EXPERIENCE & ADDRESS FACTS:\n"
        "    - Education 1 (NCSU / North Carolina State University): Degree dropdown = 'Master\\'s' / 'Master\\'s Degree' / 'Master of Engineering Management' / 'MEM' / 'Master of Science' / 'MS' / 'M.S.'. Field of Study / Discipline STRICTLY ONLY THESE OPTIONS IN PRIORITY ORDER: 1st = 'Engineering Management', 2nd = exact 'Engineering' (or 'General Engineering' — STRICTLY NEVER pick 'Engineering Mechanics', 'Mechanical Engineering', 'Civil Engineering', or other unrelated engineering sub-fields!), and last resort = 'Business Administration' / 'Business Management' / 'Management' (include 'fallbacks': ['Engineering', 'Business Administration', 'Business Management', 'Management']). GPA = '3.9', Start = 'August' / '2025' (Aug 2025), End / Expected = 'May' / '2027' (May 2027 — NEVER leave as 2025).\n"
        "    - Education 2 (VIT / Vellore Institute of Technology): Degree dropdown = 'Bachelor\\'s' / 'Bachelor\\'s Degree' / 'Bachelor of Technology' / 'B.Tech' / 'Bachelor of Science' / 'BS' / 'B.S.', Field of Study / Discipline = 'Computer Engineering' (fallbacks: ['Computer Science and Engineering', 'Computer Science']). GPA = '3.4', Start = 'August' / '2019', End = 'August' / '2023'.\n"
        "    - Always check each field's 'section' to distinguish Education 1 (NCSU) vs Education 2 (VIT) and each Work Experience card by Employer/Title!\n"
        "    - Work Experience EXACT DATES (NEVER put Nitin's May 11, 2027 full-time availability start date into Work Experience or Education Start Date fields! Match each card's Employer/Title):\n"
        "      1) NC State Carmichael Facility (Program Manager Assistant, Raleigh, NC): Start = August 2025 ('08/2025'), End = Present / Current Job (check 'I currently work here', leave End Date blank).\n"
        "      2) Amdocs (Software Engineering Associate, Pune, India): Start = August 2023 ('08/2023'), End = July 2025 ('07/2025').\n"
        "      3) ECBEE Innovations Pvt Ltd (Software Developer Intern, Chennai, India): Start = November 2022 ('11/2022'), End = May 2023 ('05/2023').\n"
        "      4) Dreams Clues (Data Analysis Intern, Delhi, India): Start = April 2022 ('04/2022'), End = May 2022 ('05/2022').\n"
        "    - Address & Location: Street / Address Line 1 = '1511 Graduate Ln', Address Line 2 / Apt = 'Apt 003' (if only ONE street address box exists with no Line 2/Apt field, use '1511 Graduate Ln, Apt 003'), City = 'Raleigh', County = 'Wake', State = 'NC' / 'North Carolina', Postal/ZIP = '27606', Country = 'United States', Full Address = '1511 Graduate Ln, Apt 003, Raleigh, NC 27606'. For async Location (City) autocomplete dropdowns (e.g. Greenhouse #candidate-location), set action='select', value='Raleigh, North Carolina, United States', and search='Raleigh, North Carolina'.\n"
        "9. CHECKBOXES (CONSENT + SELF-ID): Set action='check' for required privacy/truthful-application acknowledgment checkboxes, SMS/WhatsApp recruiting opt-in checkboxes, AND for Race/Ethnicity ('Asian') or Disability ('No, I do not have a disability') checkboxes.\n"
        "10. OPTIONS & WORKDAY WIDGET MATCHING: Whenever a field provides an 'options' list, choose the EXACT string from 'options'. For 'kind': 'listbox_button', 'workday_prompt', or searchable 'combobox' without pre-listed options, set action='select', value='<primary target>', search='<short search query>', and optional 'fallbacks': ['<fallback 1>', '<fallback 2>'].\n"
        "11. GENUINE HUMAN VOICE FOR ALL FREE-TEXT & ESSAY ANSWERS (CRITICAL):\n"
        "    - Write naturally the way Nitin talks to a thoughtful teammate over coffee: warm, direct, grounded, curious, and honest.\n"
        "    - Use natural contractions ('I\\'m', 'I\\'ve', 'it\\'s', 'that\\'s'). Vary sentence length.\n"
        "    - STRICTLY BANNED AI CLICHES: NEVER use 'I am excited to', 'I am passionate about', 'thrilled to apply', 'leverage', 'delve', 'tapestry', 'spearhead', 'foster', 'cutting-edge', 'aligns seamlessly', 'uniquely positioned', 'proven track record', 'dynamic environment', 'synergy', 'resonates deeply', 'make a meaningful impact', 'testament to', 'game-changer', or robotic 3-adjective lists.\n"
        "    - ZERO EM-DASHES OR HYPHEN PAUSES: Never use '—', '–', or ' - ' in prose answers. Use plain commas or periods.\n"
        "    - FAITH-BASED / CHRISTIAN ORG ESSAYS: ONLY when applying to a Christian/faith-based organization and explicitly asked for a Faith Statement, Personal Testimony, or Spiritual Journey, write warmly and faithfully from Nitin's real testimony in Candidate Context. For shorter mission questions at Christian orgs, focus naturally on his heart for ministry, serving in Worship & Pastoral Care, CityMovement Church / Ignite Campus Ministry, and building for eternal purpose. NEVER insert personal testimony into secular corporate applications.\n"
        "    - USE THE TAILORED COVER LETTER FOR 'WHY <COMPANY>?' / ESSAY QUESTIONS (CRITICAL): Whenever a TAILORED COVER LETTER FOR THIS ROLE is provided and a textarea or text field asks 'Why <Company>?', 'Why do you want to work here?', 'Why this role?', 'What excites you about this opportunity?', 'Cover Letter', 'Additional Information', or 'Tell us about yourself', ALWAYS fill it directly by adapting the tailored Cover Letter's company-specific insights, motivation, and real project connections to answer the exact question! Strip any salutation ('Hi team,', 'Dear Hiring Team,') and sign-off ('Cheers, Nitin') so it reads like a natural essay answer.\n"
        "    - RESPECT WORD COUNT HINTS & MATCH FIELD SIZE: Read each field's 'hint' and 'label'! If a field specifies a target length (e.g. '200-400 words' on 'Why Anthropic?'), write cleanly inside that target range (230 to 300 genuine words across 2 to 3 crisp paragraphs). If no word count is given: single-line text boxes = 2 to 14 words; textareas = 3 to 4 crisp sentences (65 to 120 words).\n"
        "12. Return 'needs_user' ONLY for fields that genuinely cannot be answered from Candidate Context or the Tailored Cover Letter (e.g. specific employee referral name, custom file upload, CAPTCHA). NEVER put 'Why <Company>?', 'Why this role?', 'Cover letter', motivation essays, or salary fields in 'needs_user' — ALWAYS fill them!\n\n"
        f"{_get_candidate_ai_context(lean=not needs_full_resume)}\n\n"
        "Return ONLY valid JSON matching this exact schema (no prose outside JSON):\n"
        '{"actions": [{"id": "tf_0", "action": "type" | "select" | "click" | "check", "value": "string", "search": "optional search query", "fallbacks": ["optional ordered fallback options"]}], "needs_user": ["tf_9"]}'
    )

    country_hint = (
        "Separate Country code dropdown IS present -> put '984-382-9995' (NO +1) in Phone."
        if has_country_dropdown
        else "No separate Country dropdown detected -> put '+1 9843829995' in Phone (unless screenshot shows +1 flag)."
    )
    today_iso = _today_eastern_str()
    try:
        _td = dt.date.fromisoformat(today_iso)
        today_us = _td.strftime("%m/%d/%Y")
    except Exception:
        today_us = today_iso
    dynamic_prompt = (
        f"TODAY'S DATE (use for Disability / Self-ID / Signature Date fields!): {today_us} (ISO: {today_iso})\n"
        f"TARGET JOB: {job.get('company', '')} — {job.get('title', '')} | Page: {page_title} ({page_url})\n"
        f"PHONE HINT: {country_hint}\n"
        + (f"TAILORED COVER LETTER FOR THIS ROLE (adapt for 'Why <Company>?' & essay textareas — strip salutation/sign-off):\n{cover_letter_text}\n\n" if cover_letter_text else "")
        + (f"PAGE JOB CONTEXT:\n{page_context}\n\n" if (has_essay_fields and page_context) else "")
        + f"VISIBLE FORM FIELDS JSON:\n{json.dumps(fields[:60], ensure_ascii=False)}"
    )

    inputs: list[dict] = [{"type": "text", "text": dynamic_prompt}]
    shot = str(payload.get("screenshot_b64") or "").strip()
    if shot:
        if "," in shot[:60]:
            shot = shot.split(",", 1)[1]
        # Low media resolution cuts vision input tokens by ~70% while keeping layout & section headers crisp!
        inputs.append({"type": "image", "data": shot, "mime_type": "image/jpeg", "resolution": "low"})

    # Strictly Flash-only: default to `gemini-3.5-flash-lite` ($0.30/$2.50 + minimal thinking = ~90% cheaper per application!)
    model = _enforce_flash_model(
        os.environ.get("TOBY_VISION_MODEL", os.environ.get("GEMINI_FAST_MODEL", "gemini-3.5-flash-lite")),
        "gemini-3.5-flash-lite",
    )
    m_low = model.lower()
    t_level = "minimal" if ("flash-lite" in m_low or "3.6-flash" in m_low or "3-flash" in m_low) else "low"
    endpoint = "https://generativelanguage.googleapis.com/v1beta/interactions"
    try:
        req = urllib.request.Request(
            endpoint,
            data=json.dumps({
                "model": model,
                "system_instruction": system_inst,
                "input": inputs,
                "generation_config": {"thinking_level": t_level},
                "store": False,
            }).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": api_key,
                "Api-Revision": "2026-05-20",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=55) as resp:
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
            return {"ok": False, "error": f"Empty text in Gemini response steps={str(raw.get('steps'))[:220]}"}
        s_idx = text.find("{")
        e_idx = text.rfind("}")
        if s_idx != -1 and e_idx > s_idx:
            text = text[s_idx : e_idx + 1]
        parsed = json.loads(text)
        actions = parsed.get("actions") if isinstance(parsed, dict) else []
        needs_user = parsed.get("needs_user") if isinstance(parsed, dict) else []
        if not isinstance(actions, list):
            actions = []
        if not isinstance(needs_user, list):
            needs_user = []
        for act in actions:
            if isinstance(act, dict) and act.get("action") == "type" and isinstance(act.get("value"), str):
                act["value"] = _humanize_prose_value(act["value"])
        return {"ok": True, "model": model, "actions": actions, "needs_user": needs_user}
    except urllib.error.HTTPError as exc:
        err_body = ""
        try:
            err_body = exc.read().decode("utf-8", errors="ignore")[:220]
        except Exception:
            pass
        return {"ok": False, "error": f"HTTP {exc.code}: {err_body or exc}"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)[:260]}


# ---------------------------------------------------------------------------
# Lauren Run State & Isolated Two-Phase Cloud Execution
# ---------------------------------------------------------------------------
LAUREN_ONDEMAND_PROMPT = (
    "You are Lauren, Nitin Jeremiah Vedanand's Job Search and Application Strategist. "
    "Execute a full on-demand run right now by reading and following every step in "
    "c:/Users/nitin/OneDrive/Desktop/JobAgent/.gemini/skills/daily-job-hunter/SKILL.md."
)


class RunState:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.running = False
        self.started_at: dt.datetime | None = None
        self.last_exit_code: int | None = None
        self.last_result: dict | None = None
        self.last_error: str = ""
        self.last_scheduled_ok_date_et: str = ""

    def _to_dict_unlocked(self) -> dict:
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
            "last_scheduled_ok_date_et": self.last_scheduled_ok_date_et or None,
        }

    def to_dict(self) -> dict:
        with self.lock:
            return self._to_dict_unlocked()


RUN_STATE = RunState()


def _today_eastern_str() -> str:
    """Return today's YYYY-MM-DD in America/New_York (handles EST/EDT automatically)."""
    try:
        from zoneinfo import ZoneInfo

        return dt.datetime.now(ZoneInfo("America/New_York")).date().isoformat()
    except Exception:
        return (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=5)).date().isoformat()


def find_agentapi() -> str | None:
    found = shutil.which("agentapi") or shutil.which("agentapi.bat")
    if found:
        return found
    default_win = Path.home() / ".gemini" / "antigravity" / "bin" / "agentapi.bat"
    if default_win.exists():
        return str(default_win)
    return None


def detect_engine() -> tuple[str, list[str]]:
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

    return ("unconfigured", ["GEMINI_API_KEY", "RESEND_API_KEY"])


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


def _run_cloud_worker(hours: int = 24, import_file: str = "") -> None:
    """
    Run Lauren in TWO sequential isolated subprocesses so peak RAM stays <250MB on 512MB Render Free:
      Phase 1 (tailor):  ATS search (or imported Handshake jobs) + Gemini scoring/research/tailoring -> exits & frees 100% RAM.
      Phase 2 (deliver): Fresh tiny Python process -> WeasyPrint PDFs + Sheet sync + Resend email.
    """
    try:
        env1 = os.environ.copy()
        env1["SEARCH_HOURS"] = str(hours)
        env1["LAUREN_PHASE"] = "tailor"
        if import_file:
            env1["LAUREN_IMPORT_FILE"] = str(import_file)
        p1 = subprocess.run(
            [sys.executable, str(SCRIPT_DIR / "lauren_cloud.py")],
            cwd=str(ROOT_DIR),
            env=env1,
            capture_output=True,
            text=True,
            timeout=1500,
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
            _invalidate_sheet_cache()
            with RUN_STATE.lock:
                RUN_STATE.last_result = res1
                RUN_STATE.last_exit_code = 0
                RUN_STATE.last_error = ""
                RUN_STATE.last_scheduled_ok_date_et = _today_eastern_str()
                RUN_STATE.running = False
            return

        env2 = os.environ.copy()
        env2["LAUREN_PHASE"] = "deliver"
        env2["LAUREN_STATE_FILE"] = str(state_file)
        p2 = subprocess.run(
            [sys.executable, str(SCRIPT_DIR / "lauren_cloud.py")],
            cwd=str(ROOT_DIR),
            env=env2,
            capture_output=True,
            text=True,
            timeout=1500,
        )
        res2 = _parse_trailing_json(p2.stdout)
        ok = p2.returncode == 0 and bool((res2 or {}).get("ok"))
        err_msg = "" if ok else str((res2 or {}).get("error") or (p2.stderr or p2.stdout)[-300:] or f"Phase 2 exit {p2.returncode}")
        _invalidate_sheet_cache()
        gc.collect()
        with RUN_STATE.lock:
            RUN_STATE.last_result = res2
            RUN_STATE.last_exit_code = 0 if ok else (p2.returncode or 1)
            RUN_STATE.last_error = err_msg
            if ok:
                RUN_STATE.last_scheduled_ok_date_et = _today_eastern_str()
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
            proc = subprocess.run(cmd, cwd=str(ROOT_DIR), stdout=lf, stderr=subprocess.STDOUT, text=True, timeout=900)
            code = proc.returncode
        _invalidate_sheet_cache()
        with RUN_STATE.lock:
            RUN_STATE.last_exit_code = code
            RUN_STATE.last_error = "" if code == 0 else f"agentapi exited with code {code}"
            RUN_STATE.running = False
    except Exception as exc:
        with RUN_STATE.lock:
            RUN_STATE.last_exit_code = -1
            RUN_STATE.last_error = str(exc)
            RUN_STATE.running = False
        emit_lauren_state("idle", "Couldn't start the run — check the local log.", progress=1.0)


def _handle_daily_cron(hours: int = 24, source_label: str = "cron", force: bool = False) -> tuple[int, dict]:
    """
    Idempotent once-per-morning launcher for external cloud schedulers (Google Apps Script,
    cron-job.org, GitHub Actions backup). Safe to hit multiple times in one morning:
      - If Lauren is currently running -> returns 200 already_running (acts as Render keep-alive!).
      - If Lauren already completed today (ET) in memory OR in the Live Google Sheet -> returns 200 skipped!
      - If a previous morning attempt failed -> automatically retries!
    """
    engine, missing = detect_engine()
    if engine == "gemini_cloud" and "GEMINI_API_KEY" in missing:
        return (503, {"ok": False, "started": False, "error": "Add GEMINI_API_KEY in Render Environment Variables first!"})
    if engine == "unconfigured":
        return (503, {"ok": False, "started": False, "error": "Set GEMINI_API_KEY or run locally with Antigravity."})

    today_et = _today_eastern_str()
    st = RUN_STATE.to_dict()
    if st.get("running"):
        return (200, {
            "ok": True,
            "started": False,
            "status": "already_running",
            "today_et": today_et,
            "elapsed_sec": st.get("elapsed_sec", 0),
            "message": "Lauren is already mid-run! Render keep-alive acknowledged.",
        })

    if not force:
        if st.get("last_scheduled_ok_date_et") == today_et:
            return (200, {
                "ok": True,
                "started": False,
                "skipped": True,
                "today_et": today_et,
                "reason": f"Lauren already completed today's run ({today_et} ET).",
            })
        snap = _get_live_sheet_snapshot(force=True)
        if snap.get("source") == "google_sheets_rest" and (snap.get("lauren") or {}).get("last_run_date") == today_et:
            with RUN_STATE.lock:
                RUN_STATE.last_scheduled_ok_date_et = today_et
            return (200, {
                "ok": True,
                "started": False,
                "skipped": True,
                "today_et": today_et,
                "reason": f"Live Sheet already has today's roles ({today_et} ET).",
            })

    with RUN_STATE.lock:
        if RUN_STATE.running:
            return (200, {
                "ok": True,
                "started": False,
                "status": "already_running",
                "today_et": today_et,
                "message": "Lauren is already mid-run!",
            })
        RUN_STATE.running = True
        RUN_STATE.started_at = dt.datetime.now(dt.timezone.utc)
        RUN_STATE.last_exit_code = None
        RUN_STATE.last_error = ""
        RUN_STATE.last_result = None

    emit_lauren_state(
        state="searching",
        thought_bubble="Good morning! Checking today's new US and NC openings now...",
        progress=0.08,
        log_entry=f"Scheduled 9 AM ET run started via {source_label} ({engine})",
    )
    if engine == "gemini_cloud":
        t = threading.Thread(target=_run_cloud_worker, args=(hours,), daemon=True)
    else:
        t = threading.Thread(target=_run_agentapi_worker, args=(find_agentapi(),), daemon=True)
    t.start()

    return (202, {
        "ok": True,
        "started": True,
        "today_et": today_et,
        "engine": engine,
        "source": source_label,
        "message": f"Lauren started today's morning hunt ({today_et} ET) via {source_label}!",
    })


# ---------------------------------------------------------------------------
# HTTP Request Handler
# ---------------------------------------------------------------------------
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
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self, max_bytes: int = 3_500_000) -> dict | None:
        clen = int(self.headers.get("Content-Length", "0"))
        if clen > max_bytes:
            return None
        if clen <= 0:
            return {}
        data = json.loads(self.rfile.read(clen).decode("utf-8", errors="ignore"))
        return data if isinstance(data, dict) else {}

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
                "server_rss_mb": _get_process_rss_mb(),
                "ai_models": _get_active_flash_models(),
                "lauren": RUN_STATE.to_dict(),
            })
            return

        if self.path.startswith("/api/loft/sync"):
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            force = (qs.get("refresh") or [""])[0] in ("1", "true", "yes")
            snap = _get_live_sheet_snapshot(force=force)
            snap["run_status"] = RUN_STATE.to_dict()
            self._send_json(200, snap)
            return

        if self.path.startswith("/api/cron/daily"):
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            hours = int((qs.get("hours") or ["24"])[0] or "24")
            source_label = (qs.get("source") or ["cron_get"])[0].strip() or "cron_get"
            force = (qs.get("force") or [""])[0] in ("1", "true", "yes")
            code, payload = _handle_daily_cron(hours=hours, source_label=source_label, force=force)
            self._send_json(code, payload)
            return

        if self.path.startswith("/api/lauren/status"):
            self._send_json(200, RUN_STATE.to_dict())
            return

        if self.path.startswith("/api/lauren/sheet-summary"):
            snap = _get_live_sheet_snapshot(force=False)
            lauren_data = dict(snap.get("lauren") or {})
            lauren_data["ok"] = bool(snap.get("ok"))
            lauren_data["server_rss_mb"] = snap.get("server_rss_mb", 0.0)
            self._send_json(200, lauren_data)
            return

        if self.path.startswith("/api/toby/queue"):
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            force = (qs.get("refresh") or [""])[0] in ("1", "true", "yes")
            snap = _get_live_sheet_snapshot(force=force)
            toby_data = dict(snap.get("toby") or {})
            toby_data["ok"] = bool(snap.get("ok"))
            toby_data["source"] = snap.get("source", "google_sheets_rest")
            toby_data["server_rss_mb"] = snap.get("server_rss_mb", 0.0)
            self._send_json(200, toby_data)
            return

        if self.path.startswith("/api/toby/match"):
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            target_url = (qs.get("url") or [""])[0].strip()
            target_title = (qs.get("title") or [""])[0].strip().lower()
            norm_target = normalize_url(target_url)
            snap = _get_live_sheet_snapshot(force=False)
            candidates = (snap.get("toby", {}).get("jobs") or []) + (snap.get("toby", {}).get("applied_jobs") or [])
            matched = None
            for j in candidates:
                if norm_target and normalize_url(j.get("url", "")) == norm_target:
                    matched = j
                    break
            if not matched and target_url:
                for j in candidates:
                    ju = (j.get("url") or "").strip()
                    if ju and (ju in target_url or target_url in ju):
                        matched = j
                        break
            # Greenhouse embed / custom-domain gh_jid / token / /jobs/<id> cross-origin matcher
            if not matched and target_url:
                def _gh_job_id(u: str) -> str:
                    try:
                        sp = urllib.parse.urlsplit(u)
                        q = urllib.parse.parse_qs(sp.query)
                        for key in ("gh_jid", "token"):
                            vals = q.get(key) or []
                            if vals and re.fullmatch(r"\d{6,12}", vals[0].strip()):
                                if key == "gh_jid" or "greenhouse.io" in (sp.netloc or "").lower():
                                    return vals[0].strip()
                        pm = re.search(r"/(?:jobs|careers/search|positions)/(\d{6,12})\b", sp.path or "", re.I)
                        if pm:
                            return pm.group(1)
                    except Exception:
                        pass
                    return ""

                t_gh_id = _gh_job_id(target_url)
                if t_gh_id:
                    for j in candidates:
                        ju = (j.get("url") or "").strip()
                        if ju and _gh_job_id(ju) == t_gh_id:
                            matched = j
                            break
            # Ashby (`jobs.ashbyhq.com/<co>/<uuid>/application` or `?ashby_jid=<uuid>`) & Lever (`jobs.lever.co/<co>/<uuid>/apply`) UUID matchers
            if not matched and target_url and ("ashbyhq.com" in target_url.lower() or "ashby_jid=" in target_url.lower() or "lever.co" in target_url.lower()):
                _UUID_RE = re.compile(r"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})", re.I)

                def _ats_uuid(u: str) -> str:
                    try:
                        sp = urllib.parse.urlsplit(u)
                        q = urllib.parse.parse_qs(sp.query)
                        for qk in ("ashby_jid", "postingId", "jobId"):
                            vals = q.get(qk) or []
                            if vals:
                                um = _UUID_RE.search(vals[0])
                                if um:
                                    return um.group(1).lower()
                        um = _UUID_RE.search(sp.path or "")
                        if um:
                            return um.group(1).lower()
                    except Exception:
                        pass
                    return ""

                t_uid = _ats_uuid(target_url)
                if t_uid:
                    for j in candidates:
                        ju = (j.get("url") or "").strip()
                        if ju and _ats_uuid(ju) == t_uid:
                            matched = j
                            break
            # BambooHR / Workable / iCIMS / Oracle Cloud HCM exact job-ID matchers
            if not matched and target_url and any(
                k in target_url.lower() for k in ("bamboohr.com", "workable.com", "icims.com", "oraclecloud.com")
            ):
                def _ext_ats_key(u: str) -> str:
                    try:
                        sp = urllib.parse.urlsplit(u)
                        h = (sp.netloc or "").lower()
                        p = sp.path or ""
                        if "bamboohr.com" in h:
                            m = re.search(r"/careers/(\d+)\b", p, re.I)
                            if m:
                                return f"bamboohr:{h.split('.')[0]}:{m.group(1)}"
                        if "workable.com" in h:
                            m = re.match(r"^/([^/]+)/j/([a-z0-9]+)\b", p, re.I)
                            if m:
                                return f"workable:{m.group(1).lower()}:{m.group(2).lower()}"
                        if "icims.com" in h:
                            m = re.search(r"/jobs/(\d+)\b", p, re.I) or re.search(r"[?&]jobid=(\d+)", sp.query or "", re.I)
                            if m:
                                return f"icims:{h.split('.')[0]}:{m.group(1)}"
                        if "oraclecloud.com" in h:
                            m = re.search(r"/(?:job|requisitions/preview)/(\d+)\b", p, re.I) or re.search(
                                r"[?&](?:requisitionId|jobId)=(\d+)", sp.query or "", re.I
                            )
                            if m:
                                return f"oracle:{h.split('.')[0]}:{m.group(1)}"
                    except Exception:
                        pass
                    return ""

                t_ek = _ext_ats_key(target_url)
                if t_ek:
                    for j in candidates:
                        ju = (j.get("url") or "").strip()
                        if ju and _ext_ats_key(ju) == t_ek:
                            matched = j
                            break
            # SmartRecruiters exact posting ID + OneClick UUID <-> listing URL cross-matcher (by company slug + title tokens)
            if not matched and target_url and "smartrecruiters.com" in target_url.lower():
                t_parsed = urllib.parse.urlsplit(target_url)
                t_sr_pid = re.match(r"^/[^/]+/(\d{8,20})\b", t_parsed.path or "", re.I)
                if t_sr_pid:
                    pid = t_sr_pid.group(1)
                    for j in candidates:
                        ju = (j.get("url") or "").strip()
                        if "smartrecruiters.com" in ju.lower() and f"/{pid}" in ju:
                            matched = j
                            break
                if not matched:
                    sr_m = re.search(r"/oneclick-ui/company/([^/?#]+)", t_parsed.path or "", re.I) or re.match(
                        r"^/([^/?#]+)/", t_parsed.path or "", re.I
                    )
                    sr_co = (sr_m.group(1) if sr_m else "").lower()
                    sr_co_clean = re.sub(r"[^a-z0-9]", "", sr_co)
                    sr_same = []
                    for j in candidates:
                        ju = (j.get("url") or "").strip().lower()
                        jc = re.sub(r"[^a-z0-9]", "", (j.get("company") or "").lower())
                        if "smartrecruiters.com" in ju and (
                            (sr_co and f"/{sr_co}/" in ju)
                            or (sr_co and f"company/{sr_co}" in ju)
                            or (sr_co_clean and jc and (sr_co_clean in jc or jc in sr_co_clean))
                        ):
                            sr_same.append(j)
                    if len(sr_same) == 1:
                        matched = sr_same[0]
                    elif sr_same and target_title:
                        best_ov = 0
                        for j in sr_same:
                            toks = [w for w in re.findall(r"[a-z0-9]+", (j.get("title") or "").lower()) if len(w) >= 3]
                            ov = sum(1 for w in toks if w in target_title)
                            if ov > best_ov:
                                best_ov = ov
                                matched = j
            # Workday SPA / locale-stripped / Req-ID / cross-source (LinkedIn->Workday) matcher
            if not matched and target_url and "myworkday" in target_url.lower():
                t_parsed = urllib.parse.urlsplit(target_url)
                t_host = (t_parsed.netloc or "").lower()
                t_tenant = re.sub(r"[^a-z0-9]", "", t_host.split(".")[0])
                t_path = re.sub(r"^/[a-z]{2}-[a-z]{2}/", "/", (t_parsed.path or "").lower())
                t_path = re.sub(r"/apply(?:/.*)?$", "", t_path).replace("/details/", "/job/").rstrip("/")
                t_req = re.search(r"[_/]((?:jr|req|r)?[-_]?\d{4,12}(?:-\d+)?)(?:/|$)", t_path, re.I)
                t_req_id = t_req.group(1).lower() if t_req else ""
                same_host_jobs = []
                same_company_jobs = []
                for j in candidates:
                    ju = (j.get("url") or "").strip()
                    jc = re.sub(
                        r"[^a-z0-9]",
                        "",
                        re.sub(
                            r"\b(inc\.?|corp\.?|corporation|llc|ltd\.?|limited|co\.?|company|technologies|international|foundation|group|solutions|services)\b",
                            " ",
                            (j.get("company") or "").lower(),
                        ),
                    )
                    if t_tenant and len(t_tenant) >= 3 and jc and len(jc) >= 3 and (t_tenant in jc or jc in t_tenant):
                        same_company_jobs.append(j)
                    if not ju:
                        continue
                    jp = urllib.parse.urlsplit(ju)
                    if (jp.netloc or "").lower() != t_host:
                        continue
                    same_host_jobs.append(j)
                    j_path = re.sub(r"^/[a-z]{2}-[a-z]{2}/", "/", (jp.path or "").lower())
                    j_path = re.sub(r"/apply(?:/.*)?$", "", j_path).replace("/details/", "/job/").rstrip("/")
                    if t_path and j_path and (t_path == j_path or t_path in j_path or j_path in t_path):
                        matched = j
                        break
                    j_req = re.search(r"[_/]((?:jr|req|r)?[-_]?\d{4,12}(?:-\d+)?)(?:/|$)", j_path, re.I)
                    j_req_id = j_req.group(1).lower() if j_req else ""
                    if t_req_id and j_req_id and t_req_id == j_req_id:
                        matched = j
                        break
                # Only fall back within same host / same company when Req-ID does NOT conflict!
                pool = same_host_jobs or same_company_jobs
                if not matched and pool:
                    non_conflicting = []
                    for j in pool:
                        jp_req = re.search(r"[_/]((?:jr|req|r)?[-_]?\d{4,12}(?:-\d+)?)(?:/|$)", (j.get("url") or "").lower(), re.I)
                        j_rid = jp_req.group(1).lower() if jp_req else ""
                        if t_req_id and j_rid and t_req_id != j_rid:
                            continue
                        non_conflicting.append(j)
                    if len(non_conflicting) == 1 and (same_host_jobs or not t_req_id or target_title):
                        # For cross-source (LinkedIn->Workday), verify title overlap when target_title is available
                        cand = non_conflicting[0]
                        if same_host_jobs or not target_title:
                            matched = cand
                        else:
                            toks = [w for w in re.findall(r"[a-z0-9]+", (cand.get("title") or "").lower()) if len(w) >= 3]
                            if any(w in target_title for w in toks):
                                matched = cand
                    elif non_conflicting and target_title:
                        best_overlap = 0
                        for j in non_conflicting:
                            toks = [w for w in re.findall(r"[a-z0-9]+", (j.get("title") or "").lower()) if len(w) >= 3]
                            ov = sum(1 for w in toks if w in target_title)
                            if ov > best_overlap:
                                best_overlap = ov
                                matched = j
            # Universal cross-source matcher (e.g. LinkedIn Sheet row -> Oracle Cloud `hckd.fa.us2.oraclecloud.com`, iCIMS, custom ATS)
            # Requires BOTH company stem match in target_title/target_url AND strong role-title token overlap!
            if not matched and target_title:
                _CORP_STOP = re.compile(
                    r"\b(inc\.?|corp\.?|corporation|llc|ltd\.?|limited|co\.?|company|healthcare|health|technologies|technology|international|foundation|group|solutions|services|systems|financial|holdings|partners|global|usa|america|careers|talent|acquisition)\b",
                    re.I,
                )
                _TITLE_STOP = {"senior", "junior", "associate", "intern", "internship", "summer", "fall", "spring", "2026", "2027", "hybrid", "remote", "united", "states", "manager", "engineer", "analyst", "specialist", "coordinator", "lead"}
                t_norm = re.sub(r"[^a-z0-9\s]", " ", target_title.lower())
                u_norm = re.sub(r"[^a-z0-9]", "", (target_url or "").lower())
                best_score = (0, 0)
                for j in candidates:
                    raw_co = (j.get("company") or "").split("/")[0].strip()
                    co_stripped = _CORP_STOP.sub(" ", raw_co.lower())
                    co_words = [w for w in re.findall(r"[a-z0-9]+", co_stripped) if len(w) >= 4]
                    co_compact = re.sub(r"[^a-z0-9]", "", co_stripped)
                    if not co_words and len(co_compact) < 4:
                        continue
                    co_hit = (co_compact and len(co_compact) >= 4 and (co_compact in re.sub(r"[^a-z0-9]", "", t_norm) or co_compact in u_norm)) or (
                        bool(co_words) and any(re.search(rf"\b{re.escape(cw)}\b", t_norm) or cw in u_norm for cw in co_words)
                    )
                    if not co_hit:
                        continue
                    jt_words = [w for w in re.findall(r"[a-z0-9]+", (j.get("title") or "").lower()) if len(w) >= 3]
                    if not jt_words:
                        continue
                    all_ov = sum(1 for w in jt_words if re.search(rf"\b{re.escape(w)}\b", t_norm))
                    distinct_ov = sum(1 for w in jt_words if len(w) >= 4 and w not in _TITLE_STOP and re.search(rf"\b{re.escape(w)}\b", t_norm))
                    # Match if >= 2 title tokens match AND (at least 1 distinctive word matches OR >= 3 total title words match)
                    if (all_ov >= 2 and distinct_ov >= 1) or all_ov >= 3 or (len(jt_words) <= 2 and all_ov == len(jt_words)):
                        sc = (distinct_ov, all_ov)
                        if sc > best_score:
                            best_score = sc
                            matched = j
            self._send_json(200, {"ok": bool(matched), "job": matched})
            return

        if self.path.startswith("/api/toby/pdf-text"):
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            raw_url = (qs.get("url") or [""])[0].strip()
            full_txt, body_txt = _get_cover_letter_text_for_url(raw_url)
            self._send_json(200, {"ok": bool(body_txt or full_txt), "text": full_txt, "body": body_txt})
            return

        if self.path.startswith("/api/toby/pdf"):
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            raw_url = (qs.get("url") or [""])[0].strip()
            file_id = (qs.get("file_id") or [""])[0].strip() or _drive_id_from_url(raw_url)
            pdf_bytes, pdf_name = _fetch_pdf_bytes_and_name(raw_url, file_id)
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
        if self.path.startswith("/api/lauren/tailor-single"):
            engine, missing = detect_engine()
            if engine == "gemini_cloud" and "GEMINI_API_KEY" in missing:
                self._send_json(503, {"ok": False, "error": "GEMINI_API_KEY not configured on Render."})
                return
            with RUN_STATE.lock:
                batch_running = RUN_STATE.running
            if batch_running:
                self._send_json(409, {
                    "ok": False,
                    "error": "Lauren is finishing a batch hunt right now — try Tailor This Page again in ~2 minutes!",
                })
                return
            try:
                body = self._read_json_body(max_bytes=500_000)
                if body is None:
                    self._send_json(413, {"ok": False, "error": "Payload too large"})
                    return
            except Exception as exc:
                self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
                return

            if not (body.get("url") or body.get("jd_text")):
                self._send_json(400, {"ok": False, "error": "Provide a job URL or job description text."})
                return

            try:
                proc = subprocess.run(
                    [sys.executable, str(SCRIPT_DIR / "tailor_single_job.py")],
                    input=json.dumps(body, ensure_ascii=False),
                    capture_output=True,
                    text=True,
                    cwd=str(ROOT_DIR),
                    timeout=115,
                )
                marker = "__TAILOR_RESULT_JSON__:"
                result_obj = None
                for line in reversed((proc.stdout or "").splitlines()):
                    if line.startswith(marker):
                        result_obj = json.loads(line[len(marker):])
                        break
                if not result_obj:
                    err_detail = (proc.stderr or proc.stdout or "Worker produced no output")[-280:].strip()
                    self._send_json(500, {"ok": False, "error": f"Tailoring failed: {err_detail}"})
                    return
                if not result_obj.get("ok"):
                    self._send_json(422, result_obj)
                    return

                _invalidate_sheet_cache()
                # Strip heavy base64 PDFs only if caller asked for compact response (Loft UI);
                # Chrome Extension keeps them for instant zero-latency PDF attachment!
                if body.get("compact"):
                    result_obj.pop("resume_b64", None)
                    result_obj.pop("cover_letter_b64", None)
                self._send_json(200, result_obj)
                return
            except subprocess.TimeoutExpired:
                self._send_json(504, {"ok": False, "error": "Tailoring timed out — please try again."})
                return
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": str(exc)[:260]})
                return

        if self.path.startswith("/api/lauren/import-jobs"):
            engine, missing = detect_engine()
            if engine == "gemini_cloud" and "GEMINI_API_KEY" in missing:
                self._send_json(503, {"ok": False, "error": "GEMINI_API_KEY not configured on Render."})
                return
            try:
                body = self._read_json_body(max_bytes=2_500_000)
                if body is None:
                    self._send_json(413, {"ok": False, "error": "Payload too large"})
                    return
            except Exception as exc:
                self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
                return

            jobs_in = body.get("jobs") if isinstance(body.get("jobs"), list) else []
            if not jobs_in:
                self._send_json(400, {"ok": False, "error": "No jobs received in payload."})
                return
            hours = int(body.get("hours") or 24)

            already_running_status = None
            with RUN_STATE.lock:
                if RUN_STATE.running:
                    already_running_status = RUN_STATE._to_dict_unlocked()
                else:
                    RUN_STATE.running = True
                    RUN_STATE.started_at = dt.datetime.now(dt.timezone.utc)
                    RUN_STATE.last_exit_code = None
                    RUN_STATE.last_error = ""
                    RUN_STATE.last_result = None
            if already_running_status is not None:
                self._send_json(409, {
                    "ok": False,
                    "started": False,
                    "message": "Lauren is already running! Wait a couple minutes and retry.",
                    "status": already_running_status,
                })
                return

            imp_dir = ROOT_DIR / "output" / "imports"
            imp_dir.mkdir(parents=True, exist_ok=True)
            imp_file = imp_dir / f"handshake_{int(time.time())}.json"
            imp_file.write_text(json.dumps(body, ensure_ascii=False), encoding="utf-8")

            emit_lauren_state(
                state="searching",
                thought_bubble=f"Received {len(jobs_in)} Handshake listings — filtering last {hours}h & matching your profile...",
                progress=0.10,
                log_entry=f"Imported {len(jobs_in)} Handshake jobs from Chrome Extension",
            )
            t = threading.Thread(target=_run_cloud_worker, args=(hours, str(imp_file.resolve())), daemon=True)
            t.start()
            self._send_json(202, {
                "ok": True,
                "started": True,
                "received": len(jobs_in),
                "hours": hours,
                "message": f"Lauren received {len(jobs_in)} Handshake jobs! Filtering last {hours}h, tailoring 1p PDFs, and updating your Live Sheet...",
            })
            return

        if self.path.startswith("/api/cron/daily"):
            body = self._read_json_body() or {}
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            hours = int(body.get("hours") or (qs.get("hours") or ["24"])[0] or 24)
            source_label = str(body.get("source") or (qs.get("source") or ["cron_post"])[0] or "cron_post").strip()
            force = bool(body.get("force")) or (qs.get("force") or [""])[0] in ("1", "true", "yes")
            code, payload = _handle_daily_cron(hours=hours, source_label=source_label, force=force)
            self._send_json(code, payload)
            return

        if self.path.startswith("/api/lauren/run"):
            body = self._read_json_body() or {}
            hours = int(body.get("hours") or 24)
            if body.get("scheduled"):
                source_label = str(body.get("source") or "scheduled").strip()
                code, payload = _handle_daily_cron(hours=hours, source_label=source_label, force=False)
                self._send_json(code, payload)
                return

            engine, missing = detect_engine()
            if engine == "gemini_cloud" and "GEMINI_API_KEY" in missing:
                self._send_json(503, {"started": False, "error": "Add GEMINI_API_KEY in Render Environment Variables first!"})
                return
            if engine == "unconfigured":
                self._send_json(503, {"started": False, "error": "Set GEMINI_API_KEY or run locally with Antigravity."})
                return

            already_running_status = None
            with RUN_STATE.lock:
                if RUN_STATE.running:
                    already_running_status = RUN_STATE._to_dict_unlocked()
                else:
                    RUN_STATE.running = True
                    RUN_STATE.started_at = dt.datetime.now(dt.timezone.utc)
                    RUN_STATE.last_exit_code = None
                    RUN_STATE.last_error = ""
                    RUN_STATE.last_result = None
            if already_running_status is not None:
                self._send_json(409, {
                    "started": False,
                    "message": "Lauren is already mid-hunt! Watch her live in the loft.",
                    "status": already_running_status,
                })
                return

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
                body = self._read_json_body(max_bytes=3_500_000)
                if body is None:
                    self._send_json(413, {"ok": False, "error": "Payload too large"})
                    return
            except Exception as exc:
                self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
                return
            res = _toby_smart_fill_gemini(body)
            self._send_json(200 if res.get("ok") else 502, res)
            return

        if self.path.startswith("/api/toby/outreach-dm"):
            try:
                body = self._read_json_body(max_bytes=50_000) or {}
            except Exception as exc:
                self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
                return
            res = _generate_outreach_dms(body)
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if self.path.startswith("/api/toby/check-links"):
            try:
                body = self._read_json_body(max_bytes=200_000) or {}
            except Exception as exc:
                self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
                return
            jobs_in = body.get("jobs") if isinstance(body.get("jobs"), list) else []
            force = bool(body.get("force"))
            res = _check_job_links_batch(jobs_in, force=force)
            self._send_json(200, res)
            return

        if self.path.startswith("/api/toby/skip-batch"):
            body = self._read_json_body() or {}
            rows_in = body.get("rows") if isinstance(body.get("rows"), list) else []
            reason = str(body.get("reason") or "Closed posting").strip()
            count = _skip_sheet_rows_batch(rows_in, note=f"Auto-skipped ({reason}) on {dt.date.today().isoformat()}")
            snap = _get_live_sheet_snapshot(force=True)
            resp_out = dict(snap.get("toby") or {})
            resp_out.update({
                "ok": count > 0,
                "skipped": count,
                "message": f"Cleared {count} closed posting{'s' if count != 1 else ''} from your queue!" if count else "No rows updated",
                "snapshot": snap,
            })
            self._send_json(200 if count > 0 else 502, resp_out)
            return

        if self.path.startswith("/api/toby/skip"):
            body = self._read_json_body() or {}
            row_num = int(body.get("row") or 0)
            company = str(body.get("company") or "").strip()
            if not row_num:
                self._send_json(400, {"ok": False, "error": "Missing row number"})
                return
            ok = _skip_sheet_row(row_num)
            snap = _get_live_sheet_snapshot(force=True)
            resp_out = dict(snap.get("toby") or {})
            resp_out.update({"ok": ok, "message": f"Skipped {company} in Live Sheet!" if ok else "Sheet update failed", "snapshot": snap})
            self._send_json(200 if ok else 502, resp_out)
            return

        if self.path.startswith("/api/toby/set-status"):
            body = self._read_json_body() or {}
            row_num = int(body.get("row") or 0)
            company = str(body.get("company") or "").strip()
            raw_status = str(body.get("status") or "").strip()
            if not row_num or not raw_status:
                self._send_json(400, {"ok": False, "error": "Missing row number or status"})
                return
            ok, canonical = _set_sheet_row_status(row_num, raw_status)
            if not canonical:
                self._send_json(400, {"ok": False, "error": f"Invalid status: {raw_status}"})
                return
            snap = _get_live_sheet_snapshot(force=True)
            resp_out = dict(snap.get("toby") or {})
            resp_out.update({
                "ok": ok,
                "status": canonical,
                "message": f"Updated {company} to {canonical}!" if ok else "Sheet update failed",
                "snapshot": snap,
            })
            self._send_json(200 if ok else 502, resp_out)
            return

        if self.path.startswith("/api/toby/restore"):
            body = self._read_json_body() or {}
            row_num = int(body.get("row") or 0)
            company = str(body.get("company") or "").strip()
            if not row_num:
                self._send_json(400, {"ok": False, "error": "Missing row number"})
                return
            ok = _restore_sheet_row(row_num)
            snap = _get_live_sheet_snapshot(force=True)
            resp_out = dict(snap.get("toby") or {})
            resp_out.update({"ok": ok, "message": f"Restored {company} to To Apply!" if ok else "Sheet update failed", "snapshot": snap})
            self._send_json(200 if ok else 502, resp_out)
            return

        if self.path.startswith("/api/toby/mark-applied"):
            body = self._read_json_body() or {}
            row_num = int(body.get("row") or 0)
            company = str(body.get("company") or "").strip()
            if not row_num:
                self._send_json(400, {"ok": False, "error": "Missing row number"})
                return
            ok = _mark_sheet_row_applied(row_num)
            snap = _get_live_sheet_snapshot(force=True)
            toby_info = snap.get("toby") or {}
            try:
                emit_toby_state(
                    state="celebrating",
                    thought_bubble=f"Checked off {company} in your Live Sheet! {toby_info.get('count', 0)} unticked left.",
                    metrics={
                        "queue_count": int(toby_info.get("count", 0)),
                        "submitted_total": int(toby_info.get("applied_count", 0)),
                    },
                    queue_preview=(toby_info.get("jobs") or [])[:25],
                    log_entry=f"Marked Row {row_num} ({company}) Applied via Loft/Extension",
                )
            except Exception:
                pass
            resp_out = dict(toby_info)
            resp_out.update({"ok": ok, "message": f"Marked {company} as Applied!" if ok else "Sheet update failed", "snapshot": snap})
            self._send_json(200 if ok else 502, resp_out)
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
    print(f"Cozy Agent Loft listening on http://{args.host}:{args.port} | engine={engine} | rss={_get_process_rss_mb()}MB | missing_env={missing}", flush=True)
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Cozy Agent Loft server.")


if __name__ == "__main__":
    main()
