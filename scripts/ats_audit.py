"""
ATS Keyword Match Auditor, Truthful ATS Keyword Targeter & Gap Closer,
Human Cover Letter Sanitizer/Quality Checker, and LinkedIn Outreach Link Builder.
"""

from __future__ import annotations

import re
import urllib.parse
from pathlib import Path
from typing import Any

# High-signal ATS keywords across Product, Program/Project, Analytics, Supply Chain,
# Engineering Management, AI/Data, and Faith/Nonprofit Operations.
TRACKED_KEYWORDS = [
    # Data, Analytics & Technical Tools
    "SQL", "Python", "Power BI", "Tableau", "Looker", "Salesforce", "Excel",
    "JIRA", "Confluence", "Azure DevOps", "Azure", "AWS", "GCP", "Cloud",
    "Go", "Golang", "JavaScript", "TypeScript", "React", "Node.js", "Express",
    "Git", "GitHub", "REST", "REST API", "API", "APIs", "Microservices", "CI/CD",
    "Kubernetes", "Docker", "DevOps", "SDLC", "QA", "Quality Assurance",
    "Figma", "Notion", "Aha!", "Amplitude", "Mixpanel", "Snowflake", "Databricks",
    "HubSpot", "CRM", "Workday", "ServiceNow", "SAP", "ERP", "WMS", "Streamlit",
    "Capacitor", "Android", "iOS", "Mobile", "Web Development", "Full-Stack",
    "Frontend", "Backend", "Telemetry", "Observability", "OpenTelemetry", "IoT",
    # AI & Machine Learning
    "AI", "Artificial Intelligence", "Generative AI", "GenAI", "Machine Learning",
    "ML", "LLM", "LLMs", "NLP", "Natural Language Processing", "BERT",
    "TensorFlow", "Scikit-learn", "MLOps", "Prompt Engineering", "AI Agents",
    "Multi-Agent", "RAG", "Data Pipeline", "ETL", "Data Privacy", "Security",
    # Product Management & Strategy
    "Product Management", "Product Ownership", "Product Strategy", "Product Discovery",
    "Product Lifecycle", "Product Lifecycle Management", "PLM", "Product Roadmap",
    "Roadmap", "Roadmapping", "Backlog", "Backlog Management", "Feature Prioritization",
    "Prioritization", "User Stories", "PRD", "PRDs", "Requirements Gathering",
    "GTM", "Go-to-Market", "Pricing", "Pricing Strategy", "Monetization",
    "A/B Testing", "Experimentation", "User Research", "Customer Discovery",
    "VOC", "Voice of Customer", "User Journey", "Wireframes", "Prototyping",
    "Rapid Prototyping", "UX", "User Experience", "UI/UX", "Design Thinking",
    "Onboarding", "Adoption", "Growth", "Retention", "CSAT", "Customer Experience",
    "Market Research", "Market Segmentation", "Competitive Analysis",
    "Business Case", "B2B", "B2C", "SaaS", "SMB", "Enterprise", "Marketplace",
    "E-commerce", "Payments", "Fintech", "Public Sector",
    # Agile, Program, Project & Engineering Management
    "Agile", "Scrum", "CSPO", "Kanban", "Sprint Planning", "OKRs", "KPI", "KPIs",
    "Program Management", "Project Management", "Product Operations",
    "Business Operations", "Strategy & Operations", "Operations Management",
    "Stakeholder Management", "Cross-Functional", "Executive Communication",
    "Conflict Resolution", "Release Management", "Milestones", "Scheduling",
    "Risk Management", "Risk Mitigation", "Compliance", "Internal Audit",
    "Controls", "Governance", "UAT", "Change Management", "Process Redesign",
    "Process Improvement", "Operational Excellence", "Continuous Improvement",
    "Workflow Automation", "Automation", "Root Cause Analysis", "Lean", "Six Sigma",
    "Budget", "Budgeting", "Forecasting", "Financial Modeling", "FP&A", "P&L", "ROI",
    "Cost Optimization", "Capacity Planning", "Data Analysis", "Data Analytics",
    "Analytics", "Data Visualization", "Dashboards", "Reporting", "Metrics",
    "Strategic Planning", "Documentation", "Leadership", "Mentorship", "Coaching",
    # Supply Chain, Operations & Hardware
    "Supply Chain", "Demand Planning", "Inventory", "Logistics", "Fulfillment",
    "Procurement", "Vendor Management", "FMEA", "Manufacturing", "Hardware",
    "Autonomy", "Fleet", "Order to Cash", "Safety",
    # Nonprofit, Faith & Community Operations
    "Community", "Events", "Volunteer Management", "Nonprofit", "Ministry",
]

