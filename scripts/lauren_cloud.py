"""
Lauren Cloud Worker — 100% self-contained cloud execution for Render (and local Python).

Runs the full Daily JobAgent v2.0 workflow without requiring a local PC or Antigravity desktop:
  1. 6-source live 24h US + Raleigh/NC ATS discovery (Greenhouse, Ashby, Lever, Workday,
     SmartRecruiters, SimplifyJobs) with YoE & no-sponsorship auto-filtering.
  2. Gemini API (`google-genai` Interactions API, strictly Flash-only: `gemini-3.5-flash-lite` +
     `gemini-3.8-flash` promo w/ Jan 2027 auto-switch to Flash-Lite) scoring &
     live company research via Google Search Grounding (`tools=[{"type": "google_search"}]`).
  3. Parallel tailoring of strictly truthful 1-page ATS resumes (with unique per-project
     portfolio URLs) + human, witty, casual, zero-dash cover letters + Top-5 LinkedIn DMs.
  4. Parallel 1-page PDF rendering via headless Chromium + ATS Keyword Match Audit.
  5. Optional Google Drive PDF upload + two-way Google Sheets Tracker sync (via Service Account).
  6. Real HTML digest + backup ZIP delivery via Gmail SMTP (App Password).
  7. Real-time telemetry updates to `office/state/agents.json` so Lauren animates live in 3D!
"""

from __future__ import annotations

import base64
import concurrent.futures
import datetime as dt
import gc
import json
import os
import re
import smtplib
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from email.mime.application import MIMEApplication
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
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

from ats_audit import (  # noqa: E402
    audit_ats_match,
    build_linkedin_outreach_links,
    check_cover_letter_human_quality,
    extract_jd_ats_targets,
    load_candidate_bank,
    sanitize_cover_letter_prose,
    sanitize_no_dashes,
    weave_missing_truthful_keywords,
)
from ats_sources import CHRISTIAN_ORG_REGEX, canonical_role_key, fetch_all_live_jobs, is_grad_or_early_career, is_senior_edge_title, make_job_record, normalize_url, parse_iso_dt  # noqa: E402
from drive_and_tracker import upsert_tracker_jobs  # noqa: E402
from jobagent import (  # noqa: E402
    HISTORY_FILE,
    OUTPUT_DIR,
    TRACKER_CSV,
    TRACKER_SHEET_URL,
    build_short_doc_stem,
    cmd_package_day,
    load_seen,
    render_single_bundle,
    safe_slug,
    save_seen,
)
from telemetry import emit_lauren_state  # noqa: E402

# Strict Flash-only tiered architecture (max cost savings + crisp Resume & Cover Letter quality):
# - FAST_GEMINI_MODEL (bulk job scoring, Google Search company research, CL polish): `gemini-3.5-flash-lite` ($0.30/$2.50 + minimal thinking)
# - Tailor model (Resume & Cover Letter tailoring): `gemini-3.8-flash` during 50%-off intro promo ($0.75/$3.75 through Dec 31, 2026),
#   then AUTOMATICALLY switches to `gemini-3.5-flash-lite` ($0.30/$2.50, thinking=low) on Jan 1, 2027 so daily cost never doubles!
# - Non-Flash models (pro / hydrogen / neon / argon / carbon) are blocked by `_enforce_flash_model` unless ALLOW_NON_FLASH_MODELS=1.
def _enforce_flash_model(raw_model: str, fallback: str) -> str:
    """Guarantee only cost-efficient Gemini Flash / Flash-Lite models run in daily production."""
    m = (raw_model or "").strip()
    if not m or m.lower() == "auto":
        return fallback
    if os.environ.get("ALLOW_NON_FLASH_MODELS", "").strip() in ("1", "true", "yes"):
        return m
    if "flash" not in m.lower():
        return fallback
    return m


def _resolve_tailor_model(today: dt.date | None = None) -> str:
    """Pick the best-value Flash model for Resume & Cover Letter tailoring (promo-cliff safe)."""
    d = today or dt.date.today()
    auto_default = "gemini-3.8-flash" if d <= dt.date(2026, 12, 31) else "gemini-3.5-flash-lite"
    env_val = os.environ.get("GEMINI_TAILOR_MODEL", "auto").strip()
    return _enforce_flash_model(env_val, auto_default)


DEFAULT_GEMINI_MODEL = _resolve_tailor_model()
FAST_GEMINI_MODEL = _enforce_flash_model(os.environ.get("GEMINI_FAST_MODEL", "gemini-3.5-flash-lite"), "gemini-3.5-flash-lite")


def _thinking_level_for(model: str, prefer_minimal: bool = False) -> str:
    """Return 'minimal' only for models that support it (flash-lite, 3.6-flash), else safe 'low'."""
    m = (model or "").lower()
    if prefer_minimal and ("flash-lite" in m or "3.6-flash" in m or "3-flash" in m):
        return "minimal"
    return "low"


class _RunCostTracker:
    """Thread-safe Gemini token & USD cost tracker (aware of Dec 31, 2026 promo cliff on gemini-3.8-flash)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.calls = 0
        self.input_tokens = 0
        self.cached_tokens = 0
        self.output_tokens = 0
        self.cost_usd = 0.0
        self.polish_triggered = 0
        self.polish_skipped = 0

    @staticmethod
    def _rates_per_m(model: str, today: dt.date | None = None) -> tuple[float, float, float]:
        """Return (input_rate, cached_input_rate, output_rate) USD per 1M tokens."""
        m = (model or "").lower()
        d = today or dt.date.today()
        if "flash-lite" in m:
            return (0.30, 0.03, 2.50)
        if "3.8-flash" in m:
            # Official promo ($0.75/$3.75) ends Dec 31, 2026 -> doubles to $1.50/$7.50 on Jan 1, 2027
            if d <= dt.date(2026, 12, 31):
                return (0.75, 0.075, 3.75)
            return (1.50, 0.15, 7.50)
        if "hydrogen" in m or "4-" in m:
            return (1.50, 0.075, 7.50)
        return (0.75, 0.075, 3.75)

    def record(self, model: str, inter: Any = None, fallback_in_chars: int = 0, fallback_out_chars: int = 0) -> None:
        in_tok = 0
        cached_tok = 0
        out_tok = 0
        usage = getattr(inter, "usage", None) if inter is not None else None
        if usage is not None:
            def _uget(*keys: str) -> int:
                for k in keys:
                    val = usage.get(k) if isinstance(usage, dict) else getattr(usage, k, None)
                    if val is not None:
                        try:
                            return max(0, int(val))
                        except Exception:
                            pass
                return 0

            in_tok = _uget("total_input_tokens", "input_tokens", "prompt_token_count")
            cached_tok = _uget("total_cached_tokens", "cached_tokens", "cached_content_token_count")
            out_tok = _uget("total_output_tokens", "output_tokens", "candidates_token_count")

        if in_tok == 0 and fallback_in_chars > 0:
            in_tok = max(1, fallback_in_chars // 4)
        if out_tok == 0 and fallback_out_chars > 0:
            out_tok = max(1, fallback_out_chars // 4)
        cached_tok = min(cached_tok, in_tok)
        uncached_tok = max(0, in_tok - cached_tok)
        r_in, r_cache, r_out = self._rates_per_m(model)
        call_cost = (uncached_tok * r_in + cached_tok * r_cache + out_tok * r_out) / 1_000_000.0

        with self._lock:
            self.calls += 1
            self.input_tokens += in_tok
            self.cached_tokens += cached_tok
            self.output_tokens += out_tok
            self.cost_usd += call_cost

    def note_polish(self, triggered: bool) -> None:
        with self._lock:
            if triggered:
                self.polish_triggered += 1
            else:
                self.polish_skipped += 1

    def to_dict(self, today: dt.date | None = None) -> dict[str, Any]:
        d = today or dt.date.today()
        active_tailor = _resolve_tailor_model(d)
        with self._lock:
            cache_pct = round((self.cached_tokens / self.input_tokens) * 100) if self.input_tokens > 0 else 0
            pricing_notice = ""
            if "3.8-flash" in active_tailor.lower() and dt.date(2026, 12, 20) <= d <= dt.date(2026, 12, 31):
                days_left = (dt.date(2027, 1, 1) - d).days
                pricing_notice = (
                    f"Heads up: gemini-3.8-flash promo pricing ($0.75/$3.75) ends in {days_left} day"
                    f"{'s' if days_left != 1 else ''} — Lauren will auto-switch tailoring to gemini-3.5-flash-lite ($0.30/$2.50) on Jan 1, 2027."
                )
            return {
                "calls": self.calls,
                "input_tokens": self.input_tokens,
                "cached_tokens": self.cached_tokens,
                "output_tokens": self.output_tokens,
                "cache_hit_pct": cache_pct,
                "cost_usd": round(self.cost_usd, 4),
                "polish_triggered": self.polish_triggered,
                "polish_skipped": self.polish_skipped,
                "tailor_model": active_tailor,
                "fast_model": FAST_GEMINI_MODEL,
                "flash_only_enforced": True,
                "pricing_notice": pricing_notice,
            }


def _cover_letter_needs_polish(cl_quality: dict[str, Any], paragraphs: list[str]) -> tuple[bool, list[str]]:
    """
    Severity gate for the 2nd-pass cover-letter humanizer:
    Skip the extra LLM call when the 1st draft already reads naturally (zero clichés, <=305w, <=24.5w/sent, 2-4 paras).
    """
    reasons: list[str] = []
    cliches = cl_quality.get("cliches") or []
    wc = int(cl_quality.get("word_count") or 0)
    avg_s = float(cl_quality.get("avg_sentence_words") or 0.0)
    p_cnt = len(paragraphs or [])
    if cliches:
        reasons.append(f"AI clichés found: {', '.join(cliches)}")
    if wc > 305:
        reasons.append(f"Too wordy ({wc} words; target 180-245 words)")
    if avg_s > 24.5:
        reasons.append(f"Dense sentences (avg {avg_s} words/sentence; keep crisp & conversational)")
    if p_cnt < 2 or p_cnt > 4:
        reasons.append(f"Paragraph count ({p_cnt}; target 3 short paragraphs)")
    return (len(reasons) > 0, reasons)


DEFAULT_RECIPIENT = os.environ.get("RECIPIENT_EMAIL", "nitinjvedanand@gmail.com")
DEFAULT_DRIVE_ROOT_ID = os.environ.get("DRIVE_ROOT_FOLDER_ID", "1dF63tiZM_5i9aRZdKAGVLp-Z9isWFD3q")
DEFAULT_TRACKER_SHEET_ID = os.environ.get("TRACKER_SHEET_ID", "1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg")
# MAX_JOBS_PER_RUN=0 means uncapped daily matching; HARD_SAFETY_CAP=20 keeps each single cloud
# batch fast (~3-4 min) & budget-friendly (faith-based roles ALWAYS #1; click Run again for more!).
MAX_JOBS_PER_RUN = int(os.environ.get("MAX_JOBS_PER_RUN", "0"))
HARD_SAFETY_CAP = int(os.environ.get("HARD_SAFETY_CAP", "20"))
MAX_SENIOR_PER_RUN = int(os.environ.get("MAX_SENIOR_PER_RUN", "2"))

HEADER_INFO = {
    "name": "Nitin Jeremiah Vedanand",
    "location": "Raleigh, NC",
    "phone": "984-382-9995",
    "email": "nitinjvedanand@gmail.com",
    "academic_email": "njvedana@ncsu.edu",
    "linkedin": "https://www.linkedin.com/in/nitinjv/",
    "portfolio": "https://nitinjv.me/",
}

# Static resume sections injected directly in Python (saves ~35% of expensive output tokens per job + zero typos!)
STATIC_EDUCATION = [
    {
        "school": "North Carolina State University",
        "location": "Raleigh, NC",
        "dates": "Aug 2025 - May 2027",
        "degree": "Master of Engineering Management (MEM)",
        "gpa": "3.9/4.0",
        "coursework": "AI for Engineering Managers, Product Lifecycle Management, Applied Economics, Project Management",
    },
    {
        "school": "Vellore Institute of Technology (VIT)",
        "location": "Vellore, India",
        "dates": "Aug 2019 - Aug 2023",
        "degree": "B.Tech in Computer Science Engineering with Business Systems",
        "gpa": "3.4/4.0",
    },
]

STATIC_CERTIFICATIONS = [
    "Certified Scrum Product Owner (CSPO) - Scrum Alliance | Aha! Product Management Professional Certificate",
    "Moving from Developer to Engineering Manager (HRCI & SHRM Accredited) | Thriving in Interdisciplinary Teams (NC State)",
]

STATIC_LEADERSHIP = [
    "**Centre Lead & PR/Design, ANOKHA-NGO (Dec 2019 - Aug 2023):** Managed 15+ volunteers to deliver weekly educational programs, logistics, and sponsor impact reporting.",
    "**Community & Events Coordinator, Zealous (Oct 2023 - Jul 2025):** Organized conferences and cross-cultural forums for 60+ participants, including an international forum in Malaysia.",
]


def _extract_json_block(text: str) -> Any:
    raw = (text or "").strip()
    if not raw:
        raise ValueError("Empty model output")
    try:
        return json.loads(raw)
    except Exception:
        pass
    m = re.search(r"```(?:json)?\s*([\s\S]+?)\s*```", raw)
    if m:
        return json.loads(m.group(1))
    start_obj = raw.find("{")
    start_arr = raw.find("[")
    starts = [x for x in (start_obj, start_arr) if x >= 0]
    if starts:
        idx = min(starts)
        end = raw.rfind("}" if raw[idx] == "{" else "]")
        if end > idx:
            return json.loads(raw[idx : end + 1])
    raise ValueError(f"Could not parse JSON from model output: {raw[:300]}")


def _parse_portfolio_projects(raw_md: str) -> list[dict[str, str]]:
    """Parse the 11 portfolio case studies from profile/portfolio_summary.md."""
    if not raw_md:
        return []
    marker = "## Portfolio Case Studies"
    body = raw_md.split(marker, 1)[1] if marker in raw_md else raw_md
    blocks = re.split(r"(?m)^###\s+", body)
    projects: list[dict[str, str]] = []
    for blk in blocks[1:]:
        lines = [ln.strip() for ln in blk.strip().splitlines() if ln.strip()]
        if not lines:
            continue
        title = lines[0]
        url = ""
        meta = ""
        subtitle = ""
        summary_lines: list[str] = []
        full_blob = blk.lower()
        for ln in lines[1:]:
            if ln.startswith("**Portfolio Direct URL:**"):
                url = ln.split(":**", 1)[1].strip()
            elif ln.startswith("*Category:"):
                meta = ln.strip("*").strip()
            elif ln.startswith("**Subtitle:**"):
                subtitle = ln.split(":**", 1)[1].strip()
            elif ln.startswith("**Problem:**") or ln.startswith("**URL:**"):
                continue
            else:
                summary_lines.append(ln)
        summary = " ".join(summary_lines).strip()
        projects.append({
            "title": title,
            "url": url,
            "meta": meta,
            "subtitle": subtitle,
            "summary": summary,
            "search_blob": full_blob,
        })
    return projects


def _build_compact_portfolio_catalog(raw_md: str) -> str:
    """Compact ~4.5 KB catalog of all 11 projects (strips verbose Problem essays, keeps URL/role/impact metrics) for 90% implicit caching."""
    projects = _parse_portfolio_projects(raw_md)
    if not projects:
        return raw_md[:5200]
    out: list[str] = []
    for p in projects:
        out.append(
            f"- {p['title']} ({p['url']}) | {p['meta']}\n"
            f"  {p['subtitle']}. {p['summary']}"
        )
    return "\n".join(out)


def _rank_top_projects_for_jd(projects: list[dict[str, str]], role_title: str, jd_text: str, top_k: int = 5) -> list[str]:
    """Zero-cost local keyword ranker picking the top-5 portfolio case studies most relevant to a specific JD."""
    if not projects:
        return []
    stop = {
        "the", "and", "for", "with", "that", "this", "from", "have", "will", "your", "our", "are",
        "you", "team", "work", "role", "experience", "ability", "strong", "skills", "years", "using",
    }
    jd_words = set(
        w for w in re.findall(r"[a-z0-9]{3,}", f"{role_title} {role_title} {jd_text}".lower())
        if w not in stop
    )
    scored: list[tuple[int, int, str]] = []
    for idx, p in enumerate(projects):
        p_words = set(w for w in re.findall(r"[a-z0-9]{3,}", p["search_blob"]) if w not in stop)
        overlap = len(jd_words & p_words)
        title_bonus = sum(3 for w in re.findall(r"[a-z0-9]{3,}", p["title"].lower()) if w in jd_words)
        scored.append((overlap + title_bonus, -idx, p["title"]))
    scored.sort(reverse=True)
    return [t for _, _, t in scored[:top_k]]


def _load_profile_context() -> dict[str, Any]:
    def _read(rel: str) -> str:
        p = ROOT_DIR / rel
        return p.read_text(encoding="utf-8", errors="ignore") if p.exists() else ""

    raw_port = _read("profile/portfolio_summary.md")
    return {
        "base_resume": _read("profile/base_resume.md"),
        "portfolio_summary": raw_port,
        "portfolio_compact": _build_compact_portfolio_catalog(raw_port),
        "portfolio_projects": _parse_portfolio_projects(raw_port),
        "preferences": _read("profile/preferences.yaml"),
        "project_urls": _read("profile/project_urls.json"),
    }


def _get_genai_client():
    from google import genai  # Lazy import so local CLI remains zero-dep

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY environment variable is not set.")
    return genai.Client(api_key=api_key)


def _score_and_select_jobs(
    client,
    jobs: list[dict[str, Any]],
    ctx: dict[str, str],
    feedback_summary: str = "",
    cost_tracker: _RunCostTracker | None = None,
) -> list[dict[str, Any]]:
    if not jobs:
        return []

    feedback_block = (
        f"\nNITIN'S LIVE SHEET PREFERENCE FEEDBACK (learn directly from his past clicks!):\n{feedback_summary}\n"
        if feedback_summary
        else ""
    )

    # Score ALL candidates in chunks of 35 so no strong grad/mid-level roles get truncated!
    ranked_all: list[dict[str, Any]] = []
    chunk_size = 35
    for start in range(0, len(jobs), chunk_size):
        chunk = jobs[start : start + chunk_size]
        compact = [
            {
                "idx": start + offset,
                "source": j.get("source", ""),
                "company": j["company"],
                "title": j["title"],
                "location": j["location"],
                "nc_local": j.get("nc_local", False),
                "is_christian_org": j.get("is_christian_org", False),
                "is_grad_role": j.get("is_grad_role", False),
                "is_senior_role": j.get("is_senior_role", False),
                "tier": j.get("tier", "Strong Fit"),
                "min_yoe": j.get("min_yoe_detected"),
                "snippet": (j.get("description_snippet") or "")[:550],
            }
            for offset, j in enumerate(chunk)
        ]
        prompt = f"""
