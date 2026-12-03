"""
ATS Keyword Match Auditor, Zero-Dash Cover Letter Enforcer, and LinkedIn Outreach Link Builder.
"""

from __future__ import annotations

import re
import urllib.parse
from pathlib import Path
from typing import Any

# High-signal domain keywords across Product, Program/Project, Analytics, Supply Chain, and Engineering Management.
TRACKED_KEYWORDS = [
    "SQL", "Python", "Power BI", "Tableau", "Salesforce", "Excel",
    "JIRA", "Azure DevOps", "Azure", "AWS", "GCP", "Go", "Golang", "JavaScript", "React", "Node.js",
    "Agile", "Scrum", "CSPO", "Kanban", "OKRs", "KPI", "KPIs", "Roadmap", "Roadmapping",
    "Product Strategy", "GTM", "Go-to-Market", "Pricing", "A/B Testing", "Experimentation",
    "User Research", "VOC", "Voice of Customer", "Wireframes", "Prototyping", "CSAT", "Retention",
    "Stakeholder Management", "Cross-Functional", "Executive Communication", "Conflict Resolution",
    "Program Management", "Project Management", "Product Operations", "Business Operations",
    "Strategy & Operations", "Process Redesign", "Process Improvement", "Change Management",
    "Risk Management", "Compliance", "Internal Audit", "Controls", "Governance", "UAT",
    "Supply Chain", "Demand Planning", "Forecasting", "Inventory", "Logistics", "Fulfillment",
    "Procurement", "Vendor Management", "PLM", "Product Lifecycle Management", "FMEA",
    "Manufacturing", "Hardware", "Autonomy", "Fleet", "Telemetry", "Observability", "OpenTelemetry",
    "SAP", "ERP", "WMS", "Order to Cash", "FP&A", "Financial Modeling", "P&L", "Budget",
    "Machine Learning", "AI", "Generative AI", "LLM", "NLP", "BERT", "TensorFlow", "Scikit-learn",
    "MLOps", "Data Pipeline", "ETL", "Analytics", "Dashboards", "CI/CD", "API", "APIs", "Microservices",
    "Kubernetes", "Payments", "Fintech", "B2B", "SaaS", "SMB", "Enterprise", "Public Sector",
]


def extract_keywords(text: str) -> list[str]:
    if not text:
        return []
    found: list[str] = []
    seen_low: set[str] = set()
    for kw in TRACKED_KEYWORDS:
        pat = r"(?<!\w)" + re.escape(kw) + r"(?!\w)"
        if re.search(pat, text, flags=re.IGNORECASE):
            low = kw.lower()
            if low not in seen_low:
                seen_low.add(low)
                found.append(kw)
    return found


def flatten_resume_spec(res: dict[str, Any]) -> str:
    parts: list[str] = []
    if res.get("summary"):
        parts.append(str(res["summary"]))
    for ed in res.get("education") or []:
        parts.extend(str(ed.get(k) or "") for k in ("school", "degree", "coursework"))
    for exp in res.get("experience") or []:
        parts.extend(str(exp.get(k) or "") for k in ("title", "company"))
        parts.extend(str(b) for b in (exp.get("bullets") or []))
    for proj in res.get("projects") or []:
        parts.extend(str(proj.get(k) or "") for k in ("name", "subtitle"))
        parts.extend(str(b) for b in (proj.get("bullets") or []))
    parts.extend(str(c) for c in (res.get("certifications") or []))
    for lead in res.get("leadership") or []:
        if isinstance(lead, str):
            parts.append(lead)
        else:
            parts.extend(str(b) for b in (lead.get("bullets") or []))
    for sk in res.get("skills") or []:
        if isinstance(sk, dict):
            parts.append(f"{sk.get('category', '')} {sk.get('items', '')}")
        else:
            parts.append(str(sk))
    return "\n".join(parts)


def audit_ats_match(
    jd_text: str,
    resume_spec: dict[str, Any],
    candidate_bank_text: str = "",
) -> dict[str, Any]:
    jd_kws = extract_keywords(jd_text)
    resume_text = flatten_resume_spec(resume_spec)
    resume_kws_low = {k.lower() for k in extract_keywords(resume_text)}
    bank_kws_low = {k.lower() for k in extract_keywords(candidate_bank_text)} if candidate_bank_text else set()

    matched = [k for k in jd_kws if k.lower() in resume_kws_low]
    missing_truthful = [k for k in jd_kws if k.lower() not in resume_kws_low and k.lower() in bank_kws_low]
    missing_other = [k for k in jd_kws if k.lower() not in resume_kws_low and k.lower() not in bank_kws_low]

    # Score against truthful achievable keywords if bank provided, else all JD keywords
    denom_list = [k for k in jd_kws if (k.lower() in resume_kws_low or k.lower() in bank_kws_low)] if bank_kws_low else jd_kws
    if not jd_kws:
        score_pct = 90
    elif denom_list:
        score_pct = round(100 * len(matched) / len(denom_list))
    else:
        score_pct = round(100 * len(matched) / len(jd_kws))

    return {
        "ats_match_pct": min(100, max(0, score_pct)),
        "jd_keywords_found": len(jd_kws),
        "matched_count": len(matched),
        "matched_keywords": matched,
        "missing_truthful_keywords": missing_truthful,
        "missing_stretch_keywords": missing_other[:8],
    }


def load_candidate_bank(root_dir: Path) -> str:
    texts = []
    for rel in ("profile/base_resume.md", "profile/portfolio_summary.md"):
        p = root_dir / rel
        if p.exists():
            texts.append(p.read_text(encoding="utf-8", errors="ignore"))
    return "\n".join(texts)


def sanitize_no_dashes(text: str) -> str:
    """Strictly enforce zero dashes (em dash, en dash, hyphen) in cover letters and LinkedIn DMs."""
    cleaned = str(text or "")
    cleaned = cleaned.replace("\u2014", ", ").replace("\u2013", " to ").replace(" - ", ", ")
    cleaned = cleaned.replace("-", " ")
    cleaned = re.sub(r"\s+,", ",", cleaned)
    cleaned = re.sub(r",\s*,", ",", cleaned)
    cleaned = re.sub(r"  +", " ", cleaned)
    return cleaned.strip()


def build_linkedin_outreach_links(company: str, role: str) -> dict[str, str]:
    """Generate 1-click LinkedIn alumni & hiring manager search URLs."""
    def li_people(query: str) -> str:
        return "https://www.linkedin.com/search/results/people/?keywords=" + urllib.parse.quote_plus(query)

    short_role = re.sub(r"[,/|()-].*$", "", role or "").strip()
    return {
        "ncsu_alumni": li_people(f"{company} North Carolina State University"),
        "vit_alumni": li_people(f"{company} Vellore Institute of Technology"),
        "amdocs_alumni": li_people(f"{company} Amdocs"),
        "hiring_team": li_people(f"{company} {short_role} Recruiter OR Hiring Manager"),
    }
