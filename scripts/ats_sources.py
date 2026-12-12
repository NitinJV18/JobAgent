"""
Multi-source 24-hour US job discovery engine for JobAgent.

Supported live sources:
  1. Greenhouse public boards API (exact ISO timestamps + full JD)
  2. Ashby public job board API (exact ISO timestamps + full JD)
  3. Lever public postings API (exact epoch ms timestamps + full JD)
  4. Workday CXS JSON API (verified Fortune 500 career portals)
  5. SmartRecruiters public API (verified Fortune 500 industrial/tech/pharma)
  6. SimplifyJobs New-Grad GitHub tracker (exact timestamps + sponsorship metadata)

Includes strict auto-filtering for:
  - US locations only (Remote US, Hybrid US, Onsite US)
  - Hard no-sponsorship / US-citizenship / security-clearance exclusions
  - Minimum years-of-experience parsing (excludes 8+ years; tags Bullseye / Strong / Smart Stretch)
"""

from __future__ import annotations

import concurrent.futures
import datetime as dt
import gc
import html
import json
import os
import re
import urllib.parse
import urllib.request
from typing import Any

USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 JobAgent/2.0"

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
    # North Carolina / Research Triangle / Charlotte employers
    "pendo", "bandwidth", "epicgames", "sas", "redventures", "lendingtree",
    "relativity", "druva", "rti", "celonis", "qualtrics",
    # High-Priority Christian & Faith-Tech Organizations (verified live)
    "subsplash", "planningcenter", "pushpay", "logos",
]

ASHBY_BOARDS = [
    "openai", "ramp", "notion", "linear", "vercel", "perplexity",
    "cohere", "harvey", "vanta", "deel", "benchling", "plaid",
    "cursor", "elevenlabs", "runway", "writer", "glean", "cognition",
    "watershed", "flex", "nominal", "hadrian", "fleet", "kodiak",
]

LEVER_BOARDS = [
    # High-Priority Christian & Faith-Tech Organizations (verified live: Life.Church + YouVersion, World Relief!)
    "life", "wr",
    "spotify", "netflix", "zoox", "nuro", "weride", "ro",
    "healthedge", "whoop", "peloton", "highspot", "outreach",
    "coupa", "smartsheet", "box", "docusign", "spreetail",
]

# Verified Workday CXS portals (High-Priority Christian Orgs + Raleigh/Durham/RTP/Charlotte NC Employers + Fortune 500)
WORKDAY_BOARDS = [
    # High-Priority Christian & Faith-Based Organizations (verified live)
    ("Compassion International", "https://compassion.wd5.myworkdayjobs.com/wday/cxs/compassion/CompassionCareers/jobs", "https://compassion.wd5.myworkdayjobs.com/en-US/CompassionCareers"),
    ("World Vision", "https://worldvision.wd1.myworkdayjobs.com/wday/cxs/worldvision/WorldVisionInternational/jobs", "https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational"),
    ("Thrivent", "https://thrivent.wd5.myworkdayjobs.com/wday/cxs/thrivent/External/jobs", "https://thrivent.wd5.myworkdayjobs.com/en-US/External"),
    ("Ministry Brands", "https://ministrybrands.wd1.myworkdayjobs.com/wday/cxs/ministrybrands/Ministry_Brands/jobs", "https://ministrybrands.wd1.myworkdayjobs.com/en-US/Ministry_Brands"),
    ("Habitat for Humanity", "https://habitat.wd12.myworkdayjobs.com/wday/cxs/habitat/External/jobs", "https://habitat.wd12.myworkdayjobs.com/en-US/External"),
    # Raleigh / Durham / Research Triangle Park (RTP) & Charlotte, NC Employers (verified live)
    ("Red Hat", "https://redhat.wd5.myworkdayjobs.com/wday/cxs/redhat/jobs/jobs", "https://redhat.wd5.myworkdayjobs.com/en-US/jobs"),
    ("Cisco", "https://cisco.wd5.myworkdayjobs.com/wday/cxs/cisco/Cisco_Careers/jobs", "https://cisco.wd5.myworkdayjobs.com/en-US/Cisco_Careers"),
    ("Fidelity Investments", "https://fmr.wd1.myworkdayjobs.com/wday/cxs/fmr/FidelityCareers/jobs", "https://fmr.wd1.myworkdayjobs.com/en-US/FidelityCareers"),
    ("IQVIA", "https://iqvia.wd1.myworkdayjobs.com/wday/cxs/iqvia/IQVIA/jobs", "https://iqvia.wd1.myworkdayjobs.com/en-US/IQVIA"),
    ("Blue Cross NC", "https://bcbsnc.wd5.myworkdayjobs.com/wday/cxs/bcbsnc/BCBSNC/jobs", "https://bcbsnc.wd5.myworkdayjobs.com/en-US/BCBSNC"),
    ("LabCorp", "https://labcorp.wd1.myworkdayjobs.com/wday/cxs/labcorp/External/jobs", "https://labcorp.wd1.myworkdayjobs.com/en-US/External"),
    ("Caterpillar", "https://cat.wd5.myworkdayjobs.com/wday/cxs/cat/CaterpillarCareers/jobs", "https://cat.wd5.myworkdayjobs.com/en-US/CaterpillarCareers"),
    ("ABB", "https://abb.wd3.myworkdayjobs.com/wday/cxs/abb/External_Career_Page/jobs", "https://abb.wd3.myworkdayjobs.com/en-US/External_Career_Page"),
    ("Duke Energy", "https://dukeenergy.wd1.myworkdayjobs.com/wday/cxs/dukeenergy/search/jobs", "https://dukeenergy.wd1.myworkdayjobs.com/en-US/search"),
    ("Truist", "https://truist.wd1.myworkdayjobs.com/wday/cxs/truist/Careers/jobs", "https://truist.wd1.myworkdayjobs.com/en-US/Careers"),
    ("Bank of America", "https://ghr.wd1.myworkdayjobs.com/wday/cxs/ghr/Lateral-US/jobs", "https://ghr.wd1.myworkdayjobs.com/en-US/Lateral-US"),
    ("Lowe's", "https://lowes.wd5.myworkdayjobs.com/wday/cxs/lowes/LWS_External_CS/jobs", "https://lowes.wd5.myworkdayjobs.com/en-US/LWS_External_CS"),
    ("Vanguard", "https://vanguard.wd5.myworkdayjobs.com/wday/cxs/vanguard/vanguard_external/jobs", "https://vanguard.wd5.myworkdayjobs.com/en-US/vanguard_external"),
    # Nationwide Tech & Fortune 500
    ("NVIDIA", "https://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/NVIDIAExternalCareerSite/jobs", "https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite"),
    ("Target", "https://target.wd5.myworkdayjobs.com/wday/cxs/target/targetcareers/jobs", "https://target.wd5.myworkdayjobs.com/en-US/targetcareers"),
    ("Intel", "https://intel.wd1.myworkdayjobs.com/wday/cxs/intel/External/jobs", "https://intel.wd1.myworkdayjobs.com/en-US/External"),
    ("Adobe", "https://adobe.wd5.myworkdayjobs.com/wday/cxs/adobe/external_experienced/jobs", "https://adobe.wd5.myworkdayjobs.com/en-US/external_experienced"),
    ("PayPal", "https://paypal.wd1.myworkdayjobs.com/wday/cxs/paypal/jobs/jobs", "https://paypal.wd1.myworkdayjobs.com/en-US/jobs"),
]

