/**
 * Lauren Handshake Importer — Runs on logged-in NC State Handshake (*.joinhandshake.com)
 *
 * Lets Nitin click 1 button ("✨ Send 24h Jobs to Lauren") on Handshake to read visible
 * postings from his own signed-in browser tab, filter to the last 24h/48h, enrich with
 * full descriptions, and send them straight into Lauren's cloud tailoring + PDF + Live Sheet
 * + Gmail + Toby pipeline!
 */

(function () {
  if (window !== window.top) return;
  if (window.__LAUREN_HANDSHAKE_LOADED__) return;
  window.__LAUREN_HANDSHAKE_LOADED__ = true;

  let windowHours = 24;
  let busy = false;

  const TARGET_ROLE_RE =
    /\b(product|program|project|analyst|analytics|strategy|operations|bizops|supply\s+chain|logistics|planning|rotational|leadership\s+development|ldp|management\s+trainee|chief\s+of\s+staff|implementation|solutions|engagement|apm|coordinator|product\s+lifecycle)\b/i;

  const EXCLUDE_ROLE_RE =
    /\b(vp|vice\s+president|director|head\s+of|principal|nurse|physician|attorney|counsel|driver|warehouse\s+associate|shift\s+leader|store\s+manager|retail\s+manager)\b/i;

  function cleanText(s) {
    return String(s || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function looksWithinHours(postedText, maxH) {
    const t = cleanText(postedText).toLowerCase();
    if (!t) return true;
    if (/just now|today|moment|minute|min ago|mins ago|less than an hour/.test(t)) return true;
    const hm = t.match(/(\d+)\s*(?:h|hr|hrs|hour|hours)\s*ago/);
    if (hm) return Number(hm[1]) <= maxH;
    if (/yesterday/.test(t)) return maxH >= 24;
    const dm = t.match(/(\d+)\s*(?:d|day|days)\s*ago/);
    if (dm) return Number(dm[1]) * 24 <= maxH;
    if (/week|month|year/.test(t)) return false;
    return true;
  }

  function extractPostedLabel(text) {
    const m = String(text || '').match(
      /(?:posted\s+)?(?:just\s+now|today|yesterday|\d+\s*(?:min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|week|weeks|month|months)\s+ago)/i,
    );
    return m ? cleanText(m[0]) : '';
  }

  function extractVisibleHandshakeCards() {
    const anchors = Array.from(document.querySelectorAll('a[href*="/stu/jobs/"], a[href*="/jobs/"]'));
    const byUrl = new Map();

    for (const a of anchors) {
      const href = a.href || '';
      const jobMatch = href.match(/https?:\/\/[^/]+\/(?:stu\/)?jobs\/(\d+)/i);
      if (!jobMatch) continue;
      const canonicalUrl = jobMatch[0];
      if (byUrl.has(canonicalUrl)) continue;

      const card =
        a.closest('[data-hook*="job-result-card"], [data-hook*="posting"], li, article, [role="listitem"]') ||
        a.parentElement?.parentElement ||
        a;
      const rawLines = (card.innerText || a.innerText || '')
        .split('\n')
        .map((l) => cleanText(l))
        .filter((l) => l && !/^(apply|save|saved|external apply|quick apply|view|new)$/i.test(l));

      // Extract title from heading or anchor text, then company & location from neighboring lines
      const heading = card.querySelector('h1, h2, h3, h4, [data-hook*="job-title"]');
      const title = cleanText(heading?.innerText || a.getAttribute('aria-label') || rawLines[0] || '');
      if (!title || title.length < 3) continue;

      const rest = rawLines.filter((l) => l !== title);
      const companyEl = card.querySelector('[data-hook*="employer"], [data-hook*="company"]');
      let company = cleanText(companyEl?.innerText || rest[0] || '');
      if (company === title) company = rest[1] || '';

      const locLine =
        rest.find((l) => /,\s*[A-Z]{2}\b|remote|united states|hybrid|on-site|raleigh|charlotte|new york|san francisco|seattle|austin|boston|chicago/i.test(l)) ||
        'United States';
      const postedText = extractPostedLabel(card.innerText || '');

      byUrl.set(canonicalUrl, {
        url: canonicalUrl,
        job_id: jobMatch[1],
        title,
        company: company || 'Company',
        location: locLine,
        posted_text: postedText,
        description: '',
        sponsorship_hint: '',
      });
    }
    return Array.from(byUrl.values());
  }

  function extractCurrentOpenJobDetail() {
    const locMatch = window.location.href.match(/https?:\/\/[^/]+\/(?:stu\/)?jobs\/(\d+)/i);
    const activeLink = document.querySelector('a[href*="/stu/jobs/"][aria-current="true"], a[href*="/jobs/"][aria-selected="true"]');
    const url = locMatch ? locMatch[0] : activeLink?.href?.match(/https?:\/\/[^/]+\/(?:stu\/)?jobs\/(\d+)/i)?.[0] || '';
    if (!url) return null;

    const mainPane =
      document.querySelector('[data-hook*="job-details"], main, [role="main"]') || document.body;
    const h1 = mainPane.querySelector('h1, h2');
    const title = cleanText(h1?.innerText || document.title.split('|')[0] || '');
    if (!title) return null;

    const empEl = mainPane.querySelector('a[href*="/employers/"], [data-hook*="employer"]');
    const company = cleanText(empEl?.innerText || '') || 'Company';
    const fullText = cleanText(mainPane.innerText || '');
    const locMatchTxt = fullText.match(/([A-Z][a-zA-Z .]+,\s*[A-Z]{2}(?:\s+\d{5})?|Remote(?:\s*-\s*US)?)/);
    const location = locMatchTxt ? locMatchTxt[1] : 'United States';
    const postedText = extractPostedLabel(fullText.slice(0, 1200));

    let sponsorshipHint = '';
    if (/us work authorization.*not.*sponsor|will not sponsor|requires u\.?s\.? citizenship/i.test(fullText)) {
      sponsorshipHint = 'Does not offer sponsorship';
    } else if (/accepts opt\/cpt|willing to sponsor|h-?1b/i.test(fullText)) {
      sponsorshipHint = 'Accepts OPT/CPT or sponsors work visa';
    }

    return {
      url,
      title,
      company,
      location,
      posted_text: postedText,
      sponsorship_hint: sponsorshipHint,
      description: fullText.slice(0, 3200),
    };
  }

  async function enrichJobDescriptionSameOrigin(job) {
    if (job.description && job.description.length > 200) return job;
    try {
      const res = await fetch(job.url, { credentials: 'include' });
      if (!res.ok) return job;
      const htmlText = await res.text();
      const doc = new DOMParser().parseFromString(htmlText, 'text/html');
      doc.querySelectorAll('script, style, nav, header, footer').forEach((n) => n.remove());
      const bodyTxt = cleanText(doc.body?.innerText || '');
      if (bodyTxt.length > 150) {
        job.description = bodyTxt.slice(0, 3200);
        if (!job.posted_text) job.posted_text = extractPostedLabel(bodyTxt.slice(0, 1200));
        if (/will not sponsor|does not sponsor|requires u\.?s\.? citizenship/i.test(bodyTxt)) {
          job.sponsorship_hint = 'Does not offer sponsorship';
        } else if (/opt\/cpt|h-?1b|willing to sponsor/i.test(bodyTxt)) {
          job.sponsorship_hint = 'Accepts OPT/CPT or sponsors work visa';
        }
      }
    } catch {
      // Keep card metadata even if SPA shell doesn't include SSR text
    }
    return job;
  }

  function setWidgetStatus(msg, isError = false) {
    const el = document.getElementById('lauren-hs-status');
    if (!el) return;
    el.textContent = msg;
    el.style.color = isError ? '#fca5a5' : '#a7f3d0';
  }

  async function pollLaurenUntilDone() {
    for (let i = 0; i < 65; i++) {
      await new Promise((r) => setTimeout(r, 4000));
      const st = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'TOBY_LAUREN_STATUS' }, resolve);
      });
      if (!st) continue;
      if (st.running) {
        const mins = Math.floor((st.elapsed_sec || 0) / 60);
        const secs = String((st.elapsed_sec || 0) % 60).padStart(2, '0');
        setWidgetStatus(`⏳ Lauren working (${mins}:${secs}) — tailoring 1p PDFs & updating Sheet...`);
      } else {
        const res = st.last_result || {};
        if (st.last_exit_code === 0) {
          const cnt = res.jobs_count ?? 0;
          if (cnt > 0) {
            setWidgetStatus(`🎉 Done! ${cnt} Handshake role${cnt === 1 ? '' : 's'} added to Sheet, emailed & synced to Toby!`);
            chrome.runtime.sendMessage({ type: 'TOBY_BROADCAST_REFRESH' });
          } else {
            setWidgetStatus(`✅ ${res.message || 'Checked all jobs — no brand-new 24h matches to add.'}`);
          }
        } else {
          setWidgetStatus(`⚠️ Lauren hit a snag: ${(st.last_error || 'Check Render logs').slice(0, 90)}`, true);
        }
        return;
      }
    }
    setWidgetStatus('⏳ Still running in cloud — check your Live Sheet or Cozy Loft in a minute!');
  }

  async function sendHandshakeJobs(singleOnly = false) {
    if (busy) return;
    busy = true;
    try {
      let jobsToSend = [];
      if (singleOnly) {
        setWidgetStatus('📄 Reading this Handshake job...');
        const detail = extractCurrentOpenJobDetail();
        if (!detail) {
          setWidgetStatus('⚠️ Open a specific Handshake job posting first!', true);
          return;
        }
        jobsToSend = [detail];
      } else {
        setWidgetStatus(`🔍 Scanning visible Handshake jobs (last ${windowHours}h)...`);
        const allCards = extractVisibleHandshakeCards();
        if (!allCards.length) {
          const single = extractCurrentOpenJobDetail();
          if (single) jobsToSend = [single];
        } else {
          // Pre-filter to recent + relevant titles before enriching JDs
          const recentRelevant = allCards.filter(
            (c) =>
              looksWithinHours(c.posted_text, windowHours) &&
              TARGET_ROLE_RE.test(c.title) &&
              !EXCLUDE_ROLE_RE.test(c.title),
          );
          const toEnrich = recentRelevant.length > 0 ? recentRelevant : allCards.filter((c) => looksWithinHours(c.posted_text, windowHours));
          setWidgetStatus(`📄 Reading ${Math.min(toEnrich.length, 20)} recent Handshake postings...`);
          for (const c of toEnrich.slice(0, 20)) {
            await enrichJobDescriptionSameOrigin(c);
            jobsToSend.push(c);
          }
        }
      }

      if (!jobsToSend.length) {
        setWidgetStatus(`No Handshake jobs found in the last ${windowHours}h on this page. Sort by Newest or try 48h!`, true);
        return;
      }

      setWidgetStatus(`🚀 Sending ${jobsToSend.length} Handshake job${jobsToSend.length === 1 ? '' : 's'} to Lauren...`);
      const resp = await new Promise((resolve) => {
        chrome.runtime.sendMessage(
          {
            type: 'TOBY_IMPORT_TO_LAUREN',
            payload: {
              source: 'handshake',
              hours: windowHours,
              single_job: singleOnly,
              jobs: jobsToSend,
            },
          },
          resolve,
        );
      });

      if (!resp?.ok) {
        setWidgetStatus(`⚠️ ${resp?.message || resp?.error || 'Could not reach Lauren on Render.'}`, true);
        return;
      }
      setWidgetStatus(`✨ Lauren received ${jobsToSend.length} Handshake jobs! Filtering & tailoring...`);
      await pollLaurenUntilDone();
    } finally {
      busy = false;
    }
  }

  function mountHandshakeWidget() {
    if (document.getElementById('lauren-handshake-bar')) return;
    const isSingleJobUrl = /\/(?:stu\/)?jobs\/\d+/i.test(window.location.pathname);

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
      width: '310px',
      fontFamily: 'system-ui,-apple-system,Segoe UI,sans-serif',
      fontSize: '12px',
      boxShadow: '0 14px 36px rgba(0,0,0,0.38)',
    });

    box.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
        <div style="font-weight:800;font-size:13px;color:#fbcfe8;">✨ Lauren • Handshake Sync</div>
        <div style="display:flex;gap:4px;align-items:center;">
          <button id="hs-24h" style="border:none;border-radius:7px;padding:3px 7px;font-weight:800;font-size:11px;cursor:pointer;background:#ec4899;color:#fff;">24h</button>
          <button id="hs-48h" style="border:none;border-radius:7px;padding:3px 7px;font-weight:800;font-size:11px;cursor:pointer;background:rgba(255,255,255,0.12);color:#cbd5e1;">48h</button>
          <button id="hs-close" style="border:none;background:transparent;color:#94a3b8;font-weight:800;cursor:pointer;padding:2px 5px;">✕</button>
        </div>
      </div>
      <div style="display:flex;gap:6px;">
        <button id="hs-send-list" style="flex:1;border:none;border-radius:10px;padding:8px 10px;font-weight:800;font-size:12px;cursor:pointer;background:linear-gradient(135deg,#ec4899,#f97316);color:#fff;">
          ${isSingleJobUrl ? '✨ Send This Job to Lauren' : '✨ Send 24h Jobs to Lauren'}
        </button>
        ${
          !isSingleJobUrl
            ? `<button id="hs-send-one" title="Send just the currently selected/open job" style="border:1px solid rgba(255,255,255,0.22);border-radius:10px;padding:8px 9px;font-weight:800;font-size:11.5px;cursor:pointer;background:rgba(255,255,255,0.08);color:#f8fafc;">+1 Job</button>`
            : ''
        }
      </div>
      <div id="lauren-hs-status" style="margin-top:7px;font-size:11.5px;color:#a7f3d0;line-height:1.35;">
        Filters last 24h, May 2027 grad fit, H-1B &amp; adds directly to your Live Sheet!
      </div>
    `;
    document.body.appendChild(box);

    const setWin = (h) => {
      windowHours = h;
      const b24 = box.querySelector('#hs-24h');
      const b48 = box.querySelector('#hs-48h');
      b24.style.background = h === 24 ? '#ec4899' : 'rgba(255,255,255,0.12)';
      b24.style.color = h === 24 ? '#fff' : '#cbd5e1';
      b48.style.background = h === 48 ? '#ec4899' : 'rgba(255,255,255,0.12)';
      b48.style.color = h === 48 ? '#fff' : '#cbd5e1';
      if (!isSingleJobUrl) {
        box.querySelector('#hs-send-list').textContent = `✨ Send ${h}h Jobs to Lauren`;
      }
    };

    box.querySelector('#hs-24h')?.addEventListener('click', () => setWin(24));
    box.querySelector('#hs-48h')?.addEventListener('click', () => setWin(48));
    box.querySelector('#hs-close')?.addEventListener('click', () => box.remove());
    box.querySelector('#hs-send-list')?.addEventListener('click', () => sendHandshakeJobs(isSingleJobUrl));
    box.querySelector('#hs-send-one')?.addEventListener('click', () => sendHandshakeJobs(true));
  }

  setTimeout(mountHandshakeWidget, 1400);
})();
