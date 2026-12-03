"""
JobAgent core utility CLI.

Subcommands:
  fetch-live    Query public ATS APIs (Greenhouse, Lever, Ashby) for roles posted in the last N hours.
  check-seen    Filter a JSON list of candidate jobs against history/seen_jobs.json.
  record-jobs   Record processed jobs into history/seen_jobs.json to prevent future duplicates.
  render-bundle Render a tailored 1-page ATS resume PDF and 1-page cover letter PDF from a JSON spec.
  package-day   Generate jobs_report.md, Gmail-ready email_digest.html, and a ZIP of all daily PDFs.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import html
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
HISTORY_FILE = ROOT_DIR / "history" / "seen_jobs.json"
OUTPUT_DIR = ROOT_DIR / "output"

USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) JobAgent/1.0"

# Curated high-signal US companies with public, zero-auth ATS JSON feeds
# covering Tech/AI, SaaS, FinTech, Supply Chain/Logistics, Industrial/Hardware, and Consumer.
GREENHOUSE_BOARDS = [
    "stripe", "databricks", "figma", "airbnb", "doordashusa", "instacart",
    "coinbase", "cloudflare", "chime", "gusto", "toast", "klaviyo",
    "discord", "reddit", "robinhood", "affirm", "faire", "samsara",
    "flexport", "verkada", "scaleai", "anthropic", "airtable", "brex",
    "duolingo", "hubspot", "lyft", "pinterest", "dropbox", "okta",
    "twilio", "datadog", "mongodb", "gitlab", "asana", "intercom",
    "rivian", "lucidmotors", "jobyaviation", "zipline", "motive",
    "project44", "coursera", "udemy", "block", "sofi", "mercury",
    "gong", "fivetran", "dbt", "retool", "webflow", "canva",
    "shipbob", "flockfreight", "procore", "symbotic", "wayfair", "chewy",
]

COMPANY_DISPLAY_NAMES = {
    "doordashusa": "DoorDash",
    "openai": "OpenAI",
    "scaleai": "Scale AI",
    "lucidmotors": "Lucid Motors",
    "jobyaviation": "Joby Aviation",
    "dbt": "dbt Labs",
    "flockfreight": "Flock Freight",
    "shipbob": "ShipBob",
    "project44": "project44",
    "docusign": "DocuSign",
    "smartsheet": "Smartsheet",
    "elevenlabs": "ElevenLabs",
    "healthedge": "HealthEdge",
}


def format_company(board: str) -> str:
    return COMPANY_DISPLAY_NAMES.get(board.lower(), board.replace("-", " ").title())

ASHBY_BOARDS = [
    "openai", "ramp", "notion", "linear", "vercel", "perplexity",
    "cohere", "harvey", "vanta", "deel", "benchling", "plaid",
    "cursor", "elevenlabs", "runway", "writer", "glean", "cognition",
    "watershed", "flex", "nominal", "hadrian", "fleet", "kodiak",
]

LEVER_BOARDS = [
    "palantir", "spotify", "netflix", "zoox", "nuro", "weride",
    "ro", "healthedge", "whoop", "peloton", "highspot", "outreach",
    "coupa", "smartsheet", "box", "docusign",
]

# Role inclusion keywords (case-insensitive substring / word-boundary matching)
ROLE_PATTERNS = [
    r"\bproduct\s+manager\b",
    r"\bassociate\s+product\s+manager\b",
    r"\btechnical\s+product\s+manager\b",
    r"\bai\s+product\s+manager\b",
    r"\bproduct\s+owner\b",
    r"\bproduct\s+operations\b",
    r"\bprogram\s+manager\b",
    r"\btechnical\s+program\s+manager\b",
    r"\bproject\s+manager\b",
    r"\btechnical\s+project\s+manager\b",
    r"\bdelivery\s+manager\b",
    r"\brelease\s+manager\b",
    r"\bbusiness\s+analyst\b",
    r"\bbusiness\s+analytics\b",
    r"\bproduct\s+analyst\b",
    r"\bstrategy\s*(?:&|and)\s*operations\b",
    r"\bbusiness\s+operations\b",
    r"\bbizops\b",
    r"\bsupply\s+chain\b",
    r"\boperations\s+manager\b",
    r"\boperations\s+program\b",
    r"\bproduct\s+lifecycle\b",
    r"\blogistics\s+manager\b",
    r"\bplanning\s+manager\b",
    r"\bchief\s+of\s+staff\b",
    r"\bengineering\s+manager\b",
    r"\bimplementation\s+manager\b",
    r"\bsolutions\s+manager\b",
    r"\bengagement\s+manager\b",
    r"\bleadership\s+development\s+program\b",
    r"\brotational\s+product\b",
    r"\bgtm\s+operations\b",
    r"\brevenue\s+operations\b",
]
ROLE_REGEX = re.compile("|".join(ROLE_PATTERNS), re.IGNORECASE)

EXCLUDE_TITLE_REGEX = re.compile(
    r"\b(vp|vice\s+president|svp|evp|chief\s+(?!of\s+staff)|director|head\s+of|principal|staff\s+product|distinguished|fellow|counsel|attorney|nurse|physician|recruiter|account\s+executive|sales\s+representative|sdr|bdr|store\s+manager|warehouse\s+associate|driver)\b",
    re.IGNORECASE,
)

CLEARANCE_REGEX = re.compile(
    r"(top\s+secret|ts/sci|active\s+security\s+clearance|secret\s+clearance\s+required|must\s+be\s+a\s+u\.?s\.?\s+citizen)",
    re.IGNORECASE,
)

US_LOCATION_HINT = re.compile(
    r"\b(united\s+states|usa|u\.s\.|us\b|remote\s*[-–—(]?\s*us|remote\s+us|new\s+york|nyc|san\s+francisco|seattle|austin|boston|chicago|raleigh|durham|atlanta|denver|los\s+angeles|san\s+jose|palo\s+alto|mountain\s+view|menlo\s+park|redmond|bellevue|dallas|houston|miami|washington,?\s*dc|charlotte|phoenix|minneapolis|detroit|pittsburgh|philadelphia|san\s+diego|portland|salt\s+lake|ca|ny|tx|wa|ma|il|nc|ga|co|va|md|nj|pa|fl|oh|mi|mn|az|or|ut|tn|in|wi|mo)\b",
    re.IGNORECASE,
)

NON_US_ONLY_HINT = re.compile(
    r"\b(india|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|chennai|united\s+kingdom|london|uk\b|ireland|dublin|germany|berlin|munich|france|paris|netherlands|amsterdam|spain|madrid|barcelona|canada|toronto|vancouver|montreal|australia|sydney|melbourne|singapore|japan|tokyo|brazil|sao\s+paulo|mexico|poland|warsaw|israel|tel\s+aviv|sweden|stockholm|switzerland|zurich|korea|seoul|philippines|manila|china|shanghai|beijing|emea|apac|latam|europe)\b",
    re.IGNORECASE,
)


def normalize_url(url: str) -> str:
    if not url:
        return ""
    parsed = urllib.parse.urlsplit(url.strip())
    qs = urllib.parse.parse_qsl(parsed.query, keep_blank_values=False)
    drop_prefixes = ("utm_", "gh_src", "lever-", "ashby_", "ref", "src", "source", "trk", "fbclid", "gclid")
    kept = [(k, v) for k, v in qs if not k.lower().startswith(drop_prefixes)]
    clean_query = urllib.parse.urlencode(sorted(kept))
    clean_path = parsed.path.rstrip("/") or "/"
    return urllib.parse.urlunsplit((parsed.scheme.lower() or "https", parsed.netloc.lower(), clean_path, clean_query, ""))


def strip_html(raw: str) -> str:
    if not raw:
        return ""
    text = html.unescape(raw)
    text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", text, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"<(br|p|div|li|tr|h[1-6])[^>]*>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n", text)
    return text.strip()


def is_us_location(loc: str) -> bool:
    if not loc:
        return False
    low = loc.lower().strip()
    if low == "remote":
        return True
    if US_LOCATION_HINT.search(loc):
        # Allow multi-location strings if US is explicitly present
        return True
    if NON_US_ONLY_HINT.search(loc):
        return False
    return False


def http_get_json(url: str, timeout: int = 12) -> Any:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def parse_iso_dt(value: str | None) -> dt.datetime | None:
    if not value:
        return None
    s = value.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        parsed = dt.datetime.fromisoformat(s)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=dt.timezone.utc)
        return parsed.astimezone(dt.timezone.utc)
    except Exception:
        return None


def fetch_greenhouse(board: str, cutoff: dt.datetime) -> list[dict[str, Any]]:
    url = f"https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true"
    try:
        data = http_get_json(url)
    except Exception:
        return []
    results = []
    for job in data.get("jobs", []):
        title = (job.get("title") or "").strip()
        if not ROLE_REGEX.search(title) or EXCLUDE_TITLE_REGEX.search(title):
            continue
        loc = (job.get("location") or {}).get("name") or ""
        if not is_us_location(loc):
            continue
        pub_dt = parse_iso_dt(job.get("first_published")) or parse_iso_dt(job.get("updated_at"))
        if not pub_dt or pub_dt < cutoff:
            continue
        desc = strip_html(job.get("content") or "")
        if CLEARANCE_REGEX.search(desc):
            continue
        results.append({
            "source": "greenhouse",
            "company": format_company(board),
            "board": board,
            "title": title,
            "location": loc,
            "url": job.get("absolute_url") or "",
            "published_at": pub_dt.isoformat(),
            "description_snippet": desc[:2400],
        })
    return results


def fetch_ashby(board: str, cutoff: dt.datetime) -> list[dict[str, Any]]:
    url = f"https://api.ashbyhq.com/posting-api/job-board/{board}"
    try:
        data = http_get_json(url)
    except Exception:
        return []
    results = []
    for job in data.get("jobs", []):
        if job.get("isListed") is False:
            continue
        title = (job.get("title") or "").strip()
        if not ROLE_REGEX.search(title) or EXCLUDE_TITLE_REGEX.search(title):
            continue
        loc = job.get("location") or ""
        secondary = [s.get("location", "") for s in (job.get("secondaryLocations") or []) if isinstance(s, dict)]
        full_loc = " | ".join([x for x in [loc] + secondary if x])
        if job.get("isRemote") and not full_loc:
            full_loc = "Remote (US)"
        if not is_us_location(full_loc):
            continue
        pub_dt = parse_iso_dt(job.get("publishedAt"))
        if not pub_dt or pub_dt < cutoff:
            continue
        desc = strip_html(job.get("descriptionHtml") or job.get("descriptionPlain") or "")
        if CLEARANCE_REGEX.search(desc):
            continue
        results.append({
            "source": "ashby",
            "company": format_company(board),
            "board": board,
            "title": title,
            "location": full_loc,
            "url": job.get("jobUrl") or job.get("applyUrl") or "",
            "published_at": pub_dt.isoformat(),
            "description_snippet": desc[:2400],
        })
    return results


def fetch_lever(board: str, cutoff: dt.datetime) -> list[dict[str, Any]]:
    url = f"https://api.lever.co/v0/postings/{board}?mode=json"
    try:
        data = http_get_json(url)
    except Exception:
        return []
    if not isinstance(data, list):
        return []
    results = []
    for job in data:
        title = (job.get("text") or "").strip()
        if not ROLE_REGEX.search(title) or EXCLUDE_TITLE_REGEX.search(title):
            continue
        cats = job.get("categories") or {}
        loc = cats.get("location") or ""
        if not is_us_location(loc):
            continue
        created_ms = job.get("createdAt")
        if not created_ms:
            continue
        pub_dt = dt.datetime.fromtimestamp(created_ms / 1000.0, tz=dt.timezone.utc)
        if pub_dt < cutoff:
            continue
        desc_parts = [job.get("descriptionPlain") or strip_html(job.get("description") or "")]
        for lst in job.get("lists") or []:
            desc_parts.append((lst.get("text") or "") + ": " + strip_html(lst.get("content") or ""))
        desc = "\n".join(p for p in desc_parts if p)
        if CLEARANCE_REGEX.search(desc):
            continue
        results.append({
            "source": "lever",
            "company": format_company(board),
            "board": board,
            "title": title,
            "location": loc,
            "url": job.get("hostedUrl") or job.get("applyUrl") or "",
            "published_at": pub_dt.isoformat(),
            "description_snippet": desc[:2400],
        })
    return results


def load_seen() -> dict[str, Any]:
    if not HISTORY_FILE.exists():
        return {"seen": {}}
    try:
        return json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {"seen": {}}


def save_seen(data: dict[str, Any]) -> None:
    HISTORY_FILE.parent.mkdir(parents=True, exist_ok=True)
    HISTORY_FILE.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def cmd_fetch_live(args: argparse.Namespace) -> None:
    now = dt.datetime.now(dt.timezone.utc)
    cutoff = now - dt.timedelta(hours=args.hours)
    seen_urls = set(load_seen().get("seen", {}).keys())

    tasks = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
        for b in sorted(set(GREENHOUSE_BOARDS)):
            tasks.append(pool.submit(fetch_greenhouse, b, cutoff))
        for b in sorted(set(ASHBY_BOARDS)):
            tasks.append(pool.submit(fetch_ashby, b, cutoff))
        for b in sorted(set(LEVER_BOARDS)):
            tasks.append(pool.submit(fetch_lever, b, cutoff))

        all_jobs: list[dict[str, Any]] = []
        for fut in concurrent.futures.as_completed(tasks):
            try:
                all_jobs.extend(fut.result())
            except Exception:
                pass

    deduped: list[dict[str, Any]] = []
    batch_seen: set[str] = set()
    for job in sorted(all_jobs, key=lambda j: j.get("published_at", ""), reverse=True):
        norm = normalize_url(job.get("url", ""))
        if not norm or norm in batch_seen:
            continue
        batch_seen.add(norm)
        job["normalized_url"] = norm
        job["already_seen"] = norm in seen_urls
        if args.only_new and job["already_seen"]:
            continue
        deduped.append(job)

    payload = {
        "fetched_at_utc": now.isoformat(),
        "window_hours": args.hours,
        "total_matched": len(deduped),
        "jobs": deduped,
    }
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"Wrote {len(deduped)} live ATS jobs (last {args.hours}h) to {out_path}")
    else:
        print(json.dumps(payload, indent=2, ensure_ascii=False))


def cmd_check_seen(args: argparse.Namespace) -> None:
    seen = load_seen().get("seen", {})
    raw = json.loads(Path(args.file).read_text(encoding="utf-8"))
    jobs = raw if isinstance(raw, list) else raw.get("jobs", [])
    new_jobs = []
    skipped = 0
    local_seen: set[str] = set()
    for j in jobs:
        norm = normalize_url(j.get("url", ""))
        if not norm or norm in seen or norm in local_seen:
            skipped += 1
            continue
        local_seen.add(norm)
        j["normalized_url"] = norm
        new_jobs.append(j)
    result = {"new_count": len(new_jobs), "skipped_count": skipped, "jobs": new_jobs}
    if args.out:
        Path(args.out).write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"Filtered jobs: {len(new_jobs)} new, {skipped} already seen -> {args.out}")
    else:
        print(json.dumps(result, indent=2, ensure_ascii=False))


def cmd_record_jobs(args: argparse.Namespace) -> None:
    store = load_seen()
    seen = store.setdefault("seen", {})
    raw = json.loads(Path(args.file).read_text(encoding="utf-8"))
    jobs = raw if isinstance(raw, list) else raw.get("jobs", [])
    today = dt.date.today().isoformat()
    added = 0
    for j in jobs:
        norm = normalize_url(j.get("url", ""))
        if not norm:
            continue
        if norm not in seen:
            added += 1
        seen[norm] = {
            "url": j.get("url", ""),
            "company": j.get("company", ""),
            "title": j.get("title", ""),
            "location": j.get("location", ""),
            "date_recorded": j.get("date_recorded") or today,
            "folder": j.get("folder", ""),
        }
    save_seen(store)
    print(f"Recorded {added} new job(s) into {HISTORY_FILE} (total tracked: {len(seen)})")


def find_headless_browser() -> str:
    candidates = [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]
    for c in candidates:
        if os.path.exists(c):
            return c
    raise FileNotFoundError("No Chromium/Edge browser found for PDF generation.")


def html_to_pdf(html_content: str, pdf_path: Path) -> None:
    browser = find_headless_browser()
    pdf_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_html = Path(tmpdir) / "doc.html"
        tmp_html.write_text(html_content, encoding="utf-8")
        file_url = tmp_html.resolve().as_uri()
        cmd = [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--run-all-compositor-stages-before-draw",
            "--no-pdf-header-footer",
            f"--print-to-pdf={str(pdf_path.resolve())}",
            file_url,
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
        if proc.returncode != 0 or not pdf_path.exists():
            # Fallback to legacy --headless flag if needed
            cmd[1] = "--headless"
            proc2 = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
            if proc2.returncode != 0 or not pdf_path.exists():
                raise RuntimeError(f"PDF render failed: {proc.stderr}\n{proc2.stderr}")


def esc(text: Any) -> str:
    return html.escape(str(text or ""), quote=True)


def render_bold_markup(text: str) -> str:
    """Escape HTML, then turn **bold** spans into <strong>...</strong>."""
    safe = esc(text)
    return re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", safe)


def count_pdf_pages(pdf_path: Path) -> int:
    try:
        data = pdf_path.read_bytes()
        # Chromium PDFs emit '/Type /Page\n' or '/Type /Page ' (distinct from '/Type /Pages')
        matches = re.findall(rb"/Type\s*/Page(?![a-zA-Z])", data)
        return max(1, len(matches))
    except Exception:
        return 1


def build_resume_html(res: dict[str, Any], font_pt: float = 9.4, line_h: float = 1.24, margin_v: float = 0.36) -> str:
    hdr = res.get("header") or {}
    name = hdr.get("name") or "Nitin Jeremiah Vedanand"
    contact_parts = [
        esc(hdr.get("location") or "Raleigh, NC"),
        esc(hdr.get("phone") or "984-382-9995"),
        f'<a href="mailto:{esc(hdr.get("email") or "nitinjvedanand@gmail.com")}">{esc(hdr.get("email") or "nitinjvedanand@gmail.com")}</a>',
        f'<a href="{esc(hdr.get("linkedin") or "https://www.linkedin.com/in/nitinjv/")}">linkedin.com/in/nitinjv</a>',
        f'<a href="{esc(hdr.get("portfolio") or "https://nitinjv18.github.io/pm-portfolio/")}">Portfolio</a>',
    ]
    if hdr.get("academic_email"):
        contact_parts.insert(3, f'<a href="mailto:{esc(hdr["academic_email"])}">{esc(hdr["academic_email"])}</a>')

    sections_html: list[str] = []

    if res.get("summary"):
        sections_html.append(
            f"""
            <section>
              <h2>Summary</h2>
              <p class="summary">{render_bold_markup(res['summary'])}</p>
            </section>
            """
        )

    if res.get("education"):
        rows = []
        for ed in res["education"]:
            coursework = f'<div class="subline"><strong>Coursework:</strong> {esc(ed["coursework"])}</div>' if ed.get("coursework") else ""
            rows.append(
                f"""
                <div class="entry">
                  <div class="row">
                    <div class="left"><strong>{esc(ed.get('school'))}</strong>{', ' + esc(ed.get('location')) if ed.get('location') else ''}</div>
                    <div class="right">{esc(ed.get('dates'))}</div>
                  </div>
                  <div class="subline">{esc(ed.get('degree'))}{', CGPA: ' + esc(ed.get('gpa')) if ed.get('gpa') else ''}</div>
                  {coursework}
                </div>
                """
            )
        sections_html.append(f'<section><h2>Education</h2>{"".join(rows)}</section>')

    if res.get("experience"):
        rows = []
        for exp in res["experience"]:
            bullets = "".join(f"<li>{render_bold_markup(b)}</li>" for b in (exp.get("bullets") or []))
            rows.append(
                f"""
                <div class="entry">
                  <div class="row">
                    <div class="left"><strong>{esc(exp.get('title'))}</strong>, {esc(exp.get('company'))}{', ' + esc(exp.get('location')) if exp.get('location') else ''}</div>
                    <div class="right">{esc(exp.get('dates'))}</div>
                  </div>
                  <ul>{bullets}</ul>
                </div>
                """
            )
        sections_html.append(f'<section><h2>Work Experience</h2>{"".join(rows)}</section>')

    if res.get("projects"):
        rows = []
        for proj in res["projects"]:
            link_html = f' <a class="proj-link" href="{esc(proj["url"])}">(Link)</a>' if proj.get("url") else ""
            sub = f' — <span class="muted">{esc(proj["subtitle"])}</span>' if proj.get("subtitle") else ""
            bullets = "".join(f"<li>{render_bold_markup(b)}</li>" for b in (proj.get("bullets") or []))
            rows.append(
                f"""
                <div class="entry">
                  <div class="row">
                    <div class="left"><strong>{esc(proj.get('name'))}</strong>{sub}{link_html}</div>
                    <div class="right">{esc(proj.get('dates') or '')}</div>
                  </div>
                  <ul>{bullets}</ul>
                </div>
                """
            )
        sections_html.append(f'<section><h2>Selected Projects &amp; Portfolio Case Studies</h2>{"".join(rows)}</section>')

    if res.get("certifications"):
        certs = "<br>".join(render_bold_markup(c) for c in res["certifications"])
        sections_html.append(f'<section><h2>Certifications</h2><div class="compact-lines">{certs}</div></section>')

    if res.get("leadership"):
        rows = []
        for lead in res["leadership"]:
            if isinstance(lead, str):
                rows.append(f'<div class="compact-lines">{render_bold_markup(lead)}</div>')
            else:
                bullets = "".join(f"<li>{render_bold_markup(b)}</li>" for b in (lead.get("bullets") or []))
                rows.append(
                    f"""
                    <div class="entry">
                      <div class="row">
                        <div class="left"><strong>{esc(lead.get('title'))}</strong>{', ' + esc(lead.get('org')) if lead.get('org') else ''}</div>
                        <div class="right">{esc(lead.get('dates') or '')}</div>
                      </div>
                      <ul>{bullets}</ul>
                    </div>
                    """
                )
        sections_html.append(f'<section><h2>Leadership</h2>{"".join(rows)}</section>')

    if res.get("skills"):
        skill_lines = []
        for grp in res["skills"]:
            if isinstance(grp, dict):
                skill_lines.append(f'<div><strong>{esc(grp.get("category"))}:</strong> {esc(grp.get("items"))}</div>')
            else:
                skill_lines.append(f"<div>{render_bold_markup(str(grp))}</div>")
        sections_html.append(f'<section><h2>Skills</h2><div class="compact-lines">{"".join(skill_lines)}</div></section>')

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{esc(name)} - Resume</title>
<style>
  @page {{
    size: letter;
    margin: {margin_v:.2f}in 0.45in {max(0.28, margin_v - 0.02):.2f}in 0.45in;
  }}
  * {{ box-sizing: border-box; }}
  body {{
    font-family: "Calibri", "Segoe UI", Arial, Helvetica, sans-serif;
    font-size: {font_pt:.2f}pt;
    line-height: {line_h:.2f};
    color: #111827;
    margin: 0;
    padding: 0;
  }}
  a {{
    color: #111827;
    text-decoration: none;
  }}
  a.proj-link {{
    color: #1d4ed8;
    text-decoration: underline;
    font-weight: 400;
  }}
  header {{
    margin-bottom: 4px;
  }}
  h1 {{
    font-size: 14.5pt;
    font-weight: 700;
    margin: 0 0 2px 0;
    letter-spacing: 0.1px;
    border-bottom: 1.2px solid #111827;
    padding-bottom: 2px;
  }}
  .contact {{
    font-size: 8.8pt;
    color: #1f2937;
    margin-top: 2px;
  }}
  section {{
    margin-top: 5.5px;
  }}
  h2 {{
    font-size: 9.8pt;
    font-weight: 700;
    margin: 0 0 3px 0;
    padding-bottom: 1px;
    border-bottom: 0.9px solid #111827;
    color: #0f172a;
  }}
  .entry {{
    margin-bottom: 3.5px;
  }}
  .row {{
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 10px;
  }}
  .left {{
    flex: 1 1 auto;
  }}
  .right {{
    flex: 0 0 auto;
    font-size: 8.9pt;
    color: #1f2937;
    white-space: nowrap;
  }}
  .subline {{
    font-size: 9pt;
    margin-top: 0.5px;
  }}
  .summary {{
    margin: 0 0 2px 0;
  }}
  .muted {{
    color: #374151;
    font-weight: 400;
  }}
  ul {{
    margin: 1.5px 0 2px 0;
    padding-left: 16px;
  }}
  li {{
    margin-bottom: 1.5px;
  }}
  .compact-lines {{
    font-size: 9pt;
    line-height: 1.26;
  }}
</style>
</head>
<body>
  <header>
    <h1>{esc(name)}</h1>
    <div class="contact">{" | ".join(contact_parts)}</div>
  </header>
  {"".join(sections_html)}
</body>
</html>
"""