# Verified BambooHR public career portals (High-Priority Christian Organizations)
BAMBOOHR_BOARDS = [
    ("Come and See Foundation", "comeandsee"),
    ("International Justice Mission (IJM)", "ijm"),
]

# Verified SmartRecruiters Fortune 500 portals (exact millisecond releasedDate)
SMARTRECRUITERS_BOARDS = [
    ("Bosch", "BoschGroup"),
    ("Western Digital", "WesternDigital"),
    ("Experian", "Experian"),
    ("AbbVie", "AbbVie"),
]

SIMPLIFY_NEW_GRAD_URL = "https://raw.githubusercontent.com/SimplifyJobs/New-Grad-Positions/dev/.github/scripts/listings.json"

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
    "gitlab": "GitLab",
    "hubspot": "HubSpot",
    "mongodb": "MongoDB",
    "datadog": "Datadog",
    "coinbase": "Coinbase",
    "cloudflare": "Cloudflare",
    "instacart": "Instacart",
    "airtable": "Airtable",
    "epicgames": "Epic Games",
    "redventures": "Red Ventures",
    "lendingtree": "LendingTree",
    "sas": "SAS",
    "pendo": "Pendo",
    "bandwidth": "Bandwidth",
    "rti": "RTI International",
    "celonis": "Celonis",
    "qualtrics": "Qualtrics",
    "life": "Life.Church / YouVersion",
    "wr": "World Relief",
    "subsplash": "Subsplash",
    "planningcenter": "Planning Center",
    "pushpay": "Pushpay",
    "logos": "Logos / Faithlife",
}

CHRISTIAN_ORG_REGEX = re.compile(
    r"\b("
    r"life\.?\s*church|youversion|come\s+and\s+see|the\s+chosen|gloo\b|subsplash|planning\s+center|"
    r"pushpay|resi\b|tithe\.?ly|faithlife|logos\s+bible|logos\s*/\s*faithlife|bible\s*project|hallow\b|"
    r"compassion\s+international|world\s+vision|samaritan'?s\s+purse|international\s+justice\s+mission|"
    r"\bijm\b|cru\b|campus\s+crusade|focus\s+on\s+the\s+family|rightnow\s+media|ramsey\s+solutions|"
    r"thrivent|ministry\s+brands|angel\s+studios|k-?love|educational\s+media\s+foundation|"
    r"pray\.?com|glorify\b|habitat\s+for\s+humanity|young\s+life|intervarsity|navigators|"
    r"billy\s+graham|world\s+relief|adventhealth|chick-?fil-?a|presbyterian\s+living|salvation\s+army|"
    r"catholic\s+charities|christian\s+broadcasting|fellowship\s+of\s+christian|convoy\s+of\s+hope|"
    r"wycliffe|joni\s+and\s+friends|open\s+doors|faith\s+driven|"
    r"christian\s+(?:church|ministry|ministries|broadcasting|nonprofit|relief|media|tech|university)|"
    r"(?:community|fellowship|bible|baptist|methodist|presbyterian|lutheran|catholic)\s+church|church\s+technology|\bchurch\b"
    r")\b",
    re.IGNORECASE,
)

# Verified direct faith-based ATS boards (strictly filtered to last 24 hours, ranked #1!)
FAITH_GREENHOUSE_BOARDS = {"subsplash", "planningcenter", "pushpay", "logos"}
FAITH_LEVER_BOARDS = {"life", "wr"}

# Broader relevant product/ops/data/strategy titles accepted specifically at verified Christian organizations
FAITH_ROLE_REGEX = re.compile(
    r"\b("
    r"product|program|project|operations|ops\b|supply\s+chain|logistics|planning|"
    r"business\s+analyst|data\s+domain|data\s+analyst|analytics|strategist|strategy|"
    r"implementation\s+(?:manager|specialist)|customer\s+(?:growth|success)|"
    r"engagement\s+manager|digital\s+(?:product|experience|operations)|"
    r"chief\s+of\s+staff|engineering\s+manager|release\s+manager|delivery\s+manager|"
    r"rotational|leadership\s+development|management\s+trainee|coordinator"
    r")\b",
    re.IGNORECASE,
)

FAITH_EXCLUDE_TITLE_REGEX = re.compile(
    r"\b("
    r"pastor|worship|minister|chaplain|teacher|kids|youth\s+leader|copywriter|motion\s+designer|"
    r"graphic\s+designer|photographer|videographer|audio\s+engineer|media\s+relations|"
    r"account\s+executive|sales\s+development|sdr|bdr|sales\s+manager|catholic\s+sales|"
    r"talent\s+pool|talent\s+community|volunteer|internship|intern\b|security\s+officer|"
    r"facilities|custodian|janitor|driver|warehouse|nurse|physician|therapist|pharmacist|"
    r"attorney|legal\s+counsel|payroll|audit\s+staff|executive\s+assistant|receptionist|hr\s+partner|"
    r"donor\s+relationship|social\s+media|marketing\s+strategist|product\s+marketing|"
    r"product\s+designer|ux\s+designer|ui\s+designer|communications\s+strategist|content\s+strategist|investment\s+strategist|"
    r"vp|vice\s+president|director|head\s+of|principal|staff\s+(?:software|quality|engineer)"
    r")\b",
    re.IGNORECASE,
)

