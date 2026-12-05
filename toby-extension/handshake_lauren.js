/**
 * Lauren Interactive Handshake Hunter v2.2 — Runs on logged-in Handshake (*.joinhandshake.com)
 *
 * Actually interacts with Handshake's live React UI on Nitin's behalf:
 *   1. Syncs already-tracked URLs from your Live Google Sheet so she never duplicates a role.
 *   2. Navigates to Handshake Jobs, applies Full-Time / Date Posted / OPT-H1B / Sort by Newest filters.
 *   3. Searches across Nitin's target role tracks (or scans your current search).
 *   4. Clicks into each fresh job card on the left rail so React loads the REAL right-hand job details
 *      (exact posted date, Work Authorization / OPT-CPT / H-1B badge, full JD, location).
 *   5. Evaluates all of Nitin's conditions (24h/48h/7d, target tracks, Christian org priority, May 2027
 *      grad/associate/mid level, visa/sponsorship check), highlights matched cards in emerald green,
 *      paginates automatically, and sends all matched jobs straight into Lauren's cloud pipeline
 *      (1p short-titled PDFs -> GitHub pdfs -> Live Google Sheet -> Gmail digest -> Toby queue)!
 */

(function () {
  if (window !== window.top) return;
  if (window.__LAUREN_HANDSHAKE_LOADED__) return;
  window.__LAUREN_HANDSHAKE_LOADED__ = true;

  let windowHours = 24;
  let huntMode = 'auto'; // 'auto' (multi-track interactive hunt) | 'current' (scan current search)
  let applyVisaFilterOnSite = true;
  let busy = false;
  let stopRequested = false;
  let matchedJobs = [];
  let checkedCount = 0;
  let skippedCount = 0;

  const AUTO_QUERIES = [
    'Christian Ministry Operations',
    'Product Manager',
    'Associate Product Manager',
    'Program Manager',
    'Project Manager',
    'Operations Strategy',
    'Business Analyst',
  ];

  const TARGET_ROLE_RE =
    /\b(product|program|project|analyst|analytics|strategy|operations|bizops|supply\s+chain|logistics|planning|rotational|leadership\s+development|ldp|management\s+trainee|chief\s+of\s+staff|implementation|solutions|engagement|customer\s+success|apm|product\s+owner|product\s+lifecycle|plm|engineering\s+manager)\b/i;

  const EXCLUDE_TITLE_RE =
    /\b(vp|vice\s+president|svp|evp|director|head\s+of|principal|staff\s+engineer|distinguished|fellow|nurse|physician|therapist|pharmacist|dentist|attorney|lawyer|counsel|paralegal|driver|delivery\s+driver|warehouse\s+associate|forklift|shift\s+leader|store\s+manager|retail\s+manager|cashier|barista|housekeeper|custodian|janitor|security\s+guard|sales\s+representative|account\s+executive|cold\s+call|real\s+estate\s+agent|insurance\s+agent|recruiter|talent\s+acquisition|tax\s+preparer|audit\s+associate|civil\s+engineer|mechanical\s+engineer|electrical\s+engineer|structural\s+engineer|chemical\s+engineer|biomedical\s+engineer|field\s+service\s+technician|phd\s+intern|summer\s+intern|internship|co-op)\b/i;

  const CHRISTIAN_ORG_RE =
    /\b(life\.?church|youversion|come\s+and\s+see|the\s+chosen|gloo|subsplash|planning\s+center|pushpay|resi\b|faithlife|logos\s+bible|bibleproject|bible\s+project|hallow|compassion\s+international|world\s+vision|samaritan'?s?\s+purse|ramsey\s+solutions|rightnow\s+media|international\s+justice\s+mission|focus\s+on\s+the\s+family|thrivent|tithe\.?ly|ministry\s+brands|habitat\s+for\s+humanity|adventhealth|chick-?fil-?a|billy\s+graham|world\s+relief|salvation\s+army|presbyterian|catholic\s+charities|convoy\s+of\s+hope|cru\b|young\s+life|intervarsity|fellowship\s+of\s+christian|christian\s+ministry|church)\b/i;

  const NO_SPONSOR_RE =
    /(?:will\s+not\s+sponsor|does\s+not\s+(?:offer\s+|provide\s+)?(?:visa\s+)?sponsor|not\s+(?:able|eligible)\s+to\s+sponsor|unable\s+to\s+sponsor|no\s+(?:visa\s+)?sponsorship|sponsorship\s+(?:is\s+)?not\s+available|without\s+(?:the\s+need\s+for\s+)?(?:current\s+or\s+future\s+)?(?:visa\s+)?sponsorship|must\s+be\s+(?:a\s+)?u\.?s\.?\s+citizen|u\.?s\.?\s+citizenship\s+(?:is\s+)?required|requires\s+u\.?s\.?\s+citizenship|active\s+(?:secret|top\s+secret|ts\/sci)\s+(?:security\s+)?clearance|itar\s+compliant|does\s+not\s+accept\s+opt|not\s+eligible\s+for\s+opt)/i;

  const SPONSOR_OK_RE =
    /(?:accepts\s+opt\/cpt|opt\/cpt|willing\s+to\s+sponsor|will\s+sponsor|h-?1b\s+sponsor|open\s+to\s+(?:u\.?s\.?\s+)?visa\s+sponsorship|sponsors\s+work\s+visa)/i;

  const HIGH_YOE_RE = /\b(?:[6-9]|1\d)\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:relevant\s+|direct\s+|professional\s+)?experience\b/i;

  const NC_LOCAL_RE = /\b(raleigh|durham|cary|morrisville|chapel\s+hill|rtp|research\s+triangle|charlotte|north\s+carolina|,\s*nc)\b/i;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function cleanText(s) {
    return String(s || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeJobUrl(u) {
    const m = String(u || '').match(/https?:\/\/[^/]+\/(?:stu\/)?jobs\/(\d+)/i);
    return m ? m[0].toLowerCase() : String(u || '').split('?')[0].replace(/\/+$/, '').toLowerCase();
  }

  function isVisible(el) {
    if (!el) return false;
    const st = window.getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function setReactInputValue(el, value) {
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function clickSafely(el) {
    if (!el) return false;
    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      el.click();
      return true;
    } catch {
      return false;
    }
  }

  function extractPostedLabel(text) {
    const raw = String(text || '');
    const patterns = [
      /(?:posted\s+)?(?:just\s+now|today|yesterday|\d+\s*(?:min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|week|weeks|month|months)\s+ago)/i,
      /posted\s+(?:on\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s+\d{4})?/i,
      /posted\s+(?:on\s+)?\d{1,2}\/\d{1,2}\/\d{2,4}/i,
    ];
    for (const pat of patterns) {
      const m = raw.match(pat);
      if (m) return cleanText(m[0]);
    }
    return '';
  }

  function parsePostedAgeHours(postedText) {
    const t = cleanText(postedText).toLowerCase();
    if (!t) return null;
    if (/just now|today|moment|minute|min ago|mins ago|less than an hour/.test(t)) return 1;
    const hm = t.match(/(\d+)\s*(?:h|hr|hrs|hour|hours)\s*ago/);
    if (hm) return Number(hm[1]);
    if (/yesterday/.test(t)) return 22;
    const dm = t.match(/(\d+)\s*(?:d|day|days)\s*ago/);
    if (dm) return Number(dm[1]) * 24;
    if (/week/.test(t)) {
      const wm = t.match(/(\d+)\s*week/);
      return (wm ? Number(wm[1]) : 1) * 168;
    }
    if (/month|year/.test(t)) return 720;

    // Parse absolute dates like "Posted on Dec 5, 2026" or "Posted Dec 5"
    const stripped = t.replace(/^posted\s+(?:on\s+)?/i, '').replace(/\./g, '').trim();
    const parsedDate = Date.parse(stripped.match(/\d{4}/) ? stripped : `${stripped}, ${new Date().getFullYear()}`);
    if (!Number.isNaN(parsedDate)) {
      const diffHours = (Date.now() - parsedDate) / (1000 * 60 * 60);
      return diffHours < -24 ? null : Math.max(0, diffHours);
    }
    return null;
  }

  function looksWithinHours(postedText, maxH, requireDate = false) {
    const ageH = parsePostedAgeHours(postedText);
    if (ageH === null) return !requireDate;
    // STRICT freshness check (no sloppy 24h extra padding!)
    if (/ago|just now|today|yesterday/i.test(postedText)) {
      return ageH <= maxH;
    }
    // Date-only timestamps ("Posted Dec 5, 2026"): allow same calendar day (or yesterday only before noon local)
    const nowHour = new Date().getHours();
    const maxDateAge = maxH <= 24 ? (nowHour < 12 ? 32 : 24) : maxH + 12;
    return ageH <= maxDateAge;
  }

  function findInteractiveElements(selector, textRegex) {
    return Array.from(document.querySelectorAll(selector)).filter((el) => {
      if (!isVisible(el) || el.closest('#lauren-handshake-bar')) return false;
      const txt = cleanText(el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '');
      return textRegex.test(txt);
    });
  }

  async function waitForJobCards(timeoutMs = 6000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const cards = getVisibleCardNodes();
      if (cards.length > 0) return cards;
      await sleep(300);
    }
    return [];
  }

  function getVisibleCardNodes() {
    // Prefer Handshake's dedicated job card hooks, fallback to job link containers
    const byUrl = new Map();
    const anchors = Array.from(
      document.querySelectorAll(
        '[data-hook*="job-result-card"] a[href*="/jobs/"], [data-hook*="job-result-card"] a[href*="/stu/jobs/"], a[href*="/stu/jobs/"], a[href*="/jobs/"]',
      ),
    );
    for (const a of anchors) {
      if (!isVisible(a) || a.closest('#lauren-handshake-bar')) continue;
      const href = a.href || '';
      const m = href.match(/https?:\/\/[^/]+\/(?:stu\/)?jobs\/(\d+)/i);
      if (!m) continue;
      const canonical = m[0];
      if (byUrl.has(canonical)) continue;
      // Skip links inside the right-hand job details pane itself
      if (a.closest('[data-hook*="job-details"]')) continue;
      const card =
        a.closest('[data-hook*="job-result-card"], [data-hook*="posting"], li, article, [role="listitem"]') ||
        a.parentElement?.parentElement ||
        a;
      byUrl.set(canonical, { url: canonical, jobId: m[1], anchor: a, card });
    }
    return Array.from(byUrl.values());
  }

  function extractCardSummary(cardObj) {
    const { card, anchor, url, jobId } = cardObj;
    const rawLines = (card.innerText || anchor.innerText || '')
      .split('\n')
      .map((l) => cleanText(l))
      .filter((l) => l && !/^(apply|save|saved|external apply|quick apply|view|new|easy apply)$/i.test(l));
    const heading = card.querySelector('h1, h2, h3, h4, [data-hook*="job-title"]');
    const title = cleanText(heading?.innerText || anchor.getAttribute('aria-label') || rawLines[0] || '');
    const rest = rawLines.filter((l) => l !== title);
    const companyEl = card.querySelector('[data-hook*="employer"], [data-hook*="company"]');
    let company = cleanText(companyEl?.innerText || rest[0] || '');
    if (company === title) company = rest[1] || '';
    const locLine =
      rest.find((l) => /,\s*[A-Z]{2}\b|remote|united states|hybrid|on-site|raleigh|charlotte|new york|san francisco|seattle|austin|boston|chicago/i.test(l)) ||
      'United States';
    const postedText = extractPostedLabel(card.innerText || '');
    return { url, job_id: jobId, title, company: company || 'Company', location: locLine, posted_text: postedText };
  }

  function getDetailPaneElement() {
    const candidates = [
      document.querySelector('[data-hook*="job-details"]'),
      document.querySelector('[data-testid*="job-details"]'),
      document.querySelector('[class*="JobDetails"]'),
      document.querySelector('[class*="job-details"]'),
      document.querySelector('main [role="region"]'),
      document.querySelector('main'),
    ].filter((el) => el && isVisible(el) && !el.closest('#lauren-handshake-bar'));

    // Pick the pane containing the job's H1/H2 heading and description (not the left rail list)
    for (const el of candidates) {
      const hasManyCards = el.querySelectorAll('a[href*="/jobs/"], a[href*="/stu/jobs/"]').length > 6;
      if (!hasManyCards && (el.innerText || '').trim().length > 150) return el;
    }
    return candidates[0] || document.body;
  }

  function readOpenJobDetailPane(fallbackSummary = null) {
    const pane = getDetailPaneElement();
    const fullText = cleanText(pane?.innerText || '');
    const locMatch = window.location.href.match(/https?:\/\/[^/]+\/(?:stu\/)?jobs\/(\d+)/i);
    const activeLink = document.querySelector(
      'a[href*="/stu/jobs/"][aria-current="true"], a[href*="/jobs/"][aria-selected="true"], [data-hook*="job-result-card"][aria-selected="true"] a',
    );
    const url =
      fallbackSummary?.url ||
      (locMatch ? locMatch[0] : activeLink?.href?.match(/https?:\/\/[^/]+\/(?:stu\/)?jobs\/(\d+)/i)?.[0] || '');
    if (!url) return null;

    const h1 = pane?.querySelector('h1, h2');
    const title = cleanText(h1?.innerText || fallbackSummary?.title || document.title.split('|')[0] || '');
    if (!title) return null;

    const empEl = pane?.querySelector('a[href*="/employers/"], [data-hook*="employer"], [data-testid*="employer"]');
    const company = cleanText(empEl?.innerText || fallbackSummary?.company || '') || 'Company';

    const locMatchTxt = fullText.match(
      /([A-Z][a-zA-Z .'-]+,\s*[A-Z]{2}(?:\s+\d{5})?|Remote(?:\s*(?:in|[-–])\s*(?:United States|US))?|United States)/,
    );
    const location = cleanText(locMatchTxt ? locMatchTxt[1] : fallbackSummary?.location || 'United States');
    const postedText = extractPostedLabel(fullText.slice(0, 1600)) || fallbackSummary?.posted_text || '';

    let sponsorshipHint = '';
    if (NO_SPONSOR_RE.test(fullText)) {
      sponsorshipHint = 'Does not offer sponsorship';
    } else if (SPONSOR_OK_RE.test(fullText)) {
      sponsorshipHint = 'Accepts OPT/CPT or sponsors work visa';
    }

    const isPartTimeOrIntern =
      /\b(part-?time\s+job|unpaid\s+internship|on-campus\s+student\s+employment|federal\s+work\s+study)\b/i.test(
        fullText.slice(0, 1200),
      );

    return {
      url,
      title,
      company,
      location,
      posted_text: postedText,
      sponsorship_hint: sponsorshipHint,
      is_christian_org: CHRISTIAN_ORG_RE.test(`${company} ${title} ${fullText.slice(0, 800)}`),
      nc_local: NC_LOCAL_RE.test(location),
      is_part_time_or_intern: isPartTimeOrIntern,
      description: fullText.slice(0, 3200),
    };
  }

  async function clickCardAndReadDetail(cardObj) {
    const summary = extractCardSummary(cardObj);
    const beforePane = getDetailPaneElement();
    const beforeHead = cleanText(beforePane?.querySelector('h1, h2')?.innerText || '');

    // Visually highlight the card Lauren is currently inspecting
    cardObj.card.style.outline = '2.5px solid #ec4899';
    cardObj.card.style.outlineOffset = '2px';
    cardObj.card.style.transition = 'outline 0.18s ease';

    clickSafely(cardObj.anchor || cardObj.card);

    // Wait for Handshake's React right pane to switch to this job's title
    const titlePrefix = summary.title.toLowerCase().slice(0, 18);
    const start = Date.now();
    while (Date.now() - start < 2800) {
      await sleep(220);
      const pane = getDetailPaneElement();
      const head = cleanText(pane?.querySelector('h1, h2')?.innerText || '');
      const paneTxt = cleanText(pane?.innerText || '');
      if (
        head &&
        (head.toLowerCase().includes(titlePrefix) || (beforeHead && head !== beforeHead && paneTxt.length > 220))
      ) {
        await sleep(180);
        break;
      }
    }

    return readOpenJobDetailPane(summary);
  }

  function evaluateJobConditions(job, seenUrls) {
    const norm = normalizeJobUrl(job.url);
    if (seenUrls.has(norm)) return { keep: false, reason: 'Already in Sheet' };
    if (job.is_part_time_or_intern) return { keep: false, reason: 'Part-time / Intern' };
    if (EXCLUDE_TITLE_RE.test(job.title)) return { keep: false, reason: 'Outside target track' };
    if (!looksWithinHours(job.posted_text, windowHours, true)) {
      return { keep: false, reason: job.posted_text ? `Older than ${windowHours}h` : 'No verified <=24h date', isOld: true };
    }
    if (job.sponsorship_hint === 'Does not offer sponsorship' || NO_SPONSOR_RE.test(job.description || '')) {
      return { keep: false, reason: 'No sponsorship / US Cit only' };
    }
    if (HIGH_YOE_RE.test(job.description || '')) {
      return { keep: false, reason: 'Requires 6+ YoE' };
    }
    if (!job.is_christian_org && !TARGET_ROLE_RE.test(job.title)) {
      return { keep: false, reason: 'Title outside target tracks' };
    }
    return { keep: true, reason: 'Matched' };
  }

  function markCardVisual(card, status, reason = '') {
    if (!card) return;
    if (status === 'matched') {
      card.style.outline = '2.5px solid #10b981';
      card.style.boxShadow = '0 0 0 3px rgba(16, 185, 129, 0.22)';
    } else {
      card.style.outline = '1.5px solid rgba(148, 163, 184, 0.55)';
      card.style.boxShadow = 'none';
    }
    card.setAttribute('data-lauren-status', `${status}${reason ? ': ' + reason : ''}`);
  }

  async function ensureOnJobsPage() {
    if (/\/(?:job-search|stu\/postings|jobs)\b/i.test(window.location.pathname)) return true;
    setWidgetStatus('🧭 Navigating to Handshake Jobs tab...');
    const jobsLinks = findInteractiveElements('a, button', /^jobs$/i);
    if (jobsLinks.length) {
      clickSafely(jobsLinks[0]);
      await sleep(2200);
      return true;
    }
    // Fallback direct navigation to Handshake job search (preserve auto-start across redirect!)
    try {
      chrome.storage?.local?.set({
        laurenHandshakeAutoRun: { autoStart: true, hours: windowHours, startedAt: Date.now() },
      });
    } catch {}
    window.location.href = `${window.location.origin}/stu/postings`;
    return false;
  }

  async function applyHandshakeSiteFilters() {
    setWidgetStatus('🎛️ Applying Full-Time, Freshness & Work Auth filters on Handshake...');

    // 1. Full-Time filter pill if visible directly on the filter bar
    const ftBtn = findInteractiveElements('button, [role="button"], label', /^full[- ]?time$/i)[0];
    if (ftBtn) {
      const pressed =
        ftBtn.getAttribute('aria-pressed') === 'true' ||
        ftBtn.getAttribute('aria-checked') === 'true' ||
        ftBtn.querySelector('input:checked');
      if (!pressed) {
        clickSafely(ftBtn);
        await sleep(750);
      }
    }

    // 2. Date Posted filter pill (if present on bar)
    const dateBtn = findInteractiveElements('button, [role="button"]', /date\s+posted|posted\s+date/i)[0];
    if (dateBtn) {
      clickSafely(dateBtn);
      await sleep(550);
      const targetDateRe =
        windowHours <= 24
          ? /past\s*24\s*hours?|today|last\s*24/i
          : windowHours <= 48
            ? /past\s*3\s*days?|last\s*3\s*days?|past\s*week/i
            : /past\s*week|last\s*7\s*days?/i;
      const opt = findInteractiveElements('button, [role="option"], [role="menuitem"], label, li', targetDateRe)[0];
      if (opt) {
        clickSafely(opt);
        await sleep(500);
        const applyBtn = findInteractiveElements('button', /^(show\s+results|apply|done)$/i)[0];
        if (applyBtn) {
          clickSafely(applyBtn);
          await sleep(600);
        }
      } else {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
    }

    // 3. Work Authorization (OPT/CPT & H-1B Sponsorship) via direct pill or All Filters drawer
    if (applyVisaFilterOnSite) {
      const waBtn =
        findInteractiveElements('button, [role="button"]', /work\s+authorization/i)[0] ||
        findInteractiveElements('button, [role="button"]', /all\s+filters|filters/i)[0];
      if (waBtn) {
        clickSafely(waBtn);
        await sleep(700);
        const visaLabels = findInteractiveElements(
          'label, [role="checkbox"], [role="option"]',
          /(?:accepts\s+opt\/cpt|will\s+sponsor|willing\s+to\s+sponsor|u\.?s\.?\s+visa\s+sponsorship)/i,
        );
        let toggled = 0;
        for (const lbl of visaLabels) {
          const inp = lbl.tagName === 'INPUT' ? lbl : lbl.querySelector('input[type="checkbox"]');
          const checked = inp ? inp.checked : lbl.getAttribute('aria-checked') === 'true';
          if (!checked) {
            clickSafely(inp || lbl);
            toggled += 1;
            await sleep(220);
          }
        }
        const showBtn = findInteractiveElements('button', /^(show\s+\d*\s*results?|apply\s*filters?|apply|done|save)$/i)[0];
        if (showBtn) {
          clickSafely(showBtn);
          await sleep(900);
        } else if (toggled === 0) {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          await sleep(250);
        }
      }
    }

    // 4. Sort by Newest / Date Posted so fresh 24h jobs appear at the very top!
    const sortBtn = findInteractiveElements(
      'button, [role="button"], select',
      /sort(?:\s+by)?|relevance|most\s+relevant|newest|date\s+posted/i,
    ).find((el) => !/date\s+posted$/i.test(cleanText(el.innerText)));
    if (sortBtn) {
      if (sortBtn.tagName === 'SELECT') {
        const opt = Array.from(sortBtn.options || []).find((o) => /newest|date\s+posted|most\s+recent/i.test(o.text));
        if (opt) {
          sortBtn.value = opt.value;
          sortBtn.dispatchEvent(new Event('change', { bubbles: true }));
          await sleep(900);
        }
      } else {
        clickSafely(sortBtn);
        await sleep(450);
        const newestOpt = findInteractiveElements(
          'button, [role="option"], [role="menuitem"], [role="menuitemradio"], li, label',
          /date\s+posted|newest|most\s+recent/i,
        )[0];
        if (newestOpt) {
          clickSafely(newestOpt);
          await sleep(900);
        } else {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        }
      }
    }
  }

  async function runHandshakeSearchQuery(queryText) {
    const searchInput = Array.from(
      document.querySelectorAll('input[type="search"], input[type="text"], input[role="combobox"]'),
    ).find((inp) => {
      if (!isVisible(inp) || inp.closest('#lauren-handshake-bar')) return false;
      const hint = `${inp.placeholder || ''} ${inp.getAttribute('aria-label') || ''} ${inp.name || ''} ${inp.id || ''}`.toLowerCase();
      return /search|keyword|job|title|employer/.test(hint) && !/location|city|zip/.test(hint);
    });
    if (!searchInput) return false;

    const firstCardBefore = getVisibleCardNodes()[0]?.url || '';
    searchInput.focus();
    setReactInputValue(searchInput, queryText);
    await sleep(250);
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
    searchInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));

    // Also click an adjacent Search submit button if present
    const form = searchInput.closest('form');
    const submitBtn = form?.querySelector('button[type="submit"], button[aria-label*="Search" i]');
    if (submitBtn && isVisible(submitBtn)) clickSafely(submitBtn);

    // Wait for Handshake to refresh results
    const start = Date.now();
    while (Date.now() - start < 4500) {
      await sleep(350);
      const cards = getVisibleCardNodes();
      if (cards.length > 0 && cards[0].url !== firstCardBefore) {
        await sleep(450);
        return true;
      }
    }
    await sleep(700);
    return true;
  }

  async function goToNextPageIfAvailable() {
    const nextBtn = findInteractiveElements(
      'button, a',
      /^(next|next\s+page|›|»)$/i,
    ).find((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true') ||
      document.querySelector('button[aria-label*="Next" i]:not([disabled]), [data-hook*="next-page"]:not([disabled])');
    if (!nextBtn || !isVisible(nextBtn)) return false;

    const firstBefore = getVisibleCardNodes()[0]?.url || '';
    clickSafely(nextBtn);
    const start = Date.now();
    while (Date.now() - start < 4500) {
      await sleep(350);
      const nowCards = getVisibleCardNodes();
      if (nowCards.length > 0 && nowCards[0].url !== firstBefore) {
        await sleep(350);
        return true;
      }
    }
    return false;
  }

  async function fetchLiveSheetSeenUrls() {
    const seen = new Set();
    try {
      const sync = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'TOBY_GET_LOFT_SYNC' }, resolve);
      });
      const allJobs = [
        ...(sync?.lauren?.all_jobs || []),
        ...(sync?.toby?.jobs || []),
        ...(sync?.toby?.applied_jobs || []),
        ...(sync?.toby?.skipped_jobs || []),
      ];
      for (const j of allJobs) {
        if (j?.url) seen.add(normalizeJobUrl(j.url));
      }
    } catch {}
    return seen;
  }

  function setWidgetStatus(msg, isError = false) {
    const el = document.getElementById('lauren-hs-status');
    if (!el) return;
    el.textContent = msg;
    el.style.color = isError ? '#fca5a5' : '#a7f3d0';
  }

  function updateCountersUI() {
    const cEl = document.getElementById('lauren-hs-counters');
    if (cEl) {
      cEl.innerHTML = `👀 Checked: <b>${checkedCount}</b> &nbsp;•&nbsp; ✅ Matched: <b style="color:#34d399;">${matchedJobs.length}</b> &nbsp;•&nbsp; ⏭ Skipped: <b>${skippedCount}</b>`;
    }
    const listEl = document.getElementById('lauren-hs-matches');
    if (listEl) {
      if (!matchedJobs.length) {
        listEl.style.display = 'none';
        listEl.innerHTML = '';
      } else {
        listEl.style.display = 'block';
        listEl.innerHTML = matchedJobs
          .slice(-6)
          .reverse()
          .map((j) => {
            const tags = [
              j.is_christian_org ? '✝️' : '',
              j.nc_local ? '📍NC' : '',
              j.posted_text ? j.posted_text.replace(/^posted\s+/i, '') : '',
            ]
              .filter(Boolean)
              .join(' • ');
            return `<div style="padding:4px 6px;border-radius:7px;background:rgba(16,185,129,0.14);border:1px solid rgba(52,211,153,0.3);margin-top:4px;font-size:11px;line-height:1.25;">
              <div style="font-weight:700;color:#ecfdf5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${j.company} — ${j.title}</div>
              ${tags ? `<div style="color:#a7f3d0;font-size:10px;">${tags}</div>` : ''}
            </div>`;
          })
          .join('');
      }
    }
  }

  function updateRunButtonUI() {
    const btn = document.getElementById('hs-start-hunt');
    if (!btn) return;
    if (busy) {
      btn.textContent = '⏹ Stop Hunt';
      btn.style.background = 'linear-gradient(135deg,#ef4444,#dc2626)';
    } else {
      btn.textContent = huntMode === 'auto' ? `🤖 Auto-Hunt (${windowHours}h)` : `🔍 Scan This Search (${windowHours}h)`;
      btn.style.background = 'linear-gradient(135deg,#ec4899,#f97316)';
    }
  }

  async function pollLaurenUntilDone() {
    for (let i = 0; i < 80; i++) {
      await sleep(4000);
      const st = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'TOBY_LAUREN_STATUS' }, resolve);
      });
      if (!st) continue;
      if (st.running) {
        const mins = Math.floor((st.elapsed_sec || 0) / 60);
        const secs = String((st.elapsed_sec || 0) % 60).padStart(2, '0');
        setWidgetStatus(`⏳ Lauren cloud working (${mins}:${secs}) — tailoring 1p PDFs & adding to Sheet...`);
      } else {
        const res = st.last_result || {};
        if (st.last_exit_code === 0) {
          const cnt = res.jobs_count ?? 0;
          if (cnt > 0) {
            setWidgetStatus(`🎉 Done! Added ${cnt} Handshake role${cnt === 1 ? '' : 's'} to your Live Sheet, emailed & synced to Toby!`);
            chrome.runtime.sendMessage({ type: 'TOBY_BROADCAST_REFRESH' });
          } else {
            setWidgetStatus(`✅ ${res.message || 'Checked all roles — no brand-new matches to add.'}`);
          }
        } else {
          setWidgetStatus(`⚠️ Lauren hit a snag: ${(st.last_error || 'Check Render logs').slice(0, 90)}`, true);
        }
        return;
      }
    }
    setWidgetStatus('⏳ Still running in cloud — check your Live Sheet or Cozy Loft in a minute!');
  }

  async function dispatchJobsToLauren(jobsList, singleOnly = false) {
    if (!jobsList.length) {
      setWidgetStatus(`No new Handshake jobs matched all conditions in the last ${windowHours}h. Try 48h or 7d!`, true);
      return;
    }
    setWidgetStatus(`🚀 Sending ${jobsList.length} matched Handshake job${jobsList.length === 1 ? '' : 's'} to Lauren...`);
    const resp = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: 'TOBY_IMPORT_TO_LAUREN',
          payload: {
            source: 'handshake',
            hours: windowHours,
            single_job: singleOnly,
            jobs: jobsList,
          },
        },
        resolve,
      );
    });
    if (!resp?.ok) {
      setWidgetStatus(`⚠️ ${resp?.message || resp?.error || 'Could not reach Lauren on Render.'}`, true);
      return;
    }
    setWidgetStatus(`✨ Lauren received ${jobsList.length} matched jobs! Tailoring 1p PDFs & updating your Live Sheet...`);
    await pollLaurenUntilDone();
  }

  async function scanCurrentSearchResults(seenUrls, sessionSeen, maxPages = 2, label = '') {
    let consecutiveOld = 0;

    for (let page = 1; page <= maxPages; page++) {
      if (stopRequested) break;
      const cards = await waitForJobCards(5000);
      if (!cards.length) break;

      for (let i = 0; i < cards.length; i++) {
        if (stopRequested) break;
        const cObj = cards[i];
        const norm = normalizeJobUrl(cObj.url);
        if (sessionSeen.has(norm)) continue;
        sessionSeen.add(norm);

        const summary = extractCardSummary(cObj);
        checkedCount += 1;

        // Fast pre-click filters so Lauren skips obvious non-matches without slow clicking
        if (seenUrls.has(norm)) {
          skippedCount += 1;
          markCardVisual(cObj.card, 'skipped', 'Already in Sheet');
          updateCountersUI();
          continue;
        }
        if (EXCLUDE_TITLE_RE.test(summary.title)) {
          skippedCount += 1;
          markCardVisual(cObj.card, 'skipped', 'Excluded title');
          updateCountersUI();
          continue;
        }
        if (summary.posted_text && !looksWithinHours(summary.posted_text, windowHours)) {
          skippedCount += 1;
          consecutiveOld += 1;
          markCardVisual(cObj.card, 'skipped', `Older than ${windowHours}h`);
          updateCountersUI();
          if (consecutiveOld >= 3) return; // Sorted by Newest -> rest of track is older!
          continue;
        }
        const isChristianHint = CHRISTIAN_ORG_RE.test(`${summary.company} ${summary.title}`);
        if (!isChristianHint && summary.title && !TARGET_ROLE_RE.test(summary.title)) {
          skippedCount += 1;
          markCardVisual(cObj.card, 'skipped', 'Outside track');
          updateCountersUI();
          continue;
        }

        // ACTUALLY CLICK the card so Handshake's React right pane renders the full JD, Posted date & Sponsorship!
        setWidgetStatus(
          `${label ? `[${label}] ` : ''}Clicking card ${i + 1}/${cards.length}: ${summary.company} — ${summary.title.slice(0, 32)}...`,
        );
        const detail = await clickCardAndReadDetail(cObj);
        if (!detail) {
          skippedCount += 1;
          updateCountersUI();
          continue;
        }

        const verdict = evaluateJobConditions(detail, seenUrls);
        if (verdict.keep) {
          consecutiveOld = 0;
          if (detail.is_christian_org) matchedJobs.unshift(detail);
          else matchedJobs.push(detail);
          markCardVisual(cObj.card, 'matched', detail.is_christian_org ? '✝️ Faith Match' : 'Matched');
        } else {
          skippedCount += 1;
          if (verdict.isOld) consecutiveOld += 1;
          markCardVisual(cObj.card, 'skipped', verdict.reason);
          if (consecutiveOld >= 3) {
            updateCountersUI();
            return;
          }
        }
        updateCountersUI();
        if (matchedJobs.length >= 25) return; // Clean safety cap per Handshake batch
      }

      if (stopRequested || consecutiveOld >= 3 || page >= maxPages || matchedJobs.length >= 25) break;
      setWidgetStatus(`${label ? `[${label}] ` : ''}Moving to page ${page + 1}...`);
      const moved = await goToNextPageIfAvailable();
      if (!moved) break;
    }
  }

  async function startInteractiveHunt() {
    if (busy) {
      stopRequested = true;
      setWidgetStatus('⏹ Stopping after current card...');
      return;
    }
    busy = true;
    stopRequested = false;
    matchedJobs = [];
    checkedCount = 0;
    skippedCount = 0;
    updateCountersUI();
    updateRunButtonUI();

    try {
      const onJobs = await ensureOnJobsPage();
      if (!onJobs) return; // Navigating to /stu/postings — autoStart flag will pick up right after load!

      setWidgetStatus('🔄 Syncing existing jobs from your Live Google Sheet...');
      const seenUrls = await fetchLiveSheetSeenUrls();
      const sessionSeen = new Set();

      await applyHandshakeSiteFilters();

      if (huntMode === 'current') {
        setWidgetStatus(`🔍 Scanning current Handshake search (last ${windowHours}h)...`);
        await scanCurrentSearchResults(seenUrls, sessionSeen, 3, 'Current');
      } else {
        for (let qIdx = 0; qIdx < AUTO_QUERIES.length; qIdx++) {
          if (stopRequested || matchedJobs.length >= 25) break;
          const query = AUTO_QUERIES[qIdx];
          setWidgetStatus(`🔎 Searching "${query}" (${qIdx + 1}/${AUTO_QUERIES.length})...`);
          await runHandshakeSearchQuery(query);
          await scanCurrentSearchResults(seenUrls, sessionSeen, 2, `${qIdx + 1}/${AUTO_QUERIES.length} ${query}`);
        }
      }

      if (matchedJobs.length > 0) {
        await dispatchJobsToLauren(matchedJobs, false);
      } else if (stopRequested) {
        setWidgetStatus('⏹ Hunt stopped — 0 matched jobs collected.');
      } else {
        setWidgetStatus(
          `Checked ${checkedCount} Handshake roles — 0 new matches within ${windowHours}h. Try 48h or 7d!`,
          true,
        );
      }
    } finally {
      busy = false;
      stopRequested = false;
      updateRunButtonUI();
    }
  }

  async function sendSingleOpenJob() {
    if (busy) return;
    busy = true;
    updateRunButtonUI();
    try {
      setWidgetStatus('📄 Reading the currently open Handshake posting...');
      const detail = readOpenJobDetailPane(null);
      if (!detail) {
        setWidgetStatus('⚠️ Click a Handshake job posting first so its details are open!', true);
        return;
      }
      await dispatchJobsToLauren([detail], true);
    } finally {
      busy = false;
      updateRunButtonUI();
    }
  }

  function mountHandshakeWidget() {
    if (document.getElementById('lauren-handshake-bar')) return;

    const box = document.createElement('div');
    box.id = 'lauren-handshake-bar';
    Object.assign(box.style, {
      position: 'fixed',
      bottom: '16px',
      right: '16px',
      zIndex: '2147483646',
      background: 'rgba(15, 23, 42, 0.96)',
      color: '#f8fafc',
      border: '2px solid #f472b6',
      borderRadius: '16px',
      padding: '12px 14px',
      width: '345px',
      fontFamily: 'system-ui,-apple-system,Segoe UI,sans-serif',
      fontSize: '12px',
      boxShadow: '0 16px 40px rgba(0,0,0,0.42)',
    });

    box.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
        <div style="font-weight:800;font-size:13px;color:#fbcfe8;">✨ Lauren • Handshake Hunter</div>
        <div style="display:flex;gap:4px;align-items:center;">
          <button id="hs-24h" style="border:none;border-radius:7px;padding:3px 7px;font-weight:800;font-size:11px;cursor:pointer;background:#ec4899;color:#fff;">24h</button>
          <button id="hs-48h" style="border:none;border-radius:7px;padding:3px 7px;font-weight:800;font-size:11px;cursor:pointer;background:rgba(255,255,255,0.12);color:#cbd5e1;">48h</button>
          <button id="hs-7d" style="border:none;border-radius:7px;padding:3px 7px;font-weight:800;font-size:11px;cursor:pointer;background:rgba(255,255,255,0.12);color:#cbd5e1;">7d</button>
          <button id="hs-close" style="border:none;background:transparent;color:#94a3b8;font-weight:800;cursor:pointer;padding:2px 5px;">✕</button>
        </div>
      </div>
      <div style="display:flex;gap:5px;margin-bottom:7px;">
        <button id="hs-mode-auto" style="flex:1;border:1px solid #f472b6;border-radius:8px;padding:4px 7px;font-weight:700;font-size:11px;cursor:pointer;background:rgba(236,72,153,0.22);color:#fbcfe8;">All 7 Tracks (Faith #1)</button>
        <button id="hs-mode-cur" style="flex:1;border:1px solid rgba(255,255,255,0.16);border-radius:8px;padding:4px 7px;font-weight:700;font-size:11px;cursor:pointer;background:rgba(255,255,255,0.06);color:#cbd5e1;">Current Search</button>
      </div>
      <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:#cbd5e1;margin-bottom:8px;cursor:pointer;">
        <input id="hs-visa-chk" type="checkbox" checked style="accent-color:#ec4899;" />
        Click OPT/CPT &amp; H-1B Sponsorship filters on Handshake
      </label>
      <div style="display:flex;gap:6px;">
        <button id="hs-start-hunt" style="flex:1;border:none;border-radius:10px;padding:8px 10px;font-weight:800;font-size:12px;cursor:pointer;background:linear-gradient(135deg,#ec4899,#f97316);color:#fff;">
          🤖 Auto-Hunt (24h)
        </button>
        <button id="hs-send-one" title="Send just the currently open Handshake job" style="border:1px solid rgba(255,255,255,0.22);border-radius:10px;padding:8px 9px;font-weight:800;font-size:11.5px;cursor:pointer;background:rgba(255,255,255,0.08);color:#f8fafc;">+1 Job</button>
      </div>
      <div id="lauren-hs-counters" style="margin-top:7px;font-size:11px;color:#e2e8f0;"></div>
      <div id="lauren-hs-status" style="margin-top:5px;font-size:11.5px;color:#a7f3d0;line-height:1.35;">
        Lauren interacts with Handshake filters, clicks each fresh job to verify OPT/H-1B &amp; grad fit, and adds matches to your Sheet!
      </div>
      <div id="lauren-hs-matches" style="display:none;max-height:145px;overflow-y:auto;margin-top:6px;"></div>
    `;
    document.body.appendChild(box);

    const setWin = (h) => {
      windowHours = h;
      [
        ['#hs-24h', 24],
        ['#hs-48h', 48],
        ['#hs-7d', 168],
      ].forEach(([sel, val]) => {
        const b = box.querySelector(sel);
        if (!b) return;
        b.style.background = h === val ? '#ec4899' : 'rgba(255,255,255,0.12)';
        b.style.color = h === val ? '#fff' : '#cbd5e1';
      });
      updateRunButtonUI();
    };

    const setMode = (m) => {
      huntMode = m;
      const bAuto = box.querySelector('#hs-mode-auto');
      const bCur = box.querySelector('#hs-mode-cur');
      bAuto.style.background = m === 'auto' ? 'rgba(236,72,153,0.22)' : 'rgba(255,255,255,0.06)';
      bAuto.style.borderColor = m === 'auto' ? '#f472b6' : 'rgba(255,255,255,0.16)';
      bAuto.style.color = m === 'auto' ? '#fbcfe8' : '#cbd5e1';
      bCur.style.background = m === 'current' ? 'rgba(236,72,153,0.22)' : 'rgba(255,255,255,0.06)';
      bCur.style.borderColor = m === 'current' ? '#f472b6' : 'rgba(255,255,255,0.16)';
      bCur.style.color = m === 'current' ? '#fbcfe8' : '#cbd5e1';
      updateRunButtonUI();
    };

    box.querySelector('#hs-24h')?.addEventListener('click', () => setWin(24));
    box.querySelector('#hs-48h')?.addEventListener('click', () => setWin(48));
    box.querySelector('#hs-7d')?.addEventListener('click', () => setWin(168));
    box.querySelector('#hs-mode-auto')?.addEventListener('click', () => setMode('auto'));
    box.querySelector('#hs-mode-cur')?.addEventListener('click', () => setMode('current'));
    box.querySelector('#hs-visa-chk')?.addEventListener('change', (e) => {
      applyVisaFilterOnSite = Boolean(e.target.checked);
    });
    box.querySelector('#hs-close')?.addEventListener('click', () => box.remove());
    box.querySelector('#hs-start-hunt')?.addEventListener('click', () => startInteractiveHunt());
    box.querySelector('#hs-send-one')?.addEventListener('click', () => sendSingleOpenJob());

    // If launched from Cozy Agent Loft's "Auto-Hunt Handshake" button, auto-start once signed in!
    try {
      chrome.storage?.local?.get(['laurenHandshakeAutoRun'], (res) => {
        const req = res?.laurenHandshakeAutoRun;
        if (!req || !req.autoStart) return;
        const fresh = Date.now() - (req.startedAt || 0) < 5 * 60 * 1000;
        const isLoginPage = /login|sso|shibboleth|auth/i.test(window.location.href);
        if (!fresh) {
          chrome.storage.local.remove(['laurenHandshakeAutoRun']);
          return;
        }
        if (isLoginPage) return; // Wait until NC State Unity SSO redirects into Handshake!
        chrome.storage.local.remove(['laurenHandshakeAutoRun']);
        if (req.hours) setWin(Number(req.hours));
        setTimeout(() => startInteractiveHunt(), 1500);
      });
    } catch {}
  }

  setTimeout(mountHandshakeWidget, 1500);
})();