You are Lauren, Nitin Jeremiah Vedanand's Job Search Strategist.
Evaluate these newly opened US jobs (last 24 hours) against Nitin's profile:
- NC State Master of Engineering Management (3.9 GPA, graduating May 2027), B.Tech CS & Business Systems
- ~4 years combined experience (Amdocs SWE/Agile OKRs, NC State Program Manager Assistant, ECBEE Intern, Dreams Clues Data Analytics)
- CSPO, Aha! PM Cert, HRCI/SHRM Dev-to-EM Cert; 11 portfolio case studies across Product, AI, Analytics, Supply Chain, PLM, Operations.
- Target tracks: Product Management, Program & Project Management, Business Analytics & Strategy, Supply Chain & Operations Management, Adjacent Management Roles.

STRICT PRIORITIZATION RULES (VERY IMPORTANT):
0. FAITH-BASED / CHRISTIAN ORGANIZATIONS = ABSOLUTE #1 MISSION-FIRST PRIORITY (+2.5 score boost, floor 9.2/10, cap 10.0/10): ALWAYS select EVERY relevant role where `is_christian_org: true` (e.g., Life.Church / YouVersion, Come and See Foundation, Pushpay / Resi, Subsplash, Planning Center, Logos/Faithlife, Gloo, Hallow, BibleProject, Compassion International, World Vision, Samaritan's Purse, Thrivent, Ramsey Solutions, RightNow Media, IJM, Habitat for Humanity, AdventHealth, Chick-fil-A, Cru, Christian ministries/nonprofits). Even if a faith-based role is Senior or adjacent Operations/Data/Implementation, KEEP IT unless it requires US Citizenship or 8+ years experience!
1. HIGHEST GENERAL PRIORITY (+1.2 score boost, right below faith-based roles): May 2027 New Grad, 2027 Start, Graduate, University Grad, Campus, Early Career, Associate, APM, Entry-Level, Rotational, and Leadership Development Program (LDP) roles (`is_grad_role: true`). Keep ALL strong grad/associate matches — do NOT cap the list artificially!
2. STANDARD PRIORITY: Solid Mid-Level (2–5 years) roles without "Senior" in the title.
3. LOW PRIORITY (demote by -1.0 and skip unless truly exceptional): Non-faith Senior / Sr. / Lead roles (`is_senior_role: true`) — these are at the upper edge of Nitin's experience. Drop non-faith Senior roles requiring 6+ years.
4. Minor preference: give North Carolina / Raleigh / Durham / RTP / Charlotte roles (`nc_local: true`) a +0.4 fit score boost (cap at 10.0), while keeping strong nationwide US/Remote roles.
5. Exclude roles requiring US Citizenship, Security Clearance, or no visa sponsorship.
6. Do NOT select duplicate multi-city postings of the exact same role title at the same company — pick only the single best location (preferring North Carolina or Remote).
{feedback_block}
Return ONLY a valid JSON array of ALL genuinely worthwhile matches (match_score >= 7.2), sorted highest priority first:
[
  {{
    "idx": 0,
    "match_score": 9.4,
    "track": "Product Management",
    "h1b_note": "Short realistic H-1B note",
    "fit_reason": "1 concise sentence explaining why Nitin fits"
  }}
]