ROLE_PATTERNS = [
    r"\bproduct\s+manager\b",
    r"\bassociate\s+product\s+manager\b",
    r"\btechnical\s+product\s+manager\b",
    r"\bai\s+product\s+manager\b",
    r"\bapm\b",
    r"\bproduct\s+owner\b",
    r"\bproduct\s+operations\b",
    r"\bprogram\s+manager\b",
    r"\btechnical\s+program\s+manager\b",
    r"\bprogram\s+coordinator\b",
    r"\bproject\s+manager\b",
    r"\btechnical\s+project\s+manager\b",
    r"\bproject\s+coordinator\b",
    r"\bdelivery\s+manager\b",
    r"\brelease\s+manager\b",
    r"\bbusiness\s+analyst\b",
    r"\bbusiness\s+systems\s+analyst\b",
    r"\bbusiness\s+analytics\b",
    r"\bproduct\s+analyst\b",
    r"\bstrategy\s*(?:&|and)\s*operations\b",
    r"\bstrategy\s+associate\b",
    r"\boperations\s+associate\b",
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
    r"\bmanagement\s+trainee\b",
    r"\brotational\s+(?:product|program|leadership|operations|management|analyst)\b",
    r"\bgtm\s+operations\b",
    r"\brevenue\s+operations\b",
    r"\bdata\s+strategy\b",
]
ROLE_REGEX = re.compile("|".join(ROLE_PATTERNS), re.IGNORECASE)

GRAD_ROLE_REGEX = re.compile(
    r"\b(new\s+grad|graduate|2027|university\s+grad|campus|early\s+career|entry[\s-]level|associate\s+product|\bapm\b|rotational|leadership\s+development|\bldp\b|management\s+trainee|junior|associate)\b",
    re.IGNORECASE,
)

SENIOR_TITLE_REGEX = re.compile(
    r"\b(senior|sr\.?|lead\s+(?:product|program|project|operations|business|supply)|level\s+iii|\biii\b|\biv\b)\b",
    re.IGNORECASE,
)

EXCLUDE_TITLE_REGEX = re.compile(
    r"\b(vp|vice\s+president|svp|evp|chief\s+(?!of\s+staff)|director|head\s+of|principal|staff\s+product|distinguished|fellow|counsel|attorney|nurse|physician|recruiter|account\s+executive|sales\s+representative|sdr|bdr|store\s+manager|warehouse\s+associate|driver|food\s+service|shift\s+leader|assistant\s+store|branch\s+manager|retail\s+manager)\b",
    re.IGNORECASE,
)

HARD_EXCLUDE_JD_REGEX = re.compile(
    r"("
    r"top\s+secret|ts/sci|active\s+security\s+clearance|secret\s+clearance\s+required|"
    r"must\s+be\s+a\s+u\.?s\.?\s+citizen|u\.?s\.?\s+citizenship\s+is\s+required|"
    r"will\s+not\s+sponsor|unable\s+to\s+sponsor|does\s+not\s+sponsor|cannot\s+sponsor|"
    r"not\s+offer\s+(?:visa\s+)?sponsorship|no\s+visa\s+sponsorship|"
    r"without\s+(?:the\s+need\s+for\s+)?(?:current\s+or\s+future\s+)?(?:visa\s+)?sponsorship|"
    r"sponsorship\s+is\s+not\s+available"
    r")",
    re.IGNORECASE,
)

US_LOCATION_HINT = re.compile(
    r"\b(united\s+states|usa|u\.s\.|us\b|remote\s*[-–—(]?\s*us|remote\s+us|"
    r"new\s+york|nyc|san\s+francisco|seattle|austin|boston|chicago|raleigh|durham|chapel\s+hill|cary|morrisville|research\s+triangle|rtp|atlanta|denver|colorado\s+springs|los\s+angeles|san\s+jose|palo\s+alto|mountain\s+view|menlo\s+park|redmond|bellevue|federal\s+way|dallas|houston|miami|washington,?\s*dc|charlotte|greensboro|winston[- ]salem|asheville|wilmington|boone|nashville|franklin|edmond|oklahoma\s+city|tulsa|phoenix|minneapolis|detroit|pittsburgh|philadelphia|san\s+diego|carlsbad|portland|salt\s+lake|santa\s+clara|sunnyvale|tempe|oakland|"
    r"alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new\s+hampshire|new\s+jersey|new\s+mexico|north\s+carolina|north\s+dakota|ohio|oklahoma|oregon|pennsylvania|rhode\s+island|south\s+carolina|south\s+dakota|tennessee|texas|utah|vermont|virginia|washington|west\s+virginia|wisconsin|wyoming)\b|"
    r"(?:,\s*|\()(?:"
    r"AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC"
    r")\b",
    re.IGNORECASE,
)

NC_LOCAL_REGEX = re.compile(
    r"\b(raleigh|durham|chapel\s+hill|cary|morrisville|apex|wake\s+forest|research\s+triangle|rtp|charlotte|greensboro|winston[- ]salem|asheville|wilmington|north\s+carolina)\b|,\s*nc\b",
    re.IGNORECASE,
)

NON_US_ONLY_HINT = re.compile(
    r"\b(india|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|chennai|united\s+kingdom|london|uk\b|ireland|dublin|germany|berlin|munich|stuttgart|france|paris|netherlands|amsterdam|spain|madrid|barcelona|canada|toronto|vancouver|montreal|australia|sydney|melbourne|singapore|japan|tokyo|brazil|sao\s+paulo|mexico|poland|warsaw|israel|tel\s+aviv|sweden|stockholm|switzerland|zurich|korea|seoul|philippines|manila|china|shanghai|beijing|emea|apac|latam|europe|romania|hungary|czech|portugal|italy|belgium|austria)\b",
    re.IGNORECASE,
)

YOE_REGEX = re.compile(
    r"(?:minimum\s+of\s+|at\s+least\s+)?(\d{1,2})\s*(?:\+|to\s+\d{1,2}|-\s*\d{1,2})?\s*years?\s+(?:of\s+)?(?:relevant\s+|related\s+|progressive\s+|professional\s+|industry\s+|work\s+|hands-on\s+|direct\s+|proven\s+)?(?:experience|in\s+product|in\s+program|in\s+project|in\s+supply|in\s+operations|in\s+analytics|managing)",
    re.IGNORECASE,
)


def display_company(board: str) -> str:
    return COMPANY_DISPLAY_NAMES.get(board.lower(), board.replace("-", " ").title())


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
        return True
    if NON_US_ONLY_HINT.search(loc):
        return False
    return False


def parse_min_yoe(desc: str) -> int | None:
    if not desc:
        return None
    nums = [int(m.group(1)) for m in YOE_REGEX.finditer(desc) if 0 <= int(m.group(1)) <= 20]
    if not nums:
        return None
    # Use the smallest explicit requirement (often e.g. "5+ years or 3+ years with Master's")
    return min(nums)


def is_senior_edge_title(title: str) -> bool:
    """True for Senior / Sr. / Lead edge roles, EXCEPT early-career 'Senior Associate'."""
    if not title:
        return False
    if re.search(r"\bsenior\s+associate\b", title, re.IGNORECASE):
        return False
    return bool(SENIOR_TITLE_REGEX.search(title))