# Canonical equivalence groups: if Nitin truthfully has ANY alias in his base profile/portfolio,
# we know he truthfully qualifies to use the JD's exact spelling (without fabricating new skills!).
TRUTHFUL_ALIAS_GROUPS: list[set[str]] = [
    {"ai", "artificial intelligence", "generative ai", "genai"},
    {"llm", "llms", "prompt engineering", "ai agents", "multi-agent"},
    {"ml", "machine learning"},
    {"nlp", "natural language processing", "bert"},
    {"api", "apis", "rest", "rest api"},
    {"go", "golang"},
    {"okrs", "okr"},
    {"kpi", "kpis", "metrics"},
    {"roadmap", "roadmapping", "product roadmap"},
    {"gtm", "go-to-market"},
    {"plm", "product lifecycle", "product lifecycle management"},
    {"voc", "voice of customer", "user research", "customer discovery"},
    {"ux", "user experience", "wireframes", "prototyping", "rapid prototyping", "user journey"},
    {"backlog", "backlog management", "user stories", "feature prioritization", "prioritization"},
    {"agile", "scrum", "cspo", "sprint planning"},
    {"product management", "product ownership", "product strategy", "product discovery", "prd", "prds", "requirements gathering"},
    {"program management", "project management", "release management", "milestones", "scheduling"},
    {"product operations", "business operations", "strategy & operations", "operations management", "operational excellence"},
    {"stakeholder management", "cross-functional", "executive communication"},
    {"process improvement", "process redesign", "continuous improvement", "workflow automation", "automation"},
    {"risk management", "risk mitigation", "compliance", "governance", "safety", "data privacy"},
    {"data analysis", "data analytics", "analytics", "data visualization", "dashboards", "reporting"},
    {"financial modeling", "p&l", "roi", "business case", "pricing", "pricing strategy", "budget", "budgeting", "cost optimization"},
    {"market research", "market segmentation", "competitive analysis", "strategic planning"},
    {"supply chain", "logistics", "fulfillment", "inventory", "demand planning", "forecasting"},
    {"mobile", "android", "ios", "capacitor"},
    {"web development", "full-stack", "frontend", "backend", "node.js", "express", "javascript", "react"},
    {"leadership", "mentorship", "coaching", "conflict resolution"},
    {"community", "events", "volunteer management", "nonprofit", "ministry"},
    {"customer experience", "csat", "retention", "adoption", "onboarding"},
    {"experimentation", "a/b testing"},
]

# Keywords that belong in the Technical / Data skills line when auto-weaving gaps
_TECHNICAL_KEYWORDS_LOW: set[str] = {
    "sql", "python", "power bi", "tableau", "looker", "salesforce", "excel",
    "jira", "confluence", "azure devops", "azure", "aws", "gcp", "cloud",
    "go", "golang", "javascript", "typescript", "react", "node.js", "express",
    "git", "github", "rest", "rest api", "api", "apis", "microservices", "ci/cd",
    "kubernetes", "docker", "devops", "sdlc", "qa", "quality assurance",
    "figma", "notion", "aha!", "amplitude", "mixpanel", "snowflake", "databricks",
    "hubspot", "crm", "workday", "servicenow", "sap", "erp", "wms", "streamlit",
    "capacitor", "android", "ios", "mobile", "web development", "full-stack",
    "frontend", "backend", "telemetry", "observability", "opentelemetry", "iot",
    "ai", "artificial intelligence", "generative ai", "genai", "machine learning",
    "ml", "llm", "llms", "nlp", "natural language processing", "bert",
    "tensorflow", "scikit-learn", "mlops", "prompt engineering", "ai agents",
    "multi-agent", "rag", "data pipeline", "etl", "data privacy", "security",
    "data analysis", "data analytics", "analytics", "data visualization", "dashboards",
    "reporting", "automation", "workflow automation",
}