Jobs to evaluate:
{json.dumps(compact, ensure_ascii=False)}
"""
        try:
            inter = client.interactions.create(
                model=FAST_GEMINI_MODEL,
                input=prompt,
                generation_config={"thinking_level": _thinking_level_for(FAST_GEMINI_MODEL, prefer_minimal=True)},
                store=False,
            )
            if cost_tracker:
                cost_tracker.record(FAST_GEMINI_MODEL, inter, len(prompt), len(inter.output_text or ""))
            ranked_chunk = _extract_json_block(inter.output_text)
            if isinstance(ranked_chunk, list):
                ranked_all.extend(ranked_chunk)
        except Exception as exc:
            err_s = str(exc)
            _log(f"  Scoring chunk {start} warning: {err_s}")
            if "402" in err_s or "prepayment" in err_s.lower() or "credits are depleted" in err_s.lower():
                raise RuntimeError("Gemini AI Studio prepayment credits depleted — top up at https://ai.studio/projects and click Run Now.") from exc
            if "spending cap" in err_s.lower() or "RESOURCE_EXHAUSTED" in err_s:
                raise RuntimeError("Gemini API monthly spending cap reached — raise it at https://ai.studio/spend and click Run Now.") from exc
            try:
                inter = client.interactions.create(
                    model=FAST_GEMINI_MODEL,
                    input=prompt,
                    generation_config={"thinking_level": _thinking_level_for(FAST_GEMINI_MODEL, prefer_minimal=True)},
                    store=False,
                )
                if cost_tracker:
                    cost_tracker.record(FAST_GEMINI_MODEL, inter, len(prompt), len(inter.output_text or ""))
                ranked_chunk = _extract_json_block(inter.output_text)
                if isinstance(ranked_chunk, list):
                    ranked_all.extend(ranked_chunk)
            except Exception as exc2:
                _log(f"  Scoring chunk {start} fallback warning: {exc2}")

    selected: list[dict[str, Any]] = []
    used_idxs: set[int] = set()
    for item in ranked_all:
        idx = int(item.get("idx", -1))
        if idx in used_idxs or not (0 <= idx < len(jobs)):
            continue
        used_idxs.add(idx)
        merged = dict(jobs[idx])
        score = round(min(10.0, float(item.get("match_score", 8.0))), 1)
        if merged.get("is_christian_org"):
            # Unconditional #1 mission-first boost for relevant faith-based roles
            if score < 6.2:
                continue
            score = round(min(10.0, max(9.2, score + 0.8)), 1)
            merged["tier"] = "Bullseye Fit"
        else:
            if score < 7.0:
                continue
            if merged.get("is_grad_role"):
                merged["tier"] = "Bullseye Fit"
            elif merged.get("is_senior_role"):
                merged["tier"] = "Smart Stretch"
        merged["match_score"] = score
        merged["track"] = item.get("track") or "Product Management"
        merged["h1b_note"] = item.get("h1b_note") or merged.get("sponsorship_hint") or "Not restricted in JD"
        merged["fit_reason"] = item.get("fit_reason") or ""
        selected.append(merged)

    # Sort: Faith-Based / Christian Organizations STRICTLY FIRST, May 2027 Grad / Associate SECOND, Mid-Level THIRD, Senior Edge LAST
    def _rank_key(x: dict[str, Any]) -> tuple[int, int, float, int]:
        chr_pri = 1 if x.get("is_christian_org") else 0
        bucket = 2 if x.get("is_grad_role") else (0 if x.get("is_senior_role") else 1)
        return (chr_pri, bucket, float(x["match_score"]), 1 if x.get("nc_local") else 0)

    selected.sort(key=_rank_key, reverse=True)
    deduped: list[dict[str, Any]] = []
    seen_role_keys: set[tuple[str, str]] = set()
    senior_kept = 0
    for j in selected:
        key = (
            re.sub(r"\s+", " ", (j.get("company") or "").strip().lower()),
            re.sub(r"\s+", " ", (j.get("title") or "").strip().lower()),
        )
        if key in seen_role_keys:
            continue
        if j.get("is_senior_role") and not j.get("is_christian_org"):
            if senior_kept >= MAX_SENIOR_PER_RUN:
                continue
            senior_kept += 1
        seen_role_keys.add(key)
        deduped.append(j)

    effective_cap = MAX_JOBS_PER_RUN if MAX_JOBS_PER_RUN > 0 else HARD_SAFETY_CAP
    return deduped[:effective_cap]


COMPANY_RESEARCH_TTL_DAYS = int(os.environ.get("COMPANY_RESEARCH_TTL_DAYS", "14"))
COMPANY_RESEARCH_CACHE_FILE = OUTPUT_DIR / "company_research_cache.json"


def _company_cache_key(company: str) -> str:
    raw = str(company or "").lower().split("/")[0].strip()
    raw = re.sub(r"[\s,]+(?:inc|llc|ltd|corp|corporation|plc)\.?\s*$", "", raw)
    return re.sub(r"[^a-z0-9]+", "", raw).strip()


def _load_company_research_cache() -> tuple[dict[str, dict[str, str]], str | None]:
    """Load 14-day company research cache from GitHub `pdfs` branch (fallback local disk). Returns (cache_dict, github_sha)."""
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    repo = os.environ.get("GITHUB_REPO", "NitinJV18/JobAgent").strip()
    branch = os.environ.get("GITHUB_PDF_BRANCH", "pdfs").strip() or "pdfs"
    if token:
        api_url = f"https://api.github.com/repos/{repo}/contents/company_research_cache.json?ref={urllib.parse.quote(branch)}"
        headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "Lauren-JobAgent-Cloud",
        }
        try:
            req = urllib.request.Request(api_url, headers=headers, method="GET")
            with urllib.request.urlopen(req, timeout=15) as r:
                meta = json.loads(r.read().decode("utf-8"))
            sha = meta.get("sha")
            raw_b64 = (meta.get("content") or "").replace("\n", "")
            data = json.loads(base64.b64decode(raw_b64).decode("utf-8")) if raw_b64 else {}
            if isinstance(data, dict):
                return (data, sha)
        except Exception:
            pass
    if COMPANY_RESEARCH_CACHE_FILE.exists():
        try:
            data = json.loads(COMPANY_RESEARCH_CACHE_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return (data, None)
        except Exception:
            pass
    return ({}, None)


def _save_company_research_cache(cache: dict[str, dict[str, str]], existing_sha: str | None = None) -> None:
    """Persist pruned 14-day company research cache to local disk + GitHub `pdfs` branch (never triggers Render builds)."""
    today = dt.date.today()
    pruned: dict[str, dict[str, str]] = {}
    for k, v in (cache or {}).items():
        if not isinstance(v, dict) or not v.get("summary"):
            continue
        try:
            age = (today - dt.date.fromisoformat(str(v.get("updated_at") or "")[:10])).days
            if age <= COMPANY_RESEARCH_TTL_DAYS * 2:
                pruned[k] = v
        except Exception:
            pruned[k] = v
    serialized = json.dumps(pruned, indent=2, ensure_ascii=False)
    try:
        COMPANY_RESEARCH_CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
        COMPANY_RESEARCH_CACHE_FILE.write_text(serialized, encoding="utf-8")
    except Exception:
        pass

    token = os.environ.get("GITHUB_TOKEN", "").strip()
    if not token:
        return
    repo = os.environ.get("GITHUB_REPO", "NitinJV18/JobAgent").strip()
    branch = os.environ.get("GITHUB_PDF_BRANCH", "pdfs").strip() or "pdfs"
    api_url = f"https://api.github.com/repos/{repo}/contents/company_research_cache.json"
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Lauren-JobAgent-Cloud",
        "Content-Type": "application/json",
    }
    sha = existing_sha
    if not sha:
        try:
            req = urllib.request.Request(f"{api_url}?ref={urllib.parse.quote(branch)}", headers=headers, method="GET")
            with urllib.request.urlopen(req, timeout=12) as r:
                sha = json.loads(r.read().decode("utf-8")).get("sha")
        except Exception:
            sha = None
    payload: dict[str, Any] = {
        "message": f"Update 14d company research cache ({len(pruned)} companies)",
        "content": base64.b64encode(serialized.encode("utf-8")).decode("ascii"),
        "branch": branch,
    }
    if sha:
        payload["sha"] = sha
    try:
        put_req = urllib.request.Request(api_url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="PUT")
        with urllib.request.urlopen(put_req, timeout=18) as r:
            r.read()
    except Exception:
        pass


def _get_cached_company_research(cache: dict[str, dict[str, str]], company: str) -> str:
    key = _company_cache_key(company)
    entry = cache.get(key) if key else None
    if not isinstance(entry, dict) or not entry.get("summary"):
        return ""
    try:
        age = (dt.date.today() - dt.date.fromisoformat(str(entry.get("updated_at") or "")[:10])).days
        if age <= COMPANY_RESEARCH_TTL_DAYS:
            return str(entry["summary"])
    except Exception:
        pass
    return ""


def _research_company(client, company: str, roles: list[str], cost_tracker: _RunCostTracker | None = None) -> str:
    prompt = (
        f"Research {company}'s most interesting recent 2025-2026 product launches, strategic moves, "
        f"milestones, or team news relevant to these openings: {', '.join(roles[:3])}. "
        f"Return 3-4 concise, factual bullet points with concrete product names or metrics."
    )
    try:
        inter = client.interactions.create(
            model=FAST_GEMINI_MODEL,
            input=prompt,
            tools=[{"type": "google_search"}],
            generation_config={"thinking_level": _thinking_level_for(FAST_GEMINI_MODEL, prefer_minimal=True)},
            store=False,
        )
        if cost_tracker:
            cost_tracker.record(FAST_GEMINI_MODEL, inter, len(prompt), len(inter.output_text or ""))
        return (inter.output_text or "").strip()[:1400]
    except Exception:
        return f"{company} is actively expanding across {', '.join(roles[:2])}."


def _polish_cover_letter_human(
    client,
    company: str,
    role: str,
    paragraphs: list[str],
    issues: list[str],
    is_christian_org: bool,
    cost_tracker: _RunCostTracker | None = None,
) -> list[str]:
    """Quick 1-shot humanizer pass triggered ONLY if the quality guard flags AI clichés or wordiness."""
    faith_hint = (
        "Keep Nitin's genuine Raleigh church and campus ministry connection warm and natural, never preachy. "
        if is_christian_org
        else ""
    )
    polish_prompt = f"""
Rewrite this cover letter for {company} ({role}) so it sounds 100% like a real, thoughtful grad student writing a clear note to a hiring manager.

Issues to fix:
- {'; '.join(issues)}

Hard rules:
1. Exactly 3 short, easy-to-read paragraphs, 180 to 235 words TOTAL.
2. Short, natural sentences (average 12 to 17 words). No 30+ word sentences.
3. Plain everyday English. Cut technical jargon, acronym piles, and corporate buzzwords. Use at most 2 numbers total across the entire letter.
4. NEVER use: delve, leverage, spearhead, tapestry, landscape, synergy, multifaceted, orchestrate, propel, elevate, foster, harness, cutting edge, fast paced, game changer, seamlessly, testament to, resonate deeply, thrilled to, excited to apply, unique blend, proven track record, bridge the gap, obsessed with, passionate about, translating complex, furthermore, moreover, additionally.
5. STRICTLY ZERO dashes anywhere (no em dashes, no en dashes, no hyphens). Write naturally (say "over 50" instead of "52 plus").
6. {faith_hint}Keep every fact strictly truthful to the draft below.

Draft to rewrite:
{json.dumps(paragraphs, ensure_ascii=False)}