def is_grad_or_early_career(title: str, desc: str = "") -> bool:
    """True for May 2027 / New Grad / Graduate / University / Associate / APM / Rotational / LDP roles."""
    if is_senior_edge_title(title):
        return False
    if GRAD_ROLE_REGEX.search(title or ""):
        return True
    d_head = (desc or "")[:900]
    return bool(re.search(r"\b(new\s+grad|class\s+of\s+2027|graduating\s+in\s+2027|may\s+2027|university\s+grad|early\s+career\s+program|rotational\s+program)\b", d_head, re.IGNORECASE))


def classify_tier(title: str, min_yoe: int | None, desc: str = "") -> tuple[str, bool]:
    """Return (reachability_tier, should_keep). Prioritizes May 2027 Grad/Associate; demotes Senior."""
    if min_yoe is not None and min_yoe >= 7:
        return ("Excluded (7+ yrs)", False)
    if is_grad_or_early_career(title, desc):
        return ("Bullseye Fit", True)
    if is_senior_edge_title(title):
        if min_yoe is not None and min_yoe >= 6:
            return ("Excluded (Senior 6+ yrs)", False)
        return ("Smart Stretch", True)
    if min_yoe is None:
        return ("Strong Fit", True)
    if min_yoe <= 3:
        return ("Bullseye Fit", True)
    if min_yoe <= 5:
        return ("Strong Fit", True)
    return ("Smart Stretch", True)


def http_get_json(url: str, timeout: int = 12) -> Any:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def http_post_json(url: str, payload: dict[str, Any], timeout: int = 12) -> Any:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"User-Agent": USER_AGENT, "Content-Type": "application/json", "Accept": "application/json"},
    )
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


_QUAL_SECTION_RE = re.compile(
    r"\b(?:qualifications|requirements|what\s+you(?:'ll|\s+will)?\s+bring|skills\s+(?:&|and)\s+experience|"
    r"required\s+skills|preferred\s+qualifications|who\s+you\s+are|what\s+we(?:'re|\s+are)\s+looking\s+for|"
    r"minimum\s+qualifications|basic\s+qualifications)\b",
    re.IGNORECASE,
)


