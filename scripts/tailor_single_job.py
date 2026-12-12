"""
Single-Job On-Demand Tailor Worker (`1-Click Tailor This Page`).

Runs in a short-lived isolated Python subprocess spawned by `POST /api/lauren/tailor-single`
so WeasyPrint + Gemini memory is 100% reclaimed when finished (Render 512 MB Free Tier safe!).

Reads JSON payload from stdin:
  {
    "url": "https://...",
    "page_title": "...",
    "company": "...",
    "title": "...",
    "location": "...",
    "jd_text": "..."
  }

Outputs a single marker line to stdout:
  __TAILOR_RESULT_JSON__:{...}
"""

from __future__ import annotations

import base64
import concurrent.futures
import datetime as dt
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    ZoneInfo = None  # type: ignore

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from ats_audit import audit_ats_match, load_candidate_bank  # noqa: E402
from ats_sources import (  # noqa: E402
    CHRISTIAN_ORG_REGEX,
    NC_LOCAL_REGEX,
    _extract_smart_jd_snippet,
    is_grad_or_early_career,
    is_senior_edge_title,
    normalize_url,
)
from jobagent import OUTPUT_DIR, build_short_doc_stem, render_single_bundle  # noqa: E402
from lauren_cloud import (  # noqa: E402
    DEFAULT_GEMINI_MODEL,
    DEFAULT_TRACKER_SHEET_ID,
    FAST_GEMINI_MODEL,
    _company_cache_key,
    _extract_json_block,
    _get_cached_company_research,
    _get_genai_client,
    _load_company_research_cache,
    _load_profile_context,
    _research_company,
    _save_company_research_cache,
    _tailor_one_job,
    _thinking_level_for,
    _upload_pdfs_to_github_branch,
)

RESULT_MARKER = "__TAILOR_RESULT_JSON__:"


def _today_et() -> tuple[str, str]:
    now = dt.datetime.now(ZoneInfo("America/New_York")) if ZoneInfo else dt.datetime.now()
    return now.strftime("%Y-%m-%d"), now.strftime("%B %d, %Y").replace(" 0", " ")


