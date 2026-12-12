"""
Toby — Application Copilot CLI & Sheet Queue Manager (Agent #2, Desk #2).

Mirrors Lauren's Google Sheets & Drive access and powers Toby's human-in-the-loop
application-filling workflow:
  - queue:        List unticked ("To Apply") jobs from Lauren's Live Google Sheet
                  (via --sheet-json, Service Account, or local tracker CSV fallback).
  - prepare:      Stage a role's tailored 1-page Resume PDF & Cover Letter PDF into
                  toby/staging/<slug>/ and emit Toby's live "filling" 3D telemetry.
  - mark-applied: Mark a role Applied in tracker/applications.csv + emit Sheet batch
                  update (or update Live Sheet directly via Service Account).
  - status:       Update Toby's live 3D Loft animation & thought bubble at Desk #2.
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import re
import shutil
import sys
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
TOBY_DIR = ROOT_DIR / "toby"
STAGING_DIR = TOBY_DIR / "staging"
OUTPUT_DIR = ROOT_DIR / "output"
TRACKER_CSV = ROOT_DIR / "tracker" / "applications.csv"

if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from ats_sources import normalize_url  # noqa: E402
from telemetry import emit_toby_state, load_agents_state  # noqa: E402

DEFAULT_TRACKER_SHEET_ID = os.environ.get("TRACKER_SHEET_ID", "1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg")
HYPERLINK_RE = re.compile(r'=HYPERLINK\("([^"]+)"', re.IGNORECASE)
DRIVE_ID_RE = re.compile(r"/file/d/([A-Za-z0-9_-]+)")


def safe_slug(text: str, max_len: int = 36) -> str:
    s = re.sub(r"[^A-Za-z0-9]+", "_", (text or "").strip()).strip("_")
    return (s or "role")[:max_len]


def _extract_url(cell: Any) -> str:
    s = str(cell or "").strip()
    if not s:
        return ""
    m = HYPERLINK_RE.search(s)
    if m:
        return m.group(1)
    if s.startswith("http://") or s.startswith("https://"):
        return s
    return ""


def _parse_sheet_rows_with_stats(raw_values: list[list[Any]]) -> tuple[list[dict[str, Any]], int, int]:
    """Parse Applications!A2:P1000 rows into (unticked_queue, applied_count, total_count)."""
    queue: list[dict[str, Any]] = []
    applied_count = 0
    total_count = 0
    for idx, row in enumerate(raw_values, start=2):
        if len(row) < 5:
            continue
        applied_raw = str(row[0] if len(row) > 0 else "").strip().upper()
        status = str(row[1] if len(row) > 1 else "").strip()
        date_found = str(row[2] if len(row) > 2 else "").strip()
        company = str(row[3] if len(row) > 3 else "").strip()
        title = str(row[4] if len(row) > 4 else "").strip()
        if not company and not title:
            continue

        total_count += 1
        st_low = status.lower()
        is_skipped = st_low in (
            "skipped",
            "skip",
            "not interested",
            "passed",
            "pass",
            "archived",
            "closed",
        )
        if is_skipped:
            continue

        is_applied = applied_raw in ("TRUE", "YES", "1", "CHECKED") or st_low in (
            "applied",
            "assessment",
            "interview",
            "offer",
            "rejected",
            "withdrawn",
        )
        if is_applied:
            applied_count += 1
            continue

        apply_url = _extract_url(row[15] if len(row) > 15 else "") or _extract_url(row[5] if len(row) > 5 else "")
        resume_url = _extract_url(row[6] if len(row) > 6 else "")
        cl_url = _extract_url(row[7] if len(row) > 7 else "")
        match_score = row[8] if len(row) > 8 else ""
        tier = str(row[9] if len(row) > 9 else "Strong Fit").strip()
        ats_pct = str(row[10] if len(row) > 10 else "").strip()
        track = str(row[11] if len(row) > 11 else "").strip()
        location = str(row[12] if len(row) > 12 else "").strip()

        queue.append({
            "row": idx,
            "date_found": date_found,
            "company": company,
            "title": title,
            "url": apply_url,
            "resume_url": resume_url,
            "cover_letter_url": cl_url,
            "match_score": match_score,
            "tier": tier,
            "ats_match_pct": ats_pct,
            "track": track,
            "location": location,
            "status": status or "To Apply",
        })
    return queue, applied_count, total_count


def _load_queue_from_service_account_with_stats() -> tuple[list[dict[str, Any]], int, int] | None:
    """Zero-leak REST Sheets reader (avoids googleapiclient.discovery.build RAM leak on Render Free Tier)."""
    sa_raw = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON", "").strip()
    if not sa_raw:
        return None
    try:
        from google.auth.transport.requests import Request as GoogleAuthRequest
        from google.oauth2 import service_account

        sa_info = json.loads(sa_raw)
        creds = service_account.Credentials.from_service_account_info(
            sa_info,
            scopes=["https://www.googleapis.com/auth/spreadsheets.readonly"],
        )
        creds.refresh(GoogleAuthRequest())
        token = str(creds.token or "")
        if not token:
            return None
        url = (
            f"https://sheets.googleapis.com/v4/spreadsheets/{DEFAULT_TRACKER_SHEET_ID}/values/"
            + urllib.parse.quote("Applications!A2:P2000", safe="!:")
            + "?valueRenderOption=FORMULA"
        )
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        return _parse_sheet_rows_with_stats(payload.get("values", []))
    except Exception:
        return None


def _load_queue_from_local_fallback() -> list[dict[str, Any]]:
    """Fallback when offline/local without --sheet-json: read tracker/applications.csv + agents.json."""
    items: list[dict[str, Any]] = []
    if TRACKER_CSV.exists():
        with TRACKER_CSV.open("r", encoding="utf-8", newline="") as f:
            reader = csv.DictReader(f)
            for idx, r in enumerate(reader, start=2):
                status = (r.get("status") or "To Apply").strip()
                if status.lower() not in ("", "to apply", "discovered", "new"):
                    continue
                items.append({
                    "row": idx,
                    "date_found": r.get("date_found", ""),
                    "company": r.get("company", ""),
                    "title": r.get("title", ""),
                    "url": r.get("apply_url") or r.get("url") or "",
                    "resume_url": r.get("resume_drive_url", ""),
                    "cover_letter_url": r.get("cover_letter_drive_url", ""),
                    "match_score": r.get("match_score", ""),
                    "tier": r.get("tier", "Strong Fit"),
                    "ats_match_pct": r.get("ats_match_pct", ""),
                    "track": r.get("track", ""),
                    "location": r.get("location", ""),
                    "status": status or "To Apply",
                })
    if not items:
        state = load_agents_state()
        for idx, j in enumerate(state.get("agents", {}).get("lauren", {}).get("recent_jobs", []), start=2):
            items.append({
                "row": idx,
                "date_found": state.get("agents", {}).get("lauren", {}).get("last_run_date", ""),
                "company": j.get("company", ""),
                "title": j.get("title", ""),
                "url": j.get("url", ""),
                "resume_url": j.get("resume_drive_url", ""),
                "cover_letter_url": j.get("cover_letter_drive_url", ""),
                "match_score": j.get("match_score", ""),
                "tier": j.get("tier", "Strong Fit"),
                "ats_match_pct": f"{j['ats_match_pct']}%" if j.get("ats_match_pct") else "",
                "track": j.get("track", ""),
                "location": j.get("location", ""),
                "status": "To Apply",
            })
    return items


def load_apply_queue_with_stats(sheet_json_path: str | None = None) -> tuple[str, list[dict[str, Any]], int, int]:
    """Return (source, unticked_jobs, applied_count, total_count)."""
    if sheet_json_path and Path(sheet_json_path).exists():
        raw = json.loads(Path(sheet_json_path).read_text(encoding="utf-8-sig"))
        rows = raw.get("values", raw) if isinstance(raw, dict) else raw
        if isinstance(rows, list):
            q, applied_c, total_c = _parse_sheet_rows_with_stats(rows)
            return ("sheet_json", q, applied_c, total_c)

    sa_res = _load_queue_from_service_account_with_stats()
    if sa_res is not None:
        q, applied_c, total_c = sa_res
        return ("google_sheets_api", q, applied_c, total_c)

    fallback = _load_queue_from_local_fallback()
    return ("local_tracker", fallback, 0, len(fallback))


def load_apply_queue(sheet_json_path: str | None = None) -> tuple[str, list[dict[str, Any]]]:
    source, jobs, _, _ = load_apply_queue_with_stats(sheet_json_path)
    return (source, jobs)


def _find_local_pdfs(company: str, title: str, url: str) -> tuple[Path | None, Path | None]:
    """Search output/*/daily_jobs.json for matching locally rendered tailored PDFs."""
    norm_target = normalize_url(url)
    if not OUTPUT_DIR.exists():
        return (None, None)

    for daily_file in sorted(OUTPUT_DIR.glob("*/daily_jobs.json"), reverse=True):
        try:
            jobs = json.loads(daily_file.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(jobs, list):
            continue
        for j in jobs:
            same_url = norm_target and normalize_url(j.get("url", "")) == norm_target
            same_name = (
                (j.get("company") or "").strip().lower() == company.strip().lower()
                and (j.get("title") or "").strip().lower() == title.strip().lower()
            )
            if same_url or same_name:
                rp = Path(j["resume_pdf"]) if j.get("resume_pdf") else None
                cp = Path(j["cover_letter_pdf"]) if j.get("cover_letter_pdf") else None
                return (rp if rp and rp.exists() else None, cp if cp and cp.exists() else None)
    return (None, None)


def _download_direct_pdf(url: str, dest: Path) -> bool:
    if not url or "drive.google.com" in url:
        return False
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Toby-JobAgent/1.0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = resp.read()
        if data[:4] == b"%PDF":
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
            return True
    except Exception:
        pass
    return False


def _drive_id_from_url(url: str) -> str:
    m = DRIVE_ID_RE.search(url or "")
    return m.group(1) if m else ""


def cmd_queue(args: argparse.Namespace) -> None:
    source, queue = load_apply_queue(args.sheet_json)
    emit_toby_state(
        state="idle",
        thought_bubble=(
            f"Found {len(queue)} unticked roles in Lauren's sheet. Ready whenever you want me to start!"
            if queue
            else "Lauren's sheet is all caught up — zero unticked roles left!"
        ),
        progress=1.0,
        metrics={"queue_count": len(queue)},
        queue_preview=queue[:15],
        log_entry=f"Loaded {len(queue)} unticked roles ({source})",
    )
    print(json.dumps({"source": source, "count": len(queue), "jobs": queue[: args.limit]}, indent=2, ensure_ascii=False))


def cmd_prepare(args: argparse.Namespace) -> None:
    source, queue = load_apply_queue(args.sheet_json)
    target: dict[str, Any] | None = None
    if args.row:
        for item in queue:
            if int(item["row"]) == int(args.row):
                target = item
                break
    elif args.company:
        needle = args.company.strip().lower()
        for item in queue:
            if needle in item["company"].lower() or needle in item["title"].lower():
                target = item
                break
    elif queue:
        target = queue[0]

    if not target:
        print(json.dumps({"ok": False, "error": "Matching unticked role not found in queue."}, indent=2))
        sys.exit(1)

    slug = f"{safe_slug(target['company'], 22)}_{safe_slug(target['title'], 32)}"
    stage_dir = STAGING_DIR / slug
    stage_dir.mkdir(parents=True, exist_ok=True)

    local_res, local_cl = _find_local_pdfs(target["company"], target["title"], target["url"])
    staged_res = stage_dir / f"Nitin_Jeremiah_Vedanand_Resume_{safe_slug(target['company'], 18)}.pdf"
    staged_cl = stage_dir / f"Nitin_Jeremiah_Vedanand_Cover_Letter_{safe_slug(target['company'], 18)}.pdf"

    res_ready = False
    cl_ready = False
    if local_res:
        shutil.copy2(local_res, staged_res)
        res_ready = True
    elif _download_direct_pdf(target.get("resume_url", ""), staged_res):
        res_ready = True

    if local_cl:
        shutil.copy2(local_cl, staged_cl)
        cl_ready = True
    elif _download_direct_pdf(target.get("cover_letter_url", ""), staged_cl):
        cl_ready = True

    # Fallback to base resume if role-specific PDF lives only in Drive (provide Drive ID so skill can download via gdrive)
    emit_toby_state(
        state="filling",
        thought_bubble=f"Opening {target['company']} — {target['title']} and prepping your files...",
        progress=0.35,
        current_job=f"{target['company']} — {target['title']}",
        metrics={"queue_count": len(queue)},
        log_entry=f"Prepping application: {target['company']} — {target['title']}",
    )

    out = {
        "ok": True,
        "source": source,
        "job": target,
        "staging_dir": str(stage_dir.resolve()),
        "resume_pdf": str(staged_res.resolve()) if res_ready else "",
        "cover_letter_pdf": str(staged_cl.resolve()) if cl_ready else "",
        "resume_drive_id": _drive_id_from_url(target.get("resume_url", "")),
        "cover_letter_drive_id": _drive_id_from_url(target.get("cover_letter_url", "")),
        "base_resume_fallback": str((ROOT_DIR / "profile" / "Nitin_Jeremiah_Vedanand_Resume.pdf").resolve()),
    }
    print(json.dumps(out, indent=2, ensure_ascii=False))


def cmd_mark_applied(args: argparse.Namespace) -> None:
    today = dt.date.today().isoformat()
    norm_url = normalize_url(args.url or "")

    # 1. Update local tracker/applications.csv if present
    csv_updated = False
    if TRACKER_CSV.exists() and (norm_url or args.company):
        rows: list[dict[str, str]] = []
        with TRACKER_CSV.open("r", encoding="utf-8", newline="") as f:
            reader = csv.DictReader(f)
            fieldnames = list(reader.fieldnames or [])
            for r in reader:
                row_url = r.get("apply_url") or r.get("url") or ""
                if (norm_url and normalize_url(row_url) == norm_url) or (
                    args.company
                    and r.get("company", "").strip().lower() == args.company.strip().lower()
                    and (not args.title or r.get("title", "").strip().lower() == args.title.strip().lower())
                ):
                    r["status"] = "Applied"
                    if "date_applied" in r:
                        r["date_applied"] = today
                    elif "last_updated" in r:
                        r["last_updated"] = today
                    note = f"Applied via Toby ({today})"
                    r["notes"] = f"{r.get('notes', '').strip()} | {note}".strip(" |")
                    csv_updated = True
                rows.append(r)
        if csv_updated and fieldnames:
            with TRACKER_CSV.open("w", encoding="utf-8", newline="") as f:
                writer = csv.DictWriter(f, fieldnames=fieldnames)
                writer.writeheader()
                writer.writerows(rows)

    # 2. Build Google Sheets batch payload (for bare `gsheets mutate batch`)
    batch_payload = {
        "valueInputOption": "USER_ENTERED",
        "data": [
            {
                "range": f"Applications!A{args.row}:B{args.row}",
                "values": [[True, "Applied"]],
            },
            {
                "range": f"Applications!O{args.row}",
                "values": [[f"Applied via Toby on {today}"]],
            },
        ],
    }
    if args.out_batch:
        p = Path(args.out_batch)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(batch_payload, indent=2), encoding="utf-8")

    # 3. Also update Live Sheet directly if Service Account is configured (zero-leak REST)
    sa_updated = False
    sa_raw = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON", "").strip()
    if sa_raw and args.row:
        try:
            from google.auth.transport.requests import Request as GoogleAuthRequest
            from google.oauth2 import service_account

            sa_info = json.loads(sa_raw)
            creds = service_account.Credentials.from_service_account_info(
                sa_info,
                scopes=["https://www.googleapis.com/auth/spreadsheets"],
            )
            creds.refresh(GoogleAuthRequest())
            token = str(creds.token or "")
            if token:
                url = f"https://sheets.googleapis.com/v4/spreadsheets/{DEFAULT_TRACKER_SHEET_ID}/values:batchUpdate"
                req = urllib.request.Request(
                    url,
                    data=json.dumps(batch_payload).encode("utf-8"),
                    headers={
                        "Authorization": f"Bearer {token}",
                        "Content-Type": "application/json",
                    },
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=15) as resp:
                    resp.read()
                sa_updated = True
        except Exception:
            pass

    # 4. Update Toby telemetry
    st = load_agents_state()
    prev_metrics = st.get("agents", {}).get("toby", {}).get("metrics", {})
    submitted_total = int(prev_metrics.get("submitted_total", 0)) + 1
    queue_count = max(0, int(prev_metrics.get("queue_count", 1)) - 1)
    label = f"{args.company} — {args.title}".strip(" —") or f"Row {args.row}"
    emit_toby_state(
        state="celebrating",
        thought_bubble=f"Checked off {label} in your sheet! Ready for the next one.",
        progress=1.0,
        current_job="",
        metrics={
            "submitted_total": submitted_total,
            "queue_count": queue_count,
            "waiting_on_you": 0,
        },
        log_entry=f"Marked Applied: {label}",
    )

    print(json.dumps({
        "ok": True,
        "row": args.row,
        "csv_updated": csv_updated,
        "sheet_updated_via_sa": sa_updated,
        "out_batch": args.out_batch or "",
    }, indent=2))