def _extract_smart_jd_snippet(desc: str, max_len: int = 5500) -> str:
    """Keep full JD up to max_len; if longer, preserve Role Overview + Qualifications/Skills section for ATS matching."""
    txt = (desc or "").strip()
    if len(txt) <= max_len:
        return txt
    head_len = 2300
    tail_budget = max_len - head_len - 10
    m = _QUAL_SECTION_RE.search(txt, pos=head_len // 2)
    if m:
        start = max(head_len, m.start() - 120)
        tail = txt[start : start + tail_budget]
        # If qualifications are near the very end, use remaining budget for Responsibilities before them
        extra_head = max(0, max_len - len(tail) - 10 - head_len)
        if extra_head > 0 and (head_len + extra_head) < start:
            head_len += extra_head
    else:
        tail = txt[-tail_budget:]
    return txt[:head_len].rstrip() + "\n...\n" + tail.lstrip()


def make_job_record(
    source: str,
    company: str,
    title: str,
    location: str,
    url: str,
    published_at: str,
    desc: str,
    sponsorship_hint: str = "",
) -> dict[str, Any] | None:
    is_christian = bool(CHRISTIAN_ORG_REGEX.search(company or "") or CHRISTIAN_ORG_REGEX.search((desc or "")[:800]))
    if is_christian:
        if FAITH_EXCLUDE_TITLE_REGEX.search(title):
            return None
        if not (ROLE_REGEX.search(title) or FAITH_ROLE_REGEX.search(title)):
            return None
    else:
        if not ROLE_REGEX.search(title) or EXCLUDE_TITLE_REGEX.search(title):
            return None
    if not is_us_location(location):
        return None
    if HARD_EXCLUDE_JD_REGEX.search(desc or ""):
        return None
    if sponsorship_hint and any(x in sponsorship_hint.lower() for x in ("does not offer", "u.s. citizenship", "no sponsorship")):
        return None

    min_yoe = parse_min_yoe(desc or "")
    tier, keep = classify_tier(title, min_yoe, desc or "")
    if not keep:
        # For faith-based organizations, still keep stretch roles under 8 YoE so Nitin never misses a calling!
        if is_christian and (min_yoe is None or min_yoe < 8):
            tier = "Bullseye Fit"
            keep = True
        else:
            return None

    is_nc = bool(NC_LOCAL_REGEX.search(location or "") or NC_LOCAL_REGEX.search((desc or "")[:500]))
    is_grad = is_grad_or_early_career(title, desc or "")
    is_senior = is_senior_edge_title(title)
    if is_christian:
        tier = "Bullseye Fit"
    return {
        "source": source,
        "company": company.strip(),
        "title": title.strip(),
        "location": location.strip(),
        "nc_local": is_nc,
        "is_grad_role": is_grad,
        "is_senior_role": is_senior,
        "is_christian_org": is_christian,
        "url": url.strip(),
        "published_at": published_at,
        "min_yoe_detected": min_yoe,
        "tier": tier,
        "sponsorship_hint": sponsorship_hint or "No restriction detected in JD",
        "description_snippet": _extract_smart_jd_snippet(desc or "", max_len=5500),
    }


def fetch_greenhouse(board: str, cutoff: dt.datetime) -> list[dict[str, Any]]:
    # Phase 1: Lightweight listing WITHOUT ?content=true (~50x smaller RAM!)
    url = f"https://boards-api.greenhouse.io/v1/boards/{board}/jobs"
    try:
        data = http_get_json(url)
    except Exception:
        return []
    is_faith = board.lower() in FAITH_GREENHOUSE_BOARDS
    results = []
    for job in data.get("jobs", []):
        title = job.get("title") or ""
        if is_faith:
            if FAITH_EXCLUDE_TITLE_REGEX.search(title) or not (ROLE_REGEX.search(title) or FAITH_ROLE_REGEX.search(title)):
                continue
        else:
            if not ROLE_REGEX.search(title) or EXCLUDE_TITLE_REGEX.search(title):
                continue
        loc = (job.get("location") or {}).get("name") or ""
        if not is_us_location(loc):
            continue
        pub_dt = parse_iso_dt(job.get("first_published")) if job.get("first_published") else parse_iso_dt(job.get("updated_at"))
        # STRICT 24-hour enforcement across ALL Greenhouse boards (including faith-based orgs)
        if not pub_dt or pub_dt < cutoff:
            continue
        # Phase 2: Fetch full JD ONLY for matched US roles!
        desc = ""
        jid = job.get("id")
        if jid:
            try:
                det = http_get_json(f"https://boards-api.greenhouse.io/v1/boards/{board}/jobs/{jid}", timeout=8)
                desc = strip_html(det.get("content") or "")
            except Exception:
                pass
        rec = make_job_record(
            source="greenhouse",
            company=display_company(board),
            title=title,
            location=loc,
            url=job.get("absolute_url") or "",
            published_at=(pub_dt.isoformat() if pub_dt else dt.datetime.now(dt.timezone.utc).isoformat()),
            desc=desc,
        )
        if rec:
            results.append(rec)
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
        pub_dt = parse_iso_dt(job.get("publishedAt"))
        if not pub_dt or pub_dt < cutoff:
            continue
        loc = job.get("location") or ""
        secondary = [s.get("location", "") for s in (job.get("secondaryLocations") or []) if isinstance(s, dict)]
        full_loc = " | ".join([x for x in [loc] + secondary if x])
        if job.get("isRemote") and not full_loc:
            full_loc = "Remote (US)"
        rec = make_job_record(
            source="ashby",
            company=display_company(board),
            title=job.get("title") or "",
            location=full_loc,
            url=job.get("jobUrl") or job.get("applyUrl") or "",
            published_at=pub_dt.isoformat(),
            desc=strip_html(job.get("descriptionHtml") or job.get("descriptionPlain") or ""),
        )
        if rec:
            results.append(rec)
    return results


def fetch_lever(board: str, cutoff: dt.datetime) -> list[dict[str, Any]]:
    url = f"https://api.lever.co/v0/postings/{board}?mode=json"
    is_faith = board.lower() in FAITH_LEVER_BOARDS
    try:
        data = http_get_json(url, timeout=18 if is_faith else 12)
    except Exception:
        return []
    if not isinstance(data, list):
        return []
    results = []
    for job in data:
        created_ms = job.get("createdAt")
        if not created_ms:
            continue
        pub_dt = dt.datetime.fromtimestamp(created_ms / 1000.0, tz=dt.timezone.utc)
        # STRICT 24-hour enforcement across ALL Lever boards (including Life.Church)
        if pub_dt < cutoff:
            continue
        cats = job.get("categories") or {}
        desc_parts = [job.get("descriptionPlain") or strip_html(job.get("description") or "")]
        for lst in job.get("lists") or []:
            desc_parts.append((lst.get("text") or "") + ": " + strip_html(lst.get("content") or ""))
        rec = make_job_record(
            source="lever",
            company=display_company(board),
            title=job.get("text") or "",
            location=cats.get("location") or "",
            url=job.get("hostedUrl") or job.get("applyUrl") or "",
            published_at=pub_dt.isoformat(),
            desc="\n".join(p for p in desc_parts if p),
        )
        if rec:
            results.append(rec)
    return results


def fetch_workday(company: str, api_url: str, base_web_url: str, hours: int) -> list[dict[str, Any]]:
    results = []
    is_faith = bool(CHRISTIAN_ORG_REGEX.search(company or ""))
    # STRICT 24-hour policy: accept "Posted Today" always; allow "Posted Yesterday" ONLY during morning ET
    # (< 12:00 PM ET) when yesterday afternoon postings are still <24h old. Never accept "Posted 2+ Days Ago"!
    try:
        from zoneinfo import ZoneInfo

        now_et_hour = dt.datetime.now(ZoneInfo("America/New_York")).hour
    except Exception:
        now_et_hour = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=5)).hour
    allowed_posted = {"posted today"}
    if hours > 24 or now_et_hour < 12:
        allowed_posted.add("posted yesterday")
    queries = (
        ["Product", "Program", "Project", "Operations", "Supply Chain", "Analyst", "Strategy"]
        if is_faith
        else ["Product Manager", "Program Manager", "Supply Chain", "Business Analyst", "Operations Manager"]
    )
    seen_paths: set[str] = set()
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()

    for q in queries:
        try:
            data = http_post_json(api_url, {"limit": 20, "offset": 0, "searchText": q}, timeout=10)
        except Exception:
            continue
        for post in data.get("jobPostings") or []:
            posted_on = (post.get("postedOn") or "").strip().lower()
            if posted_on not in allowed_posted:
                continue
            ext_path = post.get("externalPath") or ""
            if not ext_path or ext_path in seen_paths:
                continue
            seen_paths.add(ext_path)
            title = post.get("title") or ""
            loc = post.get("locationsText") or ""
            if is_faith:
                if FAITH_EXCLUDE_TITLE_REGEX.search(title) or not (ROLE_REGEX.search(title) or FAITH_ROLE_REGEX.search(title)):
                    continue
            else:
                if not ROLE_REGEX.search(title) or EXCLUDE_TITLE_REGEX.search(title):
                    continue
            if not is_us_location(loc):
                continue
            # Fetch detail JSON for full JD when matched!
            detail_url = api_url.rsplit("/jobs", 1)[0] + ext_path
            desc = ""
            try:
                det = http_get_json(detail_url, timeout=8)
                info = det.get("jobPostingInfo") or {}
                desc = strip_html(info.get("jobDescription") or "")
                loc = info.get("location") or loc
            except Exception:
                pass
            full_url = base_web_url.rstrip("/") + ext_path
            rec = make_job_record(
                source="workday",
                company=company,
                title=title,
                location=loc,
                url=full_url,
                published_at=f"{now_iso} ({post.get('postedOn')})",
                desc=desc,
            )
            if rec:
                results.append(rec)
    return results


def fetch_smartrecruiters(company: str, slug: str, cutoff: dt.datetime) -> list[dict[str, Any]]:
    results = []
    try:
        url = f"https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100&country=us"
        data = http_get_json(url, timeout=12)
    except Exception:
        return []
    for item in data.get("content") or []:
        pub_dt = parse_iso_dt(item.get("releasedDate"))
        if not pub_dt or pub_dt < cutoff:
            continue
        title = item.get("name") or ""
        loc_obj = item.get("location") or {}
        loc = ", ".join(p for p in [loc_obj.get("city"), loc_obj.get("region"), loc_obj.get("country")] if p)
        if loc_obj.get("remote"):
            loc = (loc + " (Remote)").strip()
        if not ROLE_REGEX.search(title) or EXCLUDE_TITLE_REGEX.search(title):
            continue
        posting_id = item.get("id")
        desc = ""
        apply_url = f"https://jobs.smartrecruiters.com/{slug}/{posting_id}"
        try:
            det = http_get_json(f"https://api.smartrecruiters.com/v1/companies/{slug}/postings/{posting_id}", timeout=8)
            apply_url = det.get("postingUrl") or apply_url
            secs = ((det.get("jobAd") or {}).get("sections") or {})
            desc = "\n".join(strip_html((secs.get(k) or {}).get("text") or "") for k in ("jobDescription", "qualifications", "additionalInformation"))
        except Exception:
            pass
        rec = make_job_record(
            source="smartrecruiters",
            company=company,
            title=title,
            location=loc or "United States",
            url=apply_url,
            published_at=pub_dt.isoformat(),
            desc=desc,
        )
        if rec:
            results.append(rec)
    return results