def sanitize_no_dashes(text: str) -> str:
    """Enforce zero dashes (em dash, en dash, hyphen) in cover letter prose."""
    cleaned = str(text or "")
    cleaned = cleaned.replace("\u2014", ", ").replace("\u2013", " to ").replace(" - ", ", ")
    cleaned = cleaned.replace("-", " ")
    cleaned = re.sub(r"\s+,", ",", cleaned)
    cleaned = re.sub(r",\s*,", ",", cleaned)
    cleaned = re.sub(r"  +", " ", cleaned)
    return cleaned.strip()


def build_cover_letter_html(cl: dict[str, Any], font_pt: float = 10.6, line_h: float = 1.48, margin_v: float = 0.72) -> str:
    hdr = cl.get("header") or {}
    name = hdr.get("name") or "Nitin Jeremiah Vedanand"
    contact_line = " | ".join([
        esc(hdr.get("location") or "Raleigh, NC"),
        esc(hdr.get("phone") or "984-382-9995"),
        esc(hdr.get("email") or "nitinjvedanand@gmail.com"),
        "linkedin.com/in/nitinjv",
        "nitinjv18.github.io/pm-portfolio",
    ])
    today_str = cl.get("date") or dt.date.today().strftime("%B %d, %Y")
    company = cl.get("company") or ""
    role = cl.get("role") or ""
    greeting = sanitize_no_dashes(cl.get("greeting") or f"Hi {company} team,")
    paragraphs = [sanitize_no_dashes(p) for p in (cl.get("paragraphs") or [])]
    body_html = "".join(f"<p>{render_bold_markup(p)}</p>" for p in paragraphs)
    closing = sanitize_no_dashes(cl.get("closing") or "Best,")
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{esc(name)} - Cover Letter - {esc(company)}</title>
<style>
  @page {{
    size: letter;
    margin: {margin_v:.2f}in 0.8in;
  }}
  body {{
    font-family: "Calibri", "Segoe UI", Arial, Helvetica, sans-serif;
    font-size: {font_pt:.2f}pt;
    line-height: {line_h:.2f};
    color: #111827;
    margin: 0;
    padding: 0;
  }}
  header {{
    border-bottom: 1.4px solid #111827;
    padding-bottom: 8px;
    margin-bottom: 20px;
  }}
  h1 {{
    font-size: 17pt;
    font-weight: 700;
    margin: 0 0 3px 0;
    color: #0f172a;
  }}
  .contact {{
    font-size: 9.2pt;
    color: #374151;
  }}
  .meta {{
    margin-bottom: 18px;
    font-size: 10.2pt;
    color: #1f2937;
  }}
  .meta div {{
    margin-bottom: 2px;
  }}
  p {{
    margin: 0 0 12px 0;
    text-align: left;
  }}
  .signoff {{
    margin-top: 22px;
  }}
  .sig-name {{
    font-weight: 700;
    margin-top: 6px;
  }}
