const RENDER_BASE = 'https://jobagent-inj9.onrender.com';
const LOFT_TAB_URLS = [
  'https://nitinjv18.github.io/JobAgent/*',
  'https://jobagent-inj9.onrender.com/*',
  'http://localhost:5173/*',
  'http://127.0.0.1:5173/*',
];

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 25000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPdfAsset(pdfUrl) {
  if (!pdfUrl) return null;
  try {
    const proxyUrl = `${RENDER_BASE}/api/toby/pdf?url=${encodeURIComponent(pdfUrl)}`;
    const res = await fetchWithTimeout(proxyUrl, {}, 35000);
    if (!res.ok) return null;
    const filename = (res.headers.get('X-Filename') || '').trim();
    const buf = await res.arrayBuffer();
    return { b64: arrayBufferToBase64(buf), filename };
  } catch {
    return null;
  }
}

async function fetchPdfText(pdfUrl) {
  if (!pdfUrl) return '';
  try {
    const res = await fetchWithTimeout(`${RENDER_BASE}/api/toby/pdf-text?url=${encodeURIComponent(pdfUrl)}`, {}, 35000);
    if (!res.ok) return '';
    const data = await res.json();
    return String(data?.body || data?.text || '').trim();
  } catch {
    return '';
  }
}

async function matchJobByUrl(pageUrl, pageTitle = '') {
  try {
    const q = `url=${encodeURIComponent(pageUrl)}${pageTitle ? `&title=${encodeURIComponent(pageTitle)}` : ''}`;
    const res = await fetchWithTimeout(`${RENDER_BASE}/api/toby/match?${q}`, {}, 25000);
    if (!res.ok) return null;
    const data = await res.json();
    return data.ok ? data.job : null;
  } catch {
    return null;
  }
}

function extractGreenhouseJobId(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const ghJid = u.searchParams.get('gh_jid');
    if (ghJid && /^\d{6,12}$/.test(ghJid)) return ghJid;
    if (/greenhouse\.io$/i.test(u.hostname)) {
      const tok = u.searchParams.get('token');
      if (tok && /^\d{6,12}$/.test(tok)) return tok;
      const pm = u.pathname.match(/\/jobs\/(\d{6,12})\b/);
      if (pm) return pm[1];
    }
    const cm = u.pathname.match(/\/(?:careers\/search|jobs|positions)\/(\d{6,12})\b/);
    if (cm) return cm[1];
    return '';
  } catch {
    return '';
  }
}

function sameGreenhouseJob(urlA, urlB) {
  const idA = extractGreenhouseJobId(urlA);
  const idB = extractGreenhouseJobId(urlB);
  return Boolean(idA && idB && idA === idB);
}

function isGreenhouseEmbedUrl(rawUrl) {
  return /greenhouse\.io\/embed\/job_app|ashbyhq\.com\/.*embed/i.test(String(rawUrl || ''));
}

function extractAtsUuid(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (!/ashbyhq\.com$|lever\.co$/i.test(u.hostname) && !u.searchParams.has('ashby_jid')) return '';
    const qUid = u.searchParams.get('ashby_jid') || u.searchParams.get('postingId') || '';
    const re = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
    const mq = qUid.match(re);
    if (mq) return mq[1].toLowerCase();
    const mp = u.pathname.match(re);
    return mp ? mp[1].toLowerCase() : '';
  } catch {
    return '';
  }
}

function sameAshbyOrLeverJob(urlA, urlB) {
  const idA = extractAtsUuid(urlA);
  const idB = extractAtsUuid(urlB);
  return Boolean(idA && idB && idA === idB);
}

function extractExtendedAtsKey(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    const p = u.pathname;
    if (/\.bamboohr\.com$/i.test(h)) {
      const m = p.match(/\/careers\/(\d+)\b/i);
      if (m) return `bamboohr:${h.split('.')[0]}:${m[1]}`;
    }
    if (/workable\.com$/i.test(h)) {
      const m = p.match(/^\/([^/]+)\/j\/([a-z0-9]+)\b/i);
      if (m) return `workable:${m[1].toLowerCase()}:${m[2].toLowerCase()}`;
    }
    if (/\.icims\.com$/i.test(h)) {
      const m = p.match(/\/jobs\/(\d+)\b/i) || u.search.match(/[?&]jobid=(\d+)/i);
      if (m) return `icims:${h.split('.')[0]}:${m[1]}`;
    }
    if (/\.oraclecloud\.com$/i.test(h)) {
      const m = p.match(/\/(?:job|requisitions\/preview)\/(\d+)\b/i) || u.search.match(/[?&](?:requisitionId|jobId)=(\d+)/i);
      if (m) return `oracle:${h.split('.')[0]}:${m[1]}`;
    }
    return '';
  } catch {
    return '';
  }
}