def fetch_simplify_new_grad(cutoff: dt.datetime) -> list[dict[str, Any]]:
    results = []
    try:
        listings = http_get_json(SIMPLIFY_NEW_GRAD_URL, timeout=15)
    except Exception:
        return []
    cutoff_ts = cutoff.timestamp()
    for item in listings:
        if not item.get("active") or not item.get("is_visible", True):
            continue
        ts = item.get("date_posted") or 0
        if ts < cutoff_ts:
            continue
        title = item.get("title") or ""
        locs = item.get("locations") or []
        loc = " | ".join(locs) if isinstance(locs, list) else str(locs)
        sponsorship = str(item.get("sponsorship") or "")
        pub_dt = dt.datetime.fromtimestamp(ts, tz=dt.timezone.utc)
        rec = make_job_record(
            source="simplify_new_grad",
            company=item.get("company_name") or "Company",
            title=title,
            location=loc or "United States",
            url=item.get("url") or "",
            published_at=pub_dt.isoformat(),
            desc=f"New Grad / Early Career listing ({item.get('category', '')}). Sponsorship: {sponsorship}.",
            sponsorship_hint=sponsorship,
        )
        if rec:
            rec["tier"] = "Bullseye Fit"
            results.append(rec)
    del listings
    gc.collect()
    return results


# Dedicated Faith-Based LinkedIn Queries — run FIRST, STRICT 24-hour window (f_TPR=r86400)!
LINKEDIN_FAITH_QUERIES = [
    ("(\"Life.Church\" OR \"YouVersion\" OR \"Come and See\" OR Gloo OR Hallow OR BibleProject OR Subsplash OR Pushpay) (Product OR Program OR Project OR Operations OR Analyst)", "United States", ""),
    ("(\"Samaritan's Purse\" OR \"Compassion International\" OR \"World Vision\" OR \"Ramsey Solutions\" OR \"Planning Center\" OR \"RightNow Media\" OR Thrivent OR \"Habitat for Humanity\") (Product OR Program OR Project OR Operations OR Analyst)", "United States", ""),
    ("(Christian OR Church OR Ministry OR Faith) (\"Product Manager\" OR \"Program Manager\" OR \"Project Manager\" OR \"Operations Manager\" OR \"Business Analyst\")", "United States", ""),
]

LINKEDIN_GRAD_QUERIES = [
    ("Associate Product Manager OR Product Manager Graduate OR Product Manager 2027", "United States", "2,3"),
    ("New Grad Product Manager OR Rotational Product Manager OR APM", "United States", "2"),
    ("Associate Program Manager OR Program Manager Graduate OR Technical Program Manager New Grad", "United States", "2,3"),
    ("Business Analyst New Grad OR Product Analyst New Grad OR Strategy Operations Associate", "United States", "2,3"),
    ("Supply Chain New Grad OR Operations Manager New Grad OR Leadership Development Program", "United States", "2,3"),
    ("Engineering Management New Grad OR Project Manager Associate OR BizOps Associate", "United States", "2,3"),
    ("Product Manager OR Program Manager OR Business Analyst OR Operations", "Raleigh, North Carolina", "2,3"),
    ("Product Manager OR Operations OR Supply Chain OR Analyst", "Charlotte, North Carolina", "2,3"),
]


def fetch_bamboohr(company: str, slug: str, cutoff: dt.datetime | None = None) -> list[dict[str, Any]]:
    """Fetch open roles from a BambooHR public JSON career board strictly posted within cutoff (24h)."""
    results: list[dict[str, Any]] = []
    now = dt.datetime.now(dt.timezone.utc)
    eff_cutoff = cutoff or (now - dt.timedelta(hours=24))
    try:
        data = http_get_json(f"https://{slug}.bamboohr.com/careers/list", timeout=12)
    except Exception:
        return []
    for item in (data.get("result") or []):
        jid = item.get("id")
        title = str(item.get("jobOpeningName") or "").strip()
        loc_obj = item.get("location") or {}
        if isinstance(loc_obj, dict):
            loc = ", ".join(p for p in [loc_obj.get("city"), loc_obj.get("state")] if p) or ("Remote - US" if item.get("isRemote") else "United States")
        else:
            loc = str(loc_obj or "United States")
        is_chr = bool(CHRISTIAN_ORG_REGEX.search(company or ""))
        if not title:
            continue
        if is_chr:
            if FAITH_EXCLUDE_TITLE_REGEX.search(title) or not (ROLE_REGEX.search(title) or FAITH_ROLE_REGEX.search(title)):
                continue
        elif not ROLE_REGEX.search(title) or EXCLUDE_TITLE_REGEX.search(title):
            continue
        desc = ""
        raw_date = item.get("datePosted") or item.get("dateCreated") or item.get("createdDate") or ""
        if jid:
            try:
                det = http_get_json(f"https://{slug}.bamboohr.com/careers/{jid}/detail", timeout=10)
                jo = (det.get("result") or {}).get("jobOpening") or {}
                desc = strip_html(jo.get("description") or "")
                raw_date = raw_date or jo.get("datePosted") or jo.get("dateCreated") or jo.get("postedDate") or ""
            except Exception:
                pass
        # STRICT 24h rule: never stamp evergreen undated BambooHR jobs as "today"
        pub_dt = parse_iso_dt(str(raw_date))
        if not pub_dt or pub_dt < eff_cutoff:
            continue
        rec = make_job_record(
            source="bamboohr",
            company=company,
            title=title,
            location=loc,
            url=f"https://{slug}.bamboohr.com/careers/{jid}" if jid else f"https://{slug}.bamboohr.com/careers",
            published_at=pub_dt.isoformat(),
            desc=desc or f"{title} at {company} ({loc}).",
        )
        if rec:
            results.append(rec)
    return results


def canonical_role_key(company: str, title: str) -> tuple[str, str]:
    """Normalize (company, title) to catch reposted LinkedIn/ATS jobs even when the URL or job_id changes."""
    c = re.sub(
        r"\b(?:inc\.?|incorporated|corp\.?|corporation|llc|ltd\.?|limited|co\.?|company|careers|usa|u\.s\.a\.?|group|holdings)\b",
        " ",
        (company or "").lower(),
    )
    c = re.sub(r"[^a-z0-9]+", " ", c).strip()
    t = re.sub(r"\([^)]*,\s*[A-Za-z]{2}[^)]*\)", " ", (title or "").lower())
    t = re.sub(r"[^a-z0-9]+", " ", t).strip()
    return (c, t)