</style>
</head>
<body>
  <header>
    <h1>{esc(name)}</h1>
    <div class="contact">{contact_line}</div>
  </header>
  <div class="meta">
    <div>{esc(today_str)}</div>
    <div><strong>{esc(company)}</strong></div>
    <div>Re: {esc(role)}</div>
  </div>
  <p>{esc(greeting)}</p>
  {body_html}
  <div class="signoff">
    <div>{esc(closing)}</div>
    <div class="sig-name">{esc(name)}</div>
    <div style="font-size:9.3pt;color:#4b5563;">Master of Engineering Management Candidate, NC State | CSPO&reg;</div>
  </div>
</body>
</html>
"""


def safe_slug(text: str, max_len: int = 40) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "_", text or "").strip("_")
    return slug[:max_len] or "Role"


def render_one_spec(spec: dict[str, Any], out_dir: Path) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    company = spec.get("company") or "Company"
    role = spec.get("role") or spec.get("title") or "Role"
    slug = f"{safe_slug(company, 28)}_{safe_slug(role, 36)}"

    resume_pdf = out_dir / f"Nitin_Vedanand_Resume_{slug}.pdf"
    cl_pdf = out_dir / f"Nitin_Vedanand_CoverLetter_{slug}.pdf"

    resume_pages = 1
    for font_pt, line_h, margin_v in [(9.4, 1.24, 0.36), (8.9, 1.20, 0.32), (8.4, 1.16, 0.28), (8.0, 1.12, 0.25)]:
        html_to_pdf(build_resume_html(spec["resume"], font_pt, line_h, margin_v), resume_pdf)
        resume_pages = count_pdf_pages(resume_pdf)
        if resume_pages == 1:
            break

    cl_pages = 1
    for font_pt, line_h, margin_v in [(10.6, 1.48, 0.72), (10.1, 1.40, 0.62), (9.6, 1.32, 0.54)]:
        html_to_pdf(build_cover_letter_html(spec["cover_letter"], font_pt, line_h, margin_v), cl_pdf)
        cl_pages = count_pdf_pages(cl_pdf)
        if cl_pages == 1:
            break

    return {
        "company": company,
        "title": role,
        "track": spec.get("track") or "",
        "location": spec.get("location") or "",
        "url": spec.get("url") or "",
        "published_at": spec.get("published_at") or "Last 24h",
        "match_score": spec.get("match_score", 8.0),
        "h1b_note": spec.get("h1b_note") or "Not specified",
        "fit_reason": spec.get("fit_reason") or "",
        "projects_highlighted": spec.get("projects_highlighted") or [],
        "folder": str(out_dir.resolve()),
        "resume_pdf": str(resume_pdf.resolve()),
        "resume_pages": resume_pages,
        "cover_letter_pdf": str(cl_pdf.resolve()),
        "cover_letter_pages": cl_pages,
    }


def cmd_render_bundle(args: argparse.Namespace) -> None:
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    res = render_one_spec(spec, Path(args.out_dir))
    print(json.dumps(res, indent=2))


def cmd_render_batch(args: argparse.Namespace) -> None:
    date_str = args.date or dt.date.today().isoformat()
    day_dir = OUTPUT_DIR / date_str
    day_dir.mkdir(parents=True, exist_ok=True)
    raw = json.loads(Path(args.specs).read_text(encoding="utf-8"))
    specs = raw if isinstance(raw, list) else raw.get("jobs", [])

    def _worker(item: tuple[int, dict[str, Any]]) -> dict[str, Any]:
        idx, spec = item
        company = spec.get("company") or "Company"
        role = spec.get("role") or spec.get("title") or "Role"
        job_dir = day_dir / f"{idx:02d}_{safe_slug(company, 24)}_{safe_slug(role, 32)}"
        return render_one_spec(spec, job_dir)

    results: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for res in pool.map(_worker, enumerate(specs, 1)):
            results.append(res)

    out_jobs = day_dir / "daily_jobs.json"
    out_jobs.write_text(json.dumps({"date": date_str, "jobs": results}, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({
        "date": date_str,
        "rendered_jobs": len(results),
        "daily_jobs_json": str(out_jobs.resolve()),
        "all_single_page": all(r["resume_pages"] == 1 and r["cover_letter_pages"] == 1 for r in results),
    }, indent=2))


def cmd_package_day(args: argparse.Namespace) -> None:
    date_str = args.date or dt.date.today().isoformat()
    day_dir = OUTPUT_DIR / date_str
    day_dir.mkdir(parents=True, exist_ok=True)

    raw = json.loads(Path(args.jobs_json).read_text(encoding="utf-8"))
    jobs = raw if isinstance(raw, list) else raw.get("jobs", [])
    jobs.sort(key=lambda j: float(j.get("match_score", 0)), reverse=True)

    # 1. Create ZIP of all generated PDFs
    zip_path = day_dir / f"Nitin_JobAgent_{date_str}_Tailored_PDFs.zip"
    pdf_count = 0
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for idx, job in enumerate(jobs, 1):
            folder_name = f"{idx:02d}_{safe_slug(job.get('company', ''), 24)}_{safe_slug(job.get('title', ''), 32)}"
            for key in ("resume_pdf", "cover_letter_pdf"):
                p = job.get(key)
                if p and Path(p).exists():
                    zf.write(Path(p), arcname=f"{folder_name}/{Path(p).name}")
                    pdf_count += 1

    # 2. Write Markdown Report
    md_lines = [
        f"# Daily JobAgent Digest — {date_str}",
        "",
        f"**Total Newly Opened US Roles (Last 24 Hours):** {len(jobs)}  ",
        f"**Tailored PDFs Generated:** {pdf_count} ({zip_path.name})",
        "",
        "| # | Score | Company | Role | Track | Location | H-1B Note | Apply |",
        "|---|:---:|---|---|---|---|---|---|",
    ]
    for idx, j in enumerate(jobs, 1):
        md_lines.append(
            f"| {idx} | **{j.get('match_score', '-')}/10** | {j.get('company', '')} | {j.get('title', '')} | "
            f"{j.get('track', '')} | {j.get('location', '')} | {j.get('h1b_note', 'Not specified')} | "
            f"[Apply Link]({j.get('url', '')}) |"
        )
    md_lines.append("")
    md_lines.append("## Detailed Breakdown & Tailored Files")
    md_lines.append("")
    for idx, j in enumerate(jobs, 1):
        md_lines.append(f"### {idx}. {j.get('company', '')} — {j.get('title', '')} ({j.get('match_score', '-')}/10)")
        md_lines.append(f"- **Direct Apply Link:** {j.get('url', '')}")
        md_lines.append(f"- **Location:** {j.get('location', '')} | **Track:** {j.get('track', '')} | **Posted:** {j.get('published_at', 'Last 24h')}")
        md_lines.append(f"- **H-1B / Sponsorship:** {j.get('h1b_note', 'Not specified')}")
        md_lines.append(f"- **Why You Fit:** {j.get('fit_reason', '')}")
        md_lines.append(f"- **Portfolio Projects Highlighted:** {', '.join(j.get('projects_highlighted') or [])}")
        if j.get("resume_pdf"):
            md_lines.append(f"- **Tailored Resume PDF:** `{j['resume_pdf']}`")
        if j.get("cover_letter_pdf"):
            md_lines.append(f"- **Tailored Cover Letter PDF:** `{j['cover_letter_pdf']}`")
        md_lines.append("")

    report_md = day_dir / "jobs_report.md"
    report_md.write_text("\n".join(md_lines), encoding="utf-8")

    # 3. Write Gmail-ready HTML digest with inline CSS
    table_rows = []
    detail_cards = []
    for idx, j in enumerate(jobs, 1):
        score = j.get("match_score", "-")
        bg = "#ecfdf5" if isinstance(score, (int, float)) and score >= 8.5 else "#eff6ff"
        fg = "#065f46" if isinstance(score, (int, float)) and score >= 8.5 else "#1e40af"
        table_rows.append(
            f"""
            <tr>
              <td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;font-size:13px;color:#374151;">{idx}</td>
              <td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;text-align:center;">
                <span style="display:inline-block;padding:2px 8px;border-radius:12px;background:{bg};color:{fg};font-weight:700;font-size:12px;">{esc(score)}/10</span>
              </td>
              <td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;font-size:13px;font-weight:700;color:#111827;">{esc(j.get('company'))}</td>
              <td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;font-size:13px;color:#111827;">{esc(j.get('title'))}</td>
              <td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;font-size:12px;color:#4b5563;">{esc(j.get('track'))}</td>
              <td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;font-size:12px;color:#4b5563;">{esc(j.get('location'))}</td>
              <td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;text-align:center;">
                <a href="{esc(j.get('url'))}" style="display:inline-block;padding:5px 11px;background:#0f172a;color:#ffffff;text-decoration:none;border-radius:5px;font-size:12px;font-weight:600;">Apply</a>
              </td>
            </tr>
            """
        )
        res_name = Path(j["resume_pdf"]).name if j.get("resume_pdf") else "N/A"
        cl_name = Path(j["cover_letter_pdf"]).name if j.get("cover_letter_pdf") else "N/A"
        projs = ", ".join(j.get("projects_highlighted") or [])
        detail_cards.append(
            f"""
            <div style="border:1px solid #e5e7eb;border-radius:8px;padding:14px 16px;margin-bottom:12px;background:#ffffff;">
              <div style="font-size:15px;font-weight:700;color:#0f172a;margin-bottom:4px;">
                {idx}. {esc(j.get('company'))} — {esc(j.get('title'))}
                <span style="font-size:12px;font-weight:600;color:{fg};background:{bg};padding:2px 8px;border-radius:10px;margin-left:6px;">{esc(score)}/10</span>
              </div>
              <div style="font-size:12.5px;color:#4b5563;margin-bottom:8px;">
                <strong>Track:</strong> {esc(j.get('track'))} &nbsp;|&nbsp;
                <strong>Location:</strong> {esc(j.get('location'))} &nbsp;|&nbsp;
                <strong>H-1B:</strong> {esc(j.get('h1b_note', 'Not specified'))}
              </div>
              <div style="font-size:13px;color:#1f2937;margin-bottom:8px;line-height:1.45;">
                <strong>Why it fits:</strong> {esc(j.get('fit_reason'))}
              </div>
              <div style="font-size:12.5px;color:#374151;margin-bottom:8px;">
                <strong>Portfolio Highlighted:</strong> {esc(projs)}
              </div>
              <div style="font-size:12px;color:#4b5563;background:#f8fafc;padding:8px 10px;border-radius:5px;">
                <strong>Attached in ZIP:</strong> {esc(res_name)} &nbsp;&bull;&nbsp; {esc(cl_name)}<br>
                <strong>Direct Link:</strong> <a href="{esc(j.get('url'))}" style="color:#1d4ed8;">{esc(j.get('url'))}</a>
              </div>
            </div>
            """
        )

    email_html = f"""<!doctype html>