def cmd_status(args: argparse.Namespace) -> None:
    metrics: dict[str, Any] = {}
    if args.waiting is not None:
        metrics["waiting_on_you"] = args.waiting
    if args.prepped is not None:
        metrics["prepped_today"] = args.prepped
    emit_toby_state(
        state=args.state,
        thought_bubble=args.bubble,
        progress=args.progress,
        current_job=args.job,
        metrics=metrics or None,
        log_entry=args.log or args.bubble,
    )
    print(json.dumps({"ok": True, "state": args.state, "bubble": args.bubble}))


def main() -> None:
    parser = argparse.ArgumentParser(description="Toby — Application Copilot CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_q = sub.add_parser("queue", help="List unticked ('To Apply') jobs from Lauren's Live Sheet")
    p_q.add_argument("--sheet-json", default="", help="Optional JSON output from `gsheets readonly read`")
    p_q.add_argument("--limit", type=int, default=20)
    p_q.set_defaults(func=cmd_queue)

    p_p = sub.add_parser("prepare", help="Stage tailored PDFs for a target role")
    p_p.add_argument("--sheet-json", default="", help="Optional JSON output from `gsheets readonly read`")
    p_p.add_argument("--row", type=int, default=0, help="Google Sheet row number")
    p_p.add_argument("--company", default="", help="Company or role substring match")
    p_p.set_defaults(func=cmd_prepare)

    p_m = sub.add_parser("mark-applied", help="Mark a submitted application as Applied")
    p_m.add_argument("--row", type=int, required=True, help="Google Sheet row number")
    p_m.add_argument("--url", default="")
    p_m.add_argument("--company", default="")
    p_m.add_argument("--title", default="")
    p_m.add_argument("--out-batch", default="", help="Write gsheets mutate batch JSON file")
    p_m.set_defaults(func=cmd_mark_applied)

    p_s = sub.add_parser("status", help="Emit live Desk #2 3D Loft telemetry for Toby")
    p_s.add_argument("--state", required=True, choices=["idle", "filling", "waiting_user", "celebrating"])
    p_s.add_argument("--bubble", required=True)
    p_s.add_argument("--progress", type=float, default=0.5)
    p_s.add_argument("--job", default=None)
    p_s.add_argument("--waiting", type=int, default=None)
    p_s.add_argument("--prepped", type=int, default=None)
    p_s.add_argument("--log", default="")
    p_s.set_defaults(func=cmd_status)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