def _linkedin_card_within_hours(time_text: str, datetime_attr: str, max_hours: int, card_html: str = "") -> bool:
    """Strictly verify a LinkedIn card is genuinely NEW (NOT reposted!) and within max_hours."""
    t = (time_text or "").strip().lower()
    if "repost" in t:
        return False
    if card_html:
        meta_m = re.search(r"base-search-card__metadata[^>]*>(.*?)</div>", card_html, re.S | re.I)
        if meta_m and "repost" in meta_m.group(1).lower():
            return False
        listdate_m = re.search(r"job-search-card__listdate[^>]*>(.*?)</", card_html, re.S | re.I)
        if listdate_m and "repost" in listdate_m.group(1).lower():
            return False
    if any(k in t for k in ("week", "month", "year")):
        return False
    m_day = re.search(r"(\d+)\s*days?\s+ago", t)
    if m_day:
        return int(m_day.group(1)) * 24 <= max_hours
    m_hr = re.search(r"(\d+)\s*hours?\s+ago", t)
    if m_hr:
        return int(m_hr.group(1)) <= max_hours
    if any(k in t for k in ("just now", "minute", "min", "second", "today")):
        return True
    if datetime_attr:
        parsed = parse_iso_dt(datetime_attr)
        if parsed:
            now_utc = dt.datetime.now(dt.timezone.utc)
            # LinkedIn datetime is date-only ("2026-12-05") -> midnight UTC; allow 24h + 12h TZ buffer max
            return (now_utc - parsed).total_seconds() <= (max_hours + 12) * 3600
    return False


def _linkedin_detail_is_fresh_non_repost(dbody: str, max_hours: int) -> bool:
    """Verify LinkedIn jobPosting detail HTML is NOT a reposted/stale listing."""
    if not dbody:
        return True
    pt_m = re.search(r"posted-time-ago__text[^>]*>(.*?)</span>", dbody, re.S | re.I)
    if pt_m:
        pt_txt = html.unescape(re.sub(r"<[^>]+>", "", pt_m.group(1))).strip()
        if "repost" in pt_txt.lower():
            return False
        if pt_txt and not _linkedin_card_within_hours(pt_txt, "", max_hours):
            return False
    top_m = re.search(r"topcard__flavor-row[^>]*>(.*?)</div>", dbody, re.S | re.I)
    if top_m and "repost" in top_m.group(1).lower():
        return False
    ld_m = re.search(r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>', dbody, re.S | re.I)
    if ld_m:
        try:
            ld = json.loads(ld_m.group(1))
            dp = str(ld.get("datePosted") or "").strip()
            if dp:
                parsed = parse_iso_dt(dp)
                if parsed and (dt.datetime.now(dt.timezone.utc) - parsed).total_seconds() > (max_hours + 12) * 3600:
                    return False
        except Exception:
            pass
    return True


# LinkedIn Job IDs increment monotonically (~1.5M-5M/day globally). Reposted jobs keep their
# original weeks/months-old Job ID (10M-60M+ behind today's frontier), so filtering IDs more
# than 7.5M behind the current batch frontier cleanly drops silent ATS/LinkedIn reposts!
LINKEDIN_24H_MAX_JID_SPAN = 7_500_000


def fetch_linkedin_24h(hours: int = 24) -> list[dict[str, Any]]:
    """
    Fetch strictly <=24h BRAND-NEW (non-reposted) Faith-Based + Entry-Level / May 2027 Grad
    jobs from LinkedIn's public guest jobs endpoint using 4 anti-repost layers:
      1. sortBy=DD + f_TPR=r86400 (newest first)
      2. Explicit "Reposted" & stale <time> rejection on search card HTML
      3. Sequential LinkedIn job_id cohort freshness floor (drops silent weeks-old reposts)
      4. Detail-page posted-time-ago / repost / JSON-LD datePosted check
    """
    import time as _time

    tpr_sec = max(3600, int(hours) * 3600)
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
    }
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    seen_ids: set[str] = set()
    all_seen_jids: list[int] = []
    candidates: list[dict[str, Any]] = []

    query_plan = (
        [(kw, loc_q, exp, tpr_sec, True) for kw, loc_q, exp in LINKEDIN_FAITH_QUERIES]
        + [(kw, loc_q, exp, tpr_sec, False) for kw, loc_q, exp in LINKEDIN_GRAD_QUERIES]
    )

    for keywords, loc_q, exp_levels, tpr_sec, is_faith_query in query_plan:
        try:
            q_params = {
                "keywords": keywords,
                "location": loc_q,
                "f_TPR": f"r{tpr_sec}",
                "sortBy": "DD",
                "start": 0,
            }
            if exp_levels:
                q_params["f_E"] = exp_levels
            qs = urllib.parse.urlencode(q_params)
            url = f"https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?{qs}"
            body = ""
            for attempt in range(2):
                try:
                    req = urllib.request.Request(url, headers=headers)
                    with urllib.request.urlopen(req, timeout=14) as resp:
                        body = resp.read().decode("utf-8", errors="ignore")
                    break
                except urllib.error.HTTPError as he:
                    if he.code == 429 and attempt == 0:
                        _time.sleep(2.2)
                        continue
                    raise
            cards = re.findall(r"<li[^>]*>(.*?)</li>", body, re.S)
            for c in cards:
                t_m = re.search(r'base-search-card__title[^>]*>(.*?)</', c, re.S)
                c_m = re.search(r'base-search-card__subtitle[^>]*>.*?<a[^>]*>(.*?)</a>|base-search-card__subtitle[^>]*>(.*?)</', c, re.S)
                l_m = re.search(r'job-search-card__location[^>]*>(.*?)</', c, re.S)
                h_m = re.search(r'href="(https://[^"]*linkedin\.com/jobs/view/[^"?]+)', c)
                d_m = re.search(r'datetime="([^"]+)"', c)
                time_m = re.search(r'<time[^>]*>(.*?)</time>', c, re.S)
                if not (t_m and h_m):
                    continue
                job_url = h_m.group(1).strip()
                jid_m = re.search(r"-(\d+)(?:/|$)", job_url)
                jid = jid_m.group(1) if jid_m else job_url
                if jid.isdigit():
                    all_seen_jids.append(int(jid))
                time_txt = html.unescape(re.sub(r"<[^>]+>", "", time_m.group(1))).strip() if time_m else ""
                dt_attr = d_m.group(1).strip() if d_m else ""
                if not _linkedin_card_within_hours(time_txt, dt_attr, hours, card_html=c):
                    continue
                if jid in seen_ids:
                    continue
                title = html.unescape(re.sub(r"<[^>]+>", "", t_m.group(1))).strip()
                company = html.unescape(re.sub(r"<[^>]+>", "", (c_m.group(1) or c_m.group(2)) if c_m else "")).strip()
                location = html.unescape(re.sub(r"<[^>]+>", "", l_m.group(1))).strip() if l_m else loc_q
                is_chr = bool(CHRISTIAN_ORG_REGEX.search(company or "") or CHRISTIAN_ORG_REGEX.search(title or ""))
                if not company:
                    continue
                if is_chr:
                    if FAITH_EXCLUDE_TITLE_REGEX.search(title) or not (ROLE_REGEX.search(title) or FAITH_ROLE_REGEX.search(title)):
                        continue
                else:
                    if not ROLE_REGEX.search(title) or EXCLUDE_TITLE_REGEX.search(title):
                        continue
                if not is_us_location(location):
                    continue
                seen_ids.add(jid)
                candidates.append({
                    "jid": jid,
                    "company": company,
                    "title": title,
                    "location": location,
                    "url": job_url,
                    "published_at": (d_m.group(1).strip() if d_m else now_iso),
                    "is_christian_hint": is_chr or is_faith_query,
                })
            _time.sleep(0.85 if is_faith_query else 0.45)
        except Exception:
            continue

    # Layer 3: Reject silent reposts whose LinkedIn job_id is weeks/months behind today's ID frontier!
    if len(all_seen_jids) >= 5:
        max_jid = max(all_seen_jids)
        allowed_span = int(LINKEDIN_24H_MAX_JID_SPAN * max(1.0, hours / 24.0))
        jid_floor = max_jid - allowed_span
        candidates = [
            x for x in candidates
            if (not x["jid"].isdigit()) or int(x["jid"]) >= jid_floor
        ]

    # Prioritize Faith-Based organizations FIRST, then May 2027 Grad/Associate, then newest Job ID!
    candidates.sort(
        key=lambda x: (
            1 if x.get("is_christian_hint") else 0,
            1 if is_grad_or_early_career(x["title"]) else 0,
            0 if is_senior_edge_title(x["title"]) else 1,
            int(x["jid"]) if x["jid"].isdigit() else 0,
        ),
        reverse=True,
    )
    results: list[dict[str, Any]] = []
    for item in candidates[:32]:
        desc = ""
        is_repost = False
        if item["jid"].isdigit():
            try:
                det_url = f"https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{item['jid']}"
                req = urllib.request.Request(det_url, headers=headers)
                with urllib.request.urlopen(req, timeout=12) as resp:
                    dbody = resp.read().decode("utf-8", errors="ignore")
                if not _linkedin_detail_is_fresh_non_repost(dbody, hours):
                    is_repost = True
                else:
                    dm = re.search(r'show-more-less-html__markup[^>]*>(.*?)</div>', dbody, re.S)
                    if dm:
                        desc = html.unescape(re.sub(r"<[^>]+>", " ", dm.group(1)))
                        desc = re.sub(r"\s+", " ", desc).strip()
                _time.sleep(0.3)
            except Exception:
                pass
        if is_repost:
            continue
        rec = make_job_record(
            source="linkedin",
            company=item["company"],
            title=item["title"],
            location=item["location"],
            url=item["url"],
            published_at=item["published_at"],
            desc=desc or f"{item['title']} at {item['company']} ({item['location']}). Newly posted on LinkedIn in the last 24 hours.",
        )
        if rec:
            results.append(rec)
    gc.collect()
    return results