<html>
<body style="margin:0;padding:16px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#111827;">
  <div style="max-width:860px;margin:0 auto;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#0f172a;color:#ffffff;padding:20px 24px;">
      <div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#93c5fd;margin-bottom:4px;">Antigravity Daily JobAgent</div>
      <h1 style="margin:0;font-size:21px;font-weight:700;">{len(jobs)} New US Roles Opened in the Last 24 Hours ({esc(date_str)})</h1>
      <div style="font-size:13px;color:#cbd5e1;margin-top:6px;">
        Tailored 1-page ATS Resumes &amp; Cover Letters generated for every role ({pdf_count} PDFs attached in ZIP and saved in JobAgent/output/{esc(date_str)}/).
      </div>
    </div>
    <div style="padding:20px 24px;">
      <table style="width:100%;border-collapse:collapse;margin-bottom:22px;">
        <thead>
          <tr style="background:#f8fafc;text-align:left;">
            <th style="padding:9px 8px;border-bottom:2px solid #cbd5e1;font-size:12px;color:#334155;">#</th>
            <th style="padding:9px 8px;border-bottom:2px solid #cbd5e1;font-size:12px;color:#334155;text-align:center;">Fit</th>
            <th style="padding:9px 8px;border-bottom:2px solid #cbd5e1;font-size:12px;color:#334155;">Company</th>
            <th style="padding:9px 8px;border-bottom:2px solid #cbd5e1;font-size:12px;color:#334155;">Role</th>
            <th style="padding:9px 8px;border-bottom:2px solid #cbd5e1;font-size:12px;color:#334155;">Track</th>
            <th style="padding:9px 8px;border-bottom:2px solid #cbd5e1;font-size:12px;color:#334155;">Location</th>
            <th style="padding:9px 8px;border-bottom:2px solid #cbd5e1;font-size:12px;color:#334155;text-align:center;">Link</th>
          </tr>
        </thead>
        <tbody>
          {"".join(table_rows)}
        </tbody>
      </table>
      <h2 style="font-size:16px;color:#0f172a;margin:0 0 12px 0;border-bottom:1px solid #e5e7eb;padding-bottom:6px;">Role-by-Role Breakdown &amp; Tailored Applications</h2>
      {"".join(detail_cards)}
      <div style="font-size:12px;color:#6b7280;margin-top:18px;border-top:1px solid #e5e7eb;padding-top:12px;">
        Local folder: <code>c:/Users/nitin/OneDrive/Desktop/JobAgent/output/{esc(date_str)}/</code><br>
        Generated automatically by Antigravity Daily JobAgent for Nitin Jeremiah Vedanand.
      </div>
    </div>
  </div>
