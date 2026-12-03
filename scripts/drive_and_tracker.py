"""
Google Drive uploader (via gdrive CLI), Application Tracker CSV manager,
Gmail interview/reply auto-sync (via gmail CLI), and GitHub auto-sync helper.
"""

from __future__ import annotations

import concurrent.futures
import csv
import datetime as dt
import json
import re
import subprocess
from pathlib import Path
from typing import Any

TRACKER_COLUMNS = [
    "date_found",
    "company",
    "title",
    "track",
    "tier",
    "match_score",
    "ats_match_pct",
    "location",
    "h1b_note",
    "status",
    "date_applied",
    "apply_url",
    "resume_drive_url",
    "cover_letter_drive_url",
    "last_email_date",
    "last_email_subject",
    "notes",
]


def _run_cli(cmd: list[str], timeout: int = 60, cwd: Path | None = None) -> subprocess.CompletedProcess:
    # On Windows, gdrive / gmail shims may be .cmd; shell=False finds executables on PATH,
    # fallback to shell=True via cmd if FileNotFoundError.
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, cwd=str(cwd) if cwd else None)
    except FileNotFoundError:
        return subprocess.run(
            ["cmd", "/c"] + cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            cwd=str(cwd) if cwd else None,
        )


def _extract_drive_id(output: str) -> str:
    txt = (output or "").strip()
    if not txt:
        return ""
    try:
        parsed = json.loads(txt)
        if isinstance(parsed, dict) and parsed.get("id"):
            return str(parsed["id"])
        if isinstance(parsed, list) and parsed and isinstance(parsed[0], dict) and parsed[0].get("id"):
            return str(parsed[0]["id"])
    except Exception:
        pass
    m = re.search(r"ID:\s*([A-Za-z0-9_-]{10,})", txt)
    if m:
        return m.group(1)
    m2 = re.search(r'"id"\s*:\s*"([A-Za-z0-9_-]{10,})"', txt)
    if m2:
        return m2.group(1)
    return ""


def find_or_create_drive_folder(name: str, parent_id: str | None = None) -> str:
    search_cmd = ["gdrive", "readonly", "search", "--name-exact", name, "--type", "folder", "--json"]
    if parent_id:
        search_cmd.extend(["--parent-id", parent_id])
    proc = _run_cli(search_cmd, timeout=30)
    if proc.returncode == 0 and proc.stdout.strip():
        try:
            items = json.loads(proc.stdout)
            if isinstance(items, list):
                for item in items:
                    if not item.get("trashed") and item.get("id"):
                        return str(item["id"])
            elif isinstance(items, dict) and items.get("id"):
                return str(items["id"])
        except Exception:
            pass

    mk_cmd = ["gdrive", "mutate", "mkdir", name, "--json"]
    if parent_id:
        mk_cmd.extend(["--parent", parent_id])
    mk = _run_cli(mk_cmd, timeout=30)
    fid = _extract_drive_id(mk.stdout + "\n" + mk.stderr)
    if not fid:
        raise RuntimeError(f"Failed to create Google Drive folder '{name}': {mk.stdout} {mk.stderr}")
    return fid


def upload_file_to_drive(local_path: Path, parent_id: str) -> tuple[str, str]:
    """Upload or update a file in parent_id. Returns (file_id, view_url)."""
    # Check if exact filename already exists in this day folder so re-runs update in place cleanly
    srch = _run_cli(
        ["gdrive", "readonly", "search", "--name-exact", local_path.name, "--parent-id", parent_id, "--json"],
        timeout=25,
    )
    existing_id = ""
    if srch.returncode == 0 and srch.stdout.strip():
        try:
            items = json.loads(srch.stdout)
            if isinstance(items, list) and items and items[0].get("id"):
                existing_id = str(items[0]["id"])
        except Exception:
            pass

    if existing_id:
        upd = _run_cli(["gdrive", "mutate", "update", existing_id, str(local_path.resolve()), "--json"], timeout=60)
        if upd.returncode == 0:
            return existing_id, f"https://drive.google.com/file/d/{existing_id}/view"

    up = _run_cli(
        ["gdrive", "mutate", "upload", str(local_path.resolve()), "--parent", parent_id, "--json"],
        timeout=60,
    )
    fid = _extract_drive_id(up.stdout + "\n" + up.stderr)
    if not fid:
        raise RuntimeError(f"Drive upload failed for {local_path.name}: {up.stdout} {up.stderr}")
    return fid, f"https://drive.google.com/file/d/{fid}/view"