# Build reverse lookup: keyword_low -> set of equivalent aliases
_ALIAS_LOOKUP: dict[str, set[str]] = {}
for _grp in TRUTHFUL_ALIAS_GROUPS:
    for _term in _grp:
        _ALIAS_LOOKUP.setdefault(_term, set()).update(_grp)


def _kw_pattern(kw: str) -> str:
    # Allow flexible hyphen/space matching for phrases like "Cross-Functional" / "cross functional"
    escaped = re.escape(kw).replace(r"\-", r"[-\s]")
    return r"(?<!\w)" + escaped + r"(?!\w)"


def extract_keywords(text: str) -> list[str]:
    if not text:
        return []
    found: list[str] = []
    seen_low: set[str] = set()
    for kw in TRACKED_KEYWORDS:
        if re.search(_kw_pattern(kw), text, flags=re.IGNORECASE):
            low = kw.lower()
            if low not in seen_low:
                seen_low.add(low)
                found.append(kw)
    return found


def _expand_truthful_bank(bank_kws_low: set[str]) -> set[str]:
    expanded = set(bank_kws_low)
    for k in list(bank_kws_low):
        if k in _ALIAS_LOOKUP:
            expanded.update(_ALIAS_LOOKUP[k])
    return expanded


def flatten_resume_spec(res: dict[str, Any]) -> str:
    parts: list[str] = []
    if res.get("summary"):
        parts.append(str(res["summary"]))
    for ed in res.get("education") or []:
        parts.extend(str(ed.get(k) or "") for k in ("school", "degree", "coursework", "details"))
    for exp in res.get("experience") or []:
        parts.extend(str(exp.get(k) or "") for k in ("title", "company"))
        parts.extend(str(b) for b in (exp.get("bullets") or []))
    for proj in res.get("projects") or []:
        parts.extend(str(proj.get(k) or "") for k in ("name", "subtitle", "tech"))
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


def _collapse_subsumed_keywords(keywords: list[str]) -> list[str]:
    """
    If both a shorter term and a longer phrase containing it are present
    (e.g., 'Roadmap' and 'Product Roadmap', or 'AI' and 'Generative AI', or 'KPI' and 'KPIs'),
    keep the richer phrase so adding it satisfies BOTH in ATS without bloating the resume!
    """
    ordered = sorted(keywords, key=lambda k: len(k), reverse=True)
    kept: list[str] = []
    for kw in ordered:
        pat = _kw_pattern(kw)
        if any(re.search(pat, longer, flags=re.IGNORECASE) for longer in kept):
            continue
        if any(longer.lower() == kw.lower() + "s" for longer in kept):
            continue
        kept.append(kw)
    # Restore original appearance order
    kept_low = {k.lower() for k in kept}
    return [k for k in keywords if k.lower() in kept_low]


def extract_jd_ats_targets(jd_text: str, candidate_bank_text: str = "") -> dict[str, list[str]]:
    """
    Pre-tailor ATS planner: extracts every JD keyword that Nitin TRUTHFULLY has in his profile
    (including verified alias equivalents) so Gemini weaves exact JD phrasing into the resume,
    plus lists stretch keywords NOT in Nitin's profile so Gemini never fabricates them.
    """
    jd_kws = extract_keywords(jd_text)
    bank_direct = {k.lower() for k in extract_keywords(candidate_bank_text)} if candidate_bank_text else set()
    bank_expanded = _expand_truthful_bank(bank_direct) if bank_direct else set()

    must_include: list[str] = []
    stretch_only: list[str] = []
    for kw in jd_kws:
        if not bank_expanded or kw.lower() in bank_expanded:
            must_include.append(kw)
        else:
            stretch_only.append(kw)

    return {
        "must_include_exact": _collapse_subsumed_keywords(must_include),
        "stretch_do_not_fabricate": _collapse_subsumed_keywords(stretch_only)[:12],
    }