</body>
</html>
"""
    email_html_path = day_dir / "email_digest.html"
    email_html_path.write_text(email_html, encoding="utf-8")

    print(json.dumps({
        "date": date_str,
        "jobs_count": len(jobs),
        "pdf_count": pdf_count,
        "report_md": str(report_md.resolve()),
        "email_html": str(email_html_path.resolve()),
        "zip_path": str(zip_path.resolve()),
        "zip_size_kb": round(zip_path.stat().st_size / 1024, 1),
    }, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(description="JobAgent utility CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    p_fetch = sub.add_parser("fetch-live", help="Fetch live ATS jobs posted in the last N hours")
    p_fetch.add_argument("--hours", type=int, default=24)
    p_fetch.add_argument("--only-new", action="store_true")
    p_fetch.add_argument("--out", type=str, default="")
    p_fetch.set_defaults(func=cmd_fetch_live)

    p_seen = sub.add_parser("check-seen", help="Filter jobs against history/seen_jobs.json")
    p_seen.add_argument("--file", required=True)
    p_seen.add_argument("--out", default="")
    p_seen.set_defaults(func=cmd_check_seen)

    p_rec = sub.add_parser("record-jobs", help="Record processed jobs into history/seen_jobs.json")
    p_rec.add_argument("--file", required=True)
    p_rec.set_defaults(func=cmd_record_jobs)

    p_ren = sub.add_parser("render-bundle", help="Render resume + cover letter PDFs from JSON spec")
    p_ren.add_argument("--spec", required=True)
    p_ren.add_argument("--out-dir", required=True)
    p_ren.set_defaults(func=cmd_render_bundle)

    p_batch = sub.add_parser("render-batch", help="Render all daily resume + cover letter PDFs in parallel")
    p_batch.add_argument("--specs", required=True)
    p_batch.add_argument("--date", default="")
    p_batch.set_defaults(func=cmd_render_batch)

    p_pkg = sub.add_parser("package-day", help="Build daily report, HTML digest, and ZIP of PDFs")
    p_pkg.add_argument("--date", default="")
    p_pkg.add_argument("--jobs-json", required=True)
    p_pkg.set_defaults(func=cmd_package_day)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