function sameExtendedAtsJob(urlA, urlB) {
  const kA = extractExtendedAtsKey(urlA);
  const kB = extractExtendedAtsKey(urlB);
  return Boolean(kA && kB && kA === kB);
}

function extractSmartRecruitersInfo(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (!/smartrecruiters\.com$/i.test(u.hostname)) return null;
    const oc = u.pathname.match(/\/oneclick-ui\/company\/([^/]+)(?:\/publication\/([0-9a-f-]{12,}))?/i);
    if (oc) {
      return {
        company: oc[1].toLowerCase(),
        pubUuid: (oc[2] || '').toLowerCase(),
        postingId: '',
        isOneClick: true,
      };
    }
    const lst = u.pathname.match(/^\/([^/]+)\/(\d{8,20})\b/i);
    if (lst) {
      return {
        company: lst[1].toLowerCase(),
        pubUuid: '',
        postingId: lst[2],
        isOneClick: false,
      };
    }
    const coOnly = u.pathname.match(/^\/([^/]+)\//i);
    return {
      company: (coOnly ? coOnly[1] : '').toLowerCase(),
      pubUuid: '',
      postingId: '',
      isOneClick: false,
    };
  } catch {
    return null;
  }
}

function sameSmartRecruitersJob(urlA, urlB, titleA = '', titleB = '') {
  const a = extractSmartRecruitersInfo(urlA);
  const b = extractSmartRecruitersInfo(urlB);
  if (!a || !b || !a.company || a.company !== b.company) return false;
  // Exact posting ID check when both are listing URLs (prevents Experian Role A colliding with Experian Role B!)
  if (a.postingId && b.postingId) return a.postingId === b.postingId;
  // Exact publication UUID check when both are OneClick UI URLs
  if (a.pubUuid && b.pubUuid) return a.pubUuid === b.pubUuid;
  // Listing <-> OneClick cross-match: verify title token overlap when both titles are known
  const tA = String(titleA || '').toLowerCase();
  const tB = String(titleB || '').toLowerCase();
  const toksB = (tB.match(/[a-z0-9]{3,}/g) || []).filter(
    (w) => !['easy', 'apply', 'smartrecruiters', 'the', 'and', 'for', 'with', 'hybrid', 'remote'].includes(w),
  );
  if (tA && toksB.length >= 2) {
    const overlap = toksB.filter((w) => tA.includes(w)).length;
    return overlap >= Math.min(2, toksB.length);
  }
  return true;
}

function extractWorkdayReqId(pathname) {
  const clean = String(pathname || '')
    .replace(/\/apply(?:\/.*)?$/i, '')
    .replace(/\/$/, '');
  const m = clean.match(/[_/]((?:jr|req|r)?[-_]?\d{4,12}(?:-\d+)?)(?:\/|$)/i);
  return m ? m[1].toLowerCase() : '';
}