Return ONLY a valid JSON array of 3 strings (the 3 paragraphs).
"""
    try:
        inter = client.interactions.create(
            model=FAST_GEMINI_MODEL,
            input=polish_prompt,
            generation_config={"thinking_level": _thinking_level_for(FAST_GEMINI_MODEL, prefer_minimal=False)},
            store=False,
        )
        if cost_tracker:
            cost_tracker.record(FAST_GEMINI_MODEL, inter, len(polish_prompt), len(inter.output_text or ""))
        rewritten = _extract_json_block(inter.output_text)
        if isinstance(rewritten, list) and 2 <= len(rewritten) <= 4 and all(isinstance(p, str) and p.strip() for p in rewritten):
            return [sanitize_cover_letter_prose(p) for p in rewritten]
    except Exception:
        pass
    return paragraphs


def _tailor_one_job(
    client,
    job: dict[str, Any],
    company_research: str,
    ctx: dict[str, str],
    date_human: str,
    include_dm: bool,
    custom_instructions: str = "",
    cost_tracker: _RunCostTracker | None = None,
) -> dict[str, Any]:
    jd_text = (job.get("description_snippet") or "")[:4800]
    candidate_bank = f"{ctx.get('base_resume', '')}\n{ctx.get('portfolio_summary', '')}"
    ats_targets = extract_jd_ats_targets(jd_text, candidate_bank)
    must_kws = ats_targets.get("must_include_exact") or []
    stretch_kws = ats_targets.get("stretch_do_not_fabricate") or []

    ats_block = ""
    if must_kws:
        ats_block += (
            "\nMANDATORY ATS KEYWORD CHECKLIST (100% TRUTHFUL — Nitin genuinely has these in his profile):\n"
            f"Weave EVERY SINGLE ONE of these exact JD keywords naturally into the resume Summary, "
            f"Work Experience bullets, Project bullets, and Skills (using the JD's exact spelling so ATS parsers score 95% to 100%): "
            f"{', '.join(must_kws)}.\n"
            "Also mirror the exact role-specific wording from the Job Description's Requirements and Responsibilities wherever truthful.\n"
        )
    if stretch_kws:
        ats_block += (
            f"DO NOT FABRICATE (not in Nitin's background — leave off the resume): {', '.join(stretch_kws)}.\n"
        )

    # Put ALL static candidate context & writing guides in `system_instruction` so consecutive jobs in
    # a Lauren run share the EXACT identical prefix -> automatic 90% OFF Gemini Implicit Context Caching!
    system_inst = (
        "You are Lauren, Nitin Jeremiah Vedanand's Job Application Strategist.\n"
        "STRICT TRUTHFULNESS: NEVER invent employers, titles, dates, degrees, certifications, tools, or metrics. "
        "Draw ONLY from Nitin's base resume and 11 portfolio case studies provided below.\n"
        "ATS RESUME EXCELLENCE: Pack the 1-page resume cleanly with EVERY truthful keyword and phrase from the Job Description "
        "(across Summary, Experience bullets, Projects, and Skills) using the JD's exact spelling so it clears ATS screening at 95% to 100%.\n"
        "COVER LETTER STYLE: Sound like a genuine, grounded, easygoing NC State grad student writing directly to a real human hiring manager. "
        "Keep cover letters SHORT (180 to 235 words total across 3 crisp paragraphs), plain-spoken, warm, and effortless to read. "
        "Keep sentences short and clear (average 12 to 17 words; no 30+ word run-ons). Pick ONE concrete story from Nitin's work or ONE project and explain it simply over coffee (AT MOST 2 numbers total across the entire letter). "
        "AVOID technical jargon piles, acronym soup, press-release openers, resume regurgitating, and AI clichés "
        "(NEVER use: delve, leverage, spearhead, tapestry, landscape, synergy, multifaceted, orchestrate, propel, elevate, foster, harness, "
        "cutting edge, fast paced, game changer, seamlessly, testament to, resonate deeply, thrilled to, excited to apply, unique blend, "
        "proven track record, bridge the gap, obsessed with, passionate about, translating complex, furthermore, moreover, additionally). "
        "STRICTLY ZERO DASHES in cover letter greeting, paragraphs, closing, and LinkedIn DM: "
        "do NOT use em dashes, en dashes, or hyphens anywhere in those prose fields, and write natural numbers (e.g. 'over 50' not '52 plus'). "
        "ALWAYS include exact unique portfolio URLs from Unique Project URLs for every selected project.\n\n"
        "COVER LETTER EXAMPLE:\n"
        '- BAD (wordy/AI): "Between Flexport Atlas expanding multimodal disruption tracking and your AI customs auditing tools pushing entry error rates down to 0.2 percent, Flexport is turning global trade into a software advantage. At Amdocs, I aligned cross-functional stakeholders around OKRs and JIRA sprints to lift velocity by 25 percent..."\n'
        '- GOOD (human/clear): "I have been following what your team is building at Flexport, especially how you are taking the headache out of customs paperwork with simpler software. I am finishing my Master of Engineering Management at NC State right now, and this role caught my attention because I love untangling messy operations and making them easier for teams to run. Before grad school, I spent two years at Amdocs working closely with engineers and business leads. When our sprints started slipping, I reorganized how we assigned work so tasks matched each developer\'s strengths, which lifted our delivery speed by 25 percent and took a lot of stress off the team. I also built a logistics project in grad school focused on spotting shipping delays early before they snowball for customers. I would love to bring that practical mindset to your team and help keep things moving smoothly. Thanks for taking a look at my application, and I hope we get a chance to chat soon."\n\n'
        f"NITIN'S BASE RESUME:\n{ctx['base_resume']}\n\n"
        f"NITIN'S PORTFOLIO CASE STUDIES (pick the 3 most relevant for each role):\n{ctx.get('portfolio_compact') or ctx['portfolio_summary'][:5200]}\n\n"
        f"UNIQUE PROJECT URLS (use exact matching URL for each project):\n{ctx['project_urls']}\n\n"
        "OUTPUT SCHEMA (Return ONLY valid JSON — do NOT include education, certifications, or leadership; those are injected automatically):\n"
        '{\n'
        '  "projects_highlighted": ["Short Project Name 1", "Short Project Name 2", "Short Project Name 3"],\n'
        '  "linkedin_dm": "2-sentence friendly zero-dash LinkedIn outreach DM (or empty string if not requested)",\n'
        '  "resume": {\n'
        '    "summary": "2-line tailored ATS positioning summary mirroring exact JD role title and key truthful JD skills.",\n'
        '    "experience": [\n'
        '      {"title": "Program Manager Assistant", "company": "NC State Carmichael Facility", "location": "Raleigh, NC", "dates": "Aug 2025 - Present", "bullets": ["1 truthful tailored bullet with **bolded metrics** and exact JD keywords"]},\n'
        '      {"title": "Software Engineering Associate", "company": "Amdocs", "location": "Pune, India", "dates": "Aug 2023 - Jul 2025", "bullets": ["2 truthful tailored bullets with **bolded metrics** and exact JD keywords"]},\n'
        '      {"title": "Software Developer Intern", "company": "ECBEE Innovations Pvt Ltd", "location": "Chennai, India", "dates": "Nov 2022 - May 2023", "bullets": ["1-2 truthful tailored bullets with **bolded metrics** and exact JD keywords"]},\n'
        '      {"title": "Data Analysis Intern", "company": "Dreams Clues", "location": "Delhi, India", "dates": "Apr 2022 - May 2022", "bullets": ["1 truthful tailored bullet with **bolded metrics** and exact JD keywords"]}\n'
        '    ],\n'
        '    "projects": [\n'
        '      {"id": "exact-id-from-project_urls", "name": "Project Title", "subtitle": "Short subtitle", "url": "https://nitinjv.me/projects/<id>", "dates": "Period", "bullets": ["1 concise impact bullet with **bolded metrics** and exact JD keywords"]}\n'
        '    ],\n'
        '    "skills": [\n'
        '      {"category": "Role-Relevant Core Skills", "items": "Comma-separated exact truthful JD skills from Nitin\'s profile"},\n'
        '      {"category": "Technical & Analytics", "items": "Comma-separated exact truthful technical tools & methods from Nitin\'s profile"}\n'
        '    ]\n'
        '  },\n'
        '  "cover_letter": {\n'
        '    "greeting": "Hi <Company> team,",\n'
        '    "paragraphs": [\n'
        '      "Paragraph 1 (2-3 short plain sentences): Genuine reason for applying referencing one real thing about their work. ZERO DASHES.",\n'
        '      "Paragraph 2 (3-4 short plain sentences): One clear real story from Nitin\'s work or portfolio (max 2 numbers total). ZERO DASHES.",\n'
        '      "Paragraph 3 (2 short warm sentences): How Nitin hopes to help + simple human close. ZERO DASHES."\n'
        '    ],\n'
        '    "closing": "Best,"\n'
        '  }\n'
        '}'
    )
    faith_note = (
        "\nFAITH-BASED ORGANIZATION PRIORITY: This is a high-priority faith-based / Christian organization for Nitin. "
        "Naturally and authentically connect Nitin's real ministry and community service from his profile "
        "(Student Leader & Worship Team Member at Ignite Campus Ministry and CityMovement Church in Raleigh, "
        "Worship Team & Pastoral Care at Zealous Community, Centre Lead at ANOKHA-NGO) "
        "with how he works with people and teams. Keep it warm, genuine, plain-spoken, and never preachy or cliche.\n"
        if job.get("is_christian_org")
        else ""
    )
    dm_note = "Include a 2-sentence plain, friendly zero-dash LinkedIn outreach DM." if include_dm else 'Set "linkedin_dm" to "".'
    top5_projects = _rank_top_projects_for_jd(ctx.get("portfolio_projects") or [], job.get("title", ""), jd_text, top_k=5)
    top5_hint = f"- Pre-Ranked Top 5 Relevant Projects (pick your best 3 from these): {', '.join(top5_projects)}\n" if top5_projects else ""
    tweak_block = (
        f"\nUSER'S SPECIFIC TWEAK INSTRUCTIONS (HIGHEST PRIORITY — apply faithfully while staying 100% truthful to Nitin's real facts):\n"
        f"{custom_instructions.strip()[:900]}\n"
        if (custom_instructions or "").strip()
        else ""
    )
    prompt = (
        f"Tailor a 1-page ATS-optimized resume JSON and a short, genuinely human ZERO-DASH cover letter JSON for:\n"
        f"- Company: {job['company']}\n"
        f"- Role: {job['title']}\n"
        f"- Location: {job['location']}\n"
        f"- Track: {job['track']}\n"
        f"{top5_hint}"
        f"- LinkedIn DM: {dm_note}{faith_note}{tweak_block}\n"
        f"- Job Description & Requirements:\n{jd_text}\n"
        f"{ats_block}"
        f"Live Company Research for {job['company']}:\n{company_research}\n\n"
        "Return ONLY the valid JSON object matching the schema."
    )
    last_err: Exception | None = None
    parsed: dict[str, Any] = {}
    tailor_model = _resolve_tailor_model()
    for attempt in range(2):
        try:
            inter = client.interactions.create(
                model=tailor_model,
                system_instruction=system_inst,
                input=prompt,
                generation_config={"thinking_level": _thinking_level_for(tailor_model, prefer_minimal=False)},
                store=False,
            )
            if cost_tracker:
                cost_tracker.record(
                    tailor_model,
                    inter,
                    len(system_inst) + len(prompt),
                    len(inter.output_text or ""),
                )
            parsed = _extract_json_block(inter.output_text)
            if not isinstance(parsed, dict) or "resume" not in parsed or "cover_letter" not in parsed:
                raise ValueError("Missing 'resume' or 'cover_letter' keys in model JSON")
            break
        except Exception as exc:
            last_err = exc
            if attempt == 0:
                time.sleep(2.0)
    else:
        raise RuntimeError(f"Tailoring failed for {job.get('company')} - {job.get('title')}: {last_err}")

    res_obj = parsed["resume"]
    res_obj["header"] = HEADER_INFO
    res_obj.setdefault("education", STATIC_EDUCATION)
    res_obj.setdefault("certifications", STATIC_CERTIFICATIONS)
    res_obj.setdefault("leadership", STATIC_LEADERSHIP)
    # Always enforce verified static Education & Certifications so zero typos ever sneak in
    if not res_obj.get("education"):
        res_obj["education"] = STATIC_EDUCATION
    if not res_obj.get("certifications"):
        res_obj["certifications"] = STATIC_CERTIFICATIONS
    if not res_obj.get("leadership"):
        res_obj["leadership"] = STATIC_LEADERSHIP
    # Post-tailor ATS safety net: guarantee ZERO truthful JD keywords were dropped!
    if jd_text:
        weave_missing_truthful_keywords(res_obj, jd_text, candidate_bank)

    cl_obj = parsed["cover_letter"]
    cl_obj["header"] = HEADER_INFO
    cl_obj["company"] = job["company"]
    cl_obj["role"] = job["title"]
    cl_obj["date"] = date_human
    cl_obj["greeting"] = sanitize_cover_letter_prose(cl_obj.get("greeting") or f"Hi {job['company']} team,")
    cl_paras = [sanitize_cover_letter_prose(p) for p in (cl_obj.get("paragraphs") or []) if str(p or "").strip()]
    # Smart severity gate: ONLY invoke 2nd-pass humanizer when real clichés / >305w / dense prose occurred!
    cl_quality = check_cover_letter_human_quality(cl_paras)
    needs_polish, polish_reasons = _cover_letter_needs_polish(cl_quality, cl_paras)
    if needs_polish:
        if cost_tracker:
            cost_tracker.note_polish(True)
        cl_paras = _polish_cover_letter_human(
            client,
            job["company"],
            job["title"],
            cl_paras,
            polish_reasons,
            bool(job.get("is_christian_org")),
            cost_tracker=cost_tracker,
        )
    elif cost_tracker:
        cost_tracker.note_polish(False)
    cl_obj["paragraphs"] = cl_paras
    cl_obj["closing"] = sanitize_cover_letter_prose(cl_obj.get("closing") or "Best,")

    dm = sanitize_cover_letter_prose(parsed.get("linkedin_dm") or "") if include_dm else ""
    return {
        "projects_highlighted": parsed.get("projects_highlighted") or [p.get("name", "") for p in res_obj.get("projects", [])],
        "linkedin_dm": dm,
        "spec": {
            "company": job["company"],
            "role": job["title"],
            "jd_text": jd_text,
            "resume": res_obj,
            "cover_letter": cl_obj,
        },
    }


def _build_sheet_feedback_summary(
    skipped_company_counts: dict[str, int],
    skipped_titles: list[str],
    rejected_companies: list[str],
    active_applied_counts: dict[str, int],
) -> str:
    """Build compact ~500-char preference feedback block from Nitin's Live Sheet clicks."""
    lines: list[str] = []
    freq_skipped = [c for c, n in sorted(skipped_company_counts.items(), key=lambda kv: -kv[1]) if n >= 2][:10]
    if freq_skipped:
        lines.append(
            f"- Companies Nitin repeatedly Skipped (demote -1.2 / avoid unless Faith-Based): {', '.join(freq_skipped)}"
        )
    if skipped_titles:
        sample = list(dict.fromkeys(skipped_titles))[:10]
        lines.append(
            f"- Recent role titles Nitin Skipped (avoid similar roles/specializations): {'; '.join(sample)}"
        )
    if rejected_companies:
        rej_uniq = list(dict.fromkeys(rejected_companies))[:12]
        lines.append(
            f"- Companies that rejected Nitin in the last 60 days (demote -0.8 unless Faith-Based or a clearly different team): {', '.join(rej_uniq)}"
        )
    busy_cos = [c for c, n in sorted(active_applied_counts.items(), key=lambda kv: -kv[1]) if n >= 2][:8]
    if busy_cos:
        lines.append(
            f"- Companies where Nitin already has 2+ active applications in flight (only include if exceptional Grad/APM fit): {', '.join(busy_cos)}"
        )
    return "\n".join(lines)[:720]