def upload_day_to_drive(date_str: str, jobs: list[dict[str, Any]], report_md: Path | None = None) -> dict[str, Any]:
    root_folder_id = find_or_create_drive_folder("JobAgent")
    day_folder_id = find_or_create_drive_folder(date_str, parent_id=root_folder_id)
    day_folder_url = f"https://drive.google.com/drive/folders/{day_folder_id}"

    upload_tasks: list[tuple[int, str, Path]] = []
    for idx, j in enumerate(jobs):
        for key in ("resume_pdf", "cover_letter_pdf"):
            p = j.get(key)
            if p and Path(p).exists():
                upload_tasks.append((idx, key, Path(p)))

    uploaded_count = 0
    errors: list[str] = []

    def _worker(task: tuple[int, str, Path]) -> tuple[int, str, str, str]:
        i, k, path = task
        _, url = upload_file_to_drive(path, day_folder_id)
        return i, k, path.name, url

    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(_worker, t) for t in upload_tasks]
        for fut in concurrent.futures.as_completed(futs):
            try:
                i, k, _, url = fut.result()
                url_key = "resume_drive_url" if k == "resume_pdf" else "cover_letter_drive_url"
                jobs[i][url_key] = url
                jobs[i]["drive_folder_url"] = day_folder_url
                uploaded_count += 1
            except Exception as exc:
                errors.append(str(exc))

    report_drive_url = ""
    if report_md and report_md.exists():
        try:
            _, report_drive_url = upload_file_to_drive(report_md, day_folder_id)
        except Exception as exc:
            errors.append(str(exc))

    return {
        "drive_root_id": root_folder_id,
        "drive_day_folder_id": day_folder_id,
        "drive_folder_url": day_folder_url,
        "report_drive_url": report_drive_url,
        "uploaded_pdfs": uploaded_count,
        "errors": errors,
    }


def load_tracker_rows(tracker_csv: Path) -> list[dict[str, str]]:
    if not tracker_csv.exists():
        return []
    with tracker_csv.open("r", encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def save_tracker_rows(tracker_csv: Path, rows: list[dict[str, str]]) -> None:
    tracker_csv.parent.mkdir(parents=True, exist_ok=True)
    with tracker_csv.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=TRACKER_COLUMNS, extrasaction="ignore")
        writer.writeheader()
        for r in rows:
            writer.writerow({col: r.get(col, "") for col in TRACKER_COLUMNS})


def upsert_tracker_jobs(tracker_csv: Path, jobs: list[dict[str, Any]], date_str: str) -> dict[str, int]:
    rows = load_tracker_rows(tracker_csv)
    by_url = {r.get("apply_url", "").strip(): idx for idx, r in enumerate(rows) if r.get("apply_url")}
    added = 0
    updated = 0
    for j in jobs:
        url = (j.get("url") or "").strip()
        if not url:
            continue
        if url in by_url:
            r = rows[by_url[url]]
            if j.get("resume_drive_url"):
                r["resume_drive_url"] = j["resume_drive_url"]
            if j.get("cover_letter_drive_url"):
                r["cover_letter_drive_url"] = j["cover_letter_drive_url"]
            if j.get("ats_match_pct") is not None:
                r["ats_match_pct"] = f"{j['ats_match_pct']}%"
            if j.get("tier"):
                r["tier"] = j["tier"]
            updated += 1
        else:
            rows.append({
                "date_found": date_str,
                "company": j.get("company", ""),
                "title": j.get("title", ""),
                "track": j.get("track", ""),
                "tier": j.get("tier", "Strong Fit"),
                "match_score": str(j.get("match_score", "")),
                "ats_match_pct": f"{j['ats_match_pct']}%" if j.get("ats_match_pct") is not None else "",
                "location": j.get("location", ""),
                "h1b_note": j.get("h1b_note", ""),
                "status": "To Apply",
                "date_applied": "",
                "apply_url": url,
                "resume_drive_url": j.get("resume_drive_url", ""),
                "cover_letter_drive_url": j.get("cover_letter_drive_url", ""),
                "last_email_date": "",
                "last_email_subject": "",
                "notes": j.get("fit_reason", ""),
            })
            by_url[url] = len(rows) - 1
            added += 1
    save_tracker_rows(tracker_csv, rows)
    return {"added": added, "updated": updated, "total": len(rows)}