def _fetch_url_metadata(url: str) -> dict[str, str]:
    """Fetch a public job URL and extract JSON-LD JobPosting / title / clean text when JD wasn't scraped in-browser."""
    if not url or not url.startswith(("http://", "https://")):
        return {}
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    }
    try:
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=14) as resp:
            raw = resp.read(600_000).decode("utf-8", errors="ignore")
    except Exception:
        return {}

    out: dict[str, str] = {}
    tm = re.search(r"<title[^>]*>(.*?)</title>", raw, re.I | re.S)
    if tm:
        out["page_title"] = html.unescape(re.sub(r"\s+", " ", tm.group(1))).strip()

    # Check JSON-LD JobPosting structured data (Greenhouse, Lever, Ashby, LinkedIn, Workday, church sites)
    for m in re.finditer(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', raw, re.I | re.S):
        try:
            blob = json.loads(m.group(1).strip())
            items = blob if isinstance(blob, list) else (blob.get("@graph") if isinstance(blob, dict) and "@graph" in blob else [blob])
            for it in items or []:
                if isinstance(it, dict) and str(it.get("@type") or "").lower() == "jobposting":
                    if it.get("title"):
                        out["title"] = html.unescape(str(it["title"])).strip()
                    org = it.get("hiringOrganization")
                    if isinstance(org, dict) and org.get("name"):
                        out["company"] = html.unescape(str(org["name"])).strip()
                    loc = it.get("jobLocation")
                    if isinstance(loc, list) and loc:
                        loc = loc[0]
                    if isinstance(loc, dict):
                        addr = loc.get("address")
                        if isinstance(addr, dict):
                            parts = [addr.get("addressLocality"), addr.get("addressRegion")]
                            loc_str = ", ".join(str(p).strip() for p in parts if p)
                            if loc_str:
                                out["location"] = loc_str
                    if it.get("description"):
                        desc_clean = html.unescape(re.sub(r"<[^>]+>", " ", str(it["description"])))
                        out["jd_text"] = re.sub(r"\s+", " ", desc_clean).strip()
                    break
        except Exception:
            continue

    if len(out.get("jd_text") or "") < 200:
        body = re.sub(r"<(head|style|script|nav|footer|svg|noscript)[^>]*>.*?</\1>", " ", raw, flags=re.I | re.S)
        body = html.unescape(re.sub(r"<[^>]+>", " ", body))
        body = re.sub(r"\s+", " ", body).strip()
        out["jd_text"] = body[:12000]
    return out


def _extract_job_profile_with_gemini(
    client,
    url: str,
    page_title: str,
    company_hint: str,
    title_hint: str,
    location_hint: str,
    jd_text: str,
) -> dict[str, Any]:
    """Quick 1-shot structured metadata + fit scorer for any arbitrary job page."""
    prompt = f"""
Extract clean job metadata and score fit for Nitin Jeremiah Vedanand (NC State MEM graduating May 2027, 3.9 GPA, CSPO, ~4 yrs SWE/Agile/Program/Analytics exp; #1 priority Faith-Based/Christian orgs, #2 May 2027 New Grad/APM/Associate/LDP, #3 Mid-level).

URL: {url}
Page Title: {page_title}
Company Hint: {company_hint}
Title Hint: {title_hint}
Location Hint: {location_hint}
Job Description:
{jd_text[:3500]}

Return ONLY a valid JSON object:
{{
  "company": "Clean official company name (no 'Careers' or 'Jobs' suffix)",
  "title": "Clean exact job title",
  "location": "City, ST or Remote - US",
  "track": "One of: Product Management, Program & Project Management, Business Analytics & Strategy, Supply Chain & Operations Management, Engineering Management",
  "match_score": 8.9,
  "tier": "Bullseye Fit or Strong Fit or Smart Stretch",
  "h1b_note": "Short realistic sponsorship / eligibility note from JD",
  "fit_reason": "1 concise sentence why Nitin fits",
  "is_christian_org": false
}}
"""
    try:
        inter = client.interactions.create(
            model=FAST_GEMINI_MODEL,
            input=prompt,
            generation_config={"thinking_level": _thinking_level_for(FAST_GEMINI_MODEL, prefer_minimal=True)},
            store=False,
        )
        data = _extract_json_block(inter.output_text)
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    return {}


def _get_sheets_bearer_token() -> str:
    sa_raw = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON", "").strip()
    if not sa_raw:
        return ""
    from google.auth.transport.requests import Request as GoogleAuthRequest
    from google.oauth2 import service_account

    creds = service_account.Credentials.from_service_account_info(
        json.loads(sa_raw),
        scopes=["https://www.googleapis.com/auth/spreadsheets"],
    )
    creds.refresh(GoogleAuthRequest())
    return str(creds.token or "")


def _upsert_single_row_google_sheet(job: dict[str, Any], date_str: str) -> tuple[int, bool, str]:
    """
    Zero-leak REST upsert into `Applications`:
      - If normalized URL already exists -> update Resume (G), Cover Letter (H), ATS % (K) in place.
      - Else -> append at last_filled_row + 1!
    Returns (row_num, already_existed, note).
    """
    try:
        token = _get_sheets_bearer_token()
        if not token:
            return (0, False, "GOOGLE_SERVICE_ACCOUNT_JSON not configured")
    except Exception as exc:
        return (0, False, f"Sheets auth error: {str(exc)[:100]}")

    sheet_id = DEFAULT_TRACKER_SHEET_ID
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

    try:
        read_url = (
            f"https://sheets.googleapis.com/v4/spreadsheets/{sheet_id}/values/"
            + urllib.parse.quote("Applications!A2:P2000", safe="!:")
            + "?valueRenderOption=FORMULA"
        )
        req = urllib.request.Request(read_url, headers={"Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            existing_rows = json.loads(resp.read().decode("utf-8")).get("values", [])
    except Exception as exc:
        return (0, False, f"Sheets read error: {str(exc)[:100]}")

    def _hl(url_s: str, label: str) -> str:
        if not url_s:
            return ""
        return f'=HYPERLINK("{url_s.replace(chr(34), chr(34)*2)}", "{label}")'

    target_url = (job.get("url") or "").strip()
    norm_target = normalize_url(target_url)
    matched_row = 0
    last_filled_row = 1

    for idx, r in enumerate(existing_rows, start=2):
        has_data = (len(r) > 3 and str(r[3]).strip()) or (len(r) > 15 and str(r[15]).strip())
        if has_data:
            last_filled_row = idx
        row_u = str(r[15]).strip() if len(r) > 15 else ""
        if norm_target and row_u and normalize_url(row_u) == norm_target:
            matched_row = idx

    ats_str = f"{job['ats_match_pct']}%" if job.get("ats_match_pct") is not None else ""
    res_hl = _hl(job.get("resume_drive_url") or "", "Resume PDF")
    cl_hl = _hl(job.get("cover_letter_drive_url") or "", "Cover Letter PDF")

    if matched_row > 0:
        # Update Resume (G), Cover Letter (H), Fit (I), Tier (J), ATS % (K) without touching Status/Applied
        upd_range = f"Applications!G{matched_row}:K{matched_row}"
        upd_url = (
            f"https://sheets.googleapis.com/v4/spreadsheets/{sheet_id}/values/"
            + urllib.parse.quote(upd_range, safe="!:")
            + "?valueInputOption=USER_ENTERED"
        )
        body = json.dumps({
            "values": [[res_hl, cl_hl, float(job.get("match_score", 8.8)), job.get("tier", "Strong Fit"), ats_str]]
        }).encode("utf-8")
        try:
            req = urllib.request.Request(upd_url, data=body, headers=headers, method="PUT")
            with urllib.request.urlopen(req, timeout=15) as resp:
                resp.read()
            return (matched_row, True, "updated_existing_row")
        except Exception as exc:
            return (matched_row, True, f"Sheets update warning: {str(exc)[:100]}")

    next_row = last_filled_row + 1
    new_row = [[
        False,
        "To Apply",
        date_str,
        job.get("company", ""),
        job.get("title", ""),
        _hl(target_url, "Apply ->"),
        res_hl,
        cl_hl,
        float(job.get("match_score", 8.8)),
        job.get("tier", "Strong Fit"),
        ats_str,
        job.get("track", "Product Management"),
        job.get("location", "United States"),
        job.get("h1b_note", "Verify sponsorship in JD"),
        "",
        target_url,
    ]]
    upd_range = f"Applications!A{next_row}:P{next_row}"
    upd_url = (
        f"https://sheets.googleapis.com/v4/spreadsheets/{sheet_id}/values/"
        + urllib.parse.quote(upd_range, safe="!:")
        + "?valueInputOption=USER_ENTERED"
    )
    try:
        req = urllib.request.Request(upd_url, data=json.dumps({"values": new_row}).encode("utf-8"), headers=headers, method="PUT")
        with urllib.request.urlopen(req, timeout=15) as resp:
            resp.read()
        return (next_row, False, "appended_new_row")
    except Exception as exc:
        return (0, False, f"Sheets append error: {str(exc)[:100]}")


def run_tailor_single(payload: dict[str, Any]) -> dict[str, Any]:
    t0 = time.time()
    url = str(payload.get("url") or "").strip()
    page_title = str(payload.get("page_title") or "").strip()
    company_hint = str(payload.get("company") or "").strip()
    title_hint = str(payload.get("title") or "").strip()
    location_hint = str(payload.get("location") or "").strip()
    jd_raw = str(payload.get("jd_text") or "").strip()
    custom_instructions = str(payload.get("custom_instructions") or "").strip()[:900]

    # If JD wasn't scraped in-browser (e.g. user pasted a bare URL in the Loft), fetch it live!
    if len(jd_raw) < 220 and url:
        fetched = _fetch_url_metadata(url)
        if not page_title:
            page_title = fetched.get("page_title") or ""
        if not company_hint:
            company_hint = fetched.get("company") or ""
        if not title_hint:
            title_hint = fetched.get("title") or ""
        if not location_hint:
            location_hint = fetched.get("location") or ""
        if len(fetched.get("jd_text") or "") > len(jd_raw):
            jd_raw = fetched["jd_text"]

    jd_text = _extract_smart_jd_snippet(jd_raw, max_len=5500)
    if len(jd_text) < 40 and not title_hint and not page_title:
        return {
            "ok": False,
            "error": "Could not read a job description from this page. Open the job posting page (or paste the JD text) and try again.",
        }

    client = _get_genai_client()
    ctx = _load_profile_context()
    bank = load_candidate_bank(ROOT_DIR)
    date_str, date_human = _today_et()

    # Step 1: Extract clean metadata + fit score AND research company in parallel (~3s total!)
    research_cache, cache_sha = _load_company_research_cache()
    comp_probe = company_hint or page_title.split("|")[0].split("-")[0].strip()[:40] or ""
    cached_res = _get_cached_company_research(research_cache, comp_probe) if comp_probe else ""

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        meta_fut = pool.submit(
            _extract_job_profile_with_gemini,
            client, url, page_title, company_hint, title_hint, location_hint, jd_text,
        )
        res_fut = (
            pool.submit(
                _research_company,
                client,
                comp_probe or "the company",
                [title_hint or page_title[:60] or "Product Manager"],
            )
            if (not cached_res and (company_hint or page_title))
            else None
        )
        meta = meta_fut.result() or {}
        company_research = cached_res or (res_fut.result() if res_fut else "")
        if not cached_res and company_research and len(company_research) >= 60:
            c_final = str(meta.get("company") or comp_probe).strip()
            ckey = _company_cache_key(c_final)
            if ckey:
                research_cache[ckey] = {"company": c_final, "summary": company_research, "updated_at": date_str}
                _save_company_research_cache(research_cache, cache_sha)

    company = str(meta.get("company") or company_hint or "Company").strip()
    title = str(meta.get("title") or title_hint or page_title.split("|")[0].strip() or "Role").strip()
    location = str(meta.get("location") or location_hint or "United States").strip()
    track = str(meta.get("track") or "Product Management").strip()
    is_faith = bool(
        meta.get("is_christian_org")
        or CHRISTIAN_ORG_REGEX.search(company)
        or CHRISTIAN_ORG_REGEX.search(title)
        or CHRISTIAN_ORG_REGEX.search(jd_text[:1000])
    )
    is_nc = bool(NC_LOCAL_REGEX.search(location) or NC_LOCAL_REGEX.search(jd_text[:500]))
    is_grad = is_grad_or_early_career(title, jd_text)
    is_senior = is_senior_edge_title(title)

    try:
        match_score = round(min(10.0, max(6.5, float(meta.get("match_score") or 8.8))), 1)
    except Exception:
        match_score = 8.8
    if is_faith:
        match_score = round(min(10.0, max(9.2, match_score + 0.8)), 1)
        tier = "Bullseye Fit"
    else:
        tier = str(meta.get("tier") or ("Bullseye Fit" if is_grad else ("Smart Stretch" if is_senior else "Strong Fit"))).strip()

    # If company_research used a rough hint different from extracted company, keep it if non-empty
    if not company_research:
        company_research = f"{company} is hiring for {title}."

    job: dict[str, Any] = {
        "company": company,
        "title": title,
        "location": location,
        "url": url,
        "track": track,
        "match_score": match_score,
        "tier": tier,
        "h1b_note": str(meta.get("h1b_note") or "Not restricted in JD").strip(),
        "fit_reason": str(meta.get("fit_reason") or "").strip(),
        "is_christian_org": is_faith,
        "nc_local": is_nc,
        "is_grad_role": is_grad,
        "is_senior_role": is_senior,
        "description_snippet": jd_text or f"{title} at {company} ({location}).",
    }

    # Step 2: Tailor 100%-ATS Resume + Plain-English Human Cover Letter!
    tailored = _tailor_one_job(
        client,
        job,
        company_research,
        ctx,
        date_human,
        include_dm=False,
        custom_instructions=custom_instructions,
    )
    spec = dict(tailored["spec"])
    doc_stem = build_short_doc_stem(company, title)
    spec["doc_stem"] = doc_stem

    # Step 3: Render 1-page Resume & Cover Letter PDFs via WeasyPrint
    job_dir = OUTPUT_DIR / date_str / f"custom_{doc_stem}_{int(time.time()) % 10000}"
    job_dir.mkdir(parents=True, exist_ok=True)
    (job_dir / "spec.json").write_text(json.dumps(spec, indent=2, ensure_ascii=False), encoding="utf-8")
    rendered = render_single_bundle(spec, job_dir, bank)

    res_pdf_path = Path(rendered["resume_pdf"])
    cl_pdf_path = Path(rendered["cover_letter_pdf"])
    ats_audit = rendered.get("ats_audit") or audit_ats_match(jd_text, spec["resume"], bank)
    job["resume_pdf"] = str(res_pdf_path)
    job["cover_letter_pdf"] = str(cl_pdf_path)
    job["ats_match_pct"] = ats_audit.get("ats_match_pct", 95)

    # Step 4: Upload permanently to GitHub `pdfs` branch (fallback to Render HTTPS `/pdfs/...`)
    public_base = os.environ.get("PUBLIC_LOFT_URL", "https://jobagent-inj9.onrender.com").rstrip("/")
    if os.environ.get("GITHUB_TOKEN", "").strip():
        _upload_pdfs_to_github_branch(date_str, [job])
    for key, url_key in (("resume_pdf", "resume_drive_url"), ("cover_letter_pdf", "cover_letter_drive_url")):
        if not job.get(url_key) and job.get(key) and Path(job[key]).exists():
            rel = Path(job[key]).resolve().relative_to(OUTPUT_DIR.resolve()).as_posix()
            job[url_key] = f"{public_base}/pdfs/{urllib.parse.quote(rel, safe='/')}"

    # Step 5: Upsert directly into Live Google Sheet (`Applications`)
    row_num, already_existed, sheet_note = _upsert_single_row_google_sheet(job, date_str)

    # Step 6: Include instant base64 PDFs + clean Cover Letter body text so Toby Extension attaches & answers "Why <Company>?" immediately!
    res_b64 = base64.b64encode(res_pdf_path.read_bytes()).decode("ascii") if res_pdf_path.exists() else ""
    cl_b64 = base64.b64encode(cl_pdf_path.read_bytes()).decode("ascii") if cl_pdf_path.exists() else ""
    cl_paras = [str(p).strip() for p in ((spec.get("cover_letter") or {}).get("paragraphs") or []) if str(p).strip()]
    cl_body_text = "\n\n".join(cl_paras)[:3200]

    return {
        "ok": True,
        "elapsed_sec": round(time.time() - t0, 1),
        "already_existed": already_existed,
        "sheet_note": sheet_note,
        "job": {
            "row": row_num,
            "date_found": date_str,
            "status": "To Apply",
            "bucket": "to_apply",
            "applied": False,
            "company": company,
            "title": title,
            "location": location,
            "url": url,
            "resume_url": job.get("resume_drive_url") or "",
            "cover_letter_url": job.get("cover_letter_drive_url") or "",
            "resume_drive_url": job.get("resume_drive_url") or "",
            "cover_letter_drive_url": job.get("cover_letter_drive_url") or "",
            "match_score": match_score,
            "tier": tier,
            "ats_match_pct": job["ats_match_pct"],
            "track": track,
            "h1b_note": job["h1b_note"],
            "is_christian_org": is_faith,
            "nc_local": is_nc,
        },
        "resume_name": res_pdf_path.name,
        "cover_letter_name": cl_pdf_path.name,
        "resume_b64": res_b64,
        "cover_letter_b64": cl_b64,
        "cover_letter_text": cl_body_text,
        "ats_matched_keywords": (ats_audit.get("matched_keywords") or [])[:16],
        "ats_missing_truthful": ats_audit.get("missing_truthful_keywords") or [],
    }


def main() -> None:
    try:
        raw_in = sys.stdin.read()
        payload = json.loads(raw_in) if raw_in.strip() else {}
        res = run_tailor_single(payload)
    except Exception as exc:
        res = {"ok": False, "error": str(exc)[:300]}
    print(f"\n{RESULT_MARKER}{json.dumps(res, ensure_ascii=False)}", flush=True)


if __name__ == "__main__":
    main()