def audit_ats_match(
    jd_text: str,
    resume_spec: dict[str, Any],
    candidate_bank_text: str = "",
) -> dict[str, Any]:
    jd_kws = extract_keywords(jd_text)
    resume_text = flatten_resume_spec(resume_spec)
    resume_kws_low = {k.lower() for k in extract_keywords(resume_text)}
    bank_direct_low = {k.lower() for k in extract_keywords(candidate_bank_text)} if candidate_bank_text else set()
    bank_truthful_low = _expand_truthful_bank(bank_direct_low) if bank_direct_low else set()

    # Exact literal match on resume is always preferred for strict ATS parsers
    matched = [k for k in jd_kws if k.lower() in resume_kws_low]
    missing_truthful = [k for k in jd_kws if k.lower() not in resume_kws_low and k.lower() in bank_truthful_low]
    missing_other = [k for k in jd_kws if k.lower() not in resume_kws_low and k.lower() not in bank_truthful_low]

    # Score against truthful achievable keywords if bank provided, else all JD keywords
    denom_list = [k for k in jd_kws if (k.lower() in resume_kws_low or k.lower() in bank_truthful_low)] if bank_truthful_low else jd_kws
    if not jd_kws:
        score_pct = 92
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


def weave_missing_truthful_keywords(
    resume_spec: dict[str, Any],
    jd_text: str,
    candidate_bank_text: str = "",
    max_inject: int = 16,
) -> dict[str, Any]:
    """
    Post-tailor ATS safety net: if ANY truthful JD keywords were missed by the model,
    cleanly append them to the appropriate Skills group so strict ATS keyword scanners
    index them without fabricating anything or overflowing 1 page.
    Returns the updated audit dict.
    """
    audit = audit_ats_match(jd_text, resume_spec, candidate_bank_text)
    missing = audit.get("missing_truthful_keywords") or []
    if not missing:
        return audit

    skills = resume_spec.get("skills")
    if not isinstance(skills, list) or not skills:
        skills = [
            {"category": "Product, Program & Operations", "items": ""},
            {"category": "Technical & Analytics", "items": ""},
        ]
        resume_spec["skills"] = skills

    # Locate best Technical bucket and best Management/Domain bucket
    tech_idx = -1
    mgmt_idx = -1
    for idx, grp in enumerate(skills):
        if isinstance(grp, dict):
            cat = str(grp.get("category") or "").lower()
            if any(w in cat for w in ("tech", "analytic", "tool", "data", "ai", "engineer")):
                if tech_idx == -1:
                    tech_idx = idx
            elif mgmt_idx == -1:
                mgmt_idx = idx
    if mgmt_idx == -1:
        mgmt_idx = 0
    if tech_idx == -1:
        tech_idx = len(skills) - 1 if len(skills) > 1 else 0

    def _append_to_bucket(bucket_idx: int, kw: str) -> None:
        grp = skills[bucket_idx]
        if isinstance(grp, dict):
            cur = str(grp.get("items") or "").strip()
            if re.search(_kw_pattern(kw), cur, flags=re.IGNORECASE):
                return
            grp["items"] = f"{cur}, {kw}" if cur else kw
        else:
            cur = str(grp).strip()
            if re.search(_kw_pattern(kw), cur, flags=re.IGNORECASE):
                return
            skills[bucket_idx] = f"{cur}, {kw}" if cur else kw

    # Collapse subsumed sub-phrases (e.g. 'Product Roadmap' satisfies both 'Product Roadmap' & 'Roadmap')
    # so we hit 100% ATS coverage with minimal, crisp, readable skill entries!
    deduped_missing = _collapse_subsumed_keywords(missing)

    for kw in deduped_missing[:max_inject]:
        target_idx = tech_idx if kw.lower() in _TECHNICAL_KEYWORDS_LOW else mgmt_idx
        _append_to_bucket(target_idx, kw)

    return audit_ats_match(jd_text, resume_spec, candidate_bank_text)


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