def fetch_all_live_jobs(
    hours: int = 24,
    seen_urls: set[str] | None = None,
    only_new: bool = False,
    seen_role_keys: set[tuple[str, str]] | None = None,
) -> dict[str, Any]:
    now = dt.datetime.now(dt.timezone.utc)
    cutoff = now - dt.timedelta(hours=hours)
    seen_set = seen_urls or set()
    seen_roles = seen_role_keys or set()

    # Keep concurrency low (2 workers on 512MB Render Free, 5 locally) so peak RAM stays tiny
    workers = 2 if (os.environ.get("RENDER") or os.environ.get("PORT")) else 5
    tasks = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        for b in sorted(set(GREENHOUSE_BOARDS)):
            tasks.append(pool.submit(fetch_greenhouse, b, cutoff))
        for b in sorted(set(ASHBY_BOARDS)):
            tasks.append(pool.submit(fetch_ashby, b, cutoff))
        for b in sorted(set(LEVER_BOARDS)):
            tasks.append(pool.submit(fetch_lever, b, cutoff))
        for comp, api_url, web_url in WORKDAY_BOARDS:
            tasks.append(pool.submit(fetch_workday, comp, api_url, web_url, hours))
        for comp, slug in SMARTRECRUITERS_BOARDS:
            tasks.append(pool.submit(fetch_smartrecruiters, comp, slug, cutoff))
        for comp, slug in BAMBOOHR_BOARDS:
            tasks.append(pool.submit(fetch_bamboohr, comp, slug, cutoff))
        tasks.append(pool.submit(fetch_simplify_new_grad, cutoff))
        tasks.append(pool.submit(fetch_linkedin_24h, hours))

        all_jobs: list[dict[str, Any]] = []
        for fut in concurrent.futures.as_completed(tasks):
            try:
                all_jobs.extend(fut.result())
            except Exception:
                pass

    deduped: list[dict[str, Any]] = []
    batch_seen: set[str] = set()
    batch_role_keys: set[tuple[str, str]] = set()
    by_source: dict[str, int] = {}
    # Order candidates: Christian Organizations FIRST, May 2027 Grad / Associate SECOND, Mid-Level THIRD, Senior edge LAST!
    def _priority_key(j: dict[str, Any]) -> tuple[int, int, int, str]:
        chr_pri = 1 if j.get("is_christian_org") else 0
        lvl = 2 if j.get("is_grad_role") else (0 if j.get("is_senior_role") else 1)
        return (chr_pri, lvl, 1 if j.get("nc_local") else 0, j.get("published_at", ""))

    for job in sorted(all_jobs, key=_priority_key, reverse=True):
        norm = normalize_url(job.get("url", ""))
        if not norm or norm in batch_seen:
            continue
        rkey = canonical_role_key(job.get("company", ""), job.get("title", ""))
        if rkey[0] and rkey[1] and rkey in batch_role_keys:
            continue
        batch_seen.add(norm)
        if rkey[0] and rkey[1]:
            batch_role_keys.add(rkey)
        job["normalized_url"] = norm
        job["already_seen"] = (norm in seen_set) or (bool(rkey[0] and rkey[1]) and rkey in seen_roles)
        if only_new and job["already_seen"]:
            continue
        by_source[job["source"]] = by_source.get(job["source"], 0) + 1
        deduped.append(job)

    return {
        "fetched_at_utc": now.isoformat(),
        "window_hours": hours,
        "total_matched": len(deduped),
        "by_source": by_source,
        "jobs": deduped,
    }
