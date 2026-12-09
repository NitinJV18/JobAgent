"""
JobAgent v2.0 Unified Utility CLI.

Subcommands:
  fetch-live    Query Greenhouse, Ashby, Lever, Workday, SmartRecruiters, and SimplifyJobs
                for US roles opened in the last N hours with YoE & sponsorship auto-filtering.
  check-seen    Filter a JSON list of candidate jobs against history/seen_jobs.json.
  audit-ats     Run an ATS keyword match audit against a JD and tailored resume spec.
  render-bundle Render a tailored 1-page ATS resume PDF and 1-page dash-free cover letter PDF.
  render-batch  Render ALL tailored bundles in parallel (4x faster) + compute ATS match scores.
  upload-drive  Upload a day's tailored PDFs & report to Google Drive (/JobAgent/YYYY-MM-DD/).
  package-day   Build jobs_report.md, phone-friendly Gmail email_digest.html (with direct Drive
                PDF buttons + LinkedIn outreach + Pipeline Pulse), and a backup ZIP of all PDFs.
  record-jobs   Record processed jobs into history/seen_jobs.json and tracker/applications.csv.
  sync-tracker  Scan Gmail for application confirmations, interviews, assessments, and replies.
  git-sync      Commit & push updated history/seen_jobs.json and tracker/applications.csv to GitHub.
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
import zipfile
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from ats_audit import (  # noqa: E402
    audit_ats_match,
    build_linkedin_outreach_links,
    load_candidate_bank,
    sanitize_cover_letter_prose,
    sanitize_no_dashes,
    weave_missing_truthful_keywords,
)
from ats_sources import fetch_all_live_jobs, normalize_url  # noqa: E402
from drive_and_tracker import (  # noqa: E402
    attach_drive_links_from_uploads,
    git_sync_repo,
    load_tracker_rows,
    prepare_google_sheet_sync,
    sync_tracker_with_gmail,
    upload_day_to_drive,
    upsert_tracker_jobs,
)
from telemetry import emit_lauren_state  # noqa: E402

ROOT_DIR = SCRIPT_DIR.parent
HISTORY_FILE = ROOT_DIR / "history" / "seen_jobs.json"
TRACKER_CSV = ROOT_DIR / "tracker" / "applications.csv"
PROJECT_URLS_FILE = ROOT_DIR / "profile" / "project_urls.json"
OUTPUT_DIR = ROOT_DIR / "output"
TRACKER_SHEET_URL = "https://docs.google.com/spreadsheets/d/1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg/edit"


def _load_project_url_entries() -> list[dict[str, Any]]:
    if not PROJECT_URLS_FILE.exists():
        return []
    try:
        return json.loads(PROJECT_URLS_FILE.read_text(encoding="utf-8")).get("projects") or []
    except Exception:
        return []


def resolve_project_url(proj: dict[str, Any]) -> str:
    """Always resolve portfolio projects to their exact unique portfolio URL."""
    entries = _load_project_url_entries()
    pid = str(proj.get("id") or "").strip().lower()
    hay = f"{proj.get('name', '')} {proj.get('subtitle', '')} {proj.get('url', '')}".lower()

    for entry in entries:
        if pid and pid == str(entry.get("id", "")).lower():
            return str(entry["url"])
    for entry in entries:
        for kw in entry.get("match_keywords") or []:
            if kw.lower() in hay:
                return str(entry["url"])
    return str(proj.get("url") or "").strip()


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


def find_headless_browser() -> str:
    env_bin = os.environ.get("CHROMIUM_PATH", "").strip()
    candidates = [
        env_bin,
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/usr/bin/google-chrome",
        "/usr/bin/google-chrome-stable",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    ]
    for c in candidates:
        if c and os.path.exists(c):
            return c
    raise FileNotFoundError("No Chromium/Chrome/Edge browser found for PDF generation.")


def html_to_pdf(html_content: str, pdf_path: Path) -> None:
    pdf_path.parent.mkdir(parents=True, exist_ok=True)
    # Prefer lightweight WeasyPrint when installed (e.g. Render Linux Docker — uses ~35MB RAM vs Chromium's 250MB+)
    try:
        import weasyprint  # type: ignore

        weasyprint.HTML(string=html_content).write_pdf(str(pdf_path.resolve()))
        if pdf_path.exists() and pdf_path.stat().st_size > 0:
            return
    except ImportError:
        pass

    browser = find_headless_browser()
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_html = Path(tmpdir) / "doc.html"
        tmp_html.write_text(html_content, encoding="utf-8")
        file_url = tmp_html.resolve().as_uri()
        profile_dir = Path(tmpdir) / "chrome_prof"
        cmd = [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--disable-dev-shm-usage",
            f"--user-data-dir={str(profile_dir)}",
            "--run-all-compositor-stages-before-draw",
            "--no-pdf-header-footer",
            f"--print-to-pdf={str(pdf_path.resolve())}",
            file_url,
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
        if proc.returncode != 0 or not pdf_path.exists():
            cmd[1] = "--headless"
            proc2 = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
            if proc2.returncode != 0 or not pdf_path.exists():
                raise RuntimeError(f"PDF render failed: {proc.stderr}\n{proc2.stderr}")


def count_pdf_pages(pdf_path: Path) -> int:
    try:
        data = pdf_path.read_bytes()
        matches = re.findall(rb"/Type\s*/Page(?![a-zA-Z])", data)
        return max(1, len(matches))
    except Exception:
        return 1


def esc(text: Any) -> str:
    return html.escape(str(text or ""), quote=True)


def render_bold_markup(text: str) -> str:
    safe = esc(text)
    return re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", safe)


def safe_slug(text: str, max_len: int = 40) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "_", text or "").strip("_")
    return slug[:max_len] or "Role"


_CORP_NOISE_RE = re.compile(
    r"\b(?:inc\.?|incorporated|corp\.?|corporation|llc|l\.l\.c\.?|ltd\.?|limited|"
    r"co\.?|company|careers|holdings|usa|u\.s\.a\.?|foundation)\b",
    re.IGNORECASE,
)

_ROLE_SHORT_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\b(?:associate\s+product\s+manager|apm)\b", re.I), "APM"),
    (re.compile(r"\bai\s+product\s+manager\b", re.I), "AI_PM"),
    (re.compile(r"\btechnical\s+product\s+manager\b", re.I), "Tech_PM"),
    (re.compile(r"\bproduct\s+operations\b", re.I), "ProductOps"),
    (re.compile(r"\bproduct\s+owner\b", re.I), "ProductOwner"),
    (re.compile(r"\bproduct\s+analyst\b", re.I), "ProdAnalyst"),
    (re.compile(r"\bproduct\s+manager\b", re.I), "PM"),
    (re.compile(r"\btechnical\s+program\s+manager\b|\btpm\b", re.I), "TPM"),
    (re.compile(r"\bbusiness\s+operations\b|\bbizops\b", re.I), "BizOps"),
    (re.compile(r"\bstrategy\s*(?:&|and)\s*operations\b|\bstratops\b", re.I), "StratOps"),
    (re.compile(r"\b(?:associate|assoc\.?)\s+project\s+manager\b", re.I), "ProjMgr"),
    (re.compile(r"\bproject\s+manager\b", re.I), "ProjMgr"),
    (re.compile(r"\bprogram\s+manager\b", re.I), "ProgMgr"),
    (re.compile(r"\bsupply\s+chain\b", re.I), "SupplyChain"),
    (re.compile(r"\boperations\s+manager\b", re.I), "OpsMgr"),
    (re.compile(r"\bbusiness\s+analyst\b", re.I), "BizAnalyst"),
    (re.compile(r"\bcustomer\s+success\b", re.I), "CSM"),
    (re.compile(r"\bengineering\s+manager\b", re.I), "EngMgr"),
    (re.compile(r"\bchief\s+of\s+staff\b", re.I), "ChiefOfStaff"),
    (re.compile(r"\b(?:rotational|leadership\s+development|ldp)\b", re.I), "LDP"),
]


def _pascal_token(word: str) -> str:
    if not word:
        return ""
    # Preserve brand casing like OpenAI, DoorDash, PayPal, YouVersion, iOS
    if any(ch.isupper() for ch in word[1:]):
        return word
    return word[0].upper() + word[1:]


def shorten_company_slug(company: str, max_len: int = 18) -> str:
    raw = (company or "Company").strip()
    # If slash-separated brand/careers string (e.g. "Cable One/Sparklight Careers"), take primary brand
    if "/" in raw:
        raw = raw.split("/", 1)[0].strip()
    cleaned = _CORP_NOISE_RE.sub(" ", raw)
    words = re.findall(r"[A-Za-z0-9]+", cleaned)
    if not words:
        words = re.findall(r"[A-Za-z0-9]+", raw) or ["Company"]
    out = ""
    for w in words:
        tok = _pascal_token(w)
        if not out:
            out = tok[:max_len]
        elif len(out) + len(tok) <= max_len:
            out += tok
        else:
            break
    return out or "Company"


def shorten_role_slug(role: str, max_len: int = 14) -> str:
    raw = (role or "Role").strip()
    # Strip trailing parentheticals & dash-separated location/division clutter
    base = re.sub(r"\([^)]*\)", " ", raw)
    base = re.split(r"\s+[-–—]\s+", base, maxsplit=1)[0].strip()
    for pat, short_label in _ROLE_SHORT_PATTERNS:
        if pat.search(base) or pat.search(raw):
            return short_label
    # Clean whole-word fallback (never chop mid-word!)
    stop = {"the", "a", "an", "of", "for", "and", "in", "at", "to", "i", "ii", "iii", "jr", "sr"}
    words = [w for w in re.findall(r"[A-Za-z0-9]+", base) if w.lower() not in stop]
    if not words:
        words = re.findall(r"[A-Za-z0-9]+", raw) or ["Role"]
    out = ""
    for w in words[:3]:
        tok = _pascal_token(w)
        if not out:
            out = tok[:max_len]
        elif len(out) + len(tok) <= max_len:
            out += tok
        else:
            break
    return out or "Role"


def clean_display_role(role: str) -> str:
    """Clean trailing ATS location noise like '(Santa Clara, CA)' from Cover Letter Re: lines."""
    txt = (role or "").strip()
    txt = re.sub(r"\s*\([^)]*,\s*[A-Z]{2}[^)]*\)\s*$", "", txt)
    txt = re.sub(r"\s*[-–—]\s*[A-Za-z\s]+,\s*[A-Z]{2}\s*$", "", txt)
    return txt.strip() or (role or "").strip()


def build_short_doc_stem(company: str, role: str) -> str:
    """Build a short, human-readable stem like 'Bosch_APM' or 'AppliedMaterials_BizOps'."""
    comp = shorten_company_slug(company)
    short_role = shorten_role_slug(role)
    return f"{comp}_{short_role}"


def build_resume_html(
    res: dict[str, Any],
    font_pt: float = 9.4,
    line_h: float = 1.24,
    margin_v: float = 0.36,
    doc_label: str = "",
) -> str:
    hdr = res.get("header") or {}
    name = hdr.get("name") or "Nitin Jeremiah Vedanand"
    contact_parts = [
        esc(hdr.get("location") or "Raleigh, NC"),
        esc(hdr.get("phone") or "984-382-9995"),
        f'<a href="mailto:{esc(hdr.get("email") or "nitinjvedanand@gmail.com")}">{esc(hdr.get("email") or "nitinjvedanand@gmail.com")}</a>',
        f'<a href="{esc(hdr.get("linkedin") or "https://www.linkedin.com/in/nitinjv/")}">linkedin.com/in/nitinjv</a>',
        f'<a href="{esc(hdr.get("portfolio") or "https://nitinjv.me/")}">Portfolio</a>',
    ]
    if hdr.get("academic_email"):
        contact_parts.insert(3, f'<a href="mailto:{esc(hdr["academic_email"])}">{esc(hdr["academic_email"])}</a>')

    sections_html: list[str] = []

    if res.get("summary"):
        sections_html.append(f'<section><h2>Summary</h2><p class="summary">{render_bold_markup(res["summary"])}</p></section>')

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
            resolved_url = resolve_project_url(proj)
            title_html = f'<a href="{esc(resolved_url)}"><strong>{esc(proj.get("name"))}</strong></a>' if resolved_url else f'<strong>{esc(proj.get("name"))}</strong>'
            link_html = f' <a class="proj-link" href="{esc(resolved_url)}">(Link)</a>' if resolved_url else ""
            sub = f' — <span class="muted">{esc(proj["subtitle"])}</span>' if proj.get("subtitle") else ""
            bullets = "".join(f"<li>{render_bold_markup(b)}</li>" for b in (proj.get("bullets") or []))
            rows.append(
                f"""
                <div class="entry">
                  <div class="row">
                    <div class="left">{title_html}{sub}{link_html}</div>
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

    title_suffix = f" ({doc_label})" if doc_label else ""
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Nitin Vedanand - Resume{esc(title_suffix)}</title>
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
  a {{ color: #111827; text-decoration: none; }}
  a.proj-link {{ color: #1d4ed8; text-decoration: underline; font-weight: 400; }}
  header {{ margin-bottom: 4px; }}
  h1 {{ font-size: 14.5pt; font-weight: 700; margin: 0 0 2px 0; border-bottom: 1.2px solid #111827; padding-bottom: 2px; }}
  .contact {{ font-size: 8.8pt; color: #1f2937; margin-top: 2px; }}
  section {{ margin-top: 5.5px; }}
  h2 {{ font-size: 9.8pt; font-weight: 700; margin: 0 0 3px 0; padding-bottom: 1px; border-bottom: 0.9px solid #111827; color: #0f172a; }}
  .entry {{ margin-bottom: 3.5px; }}
  .row {{ display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }}
  .left {{ flex: 1 1 auto; }}
  .right {{ flex: 0 0 auto; font-size: 8.9pt; color: #1f2937; white-space: nowrap; }}
  .subline {{ font-size: 9pt; margin-top: 0.5px; }}
  .summary {{ margin: 0 0 2px 0; }}
  .muted {{ color: #374151; font-weight: 400; }}
  ul {{ margin: 1.5px 0 2px 0; padding-left: 16px; }}
  li {{ margin-bottom: 1.5px; }}
  .compact-lines {{ font-size: 9pt; line-height: 1.26; }}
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


def build_cover_letter_html(cl: dict[str, Any], font_pt: float = 10.6, line_h: float = 1.48, margin_v: float = 0.72) -> str:
    hdr = cl.get("header") or {}
    name = hdr.get("name") or "Nitin Jeremiah Vedanand"
    contact_line = " | ".join([
        esc(hdr.get("location") or "Raleigh, NC"),
        esc(hdr.get("phone") or "984-382-9995"),
        esc(hdr.get("email") or "nitinjvedanand@gmail.com"),
        "linkedin.com/in/nitinjv",
        "nitinjv.me",
    ])
    today_str = cl.get("date") or dt.date.today().strftime("%B %d, %Y")
    company = cl.get("company") or ""
    role = clean_display_role(cl.get("role") or "")
    doc_label = f"{shorten_company_slug(company)} {shorten_role_slug(role)}".replace("_", " ").strip()
    greeting = sanitize_cover_letter_prose(cl.get("greeting") or f"Hi {company} team,")
    paragraphs = [sanitize_cover_letter_prose(p) for p in (cl.get("paragraphs") or [])]
    body_html = "".join(f"<p>{render_bold_markup(p)}</p>" for p in paragraphs)
    closing = sanitize_cover_letter_prose(cl.get("closing") or "Best,")
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Nitin Vedanand - Cover Letter ({esc(doc_label)})</title>
<style>
  @page {{ size: letter; margin: {margin_v:.2f}in 0.8in; }}
  body {{
    font-family: "Calibri", "Segoe UI", Arial, Helvetica, sans-serif;
    font-size: {font_pt:.2f}pt;
    line-height: {line_h:.2f};
    color: #111827;
    margin: 0;
    padding: 0;
  }}
  header {{ border-bottom: 1.4px solid #111827; padding-bottom: 8px; margin-bottom: 20px; }}
  h1 {{ font-size: 17pt; font-weight: 700; margin: 0 0 3px 0; color: #0f172a; }}
  .contact {{ font-size: 9.2pt; color: #374151; }}
  .meta {{ margin-bottom: 18px; font-size: 10.2pt; color: #1f2937; }}
  .meta div {{ margin-bottom: 2px; }}
  p {{ margin: 0 0 12px 0; text-align: left; }}
  .signoff {{ margin-top: 22px; }}
  .sig-name {{ font-weight: 700; margin-top: 6px; }}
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


def render_single_bundle(spec: dict[str, Any], out_dir: Path, candidate_bank: str = "") -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    company = spec.get("company") or "Company"
    role = spec.get("role") or "Role"
    stem = str(spec.get("doc_stem") or "").strip() or build_short_doc_stem(company, role)
    doc_label = stem.replace("_", " ")

    resume_pdf = out_dir / f"Nitin_Vedanand_{stem}_Resume.pdf"
    cl_pdf = out_dir / f"Nitin_Vedanand_{stem}_CoverLetter.pdf"

    # Guarantee any truthful missing JD keywords are cleanly woven into Skills BEFORE rendering PDF
    jd_text = spec.get("jd_text") or ""
    if jd_text and candidate_bank:
        weave_missing_truthful_keywords(spec["resume"], jd_text, candidate_bank)

    resume_pages = 1
    for font_pt, line_h, margin_v in [(9.4, 1.24, 0.36), (8.9, 1.20, 0.32), (8.4, 1.16, 0.28), (8.0, 1.12, 0.25)]:
        html_to_pdf(build_resume_html(spec["resume"], font_pt, line_h, margin_v, doc_label=doc_label), resume_pdf)
        resume_pages = count_pdf_pages(resume_pdf)
        if resume_pages == 1:
            break

    cl_pages = 1
    for font_pt, line_h, margin_v in [(10.6, 1.48, 0.72), (10.1, 1.40, 0.62), (9.6, 1.32, 0.54)]:
        html_to_pdf(build_cover_letter_html(spec["cover_letter"], font_pt, line_h, margin_v), cl_pdf)
        cl_pages = count_pdf_pages(cl_pdf)
        if cl_pages == 1:
            break

    result: dict[str, Any] = {
        "company": company,
        "role": role,
        "resume_pdf": str(resume_pdf.resolve()),
        "resume_pages": resume_pages,
        "cover_letter_pdf": str(cl_pdf.resolve()),
        "cover_letter_pages": cl_pages,
    }
    jd_text = spec.get("jd_text") or ""
    if jd_text:
        audit = audit_ats_match(jd_text, spec["resume"], candidate_bank)
        result["ats_audit"] = audit
    return result


# ---------------- Subcommands ---------------- #

def cmd_fetch_live(args: argparse.Namespace) -> None:
    emit_lauren_state("searching", "Checking today's new US and North Carolina openings...", progress=0.2, log_entry="Started 24h US and NC job scan")
    seen_urls = set(load_seen().get("seen", {}).keys())
    payload = fetch_all_live_jobs(hours=args.hours, seen_urls=seen_urls, only_new=args.only_new)
    emit_lauren_state("searching", f"Found {payload['total_matched']} new openings from the last {args.hours} hours.", progress=0.45, log_entry=f"Found {payload['total_matched']} live roles")
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"Wrote {payload['total_matched']} live jobs (last {args.hours}h) to {out_path} | by_source={payload['by_source']}")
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


def cmd_audit_ats(args: argparse.Namespace) -> None:
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    jd_text = Path(args.jd_file).read_text(encoding="utf-8") if args.jd_file else (spec.get("jd_text") or "")
    bank = load_candidate_bank(ROOT_DIR)
    print(json.dumps(audit_ats_match(jd_text, spec["resume"], bank), indent=2))


def cmd_render_bundle(args: argparse.Namespace) -> None:
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    bank = load_candidate_bank(ROOT_DIR)
    res = render_single_bundle(spec, Path(args.out_dir), bank)
    print(json.dumps(res, indent=2))


def cmd_render_batch(args: argparse.Namespace) -> None:
    date_str = args.date or dt.date.today().isoformat()
    day_dir = OUTPUT_DIR / date_str
    day_dir.mkdir(parents=True, exist_ok=True)
    raw = json.loads(Path(args.specs).read_text(encoding="utf-8"))
    items = raw if isinstance(raw, list) else raw.get("items", [])
    emit_lauren_state("tailoring", f"Drafting tailored resumes and cover letters for {len(items)} roles...", progress=0.65, log_entry=f"Tailoring {len(items)} applications")
    bank = load_candidate_bank(ROOT_DIR)

    def _run_one(pair: tuple[int, dict[str, Any]]) -> tuple[int, dict[str, Any]]:
        idx, entry = pair
        meta = dict(entry.get("meta") or {})
        spec = entry.get("spec") or entry
        company = meta.get("company") or spec.get("company") or "Company"
        title = meta.get("title") or spec.get("role") or "Role"
        job_dir = Path(meta.get("folder") or (day_dir / f"{idx:02d}_{safe_slug(company, 22)}_{safe_slug(title, 34)}"))
        job_dir.mkdir(parents=True, exist_ok=True)
        (job_dir / "spec.json").write_text(json.dumps(spec, indent=2, ensure_ascii=False), encoding="utf-8")
        rendered = render_single_bundle(spec, job_dir, bank)
        meta["company"] = company
        meta["title"] = title
        meta["folder"] = str(job_dir.resolve())
        meta["resume_pdf"] = rendered["resume_pdf"]
        meta["resume_pages"] = rendered["resume_pages"]
        meta["cover_letter_pdf"] = rendered["cover_letter_pdf"]
        meta["cover_letter_pages"] = rendered["cover_letter_pages"]
        meta["linkedin_links"] = build_linkedin_outreach_links(company, title)
        if meta.get("linkedin_dm"):
            meta["linkedin_dm"] = sanitize_no_dashes(meta["linkedin_dm"])
        if "ats_audit" in rendered:
            meta["ats_match_pct"] = rendered["ats_audit"]["ats_match_pct"]
            meta["ats_missing_truthful"] = rendered["ats_audit"]["missing_truthful_keywords"]
        return idx, meta

    results: list[tuple[int, dict[str, Any]]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futs = [pool.submit(_run_one, (i, item)) for i, item in enumerate(items, 1)]
        for fut in concurrent.futures.as_completed(futs):
            idx, meta = fut.result()
            results.append((idx, meta))
            ats_txt = f", ATS: {meta.get('ats_match_pct')}%" if meta.get("ats_match_pct") is not None else ""
            print(f"[{idx:02d}/{len(items)}] {meta['company']} - {meta['title']} (Resume: {meta['resume_pages']}p, CL: {meta['cover_letter_pages']}p{ats_txt})")

    results.sort(key=lambda x: x[0])
    daily_jobs = [m for _, m in results]
    out_json = Path(args.out) if args.out else (day_dir / "daily_jobs.json")
    out_json.write_text(json.dumps(daily_jobs, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Batch rendered {len(daily_jobs)} roles in parallel -> {out_json}")


def cmd_upload_drive(args: argparse.Namespace) -> None:
    date_str = args.date or dt.date.today().isoformat()
    jobs_path = Path(args.jobs_json)
    jobs = json.loads(jobs_path.read_text(encoding="utf-8"))
    report_md = OUTPUT_DIR / date_str / "jobs_report.md"
    summary = upload_day_to_drive(date_str, jobs, report_md if report_md.exists() else None)
    jobs_path.write_text(json.dumps(jobs, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(summary, indent=2))


def cmd_record_jobs(args: argparse.Namespace) -> None:
    store = load_seen()
    seen = store.setdefault("seen", {})
    raw = json.loads(Path(args.file).read_text(encoding="utf-8"))
    jobs = raw if isinstance(raw, list) else raw.get("jobs", [])
    today = args.date or dt.date.today().isoformat()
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
    tr = upsert_tracker_jobs(TRACKER_CSV, jobs, today)
    print(f"Recorded {added} new job(s) into {HISTORY_FILE} (total seen: {len(seen)}) | Tracker CSV: +{tr['added']} added, {tr['updated']} updated (total: {tr['total']})")


def cmd_attach_drive_links(args: argparse.Namespace) -> None:
    jobs_path = Path(args.jobs_json)
    jobs = json.loads(jobs_path.read_text(encoding="utf-8"))
    uploaded_map = json.loads(Path(args.uploads_json).read_text(encoding="utf-8-sig"))
    summary = attach_drive_links_from_uploads(jobs, args.day_folder_id, uploaded_map)
    jobs_path.write_text(json.dumps(jobs, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(summary, indent=2))


def cmd_sync_tracker(args: argparse.Namespace) -> None:
    gpath = Path(args.gmail_json) if args.gmail_json else None
    res = sync_tracker_with_gmail(TRACKER_CSV, days=args.days, gmail_json_path=gpath)
    if args.out:
        Path(args.out).write_text(json.dumps(res, indent=2), encoding="utf-8")
    print(json.dumps(res, indent=2))


def cmd_prepare_sheet_sync(args: argparse.Namespace) -> None:
    date_str = args.date or dt.date.today().isoformat()
    jobs = json.loads(Path(args.jobs_json).read_text(encoding="utf-8")) if args.jobs_json and Path(args.jobs_json).exists() else []
    sheet_path = Path(args.sheet_json) if args.sheet_json else None
    out_batch = Path(args.out_batch)
    res = prepare_google_sheet_sync(TRACKER_CSV, sheet_path, jobs, date_str, out_batch)
    print(json.dumps(res, indent=2))


def cmd_git_sync(args: argparse.Namespace) -> None:
    msg = args.message or f"Daily JobAgent sync ({dt.date.today().isoformat()})"
    res = git_sync_repo(ROOT_DIR, msg)
    print(json.dumps(res, indent=2))


def _tier_badge(tier: str) -> tuple[str, str]:
    t = (tier or "").lower()
    if "bullseye" in t:
        return ("#ecfdf5", "#065f46")
    if "strong" in t:
        return ("#eff6ff", "#1e40af")
    return ("#fef3c7", "#92400e")


def cmd_package_day(args: argparse.Namespace, emit_telemetry: bool = True) -> None:
    date_str = args.date or dt.date.today().isoformat()
    day_dir = OUTPUT_DIR / date_str
    day_dir.mkdir(parents=True, exist_ok=True)

    raw = json.loads(Path(args.jobs_json).read_text(encoding="utf-8"))
    jobs = raw if isinstance(raw, list) else raw.get("jobs", [])
    jobs.sort(key=lambda j: float(j.get("match_score", 0)), reverse=True)

    # Ensure LinkedIn links exist on every job
    for j in jobs:
        if not j.get("linkedin_links"):
            j["linkedin_links"] = build_linkedin_outreach_links(j.get("company", ""), j.get("title", ""))

    # 1. Create backup ZIP of all generated PDFs
    zip_path = day_dir / f"Nitin_JobAgent_{date_str}_Tailored_PDFs.zip"
    pdf_count = 0
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for idx, job in enumerate(jobs, 1):
            folder_name = f"{idx:02d}_{build_short_doc_stem(job.get('company', ''), job.get('title', ''))}"
            for key in ("resume_pdf", "cover_letter_pdf"):
                p = job.get(key)
                if p and Path(p).exists():
                    zf.write(Path(p), arcname=f"{folder_name}/{Path(p).name}")
                    pdf_count += 1

    # Load tracker summary for Pipeline Pulse header
    tracker_rows = load_tracker_rows(TRACKER_CSV)
    st_counts: dict[str, int] = {}
    for r in tracker_rows:
        st = r.get("status") or "To Apply"
        st_counts[st] = st_counts.get(st, 0) + 1

    day_drive_url = next((j.get("drive_folder_url") for j in jobs if j.get("drive_folder_url")), "")

    # 2. Write Markdown Report
    md_lines = [
        f"# Daily JobAgent Digest — {date_str}",
        "",
        f"**Total Newly Opened US Roles (Last 24 Hours):** {len(jobs)}  ",
        f"**Tailored PDFs Generated:** {pdf_count} ({zip_path.name})",
    ]
    if day_drive_url:
        md_lines.append(f"**Google Drive Daily Folder:** {day_drive_url}")
    if tracker_rows:
        pulse = " | ".join(f"{k}: {v}" for k, v in sorted(st_counts.items()))
        md_lines.append(f"**Application Tracker Pulse ({len(tracker_rows)} total):** {pulse}")
    md_lines.extend([
        "",
        "| # | Fit | Tier | ATS | Company | Role | Location | Links |",
        "|---|:---:|---|:---:|---|---|---|---|",
    ])
    for idx, j in enumerate(jobs, 1):
        ats = f"{j['ats_match_pct']}%" if j.get("ats_match_pct") is not None else "-"
        links = [f"[Apply]({j.get('url', '')})"]
        if j.get("resume_drive_url"):
            links.append(f"[Resume]({j['resume_drive_url']})")
        if j.get("cover_letter_drive_url"):
            links.append(f"[CL]({j['cover_letter_drive_url']})")
        md_lines.append(
            f"| {idx} | **{j.get('match_score', '-')}/10** | {j.get('tier', 'Strong Fit')} | {ats} | "
            f"{j.get('company', '')} | {j.get('title', '')} | {j.get('location', '')} | {' · '.join(links)} |"
        )
    md_lines.append("")
    md_lines.append("## Role Breakdown, Tailored Files & LinkedIn Outreach")
    md_lines.append("")
    for idx, j in enumerate(jobs, 1):
        ats = f" | **ATS Match:** {j['ats_match_pct']}%" if j.get("ats_match_pct") is not None else ""
        md_lines.append(f"### {idx}. {j.get('company', '')} — {j.get('title', '')} ({j.get('match_score', '-')}/10, {j.get('tier', 'Strong Fit')})")
        md_lines.append(f"- **Direct Apply Link:** {j.get('url', '')}")
        md_lines.append(f"- **Location:** {j.get('location', '')} | **Track:** {j.get('track', '')}{ats}")
        md_lines.append(f"- **H-1B / Sponsorship:** {j.get('h1b_note', 'Not specified')}")
        md_lines.append(f"- **Why You Fit:** {j.get('fit_reason', '')}")
        md_lines.append(f"- **Portfolio Highlighted:** {', '.join(j.get('projects_highlighted') or [])}")
        if j.get("resume_drive_url"):
            md_lines.append(f"- **Google Drive PDFs:** [Tailored Resume]({j['resume_drive_url']}) | [Tailored Cover Letter]({j.get('cover_letter_drive_url', '')})")
        li = j.get("linkedin_links") or {}
        if li:
            md_lines.append(
                f"- **1-Click LinkedIn Alumni & Hiring Team:** [NC State Alumni]({li.get('ncsu_alumni', '')}) | "
                f"[VIT Alumni]({li.get('vit_alumni', '')}) | [Amdocs Alumni]({li.get('amdocs_alumni', '')}) | "
                f"[Recruiters/HM]({li.get('hiring_team', '')})"
            )
        if j.get("linkedin_dm"):
            md_lines.append(f"- **Ready-to-Send LinkedIn DM:** \"{j['linkedin_dm']}\"")
        md_lines.append("")

    report_md = day_dir / "jobs_report.md"
    report_md.write_text("\n".join(md_lines), encoding="utf-8")

    # 3. Write Phone-Friendly Gmail HTML Digest with direct Drive PDF buttons & LinkedIn Outreach
    table_rows = []
    detail_cards = []
    for idx, j in enumerate(jobs, 1):
        score = j.get("match_score", "-")
        tier = j.get("tier") or "Strong Fit"
        t_bg, t_fg = _tier_badge(tier)
        nc_pill = '<span style="display:inline-block;padding:1px 6px;border-radius:8px;background:#fef2f2;color:#b91c1c;font-weight:700;font-size:10.5px;margin-left:5px;">NC Local</span>' if j.get("nc_local") else ""
        if j.get("is_christian_org"):
            nc_pill += '<span style="display:inline-block;padding:1px 6px;border-radius:8px;background:#f3e8ff;color:#6b21a8;font-weight:700;font-size:10.5px;margin-left:5px;">✝️ Faith-Driven</span>'
        ats_str = f"{j['ats_match_pct']}%" if j.get("ats_match_pct") is not None else "—"
        action_btns = [
            f'<a href="{esc(j.get("url"))}" style="display:inline-block;padding:5px 10px;background:#0f172a;color:#ffffff;text-decoration:none;border-radius:5px;font-size:11.5px;font-weight:600;margin:2px;">Apply</a>'
        ]
        if j.get("resume_drive_url"):
            action_btns.append(
                f'<a href="{esc(j["resume_drive_url"])}" style="display:inline-block;padding:5px 9px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:5px;font-size:11.5px;font-weight:600;margin:2px;">Resume</a>'
            )
        if j.get("cover_letter_drive_url"):
            action_btns.append(
                f'<a href="{esc(j["cover_letter_drive_url"])}" style="display:inline-block;padding:5px 9px;background:#059669;color:#ffffff;text-decoration:none;border-radius:5px;font-size:11.5px;font-weight:600;margin:2px;">Cover Letter</a>'
            )

        table_rows.append(
            f"""
            <tr>
              <td style="padding:10px 6px;border-bottom:1px solid #e5e7eb;font-size:12.5px;color:#374151;">{idx}</td>
              <td style="padding:10px 6px;border-bottom:1px solid #e5e7eb;text-align:center;">
                <span style="display:inline-block;padding:2px 7px;border-radius:10px;background:{t_bg};color:{t_fg};font-weight:700;font-size:11.5px;">{esc(score)}/10</span><br>
                <span style="font-size:10.5px;color:{t_fg};">{esc(tier)}</span>
              </td>
              <td style="padding:10px 6px;border-bottom:1px solid #e5e7eb;text-align:center;font-size:12px;font-weight:700;color:#1e3a8a;">{esc(ats_str)}</td>
              <td style="padding:10px 6px;border-bottom:1px solid #e5e7eb;font-size:13px;font-weight:700;color:#111827;">{esc(j.get('company'))}</td>
              <td style="padding:10px 6px;border-bottom:1px solid #e5e7eb;font-size:12.5px;color:#111827;">{esc(j.get('title'))}<br><span style="font-size:11px;color:#6b7280;">{esc(j.get('location'))}</span>{nc_pill}</td>
              <td style="padding:10px 6px;border-bottom:1px solid #e5e7eb;text-align:center;white-space:nowrap;">{"".join(action_btns)}</td>
            </tr>
            """
        )

        drive_row = ""
        if j.get("resume_drive_url"):
            drive_row = (
                f'<strong>Tailored Files:</strong> '
                f'<a href="{esc(j["resume_drive_url"])}" style="color:#2563eb;font-weight:600;">Resume PDF</a> &nbsp;|&nbsp; '
                f'<a href="{esc(j.get("cover_letter_drive_url", ""))}" style="color:#059669;font-weight:600;">Cover Letter PDF</a> &nbsp;|&nbsp; '
                f'<a href="{esc(j.get("url"))}" style="color:#0f172a;font-weight:600;">Direct Apply</a>'
            )
        else:
            res_name = Path(j["resume_pdf"]).name if j.get("resume_pdf") else "N/A"
            cl_name = Path(j["cover_letter_pdf"]).name if j.get("cover_letter_pdf") else "N/A"
            drive_row = f'<strong>Attached in ZIP:</strong> {esc(res_name)} &bull; {esc(cl_name)}'

        detail_cards.append(
            f"""
            <div style="border:1px solid #e5e7eb;border-radius:8px;padding:14px 16px;margin-bottom:14px;background:#ffffff;">
              <div style="font-size:15px;font-weight:700;color:#0f172a;margin-bottom:4px;">
                {idx}. {esc(j.get('company'))} &mdash; {esc(j.get('title'))}
                <span style="font-size:11.5px;font-weight:600;color:{t_fg};background:{t_bg};padding:2px 8px;border-radius:10px;margin-left:6px;">{esc(score)}/10 &bull; {esc(tier)}</span>
                <span style="font-size:11.5px;font-weight:600;color:#1e3a8a;background:#e0e7ff;padding:2px 8px;border-radius:10px;margin-left:4px;">ATS {esc(ats_str)}</span>
              </div>
              <div style="font-size:12.5px;color:#4b5563;margin-bottom:8px;">
                <strong>Track:</strong> {esc(j.get('track'))} &nbsp;|&nbsp;
                <strong>Location:</strong> {esc(j.get('location'))} &nbsp;|&nbsp;
                <strong>H-1B:</strong> {esc(j.get('h1b_note', 'Not specified'))}
              </div>
              <div style="font-size:13px;color:#1f2937;margin-bottom:6px;line-height:1.45;">
                <strong>Why it fits:</strong> {esc(j.get('fit_reason'))}
              </div>
              <div style="font-size:12.5px;color:#374151;margin-bottom:8px;">
                <strong>Portfolio Highlighted:</strong> {esc(", ".join(j.get("projects_highlighted") or []))}
              </div>
              <div style="font-size:12px;color:#334155;background:#f8fafc;padding:9px 11px;border-radius:5px;line-height:1.6;">
                {drive_row}
              </div>
            </div>
            """
        )

    pulse_banner = ""
    if tracker_rows:
        pulse_items = " &nbsp;|&nbsp; ".join(f"<strong>{esc(k)}:</strong> {v}" for k, v in sorted(st_counts.items()))
        pulse_banner = f"""
        <div style="background:#f0f9ff;border-bottom:1px solid #bae6fd;padding:10px 24px;font-size:12.5px;color:#0c4a6e;">
          <strong>Application Pipeline Pulse ({len(tracker_rows)} tracked):</strong> {pulse_items}
        </div>
        """

    drive_cta = f' &nbsp;&bull;&nbsp; <a href="{esc(TRACKER_SHEET_URL)}" style="color:#86efac;font-weight:700;">Open Live Tracker Sheet (Tick Off Applied) &rarr;</a>'
    if day_drive_url:
        drive_cta += f' &nbsp;&bull;&nbsp; <a href="{esc(day_drive_url)}" style="color:#93c5fd;font-weight:600;">All PDFs in Drive &rarr;</a>'

    handshake_bar = """
      <div style="background:#f8fafc;border-bottom:1px solid #e2e8f0;padding:10px 24px;font-size:12px;color:#334155;">
        <strong>🎓 1-Click Grad Boards (May 2027):</strong>
        &nbsp;<a href="https://ncsu.joinhandshake.com/stu/postings?page=1&per_page=25&sort_direction=desc&sort_column=created_at&query=Product%20Manager%20OR%20Program%20Manager%20OR%20Operations" style="color:#b91c1c;font-weight:700;text-decoration:none;">NC State Handshake (PM/Ops) &rarr;</a>
        &nbsp;&bull;&nbsp;<a href="https://ncsu.joinhandshake.com/stu/postings?page=1&per_page=25&sort_direction=desc&sort_column=created_at&query=Supply%20Chain%20OR%20Business%20Analyst%20OR%20Rotational" style="color:#b91c1c;font-weight:700;text-decoration:none;">NC State Handshake (Analytics/SC/LDP) &rarr;</a>
        &nbsp;&bull;&nbsp;<a href="https://www.linkedin.com/jobs/search/?keywords=Associate%20Product%20Manager%20OR%20Product%20Manager%20Graduate&location=United%20States&f_TPR=r86400&f_E=2%2C3" style="color:#1d4ed8;font-weight:700;text-decoration:none;">LinkedIn 24h Grad Search &rarr;</a>
      </div>
    """

    email_html = f"""<!doctype html>
<html>
<body style="margin:0;padding:16px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#111827;">
  <div style="max-width:900px;margin:0 auto;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#0f172a;color:#ffffff;padding:20px 24px;">
      <div style="font-size:11.5px;text-transform:uppercase;letter-spacing:1px;color:#93c5fd;margin-bottom:4px;">Lauren &bull; Antigravity Daily JobAgent v2.0</div>
      <h1 style="margin:0;font-size:21px;font-weight:700;">{len(jobs)} New US Roles Opened in the Last 24 Hours ({esc(date_str)})</h1>
      <div style="font-size:13px;color:#cbd5e1;margin-top:6px;">
        Tailored 1-Page Resumes &amp; Custom Cover Letters ({pdf_count} PDFs){drive_cta}
      </div>
    </div>
    {pulse_banner}
    {handshake_bar}
    <div style="padding:20px 24px;">
      <table style="width:100%;border-collapse:collapse;margin-bottom:22px;">
        <thead>
          <tr style="background:#f8fafc;text-align:left;">
            <th style="padding:9px 6px;border-bottom:2px solid #cbd5e1;font-size:11.5px;color:#334155;">#</th>
            <th style="padding:9px 6px;border-bottom:2px solid #cbd5e1;font-size:11.5px;color:#334155;text-align:center;">Fit &amp; Tier</th>
            <th style="padding:9px 6px;border-bottom:2px solid #cbd5e1;font-size:11.5px;color:#334155;text-align:center;">ATS</th>
            <th style="padding:9px 6px;border-bottom:2px solid #cbd5e1;font-size:11.5px;color:#334155;">Company</th>
            <th style="padding:9px 6px;border-bottom:2px solid #cbd5e1;font-size:11.5px;color:#334155;">Role &amp; Location</th>
            <th style="padding:9px 6px;border-bottom:2px solid #cbd5e1;font-size:11.5px;color:#334155;text-align:center;">Quick Actions</th>
          </tr>
        </thead>
        <tbody>
          {"".join(table_rows)}
        </tbody>
      </table>
      <h2 style="font-size:16px;color:#0f172a;margin:0 0 12px 0;border-bottom:1px solid #e5e7eb;padding-bottom:6px;">Role Breakdown &amp; Tailored Files</h2>
      {"".join(detail_cards)}
      <div style="font-size:12px;color:#6b7280;margin-top:18px;border-top:1px solid #e5e7eb;padding-top:12px;">
        All tailored PDFs are permanently attached in the ZIP file above &bull; Live Tracker: <a href="{esc(TRACKER_SHEET_URL)}" style="color:#1d4ed8;">Google Sheet</a> &bull; Repo: <a href="https://github.com/NitinJV18/JobAgent" style="color:#1d4ed8;">github.com/NitinJV18/JobAgent</a>
      </div>
    </div>
  </div>
</body>
</html>
"""
    email_html_path = day_dir / "email_digest.html"
    email_html_path.write_text(email_html, encoding="utf-8")

    # Emit Lauren's celebratory live telemetry snapshot for the 3D virtual workspace!
    if emit_telemetry:
        ats_vals = [int(j["ats_match_pct"]) for j in jobs if j.get("ats_match_pct") is not None]
        avg_ats = round(sum(ats_vals) / len(ats_vals)) if ats_vals else 90
        bullseye_cnt = sum(1 for j in jobs if "bullseye" in str(j.get("tier", "")).lower())
        emit_lauren_state(
            state="celebrating",
            thought_bubble=f"All set — {len(jobs)} new roles and {pdf_count} PDFs are ready and logged in your sheet.",
            progress=1.0,
            last_run_date=date_str,
            metrics={
                "jobs_today": len(jobs),
                "pdfs_today": pdf_count,
                "bullseye_count": bullseye_cnt,
                "avg_ats_pct": avg_ats,
                "total_tracked": len(tracker_rows),
                "applied_count": st_counts.get("Applied", 0) + st_counts.get("Assessment", 0) + st_counts.get("Interview", 0) + st_counts.get("Offer", 0),
                "interview_count": st_counts.get("Interview", 0),
            },
            links={
                "tracker_sheet": TRACKER_SHEET_URL,
                "drive_folder": day_drive_url or "https://drive.google.com/drive/folders/1dF63tiZM_5i9aRZdKAGVLp-Z9isWFD3q",
            },
            recent_jobs=jobs,
            log_entry=f"Packaged {len(jobs)} roles ({pdf_count} PDFs) for {date_str}",
        )

    print(json.dumps({
        "date": date_str,
        "jobs_count": len(jobs),
        "pdf_count": pdf_count,
        "drive_folder_url": day_drive_url,
        "report_md": str(report_md.resolve()),
        "email_html": str(email_html_path.resolve()),
        "zip_path": str(zip_path.resolve()),
        "zip_size_kb": round(zip_path.stat().st_size / 1024, 1),
    }, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(description="JobAgent v2.0 utility CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    p_fetch = sub.add_parser("fetch-live", help="Fetch live 24h jobs across 6 ATS/tracker sources")
    p_fetch.add_argument("--hours", type=int, default=24)
    p_fetch.add_argument("--only-new", action="store_true")
    p_fetch.add_argument("--out", type=str, default="")
    p_fetch.set_defaults(func=cmd_fetch_live)

    p_seen = sub.add_parser("check-seen", help="Filter jobs against history/seen_jobs.json")
    p_seen.add_argument("--file", required=True)
    p_seen.add_argument("--out", default="")
    p_seen.set_defaults(func=cmd_check_seen)

    p_ats = sub.add_parser("audit-ats", help="Audit ATS keyword match against JD")
    p_ats.add_argument("--spec", required=True)
    p_ats.add_argument("--jd-file", default="")
    p_ats.set_defaults(func=cmd_audit_ats)

    p_ren = sub.add_parser("render-bundle", help="Render resume + cover letter PDFs from JSON spec")
    p_ren.add_argument("--spec", required=True)
    p_ren.add_argument("--out-dir", required=True)
    p_ren.set_defaults(func=cmd_render_bundle)

    p_batch = sub.add_parser("render-batch", help="Render all daily specs in parallel (4x faster)")
    p_batch.add_argument("--specs", required=True)
    p_batch.add_argument("--date", default="")
    p_batch.add_argument("--workers", type=int, default=4)
    p_batch.add_argument("--out", default="")
    p_batch.set_defaults(func=cmd_render_batch)

    p_drv = sub.add_parser("upload-drive", help="Upload day PDFs to Google Drive /JobAgent/YYYY-MM-DD/")
    p_drv.add_argument("--date", default="")
    p_drv.add_argument("--jobs-json", required=True)
    p_drv.set_defaults(func=cmd_upload_drive)

    p_att = sub.add_parser("attach-drive-links", help="Attach Drive file URLs from bare gdrive uploads JSON")
    p_att.add_argument("--day-folder-id", required=True)
    p_att.add_argument("--uploads-json", required=True)
    p_att.add_argument("--jobs-json", required=True)
    p_att.set_defaults(func=cmd_attach_drive_links)

    p_pkg = sub.add_parser("package-day", help="Build report, phone-friendly HTML digest, and ZIP")
    p_pkg.add_argument("--date", default="")
    p_pkg.add_argument("--jobs-json", required=True)
    p_pkg.set_defaults(func=cmd_package_day)

    p_rec = sub.add_parser("record-jobs", help="Record jobs into history/seen_jobs.json and tracker/applications.csv")
    p_rec.add_argument("--file", required=True)
    p_rec.add_argument("--date", default="")
    p_rec.set_defaults(func=cmd_record_jobs)

    p_sync = sub.add_parser("sync-tracker", help="Scan Gmail to update application statuses in tracker/applications.csv")
    p_sync.add_argument("--days", type=int, default=30)
    p_sync.add_argument("--gmail-json", default="")
    p_sync.add_argument("--out", default="")
    p_sync.set_defaults(func=cmd_sync_tracker)

    p_sh = sub.add_parser("prepare-sheet-sync", help="Two-way sync between Google Sheets tracker and local CSV")
    p_sh.add_argument("--date", default="")
    p_sh.add_argument("--sheet-json", default="")
    p_sh.add_argument("--jobs-json", default="")
    p_sh.add_argument("--out-batch", required=True)
    p_sh.set_defaults(func=cmd_prepare_sheet_sync)

    p_git = sub.add_parser("git-sync", help="Commit and push seen history & tracker CSV to GitHub")
    p_git.add_argument("--message", default="")
    p_git.set_defaults(func=cmd_git_sync)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