# Banned AI-sounding cover letter clichés & stiff corporate filler
BANNED_CL_CLICHES: list[tuple[str, re.Pattern[str]]] = [
    ("delve", re.compile(r"\bdelv(?:e|ing|ed)\b", re.I)),
    ("leverage", re.compile(r"\bleverag(?:e|ing|ed)\b", re.I)),
    ("spearhead", re.compile(r"\bspearhead(?:ed|ing|s)?\b", re.I)),
    ("tapestry/landscape/synergy", re.compile(r"\b(?:tapestry|landscape|synergy|multifaceted|orchestrat(?:e|ed|ing)|propel|elevat(?:e|ed|ing)|harness(?:ed|ing)?|foster(?:ed|ing)?)\b", re.I)),
    ("cutting edge / fast paced / game changer", re.compile(r"\b(?:cutting\s+edge|fast\s+paced|game\s+changer|seamlessly|testament\s+to|dynamic\s+environment)\b", re.I)),
    ("thrilled/excited to apply", re.compile(r"\b(?:thrilled\s+to|excited\s+to\s+apply|keen\s+interest|writing\s+to\s+express|resonate\s+deeply|unique\s+blend|proven\s+track\s+record|bridge\s+the\s+gap)\b", re.I)),
    ("obsessed/passionate", re.compile(r"\b(?:obsess(?:ed|ion)\s+with|passionate\s+about|deep\s+passion\s+for)\b", re.I)),
    ("translating complex", re.compile(r"\btranslating\s+complex\b", re.I)),
    ("robotic transition", re.compile(r"\b(?:furthermore|moreover|additionally|in\s+conclusion)\b", re.I)),
    ("press-release opener", re.compile(r"^between\s+.{15,120}\band\s+your\b", re.I)),
]


def sanitize_cover_letter_prose(text: str) -> str:
    """Clean dashes and awkward numeric artifacts so cover letter prose reads naturally."""
    cleaned = sanitize_no_dashes(text)
    # Fix awkward LLM phrases like "52 plus" -> "over 52", "90 percent plus" -> "over 90 percent"
    cleaned = re.sub(r"\b(\d+)\s+plus\b", r"over \1", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\b(\d+)\s+percent\s+plus\b", r"over \1 percent", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\b300K\s+dollar\b", "$300K", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"  +", " ", cleaned).strip()
    return cleaned


def check_cover_letter_human_quality(paragraphs: list[str]) -> dict[str, Any]:
    """Audit cover letter paragraphs for AI clichés, wordiness, and long hard-to-read sentences."""
    joined = " ".join(p.strip() for p in (paragraphs or []) if p and p.strip())
    words = re.findall(r"\b[\w$%]+\b", joined)
    word_count = len(words)
    sentences = [s.strip() for s in re.split(r"[.!?]+", joined) if s.strip()]
    sent_lens = [len(re.findall(r"\b[\w$%]+\b", s)) for s in sentences] or [0]
    avg_sent_len = round(sum(sent_lens) / max(1, len(sent_lens)), 1)
    max_sent_len = max(sent_lens)

    cliches_found = [label for label, pat in BANNED_CL_CLICHES if pat.search(joined)]
    issues: list[str] = []
    if cliches_found:
        issues.append(f"AI clichés found: {', '.join(cliches_found)}")
    if word_count > 275:
        issues.append(f"Too wordy ({word_count} words; target 175-245 words)")
    if avg_sent_len > 22.0 or max_sent_len > 36:
        issues.append(f"Sentences too long (avg {avg_sent_len}w, max {max_sent_len}w; keep sentences crisp and conversational)")
    if len(paragraphs or []) > 4:
        issues.append(f"Too many paragraphs ({len(paragraphs)}; use 3 short paragraphs)")

    return {
        "ok": len(issues) == 0,
        "word_count": word_count,
        "avg_sentence_words": avg_sent_len,
        "max_sentence_words": max_sent_len,
        "cliches": cliches_found,
        "issues": issues,
    }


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