def _fetch_sheet_intelligence() -> dict[str, Any]:
    """
    Single Live Sheet read (`Applications!A2:P2000`) returning:
      - urls: set[str] (normalized seen URLs)
      - role_keys: set[tuple[str, str]] (seen canonical company+title keys)
      - feedback_summary: str (Skipped/Rejected preference feedback for Lauren's scorer)
      - stale_to_apply_rows: list[dict] (To Apply rows >= 1 day old for the 9 AM closed-link sweeper)
    """
    empty: dict[str, Any] = {
        "urls": set(),
        "role_keys": set(),
        "feedback_summary": "",
        "stale_to_apply_rows": [],
    }
    sa_raw = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON", "").strip()
    if not sa_raw:
        return empty
    try:
        from google.oauth2 import service_account
        from googleapiclient.discovery import build

        sa_info = json.loads(sa_raw)
        creds = service_account.Credentials.from_service_account_info(
            sa_info,
            scopes=["https://www.googleapis.com/auth/spreadsheets.readonly"],
        )
        sheets = build("sheets", "v4", credentials=creds, cache_discovery=False)
        resp = sheets.spreadsheets().values().get(
            spreadsheetId=DEFAULT_TRACKER_SHEET_ID,
            range="Applications!A2:P2000",
        ).execute()

        urls: set[str] = set()
        role_keys: set[tuple[str, str]] = set()
        skipped_company_counts: dict[str, int] = {}
        skipped_titles: list[str] = []
        rejected_companies: list[str] = []
        active_applied_counts: dict[str, int] = {}
        stale_to_apply_rows: list[dict[str, Any]] = []
        today = _now_eastern().date()

        for row_num, row in enumerate(resp.get("values", []), start=2):
            applied_raw = str(row[0]).strip().lower() if len(row) > 0 else ""
            status_raw = str(row[1]).strip() if len(row) > 1 else ""
            status_low = status_raw.lower()
            date_found = str(row[2]).strip()[:10] if len(row) > 2 else ""
            comp = str(row[3]).strip() if len(row) > 3 else ""
            title = str(row[4]).strip() if len(row) > 4 else ""
            notes = str(row[14]).strip() if len(row) > 14 else ""
            raw_url = str(row[15]).strip() if len(row) > 15 else ""

            if comp and title:
                rkey = canonical_role_key(comp, title)
                if rkey[0] and rkey[1]:
                    role_keys.add(rkey)
            if raw_url:
                norm = normalize_url(raw_url)
                if norm:
                    urls.add(norm)

            # Skip auto-swept closed rows when learning user taste!
            if status_low == "skipped" and "closed" not in notes.lower() and "auto-skipped" not in notes.lower() and "auto-swept" not in notes.lower():
                if comp:
                    skipped_company_counts[comp] = skipped_company_counts.get(comp, 0) + 1
                if title:
                    skipped_titles.append(title)
            elif status_low == "rejected":
                # Check if rejection happened within last 60 days
                recent_rej = True
                dm = re.search(r"(20\d{2}-\d{2}-\d{2})", f"{notes} {date_found}")
                if dm:
                    try:
                        recent_rej = (today - dt.date.fromisoformat(dm.group(1))).days <= 60
                    except Exception:
                        recent_rej = True
                if recent_rej and comp:
                    rejected_companies.append(comp)
            elif applied_raw in ("true", "yes", "1") or status_low in ("applied", "assessment", "interview", "offer"):
                if comp:
                    active_applied_counts[comp] = active_applied_counts.get(comp, 0) + 1
            elif raw_url and status_low in ("", "to apply", "new"):
                # Eligible for 9 AM closed-posting sweep if Date Found is at least 1 day old
                age_days = 0
                try:
                    if date_found and len(date_found) == 10:
                        age_days = (today - dt.date.fromisoformat(date_found)).days
                except Exception:
                    age_days = 0
                if age_days >= 1:
                    stale_to_apply_rows.append({
                        "row": row_num,
                        "company": comp,
                        "title": title,
                        "url": raw_url,
                        "date_found": date_found,
                    })

        # Sweep oldest unapplied rows first (cap 45 per morning so sweep finishes in ~3-5s)
        stale_to_apply_rows.sort(key=lambda x: (x.get("date_found") or "9999-99-99", x["row"]))
        feedback_summary = _build_sheet_feedback_summary(
            skipped_company_counts,
            list(reversed(skipped_titles)),
            list(reversed(rejected_companies)),
            active_applied_counts,
        )
        return {
            "urls": urls,
            "role_keys": role_keys,
            "feedback_summary": feedback_summary,
            "stale_to_apply_rows": stale_to_apply_rows[:45],
        }
    except Exception as exc:
        _log(f"Sheet intelligence read skipped: {str(exc)[:120]}")
        return empty


def _fetch_sheet_seen_data() -> tuple[set[str], set[tuple[str, str]]]:
    """Backwards-compatible wrapper returning (seen_urls, seen_role_keys)."""
    intel = _fetch_sheet_intelligence()
    return intel["urls"], intel["role_keys"]


def _sweep_closed_to_apply_rows(stale_rows: list[dict[str, Any]], date_str: str) -> dict[str, Any]:
    """
    9 AM Automatic Dead-Link Sweeper:
    Checks stale (>=1d old) To Apply rows using ATS-native public JSON APIs and auto-skips confirmed closed links!
    """
    if not stale_rows:
        return {"checked": 0, "closed_count": 0, "closed_companies": []}
    try:
        from loft_server import _check_job_links_batch, _skip_sheet_rows_batch  # Lazy import, zero circularity

        check_res = _check_job_links_batch(
            [{"row": r["row"], "url": r["url"]} for r in stale_rows],
            force=True,
        )
        res_map = check_res.get("results") or {}
        closed_rows: list[int] = []
        closed_companies: list[str] = []
        for r in stale_rows:
            st = (res_map.get(str(r["row"])) or {}).get("status")
            if st == "closed":
                closed_rows.append(int(r["row"]))
                if r.get("company"):
                    closed_companies.append(str(r["company"]))
        swept = 0
        if closed_rows:
            swept = _skip_sheet_rows_batch(closed_rows, note=f"Auto-swept closed posting on {date_str}")
        return {
            "checked": len(stale_rows),
            "closed_count": swept,
            "closed_companies": list(dict.fromkeys(closed_companies))[:12],
        }
    except Exception as exc:
        _log(f"  Dead-link sweep warning: {str(exc)[:120]}")
        return {"checked": 0, "closed_count": 0, "closed_companies": []}


def _inject_run_summary_into_email_html(
    email_html: str,
    cost_stats: dict[str, Any] | None,
    sweep_stats: dict[str, Any] | None,
) -> str:
    """Append a crisp Efficiency & Queue Hygiene card into the morning digest HTML email."""
    cs = cost_stats or {}
    sw = sweep_stats or {}
    if not cs and not sw:
        return email_html

    cost_usd = float(cs.get("cost_usd") or 0.0)
    cache_pct = int(cs.get("cache_hit_pct") or 0)
    p_skip = int(cs.get("polish_skipped") or 0)
    p_trig = int(cs.get("polish_triggered") or 0)
    p_tot = p_skip + p_trig
    closed_cnt = int(sw.get("closed_count") or 0)
    checked_cnt = int(sw.get("checked") or 0)
    closed_cos = sw.get("closed_companies") or []
    pricing_notice = str(cs.get("pricing_notice") or "").strip()

    bits = [f"💰 Est. Gemini Cost: <strong>${cost_usd:.3f}</strong>"]
    if cs.get("input_tokens"):
        bits.append(f"⚡ Cache Hit: <strong>{cache_pct}%</strong>")
    if p_tot > 0:
        bits.append(f"📝 Smart Polish Saved: <strong>{p_skip}/{p_tot}</strong>")
    if checked_cnt > 0:
        if closed_cnt > 0:
            cos_txt = f" ({', '.join(closed_cos[:5])}{'…' if len(closed_cos) > 5 else ''})" if closed_cos else ""
            bits.append(f"🧹 Auto-Cleaned Closed Links: <strong>{closed_cnt}</strong>{cos_txt}")
        else:
            bits.append(f"🧹 Dead-Link Sweep: <strong>0 closed</strong> ({checked_cnt} checked)")

    notice_html = (
        f'<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:#fef3c7;color:#92400e;font-size:12px;">⚠️ {pricing_notice}</div>'
        if pricing_notice
        else ""
    )
    card_html = (
        '<div style="margin:18px auto 10px;max-width:720px;padding:12px 16px;border-radius:12px;'
        'background:#f8fafc;border:1px solid #e2e8f0;font-family:Segoe UI,Arial,sans-serif;font-size:12.5px;color:#334155;">'
        f'<div style="font-weight:700;color:#0f172a;margin-bottom:4px;">🤖 Lauren Run Efficiency &amp; Queue Hygiene</div>'
        f'<div>{" &nbsp;•&nbsp; ".join(bits)}</div>'
        f"{notice_html}"
        "</div>"
    )
    if "</body>" in email_html:
        return email_html.replace("</body>", f"{card_html}\n</body>", 1)
    return email_html + "\n" + card_html


def _upload_pdfs_to_github_branch(date_str: str, jobs: list[dict[str, Any]]) -> tuple[int, str, str]:
    """
    Upload rendered 1-page PDFs permanently to the orphan `pdfs` branch on GitHub via REST API.
    100% free, permanent across Render sleeps/redeploys, and pushing to `pdfs` never triggers Render/Pages builds!
    Returns (uploaded_count, folder_url, status_note).
    """
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    if not token:
        return (0, "", "GITHUB_TOKEN not set")
    repo = os.environ.get("GITHUB_REPO", "NitinJV18/JobAgent").strip()
    branch = os.environ.get("GITHUB_PDF_BRANCH", "pdfs").strip() or "pdfs"
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Lauren-JobAgent-Cloud",
    }

    uploaded = 0
    errors = 0
    folder_url = f"https://github.com/{repo}/tree/{branch}/{date_str}"

    for j in jobs:
        j["drive_folder_url"] = folder_url
        for key, url_key in (("resume_pdf", "resume_drive_url"), ("cover_letter_pdf", "cover_letter_drive_url")):
            p = j.get(key)
            if not p or not Path(p).exists():
                continue
            path_obj = Path(p).resolve()
            rel = path_obj.relative_to(OUTPUT_DIR.resolve()).as_posix()
            quoted_rel = urllib.parse.quote(rel, safe="/")
            api_url = f"https://api.github.com/repos/{repo}/contents/{quoted_rel}"

            # Check if file already exists on branch so PUT updates cleanly with sha
            existing_sha = None
            try:
                get_req = urllib.request.Request(f"{api_url}?ref={urllib.parse.quote(branch)}", headers=headers, method="GET")
                with urllib.request.urlopen(get_req, timeout=15) as r:
                    existing_sha = json.loads(r.read().decode("utf-8")).get("sha")
            except urllib.error.HTTPError:
                existing_sha = None
            except Exception:
                existing_sha = None

            payload: dict[str, Any] = {
                "message": f"Add tailored PDF {date_str}: {path_obj.name}",
                "content": base64.b64encode(path_obj.read_bytes()).decode("ascii"),
                "branch": branch,
            }
            if existing_sha:
                payload["sha"] = existing_sha

            try:
                put_req = urllib.request.Request(
                    api_url,
                    data=json.dumps(payload).encode("utf-8"),
                    headers={**headers, "Content-Type": "application/json"},
                    method="PUT",
                )
                with urllib.request.urlopen(put_req, timeout=25) as r:
                    r.read()
                j[url_key] = f"https://raw.githubusercontent.com/{repo}/{branch}/{quoted_rel}"
                uploaded += 1
            except Exception as exc:
                errors += 1
                _log(f"  GitHub PDF upload warning ({path_obj.name}): {str(exc)[:120]}")

    note = f"uploaded {uploaded} PDFs permanently to github:{repo}@{branch}" + (f" ({errors} failed)" if errors else "")
    return (uploaded, folder_url, note)


