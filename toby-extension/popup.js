const statusEl = document.getElementById('status');
const tailorBtn = document.getElementById('tailor-page');
const resultBox = document.getElementById('tailor-result');

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const titleEl = document.getElementById('ext-title');
if (titleEl) {
  const ver = chrome.runtime?.getManifest?.()?.version || '';
  titleEl.textContent = ver ? `Toby + Lauren AI v${ver}` : 'Toby + Lauren AI';
}

function refreshStats() {
  chrome.runtime.sendMessage({ type: 'TOBY_GET_LOFT_SYNC' }, (data) => {
    if (chrome.runtime.lastError) {
      if (statusEl.textContent.startsWith('Syncing')) {
        statusEl.textContent = '☁️ Ready — click ✨ Tailor This Page on any job posting!';
      }
      return;
    }
    if (data?.ok && data.toby) {
      document.getElementById('s-queue').textContent = data.toby.count ?? 0;
      document.getElementById('s-applied').textContent = data.toby.applied_count ?? 0;
      document.getElementById('s-skipped').textContent = data.toby.skipped_count ?? 0;
      if (statusEl.textContent.startsWith('Syncing')) {
        statusEl.textContent = `🟢 Live Sheet synced (${data.toby.total_count ?? 0} total tracked).`;
      }
    } else if (statusEl.textContent.startsWith('Syncing')) {
      statusEl.textContent = '☁️ Ready — click ✨ Tailor This Page on any job posting!';
    }
  });
}
refreshStats();

function downloadBase64Pdf(b64, filename) {
  if (!b64) return;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'Nitin_Vedanand_Document.pdf';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Executed directly inside the active job tab on ANY domain (LinkedIn, Handshake, Greenhouse, Workday, church sites, etc.)
function scrapeActiveJobPage() {
  let url = window.location.href;
  try {
    const u = new URL(url);
    if (u.hostname.includes('linkedin.com')) {
      const cid = u.searchParams.get('currentJobId');
      if (cid && /^\d+$/.test(cid)) {
        url = `https://www.linkedin.com/jobs/view/${cid}/`;
      } else {
        const vm = u.pathname.match(/\/jobs\/view\/[^/]*?(\d{7,})/);
        if (vm) url = `https://www.linkedin.com/jobs/view/${vm[1]}/`;
      }
    }
  } catch {}

  let company = '';
  let title = '';
  let location = '';
  let jdText = '';

  // 1. Structured JSON-LD JobPosting (highest accuracy when available)
  document.querySelectorAll('script[type="application/ld+json"]').forEach((sc) => {
    try {
      const parsed = JSON.parse(sc.textContent || '{}');
      const list = Array.isArray(parsed) ? parsed : parsed['@graph'] || [parsed];
      for (const it of list) {
        if (it && String(it['@type'] || '').toLowerCase() === 'jobposting') {
          if (!title && it.title) title = String(it.title).trim();
          if (!company && it.hiringOrganization?.name) company = String(it.hiringOrganization.name).trim();
          const jl = Array.isArray(it.jobLocation) ? it.jobLocation[0] : it.jobLocation;
          const addr = jl?.address;
          if (!location && addr) {
            location = [addr.addressLocality, addr.addressRegion].filter(Boolean).join(', ');
          }
          if (!jdText && it.description) {
            const div = document.createElement('div');
            div.innerHTML = String(it.description);
            jdText = (div.innerText || div.textContent || '').replace(/\s+/g, ' ').trim();
          }
        }
      }
    } catch {}
  });

  const pickText = (sels) => {
    for (const s of sels) {
      const el = document.querySelector(s);
      const t = (el?.innerText || '').replace(/\s+/g, ' ').trim();
      if (t) return t;
    }
    return '';
  };

  // 2. Site-specific + generic DOM selectors (LinkedIn split-pane, Handshake, Greenhouse, Ashby, Lever, Workday)
  if (!title) {
    title = pickText([
      '.job-details-jobs-unified-top-card__job-title',
      '.jobs-unified-top-card__job-title',
      '[data-hook="jobs-card-detail-title"]',
      '[data-automation-id="jobPostingHeader"]',
      'p[data-test="topbar-job-title"]',
      '.app-header__current-page-title [data-bind*="jobTitle"]',
      '.app-header__current-page-title',
      '.job-details__title',
      '.posting-headline h2',
      '.app-title',
      'h1',
    ]);
  }
  if (!company) {
    company = pickText([
      '.job-details-jobs-unified-top-card__company-name',
      '.jobs-unified-top-card__company-name',
      '[data-hook="employer-name"]',
      '.company-name',
    ]);
    if (!company) {
      const srLogoAlt = document.querySelector('img[data-test="topbar-logo"]')?.getAttribute('alt') || '';
      if (srLogoAlt) company = srLogoAlt.replace(/\s*logo\s*$/i, '').trim();
    }
    if (!company) {
      const ogSite = document.querySelector('meta[property="og:site_name"]')?.getAttribute('content') || '';
      if (ogSite && !/linkedin|handshake|greenhouse|workday|lever|ashby|smartrecruiters|oracle/i.test(ogSite)) {
        company = ogSite.trim();
      }
    }
  }
  if (!location) {
    location = pickText([
      '.job-details-jobs-unified-top-card__primary-description-container',
      '[data-automation-id="locations"]',
      'p[data-test="topbar-location"]',
      '.location',
      '.posting-categories .location',
    ]).slice(0, 100);
  }

  // 3. Smart JD container capture (preserving Qualifications & Requirements up to 6000 chars!)
  if (jdText.length < 250) {
    const jdSelectors = [
      '.jobs-description__content',
      '.jobs-description-content__text',
      '#job-details',
      '[data-automation-id="jobPostingDescription"]',
      '.job-post-content',
      '[class*="job-description"]',
      '[class*="jobDescription"]',
      '.ashby-job-posting-brief-description',
      '[data-testid*="description"]',
      'main',
      'article',
      'body',
    ];
    for (const sel of jdSelectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const clone = el.cloneNode(true);
      clone.querySelectorAll('script, style, nav, footer, header, #toby-ext-banner').forEach((n) => n.remove());
      const txt = (clone.innerText || clone.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt.length >= 250) {
        jdText = txt;
        break;
      }
    }
  }

  return {
    url,
    page_title: (document.title || '').trim(),
    company: company.slice(0, 120),
    title: title.slice(0, 180),
    location: location.slice(0, 120),
    jd_text: jdText.slice(0, 6200),
  };
}

async function runOnActiveTab(msgType, label) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  statusEl.textContent = `${label}...`;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: msgType });
    statusEl.textContent = `✅ ${label} started!`;
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['autofill.js'] });
      await new Promise((r) => setTimeout(r, 350));
      chrome.tabs.sendMessage(tab.id, { type: msgType }).catch(() => {});
      statusEl.textContent = '✅ Injected Toby AI into this page!';
    } catch {
      statusEl.textContent = '⚠️ Open a job application tab first.';
    }
  }
}

tailorBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.startsWith('http')) {
    statusEl.textContent = '⚠️ Open a job posting page first!';
    return;
  }

  tailorBtn.disabled = true;
  tailorBtn.textContent = '⏳ Reading page & tailoring (~15s)...';
  resultBox.style.display = 'none';
  statusEl.textContent = '✨ Lauren is crafting a 100%-ATS Resume + plain-English Cover Letter & adding to your Sheet...';

  try {
    const [{ result: scraped }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scrapeActiveJobPage,
    });

    const resp = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'TOBY_TAILOR_THIS_PAGE', scraped, tabId: tab.id }, resolve);
    });

    if (!resp?.ok || !resp.job) {
      statusEl.textContent = `⚠️ ${resp?.error || 'Could not tailor this page. If Render was asleep, click once more!'}`;
      return;
    }

    const j = resp.job;
    refreshStats();
    statusEl.textContent = `✅ Done in ${resp.elapsed_sec || '?'}s! Queued in Toby — click Apply or Fill Tab below!`;
    resultBox.style.display = 'block';
    resultBox.innerHTML = `
      <div class="result-title">${j.is_christian_org ? '✝️ ' : ''}${escHtml(j.company)} — ${escHtml(j.title)}</div>
      <div class="result-meta">Row ${escHtml(j.row || '?')} • Fit ${escHtml(j.match_score)}/10 • ATS ${escHtml(j.ats_match_pct)}% • ${resp.already_existed ? 'Updated Sheet' : 'Added to Sheet'}</div>
      <div class="result-btns">
        <button id="res-fill-btn" class="mini-btn go">🧠 Fill Tab</button>
        <button id="res-dl-res" class="mini-btn">⬇ Resume</button>
        <button id="res-dl-cl" class="mini-btn">⬇ Cover Letter</button>
      </div>
    `;
    document.getElementById('res-fill-btn')?.addEventListener('click', () => runOnActiveTab('TOBY_TRIGGER_FILL', 'PDF attach + AI Fill'));
    document.getElementById('res-dl-res')?.addEventListener('click', () => downloadBase64Pdf(resp.resume_b64, resp.resume_name));
    document.getElementById('res-dl-cl')?.addEventListener('click', () => downloadBase64Pdf(resp.cover_letter_b64, resp.cover_letter_name));
  } catch (err) {
    statusEl.textContent = `⚠️ Could not read this page (${String(err).slice(0, 80)}).`;
  } finally {
    tailorBtn.disabled = false;
    tailorBtn.textContent = '✨ Tailor This Page (Resume + CL + Sheet)';
  }
});

document.getElementById('fill-now').addEventListener('click', () => runOnActiveTab('TOBY_TRIGGER_FILL', 'PDF attach + AI Fill'));
document.getElementById('ai-only').addEventListener('click', () => runOnActiveTab('TOBY_TRIGGER_AI_ONLY', 'AI Screen Fill'));