def _classify_email_status(subject: str, snippet: str) -> str | None:
    text = f"{subject} {snippet}".lower()
    if any(k in text for k in ("offer letter", "pleased to offer", "job offer", "formal offer")):
        return "Offer"
    if any(k in text for k in ("interview", "schedule a call", "phone screen", "hiring manager chat", "meet with our team", "calendly", "availability to chat")):
        return "Interview"
    if any(k in text for k in ("assessment", "hackerrank", "codesignal", "take-home", "case study", "coding challenge")):
        return "Assessment"
    if any(k in text for k in ("not moving forward", "other candidates", "unfortunately", "decided not to proceed", "position has been filled", "regret to inform")):
        return "Rejected"
    if any(k in text for k in ("thank you for applying", "application received", "we received your application", "thanks for applying", "application for")):
        return "Applied"
    return None


def attach_drive_links_from_uploads(
    jobs: list[dict[str, Any]],
    day_folder_id: str,
    uploaded_map: dict[str, str],
) -> dict[str, Any]:
    """Attach Drive file URLs (from bare gdrive CLI uploads) to daily_jobs entries by filename."""
    day_url = f"https://drive.google.com/drive/folders/{day_folder_id}" if day_folder_id else ""
    linked = 0
    for j in jobs:
        if day_url:
            j["drive_folder_url"] = day_url
        for key, url_key in (("resume_pdf", "resume_drive_url"), ("cover_letter_pdf", "cover_letter_drive_url")):
            p = j.get(key)
            if not p:
                continue
            fname = Path(p).name
            fid = uploaded_map.get(fname)
            if fid:
                j[url_key] = f"https://drive.google.com/file/d/{fid}/view"
                linked += 1
    return {"drive_folder_url": day_url, "linked_pdfs": linked}


def sync_tracker_with_gmail(tracker_csv: Path, days: int = 30, gmail_json_path: Path | None = None) -> dict[str, Any]:
    """Scan recent Gmail messages (from file or CLI) to update application statuses in tracker/applications.csv."""
    rows = load_tracker_rows(tracker_csv)
    if not rows:
        return {"scanned_messages": 0, "updated_rows": 0, "status_counts": {}, "recent_events": [], "total_tracked": 0}

    messages: list[dict[str, Any]] = []
    if gmail_json_path and gmail_json_path.exists():
        raw_txt = gmail_json_path.read_text(encoding="utf-8-sig", errors="ignore").strip()
        if raw_txt:
            try:
                parsed = json.loads(raw_txt)
                if isinstance(parsed, list):
                    messages = parsed
                elif isinstance(parsed, dict):
                    messages = parsed.get("messages") or parsed.get("results") or []
            except Exception:
                # Fallback: parse plain-text gmail readonly search lines if not JSON
                for line in raw_txt.splitlines():
                    if line.strip():
                        messages.append({"subject": line.strip(), "from": "", "snippet": line.strip(), "date": ""})
    else:
        query = f"newer_than:{days}d (application OR interview OR recruiter OR assessment OR hiring OR candidate) -subject:JobAgent"
        proc = _run_cli(["gmail", "readonly", "search", query, "--max", "40", "--json"], timeout=35)
        if proc.returncode == 0 and proc.stdout.strip():
            try:
                parsed = json.loads(proc.stdout)
                if isinstance(parsed, list):
                    messages = parsed
                elif isinstance(parsed, dict):
                    messages = parsed.get("messages") or parsed.get("results") or []
            except Exception:
                pass

    status_rank = {"To Apply": 0, "Applied": 1, "Assessment": 2, "Interview": 3, "Offer": 4, "Rejected": 2}
    updated_count = 0
    recent_events: list[dict[str, str]] = []

    for msg in messages:
        subj = str(msg.get("subject") or msg.get("Subject") or "")
        frm = str(msg.get("from") or msg.get("From") or "")
        snip = str(msg.get("snippet") or msg.get("Snippet") or "")
        date_val = str(msg.get("date") or msg.get("Date") or "")
        hay = f"{frm} {subj} {snip}".lower()
        detected = _classify_email_status(subj, snip)
        if not detected:
            continue

        for r in rows:
            comp = (r.get("company") or "").strip().lower()
            if not comp or len(comp) < 3:
                continue
            if comp in hay:
                cur_rank = status_rank.get(r.get("status", "To Apply"), 0)
                new_rank = status_rank.get(detected, 0)
                if detected == "Rejected" or new_rank >= cur_rank:
                    if r.get("status") != detected or r.get("last_email_subject") != subj:
                        r["status"] = detected
                        r["last_email_date"] = date_val[:25]
                        r["last_email_subject"] = subj[:120]
                        if detected == "Applied" and not r.get("date_applied"):
                            r["date_applied"] = dt.date.today().isoformat()
                        updated_count += 1
                        recent_events.append({"company": r["company"], "status": detected, "subject": subj[:90]})

    if updated_count:
        save_tracker_rows(tracker_csv, rows)

    counts: dict[str, int] = {}
    for r in rows:
        st = r.get("status") or "To Apply"
        counts[st] = counts.get(st, 0) + 1

    return {
        "scanned_messages": len(messages),
        "updated_rows": updated_count,
        "status_counts": counts,
        "recent_events": recent_events[:10],
        "total_tracked": len(rows),
    }