def _sync_google_workspace_service_account(
    date_str: str,
    jobs: list[dict[str, Any]],
) -> dict[str, Any]:
    """Cloud Google Sheets sync + permanent GitHub `pdfs` branch storage (fallback: Render HTTPS)."""
    sa_raw = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON", "").strip()
    public_base = os.environ.get("PUBLIC_LOFT_URL", "https://jobagent-inj9.onrender.com").rstrip("/")
    day_folder_url = f"https://drive.google.com/drive/folders/{DEFAULT_DRIVE_ROOT_ID}"

    def _attach_render_pdf_links() -> None:
        for j in jobs:
            j.setdefault("drive_folder_url", day_folder_url)
            for key, url_key in (("resume_pdf", "resume_drive_url"), ("cover_letter_pdf", "cover_letter_drive_url")):
                if j.get(url_key):
                    continue
                p = j.get(key)
                if p and Path(p).exists():
                    rel = Path(p).resolve().relative_to(OUTPUT_DIR.resolve()).as_posix()
                    quoted_rel = urllib.parse.quote(rel, safe="/")
                    j[url_key] = f"{public_base}/pdfs/{quoted_rel}"

    # 1. Permanent PDF storage: prefer GitHub orphan `pdfs` branch when GITHUB_TOKEN is configured!
    uploaded = 0
    drive_note = "serving PDFs via Render HTTPS + permanent email ZIP"
    if os.environ.get("GITHUB_TOKEN", "").strip():
        gh_up, gh_folder, gh_note = _upload_pdfs_to_github_branch(date_str, jobs)
        uploaded = gh_up
        drive_note = gh_note
        if gh_up > 0 and gh_folder:
            day_folder_url = gh_folder
        _attach_render_pdf_links()
        _log(f"[5/6] Permanent PDF storage: {gh_note}")

    if not sa_raw:
        _attach_render_pdf_links()
        return {"enabled": False, "uploaded_pdfs": uploaded, "drive_note": drive_note, "reason": "GOOGLE_SERVICE_ACCOUNT_JSON not configured"}

    try:
        from google.oauth2 import service_account
        from googleapiclient.discovery import build
        from googleapiclient.http import MediaFileUpload
    except ImportError as exc:
        _attach_render_pdf_links()
        return {"enabled": False, "uploaded_pdfs": uploaded, "drive_note": drive_note, "reason": f"Missing google-api-python-client: {exc}"}

    sa_info = json.loads(sa_raw)
    scopes = [
        "https://www.googleapis.com/auth/drive",
        "https://www.googleapis.com/auth/spreadsheets",
    ]
    creds = service_account.Credentials.from_service_account_info(sa_info, scopes=scopes)
    sheets = build("sheets", "v4", credentials=creds, cache_discovery=False)

    # Optional legacy Service Account Shared Drive upload (only if GitHub PDF storage wasn't used)
    enable_drive_upload = (
        uploaded == 0
        and os.environ.get("ENABLE_SERVICE_ACCOUNT_DRIVE_UPLOAD", "").strip().lower() == "true"
    )

    if enable_drive_upload:
        try:
            drive = build("drive", "v3", credentials=creds, cache_discovery=False)
            q = (
                f"name = '{date_str}' and mimeType = 'application/vnd.google-apps.folder' "
                f"and '{DEFAULT_DRIVE_ROOT_ID}' in parents and trashed = false"
            )
            found = drive.files().list(q=q, fields="files(id,name)").execute().get("files", [])
            if found:
                day_folder_id = found[0]["id"]
            else:
                meta = {
                    "name": date_str,
                    "mimeType": "application/vnd.google-apps.folder",
                    "parents": [DEFAULT_DRIVE_ROOT_ID],
                }
                day_folder_id = drive.files().create(body=meta, fields="id").execute()["id"]

            day_folder_url = f"https://drive.google.com/drive/folders/{day_folder_id}"
            for j in jobs:
                j["drive_folder_url"] = day_folder_url
                for key, url_key in (("resume_pdf", "resume_drive_url"), ("cover_letter_pdf", "cover_letter_drive_url")):
                    p = j.get(key)
                    if not p or not Path(p).exists():
                        continue
                    fname = Path(p).name
                    media = MediaFileUpload(p, mimetype="application/pdf", resumable=False)
                    fobj = drive.files().create(
                        body={"name": fname, "parents": [day_folder_id]},
                        media_body=media,
                        fields="id",
                    ).execute()
                    j[url_key] = f"https://drive.google.com/file/d/{fobj['id']}/view"
                    uploaded += 1
            drive_note = f"uploaded {uploaded} PDFs to Drive"
        except Exception as drive_exc:
            drive_note = f"Drive upload skipped ({str(drive_exc)[:120]}); serving PDFs via Render + ZIP"
            _log(drive_note)
            _attach_render_pdf_links()
    elif uploaded == 0:
        _attach_render_pdf_links()

    # 2. Always sync Live Google Sheet Tracker (Sheets API uses zero Drive storage quota!)
    sheet_appended = 0
    total_sheet_rows = 0
    sheet_note = "ok"
    try:
        existing_resp = sheets.spreadsheets().values().get(
            spreadsheetId=DEFAULT_TRACKER_SHEET_ID,
            range="Applications!A2:P2000",
        ).execute()
        existing_rows = existing_resp.get("values", [])
        existing_urls = {
            normalize_url(str(r[15]).strip())
            for r in existing_rows
            if len(r) > 15 and str(r[15]).strip()
        }
        # Find the last row with an actual job (Company in Col D or URL in Col P)
        # so pre-formatted FALSE checkboxes in A17:A500 never push new rows down to row 501!
        last_filled_row = 1
        filled_count = 0
        for idx_r, r in enumerate(existing_rows, start=2):
            if (len(r) > 3 and str(r[3]).strip()) or (len(r) > 15 and str(r[15]).strip()):
                last_filled_row = idx_r
                filled_count += 1

        def _hl(url: str, label: str) -> str:
            if not url:
                return ""
            return f'=HYPERLINK("{url.replace(chr(34), chr(34)*2)}", "{label}")'

        new_rows = []
        for j in sorted(jobs, key=lambda x: float(x.get("match_score", 0)), reverse=True):
            url = (j.get("url") or "").strip()
            norm_u = normalize_url(url)
            if not norm_u or norm_u in existing_urls:
                continue
            existing_urls.add(norm_u)
            ats = f"{j['ats_match_pct']}%" if j.get("ats_match_pct") is not None else ""
            new_rows.append([
                False,
                "To Apply",
                date_str,
                j.get("company", ""),
                j.get("title", ""),
                _hl(url, "Apply ->"),
                _hl(j.get("resume_drive_url", ""), "Resume PDF"),
                _hl(j.get("cover_letter_drive_url", ""), "Cover Letter PDF"),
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
            next_row = last_filled_row + 1
            sheets.spreadsheets().values().update(
                spreadsheetId=DEFAULT_TRACKER_SHEET_ID,
                range=f"Applications!A{next_row}",
                valueInputOption="USER_ENTERED",
                body={"values": new_rows},
            ).execute()
            sheet_appended = len(new_rows)
        total_sheet_rows = filled_count + sheet_appended
    except Exception as sh_exc:
        sheet_note = f"Sheets sync warning: {str(sh_exc)[:140]}"
        _log(sheet_note)

    return {
        "enabled": True,
        "drive_folder_url": day_folder_url,
        "uploaded_pdfs": uploaded,
        "drive_note": drive_note,
        "sheet_rows_appended": sheet_appended,
        "total_sheet_rows": total_sheet_rows,
        "sheet_note": sheet_note,
    }


def _mem_mb() -> float:
    try:
        import resource  # Linux / Render

        return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 1)
    except Exception:
        return 0.0


def _log(msg: str) -> None:
    mb = _mem_mb()
    tag = f" | peak_ram={mb}MB" if mb > 0 else ""
    print(f"[LAUREN{tag}] {msg}", flush=True)


def _send_email_https_or_smtp(subject: str, html_body: str, zip_path: Path | None = None) -> dict[str, Any]:
    """
    Send HTML digest + ZIP attachment.
    Priority:
      1. Resend HTTPS API (Port 443 — works 100% on Render Free tier where SMTP ports are blocked!)
      2. Custom HTTPS Email Webhook (e.g., Google Apps Script Gmail relay over Port 443)
      3. Gmail SMTP SSL (Port 465 — works locally or on Render Paid plans)
    """
    recipient = os.environ.get("RECIPIENT_EMAIL", DEFAULT_RECIPIENT).strip()

    # 1. Resend HTTPS API (Recommended for Render Free tier)
    resend_key = os.environ.get("RESEND_API_KEY", "").strip()
    if resend_key:
        from_addr = os.environ.get("RESEND_FROM", "Lauren JobAgent <onboarding@resend.dev>").strip()
        payload: dict[str, Any] = {
            "from": from_addr,
            "to": [recipient],
            "subject": subject,
            "html": html_body,
        }
        if zip_path and zip_path.exists():
            payload["attachments"] = [{
                "filename": zip_path.name,
                "content": base64.b64encode(zip_path.read_bytes()).decode("ascii"),
            }]
        req = urllib.request.Request(
            "https://api.resend.com/emails",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {resend_key}",
                "Content-Type": "application/json",
                "User-Agent": "Lauren-JobAgent/2.0",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                body = json.loads(resp.read().decode("utf-8", errors="ignore"))
                _log(f"Resend HTTPS email sent! id={body.get('id')}")
                return {"sent": True, "provider": "resend_https", "to": recipient, "id": body.get("id")}
        except urllib.error.HTTPError as e:
            err_txt = e.read().decode("utf-8", errors="ignore")
            _log(f"Resend HTTP error {e.code}: {err_txt}")
            return {"sent": False, "provider": "resend_https", "error": f"HTTP {e.code}: {err_txt[:300]}"}
        except Exception as e:
            _log(f"Resend error: {e}")
            return {"sent": False, "provider": "resend_https", "error": str(e)}

    # 2. Optional HTTPS Email Webhook (e.g., Google Apps Script relay)
    webhook_url = os.environ.get("EMAIL_WEBHOOK_URL", "").strip()
    if webhook_url:
        payload = {"to": recipient, "subject": subject, "html": html_body}
        if zip_path and zip_path.exists():
            payload["zip_name"] = zip_path.name
            payload["zip_base64"] = base64.b64encode(zip_path.read_bytes()).decode("ascii")
        req = urllib.request.Request(
            webhook_url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                _log(f"Webhook email sent! status={resp.status}")
                return {"sent": True, "provider": "https_webhook", "to": recipient}
        except Exception as e:
            _log(f"Webhook error: {e}")
            return {"sent": False, "provider": "https_webhook", "error": str(e)}

    # 3. Gmail SMTP SSL fallback (works locally or on Render Paid; blocked on Render Free)
    gmail_user = os.environ.get("GMAIL_USER", DEFAULT_RECIPIENT).strip()
    app_pass = os.environ.get("GMAIL_APP_PASSWORD", "").strip().replace(" ", "")
    if not app_pass:
        return {"sent": False, "reason": "No RESEND_API_KEY, EMAIL_WEBHOOK_URL, or GMAIL_APP_PASSWORD configured"}

    msg = MIMEMultipart()
    msg["From"] = f"Lauren (JobAgent) <{gmail_user}>"
    msg["To"] = recipient
    msg["Subject"] = subject
    msg.attach(MIMEText(html_body, "html", "utf-8"))
    if zip_path and zip_path.exists():
        part = MIMEApplication(zip_path.read_bytes(), Name=zip_path.name)
        part["Content-Disposition"] = f'attachment; filename="{zip_path.name}"'
        msg.attach(part)

    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=15) as server:
            server.login(gmail_user, app_pass)
            server.sendmail(gmail_user, [recipient], msg.as_string())
        _log("Gmail SMTP email sent!")
        return {"sent": True, "provider": "gmail_smtp", "to": recipient}
    except Exception as e:
        hint = "Render Free tier blocks outbound SMTP ports 465/587 — add a free RESEND_API_KEY in Render Environment to send over HTTPS port 443!"
        _log(f"SMTP failed ({e}). {hint}")
        return {"sent": False, "provider": "gmail_smtp", "error": f"{e}. {hint}"}


def _now_eastern() -> dt.datetime:
    if ZoneInfo is not None:
        try:
            return dt.datetime.now(ZoneInfo("America/New_York"))
        except Exception:
            pass
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=-5)))