function sameWorkdayJobOrHost(urlA, urlB) {
  try {
    const a = new URL(urlA);
    const b = new URL(urlB);
    if (a.hostname.toLowerCase() !== b.hostname.toLowerCase()) return false;
    if (!/myworkdayjobs\.com$|myworkday\.com$/i.test(a.hostname)) return false;
    const normPath = (p) =>
      p
        .toLowerCase()
        .replace(/^\/[a-z]{2}-[a-z]{2}\//, '/')
        .replace(/\/apply(?:\/.*)?$/, '')
        .replace(/\/details\//, '/job/')
        .replace(/\/$/, '');
    const pa = normPath(a.pathname);
    const pb = normPath(b.pathname);
    if (pa && pb && (pa === pb || pa.includes(pb) || pb.includes(pa))) return true;
    const reqA = extractWorkdayReqId(a.pathname);
    const reqB = extractWorkdayReqId(b.pathname);
    if (reqA && reqB) return reqA === reqB;
    // ONLY allow tenant-wide fallback on bare /login or /userHome redirects that carry NO specific /job/ or /details/ slug!
    const hasSpecificJobSlug = /\/(?:job|details)\//i.test(a.pathname);
    if (!hasSpecificJobSlug && /\/(?:login|userhome)\b/i.test(a.pathname)) return true;
    return false;
  } catch {
    return false;
  }
}

function companyMatchesPage(companyName, pageUrl, pageTitle = '') {
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const coClean = norm(
    String(companyName || '')
      .split('/')[0]
      .replace(
        /\b(inc\.?|corp\.?|corporation|llc|ltd\.?|limited|co\.?|company|healthcare|health|technologies|technology|international|foundation|group|solutions|services|systems|financial|holdings|partners|global)\b/gi,
        ' ',
      ),
  );
  if (coClean.length < 3) return false;
  try {
    const u = new URL(pageUrl);
    const hostClean = norm(
      u.hostname.replace(
        /\.(?:wd\d+\.)?(?:myworkdayjobs|myworkday|greenhouse|ashbyhq|lever|smartrecruiters|bamboohr|workable|icims|fa\.[a-z0-9-]+\.oraclecloud|oraclecloud)\.(?:com|io|co)$/i,
        '',
      ),
    );
    const pathClean = norm(u.pathname);
    const titleClean = norm(pageTitle);
    if (hostClean.length >= 3 && (hostClean.includes(coClean) || coClean.includes(hostClean))) return true;
    if (pathClean.includes(coClean)) return true;
    if (titleClean.includes(coClean)) return true;
  } catch {}
  return false;
}

function broadcastSheetUpdateToLoft(payload) {
  chrome.tabs.query({ url: LOFT_TAB_URLS }, (tabs) => {
    for (const t of tabs || []) {
      if (t.id) {
        chrome.tabs.sendMessage(t.id, { type: 'TOBY_SHEET_UPDATED', payload }).catch(() => {});
      }
    }
  });
}

function pickNextQueueJob(queueList, excludeRow = 0) {
  const ex = Number(excludeRow || 0);
  const items = (Array.isArray(queueList) ? queueList : []).filter(
    (j) => j && j.url && Number(j.row || 0) !== ex,
  );
  if (!items.length) return null;
  items.sort(
    (a, b) =>
      (b.is_christian_org ? 1 : 0) - (a.is_christian_org ? 1 : 0) ||
      (b.nc_local ? 1 : 0) - (a.nc_local ? 1 : 0) ||
      String(b.date_found || '').localeCompare(String(a.date_found || '')) ||
      Number(b.row || 0) - Number(a.row || 0),
  );
  return items[0];
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'TOBY_START_JOB') {
    const job = msg.job || {};
    chrome.storage.local.set({ activeJob: { ...job, savedAt: Date.now() } }, () => {
      if (job.url) {
        if (msg.inCurrentTab && sender?.tab?.id) {
          chrome.tabs.update(sender.tab.id, { url: job.url }, (tab) => {
            sendResponse({ ok: true, tabId: tab?.id });
          });
        } else {
          chrome.tabs.create({ url: job.url }, (tab) => {
            sendResponse({ ok: true, tabId: tab?.id });
          });
        }
      } else {
        sendResponse({ ok: false, error: 'Missing job URL' });
      }
    });
    return true;
  }

  if (msg?.type === 'TOBY_PIN_EXTERNAL_APPLY') {
    const job = msg.job || {};
    if (!job.row && !job.company) {
      sendResponse({ ok: false });
      return true;
    }
    const pinned = {
      ...job,
      savedAt: Date.now(),
      pinnedAt: Date.now(),
      pinnedFromLinkedIn: true,
      sourceTabId: sender?.tab?.id || null,
    };
    chrome.storage.local.set({ pinnedLinkedInJob: pinned, activeJob: pinned }, () => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg?.type === 'TOBY_GET_LOFT_SYNC') {
    (async () => {
      try {
        const res = await fetchWithTimeout(`${RENDER_BASE}/api/loft/sync?t=${Date.now()}`, {}, 25000);
        const data = await res.json();
        sendResponse(data);
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'TOBY_GET_JOB_AND_PDFS') {
    (async () => {
      const frameUrl = msg.pageUrl || '';
      const tabUrl = sender?.tab?.url || '';
      // For cross-origin Greenhouse embeds (e.g. lucidmotors.com -> job-boards.greenhouse.io/embed/job_app),
      // prefer the parent tab URL when available, and also cross-match by gh_jid / token!
      const pageUrl = (isGreenhouseEmbedUrl(frameUrl) && tabUrl) ? tabUrl : (frameUrl || tabUrl);
      const pageTitle = (isGreenhouseEmbedUrl(frameUrl) && sender?.tab?.title) ? sender.tab.title : (msg.pageTitle || sender?.tab?.title || '');
      const stored = await chrome.storage.local.get(['activeJob', 'pinnedLinkedInJob']);
      let job = stored.activeJob || null;
      const pinnedLi = stored.pinnedLinkedInJob || null;

      const isFresh = job && Date.now() - (job.savedAt || 0) < 90 * 60 * 1000;
      const sameTailoredTab = Boolean(
        job?.justTailored &&
          Date.now() - (job.savedAt || 0) < 20 * 60 * 1000 &&
          ((sender?.tab?.id && job.tailoredTabId === sender.tab.id) || companyMatchesPage(job.company, pageUrl, pageTitle)),
      );
      const redirectedFromJobBoard = Boolean(
        isFresh &&
          job?.url &&
          /linkedin\.com|joinhandshake\.com/i.test(job.url) &&
          companyMatchesPage(job.company, pageUrl, pageTitle),
      );
      // LinkedIn -> External ATS Handoff: when you click Apply on LinkedIn and an external ATS tab opens
      // (even with a non-obvious Workday/Greenhouse tenant slug!), honor the pinned LinkedIn job for 2 minutes
      // as long as there is no explicit Workday Req-ID mismatch!
      const isExternalAtsTab = !/linkedin\.com/i.test(pageUrl);
      const sameTabSrHandoff = Boolean(
        pinnedLi &&
          sender?.tab?.id &&
          pinnedLi.sourceTabId &&
          sender.tab.id === pinnedLi.sourceTabId &&
          /smartrecruiters\.com/i.test(pageUrl) &&
          /smartrecruiters\.com/i.test(pinnedLi.url || ''),
      );
      const pinnedHandoffMatch = Boolean(
        isExternalAtsTab &&
          pinnedLi &&
          Date.now() - (pinnedLi.pinnedAt || 0) < 120 * 1000 &&
          (sameTabSrHandoff ||
            (sender?.tab?.openerTabId && pinnedLi.sourceTabId && sender.tab.openerTabId === pinnedLi.sourceTabId) ||
            companyMatchesPage(pinnedLi.company, pageUrl, pageTitle)),
      );
      let pinnedReqConflict = false;
      if (pinnedHandoffMatch && /myworkday/i.test(pageUrl) && /myworkday/i.test(pinnedLi?.url || '')) {
        try {
          const rA = extractWorkdayReqId(new URL(pageUrl).pathname);
          const rB = extractWorkdayReqId(new URL(pinnedLi.url).pathname);
          if (rA && rB && rA !== rB) pinnedReqConflict = true;
        } catch {}
      }
      const urlMatches =
        isFresh &&
        job?.url &&
        (pageUrl.includes(job.url.split('?')[0]) ||
          job.url.includes(pageUrl.split('?')[0]) ||
          sameGreenhouseJob(pageUrl, job.url) ||
          sameGreenhouseJob(frameUrl, job.url) ||
          sameAshbyOrLeverJob(pageUrl, job.url) ||
          sameAshbyOrLeverJob(frameUrl, job.url) ||
          sameExtendedAtsJob(pageUrl, job.url) ||
          sameExtendedAtsJob(frameUrl, job.url) ||
          sameSmartRecruitersJob(pageUrl, job.url, pageTitle, job.title) ||
          sameWorkdayJobOrHost(pageUrl, job.url) ||
          redirectedFromJobBoard);

      if (!urlMatches && !sameTailoredTab) {
        let matched = await matchJobByUrl(pageUrl, pageTitle);
        if (!matched && frameUrl && frameUrl !== pageUrl) {
          matched = await matchJobByUrl(frameUrl, pageTitle);
        }
        if (matched) {
          job = { ...matched, savedAt: Date.now() };
          await chrome.storage.local.set({ activeJob: job });
        } else if (pinnedHandoffMatch && !pinnedReqConflict) {
          // Exact handoff from the LinkedIn job tab where Nitin just clicked Apply!
          job = { ...pinnedLi, savedAt: Date.now() };
          await chrome.storage.local.set({ activeJob: job });
        } else {
          // NEVER reuse an unrelated company's activeJob! Refusing to attach a wrong resume is strictly safer.
          job = null;
        }
      }

      const [resumeAsset, coverLetterAsset, coverLetterText] = await Promise.all([
        job?.cachedResumeB64
          ? Promise.resolve({ b64: job.cachedResumeB64, filename: job.cachedResumeName || '' })
          : job?.resume_url
            ? fetchPdfAsset(job.resume_url)
            : Promise.resolve(null),
        job?.cachedClB64
          ? Promise.resolve({ b64: job.cachedClB64, filename: job.cachedClName || '' })
          : job?.cover_letter_url
            ? fetchPdfAsset(job.cover_letter_url)
            : Promise.resolve(null),
        job?.cachedClText
          ? Promise.resolve(job.cachedClText)
          : job?.cover_letter_url
            ? fetchPdfText(job.cover_letter_url)
            : Promise.resolve(''),
      ]);

      sendResponse({
        ok: true,
        job,
        resumeB64: resumeAsset?.b64 || null,
        resumeName: resumeAsset?.filename || '',
        coverLetterB64: coverLetterAsset?.b64 || null,
        coverLetterName: coverLetterAsset?.filename || '',
        coverLetterText: coverLetterText || '',
      });
    })();
    return true;
  }

  if (msg?.type === 'TOBY_SMART_FILL') {
    (async () => {
      let screenshot_b64 = '';
      if (!msg.skipScreenshot) {
        try {
          const winId = sender?.tab?.windowId;
          if (winId !== undefined) {
            screenshot_b64 = await new Promise((resolve) => {
              chrome.tabs.captureVisibleTab(winId, { format: 'jpeg', quality: 45 }, (dataUrl) => {
                if (chrome.runtime.lastError || !dataUrl) resolve('');
                else resolve(dataUrl);
              });
            });
          }
        } catch {
          screenshot_b64 = '';
        }
      }

      try {
        const frameUrl = msg.pageUrl || '';
        const tabUrl = sender?.tab?.url || '';
        const canonicalUrl = (isGreenhouseEmbedUrl(frameUrl) && tabUrl) ? tabUrl : (frameUrl || tabUrl);
        const canonicalTitle = (isGreenhouseEmbedUrl(frameUrl) && sender?.tab?.title) ? sender.tab.title : (msg.pageTitle || sender?.tab?.title || '');
        const res = await fetchWithTimeout(
          `${RENDER_BASE}/api/toby/smart-fill`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fields: msg.fields || [],
              screenshot_b64,
              has_country_dropdown: Boolean(msg.hasCountryDropdown),
              page_url: canonicalUrl,
              page_title: canonicalTitle,
              page_context: msg.pageContext || '',
              cover_letter_text: msg.coverLetterText || '',
              job: msg.job || null,
            }),
          },
          65000,
        );
        const data = await res.json();
        sendResponse(data);
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'LAUREN_START_HANDSHAKE_HUNT') {
    const hsUrl = msg.url || 'https://ncsu.joinhandshake.com/stu/postings';
    chrome.storage.local.set(
      { laurenHandshakeAutoRun: { autoStart: true, hours: Number(msg.hours || 24), startedAt: Date.now() } },
      () => {
        chrome.tabs.create({ url: hsUrl }, (tab) => {
          sendResponse({ ok: true, tabId: tab?.id });
        });
      },
    );
    return true;
  }

  if (msg?.type === 'TOBY_IMPORT_TO_LAUREN') {
    (async () => {
      try {
        const res = await fetchWithTimeout(
          `${RENDER_BASE}/api/lauren/import-jobs`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(msg.payload || {}),
          },
          30000,
        );
        const data = await res.json();
        sendResponse({ ok: res.ok && Boolean(data.ok), ...data });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'TOBY_LAUREN_STATUS') {
    (async () => {
      try {
        const res = await fetchWithTimeout(`${RENDER_BASE}/api/lauren/status?t=${Date.now()}`, {}, 20000);
        const data = await res.json();
        sendResponse(data);
      } catch {
        sendResponse(null);
      }
    })();
    return true;
  }

  if (msg?.type === 'TOBY_TAILOR_THIS_PAGE') {
    (async () => {
      try {
        const scraped = { ...(msg.scraped || {}) };
        // If triggered from inside a Greenhouse embed iframe, use the parent tab URL & parse `for=` board company hint!
        if (isGreenhouseEmbedUrl(scraped.url)) {
          try {
            const u = new URL(scraped.url);
            const boardFor = (u.searchParams.get('for') || '').trim();
            if (boardFor && !scraped.company) scraped.company = boardFor;
          } catch {}
          if (sender?.tab?.url && sender.tab.url.startsWith('http')) {
            scraped.url = sender.tab.url.split('#')[0];
          }
          if (sender?.tab?.title && (!scraped.page_title || /greenhouse/i.test(scraped.page_title))) {
            scraped.page_title = sender.tab.title;
          }
        }
        const res = await fetchWithTimeout(
          `${RENDER_BASE}/api/lauren/tailor-single`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(scraped),
          },
          95000,
        );
        const data = await res.json();
        if (res.ok && data?.ok && data.job) {
          const activeJob = {
            ...data.job,
            savedAt: Date.now(),
            justTailored: true,
            tailoredTabId: sender?.tab?.id || msg.tabId || null,
            cachedResumeB64: data.resume_b64 || null,
            cachedResumeName: data.resume_name || '',
            cachedClB64: data.cover_letter_b64 || null,
            cachedClName: data.cover_letter_name || '',
            cachedClText: data.cover_letter_text || '',
          };
          await chrome.storage.local.set({ activeJob });
          broadcastSheetUpdateToLoft({});
        }
        sendResponse({ ok: res.ok && Boolean(data?.ok), ...data });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'TOBY_BROADCAST_REFRESH') {
    broadcastSheetUpdateToLoft({});
    sendResponse({ ok: true });
    return true;
  }

  if (msg?.type === 'TOBY_MARK_APPLIED' || msg?.type === 'TOBY_SKIP_JOB' || msg?.type === 'TOBY_RESTORE_JOB') {
    (async () => {
      const job = msg.job || {};
      if (!job.row) {
        sendResponse({ ok: false, error: 'Missing sheet row' });
        return;
      }
      const endpoint =
        msg.type === 'TOBY_SKIP_JOB'
          ? '/api/toby/skip'
          : msg.type === 'TOBY_RESTORE_JOB'
            ? '/api/toby/restore'
            : '/api/toby/mark-applied';
      try {
        const res = await fetchWithTimeout(
          `${RENDER_BASE}${endpoint}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              row: Number(job.row),
              company: job.company || '',
              title: job.title || '',
              url: job.url || '',
            }),
          },
          25000,
        );
        const data = await res.json();
        let nextJob = null;
        if (data.ok) {
          broadcastSheetUpdateToLoft(data);
          const queueJobs = data.snapshot?.toby?.jobs || data.jobs || [];
          if (Array.isArray(queueJobs)) {
            await chrome.storage.local.set({ cachedTobyQueue: { jobs: queueJobs, savedAt: Date.now() } });
            nextJob = pickNextQueueJob(queueJobs, job.row);
          }
        }
        sendResponse({ ok: Boolean(data.ok), data, nextJob });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'TOBY_GET_NEXT_JOB') {
    (async () => {
      const excludeRow = Number(msg.excludeRow || 0);
      try {
        const st = await chrome.storage.local.get(['cachedTobyQueue']);
        const cached = st.cachedTobyQueue;
        if (cached && Array.isArray(cached.jobs) && Date.now() - (cached.savedAt || 0) < 2 * 60 * 1000) {
          const nxt = pickNextQueueJob(cached.jobs, excludeRow);
          if (nxt) {
            sendResponse({ ok: true, nextJob: nxt });
            return;
          }
        }
        const res = await fetchWithTimeout(`${RENDER_BASE}/api/loft/sync?t=${Date.now()}`, {}, 25000);
        if (res.ok) {
          const snap = await res.json();
          const jobs = snap?.toby?.jobs || [];
          await chrome.storage.local.set({ cachedTobyQueue: { jobs, savedAt: Date.now() } });
          sendResponse({ ok: true, nextJob: pickNextQueueJob(jobs, excludeRow) });
          return;
        }
      } catch {}
      sendResponse({ ok: false, nextJob: null });
    })();
    return true;
  }
});