def _hlink(url: str, label: str) -> str:
    if not url:
        return ""
    safe_u = url.replace('"', '""')
    safe_l = label.replace('"', '""')
    return f'=HYPERLINK("{safe_u}", "{safe_l}")'


def prepare_google_sheet_sync(
    tracker_csv: Path,
    sheet_read_json: Path | None,
    jobs: list[dict[str, Any]],
    date_str: str,
    out_batch_path: Path,
) -> dict[str, Any]:
    """
    Two-way sync between Google Sheets ('Applications' tab) and tracker/applications.csv.
      1. Pulls any manually ticked 'Applied?' checkboxes (Col A = TRUE) or manual Status edits
         from the Sheet back into tracker/applications.csv.
      2. Builds a minimal gsheets mutate batch JSON that:
         - Appends ONLY brand-new roles (deduped by Col P Apply URL) with FALSE checkboxes.
         - Updates ONLY Col A/B/O on existing rows when Gmail sync detected a newer status.
         Never overwrites user-ticked checkboxes.
    """
    existing_rows: list[list[Any]] = []
    if sheet_read_json and sheet_read_json.exists():
        raw_txt = sheet_read_json.read_text(encoding="utf-8-sig", errors="ignore").strip()
        if raw_txt:
            try:
                parsed = json.loads(raw_txt)
                if isinstance(parsed, list):
                    existing_rows = parsed
                elif isinstance(parsed, dict):
                    existing_rows = parsed.get("values") or parsed.get("rows") or parsed.get("data") or []
            except Exception:
                pass

    # Map existing sheet rows (row_num is 1-based; A2 is row 2)
    sheet_by_url: dict[str, dict[str, Any]] = {}
    for offset, r in enumerate(existing_rows):
        if not isinstance(r, list) or len(r) < 4:
            continue
        row_num = offset + 2
        applied_raw = str(r[0]).strip().upper() if len(r) > 0 else "FALSE"
        applied_bool = applied_raw in ("TRUE", "YES", "1", "✓")
        status_val = str(r[1]).strip() if len(r) > 1 else "To Apply"
        url_key = str(r[15]).strip() if len(r) > 15 else ""
        if url_key:
            sheet_by_url[url_key] = {
                "row_num": row_num,
                "applied": applied_bool,
                "status": status_val,
                "last_email": str(r[14]).strip() if len(r) > 14 else "",
            }

    # 1. Pull manual ticks from Sheet -> tracker/applications.csv
    csv_rows = load_tracker_rows(tracker_csv)
    csv_by_url = {r.get("apply_url", "").strip(): r for r in csv_rows if r.get("apply_url")}
    pulled_from_sheet = 0
    for url_key, info in sheet_by_url.items():
        cr = csv_by_url.get(url_key)
        if not cr:
            continue
        changed = False
        if info["applied"] and cr.get("status") in ("", "To Apply"):
            cr["status"] = "Applied"
            if not cr.get("date_applied"):
                cr["date_applied"] = date_str
            changed = True
        if info["status"] and info["status"] != "To Apply" and info["status"] != cr.get("status"):
            # Preserve manual status updates from Sheet unless Gmail found a higher-stage Interview/Offer
            if cr.get("status") not in ("Interview", "Offer"):
                cr["status"] = info["status"]
                changed = True
        if changed:
            pulled_from_sheet += 1
    if pulled_from_sheet:
        save_tracker_rows(tracker_csv, csv_rows)

    # 2. Build gsheets batch ops: append new jobs + patch Gmail-detected status updates
    batch_ops: list[dict[str, Any]] = []
    status_rank = {"To Apply": 0, "Applied": 1, "Assessment": 2, "Interview": 3, "Offer": 4, "Rejected": 2}
    gmail_patched = 0

    for url_key, info in sheet_by_url.items():
        cr = csv_by_url.get(url_key)
        if not cr:
            continue
        csv_status = cr.get("status") or "To Apply"
        csv_email = cr.get("last_email_subject") or ""
        rn = info["row_num"]
        if csv_status != info["status"] and (csv_status == "Rejected" or status_rank.get(csv_status, 0) > status_rank.get(info["status"], 0)):
            batch_ops.append({"op": "write", "range": f"Applications!B{rn}", "data": [[csv_status]]})
            if not info["applied"] and csv_status in ("Applied", "Assessment", "Interview", "Offer", "Rejected"):
                batch_ops.append({"op": "write", "range": f"Applications!A{rn}", "data": [[True]]})
            gmail_patched += 1
        if csv_email and csv_email != info["last_email"]:
            batch_ops.append({"op": "write", "range": f"Applications!O{rn}", "data": [[csv_email]]})

    new_rows: list[list[Any]] = []
    for j in sorted(jobs, key=lambda x: float(x.get("match_score", 0)), reverse=True):
        url = (j.get("url") or "").strip()
        if not url or url in sheet_by_url:
            continue
        res_url = j.get("resume_drive_url") or ""
        cl_url = j.get("cover_letter_drive_url") or ""
        ats = f"{j['ats_match_pct']}%" if j.get("ats_match_pct") is not None else ""
        new_rows.append([
            False,
            "To Apply",
            date_str,
            j.get("company", ""),
            j.get("title", ""),
            _hlink(url, "Apply ->"),
            _hlink(res_url, "Resume PDF") if res_url else "",
            _hlink(cl_url, "Cover Letter PDF") if cl_url else "",
            float(j.get("match_score", 0)),
            j.get("tier", "Strong Fit"),
            ats,
            j.get("track", ""),
            j.get("location", ""),
            j.get("h1b_note", ""),
            "",
            url,
        ])

    if new_rows:
        last_filled_row = 1
        for idx_r, r in enumerate(existing_rows, start=2):
            if isinstance(r, list) and ((len(r) > 3 and str(r[3]).strip()) or (len(r) > 15 and str(r[15]).strip())):
                last_filled_row = idx_r
        next_row = last_filled_row + 1
        batch_ops.append({"op": "write", "range": f"Applications!A{next_row}", "data": new_rows})

    out_batch_path.parent.mkdir(parents=True, exist_ok=True)
    out_batch_path.write_text(json.dumps(batch_ops, indent=2, ensure_ascii=False), encoding="utf-8")

    return {
        "existing_sheet_rows": len(sheet_by_url),
        "pulled_ticks_to_csv": pulled_from_sheet,
        "gmail_status_patches": gmail_patched,
        "new_rows_to_append": len(new_rows),
        "batch_ops_count": len(batch_ops),
        "batch_file": str(out_batch_path.resolve()),
    }


def git_sync_repo(root_dir: Path, message: str) -> dict[str, Any]:
    """Commit and push tracked JobAgent state (history, tracker, 3D office telemetry) to GitHub origin main."""
    add = _run_cli(
        ["git", "add", "history/seen_jobs.json", "tracker/applications.csv", "office/state/agents.json"],
        timeout=20,
        cwd=root_dir,
    )
    diff = _run_cli(["git", "diff", "--cached", "--name-only"], timeout=15, cwd=root_dir)
    changed = [line.strip() for line in (diff.stdout or "").splitlines() if line.strip()]
    if not changed:
        return {"pushed": False, "reason": "No tracked changes to commit"}

    commit = _run_cli(["git", "commit", "-m", message], timeout=25, cwd=root_dir)
    if commit.returncode != 0:
        return {"pushed": False, "reason": f"Commit failed: {commit.stdout} {commit.stderr}"}

    push = _run_cli(["git", "push", "origin", "main"], timeout=45, cwd=root_dir)
    return {
        "pushed": push.returncode == 0,
        "changed_files": changed,
        "output": (push.stdout + "\n" + push.stderr).strip(),
    }