def _is_within_hours(posted_text: str, published_at: str, max_hours: int) -> bool:
    """Strictly verify a Handshake posting timestamp/label is genuinely within `max_hours` hours (zero undated pass-through)."""
    now = dt.datetime.now(dt.timezone.utc)
    if published_at:
        parsed = parse_iso_dt(published_at)
        if parsed:
            age_h = (now - parsed).total_seconds() / 3600.0
            return 0 <= age_h <= max_hours + 0.5
    txt = (posted_text or "").strip().lower()
    if not txt:
        return False  # STRICT 24h rule: never let undated evergreen postings slip through!
    if any(k in txt for k in ("just now", "today", "moment", "minute", "min ago", "mins ago", "less than an hour")):
        return True
    m_hr = re.search(r"(\d+)\s*(?:h|hr|hrs|hour|hours)\s*ago", txt)
    if m_hr:
        return int(m_hr.group(1)) <= max_hours
    if "yesterday" in txt:
        return max_hours >= 24 and _now_eastern().hour < 12
    m_day = re.search(r"(\d+)\s*(?:d|day|days)\s*ago", txt)
    if m_day:
        return int(m_day.group(1)) * 24 <= max_hours
    if any(k in txt for k in ("week", "month", "year")):
        return False
    # Strip "Posted on " / "Posted " prefix before parsing calendar dates strictly against Eastern Time
    clean_dt = re.sub(r"^posted\s+(?:on\s+)?", "", txt).replace(".", "").strip()
    now_et = _now_eastern()
    today_et = now_et.date()
    max_days_back = 0 if (max_hours <= 24 and now_et.hour >= 12) else max(1, max_hours // 24)
    for fmt in ("%b %d, %Y", "%B %d, %Y", "%b %d %Y", "%B %d %Y", "%m/%d/%Y", "%m/%d/%y", "%Y-%m-%d"):
        try:
            d = dt.datetime.strptime(clean_dt.title(), fmt).date()
            return 0 <= (today_et - d).days <= max_days_back
        except Exception:
            pass
    for fmt in ("%b %d", "%B %d"):
        try:
            d = dt.datetime.strptime(f"{clean_dt.title()} {today_et.year}", f"{fmt} %Y").date()
            return 0 <= (today_et - d).days <= max_days_back
        except Exception:
            pass
    return False


def _filter_imported_jobs(
    import_path: Path,
    default_hours: int,
    seen_urls: set[str],
    seen_role_keys: set[tuple[str, str]] | None = None,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Filter jobs imported from logged-in Handshake through Lauren's exact 24h, anti-repost dedupe, grad, and visa filters."""
    raw = json.loads(import_path.read_text(encoding="utf-8"))
    items = raw.get("jobs") if isinstance(raw, dict) else raw
    if not isinstance(items, list):
        items = []
    source_name = str((raw.get("source") if isinstance(raw, dict) else "") or "handshake").strip()
    max_hours = int((raw.get("hours") if isinstance(raw, dict) else None) or default_hours or 24)
    single_job = bool(raw.get("single_job")) if isinstance(raw, dict) else False

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    filtered: list[dict[str, Any]] = []
    batch_seen: set[str] = set()
    batch_roles: set[tuple[str, str]] = set()
    prior_roles = seen_role_keys or set()
    stats = {"received": len(items), "skipped_old": 0, "skipped_seen": 0, "skipped_filter": 0, "kept": 0}

    for item in items:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        company = str(item.get("company") or "").strip()
        title = str(item.get("title") or "").strip()
        location = str(item.get("location") or "United States").strip() or "United States"
        desc = str(item.get("description") or item.get("description_snippet") or "").strip()
        posted_text = str(item.get("posted_text") or "").strip()
        published_at = str(item.get("published_at") or "").strip()
        sponsorship = str(item.get("sponsorship_hint") or "").strip()

        if not title or not url:
            stats["skipped_filter"] += 1
            continue
        norm = normalize_url(url)
        rkey = canonical_role_key(company, title)
        if not norm or norm in batch_seen or norm in seen_urls or (rkey[0] and rkey[1] and (rkey in batch_roles or rkey in prior_roles)):
            stats["skipped_seen"] += 1
            continue
        if not single_job and not _is_within_hours(posted_text, published_at, max_hours):
            stats["skipped_old"] += 1
            continue
        if re.search(r"does\s+not\s+(?:offer\s+)?sponsor|will\s+not\s+sponsor|no\s+sponsorship", sponsorship, re.I):
            stats["skipped_filter"] += 1
            continue

        rec = make_job_record(
            source=source_name,
            company=company or "Company",
            title=title,
            location=location,
            url=url,
            published_at=published_at or now_iso,
            desc=desc or f"{title} at {company} ({location}). Handshake campus posting ({posted_text or 'recent'}).",
            sponsorship_hint=sponsorship,
        )
        # If user explicitly clicked "+1 Job" on 1 specific Handshake job, keep it even if title uses unusual wording
        # (still never bypass hard US-citizenship / no-sponsorship check!).
        if rec is None and single_job:
            from ats_sources import HARD_EXCLUDE_JD_REGEX

            if not HARD_EXCLUDE_JD_REGEX.search(desc or ""):
                rec = {
                    "source": source_name,
                    "company": company or "Company",
                    "title": title,
                    "location": location,
                    "nc_local": any(k in location.lower() for k in ("raleigh", "durham", "cary", "charlotte", "north carolina", ", nc")),
                    "is_christian_org": bool(item.get("is_christian_org")) or bool(CHRISTIAN_ORG_REGEX.search(company or "") or CHRISTIAN_ORG_REGEX.search((desc or "")[:700])),
                    "is_grad_role": is_grad_or_early_career(title, desc) or True,
                    "is_senior_role": is_senior_edge_title(title),
                    "url": url,
                    "published_at": published_at or now_iso,
                    "min_yoe_detected": None,
                    "tier": "Bullseye Fit",
                    "sponsorship_hint": sponsorship or "Campus Handshake posting",
                    "description_snippet": (desc or "")[:2800],
                }
        if rec is None:
            stats["skipped_filter"] += 1
            continue

        if bool(item.get("is_christian_org")) or bool(CHRISTIAN_ORG_REGEX.search(company or "") or CHRISTIAN_ORG_REGEX.search((desc or "")[:700])):
            rec["is_christian_org"] = True
            rec["tier"] = "Bullseye Fit"
        # Handshake postings are campus/grad-targeted by nature — give non-senior roles grad priority!
        if not rec.get("is_senior_role"):
            rec["is_grad_role"] = True
            rec["tier"] = "Bullseye Fit"
        rec["normalized_url"] = norm
        rec["already_seen"] = False
        batch_seen.add(norm)
        if rkey[0] and rkey[1]:
            batch_roles.add(rkey)
        filtered.append(rec)
        stats["kept"] += 1

    return filtered, stats


def run_lauren_cloud(hours: int = 24, include_seen_fallback: bool = False) -> dict[str, Any]:
    """Execute Lauren's complete cloud pipeline and emit real-time 3D Cozy Loft animations."""
    now_et = _now_eastern()
    date_str = now_et.date().isoformat()
    date_human = now_et.strftime("%B %d, %Y").replace(" 0", " ")
    day_dir = OUTPUT_DIR / date_str
    day_dir.mkdir(parents=True, exist_ok=True)
    import_file_raw = os.environ.get("LAUREN_IMPORT_FILE", "").strip()
    import_path = Path(import_file_raw) if import_file_raw else None

    try:
        # 1. Searching (merge local seen_jobs.json + Live Google Sheet URLs & (company,title) keys to block reposts!)
        seen_store = load_seen()
        seen_urls = set(seen_store.get("seen", {}).keys())
        seen_role_keys: set[tuple[str, str]] = set()
        for entry in (seen_store.get("seen") or {}).values():
            if isinstance(entry, dict):
                rk = canonical_role_key(entry.get("company", ""), entry.get("title", ""))
                if rk[0] and rk[1]:
                    seen_role_keys.add(rk)
        sheet_intel = _fetch_sheet_intelligence()
        sheet_seen_urls = sheet_intel["urls"]
        sheet_seen_roles = sheet_intel["role_keys"]
        feedback_summary = sheet_intel["feedback_summary"]
        stale_to_apply_rows = sheet_intel["stale_to_apply_rows"]
        if sheet_seen_urls or sheet_seen_roles:
            seen_urls |= sheet_seen_urls
            seen_role_keys |= sheet_seen_roles
            _log(
                f"[1/6] Loaded {len(sheet_seen_urls)} URLs + {len(sheet_seen_roles)} unique (company, role) keys "
                f"+ preference feedback ({len(feedback_summary)}c) from Live Sheet"
            )

        sweep_stats: dict[str, Any] = {"checked": 0, "closed_count": 0, "closed_companies": []}
        if not (import_path and import_path.exists()) and stale_to_apply_rows:
            _log(f"[1/6] Sweeping {len(stale_to_apply_rows)} older To Apply rows for closed/expired postings...")
            sweep_stats = _sweep_closed_to_apply_rows(stale_to_apply_rows, date_str)
            _log(
                f"[1/6] Dead-link sweep done: checked={sweep_stats['checked']}, "
                f"auto-cleaned closed={sweep_stats['closed_count']} {sweep_stats.get('closed_companies') or []}"
            )

        cost_tracker = _RunCostTracker()

        fetched: dict[str, Any] = {}
        if import_path and import_path.exists():
            _log(f"[1/6] Processing imported Handshake jobs from {import_path}")
            emit_lauren_state(
                "searching",
                "Filtering your imported Handshake jobs (24h, grad fit & H-1B check)...",
                progress=0.18,
                log_entry="Filtering imported Handshake jobs",
            )
            candidates, imp_stats = _filter_imported_jobs(import_path, hours, seen_urls, seen_role_keys)
            _log(f"[1/6] Handshake import filter stats: {imp_stats}")
            if not candidates:
                msg = (
                    f"Checked {imp_stats['received']} Handshake jobs: "
                    f"{imp_stats['skipped_old']} older than {hours}h, "
                    f"{imp_stats['skipped_seen']} already in Sheet, "
                    f"{imp_stats['skipped_filter']} outside target tracks/sponsorship."
                )
                emit_lauren_state("idle", msg, progress=1.0, log_entry=msg)
                return {"ok": True, "jobs_count": 0, "message": msg, "import_stats": imp_stats}
        else:
            _log(f"[1/6] Starting live cloud search (hours={hours}, date={date_str})")
            emit_lauren_state(
                "searching",
                "Checking today's brand-new US and North Carolina openings (excluding reposts)...",
                progress=0.12,
                log_entry="Started strict 24h non-repost US and NC job scan",
            )
            fetched = fetch_all_live_jobs(hours=hours, seen_urls=seen_urls, only_new=True, seen_role_keys=seen_role_keys)
            candidates = fetched["jobs"]
            gc.collect()
            _log(f"[1/6] Found {len(candidates)} unseen live jobs | by_source={fetched.get('by_source')}")

            # STRICT 24-hour policy: NEVER expand to 48 hours if 0 roles opened in the last 24h!
            if not candidates:
                emit_lauren_state(
                    "idle",
                    f"All caught up — no brand new matching roles posted in the last {hours} hours.",
                    progress=1.0,
                    log_entry=f"No new unseen openings posted in the last {hours}h",
                )
                return {"ok": True, "jobs_count": 0, "message": f"No brand-new roles posted in the last {hours} hours."}

        ctx = _load_profile_context()
        client = _get_genai_client()

        emit_lauren_state(
            "searching",
            f"Found {len(candidates)} fresh openings. Shortlisting the strongest matches for you...",
            progress=0.32,
            log_entry=f"Reviewing {len(candidates)} candidate roles",
        )
        selected = _score_and_select_jobs(client, candidates, ctx, feedback_summary=feedback_summary, cost_tracker=cost_tracker)
        del fetched, candidates
        gc.collect()
        _log(f"[2/6] Selected {len(selected)} strong matches via {FAST_GEMINI_MODEL}")
        if not selected:
            emit_lauren_state("idle", "Checked today's listings — nothing strong enough to send over yet.", progress=1.0)
            return {"ok": True, "jobs_count": 0, "message": "No strong matches found."}

        # 2. Live Company Research via Gemini Google Search Grounding (with 14-day GitHub cache!)
        companies: dict[str, list[str]] = {}
        for j in selected:
            companies.setdefault(j["company"], []).append(j["title"])

        research_cache, cache_sha = _load_company_research_cache()
        research_map: dict[str, str] = {}
        uncached_companies: dict[str, list[str]] = {}
        for comp, roles in companies.items():
            cached_summary = _get_cached_company_research(research_cache, comp)
            if cached_summary:
                research_map[comp] = cached_summary
            else:
                uncached_companies[comp] = roles

        _log(
            f"[3/6] Company research: {len(research_map)} cached (14d), "
            f"{len(uncached_companies)} fresh via {FAST_GEMINI_MODEL} Google Search"
        )
        emit_lauren_state(
            "searching",
            f"Reading up on {len(uncached_companies)} new hiring teams ({len(research_map)} already cached)...",
            progress=0.45,
            log_entry=f"Researching {len(uncached_companies)} new companies ({len(research_map)} cache hits)",
        )
        if uncached_companies:
            today_iso = dt.date.today().isoformat()
            cache_dirty = False
            with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
                futs = {pool.submit(_research_company, client, comp, roles, cost_tracker): comp for comp, roles in uncached_companies.items()}
                for fut in concurrent.futures.as_completed(futs):
                    comp = futs[fut]
                    try:
                        summary = fut.result()
                        research_map[comp] = summary
                        ckey = _company_cache_key(comp)
                        if ckey and summary and len(summary) >= 60:
                            research_cache[ckey] = {"company": comp, "summary": summary, "updated_at": today_iso}
                            cache_dirty = True
                    except Exception as r_exc:
                        _log(f"  Research warning for {comp}: {r_exc}")
                        research_map[comp] = f"{comp} is actively hiring across {', '.join(companies[comp][:2])}."
            if cache_dirty:
                _save_company_research_cache(research_cache, cache_sha)

        # 3. Tailoring + Low-Memory WeasyPrint 1-Page PDF Generation
        active_tailor_model = _resolve_tailor_model()
        _log(f"[4/6] Tailoring & rendering {len(selected)} roles via {active_tailor_model} (cache-warmed, Flash-only)")
        emit_lauren_state(
            "tailoring",
            f"Drafting tailored resumes and cover letters for {len(selected)} roles...",
            progress=0.58,
            log_entry=f"Tailoring {len(selected)} applications",
        )
        bank = load_candidate_bank(ROOT_DIR)
        daily_jobs: list[dict[str, Any]] = []

        results: list[tuple[int, dict[str, Any]]] = []
        # Step 3a: Warm Gemini's implicit context cache with Job #1 FIRST so Jobs #2..N ALL hit 90% OFF
        # cached input pricing when fanned out across 6 parallel threads!
        tailored_map: dict[int, dict[str, Any]] = {}
        failed_roles: list[str] = []
        done_ai = 0
        if selected:
            j0 = selected[0]
            try:
                tailored_map[1] = _tailor_one_job(
                    client,
                    j0,
                    research_map.get(j0["company"], ""),
                    ctx,
                    date_human,
                    False,
                    cost_tracker=cost_tracker,
                )
            except Exception as t0_exc:
                msg = f"{j0.get('company')} - {j0.get('title')}: {t0_exc}"
                _log(f"  Tailor skip [1/{len(selected)}] {msg}")
                failed_roles.append(msg)
            done_ai = 1
            emit_lauren_state(
                "tailoring",
                f"Finished 1 of {len(selected)} drafts (cache warmed) — racing through the rest...",
                progress=0.58 + 0.14 * (1 / len(selected)),
            )

        if len(selected) > 1:
            with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
                futs = {
                    pool.submit(
                        _tailor_one_job,
                        client,
                        j,
                        research_map.get(j["company"], ""),
                        ctx,
                        date_human,
                        False,
                        "",
                        cost_tracker,
                    ): (i, j)
                    for i, j in enumerate(selected[1:], 2)
                }
                for fut in concurrent.futures.as_completed(futs):
                    i, j = futs[fut]
                    try:
                        tailored_map[i] = fut.result()
                    except Exception as t_exc:
                        msg = f"{j.get('company')} - {j.get('title')}: {t_exc}"
                        _log(f"  Tailor skip [{i}/{len(selected)}] {msg}")
                        failed_roles.append(msg)
                    done_ai += 1
                    emit_lauren_state(
                        "tailoring",
                        f"Finished {done_ai} of {len(selected)} drafts — working through the rest...",
                        progress=0.58 + 0.14 * (done_ai / len(selected)),
                    )
        del research_map
        gc.collect()

        # Persist Phase 1 specs to disk so Phase 2 can run in a fresh tiny Python process
        # (reclaims 100% of google-genai + ATS memory before WeasyPrint loads on 512MB Render Free!).
        phase1_items: list[dict[str, Any]] = []
        stem_counts: dict[str, int] = {}
        for idx, job in enumerate(selected, 1):
            tailored = tailored_map.get(idx)
            if not tailored:
                continue
            base_stem = build_short_doc_stem(job["company"], job["title"])
            stem_counts[base_stem] = stem_counts.get(base_stem, 0) + 1
            doc_stem = base_stem if stem_counts[base_stem] == 1 else f"{base_stem}_{stem_counts[base_stem]}"
            slug = f"{idx:02d}_{doc_stem}"
            job_dir = day_dir / slug
            job_dir.mkdir(parents=True, exist_ok=True)
            spec_obj = dict(tailored["spec"])
            spec_obj["doc_stem"] = doc_stem
            spec_path = job_dir / "spec.json"
            spec_path.write_text(json.dumps(spec_obj, indent=2, ensure_ascii=False), encoding="utf-8")
            phase1_items.append({
                "idx": idx,
                "job": job,
                "doc_stem": doc_stem,
                "job_dir": str(job_dir.resolve()),
                "spec_path": str(spec_path.resolve()),
                "projects_highlighted": tailored["projects_highlighted"],
                "linkedin_dm": tailored["linkedin_dm"],
            })

        cost_stats = cost_tracker.to_dict()
        _log(
            f"[4/6] Gemini Run Cost Summary: est=${cost_stats['cost_usd']:.4f} | "
            f"in={cost_stats['input_tokens']} (cached={cost_stats['cached_tokens']}, {cost_stats['cache_hit_pct']}%) | "
            f"out={cost_stats['output_tokens']} | polish_saved={cost_stats['polish_skipped']}/{cost_stats['polish_skipped'] + cost_stats['polish_triggered']}"
        )

        state_file = day_dir / "phase1_state.json"
        state_file.write_text(
            json.dumps(
                {
                    "date_str": date_str,
                    "date_human": date_human,
                    "day_dir": str(day_dir.resolve()),
                    "items": phase1_items,
                    "failed_roles": failed_roles,
                    "cost_stats": cost_stats,
                    "sweep_stats": sweep_stats,
                },
                indent=2,
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        del tailored_map
        gc.collect()

        if os.environ.get("LAUREN_PHASE") == "tailor":
            return {
                "ok": True,
                "phase": "tailor",
                "state_file": str(state_file.resolve()),
                "count": len(phase1_items),
                "failed_roles": failed_roles,
            }

        return run_lauren_deliver(state_file)
    except Exception as exc:
        traceback.print_exc()
        emit_lauren_state(
            "idle",
            "Ran into a quick issue on that run — check the Render logs for details.",
            progress=1.0,
            log_entry=f"Cloud run error: {exc}",
        )
        return {"ok": False, "error": str(exc)}


def run_lauren_deliver(state_file: Path) -> dict[str, Any]:
    """Phase 2: Fresh low-memory process (no google-genai) renders 1p PDFs, syncs Sheet, and emails digest."""
    try:
        payload = json.loads(state_file.read_text(encoding="utf-8"))
        date_str = payload["date_str"]
        day_dir = Path(payload["day_dir"])
        phase1_items = payload.get("items") or []
        failed_roles = list(payload.get("failed_roles") or [])
        cost_stats = payload.get("cost_stats") or {}
        sweep_stats = payload.get("sweep_stats") or {}
        seen_store = load_seen()
        bank = load_candidate_bank(ROOT_DIR)

        results: list[tuple[int, dict[str, Any]]] = []
        rendered_count = 0
        total_to_render = len(phase1_items)
        for item in phase1_items:
            idx = int(item["idx"])
            job = item["job"]
            job_dir = Path(item["job_dir"])
            spec_path = Path(item["spec_path"])
            try:
                spec = json.loads(spec_path.read_text(encoding="utf-8"))
                rendered = render_single_bundle(spec, job_dir, bank)
                meta = dict(job)
                meta["folder"] = str(job_dir.resolve())
                meta["projects_highlighted"] = item.get("projects_highlighted") or []
                meta["linkedin_dm"] = item.get("linkedin_dm") or ""
                meta["linkedin_links"] = build_linkedin_outreach_links(job["company"], job["title"])
                meta["resume_pdf"] = rendered["resume_pdf"]
                meta["resume_pages"] = rendered["resume_pages"]
                meta["cover_letter_pdf"] = rendered["cover_letter_pdf"]
                meta["cover_letter_pages"] = rendered["cover_letter_pages"]
                if "ats_audit" in rendered:
                    meta["ats_match_pct"] = rendered["ats_audit"]["ats_match_pct"]
                results.append((idx, meta))
                rendered_count += 1
                _log(f"  Rendered [{rendered_count}/{total_to_render}] {job['company']} - {job['title']} ({rendered['resume_pages']}p/{rendered['cover_letter_pages']}p)")
                emit_lauren_state(
                    "tailoring",
                    f"Formatting PDF {rendered_count} of {total_to_render} and checking page fit...",
                    progress=0.72 + 0.12 * (rendered_count / max(1, total_to_render)),
                )
                if rendered_count % 2 == 0:
                    gc.collect()
            except Exception as r_exc:
                msg = f"{job.get('company')} - {job.get('title')}: {r_exc}"
                _log(f"  PDF render skip [{idx}] {msg}")
                failed_roles.append(msg)

        gc.collect()
        results.sort(key=lambda x: x[0])
        daily_jobs = [m for _, m in results]

        if not daily_jobs:
            emit_lauren_state(
                "idle",
                "Ran into a snag generating today's PDFs. I'll try again on the next run.",
                progress=1.0,
                log_entry=f"All {total_to_render} roles failed tailoring/rendering",
            )
            return {"ok": False, "error": "All selected roles failed tailoring/rendering", "failed_roles": failed_roles}

        # 4. Live Google Sheet Sync + Render PDF Links
        _log("[5/6] Syncing Live Google Sheet & attaching PDF links")
        emit_lauren_state(
            "delivering",
            "Updating your tracker sheet and organizing today's PDFs...",
            progress=0.86,
            log_entry="Updating Live Google Sheet Tracker",
        )
        gws_result = _sync_google_workspace_service_account(date_str, daily_jobs)
        _log(f"[5/6] Google Workspace sync result: {gws_result}")

        # Save daily_jobs.json & record seen history + local tracker CSV
        daily_json_path = day_dir / "daily_jobs.json"
        daily_json_path.write_text(json.dumps(daily_jobs, indent=2, ensure_ascii=False), encoding="utf-8")

        seen = seen_store.setdefault("seen", {})
        for j in daily_jobs:
            norm = normalize_url(j.get("url", ""))
            if norm:
                seen[norm] = {
                    "url": j["url"],
                    "company": j["company"],
                    "title": j["title"],
                    "location": j["location"],
                    "date_recorded": date_str,
                }
        save_seen(seen_store)
        upsert_tracker_jobs(TRACKER_CSV, daily_jobs, date_str)

        # 5. Package HTML digest + ZIP (suppress premature celebrating telemetry until email finishes)
        class _Args:
            date = date_str
            jobs_json = str(daily_json_path)

        cmd_package_day(_Args(), emit_telemetry=False)

        # 6. Deliver Real Email Digest via HTTPS (Resend / Webhook) or SMTP fallback
        _log("[6/6] Delivering email digest + ZIP attachment")
        emit_lauren_state(
            "delivering",
            f"Sending over your email with {len(daily_jobs)} new roles and attached PDFs...",
            progress=0.95,
            log_entry="Sending email digest with ZIP attachment",
        )
        email_html = (day_dir / "email_digest.html").read_text(encoding="utf-8")
        email_html = _inject_run_summary_into_email_html(email_html, cost_stats, sweep_stats)
        (day_dir / "email_digest.html").write_text(email_html, encoding="utf-8")
        zip_path = day_dir / f"Nitin_JobAgent_{date_str}_Tailored_PDFs.zip"
        nc_count = sum(1 for j in daily_jobs if j.get("nc_local"))
        nc_tag = f" ({nc_count} NC Local)" if nc_count else ""
        subject = f"Lauren JobAgent Digest {date_str} - {len(daily_jobs)} New US Roles{nc_tag}"
        mail_result = _send_email_https_or_smtp(subject, email_html, zip_path)
        _log(f"[6/6] Email result: {mail_result}")

        # Final celebratory state with complete metrics!
        ats_vals = [int(j["ats_match_pct"]) for j in daily_jobs if j.get("ats_match_pct") is not None]
        avg_ats = round(sum(ats_vals) / len(ats_vals)) if ats_vals else 90
        bullseye_cnt = sum(1 for j in daily_jobs if "bullseye" in str(j.get("tier", "")).lower())
        total_tracked = gws_result.get("total_sheet_rows") or len(seen)

        bubble_msg = (
            f"Sent! {len(daily_jobs)} new roles are in your inbox and logged in your sheet."
            if mail_result.get("sent")
            else f"Done — {len(daily_jobs)} roles added to your tracker sheet (check email settings in Render)."
        )
        emit_lauren_state(
            "celebrating",
            bubble_msg,
            progress=1.0,
            last_run_date=date_str,
            metrics={
                "jobs_today": len(daily_jobs),
                "pdfs_today": len(daily_jobs) * 2,
                "bullseye_count": bullseye_cnt,
                "avg_ats_pct": avg_ats,
                "total_tracked": total_tracked,
            },
            links={
                "tracker_sheet": TRACKER_SHEET_URL,
                "drive_folder": gws_result.get("drive_folder_url") or f"https://drive.google.com/drive/folders/{DEFAULT_DRIVE_ROOT_ID}",
            },
            recent_jobs=daily_jobs,
            log_entry=f"Completed run: {len(daily_jobs)} roles, email_sent={mail_result.get('sent')}",
        )

        return {
            "ok": True,
            "date": date_str,
            "jobs_count": len(daily_jobs),
            "pdf_count": len(daily_jobs) * 2,
            "skipped_count": len(failed_roles),
            "google_workspace": gws_result,
            "email": mail_result,
        }
    except Exception as exc:
        traceback.print_exc()
        emit_lauren_state(
            "idle",
            "Ran into a quick issue on that run — check the Render logs for details.",
            progress=1.0,
            log_entry=f"Cloud run error: {exc}",
        )
        return {"ok": False, "error": str(exc)}


if __name__ == "__main__":
    phase = os.environ.get("LAUREN_PHASE", "all").strip().lower()
    if phase == "deliver":
        sf = Path(os.environ["LAUREN_STATE_FILE"])
        out = run_lauren_deliver(sf)
    else:
        out = run_lauren_cloud(hours=int(os.environ.get("SEARCH_HOURS", "24")))
    print(json.dumps(out, indent=2))
