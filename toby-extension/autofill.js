/**
 * Toby AI v2.0 — AI-First Visual & Layout Application Copilot
 *
 * Flow on every job application page:
 *  1. Auto-attaches Lauren's exact tailored 1-page Resume PDF & Cover Letter PDF via DataTransfer.
 *  2. Scans the FULL visible form layout (section headers, inputs, textareas, native selects,
 *     React-Select comboboxes, radio groups, checkboxes, Ashby/Lever Yes-No pills, required flags)
 *     AND captures a compressed viewport screenshot.
 *  3. Sends both screenshot + field map to Gemini Vision AI (`/api/toby/smart-fill`) so AI decides
 *     every single field in context — handling site-specific wording & quirks effortlessly!
 *  4. Runs an automatic dynamic follow-up scan if selecting an answer revealed new fields.
 *  5. Falls back seamlessly to local deterministic rules if cloud AI is unreachable.
 *  6. Highlights filled fields in emerald, highlights missing required fields in amber with a
 *     1-click "Jump to Missing" button, and ALWAYS pauses before Submit!
 */

(function () {
  if (window.__TOBY_AUTOFILL_LOADED__) return;
  window.__TOBY_AUTOFILL_LOADED__ = true;

  const P = {
    first: 'Nitin',
    middle: 'Jeremiah',
    last: 'Vedanand',
    full: 'Nitin Jeremiah Vedanand',
    email: 'nitinjvedanand@gmail.com',
    phone: '+1 9843829995',
    phoneLocal: '984-382-9995',
    address1: '1511 Graduate Ln',
    address2: 'Apt 003',
    streetFull: '1511 Graduate Ln, Apt 003',
    fullAddress: '1511 Graduate Ln, Apt 003, Raleigh, NC 27606',
    city: 'Raleigh',
    county: 'Wake',
    state: 'North Carolina',
    stateAbbr: 'NC',
    loc: 'Raleigh, NC',
    zip: '27606',
    country: 'United States',
    linkedin: 'https://www.linkedin.com/in/nitinjv/',
    portfolio: 'https://nitinjv.me/',
    github: 'https://github.com/NitinJV18',
    school: 'North Carolina State University',
    degree: 'Master',
    major: 'Engineering Management',
    gpa: '3.9',
    grad: 'May 2027',
    startDate: 'May 11, 2027',
    startDateIso: '2027-05-11',
    pronouns: 'He/Him',
    citizenship: 'India',
    salaryRange: '$90,000 - $120,000',
    salaryMin: '90000',
    salaryNum: '100000',
    company: 'North Carolina State University',
  };

  let currentJob = null;
  let missingIdx = 0;
  let bannerMinimized = false;
  let runInFlight = false;
  let cachedResumeFile = null;
  let cachedClFile = null;
  let cachedClText = '';
  let workdayAutoContinue = true;
  let workdayWatcherStarted = false;
  let lastWorkdayStepKey = '';
  const filledWorkdaySteps = new Set();
  const filledExtPaths = new Set();
  let srWatcherStarted = false;
  let srListingHandled = false;
  let srStep1Filled = false;
  let srStep2Filled = false;

  try {
    chrome.storage?.local?.get(['tobyWorkdayAutoStep'], (res) => {
      if (typeof res?.tobyWorkdayAutoStep === 'boolean') {
        workdayAutoContinue = res.tobyWorkdayAutoStep;
      }
    });
  } catch {}

  const TOBY_VERSION = (() => {
    try {
      return chrome.runtime?.getManifest?.()?.version || '2.14.6';
    } catch {
      return '2.14.6';
    }
  })();

  function escHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Recursive Open Shadow DOM helpers — required for Stencil Web Components (@sr/spl-core-components on SmartRecruiters)
  // and Oracle JET components where native <input>, <textarea>, <button>, and <input type="file"> live inside `.shadowRoot`!
  function _collectShadowRoots(root, out) {
    if (!root) return;
    if (root.shadowRoot) {
      out.push(root.shadowRoot);
      _collectShadowRoots(root.shadowRoot, out);
    }
    if (!root.querySelectorAll) return;
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const sr = all[i].shadowRoot;
      if (sr) {
        out.push(sr);
        _collectShadowRoots(sr, out);
      }
    }
  }

  function qsaDeep(selector, root = document) {
    if (!root) return [];
    const results = [];
    const seen = new Set();
    const grab = (r) => {
      if (!r || !r.querySelectorAll) return;
      try {
        const list = r.querySelectorAll(selector);
        for (let i = 0; i < list.length; i++) {
          const n = list[i];
          if (!seen.has(n)) {
            seen.add(n);
            results.push(n);
          }
        }
      } catch {}
    };
    grab(root);
    const shadows = [];
    _collectShadowRoots(root, shadows);
    for (let i = 0; i < shadows.length; i++) {
      grab(shadows[i]);
    }
    return results;
  }

  function qsDeep(selector, root = document) {
    const list = qsaDeep(selector, root);
    return list.length ? list[0] : null;
  }

  function qsHostDeep(hostSelector, innerSelector, root = document) {
    const hosts = qsaDeep(hostSelector, root);
    for (let i = 0; i < hosts.length; i++) {
      const hit = qsDeep(innerSelector, hosts[i]);
      if (hit) return hit;
    }
    return null;
  }

  function closestDeep(el, selector) {
    let cur = el;
    while (cur) {
      if (cur.nodeType === 1 && cur.matches?.(selector)) return cur;
      if (cur.closest) {
        try {
          const hit = cur.closest(selector);
          if (hit) return hit;
        } catch {}
      }
      const root = cur.getRootNode?.();
      cur = root && root.host ? root.host : null;
    }
    return null;
  }

  function getParentDeep(el) {
    if (!el) return null;
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode?.();
    return root && root.host ? root.host : null;
  }

  function getByIdDeep(id, ctxEl = null) {
    if (!id) return null;
    try {
      const rn = ctxEl?.getRootNode?.();
      if (rn && typeof rn.getElementById === 'function') {
        const localHit = rn.getElementById(id);
        if (localHit) return localHit;
      }
    } catch {}
    const docHit = document.getElementById(id);
    if (docHit) return docHit;
    try {
      const esc = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : String(id).replace(/([^\w-])/g, '\\$1');
      const hostScope = ctxEl ? closestDeep(ctxEl, 'spl-autocomplete, spl-select, spl-dropdown, spl-phone-field') : null;
      if (hostScope) {
        const scopedHit = qsDeep(`#${esc}`, hostScope);
        if (scopedHit) return scopedHit;
      }
      return qsDeep(`#${esc}`, document);
    } catch {
      return null;
    }
  }

  function isGreenhouseSite() {
    if (/greenhouse\.io$/i.test(window.location.hostname)) return true;
    return Boolean(
      document.querySelector('form#application-form input#first_name, div.education--container, div.eeoc__container, #grnhse_app'),
    );
  }

  function isAshbySite() {
    if (/ashbyhq\.com$/i.test(window.location.hostname)) return true;
    return Boolean(
      document.querySelector(
        '#_systemfield_name, #_systemfield_email, #_systemfield_resume, .ashby-application-form-root, .ashby-application-form-field-entry, [class*="ashby-application-form"]',
      ),
    );
  }

  function isLeverSite() {
    if (/lever\.co$/i.test(window.location.hostname)) return true;
    return Boolean(
      document.querySelector(
        'form#application-form input[name="resume"][data-qa="input-resume"], .application-form input[name="org"], input[name="urls[LinkedIn]"], select[name="eeo[veteran]"]',
      ),
    );
  }

  function isSmartRecruitersSite() {
    if (/smartrecruiters\.com$/i.test(window.location.hostname)) return true;
    return Boolean(document.querySelector('oc-app-root, spl-dropzone, [data-test="personal-information"]'));
  }

  function isBambooHrSite() {
    if (/\.bamboohr\.com$/i.test(window.location.hostname)) return true;
    return Boolean(document.querySelector('.BambooHR-ATS-board, [data-bi-id*="application"], input[name="firstName"][id*="firstName"]'));
  }

  function isWorkableSite() {
    if (/workable\.com$/i.test(window.location.hostname)) return true;
    return Boolean(document.querySelector('[data-ui="application-form"], [data-ui="firstname"], [data-ui="resume"]'));
  }

  function isIcimsSite() {
    if (/\.icims\.com$/i.test(window.location.hostname)) return true;
    return Boolean(document.querySelector('#icims_content_iframe, form#candidate_form, .iCIMS_MainWrapper, input[id^="rcf"]'));
  }

  function isOracleCloudSite() {
    if (/\.oraclecloud\.com$/i.test(window.location.hostname)) return true;
    return Boolean(
      document.querySelector(
        '.apply-flow-page, .apply-flow__content, .apply-flow-section, .apply-flow-dialog__header, quick-email-verification-form, apply-flow-header, [data-qa="applyFlow"], oj-input-text, cx-select',
      ),
    );
  }

  function isOracleEmailGatePage() {
    if (!isOracleCloudSite()) return false;
    return (
      /\/apply\/email\b/i.test(window.location.pathname || '') ||
      Boolean(document.querySelector('quick-email-verification-form, input#primary-email-0, input[name="primary-email"]'))
    );
  }

  function isOracleJobDetailPage() {
    if (!isOracleCloudSite()) return false;
    if (/\/apply\//i.test(window.location.pathname || '')) return false;
    return Boolean(
      /\/(?:job|requisitions\/preview)\/\d+\b/i.test(window.location.pathname || '') &&
        Array.from(document.querySelectorAll('button, a')).some((el) => /^apply\s+now$/i.test((el.innerText || '').trim())),
    );
  }

  function isWorkdaySite() {
    if (/\.myworkdayjobs\.com$|\.myworkday\.com$/i.test(window.location.hostname)) return true;
    return Boolean(
      document.querySelector('[data-automation-id="progressBar"], [data-automation-id="bottom-navigation-next-button"]'),
    );
  }

  function isWorkdayLoading() {
    if (!isWorkdaySite()) return false;
    return Array.from(
      document.querySelectorAll('[data-automation-id="loadingSpinner"], [data-automation-id="spinner"], [aria-busy="true"]'),
    ).some((el) => isVisible(el));
  }

  function detectWorkdayStep() {
    if (!isWorkdaySite()) return null;
    const isAutofillResumeUrl = /autofillWithResume/i.test(window.location.pathname + window.location.hash);
    const activeEl =
      document.querySelector('[data-automation-id="progressBarActiveStep"]') ||
      document.querySelector('[data-automation-id="progressBar"] [aria-current="step"]') ||
      document.querySelector('[data-automation-id="progressBar"] [aria-current="true"]') ||
      document.querySelector('[aria-current="step"]');

    const cleanStepText = (el) => {
      if (!el) return '';
      const raw = (el.innerText || el.getAttribute?.('aria-label') || '').replace(/\s+/g, ' ').trim();
      // Strip leading step index like "1 of 5 My Information" or "2 My Experience"
      return raw.replace(/^(?:step\s*)?\d+(?:\s*of\s*\d+)?[\s:.-]*/i, '').trim().slice(0, 60);
    };

    const headingEl =
      document.querySelector('[data-automation-id="applyFlowPage"] h2[data-automation-id="headerTitle"]') ||
      document.querySelector('[data-automation-id="applyFlowPage"] h2') ||
      document.querySelector('[data-automation-id="pageHeaderTitleText"]') ||
      document.querySelector('main h2');

    let title = cleanStepText(activeEl) || cleanStepText(headingEl);

    // DOM-fingerprint canonical step detection so generic <h2> titles NEVER collide across Workday steps!
    let domCanonical = '';
    const nextBtn = document.querySelector('button[data-automation-id="bottom-navigation-next-button"]');
    const nextBtnTxt = (nextBtn?.innerText || '').trim();
    if (document.querySelector('[data-automation-id="reviewPage"]') || /^submit$/i.test(nextBtnTxt)) {
      domCanonical = 'Review';
    } else if (document.querySelector('[data-automation-id*="selfIdentifiedDisability"], [data-automation-id*="dateSignedOn"]')) {
      domCanonical = 'Self Identify';
    } else if (
      document.querySelector(
        '[data-automation-id*="veteranStatus"], [data-automation-id*="hispanicOrLatino"], [data-automation-id="agreementCheckbox"]',
      )
    ) {
      domCanonical = 'Voluntary Disclosures';
    } else if (document.querySelector('[data-automation-id="primaryQuestionnairePage"], [data-automation-id*="questionnaire"]')) {
      domCanonical = 'Application Questions';
    } else if (
      document.querySelector(
        '[data-automation-id="workExperienceSection"], [data-automation-id="educationSection"], [data-automation-id="resumeSection"]',
      )
    ) {
      domCanonical = 'My Experience';
    } else if (
      document.querySelector(
        '[data-automation-id="addressSection_addressLine1"], [data-automation-id="legalNameSection_firstName"], [data-automation-id="sourceSection"]',
      )
    ) {
      domCanonical = 'My Information';
    } else if (isAutofillResumeUrl) {
      domCanonical = 'Autofill with Resume';
    } else if (document.querySelector('[data-automation-id="file-upload-drop-zone"]')) {
      domCanonical = 'Upload Resume';
    }

    if (!title || (domCanonical && !new RegExp(domCanonical.split(' ')[0], 'i').test(title))) {
      title = domCanonical || title;
    }

    const allSteps = Array.from(
      document.querySelectorAll('[data-automation-id="progressBar"] [role="listitem"], [data-automation-id="progressBar"] li'),
    );
    let stepNum = 0;
    const totalSteps = allSteps.length;
    if (totalSteps > 0 && activeEl) {
      const idx = allSteps.findIndex((li) => li === activeEl || li.contains(activeEl));
      if (idx >= 0) stepNum = idx + 1;
    }
    if (!title) return null;
    const isReview = /\breview\b/i.test(title) || domCanonical === 'Review';
    return {
      title,
      canonical: domCanonical || title,
      stepNum,
      totalSteps,
      isReview,
      isAutofillResume: isAutofillResumeUrl || /autofill\s+with\s+resume/i.test(title),
      key: `${(domCanonical || title).toLowerCase()}::${stepNum}::${window.location.pathname}`,
      label: stepNum && totalSteps ? `Step ${stepNum}/${totalSteps}: ${title}` : title,
    };
  }

  function getBestPageTitleForMatch() {
    const wdTitle = (
      document.querySelector(
        '[data-automation-id="jobPostingHeader"], [data-automation-id="applyFlowPage"] h1, [data-automation-id="applyFlowPage"] h2, p[data-test="topbar-job-title"], .app-header__current-page-title [data-bind*="jobTitle"], .app-header__current-page-title, .job-details__title, h1',
      )?.innerText || ''
    )
      .replace(/\s+/g, ' ')
      .trim();
    const docTitle = (document.title || '').trim();
    return [wdTitle, docTitle].filter(Boolean).join(' | ').slice(0, 220);
  }

  let jobFetchPromise = null;
  async function ensureJobAndPdfsLoaded(forceRefresh = false) {
    if (!forceRefresh && currentJob && cachedResumeFile && (!currentJob.cover_letter_url || cachedClText)) {
      return { job: currentJob, resumeFile: cachedResumeFile, clFile: cachedClFile, clText: cachedClText };
    }
    if (jobFetchPromise && !forceRefresh) return jobFetchPromise;
    jobFetchPromise = (async () => {
      try {
        const resp = await new Promise((resolve) => {
          chrome.runtime.sendMessage(
            { type: 'TOBY_GET_JOB_AND_PDFS', pageUrl: window.location.href, pageTitle: getBestPageTitleForMatch() },
            (r) => resolve(r || {}),
          );
        });
        const prevRow = currentJob?.row || null;
        const job = resp?.job || null;
        currentJob = job;

        // CRITICAL: If no matching job was found for THIS page (or the job switched to a different row),
        // IMMEDIATELY clear any previously cached PDFs so a wrong company's resume can NEVER be uploaded!
        if (!job || (prevRow && job.row !== prevRow)) {
          cachedResumeFile = null;
          cachedClFile = null;
          cachedClText = '';
        }
        if (!job) {
          return { job: null, resumeFile: null, clFile: null, clText: '' };
        }

        const cleanComp = String(job?.company || 'Application')
          .split('/')[0]
          .replace(/\b(inc\.?|corp\.?|corporation|llc|ltd\.?|limited|co\.?|company|careers|usa|foundation)\b/gi, ' ')
          .replace(/[^A-Za-z0-9]+/g, '')
          .slice(0, 18) || 'Application';
        const t = String(job?.title || '');
        const shortRole = /\b(associate\s+product\s+manager|apm)\b/i.test(t)
          ? 'APM'
          : /\bproduct\s+operations\b/i.test(t)
            ? 'ProductOps'
            : /\bproduct\s+manager\b/i.test(t)
              ? 'PM'
              : /\bbusiness\s+operations\b|\bbizops\b/i.test(t)
                ? 'BizOps'
                : /\bstrategy\s*(&|and)\s*operations\b/i.test(t)
                  ? 'StratOps'
                  : /\bproject\s+manager\b/i.test(t)
                    ? 'ProjMgr'
                    : /\bprogram\s+manager\b/i.test(t)
                      ? 'ProgMgr'
                      : /\boperations\s+manager\b/i.test(t)
                        ? 'OpsMgr'
                        : t.replace(/\([^)]*\)/g, ' ').replace(/[^A-Za-z0-9]+/g, '').slice(0, 14) || 'Role';
        const roleStem = `${cleanComp}_${shortRole}`;
        const resumeFileName = resp?.resumeName || `Nitin_Vedanand_${roleStem}_Resume.pdf`;
        const clFileName = resp?.coverLetterName || `Nitin_Vedanand_${roleStem}_CoverLetter.pdf`;

        cachedResumeFile = resp?.resumeB64 ? base64ToPdfFile(resp.resumeB64, resumeFileName) : null;
        cachedClFile = resp?.coverLetterB64 ? base64ToPdfFile(resp.coverLetterB64, clFileName) : null;
        cachedClText = resp?.coverLetterText ? String(resp.coverLetterText).trim() : '';
        return { job: currentJob, resumeFile: cachedResumeFile, clFile: cachedClFile, clText: cachedClText };
      } finally {
        jobFetchPromise = null;
      }
    })();
    return jobFetchPromise;
  }

  function hasWorkdayUploadedFileNear(el) {
    // CRITICAL: Climb to the OUTER resume/attachments section — NEVER stop at `[data-automation-id="file-upload-drop-zone"]`,
    // because Workday renders carried-over Resume pills (from Step 0 "Autofill with Resume") as SIBLINGS above the dropzone!
    const scope =
      el?.closest(
        '[data-automation-id="resumeSection"], [data-automation-id="attachmentsSection"], [data-automation-id*="resume" i], [data-automation-id*="attachments" i], fieldset, section, form',
      ) || document;
    const uploadedItems = Array.from(
      scope.querySelectorAll(
        '[data-automation-id="file-upload-item"], [data-automation-id="file-upload-successful"], [data-automation-id="file-upload-item-name"], [data-automation-id="delete-file"], [data-automation-id*="fileUploadItem" i], [data-automation-id*="uploadedFile" i]',
      ),
    ).filter((n) => isVisible(n));
    if (uploadedItems.length > 0) return true;
    // Fallback for Workday My Experience carried-over resume card (shows `.pdf` filename + Delete/Trash button inside resumeSection!)
    const resumeScope =
      el?.closest('[data-automation-id="resumeSection"], [data-automation-id="attachmentsSection"], [data-automation-id*="resume" i]') ||
      document.querySelector('[data-automation-id="resumeSection"], [data-automation-id="attachmentsSection"]');
    if (resumeScope) {
      const delFileBtn = Array.from(resumeScope.querySelectorAll('button')).find(
        (b) => isVisible(b) && /delete|remove/i.test(`${b.getAttribute('aria-label') || ''} ${b.getAttribute('data-automation-id') || ''} ${b.innerText || ''}`),
      );
      if (delFileBtn) return true;
      const scopeTxt = (resumeScope.innerText || '').trim();
      if (/\.(?:pdf|docx?)\b|successfully\s+uploaded/i.test(scopeTxt)) return true;
    }
    return false;
  }

  async function attachFileToInput(inputEl, file) {
    if (!inputEl || !file) return false;
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      const filesDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files');
      if (filesDesc && filesDesc.set) {
        filesDesc.set.call(inputEl, dt.files);
      } else {
        inputEl.files = dt.files;
      }
      inputEl.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      inputEl.dispatchEvent(new Event('change', { bubbles: true, composed: true }));

      // On Workday, poll up to ~1.25s for React to accept the `change` upload BEFORE ever falling back to Drag-and-Drop
      // (prevents Workday from receiving BOTH `change` AND `drop` -> duplicate resume copies!).
      if (isWorkdaySite()) {
        for (let w = 0; w < 5; w++) {
          await sleep(250);
          if (hasWorkdayUploadedFileNear(inputEl)) {
            highlightField(
              inputEl.closest('[data-automation-id="file-upload-drop-zone"]') || inputEl.parentElement || inputEl,
              '#10b981',
            );
            return true;
          }
        }
        const dropZone =
          inputEl.closest('[data-automation-id="file-upload-drop-zone"]') ||
          document.querySelector('[data-automation-id="file-upload-drop-zone"]');
        if (dropZone && !hasWorkdayUploadedFileNear(dropZone)) {
          const dtDrop = new DataTransfer();
          dtDrop.items.add(file);
          ['dragenter', 'dragover', 'drop'].forEach((evName) => {
            try {
              const ev = new DragEvent(evName, { bubbles: true, cancelable: true, dataTransfer: dtDrop });
              dropZone.dispatchEvent(ev);
            } catch {
              const fallbackEv = new Event(evName, { bubbles: true, cancelable: true });
              Object.defineProperty(fallbackEv, 'dataTransfer', { value: dtDrop });
              dropZone.dispatchEvent(fallbackEv);
            }
          });
          await sleep(750);
          if (hasWorkdayUploadedFileNear(dropZone)) {
            highlightField(dropZone, '#10b981');
            return true;
          }
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  async function attachCachedPdfsToVisibleFileInputs(forceRetry = false) {
    let attachedRes = false;
    let attachedCl = false;

    const rawInputs = qsaDeep('input[type="file"], input[data-automation-id="file-upload-input-ref"]');
    const hasDropZone = Boolean(qsDeep('[data-automation-id="file-upload-drop-zone"], spl-dropzone'));
    if (!rawInputs.length && !hasDropZone) return { attachedRes, attachedCl };

    // Always lazily load the tailored PDFs from background.js if Workday SPA navigated here after Sign-In!
    if (!cachedResumeFile) {
      await ensureJobAndPdfsLoaded(false);
    }
    if (!cachedResumeFile && !cachedClFile) return { attachedRes, attachedCl };

    const wdMode = isWorkdaySite();
    const srMode = isSmartRecruitersSite();
    const ashbyMode = isAshbySite();
    const leverMode = isLeverSite();
    const bambooMode = isBambooHrSite();
    const workableMode = isWorkableSite();
    const icimsMode = isIcimsSite();
    const oracleMode = isOracleCloudSite();
    const wdStep = detectWorkdayStep();

    // Workable: attach Resume to `[data-ui="resume"]` input cleanly (never put Cover Letter into Resume!)
    if (workableMode && cachedResumeFile) {
      const wkRes = document.querySelector('input[type="file"][data-ui="resume"], [data-ui="resume"] input[type="file"], input[type="file"][name="resume"]');
      if (wkRes) {
        if (forceRetry || wkRes.dataset.tobyPdfAttached !== '1') {
          if (await attachFileToInput(wkRes, cachedResumeFile)) {
            wkRes.dataset.tobyPdfAttached = '1';
            attachedRes = true;
            highlightField(wkRes.closest('[data-ui="resume"], section, div') || wkRes, '#10b981');
            await sleep(950);
          }
        } else {
          attachedRes = true;
        }
        return { attachedRes, attachedCl: false };
      }
    }

    // BambooHR / iCIMS / Oracle Cloud: prioritize explicit resume input & only attach Cover Letter if an explicit Cover Letter file input exists
    if ((bambooMode || icimsMode || oracleMode) && cachedResumeFile) {
      const explicitRes =
        (oracleMode &&
          (qsDeep('.apply-flow-profile-import input[type="file"], [class*="resume" i] input[type="file"], oj-file-picker input[type="file"]') ||
            rawInputs.find((fi) => /resume|cv|curriculum|profile-?import/i.test(`${fi.id} ${fi.name} ${getSectionHeading(fi)} ${getRichLabel(fi)}`)))) ||
        rawInputs.find((fi) => /resume|cv|curriculum/i.test(`${fi.id} ${fi.name} ${getRichLabel(fi)}`)) ||
        rawInputs[0];
      if (explicitRes) {
        if (forceRetry || explicitRes.dataset.tobyPdfAttached !== '1') {
          if (await attachFileToInput(explicitRes, cachedResumeFile)) {
            explicitRes.dataset.tobyPdfAttached = '1';
            attachedRes = true;
            highlightField(closestDeep(explicitRes, '.apply-flow-profile-import, .file-upload, .input-row, oj-file-picker') || explicitRes.parentElement || explicitRes, '#10b981');
            if (oracleMode) {
              // Let Oracle Cloud HCM resume import/parse finish before filling Contact Info & Cascading Address!
              for (let w = 0; w < 12; w++) {
                await sleep(250);
                if (
                  qsDeep(
                    '.attachment-upload-button--filled, .attachment-upload-button--saved, .attachment-upload-button__success, .attachment-item, .file-upload__file, .apply-flow-profile-import__file, [class*="uploaded-file"], [data-qa*="attachment"]',
                  )
                ) {
                  await sleep(450);
                  break;
                }
              }
            } else if (icimsMode) {
              await sleep(1000);
            }
          }
        } else {
          attachedRes = true;
        }
        if (cachedClFile) {
          const explicitCl = rawInputs.find(
            (fi) =>
              fi !== explicitRes &&
              /cover\s*letter|supporting\s+document|additional\s+attachment/i.test(`${fi.id} ${fi.name} ${getSectionHeading(fi)} ${getRichLabel(fi)}`),
          );
          if (explicitCl && (forceRetry || explicitCl.dataset.tobyPdfAttached !== '1')) {
            if (await attachFileToInput(explicitCl, cachedClFile)) {
              explicitCl.dataset.tobyPdfAttached = '1';
              attachedCl = true;
              highlightField(closestDeep(explicitCl, '.file-upload, .input-row') || explicitCl.parentElement || explicitCl, '#10b981');
            }
          }
        }
        return { attachedRes, attachedCl };
      }
    }

    // Ashby: prioritize `#_systemfield_resume` directly (never put Cover Letter into Resume or Autofill dropzones!)
    if (ashbyMode && cachedResumeFile) {
      const sysRes = document.querySelector('input[type="file"]#_systemfield_resume, input[type="file"][name="_systemfield_resume"]');
      if (sysRes) {
        if (forceRetry || sysRes.dataset.tobyPdfAttached !== '1') {
          if (await attachFileToInput(sysRes, cachedResumeFile)) {
            sysRes.dataset.tobyPdfAttached = '1';
            attachedRes = true;
            highlightField(sysRes.closest('.ashby-application-form-field-entry, [class*="_fieldEntry_"]') || sysRes, '#10b981');
          }
        } else {
          attachedRes = true;
        }
        // Check if a separate explicit Cover Letter file input exists on this Ashby form
        if (cachedClFile) {
          for (const fi of rawInputs) {
            if (fi === sysRes || fi.closest('[class*="autofill" i]')) continue;
            const lbl = `${getSectionHeading(fi)} ${getRichLabel(fi)}`.toLowerCase();
            if (/cover\s*letter/.test(lbl) && (forceRetry || fi.dataset.tobyPdfAttached !== '1')) {
              if (await attachFileToInput(fi, cachedClFile)) {
                fi.dataset.tobyPdfAttached = '1';
                attachedCl = true;
                highlightField(fi.closest('.ashby-application-form-field-entry, [class*="_fieldEntry_"]') || fi, '#10b981');
                break;
              }
            }
          }
        }
        return { attachedRes, attachedCl };
      }
    }

    // Lever: attach Resume to `input[name="resume"]` and wait cleanly for Lever's async resume parser to finish!
    if (leverMode && cachedResumeFile) {
      const levRes = document.querySelector('input[type="file"][name="resume"], input[type="file"]#resume-upload-input, input[data-qa="input-resume"]');
      if (levRes) {
        if (forceRetry || levRes.dataset.tobyPdfAttached !== '1') {
          if (await attachFileToInput(levRes, cachedResumeFile)) {
            levRes.dataset.tobyPdfAttached = '1';
            attachedRes = true;
            highlightField(levRes.closest('.application-field, .resume-upload, label') || levRes, '#10b981');
            // Wait smoothly up to ~2.2s for Lever's async resume parser so our clean profile fill isn't overwritten!
            for (let w = 0; w < 10; w++) {
              await sleep(220);
              const doneEl = document.querySelector('.resume-upload-success, .resume-upload-complete, [data-qa="resume-upload-success"]');
              if (doneEl && isVisible(doneEl)) {
                await sleep(250);
                break;
              }
            }
          }
        } else {
          attachedRes = true;
        }
        if (cachedClFile) {
          for (const fi of rawInputs) {
            if (fi === levRes) continue;
            const lbl = `${getSectionHeading(fi)} ${getRichLabel(fi)}`.toLowerCase();
            if (/cover\s*letter/.test(lbl) && (forceRetry || fi.dataset.tobyPdfAttached !== '1')) {
              if (await attachFileToInput(fi, cachedClFile)) {
                fi.dataset.tobyPdfAttached = '1';
                attachedCl = true;
                break;
              }
            }
          }
        }
        return { attachedRes, attachedCl };
      }
    }

    // SmartRecruiters OneClick UI has TWO Resume dropzones (Easy Apply parser at top + Resume section at bottom)
    // inside Shadow DOM (`spl-dropzone`), and NO separate Cover Letter file input (Cover Letter goes into "Message to the Hiring Team"!).
    if (srMode && cachedResumeFile) {
      const easyZone = qsDeep('spl-dropzone[data-test="apply-with-resume-container"]');
      const easyInp = easyZone ? qsDeep('input[type="file"]', easyZone) : null;
      const mainResZone = qsDeep('spl-dropzone[data-test="resume-upload"]');
      const mainResInp = mainResZone ? qsDeep('input[type="file"]', mainResZone) : null;
      const hasMainUploaded = () =>
        Boolean(
          (mainResZone && qsDeep('ul.c-spl-file-list li, .c-spl-file-list-item, [data-test*="file-item"]', mainResZone)) ||
            qsHostDeep('spl-dropzone', 'ul.c-spl-file-list li, .c-spl-file-list-item'),
        );
      const dropFileOnSrZone = (zone, file) => {
        if (!zone || !file) return;
        const target = qsDeep('.c-spl-dropzone, .c-spl-dropzone-wrapper', zone) || zone;
        const dtDrop = new DataTransfer();
        dtDrop.items.add(file);
        ['dragenter', 'dragover', 'drop'].forEach((evName) => {
          try {
            target.dispatchEvent(new DragEvent(evName, { bubbles: true, composed: true, cancelable: true, dataTransfer: dtDrop }));
          } catch {
            try {
              const fallbackEv = new Event(evName, { bubbles: true, composed: true, cancelable: true });
              Object.defineProperty(fallbackEv, 'dataTransfer', { value: dtDrop });
              target.dispatchEvent(fallbackEv);
            } catch {}
          }
        });
      };

      if (easyInp && (forceRetry || easyInp.dataset.tobyPdfAttached !== '1') && !hasMainUploaded()) {
        if (await attachFileToInput(easyInp, cachedResumeFile)) {
          easyInp.dataset.tobyPdfAttached = '1';
          attachedRes = true;
          highlightField(easyZone || closestDeep(easyInp, 'spl-dropzone') || easyInp, '#10b981');
          // SmartRecruiters Easy Apply calls POST .../resume/parse (typically 2-5s), which copies the PDF into
          // `resume-upload` AND overwrites Personal Info fields when done. Wait cleanly for parse completion
          // so `fillSmartRecruitersStep1()` runs AFTER parse finishes and never gets clobbered!
          for (let w = 0; w < 20; w++) {
            await sleep(300);
            if (hasMainUploaded()) {
              await sleep(450);
              break;
            }
          }
        }
      }
      if (mainResInp && (forceRetry || (!hasMainUploaded() && mainResInp.dataset.tobyPdfAttached !== '1'))) {
        if (await attachFileToInput(mainResInp, cachedResumeFile)) {
          mainResInp.dataset.tobyPdfAttached = '1';
          attachedRes = true;
          highlightField(mainResZone || mainResInp, '#10b981');
          await sleep(600);
          if (!hasMainUploaded() && mainResZone) {
            dropFileOnSrZone(mainResZone, cachedResumeFile);
            await sleep(700);
          }
        }
      } else if (hasMainUploaded()) {
        attachedRes = true;
      } else if (!easyInp && !mainResInp) {
        // Fallback for custom SmartRecruiters portals whose dropzone lacks standard data-test attributes
        const anySrFile = qsHostDeep('spl-dropzone', 'input[type="file"]') || rawInputs[0];
        if (anySrFile && (forceRetry || anySrFile.dataset.tobyPdfAttached !== '1')) {
          if (await attachFileToInput(anySrFile, cachedResumeFile)) {
            anySrFile.dataset.tobyPdfAttached = '1';
            attachedRes = true;
            highlightField(closestDeep(anySrFile, 'spl-dropzone') || anySrFile, '#10b981');
            await sleep(600);
          }
        }
      }
      return { attachedRes, attachedCl: false };
    }

    // Workday My Experience / Resume guard: if a resume is ALREADY uploaded (e.g. carried over from Step 0 "Autofill with Resume"!),
    // skip ALL file inputs & dropzones immediately so Toby NEVER uploads duplicate copies!
    if (wdMode && !forceRetry && hasWorkdayUploadedFileNear(rawInputs[0] || document.querySelector('[data-automation-id="file-upload-drop-zone"]'))) {
      rawInputs.forEach((fi) => {
        fi.dataset.tobyPdfAttached = '1';
      });
      return { attachedRes: true, attachedCl: false };
    }

    for (let idx = 0; idx < rawInputs.length; idx++) {
      const fi = rawInputs[idx];
      if (!forceRetry && fi.dataset.tobyPdfAttached === '1') {
        if (!wdMode || hasWorkdayUploadedFileNear(fi)) continue;
      }
      if (wdMode && !forceRetry && hasWorkdayUploadedFileNear(fi)) {
        // Workday already shows an uploaded resume pill in this dropzone — don't upload duplicates!
        fi.dataset.tobyPdfAttached = '1';
        attachedRes = true;
        continue;
      }

      const sec = getSectionHeading(fi).toLowerCase();
      const h = `${sec} ${getRichLabel(fi).toLowerCase()}`;
      const isCoverZone = /cover\s*letter|additional\s*document|other\s*attachment/.test(h);

      if ((isCoverZone || (!wdMode && idx === 1 && attachedRes)) && cachedClFile && !attachedCl && !wdStep?.isAutofillResume) {
        if (await attachFileToInput(fi, cachedClFile)) {
          fi.dataset.tobyPdfAttached = '1';
          attachedCl = true;
        }
      } else if ((/resume|cv|upload|document|drop|file/.test(h) || idx === 0) && cachedResumeFile && !attachedRes) {
        if (await attachFileToInput(fi, cachedResumeFile)) {
          fi.dataset.tobyPdfAttached = '1';
          attachedRes = true;
        }
      }
    }

    // Fallback: Workday dropzone rendered before input mounted -> drop directly on dropzone!
    if (wdMode && !attachedRes && cachedResumeFile && hasDropZone) {
      const dz = document.querySelector('[data-automation-id="file-upload-drop-zone"]');
      if (dz && (forceRetry || !hasWorkdayUploadedFileNear(dz))) {
        const dtDrop = new DataTransfer();
        dtDrop.items.add(cachedResumeFile);
        ['dragenter', 'dragover', 'drop'].forEach((evName) => {
          try {
            dz.dispatchEvent(new DragEvent(evName, { bubbles: true, cancelable: true, dataTransfer: dtDrop }));
          } catch {}
        });
        await sleep(700);
        if (hasWorkdayUploadedFileNear(dz)) {
          highlightField(dz, '#10b981');
          attachedRes = true;
        }
      }
    }

    return { attachedRes, attachedCl };
  }

  function base64ToPdfFile(b64, filename) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], filename, { type: 'application/pdf' });
  }

  function setVal(el, val) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    const prevVal = el.value;
    if (desc && desc.set) desc.set.call(el, val);
    else el.value = val;
    try {
      const tracker = el._valueTracker;
      if (tracker) tracker.setValue(prevVal === val ? '' : prevVal);
    } catch {}
    try {
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: String(val), inputType: 'insertText' }));
    } catch {
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  }

  /**
   * Reliable React-Select v5 / AsyncSelect / SmartRecruiters spl-autocomplete typing helper:
   * Uses Chrome's native `execCommand('insertText')` on the focused combobox input so Blink fires
   * authentic `beforeinput` + `InputEvent` + React 18 / Angular `onChange` (required by Greenhouse's
   * Geocode Location `#candidate-location`, remote Schools `#school--0`, and SmartRecruiters City!).
   */
  async function typeIntoCombobox(cb, text) {
    if (!cb) return;
    if (closestDeep(cb, 'spl-autocomplete')) {
      cb.click();
    } else if (isOracleCloudSite() || cb.classList?.contains('cx-select-input')) {
      // NEVER mousedown/mouseup outer `.cx-select-container` on Oracle Cloud — that toggles an already-open dropdown CLOSED!
      if (!getComboboxListbox(cb)) cb.click();
    } else {
      const control = closestDeep(cb, '.select__control') || getComboboxContainer(cb);
      if (control) {
        control.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true }));
        control.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true, cancelable: true }));
      }
    }
    cb.focus();
    await sleep(50);

    // Clear existing text first without firing a bogus blur
    try {
      cb.select?.();
      document.execCommand('delete', false);
    } catch {}
    if (cb.value) {
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      if (desc?.set) desc.set.call(cb, '');
      else cb.value = '';
      try {
        cb._valueTracker?.setValue('__toby_cleared__');
      } catch {}
      cb.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'deleteContentBackward', data: null }));
    }

    if (!text) return;

    let inserted = false;
    try {
      cb.focus();
      inserted = document.execCommand('insertText', false, text) && cb.value === text;
    } catch {
      inserted = false;
    }

    if (!inserted) {
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      if (desc?.set) desc.set.call(cb, text);
      else cb.value = text;
      try {
        cb._valueTracker?.setValue('');
      } catch {}
      cb.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
    }

    const lastChar = text.slice(-1);
    cb.dispatchEvent(new KeyboardEvent('keyup', { key: lastChar, bubbles: true, cancelable: true }));
  }

  function highlightField(el, color = '#10b981') {
    const target = el.closest('.select__control, [class*="control"], .ashby-application-form-yesno') || el;
    try {
      target.style.transition = 'box-shadow 0.25s ease';
      target.style.boxShadow = `0 0 0 2px ${color}`;
    } catch {}
  }

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = window.getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  }

  function getComboboxContainer(cb) {
    return (
      closestDeep(cb, 'spl-autocomplete, spl-select, .cx-select-container, .cx-select-single, cx-select, .search-select') ||
      closestDeep(
        cb,
        'spl-dropdown, .select__container, .select-shell, .select__control, .select, .input-row, [class*="select__container"], [class*="_combobox_"], [class*="_locationInput_"], [class*="_select_"], .ashby-application-form-field-entry',
      ) ||
      getParentDeep(cb) ||
      null
    );
  }

  function isSplStaticCombobox(cb) {
    if (!cb) return false;
    if (closestDeep(cb, 'spl-autocomplete[data-test="location-autocomplete"]')) return false;
    if (closestDeep(cb, 'spl-autocomplete, spl-select')) return true;
    if ((typeof isOracleCloudSite === 'function' && isOracleCloudSite()) || cb.classList?.contains('cx-select-input')) {
      if (cb.classList?.contains('cx-select-input--auto-suggest')) return false;
      if (closestDeep(cb, '.cx-select-container, .cx-select-single, cx-select, .input-row')) {
        const lbl = getRichLabel(cb).toLowerCase();
        return !/\bcity\b|\bpostal\b|\bzip\b|\bschool\b|\buniversity\b/.test(lbl);
      }
    }
    return false;
  }

  function isComboboxVisible(cb) {
    if (!cb) return false;
    if (isVisible(cb)) return true;
    const container = getComboboxContainer(cb);
    return Boolean(container && isVisible(container));
  }

  function hasComboboxValue(cb) {
    const container = getComboboxContainer(cb);
    if (!container) return false;
    const existingVal = qsDeep(
      '.select__single-value, [class*="singleValue"], .select__multi-value, [class*="multiValue"], [class*="_selectedOption_"], [class*="_chip_"], .cx-select-pill-section--selected .cx-select-pill-name, .cx-multi-select-pill__value-text, .cx-select-input__value, .cx-select-selected, .search-select__selected-value, .oj-select-chosen',
      container,
    );
    if (existingVal && (existingVal.innerText || '').trim()) return true;
    if (qsDeep('button[aria-label^="Remove "], .cx-select-pill__remove-icon', container)) return true;
    // SmartRecruiters `spl-autocomplete` / `spl-select`, Oracle Cloud `cx-select` & Ashby comboboxes commit selection into `input.value`!
    if (
      closestDeep(cb, 'spl-autocomplete, spl-select, .cx-select-container, .cx-select-single, cx-select, .search-select') ||
      cb.classList?.contains('cx-select-input') ||
      isSmartRecruitersSite() ||
      (typeof isOracleCloudSite === 'function' && isOracleCloudSite()) ||
      isAshbySite()
    ) {
      const v = (cb.value || (typeof container.value === 'string' ? container.value : '') || '').trim();
      const hasClearBtn = Boolean(
        qsDeep(
          'button.icon-clear, .icon-clear, button[aria-label^="Clear "], button[aria-label*="Clear" i], button[data-sr-id*="clear" i], .c-spl-clear-button, .c-spl-input-clear, .cx-select-clear',
          container,
        ),
      );
      const isDropdownOpen =
        cb.getAttribute('aria-expanded') === 'true' || Boolean(closestDeep(cb, '.cx-select-dropdown--open'));
      const hasActiveSelectedItem = Boolean(qsDeep('.cx-select__list-item--selected', container));
      if (v && !/^select(?:\.{3}|\s+one|\s+an?\s+option)?$|^choose/i.test(v) && (hasClearBtn || hasActiveSelectedItem || !isDropdownOpen)) {
        return true;
      }
    }
    return false;
  }

  function getComboboxToggleBtn(cb) {
    if (cb?.id) {
      const byId = getByIdDeep(`${cb.id}-toggle-button`, cb);
      if (byId && isVisible(byId)) return byId;
    }
    const container = getComboboxContainer(cb);
    if (!container) return null;
    const explicit = qsDeep(
      'button.icon-dropdown-arrow, button[id$="-toggle-button"], button[aria-label="Toggle flyout"], button[aria-label*="Toggle" i], .select__dropdown-indicator, .cx-select__arrow, .cx-select-input__arrow, .search-select__arrow',
      container,
    );
    if (explicit) return explicit;
    const btns = qsaDeep('button', container).filter((b) => {
      if (b.classList?.contains('icon-clear')) return false;
      const al = (b.getAttribute('aria-label') || '').toLowerCase();
      return !/clear|remove/.test(al);
    });
    return btns.length === 1 ? btns[0] : null;
  }

  function getComboboxListbox(cb) {
    if (!cb) return null;
    const byCtrlId = cb.getAttribute('aria-controls') || cb.getAttribute('aria-owns');
    if (byCtrlId) {
      const lb = getByIdDeep(byCtrlId, cb);
      if (lb && isVisible(lb)) return lb;
    }
    if (cb.id) {
      const lb = getByIdDeep(`react-select-${cb.id}-listbox`, cb);
      if (lb && isVisible(lb)) return lb;
    }
    const container = getComboboxContainer(cb);
    const innerLb = container
      ? qsDeep(
          '[role="listbox"], .select__menu-list, .cx-select__listbox, .cx-select__list, .cx-select-single__list, .cx-select-single-default__list, .cx-select__options, .input-row__listbox, .cx-select-dropdown--open, .oj-listbox-results',
          container,
        )
      : null;
    if (innerLb && isVisible(innerLb)) return innerLb;
    if (isOracleCloudSite()) {
      const portalLb = qsaDeep(
        '.cx-select__listbox, .cx-select__list, .cx-select-single__list, .cx-select-single-default__list, .cx-select__options, .cx-select-dropdown--open, .input-row__listbox, .oj-listbox-results, [role="listbox"]',
      ).find((el) => isVisible(el));
      if (portalLb) return portalLb;
    }
    return null;
  }

  /**
   * Extracts the visible display text of a dropdown option element across ALL ATS frameworks.
   * CRITICAL for SmartRecruiters Stencil Shadow-DOM components (`@sr/spl-core-components`):
   * `<spl-select-option><spl-dropdown-item>#shadow-root -> <div class="c-spl-dropdown-item" role="option"><slot></slot></div>`
   * leaves `div[role="option"].innerText === ""` while the actual label sits on the host `<spl-dropdown-item>` /
   * `<spl-select-option>` (`.c-spl-autocomplete-option-content` / `<spl-truncate title="...">`)!
   */
  function getOptionText(o) {
    if (!o) return '';
    const direct = (o.innerText || o.text || '').replace(/\s+/g, ' ').trim();
    if (direct) return direct;
    const splHost =
      typeof closestDeep === 'function'
        ? closestDeep(o, 'spl-dropdown-item, spl-select-option')
        : o.closest?.('spl-dropdown-item, spl-select-option');
    if (splHost) {
      const contentEl =
        typeof qsDeep === 'function'
          ? qsDeep('.c-spl-autocomplete-option-content, spl-truncate, [title]', splHost)
          : splHost.querySelector?.('.c-spl-autocomplete-option-content, spl-truncate, [title]');
      const attrTitle = contentEl?.getAttribute?.('title');
      if (attrTitle && attrTitle.trim()) return attrTitle.replace(/\s+/g, ' ').trim();
      const contentTxt = (contentEl?.innerText || contentEl?.textContent || '').replace(/\s+/g, ' ').trim();
      if (contentTxt) return contentTxt;
      const hostTxt = (splHost.innerText || splHost.textContent || '').replace(/\s+/g, ' ').trim();
      if (hostTxt) return hostTxt;
    }
    return (o.getAttribute?.('title') || o.getAttribute?.('aria-label') || o.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function readComboboxOptionsFor(cb) {
    const filterOpt = (o) => {
      if (!o || closestDeep(o, '.iti__country-list') || closestDeep(o, '#toby-ext-banner') || !isVisible(o)) return false;
      if (o.classList?.contains('cx-select__list-item--loading') || o.classList?.contains('cx-select__list-item--no-results')) return false;
      const t = getOptionText(o).toLowerCase();
      return (
        Boolean(t) &&
        !/^loading\.{0,3}$|^no\s+options|^no\s+results|^no\s+match|^type\s+to\s+search|cannot\s+find\s+your\s+city|fill\s+in\s+manually/.test(t)
      );
    };
    const lb = getComboboxListbox(cb);
    if (lb) {
      if (lb.getAttribute?.('aria-busy') === 'true') return [];
      const scoped = qsaDeep(
        '[role="gridcell"].cx-select__list-item, [role="grid"] .cx-select__list-item, [role="option"], .cx-select__list-item, .cx-select-single__item, .select__option, [class*="select__option"], .c-spl-dropdown-item, .oj-listbox-result, [data-qa*="selectOption"], [class*="_option_"]',
        lb,
      ).filter(filterOpt);
      if (scoped.length > 0) return scoped;
      // Fallback for Oracle Cloud `ul.cx-select__list > li` or `[role="listbox"] > li / button` where `role="option"` isn't set on items!
      const genericItems = qsaDeep('li, [role="menuitem"], .cx-select__list-item--content', lb).filter(filterOpt);
      if (genericItems.length > 0) return genericItems;
      // Listbox is explicitly mounted for THIS combobox but empty (e.g. still loading or no match) — do NOT bleed another menu's options!
      return [];
    }
    return qsaDeep(
      '.cx-select__list-item, .cx-select-single__item, .select__option, [class*="select__option"], .c-spl-dropdown-item[role="option"], .oj-listbox-result, [data-qa*="selectOption"], [role="option"], [class*="_listbox_"] [class*="_option_"], [class*="_dropdown_"] [class*="_option_"]',
    ).filter((o) => {
      if (!filterOpt(o)) return false;
      if (cb?.id) {
        const otherLb = closestDeep(o, '[id^="react-select-"][id$="-listbox"]');
        if (otherLb && otherLb.id !== `react-select-${cb.id}-listbox`) return false;
      }
      return true;
    });
  }

  function hasComboboxNoOptionsMsg(cb) {
    const scope = getComboboxListbox(cb) || getComboboxContainer(cb);
    if (!scope) return false;
    if (qsDeep('.cx-select__list-item--no-results', scope)) return true;
    const txt = (scope.innerText || '').trim().toLowerCase();
    return /\bno\s+options\b|\bno\s+results\b|\bno\s+match/.test(txt);
  }

  async function openComboboxMenu(cb) {
    if (!cb) return;
    if (getComboboxListbox(cb)) {
      cb.focus();
      return;
    }
    if (isSplStaticCombobox(cb)) {
      cb.click();
      cb.focus();
      await sleep(110);
      if (!getComboboxListbox(cb)) {
        const arrow = getComboboxToggleBtn(cb);
        if (arrow) {
          arrow.click();
          await sleep(110);
        }
      }
      if (!getComboboxListbox(cb)) {
        cb.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true }));
        cb.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true, cancelable: true }));
        cb.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true, composed: true }));
        await sleep(110);
      }
      return;
    }
    const toggleBtn = getComboboxToggleBtn(cb);
    // Target `.select__control` specifically (NOT `.select__container` which wraps `<label>`!)
    const ctrl = closestDeep(cb, '.select__control') || getComboboxContainer(cb);
    if (toggleBtn) {
      // Single click avoids double-toggling Greenhouse custom Toggle flyout buttons (mousedown + click)!
      toggleBtn.click();
      await sleep(75);
      if (!getComboboxListbox(cb) && cb.getAttribute('aria-expanded') !== 'true') {
        toggleBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true }));
        toggleBtn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true, cancelable: true }));
        await sleep(75);
      }
    } else if (ctrl) {
      ctrl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true }));
      ctrl.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true, cancelable: true }));
      ctrl.click();
      await sleep(75);
    }
    cb.focus();
  }

  async function closeComboboxMenu(cb) {
    if (!cb) return;
    const isOrcCb = isOracleCloudSite() || cb.classList?.contains('cx-select-input');
    const isStillOpen = () => Boolean(getComboboxListbox(cb)) || cb.getAttribute('aria-expanded') === 'true';
    if (!isStillOpen()) return;
    // CRITICAL for Oracle Cloud Preact `cx-select`: pressing Escape when `!optionsVisible && selectedOption`
    // calls `resetInput()` (`Qe()`) and WIPES the selected value! Prefer toggle-arrow or blur on Oracle!
    if (isOrcCb) {
      const openArrow = getComboboxToggleBtn(cb);
      if (openArrow && (openArrow.classList?.contains('icon-dropdown-arrow__open') || openArrow.getAttribute('aria-expanded') === 'true')) {
        try {
          openArrow.click();
        } catch {}
        await sleep(90);
      }
      if (isStillOpen()) {
        try {
          cb.blur();
        } catch {}
        await sleep(90);
      }
      return;
    }
    try {
      cb.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
      cb.blur();
    } catch {}
    await sleep(90);
    if (isStillOpen()) {
      const toggleBtn = getComboboxToggleBtn(cb);
      if (toggleBtn) {
        try {
          toggleBtn.click();
        } catch {}
        await sleep(90);
      }
    }
  }

  function getSectionHeading(el) {
    let heading = '';
    let schoolCtx = '';
    let employerCtx = '';
    let titleCtx = '';
    let cur = getParentDeep(el);
    for (let depth = 0; cur && depth < 12; depth++) {
      if (!heading && cur.querySelector) {
        const h = cur.querySelector(
          ':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > legend, :scope > .section-header, :scope > .apply-flow-section__title, :scope > .apply-flow-block__title, :scope > .apply-flow-block__header, :scope > .apply-flow-dialog__header, :scope > spl-typography-title, :scope > [data-automation-id="educationSectionHeader"]',
        );
        if (h && (h.innerText || '').trim()) {
          heading = (h.innerText || '').trim().slice(0, 70);
        }
      }
      if ((!schoolCtx || !employerCtx || !titleCtx) && cur.querySelectorAll) {
        const textInps = Array.from(cur.querySelectorAll('input[type="text"], input:not([type])')).filter(
          (inp) => inp !== el && isVisible(inp) && (inp.value || '').trim().length > 0,
        );
        if (!schoolCtx) {
          const schoolInps = textInps.filter((inp) => /school|university|institution/.test(getRichLabel(inp).toLowerCase()));
          if (schoolInps.length === 1) schoolCtx = (schoolInps[0].value || '').trim().slice(0, 60);
        }
        if (!employerCtx) {
          const empInps = textInps.filter((inp) => /\bemployer\b|\bcompany\b|organization/.test(getRichLabel(inp).toLowerCase()));
          if (empInps.length === 1) employerCtx = (empInps[0].value || '').trim().slice(0, 60);
        }
        if (!titleCtx) {
          const ttlInps = textInps.filter((inp) => /job\s*title|^title\b|\bposition\b|\brole\b/.test(getRichLabel(inp).toLowerCase()));
          if (ttlInps.length === 1) titleCtx = (ttlInps[0].value || '').trim().slice(0, 60);
        }
      }
      if (heading && (schoolCtx || (employerCtx && titleCtx))) break;
      cur = getParentDeep(cur);
    }
    const ctxParts = [];
    if (heading) ctxParts.push(heading);
    if (schoolCtx) ctxParts.push(`School: ${schoolCtx}`);
    if (employerCtx) ctxParts.push(`Employer: ${employerCtx}`);
    if (titleCtx) ctxParts.push(`Title: ${titleCtx}`);
    if (ctxParts.length) return ctxParts.join(' | ');
    return heading;
  }

  function getRichLabel(el) {
    const parts = [];
    // Oracle Cloud HCM composite datepicker (`.datepicker-row[aria-label="Start Date"]` -> Month / Year inputs):
    // ALWAYS prepend parent "Start Date" / "End Date" so Experience & Education dates NEVER degrade to bare "Month" / "Year"!
    const dpRow = closestDeep(el, '.datepicker-row, .quick-apply-flow-datepicker-row');
    if (dpRow) {
      const dpTitle = (
        dpRow.getAttribute?.('aria-label') ||
        qsDeep('.input-row__label, label, legend', dpRow)?.innerText ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim();
      if (dpTitle) parts.push(dpTitle);
      const dpPart = closestDeep(el, '.datepicker-row__input--month, .datepicker-row__input--year, .datepicker-row__input--day');
      if (dpPart) {
        if (dpPart.classList?.contains('datepicker-row__input--month')) parts.push('Month');
        else if (dpPart.classList?.contains('datepicker-row__input--year')) parts.push('Year');
        else if (dpPart.classList?.contains('datepicker-row__input--day')) parts.push('Day');
      }
    }
    const lby = el.getAttribute('aria-labelledby');
    if (lby) {
      lby.split(/\s+/).forEach((id) => {
        const n = getByIdDeep(id, el);
        if (n) parts.push((n.innerText || n.textContent || '').trim());
      });
    }
    if (el.id) {
      try {
        const rn = el.getRootNode?.();
        const esc = CSS.escape(el.id);
        const l = rn?.querySelector?.(`label[for="${esc}"]`) || document.querySelector(`label[for="${esc}"]`);
        if (l) parts.push((l.innerText || l.textContent || '').trim());
      } catch {}
    }
    const wl = closestDeep(el, 'label');
    if (wl) parts.push((wl.innerText || wl.textContent || '').trim());
    // SmartRecruiters OneClick UI Web Components (`spl-*` / `oc-*`): pierce Shadow DOM to read host `label`, `data-test`, `formcontrolname`
    const splHost = closestDeep(
      el,
      'spl-input, spl-textarea, spl-autocomplete, spl-select, spl-phone-field, spl-date-field, spl-checkbox, spl-radio, oc-input, oc-textarea, oc-datepicker, oc-checkbox',
    );
    if (splHost) {
      const hostLbl = splHost.getAttribute('label');
      if (hostLbl) parts.push(hostLbl.trim());
      const chkSpan = qsDeep('span[data-test="checkbox-label"], label.c-spl-form-field-label, .c-spl-form-field-label-required-group', splHost);
      if (chkSpan && (chkSpan.innerText || chkSpan.textContent || '').trim()) {
        parts.push((chkSpan.innerText || chkSpan.textContent || '').trim());
      }
      if ((splHost.tagName === 'SPL-CHECKBOX' || splHost.tagName === 'SPL-RADIO') && parts.length === 0) {
        const rawHostTxt = (splHost.innerText || splHost.textContent || '').replace(/\s+/g, ' ').trim();
        if (rawHostTxt) parts.push(rawHostTxt.slice(0, 180));
      }
      const ocHost = closestDeep(splHost, 'oc-input, oc-textarea, oc-datepicker, oc-checkbox') || splHost;
      ['data-test', 'formcontrolname'].forEach((attr) => {
        const v = ocHost.getAttribute(attr);
        if (v) parts.push(v);
      });
    }
    // Only pull container wrapper label if direct label wasn't found (prevents fieldset.phone-input leaking "Country*" into #phone!)
    if (parts.length === 0) {
      const wrap = closestDeep(
        el,
        '.input-row__control-item,.input-row,.apply-flow-input,.apply-flow-block,.application-question,.ashby-application-form-field-entry,.file-upload,fieldset,.field,[class*="field"],[class*="question"],[data-automation-id*="formField"]',
      );
      if (wrap) {
        const qEls = qsaDeep('legend,label.input-row__label,span[id^="labelText-"],label,h3,h4,[class*="label"],[data-automation-id*="label"]', wrap);
        const qEl = qEls.find((n) => {
          const forAttr = n.getAttribute && n.getAttribute('for');
          return !forAttr || !el.id || forAttr === el.id;
        });
        if (qEl) parts.push((qEl.innerText || qEl.textContent || '').trim());
      }
    }
    ['aria-label', 'placeholder', 'name', 'id', 'autocomplete'].forEach((a) => {
      const v = el.getAttribute(a);
      if (v) parts.push(v);
    });
    return Array.from(new Set(parts.filter(Boolean))).join(' | ').replace(/\s+/g, ' ').slice(0, 300);
  }

  function getFieldHint(el) {
    const parts = [];
    const dby = el.getAttribute('aria-describedby');
    if (dby) {
      dby.split(/\s+/).forEach((id) => {
        const n = getByIdDeep(id, el);
        if (n) parts.push((n.innerText || n.textContent || '').trim());
      });
    }
    const wrap = closestDeep(
      el,
      '.input-row, .apply-flow-input, .application-question, .field-wrapper, .ashby-application-form-field-entry, .field, [class*="field"], [class*="question"], [data-automation-id*="formField"]',
    );
    if (wrap) {
      wrap
        .querySelectorAll(
          '.input-row__note, .input-row__instructions, span[id^="instructionsText-"], .field-description, .helper-text, .hint, [class*="description"], [class*="helper"], [class*="hint"], [class*="sublabel"], p, small',
        )
        .forEach((n) => {
          if (n === el || n.contains(el) || !isVisible(n)) return;
          if (n.classList?.contains('input-row__validation')) return;
          const t = (n.innerText || '').replace(/\s+/g, ' ').trim();
          if (t && t.length >= 6 && t.length <= 280) parts.push(t);
        });
      // Also capture immediate next sibling text right beneath a textarea/input (e.g. Anthropic's "Why do you want to work at Anthropic? (200-400 words)")
      let sib = el.nextElementSibling || el.parentElement?.nextElementSibling;
      for (let i = 0; sib && i < 2; i++, sib = sib.nextElementSibling) {
        if (sib.querySelector?.('input, textarea, select, button')) break;
        const t = (sib.innerText || '').replace(/\s+/g, ' ').trim();
        if (t && t.length >= 8 && t.length <= 280) parts.push(t);
      }
    }
    return Array.from(new Set(parts.filter(Boolean))).join(' | ').replace(/\s+/g, ' ').slice(0, 320);
  }

  function isFieldRequired(el, labelTxt) {
    if (el.required || el.getAttribute('aria-required') === 'true') return true;
    const splHost = closestDeep(el, 'spl-input, spl-textarea, spl-autocomplete, spl-select, spl-phone-field, spl-checkbox');
    if (splHost && (splHost.hasAttribute('required') && splHost.getAttribute('required') !== 'false')) return true;
    const orcRow = closestDeep(el, '.input-row, .cx-select-container, legal-disclaimer, .apply-flow-input');
    if (orcRow && qsDeep('.input-row__label--required, .cx-select__label--required, .apply-flow-input-checkbox__label--required', orcRow)) return true;
    return /\*/.test(labelTxt);
  }

  function hasCountryCodeDropdown() {
    if (qsDeep('spl-phone-field, button[aria-label="Country code"]')) return true;
    return qsaDeep('input[role="combobox"], select, button[aria-haspopup="listbox"]').some((el) => {
      const vis = (el.getAttribute('role') || '').toLowerCase() === 'combobox' ? isComboboxVisible(el) : isVisible(el);
      if (!vis) return false;
      return /\bcountry\b/i.test(getRichLabel(el));
    });
  }

  const PILL_GROUP_SELECTOR =
    '.ashby-application-form-yesno, [class*="_yesno_"], [class*="_yesNo_"], .cx-select-pills-container, cx-select-pills, .cx-select-pills, .input-row .pills, [role="radiogroup"]';

  function isButtonChoiceSelected(b) {
    if (!b) return false;
    if (b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-checked') === 'true') return true;
    if (b.getAttribute('data-selected') === 'true' || b.getAttribute('data-active') === 'true') return true;
    if (
      b.classList?.contains('cx-select-pill-section--selected') ||
      b.classList?.contains('apply-flow-input-radio__button--checked') ||
      Boolean(closestDeep(b, '.cx-select-pill-section--selected, .apply-flow-input-radio--checked'))
    ) {
      return true;
    }
    const cls = typeof b.className === 'string' ? b.className : '';
    return /(?:^|[\s_-])(?:active|selected|checked)(?:$|[\s_-])/i.test(cls);
  }

  function getPillButtonText(b) {
    if (!b) return '';
    const nameEl = qsDeep('.cx-select-pill-name', b);
    const raw = (nameEl?.innerText || nameEl?.textContent || b.innerText || b.textContent || b.getAttribute?.('aria-label') || '')
      .replace(/\s+/g, ' ')
      .trim();
    return raw;
  }

  function getPillButtons(grp) {
    if (!grp) return [];
    const raw = qsaDeep('button, .cx-select-pill-section, [role="button"]', grp).filter((b) => isVisible(b) && !b.disabled);
    // Deduplicate nested parent+child (e.g. `.cx-select-pill-section` wrapping a `<button>` -> keep only leaf clickable items!)
    const leaves = raw.filter((el) => !raw.some((other) => other !== el && el.contains(other)));
    return leaves.filter((b) => Boolean(getPillButtonText(b)));
  }

  function getButtonGroupLabel(grp, btns = []) {
    if (!grp) return '';
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const optSet = new Set(btns.map((b) => getPillButtonText(b).toLowerCase()).filter(Boolean));
    const isNoiseOrOption = (n, txt) => {
      if (!txt || txt.length < 3) return true;
      if (optSet.has(txt.toLowerCase())) return true;
      if (grp.contains(n)) return true;
      if (
        n.classList?.contains('input-row__validation') ||
        n.classList?.contains('cx-select-pill-name') ||
        n.classList?.contains('apply-flow-input-radio__label') ||
        /^this info is required\.?$|^required\.?$/i.test(txt)
      ) {
        return true;
      }
      return false;
    };

    const lby = grp.getAttribute?.('aria-labelledby');
    if (lby) {
      const joined = clean(
        lby
          .split(/\s+/)
          .map((id) => {
            const n = getByIdDeep(id, grp);
            return n ? n.innerText || n.textContent || '' : '';
          })
          .join(' '),
      );
      if (joined && !optSet.has(joined.toLowerCase())) return joined.slice(0, 320);
    }

    const ariaLbl = clean(grp.getAttribute?.('aria-label'));
    if (ariaLbl && !optSet.has(ariaLbl.toLowerCase())) return ariaLbl.slice(0, 320);

    const readWrapLabel = (scope) => {
      if (!scope) return '';
      const qNodes = qsaDeep(
        'label.input-row__label, .input-row__label, span[id^="labelText-"], .cx-select__label, legend, [class*="_label_"], [class*="question-label"], [class*="question-title"], h3, h4, h5, label',
        scope,
      );
      for (const n of qNodes) {
        const t = clean(n.innerText || n.textContent);
        if (!isNoiseOrOption(n, t)) return t;
      }
      return '';
    };

    const countGroupsIn = (scope) =>
      qsaDeep(PILL_GROUP_SELECTOR, scope).filter((g) => isVisible(g) && getPillButtons(g).length >= 2).length;

    const wrap = closestDeep(
      grp,
      '.input-row, .apply-flow-input, .apply-flow-question, .ashby-application-form-field-entry, [class*="_fieldEntry_"], .application-question, [data-test*="question"], fieldset, [class*="question"], [class*="field"]',
    );
    if (wrap && countGroupsIn(wrap) <= 1) {
      const found = readWrapLabel(wrap);
      if (found) return found.slice(0, 320);
    }

    // Safe ancestor walk: NEVER cross a container that holds multiple sibling pill/radio questions!
    let anc = getParentDeep(grp);
    for (let d = 0; anc && d < 6; d++) {
      if (countGroupsIn(anc) > 1) break;
      const found = readWrapLabel(anc);
      if (found) return found.slice(0, 320);
      anc = getParentDeep(anc);
    }

    // Check immediate previous sibling right above grp or its control container
    const bases = [grp, grp.parentElement].filter(Boolean);
    for (const base of bases) {
      let prev = base.previousElementSibling;
      for (let s = 0; prev && s < 2; s++, prev = prev.previousElementSibling) {
        if (qsDeep('input, select, textarea, button', prev)) break;
        const t = clean(prev.innerText || prev.textContent);
        if (!isNoiseOrOption(prev, t)) return t.slice(0, 320);
      }
    }
    return '';
  }

  async function clickPillButtonReliable(btn, grp = null) {
    if (!btn || btn.disabled) return false;
    try {
      btn.scrollIntoView({ behavior: 'instant', block: 'center' });
    } catch {}
    const fireClick = (target) => {
      if (!target) return;
      try {
        target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true }));
        target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true, cancelable: true }));
      } catch {}
      try {
        target.click();
      } catch {}
    };
    fireClick(btn);
    await sleep(90);
    if (!isButtonChoiceSelected(btn)) {
      const pillHost = closestDeep(btn, '.cx-select-pill-section');
      if (pillHost && pillHost !== btn) {
        fireClick(pillHost);
        await sleep(90);
      } else {
        const innerName = qsDeep('.cx-select-pill-name', btn);
        if (innerName && innerName !== btn) {
          fireClick(innerName);
          await sleep(90);
        }
      }
    }
    highlightField(btn, '#10b981');
    if (grp && grp !== btn) {
      try {
        if (grp.style?.boxShadow && grp.style.boxShadow.includes('245, 158, 11')) {
          grp.style.boxShadow = '0 0 0 2px #10b981';
        }
      } catch {}
    }
    return true;
  }

  function collectUnfilledFields() {
    qsaDeep('[data-toby-id]').forEach((n) => n.removeAttribute('data-toby-id'));
    const fields = [];
    let seq = 0;

    // 1. Text inputs, textareas & Workday prompt searchboxes
    qsaDeep(
      'input:not([type=hidden]):not([type=file]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]):not([type=password]), textarea',
    ).forEach((el) => {
      if (el.disabled || el.readOnly || !isVisible(el)) return;
      if ((el.id || '').includes('iti-')) return;
      if ((el.getAttribute('role') || '').toLowerCase() === 'combobox' || el.classList?.contains('cx-select-input')) return;
      const promptContainer = closestDeep(el, '[data-automation-id="multiSelectContainer"], [data-automation-id*="prompt"]');
      const isWorkdayPrompt = el.getAttribute('data-automation-id') === 'searchBox' || Boolean(promptContainer);
      if (isWorkdayPrompt) {
        const alreadySelected = promptContainer?.querySelector('[data-automation-id="selectedItem"], [data-automation-id="selectedItemList"] li');
        if (alreadySelected) return;
      } else if ((el.value || '').trim().length > 0) {
        return;
      }
      const label = getRichLabel(el);
      if (/captcha|security code|search jobs|filter/i.test(label)) return;
      const id = `tf_${seq++}`;
      el.setAttribute('data-toby-id', id);
      fields.push({
        id,
        kind: isWorkdayPrompt ? 'workday_prompt' : el.tagName === 'TEXTAREA' ? 'textarea' : el.type || 'text',
        section: getSectionHeading(el),
        label,
        hint: getFieldHint(el),
        placeholder: el.getAttribute('placeholder') || '',
        required: isFieldRequired(el, label),
      });
    });

    // 2. Native <select>
    qsaDeep('select').forEach((sel) => {
      if (sel.disabled || !isVisible(sel)) return;
      const curTxt = (sel.options[sel.selectedIndex]?.text || '').trim().toLowerCase();
      if (sel.value && curTxt && !/^select|^choose|^--|^please/.test(curTxt)) return;
      const label = getRichLabel(sel);
      const id = `tf_${seq++}`;
      sel.setAttribute('data-toby-id', id);
      const options = Array.from(sel.options || [])
        .map((o) => (o.text || '').trim())
        .filter((t) => t && !/^select|^choose|^--|^please/i.test(t))
        .slice(0, 45);
      fields.push({
        id,
        kind: 'select',
        section: getSectionHeading(sel),
        label,
        options,
        required: isFieldRequired(sel, label),
      });
    });

    // 3. React-Select / ARIA / SmartRecruiters spl-autocomplete / Oracle Cloud cx-select-input comboboxes
    qsaDeep('input[role="combobox"], input.cx-select-input').forEach((cb) => {
      if (cb.disabled || !isComboboxVisible(cb) || (cb.id || '').includes('iti-')) return;
      if (cb.classList.contains('c-spl-dropdown-search__input')) return;
      if (hasComboboxValue(cb)) return;
      const label = getRichLabel(cb);
      const id = `tf_${seq++}`;
      cb.setAttribute('data-toby-id', id);
      fields.push({
        id,
        kind: 'combobox',
        section: getSectionHeading(cb),
        label,
        hint: getFieldHint(cb),
        required: isFieldRequired(cb, label),
      });
    });

    // 3b. Workday, SmartRecruiters `spl-select` & ARIA listbox dropdown buttons (e.g. Degree* "Select One ▼" / "Select...")
    qsaDeep(
      'button[aria-haspopup="listbox"], button.c-spl-select-field, button[data-automation-id="degree"], button[data-automation-id*="dropdown"]',
    ).forEach((btn) => {
      if (btn.disabled || !isVisible(btn) || closestDeep(btn, '#toby-ext-banner')) return;
      const splSelHost = closestDeep(btn, 'spl-select');
      const hasSplClear = Boolean(
        splSelHost &&
          qsDeep('button[aria-label*="clear" i], .c-spl-clear-button, .c-spl-select-clear', splSelHost),
      );
      const txt = (
        btn.innerText ||
        btn.textContent ||
        (typeof splSelHost?.value === 'string' ? splSelHost.value : '') ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim();
      if (hasSplClear && txt) return;
      if (txt && !/^select(?:\.{3}|\s+one|\s+an?\s+option)?$|^choose(?:\s+one)?$|^--+$|^please\s+select/i.test(txt)) return;
      const label = getRichLabel(btn);
      if (!label || /captcha|search jobs|filter|sign in|menu|language|country\s+code/i.test(label)) return;
      const id = `tf_${seq++}`;
      btn.setAttribute('data-toby-id', id);
      fields.push({
        id,
        kind: 'listbox_button',
        section: getSectionHeading(btn),
        label,
        hint: getFieldHint(btn),
        required: isFieldRequired(btn, label),
      });
    });

    // 4. Unchecked radio groups (supports Light DOM, Shadow DOM `spl-radio-group`/`spl-radio` with empty or unique names, and `[role="radio"]`!)
    collectRadioGroups().forEach((rg) => {
      if (rg.checkedItem) return;
      if (!rg.items.some((r) => isVisible(r) || isVisible(closestDeep(r, 'label, spl-radio')))) return;
      if (!rg.options.length) return;
      const id = `tf_${seq++}`;
      rg.items.forEach((r) => r.setAttribute('data-toby-id', id));
      fields.push({
        id,
        kind: 'radio',
        section: getSectionHeading(rg.wrap || rg.items[0]),
        label: rg.label,
        hint: getFieldHint(rg.wrap || rg.items[0]),
        options: rg.options,
        required: rg.required,
      });
    });

    // 5. Ashby / Oracle `cx-select-pills-container` / custom Yes-No & multi-choice pill button groups
    const seenBtnGrps = new Set();
    qsaDeep(PILL_GROUP_SELECTOR).forEach((grp) => {
      if (
        seenBtnGrps.has(grp) ||
        !isVisible(grp) ||
        closestDeep(grp, '#toby-ext-banner, .search-filters, header, nav') ||
        qsDeep('input[type=radio], [role="radio"], spl-radio', grp)
      ) {
        return;
      }
      seenBtnGrps.add(grp);
      const btns = getPillButtons(grp);
      if (btns.length < 2 || btns.length > 8) return;
      if (btns.some(isButtonChoiceSelected)) return;
      const id = `tf_${seq++}`;
      grp.setAttribute('data-toby-id', id);
      const label = getButtonGroupLabel(grp, btns);
      fields.push({
        id,
        kind: 'button_group',
        section: getSectionHeading(grp),
        label,
        hint: getFieldHint(grp),
        options: btns.map((b) => getPillButtonText(b)).filter(Boolean),
        required: isFieldRequired(grp, label),
      });
    });

    // 6. Unchecked checkboxes (privacy / acknowledgment / Race & Ethnicity / Disability self-id)
    // Includes Workday custom checkboxes where native <input> has opacity:0 inside a visible checkboxPanel/label!
    qsaDeep('input[type=checkbox]').forEach((chk) => {
      if (chk.disabled || chk.checked) return;
      if (!getCheckboxVisualTarget(chk)) return;
      const label = getRichLabel(chk);
      if (!label) return;
      const id = `tf_${seq++}`;
      chk.setAttribute('data-toby-id', id);
      fields.push({
        id,
        kind: 'checkbox',
        section: getSectionHeading(chk),
        label,
        required: isFieldRequired(chk, label),
      });
    });

    return fields;
  }

  /**
   * Enrich unfilled React-Select comboboxes with their REAL dropdown option texts so Gemini AI
   * picks the exact option wording (e.g. "Never been a contractor or an employee", "Bachelors Degree",
   * "South Asian") instead of guessing! Skips async/giant lists (Country, School, Location).
   */
  async function peekComboboxOptions(cb) {
    const splStatic = isSplStaticCombobox(cb);
    const toggleBtn = getComboboxToggleBtn(cb);
    if (!toggleBtn && !splStatic) return [];
    const lbl = getRichLabel(cb).toLowerCase();
    if (/country|school|university|candidate-location|location\s*\(city\)/.test(lbl)) return [];
    try {
      await openComboboxMenu(cb);
      let opts = [];
      for (let i = 0; i < (splStatic ? 5 : 4); i++) {
        opts = readComboboxOptionsFor(cb);
        if (opts.length > 0) break;
        await sleep(80);
      }
      const texts = opts.map((o) => getOptionText(o)).filter(Boolean).slice(0, 50);
      await closeComboboxMenu(cb);
      return texts;
    } catch {
      await closeComboboxMenu(cb);
      return [];
    }
  }

  async function peekListboxButtonOptions(btn) {
    if (!btn || !btn.classList.contains('c-spl-select-field')) return [];
    const lbl = getRichLabel(btn).toLowerCase();
    if (/country\s+code/.test(lbl)) return [];
    try {
      btn.click();
      let opts = [];
      for (let i = 0; i < 4; i++) {
        await sleep(75);
        const ctrlId = btn.getAttribute('aria-controls');
        const lb = (ctrlId && getByIdDeep(ctrlId, btn)) || closestDeep(btn, 'spl-select, spl-dropdown');
        if (lb) {
          opts = qsaDeep('[role="option"], .c-spl-dropdown-item', lb).filter((o) => isVisible(o));
          if (opts.length > 0) break;
        }
      }
      const texts = opts.map((o) => getOptionText(o)).filter(Boolean).slice(0, 45);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
      btn.blur();
      await sleep(70);
      return texts;
    } catch {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
      return [];
    }
  }

  async function collectUnfilledFieldsWithOptions() {
    const fields = collectUnfilledFields();
    let peeked = 0;
    for (const f of fields) {
      if ((f.kind !== 'combobox' && f.kind !== 'listbox_button') || (f.options && f.options.length > 0)) continue;
      if (peeked >= 22) break;
      const el = qsDeep(`[data-toby-id="${CSS.escape(f.id)}"]`);
      if (!el) continue;
      const opts = f.kind === 'listbox_button' ? await peekListboxButtonOptions(el) : await peekComboboxOptions(el);
      if (opts.length > 0) {
        f.options = opts;
        peeked += 1;
      }
    }
    return fields;
  }

  function getCheckboxVisualTarget(chk) {
    if (!chk) return null;
    // Oracle Cloud HCM hides native `<input class="input-row__hidden-control" type="checkbox">` (0x0 bbox) behind
    // `span.apply-flow-input-checkbox__button` inside `<label class="apply-flow-input-checkbox" for="...">`!
    // CRITICAL: Match `label[for="<id>"]` / `.input-row__control-item` FIRST — NEVER climb to a multi-checkbox `.input-row`
    // (otherwise clicking "Asian" clicks the FIRST checkbox in the race list, "American Indian or Alaska Native"!).
    if (chk.classList?.contains('input-row__hidden-control') || isOracleCloudSite()) {
      let ownWrap = null;
      if (chk.id) {
        try {
          const esc = CSS.escape(chk.id);
          const rn = chk.getRootNode?.();
          ownWrap = rn?.querySelector?.(`label[for="${esc}"]`) || document.querySelector(`label[for="${esc}"]`);
        } catch {}
      }
      if (!ownWrap) {
        ownWrap = closestDeep(chk, 'label.apply-flow-input-checkbox, label.legal-disclaimer-container, label, .input-row__control-item');
      }
      if (!ownWrap) {
        const singleRow = closestDeep(chk, '.legal-disclaimer-container, .input-row');
        if (singleRow && qsaDeep('input[type="checkbox"]', singleRow).length === 1) {
          ownWrap = singleRow;
        }
      }
      const orcBtn = ownWrap ? qsDeep('.apply-flow-input-checkbox__button, .apply-flow-input-checkbox', ownWrap) : null;
      if (orcBtn && isVisible(orcBtn)) return orcBtn;
      if (ownWrap && isVisible(ownWrap)) return ownWrap;
    }
    if (isVisible(chk)) return chk;
    const panel = closestDeep(chk, '[data-automation-id="checkboxPanel"], [data-automation-id="checkbox"], .apply-flow-input-checkbox__button, .apply-flow-input-checkbox, spl-checkbox, label');
    if (panel && isVisible(panel)) return panel;
    if (chk.id) {
      try {
        const rn = chk.getRootNode?.();
        const esc = CSS.escape(chk.id);
        const lbl = rn?.querySelector?.(`label[for="${esc}"]`) || document.querySelector(`label[for="${esc}"]`);
        if (lbl && isVisible(lbl)) return lbl;
      } catch {}
    }
    const parent = getParentDeep(chk);
    if (parent && isVisible(parent) && parent.getBoundingClientRect().height <= 80) return parent;
    return null;
  }

  function _isForbiddenDemographicCheckbox(lblRaw, secRaw = '') {
    const lbl = String(lblRaw || '').toLowerCase();
    const sec = String(secRaw || '').toLowerCase();
    // 1. NEVER check "I am Hispanic or Latino." (unless explicitly negated like "Not Hispanic or Latino")
    if (/(?:hispanic|latino)/.test(lbl) && !/\b(?:not|no|non-?hispanic|neither)\b/.test(lbl)) {
      return true;
    }
    // 2. NEVER check non-Asian race checkboxes (American Indian, Black, Native Hawaiian, White, Two or more, Prefer Not to Disclose in Race section!)
    if (/\b(?:american\s+indian|alaska\s+native|black\s+or\s+african|african\s+american|native\s+hawaiian|pacific\s+islander|two\s+or\s+more\s+races|white\b|caucasian)\b/.test(lbl)) {
      return true;
    }
    if (
      /\b(?:prefer\s+not\s+to\s+(?:disclose|answer|self-?identif)|decline\s+to\s+(?:disclose|answer|self-?identif)|do\s+not\s+wish\s+to)\b/.test(lbl) &&
      /\brace\b|ethnic|divers|equal\s+employ|self-?identif|hispanic/.test(`${sec} ${lbl}`)
    ) {
      return true;
    }
    // 3. NEVER check affirmative Disability or affirmative Veteran checkboxes!
    if (/disab/.test(`${sec} ${lbl}`) && _isAffirmativeDisabilityOption(lbl)) return true;
    if (/veteran/.test(`${sec} ${lbl}`) && _isAffirmativeVeteranOption(lbl)) return true;
    return false;
  }

  async function uncheckCheckboxReliable(chk) {
    if (!chk || chk.disabled || !chk.checked) return false;
    const visual = getCheckboxVisualTarget(chk);
    if (!visual) return false;
    if (visual !== chk) {
      visual.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      visual.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      visual.click();
      await sleep(120);
    }
    if (chk.checked) {
      chk.click();
      await sleep(100);
    }
    if (!chk.checked) {
      try {
        const target = visual.closest?.('.select__control, [class*="control"]') || visual;
        target.style.boxShadow = '';
      } catch {}
      return true;
    }
    return false;
  }

  async function clickCheckboxReliable(chk) {
    if (!chk || chk.disabled || chk.checked) return false;
    const visual = getCheckboxVisualTarget(chk);
    if (!visual) return false;
    try {
      visual.scrollIntoView({ behavior: 'instant', block: 'center' });
    } catch {}
    if (visual !== chk) {
      visual.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      visual.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      visual.click();
      await sleep(140);
    }
    if (!chk.checked) {
      chk.click();
      await sleep(120);
    }
    if (chk.checked) {
      highlightField(visual, '#10b981');
      return true;
    }
    return false;
  }

  function isRadioChecked(r) {
    if (!r) return false;
    if (r.checked) return true;
    if (r.getAttribute?.('aria-checked') === 'true' || r.getAttribute?.('aria-pressed') === 'true') return true;
    if (
      r.classList?.contains('cx-select-pill-section--selected') ||
      r.classList?.contains('apply-flow-input-radio__button--checked') ||
      Boolean(closestDeep(r, '.cx-select-pill-section--selected, .apply-flow-input-radio--checked'))
    ) {
      return true;
    }
    const splRad = closestDeep(r, 'spl-radio, spl-radio-button, oc-radio');
    if (splRad) {
      if (splRad.checked === true) return true;
      const chAttr = splRad.getAttribute?.('checked');
      if (chAttr !== null && chAttr !== undefined && chAttr !== 'false') return true;
    }
    return false;
  }

  function getRadioOptionText(r) {
    if (!r) return '';
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const orcPillName = qsDeep('.cx-select-pill-name', r);
    if (orcPillName) {
      const t = clean(orcPillName.innerText || orcPillName.textContent);
      if (t) return t;
    }
    const orcRadioWrap = closestDeep(r, '.apply-flow-input-radio');
    if (orcRadioWrap) {
      const orcLbl = qsDeep('.apply-flow-input-radio__label', orcRadioWrap);
      const t = clean(orcLbl?.innerText || orcLbl?.textContent);
      if (t) return t;
    }
    const splRad = closestDeep(r, 'spl-radio, spl-radio-button, oc-radio');
    if (splRad) {
      const lblAttr = clean(splRad.getAttribute?.('label'));
      if (lblAttr) return lblAttr;
      const slotTxt = qsaDeep('span[data-test="radio-label"], .c-spl-form-field-label-required-group, label.c-spl-form-field-label, label', splRad)
        .map((n) => clean(n.innerText || n.textContent))
        .find(Boolean);
      if (slotTxt) return slotTxt;
      const hostTxt = clean(splRad.innerText || splRad.textContent);
      if (hostTxt) return hostTxt;
    }
    const wrapLbl = closestDeep(r, 'label');
    if (wrapLbl && !qsDeep('spl-radio-group, [role="radiogroup"]', wrapLbl)) {
      const t = clean(wrapLbl.innerText || wrapLbl.textContent);
      if (t) return t;
    }
    if (r.id) {
      try {
        const esc = CSS.escape(r.id);
        const rn = r.getRootNode?.();
        const fLbl = rn?.querySelector?.(`label[for="${esc}"]`) || document.querySelector(`label[for="${esc}"]`);
        const t = clean(fLbl?.innerText || fLbl?.textContent);
        if (t) return t;
      } catch {}
    }
    const lby = r.getAttribute?.('aria-labelledby');
    if (lby) {
      const joined = clean(
        lby
          .split(/\s+/)
          .map((id) => {
            const n = getByIdDeep(id, r);
            return n ? n.innerText || n.textContent || '' : '';
          })
          .join(' '),
      );
      if (joined) return joined;
    }
    const ariaLbl = clean(r.getAttribute?.('aria-label'));
    if (ariaLbl) return ariaLbl;
    const innerTxt = clean(r.innerText || r.textContent);
    if (innerTxt) return innerTxt;
    const val = clean(r.value);
    if (val && val.toLowerCase() !== 'on') return val;
    return '';
  }

  function getRadioGroupLabel(wrap, items) {
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const optSet = new Set(
      (items || [])
        .map((r) => getRadioOptionText(r).toLowerCase())
        .filter(Boolean),
    );
    const isOptionLabelNode = (n, txt) => {
      if (!n) return true;
      if (closestDeep(n, 'spl-radio, spl-radio-button, oc-radio, .apply-flow-input-radio, .cx-select-pill-section')) return true;
      if (
        n.classList?.contains('input-row__validation') ||
        n.classList?.contains('cx-select-pill-name') ||
        n.classList?.contains('apply-flow-input-radio__label') ||
        /^this info is required\.?$|^required\.?$/i.test(txt || '')
      ) {
        return true;
      }
      if (qsDeep('input[type="radio"], [role="radio"]', n)) return true;
      // SmartRecruiters Stencil horizontal form-field places option <label> as a SIBLING of <input type="radio"> inside <spl-internal-form-field>!
      const formFld = closestDeep(n, 'spl-internal-form-field');
      if (formFld && qsDeep('input[type="radio"], [role="radio"]', formFld) && qsaDeep('input[type="radio"], [role="radio"]', formFld).length === 1) {
        return true;
      }
      if (txt && optSet.has(txt.toLowerCase())) return true;
      return false;
    };
    const readContainerLabel = (el) => {
      if (!el) return '';
      const attrLbl = clean(el.getAttribute?.('label') || el.getAttribute?.('aria-label'));
      if (attrLbl && !optSet.has(attrLbl.toLowerCase())) return attrLbl;
      const lby = el.getAttribute?.('aria-labelledby');
      if (lby) {
        const joined = clean(
          lby
            .split(/\s+/)
            .map((id) => {
              const n = getByIdDeep(id, el);
              return n ? n.innerText || n.textContent || '' : '';
            })
            .join(' '),
        );
        if (joined && !optSet.has(joined.toLowerCase())) return joined;
      }
      const candidates = qsaDeep(
        'label.input-row__label, .input-row__label, span[id^="labelText-"], .cx-select__label, legend, .c-spl-form-field-label-required-group, label.c-spl-form-field-label, spl-typography-label, [data-test*="question-label"], [class*="question-label"], [class*="question-title"], h3, h4, h5, p, label',
        el,
      );
      for (const n of candidates) {
        const t = clean(n.innerText || n.textContent);
        if (!t || t.length < 3 || isOptionLabelNode(n, t)) continue;
        return t;
      }
      return '';
    };

    let lbl = readContainerLabel(wrap);
    // Check immediate previous sibling above `<spl-radio-group>` (SmartRecruiters often renders question prompt right before the radio group!)
    if (!lbl && wrap) {
      let prev = wrap.previousElementSibling;
      for (let s = 0; prev && s < 2 && !lbl; s++, prev = prev.previousElementSibling) {
        if (qsDeep('input, select, textarea, spl-radio-group', prev)) break;
        const t = clean(prev.innerText || prev.textContent);
        if (t && t.length >= 4 && !optSet.has(t.toLowerCase())) lbl = t;
      }
    }
    if (!lbl && wrap) {
      let anc = getParentDeep(wrap);
      for (let d = 0; anc && d < 6 && !lbl; d++) {
        const groupCount = qsaDeep(
          'spl-radio-group, .input-row--radiogroup, .cx-select-pills-container, cx-select-pills, .cx-select-pills, [role="radiogroup"]',
          anc,
        ).length;
        if (groupCount > 1) break;
        lbl = readContainerLabel(anc);
        anc = getParentDeep(anc);
      }
    }
    if (!lbl && items?.length) {
      const rl = getRichLabel(items[0]);
      if (rl && !optSet.has(rl.toLowerCase())) lbl = rl;
    }
    return clean(lbl).slice(0, 280);
  }

  function collectRadioGroups() {
    const groups = [];
    const claimed = new Set();

    const buildGroup = (wrap, rawItems) => {
      const items = rawItems.filter((r) => r && !r.disabled && !claimed.has(r));
      if (items.length < 2) return;
      items.forEach((r) => claimed.add(r));
      const options = items.map((r) => getRadioOptionText(r)).filter(Boolean);
      const checkedItem = items.find((r) => isRadioChecked(r)) || null;
      const label = getRadioGroupLabel(wrap, items);
      const required =
        Boolean(wrap && isFieldRequired(wrap, label)) || items.some((r) => isFieldRequired(r, label));
      groups.push({ wrap, items, label, options, required, checkedItem });
    };

    // Pass A: Explicit Web Component / ARIA radio groups (`<spl-radio-group>`, Oracle `.input-row--radiogroup` / `.cx-select-pills-container`, `[role="radiogroup"]`)
    // Works even when Stencil `<spl-radio>` / `<spl-radio-button>` inner `<input type="radio">` has empty `name=""` or unique per-radio names!
    qsaDeep('spl-radio-group, .input-row--radiogroup, .cx-select-pills-container, cx-select-pills, .cx-select-pills, .apply-flow-input-radio, [role="radiogroup"]').forEach((grp) => {
      const nativeRads = qsaDeep('input[type="radio"]', grp);
      if (nativeRads.length >= 2) {
        buildGroup(grp, nativeRads);
        return;
      }
      const roleRads = qsaDeep('[role="radio"]', grp);
      if (roleRads.length >= 2) {
        buildGroup(grp, roleRads);
        return;
      }
      const splRads = qsaDeep('spl-radio, spl-radio-button, oc-radio', grp);
      if (splRads.length >= 2) {
        buildGroup(grp, splRads);
      }
    });

    // Pass B: Remaining native `<input type="radio">` groups (grouped by `name` or enclosing fieldset/question)
    const byKey = new Map();
    qsaDeep('input[type="radio"]').forEach((rad) => {
      if (rad.disabled || claimed.has(rad)) return;
      const wrap = closestDeep(
        rad,
        '.input-row, .input-row--radiogroup, .apply-flow-input, spl-radio-group, oc-screening-question, [data-test*="question"], fieldset, .field, .application-question, .ashby-application-form-field-entry, [class*="question"]',
      );
      const key = rad.name ? `name::${rad.name}` : wrap || null;
      if (!key) return;
      if (!byKey.has(key)) byKey.set(key, { wrap, items: [] });
      byKey.get(key).items.push(rad);
    });
    byKey.forEach(({ wrap, items }) => buildGroup(wrap, items));

    return groups;
  }

  async function clickRadioReliable(r) {
    if (!r || r.disabled) return false;
    const splHost = closestDeep(r, 'spl-radio, spl-radio-button, oc-radio');
    const orcRadioBtn =
      typeof isOracleCloudSite === 'function' && isOracleCloudSite() && r.classList?.contains('input-row__hidden-control')
        ? qsDeep('.apply-flow-input-radio__button', closestDeep(r, '.apply-flow-input-radio, label') || r.parentElement)
        : null;
    const lbl = orcRadioBtn || closestDeep(r, 'label, .c-spl-radio, .c-spl-radio-wrapper, .apply-flow-input-radio');
    const visual = splHost || lbl || r;
    try {
      visual.scrollIntoView({ behavior: 'instant', block: 'center' });
    } catch {}

    const fireClick = (target) => {
      if (!target) return;
      try {
        target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true }));
        target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true, cancelable: true }));
      } catch {}
      try {
        target.click();
      } catch {}
    };

    fireClick(r);
    await sleep(90);
    if (!isRadioChecked(r) && lbl && lbl !== r) {
      fireClick(lbl);
      await sleep(90);
    }
    if (!isRadioChecked(r) && splHost && splHost !== r) {
      fireClick(splHost);
      await sleep(90);
    }
    if (!isRadioChecked(r) && r.tagName === 'INPUT') {
      try {
        r.checked = true;
        r.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        r.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      } catch {}
      if (splHost) {
        try {
          splHost.checked = true;
          splHost.dispatchEvent(new CustomEvent('splChange', { bubbles: true, composed: true, detail: r.value ?? true }));
        } catch {}
      }
      await sleep(70);
    }
    if (isRadioChecked(r)) {
      highlightField(visual, '#10b981');
      return true;
    }
    return false;
  }

  function _isNegatedText(txt) {
    return /\b(?:not|no|never|none|neither|do\s+not|don'?t|non-?veteran)\b/i.test(String(txt || ''));
  }

  function _isAffirmativeVeteranOption(txt) {
    const t = String(txt || '').toLowerCase();
    // 1. HARD BLOCK: "I identify as a veteran, just not a protected veteran" STILL claims veteran status!
    if (/\b(?:identify\s+as\s+a\s+veteran|just\s+not\s+a\s+protected\s+veteran|identify\s+as\s+one\s+or\s+more)\b/.test(t)) {
      return true;
    }
    // 2. Explicit non-veteran options (including "No, I am not a veteran or active member [of the armed forces]")
    if (/\b(?:i\s+am\s+not\s+a\s+(?:protected\s+)?veteran|no,?\s+i\s+am\s+not|not\s+a\s+(?:protected\s+)?veteran|non-?veteran|do\s+not\s+identify|not\s+applicable)\b/.test(t)) {
      return false;
    }
    // 3. Any remaining affirmative veteran phrase
    if (/\b(?:i\s+am\s+a\s+(?:protected\s+)?veteran|disabled\s+veteran|recently\s+separated|active\s+duty|armed\s+forces|medal\s+veteran|protected\s+veteran|yes\b)\b/.test(t)) {
      return true;
    }
    return false;
  }

  function _isAffirmativeDisabilityOption(txt) {
    const t = String(txt || '').toLowerCase();
    if (!t) return false;
    // Explicit negative or decline options
    if (
      /\b(?:no,?\s+i\s+do(?:n'?t|\s+not)\s+have\s+a\s+disability|i\s+do(?:n'?t|\s+not)\s+have\s+a\s+disability|not\s+have\s+a\s+disability|no\s+disability|do\s+not\s+want\s+to\s+answer|do\s+not\s+wish\s+to|decline|prefer\s+not)\b/.test(
        t,
      )
    ) {
      return false;
    }
    // Explicit affirmative disability options
    if (/\b(?:yes,?\s+i\s+have\s+a\s+disability|i\s+have\s+a\s+disability|have\s+a\s+history\/record\s+of\s+having\s+a\s+disability|have\s+had\s+one\s+in\s+the\s+past|^yes\b)\b/.test(t)) {
      return true;
    }
    return false;
  }

  function _stripApos(s) {
    return String(s || '').replace(/['’`]/g, '');
  }

  function _isSafeMatch(targetLower, optText) {
    const t = String(optText || '').trim().toLowerCase();
    if (!t) return false;

    // 1. Strict Gender guard (block female / woman / women when picking male / man!)
    if ((targetLower === 'male' || targetLower === 'man') && /\bfemale\b|\bwoman\b|\bwomen\b/.test(t)) return false;
    // 2. Strict Yes/No word-boundary guard (never match "Non-binary" for "No"!)
    if (targetLower === 'no' && !/\bno\b/.test(t)) return false;
    if (targetLower === 'yes' && !/\byes\b/.test(t)) return false;
    // 3. Strict Degree guard + short degree-code word-boundary guard (`MS`, `M.S.`, `MEM`, `BS`, `B.S.`, `B.Tech`)
    if (targetLower.includes('master') && t.includes('bachelor')) return false;
    if (targetLower.includes('bachelor') && t.includes('master')) return false;
    if (/^(?:ms|m\.s\.|mem|m\.e\.m\.|bs|b\.s\.|ba|b\.a\.|ma|m\.a\.|mba|b\.?tech|b\.?e\.|m\.?e\.)$/.test(targetLower)) {
      const normOpt = t.replace(/\./g, '').trim();
      const normTgt = targetLower.replace(/\./g, '');
      const codeRx = new RegExp(`(?:^|[\\s(\\/,-])${normTgt}(?:$|[\\s)\\/,-])`, 'i');
      if (!codeRx.test(normOpt)) return false;
      if (/^m/.test(normTgt) && /\bbachelor|\bbs\b|\bb\.s\./i.test(t)) return false;
      if (/^b/.test(normTgt) && /\bmaster|\bms\b|\bm\.s\./i.test(t)) return false;
    }
    // 3b. Strict Field-of-Study guard:
    // - NEVER match "Engineering Mechanics" (or Mechanical/Civil/Chemical/Electrical/Physics) when searching bare "Engineering"!
    //   Only match exact "Engineering" or "General Engineering"!
    if (targetLower === 'engineering') {
      if (!/^(?:general\s+)?engineering(?:\s*[-–(]\s*general\s*\)?|,?\s*general)?$/i.test(t)) return false;
    }
    if (targetLower === 'engineering management' && /mechanics/i.test(t)) return false;
    // - When falling back to bare "Management", reject unrelated niche managements (Wildlife, Hotel, Sports, etc.)
    if (targetLower === 'management') {
      if (!/^(?:general\s+|business\s+|engineering\s+|technology\s+|operations\s+|project\s+|product\s+)?management(?:\s*[-–(,].*)?$/i.test(t)) {
        return false;
      }
      if (/\b(?:wildlife|hotel|hospitality|sports|forest|property|waste|emergency|fire|health|restaurant|fashion|music|event|golf|turf|aviation|marine|range)\b/i.test(t)) {
        return false;
      }
    }
    // 3c. Strict Race/Ethnicity guard:
    // - NEVER match American Indian / Black / Native Hawaiian / White / Two or More when picking Asian OR "Not Hispanic or Latino"!
    //   (Workday's combined Ethnicity dropdown lists "American Indian or Alaskan Native (Not Hispanic or Latino)" FIRST!)
    const nonAsianRaceRx =
      /\b(?:american\s+indian|alaska(?:n)?\s+native|black|african\s+american|native\s+hawaiian|pacific\s+islander|white\b|caucasian|two\s+or\s+more)\b/i;
    if (targetLower.includes('asian') && (nonAsianRaceRx.test(t) || /\b(?:decline|prefer\s+not|do\s+not\s+wish)\b/i.test(t))) {
      return false;
    }
    if (targetLower.includes('hispanic') && _isNegatedText(targetLower) && nonAsianRaceRx.test(t)) {
      return false;
    }
    // 4. Strict Veteran negation guard (NEVER pick an affirmative veteran option for Nitin!)
    if (targetLower.includes('veteran') && _isNegatedText(targetLower)) {
      if (_isAffirmativeVeteranOption(t)) return false;
      if (!_isNegatedText(t)) return false;
    }
    // 4b. Strict Disability negation guard (NEVER pick "Yes, I have a disability..." for Nitin!)
    if (targetLower.includes('disab') && _isNegatedText(targetLower)) {
      if (_isAffirmativeDisabilityOption(t)) return false;
      if (!_isNegatedText(t)) return false;
    }
    // 5. General negation polarity guard (except "Asian (Not Hispanic or Latino)" where "not" modifies Hispanic)
    const targetNeg = _isNegatedText(targetLower) && !targetLower.includes('asian');
    const optNeg = _isNegatedText(t) && (targetLower.includes('hispanic') || !t.includes('not hispanic'));
    if (targetNeg && !optNeg) return false;
    if (!targetNeg && !targetLower.includes('asian') && optNeg && (targetLower === 'yes' || targetLower.startsWith('yes'))) return false;
    return true;
  }

  function _matchOptionElement(opts, candidates) {
    const list = Array.isArray(candidates) ? candidates : [candidates];
    const readTxt = (o) =>
      (typeof getOptionText === 'function' ? getOptionText(o) : String(o?.innerText || o?.text || '').trim()).toLowerCase();
    for (const rawTarget of list) {
      const targetLower = String(rawTarget || '').toLowerCase().trim();
      if (!targetLower) continue;
      const targetNoApos = _stripApos(targetLower);
      const safeOpts = opts.filter((o) => _isSafeMatch(targetLower, readTxt(o)));
      if (!safeOpts.length) continue;

      const isUS = /\bunited states\b/.test(targetLower);
      if (isUS) {
        const usMatch = safeOpts.find((o) => {
          const t = readTxt(o);
          return /\bunited states\b/.test(t) && !t.includes('minor') && !t.includes('virgin') && !t.includes('outlying');
        });
        if (usMatch) return usMatch;
      }
      // Special high-precision Veteran negative matcher (prefers "I am not a veteran" / "No, I am not a veteran..." over "not a protected veteran"!)
      if (targetLower.includes('veteran') && _isNegatedText(targetLower)) {
        const notVetExact = safeOpts.find((o) => {
          const t = readTxt(o);
          return /\b(?:no,?\s+i\s+am\s+not\s+a\s+veteran|i\s+am\s+not\s+a\s+veteran|not\s+a\s+veteran|non-?veteran)\b/.test(t) && !t.includes('protected');
        });
        if (notVetExact) return notVetExact;
        const vetNo = safeOpts.find((o) => {
          const t = readTxt(o);
          return (
            /\b(?:i\s+am\s+not\s+a\s+protected\s+veteran|not\s+a\s+protected\s+veteran|no,?\s+i\s+am\s+not)\b/.test(t) &&
            !t.includes('wish to answer') &&
            !t.includes('wish to self') &&
            !t.includes('decline')
          );
        });
        if (vetNo) return vetNo;
      }
      // Special high-precision Disability negative matcher (handles both "do not" and "don't" OFCCP CC-305 wordings; prefers explicit No over Decline!)
      if (targetLower.includes('disab') && _isNegatedText(targetLower)) {
        const disabNo = safeOpts.find((o) => {
          const t = readTxt(o);
          return (
            /\b(?:no,?\s+i\s+do(?:n'?t|\s+not)\s+have\s+a\s+disability|i\s+do(?:n'?t|\s+not)\s+have\s+a\s+disability|no\s+disability)\b/.test(t) &&
            !t.includes('want to answer') &&
            !t.includes('wish to answer') &&
            !t.includes('decline')
          );
        });
        if (disabNo) return disabNo;
      }
      // 1. Exact match (with apostrophe-insensitive fallback so "Master's Degree" == "Masters Degree"!)
      let m = safeOpts.find((o) => readTxt(o) === targetLower);
      if (m) return m;
      m = safeOpts.find((o) => _stripApos(readTxt(o)) === targetNoApos);
      if (m) return m;
      // 2. Starts-with match
      m = safeOpts.find((o) => _stripApos(readTxt(o)).startsWith(targetNoApos));
      if (m) return m;
      // 3. Contains match (avoid matching "East Asian" when plain "Asian" is requested if "South Asian" exists!)
      if (targetNoApos === 'asian') {
        const southAsian = safeOpts.find((o) => readTxt(o).includes('south asian'));
        if (southAsian) return southAsian;
      }
      m = safeOpts.find((o) => _stripApos(readTxt(o)).includes(targetNoApos));
      if (m) return m;
      // 4. Token overlap for multi-word terms like "Business Administration" / "Raleigh, North Carolina"
      const expandedTarget = targetNoApos.replace(/\bnc\b/g, 'north carolina').replace(/\busa\b/g, 'united states');
      const tokens = expandedTarget.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !['the', 'and', 'for', 'not'].includes(w));
      if (tokens.length >= 2) {
        m = safeOpts.find((o) => {
          const t = _stripApos(readTxt(o));
          return tokens.every((w) => t.includes(w));
        });
        if (m) return m;
      }
    }
    return null;
  }

  async function selectListboxButtonOption(btn, candidates) {
    try {
      btn.scrollIntoView({ behavior: 'instant', block: 'center' });
    } catch {}
    btn.focus();
    const isSplSelect = btn.classList?.contains('c-spl-select-field');
    if (isSplSelect) {
      btn.click();
    } else {
      btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      btn.click();
    }

    const readListboxOpts = () => {
      const ctrlId = btn.getAttribute('aria-controls');
      const scopedLb = ctrlId ? getByIdDeep(ctrlId, btn) : null;
      const scope = scopedLb && isVisible(scopedLb) ? scopedLb : closestDeep(btn, 'spl-select, spl-dropdown') || document;
      return qsaDeep(
        'ul[role="listbox"] li, [role="listbox"] [role="option"], .c-spl-dropdown-item[role="option"], [data-automation-id="promptOption"], [role="option"]',
        scope,
      ).filter((o) => {
        if (!isVisible(o) || closestDeep(o, '#toby-ext-banner')) return false;
        const t = getOptionText(o).toLowerCase();
        return t && !/^select(?:\.{3}|\s+one)?$|^no\s+items|^loading/.test(t);
      });
    };

    let opts = [];
    for (let i = 0; i < 6; i++) {
      await sleep(160);
      opts = readListboxOpts();
      if (opts.length > 0) break;
    }

    const chosen = _matchOptionElement(opts, candidates);
    if (chosen) {
      chosen.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true }));
      chosen.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true, cancelable: true }));
      chosen.click();
      highlightField(btn, '#10b981');
      await sleep(200);
      return true;
    }

    // Close menu cleanly if nothing matched
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    await sleep(120);
    return false;
  }

  async function selectWorkdayPromptOption(inputEl, candidateQueries) {
    const queries = (Array.isArray(candidateQueries) ? candidateQueries : [candidateQueries]).filter(Boolean);
    if (!queries.length) return false;
    const container = inputEl.closest('[data-automation-id="multiSelectContainer"], [data-automation-id*="prompt"]') || inputEl.parentElement;

    const readPromptOpts = () =>
      Array.from(
        document.querySelectorAll(
          '[data-automation-id="promptOption"], [data-automation-id="promptLeafNode"], [role="option"], [data-automation-id="menuItem"]',
        ),
      ).filter((o) => {
        if (!isVisible(o) || o.closest('#toby-ext-banner') || o.closest('.iti__country-list')) return false;
        const t = (o.innerText || '').trim().toLowerCase();
        return t && !/^no\s+items|^no\s+results|^loading|^search\b|^clear\b/.test(t);
      });

    const hasNoItemsMsg = () =>
      Array.from(document.querySelectorAll('[data-automation-id="promptSearchNoResults"], [role="status"], div, span')).some(
        (n) => isVisible(n) && /^no\s+items\.?$|^no\s+results/i.test((n.innerText || '').trim()),
      );

    try {
      inputEl.scrollIntoView({ behavior: 'instant', block: 'center' });
    } catch {}

    for (const q of queries) {
      if (container) {
        container.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        container.click();
      }
      inputEl.focus();
      setVal(inputEl, q);
      // Workday prompt widgets fetch search results when Enter is pressed!
      ['keydown', 'keypress', 'keyup'].forEach((evType) => {
        inputEl.dispatchEvent(
          new KeyboardEvent(evType, {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true,
          }),
        );
      });

      let opts = [];
      for (let waitStep = 0; waitStep < 9; waitStep++) {
        await sleep(170);
        opts = readPromptOpts();
        if (opts.length > 0) break;
        if (waitStep >= 3 && hasNoItemsMsg()) break;
      }

      if (opts.length > 0) {
        const chosen = _matchOptionElement(opts, [q]);
        if (!chosen) {
          setVal(inputEl, '');
          await sleep(140);
          continue;
        }
        const clickTarget =
          chosen.querySelector('[data-automation-id="checkboxPanel"], [data-automation-id="radioBtn"], input[type="checkbox"], input[type="radio"]') ||
          chosen;
        clickTarget.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        clickTarget.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
        clickTarget.click();
        await sleep(260);
        const pickedChip = container?.querySelector('[data-automation-id="selectedItem"], [data-automation-id="selectedItemList"] li');
        if (pickedChip || (inputEl.value || '').trim().toLowerCase() !== q.toLowerCase()) {
          highlightField(container || inputEl, '#10b981');
          // Close popup smoothly so next field isn't occluded
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
          await sleep(140);
          return true;
        }
        // Even if Workday selected it inline without chip, click chosen row itself once more if still open
        if (isVisible(chosen)) {
          chosen.click();
          await sleep(220);
        }
        if (container?.querySelector('[data-automation-id="selectedItem"]')) {
          highlightField(container, '#10b981');
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
          await sleep(140);
          return true;
        }
      }

      // Clear before trying next fallback query
      setVal(inputEl, '');
      await sleep(140);
    }

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    inputEl.blur();
    await sleep(100);
    return false;
  }

  /**
   * Auto-Delete Bogus Project Work Experience Cards on Workday Screen 2 (`My Experience`):
   * Workday's resume parser sometimes parses Portfolio Projects / Case Studies as `Work Experience 5` and `Work Experience 6`.
   * Removes any Work Experience card whose Title/Company matches Nitin's known projects (or any non-blank WE 5+ card that is NOT one
   * of Nitin's 4 real employers: NC State Carmichael, Amdocs, ECBEE, Dreams Clues), deleting bottom-up so indices never shift!
   */
  async function removeWorkdayProjectExperienceBlocks() {
    if (!isWorkdaySite()) return 0;
    const REAL_EMP_RX = /\b(?:nc\s*state|north\s*carolina\s*state|carmichael|amdocs|ecbee|dreams?\s*clues)\b/i;
    const KNOWN_PROJECT_RX =
      /\b(?:fitseal|snorkel|inside\s+alex|admissions\s+simulator|strategy\s+studio|college\s+application\s+assistant|math\s+performance|educator\s+triage|chatgpt\s+business|missing\s+middle|caterpillar|throughput-as-a-service|\btaas\b|nvidia\s+rubin|control\s+over\s+scale|clinical\s+nlp|medical\s+note|de-?identification|neurological\s+biometrics|\beeg\b|cognitive\s+state|cybertruck|nexaflow|cascade\s+interceptor|james\s+webb|\bjwst\b|presentsir|alumni\s+networking|case\s+stud(?:y|ies)|portfolio|selected\s+projects|academic\s+project|personal\s+project|capstone)\b/i;

    const expRoot =
      document.querySelector('[data-automation-id="workExperienceSection"]') || document;
    let cards = Array.from(expRoot.querySelectorAll('[data-automation-id^="workExperience-"]')).filter((c) =>
      /^workExperience-\d+$/i.test(c.getAttribute('data-automation-id') || ''),
    );
    if (!cards.length) {
      // Fallback: find Work Experience headings ("Work Experience 1..8") and walk to their panel container
      const heads = Array.from(expRoot.querySelectorAll('h3, h4, h5, legend')).filter((h) =>
        /^work\s+experience\s+\d+$/i.test((h.innerText || '').trim()),
      );
      cards = heads
        .map((h) => h.closest('[role="group"], fieldset, section, div'))
        .filter(Boolean);
    }
    if (!cards.length) return 0;

    const toDelete = [];
    cards.forEach((card, idx) => {
      const aid = card.getAttribute('data-automation-id') || '';
      const numMatch =
        aid.match(/workExperience-(\d+)/i) ||
        (card.querySelector('h3, h4, h5, legend')?.innerText || '').match(/work\s+experience\s+(\d+)/i);
      const cardNum = numMatch ? Number(numMatch[1]) : idx + 1;

      const titleVal = (
        card.querySelector('input[data-automation-id="jobTitle"], input[id*="jobTitle" i], input[name*="jobTitle" i]')?.value || ''
      ).trim();
      const companyVal = (
        card.querySelector('input[data-automation-id="company"], input[id*="company" i], input[name*="company" i]')?.value || ''
      ).trim();
      const descVal = (card.querySelector('textarea')?.value || '').trim();
      const combined = `${titleVal} ${companyVal} ${descVal.slice(0, 260)}`.trim();
      if (!combined) return; // Never delete a blank card the user manually added

      const isKnownProject = KNOWN_PROJECT_RX.test(combined);
      const isCoreRealJob = /\b(?:carmichael|program\s+manager\s+assistant|amdocs|ecbee|dreams?\s*clues)\b/i.test(`${companyVal} ${titleVal}`);
      if (isKnownProject && !isCoreRealJob) {
        toDelete.push({ card, cardNum });
        return;
      }

      const isRealEmployer = REAL_EMP_RX.test(`${companyVal} ${titleVal}`);
      if (isRealEmployer) return;

      const isExtraBogusCard = cardNum >= 5;
      if (isExtraBogusCard) {
        toDelete.push({ card, cardNum });
      }
    });

    if (!toDelete.length) return 0;
    // Delete from LAST to FIRST (e.g. Work Experience 6 -> Work Experience 5) so React array re-indexing never shifts earlier cards!
    toDelete.sort((a, b) => b.cardNum - a.cardNum);
    let removed = 0;
    for (const item of toDelete) {
      const delBtn =
        item.card.querySelector('button[data-automation-id="panel-set-delete-button"]') ||
        Array.from(item.card.querySelectorAll('button')).find(
          (b) =>
            isVisible(b) &&
            (/^delete$/i.test((b.innerText || '').trim()) || /delete\s+work\s+experience/i.test(b.getAttribute('aria-label') || '')),
        );
      if (delBtn && !delBtn.disabled) {
        try {
          delBtn.scrollIntoView({ behavior: 'instant', block: 'center' });
        } catch {}
        delBtn.click();
        removed += 1;
        await sleep(260);
      }
    }
    return removed;
  }

  /**
   * Universal "+ Add Website" / Portfolio Filler (Workday `websiteSection`, Oracle Cloud Links, SmartRecruiters, Ashby, etc.):
   * If a page has a Websites/Portfolio/Links section with a `+` / `Add` / `Add Website` button and `nitinjv.me` is not yet entered,
   * clicks `+ Add` ONCE, waits cleanly for the new URL input (and optional Type dropdown) to mount, and fills `https://nitinjv.me/`!
   */
  async function addAndFillPortfolioWebsite() {
    let filled = 0;
    const WEBSITE_SEC_RX = /\b(?:websites?|web\s*links?|portfolio|personal\s+links?|external\s+links?|other\s+links?|social\s+(?:links|profiles))\b/i;
    const EXCLUDE_SEC_RX =
      /\b(?:experience|education|school|language|certif|license|skill|resume|cover\s*letter|attachment|document|file|phone|address|reference|publication|award|patent)\b/i;

    const hasPortfolioAlready = (scope) =>
      qsaDeep('input[type="text"], input[type="url"], input:not([type])', scope).some((inp) =>
        /nitinjv\.me/i.test(inp.value || ''),
      );

    const findEmptyWebsiteInput = (scope) =>
      qsaDeep('input[type="text"], input[type="url"], input:not([type])', scope).find((inp) => {
        if (inp.disabled || inp.readOnly || !isVisible(inp) || (inp.value || '').trim()) return false;
        if ((inp.getAttribute('role') || '').toLowerCase() === 'combobox' || inp.classList?.contains('cx-select-input')) return false;
        const h = `${inp.id} ${inp.name} ${inp.getAttribute('data-automation-id') || ''} ${getRichLabel(inp)}`.toLowerCase();
        if (/linkedin|github|twitter|\bx\b|facebook|instagram|tiktok/.test(h)) return false;
        return /website|\burl\b|portfolio|\blink\b|web\s*address/.test(h) || inp.type === 'url' || scope.getAttribute?.('data-automation-id') === 'websiteSection';
      }) || null;

    const fillWebsiteTypeDropdown = async (scope) => {
      const typeSels = qsaDeep('select', scope).filter((s) => !s.disabled && isVisible(s));
      for (const sel of typeSels) {
        const curTxt = (sel.options[sel.selectedIndex]?.text || '').trim().toLowerCase();
        if (sel.value && curTxt && !/^select|^choose|^--|^please/.test(curTxt)) continue;
        const lbl = `${sel.id} ${sel.name} ${getRichLabel(sel)}`.toLowerCase();
        if (/type|category|website|link|label/.test(lbl)) {
          const chosen = _matchOptionElement(Array.from(sel.options || []), ['Portfolio', 'Personal Website', 'Personal', 'Website', 'Other']);
          if (chosen) {
            sel.value = chosen.value;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            highlightField(sel, '#10b981');
            filled += 1;
            return;
          }
        }
      }
      const typeBtns = qsaDeep('button[aria-haspopup="listbox"], button.c-spl-select-field', scope).filter(
        (b) => !b.disabled && isVisible(b) && /^$|^select(?:\.{3}|\s+one)?$|^choose/i.test((b.innerText || '').trim()),
      );
      for (const btn of typeBtns) {
        if (/type|category|website|link|label/i.test(getRichLabel(btn))) {
          if (await selectListboxButtonOption(btn, ['Portfolio', 'Personal Website', 'Personal', 'Website', 'Other'])) {
            filled += 1;
            return;
          }
        }
      }
      const typeCbs = qsaDeep('input[role="combobox"], input.cx-select-input', scope).filter(
        (cb) => !cb.disabled && isComboboxVisible(cb) && !hasComboboxValue(cb),
      );
      for (const cb of typeCbs) {
        if (/type|category|website|link|label/i.test(getRichLabel(cb))) {
          if (await selectComboboxOption(cb, ['Portfolio', 'Personal Website', 'Personal', 'Website', 'Other'], { openFirst: true })) {
            filled += 1;
            return;
          }
        }
      }
    };

    const fillOneWebsiteScope = async (scope, addBtn = null) => {
      if (!scope || hasPortfolioAlready(scope)) return false;
      let inp = findEmptyWebsiteInput(scope);
      if (!inp && addBtn && !addBtn.disabled && scope.dataset?.tobyWebsiteAdded !== '1') {
        if (scope.dataset) scope.dataset.tobyWebsiteAdded = '1';
        try {
          addBtn.scrollIntoView({ behavior: 'instant', block: 'center' });
        } catch {}
        addBtn.click();
        await sleep(450);
        inp = findEmptyWebsiteInput(scope);
      }
      if (inp) {
        if (closestDeep(inp, 'spl-input')) {
          setSrVal(inp, P.portfolio);
        } else {
          setVal(inp, P.portfolio);
          inp.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
        }
        highlightField(inp, '#10b981');
        filled += 1;
        await fillWebsiteTypeDropdown(scope);
        return true;
      }
      return false;
    };

    // 1. Workday explicit `[data-automation-id="websiteSection"]` (e.g. My Experience -> Websites -> `+ Add`)
    const wdWebSec = document.querySelector('[data-automation-id="websiteSection"]');
    if (wdWebSec && isVisible(wdWebSec)) {
      const wdAddBtn =
        wdWebSec.querySelector('button[data-automation-id="add-button"], button[data-automation-id="Add"]') ||
        Array.from(wdWebSec.querySelectorAll('button')).find(
          (b) => isVisible(b) && /^(?:\+\s*)?add(?:\s+(?:another|website|a\s+website))?$/i.test((b.innerText || b.getAttribute('aria-label') || '').trim()),
        );
      if (await fillOneWebsiteScope(wdWebSec, wdAddBtn)) return filled;
    }

    // 2. Universal ATS: explicit "Add Website" / "Add Link" / "Add Portfolio" button OR `+` / `Add` button inside a Websites section
    const seenScopes = new Set(wdWebSec ? [wdWebSec] : []);
    const allBtns = qsaDeep('button, a[role="button"]').filter((b) => !b.disabled && isVisible(b) && !closestDeep(b, '#toby-ext-banner'));
    for (const btn of allBtns) {
      const btnText = (btn.innerText || '').replace(/\s+/g, ' ').trim();
      const btnAria = (btn.getAttribute('aria-label') || btn.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
      const btnCombined = `${btnText} ${btnAria}`.trim();
      const isExplicitWebAdd =
        /^(?:\+\s*)?add\s+(?:a\s+|another\s+)?(?:website|web\s*link|portfolio|personal\s+link|link|url)\b/i.test(btnText) ||
        /\badd\s+(?:a\s+|another\s+)?(?:website|web\s*link|portfolio|personal\s+link)\b/i.test(btnAria);
      const isGenericPlusAdd =
        /^(?:\+|(?:\+\s*)?add(?:\s+another)?)$/i.test(btnText) ||
        btn.getAttribute('data-automation-id') === 'add-button' ||
        /^(?:add|add another|\+)$/i.test(btnAria);
      if (!isExplicitWebAdd && !isGenericPlusAdd) continue;

      let scope = null;
      if (isExplicitWebAdd) {
        scope =
          closestDeep(btn, '[data-automation-id*="website" i], .apply-flow-block, .apply-flow-section, section, fieldset, [class*="website" i], [class*="links" i]') ||
          btn.parentElement;
      } else {
        // Walk up strictly to the tightest section whose own heading is Websites / Portfolio / Links (and NOT Experience/Education/etc.!)
        let cur = getParentDeep(btn);
        for (let d = 0; cur && d < 6; d++) {
          const headings = Array.from(
            cur.querySelectorAll(':scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > legend, :scope > .section-header, :scope > .apply-flow-block__title, :scope > .apply-flow-block__header, :scope > [data-automation-id*="Header"], :scope > div > h2, :scope > div > h3, :scope > div > h4'),
          )
            .map((h) => (h.innerText || '').replace(/\s+/g, ' ').trim())
            .filter(Boolean);
          if (headings.length > 0) {
            const hJoined = headings.join(' ');
            if (WEBSITE_SEC_RX.test(hJoined) && !EXCLUDE_SEC_RX.test(hJoined)) {
              scope = cur;
            }
            break;
          }
          cur = getParentDeep(cur);
        }
      }
      if (!scope || seenScopes.has(scope)) continue;
      seenScopes.add(scope);
      if (await fillOneWebsiteScope(scope, btn)) break;
    }

    return filled;
  }

  /**
   * Dedicated Workday Step 1 (My Information), Step 2 (Websites/LinkedIn) & Disclosures Local Filler ($0!):
   * Handles Workday `data-automation-id` selectors deterministically so Steps 1, 2, 4, and 5 auto-fill in ~1s with 0 AI calls.
   */
  async function fillWorkdayStandardFields() {
    if (!isWorkdaySite()) return 0;
    let filled = 0;

    // Clean up bogus Work Experience 5 / 6 cards parsed from Resume Projects BEFORE filling remaining fields!
    filled += await removeWorkdayProjectExperienceBlocks();

    const fillWdText = (selector, val) => {
      const el = document.querySelector(selector);
      if (!el || el.disabled || el.readOnly || !isVisible(el) || (el.value || '').trim()) return false;
      setVal(el, val);
      el.dispatchEvent(new Event('blur', { bubbles: true }));
      highlightField(el, '#10b981');
      filled += 1;
      return true;
    };

    // Step 1: My Information
    fillWdText('input[data-automation-id="legalNameSection_firstName"]', P.first);
    fillWdText('input[data-automation-id="legalNameSection_lastName"]', P.last);
    fillWdText('input[data-automation-id="addressSection_addressLine1"], input[id="address--addressLine1"], input[name="addressLine1"]', P.address1);
    fillWdText('input[data-automation-id="addressSection_addressLine2"], input[id="address--addressLine2"], input[name="addressLine2"]', P.address2);
    fillWdText('input[data-automation-id="addressSection_city"], input[id="address--city"], input[name="city"]', P.city);
    // Repair Postal Code if an older fill mistakenly put street address ("1511 Graduate Ln") into Postal Code!
    const wdZipEl = document.querySelector(
      'input[data-automation-id="addressSection_postalCode"], input[id="address--postalCode"], input[name="postalCode"]',
    );
    if (wdZipEl && !wdZipEl.disabled && !wdZipEl.readOnly && isVisible(wdZipEl)) {
      const curZip = (wdZipEl.value || '').trim();
      if (!curZip || /graduate|1511|apt|raleigh/i.test(curZip)) {
        setVal(wdZipEl, P.zip);
        wdZipEl.dispatchEvent(new Event('blur', { bubbles: true }));
        highlightField(wdZipEl, '#10b981');
        filled += 1;
      }
    }
    fillWdText('input[data-automation-id="phone-number"]', P.phoneLocal);

    const stateBtn = document.querySelector('button[data-automation-id="addressSection_countryRegion"], button[id="address--countryRegion"]');
    if (stateBtn && !stateBtn.disabled && isVisible(stateBtn)) {
      const t = (stateBtn.innerText || '').trim();
      if (!t || /^select(\s+one)?$/i.test(t)) {
        if (await selectListboxButtonOption(stateBtn, ['North Carolina', 'NC'])) {
          filled += 1;
          await sleep(250);
        }
      }
    }

    // County -> Wake (handles text input, listbox dropdown button, OR Workday prompt searchBox!)
    const filledCountyText = fillWdText(
      'input[data-automation-id="addressSection_county"], input[data-automation-id*="county" i]:not([role="combobox"]), input[id="address--county"], input[name="county"]',
      P.county,
    );
    if (!filledCountyText) {
      const countyBtn = Array.from(
        document.querySelectorAll(
          'button[data-automation-id*="county" i], button[data-automation-id*="Subdivision" i], button[aria-haspopup="listbox"]',
        ),
      ).find((b) => {
        if (b.disabled || !isVisible(b)) return false;
        const lbl = `${b.getAttribute('data-automation-id') || ''} ${getRichLabel(b)}`.toLowerCase();
        const t = (b.innerText || '').trim();
        return /\bcounty\b|subdivision/.test(lbl) && !/\bcountry\b/.test(lbl) && (!t || /^select(\s+one)?$/i.test(t));
      });
      if (countyBtn) {
        if (await selectListboxButtonOption(countyBtn, ['Wake', 'Wake County'])) filled += 1;
      } else {
        const countyPrompt = Array.from(document.querySelectorAll('input[data-automation-id="searchBox"]')).find(
          (inp) => isVisible(inp) && /\bcounty\b/i.test(getRichLabel(inp)) && !/\bcountry\b/i.test(getRichLabel(inp)),
        );
        if (countyPrompt) {
          const pCont = countyPrompt.closest('[data-automation-id="multiSelectContainer"], [data-automation-id*="prompt"]');
          if (!pCont?.querySelector('[data-automation-id="selectedItem"], [data-automation-id="selectedItemList"] li')) {
            if (await selectWorkdayPromptOption(countyPrompt, ['Wake', 'Wake County'])) filled += 1;
          }
        }
      }
    }

    const phoneTypeBtn = document.querySelector('button[data-automation-id="phone-device-type"]');
    if (phoneTypeBtn && !phoneTypeBtn.disabled && isVisible(phoneTypeBtn)) {
      const t = (phoneTypeBtn.innerText || '').trim();
      if (!t || /^select(\s+one)?$/i.test(t)) {
        if (await selectListboxButtonOption(phoneTypeBtn, ['Mobile', 'Cell', 'Personal Mobile'])) filled += 1;
      }
    }

    // Previous Worker radio -> No
    const prevWrap = document.querySelector('[data-automation-id="previousWorker"]');
    if (prevWrap && isVisible(prevWrap)) {
      const rads = Array.from(prevWrap.querySelectorAll('input[type="radio"]'));
      if (rads.length > 0 && !rads.some((r) => r.checked)) {
        const noRad = rads.find((r) => /^no$/i.test((r.closest('label')?.innerText || r.value || '').trim()));
        if (noRad) {
          noRad.click();
          highlightField(noRad.closest('label') || noRad, '#10b981');
          filled += 1;
        }
      }
    }

    // How Did You Hear About Us? prompt searchBox or listbox
    const srcScope = document.querySelector('[data-automation-id="sourceSection"], [data-automation-id="sourceDropdown"]');
    if (srcScope && isVisible(srcScope)) {
      const hasPicked = Boolean(srcScope.querySelector('[data-automation-id="selectedItem"], [data-automation-id="selectedItemList"] li'));
      if (!hasPicked) {
        const srcPrompt = srcScope.querySelector('input[data-automation-id="searchBox"]');
        if (srcPrompt && isVisible(srcPrompt)) {
          if (await selectWorkdayPromptOption(srcPrompt, ['LinkedIn', 'Careers', 'Company Website', 'Job Board', 'Other'])) {
            filled += 1;
          }
        } else {
          const srcBtn = srcScope.querySelector('button[aria-haspopup="listbox"]');
          if (srcBtn && isVisible(srcBtn) && /^$|^select/i.test((srcBtn.innerText || '').trim())) {
            if (await selectListboxButtonOption(srcBtn, ['LinkedIn', 'Careers Page', 'Company Website', 'Job Board', 'Other'])) {
              filled += 1;
            }
          }
        }
      }
    }

    // Step 2: My Experience — LinkedIn & Portfolio website fields (clicks "+ Add" in Websites section if needed!)
    fillWdText('input[data-automation-id="linkedinQuestion"], input[data-automation-id*="linkedin" i]', P.linkedin);
    filled += await addAndFillPortfolioWebsite();

    // Voluntary Disclosures / Terms Agreement Checkbox
    const agreeChk = document.querySelector('input[type="checkbox"][data-automation-id="agreementCheckbox"]');
    if (agreeChk && !agreeChk.disabled && !agreeChk.checked) {
      if (await clickCheckboxReliable(agreeChk)) filled += 1;
    }

    return filled;
  }

  /**
   * Dedicated Workday Education Block Filler:
   * - NCSU -> Degree: Master's, Field of Study: Engineering Management (fallback: Business Administration / Management), GPA: 3.9, From: 2025, To: 2027 (fixes Workday parser bug where To=2025!)
   * - VIT  -> Degree: Bachelor's, Field of Study: Computer Engineering (fallback: Computer Science), GPA: 3.4, From: 2019, To: 2023
   */
  async function fillWorkdayEducationBlocks() {
    let filled = 0;
    const schoolInputs = Array.from(document.querySelectorAll('input[type="text"], input:not([type])')).filter((inp) => {
      if (!isVisible(inp) || inp.disabled) return false;
      const lbl = getRichLabel(inp).toLowerCase();
      return /school|university/.test(lbl) && (inp.value || '').trim().length > 0;
    });

    for (const schoolInp of schoolInputs) {
      const schoolVal = (schoolInp.value || '').trim().toLowerCase();
      const isNcsu = /north\s*carolina\s*state|ncsu|nc\s*state/.test(schoolVal);
      const isVit = /vellore|\bvit\b/.test(schoolVal);
      if (!isNcsu && !isVit) continue;

      // Walk up to the tightest container holding THIS school's Degree + Field of Study (and NOT a second school!)
      let block = schoolInp.parentElement;
      for (let d = 0; block && d < 9; d++) {
        const innerSchools = Array.from(block.querySelectorAll('input[type="text"], input:not([type])')).filter(
          (x) => isVisible(x) && /school|university/i.test(getRichLabel(x)),
        );
        if (innerSchools.length > 1) {
          block = block.firstElementChild ? schoolInp.parentElement : block;
          break;
        }
        const hasDeg = block.querySelector(
          'button[aria-haspopup="listbox"], select, [data-automation-id*="degree"], [data-automation-id*="field-of-study"], [data-automation-id*="fieldOfStudy"], [data-automation-id="searchBox"]',
        );
        if (hasDeg && innerSchools.length === 1) {
          // Climb one more if sibling dates/GPA are at parent level and still only 1 school
          const parent = block.parentElement;
          if (parent) {
            const parentSchools = Array.from(parent.querySelectorAll('input[type="text"], input:not([type])')).filter(
              (x) => isVisible(x) && /school|university/i.test(getRichLabel(x)),
            );
            if (parentSchools.length === 1) block = parent;
          }
          break;
        }
        block = block.parentElement;
      }
      if (!block) continue;

      const degreeCandidates = isNcsu
        ? ["Master's", "Master's Degree", 'Master of Engineering Management', 'MEM', 'Master of Engineering', 'Master of Science', 'MS', 'M.S.', 'Master', 'Graduate']
        : ["Bachelor's", "Bachelor's Degree", 'Bachelor of Technology', 'B.Tech', 'Bachelor of Engineering', 'Bachelor of Science', 'BS', 'B.S.', 'Bachelor', 'Undergraduate'];

      // Stick STRICTLY to Nitin's given Field of Study priority (NEVER Engineering Mechanics or unrelated engineering sub-fields!)
      const fieldCandidates = isNcsu
        ? ['Engineering Management', 'Engineering', 'Business Administration', 'Business Management', 'Business Admin', 'Management']
        : ['Computer Engineering', 'Computer Science and Engineering', 'Computer Science'];

      // 1. Degree* dropdown (Workday listbox button OR native select)
      const degBtn = Array.from(
        block.querySelectorAll('button[aria-haspopup="listbox"], button[data-automation-id="degree"], button[data-automation-id*="dropdown"]'),
      ).find((b) => {
        if (!isVisible(b) || b.disabled) return false;
        const lbl = getRichLabel(b).toLowerCase();
        const txt = (b.innerText || '').trim();
        return /degree/.test(lbl) && (!txt || /^select(\s+one)?$|^choose/i.test(txt));
      });
      if (degBtn) {
        if (await selectListboxButtonOption(degBtn, degreeCandidates)) filled += 1;
      } else {
        const degSel = Array.from(block.querySelectorAll('select')).find((s) => isVisible(s) && /degree/i.test(getRichLabel(s)));
        if (degSel) {
          const chosen = _matchOptionElement(Array.from(degSel.options || []), degreeCandidates);
          if (chosen && degSel.value !== chosen.value) {
            degSel.value = chosen.value;
            degSel.dispatchEvent(new Event('change', { bubbles: true }));
            highlightField(degSel, '#10b981');
            filled += 1;
          }
        }
      }

      // 2. Field of Study (Workday prompt searchBox OR combobox OR plain text)
      const fosInputs = Array.from(block.querySelectorAll('input')).filter((inp) => {
        if (!isVisible(inp) || inp.disabled || inp.type === 'hidden') return false;
        const lbl = getRichLabel(inp).toLowerCase();
        return /field\s*of\s*study|major|discipline/.test(lbl) || inp.getAttribute('data-automation-id') === 'searchBox';
      });
      for (const fosInp of fosInputs) {
        const pCont = fosInp.closest('[data-automation-id="multiSelectContainer"], [data-automation-id*="prompt"]');
        const existingPill = pCont?.querySelector('[data-automation-id="selectedItem"], [data-automation-id="selectedItemList"] li');
        if (existingPill) {
          // Repair if Workday or an older run mistakenly selected "Engineering Mechanics" for NCSU!
          if (isNcsu && /engineering\s+mechanics/i.test(existingPill.innerText || '')) {
            const rmBtn = existingPill.querySelector('button, [data-automation-id*="delete"], [data-automation-id*="remove"]');
            if (rmBtn) {
              rmBtn.click();
              await sleep(220);
            }
          } else {
            continue;
          }
        }
        if (pCont || fosInp.getAttribute('data-automation-id') === 'searchBox') {
          if (await selectWorkdayPromptOption(fosInp, fieldCandidates)) filled += 1;
        } else if ((fosInp.getAttribute('role') || '').toLowerCase() === 'combobox') {
          for (const q of fieldCandidates) {
            if (await selectComboboxOption(fosInp, q, q)) {
              filled += 1;
              break;
            }
          }
        } else if (!(fosInp.value || '').trim()) {
          setVal(fosInp, fieldCandidates[0]);
          fosInp.dispatchEvent(new Event('blur', { bubbles: true }));
          highlightField(fosInp, '#10b981');
          filled += 1;
        }
      }

      // 3. Fix NCSU "To (Actual or Expected)" if Workday mis-parsed 2025 instead of 2027 (or left blank)!
      const yearInputs = Array.from(block.querySelectorAll('input')).filter(
        (inp) => isVisible(inp) && !inp.disabled && inp.type !== 'hidden',
      );
      for (const yi of yearInputs) {
        const lbl = getRichLabel(yi).toLowerCase();
        const cur = (yi.value || '').trim();
        if (isNcsu && /\bto\b|expected|end\s*date|graduation/.test(lbl) && (!cur || cur === '2025')) {
          setVal(yi, '2027');
          yi.dispatchEvent(new Event('blur', { bubbles: true }));
          highlightField(yi, '#10b981');
          filled += 1;
        } else if (isNcsu && /\bgpa\b|overall\s*result/.test(lbl) && !cur) {
          setVal(yi, '3.9');
          yi.dispatchEvent(new Event('blur', { bubbles: true }));
          highlightField(yi, '#10b981');
          filled += 1;
        } else if (isVit && /\bto\b|expected|end\s*date|graduation/.test(lbl) && !cur) {
          setVal(yi, '2023');
          yi.dispatchEvent(new Event('blur', { bubbles: true }));
          highlightField(yi, '#10b981');
          filled += 1;
        } else if (isVit && /\bgpa\b|overall\s*result/.test(lbl) && !cur) {
          setVal(yi, '3.4');
          yi.dispatchEvent(new Event('blur', { bubbles: true }));
          highlightField(yi, '#10b981');
          filled += 1;
        }
      }
    }
    return filled;
  }

  /**
   * Dedicated Voluntary Disclosures & Self-Identify Handler (Workday + Universal ATS):
   * - Veteran Status: STRICTLY "I am not a protected veteran" / "Not a veteran" (NEVER affirmative veteran!)
   * - Race / Ethnicity: Checks the "Asian" checkbox (handles hidden Workday checkboxes!) or selects "Asian" in dropdown
   * - Hispanic / Latino: "No"
   * - Gender: "Male"
   * - Disability Self-ID: "No, I do not have a disability"
   */
  async function fillWorkdayVoluntarySelfId() {
    let filled = 0;

    // 1. Checkboxes: Race/Ethnicity (ONLY "Asian", NEVER Hispanic or other races!) & Disability ("No, I do not have a disability") & Veteran ("not a veteran")
    const allVisCheckboxes = qsaDeep('input[type=checkbox]').filter(
      (chk) => !chk.disabled && Boolean(getCheckboxVisualTarget(chk)),
    );
    const hasAsianCheckboxOnPage = allVisCheckboxes.some((chk) => {
      const l = getRichLabel(chk).toLowerCase();
      return /\basian\b/.test(l) && !/pacific|hawaiian|two\s+or\s+more|white|black|african|american\s+indian|alaska/.test(l);
    });
    for (const chk of allVisCheckboxes) {
      const lbl = getRichLabel(chk).toLowerCase();
      const sec = getSectionHeading(chk).toLowerCase();
      const fullCtx = `${sec} ${lbl}`;

      // Repair mistakenly checked Hispanic / non-Asian race / Prefer Not to Disclose checkboxes!
      if (chk.checked) {
        const isWrongRaceOrHispanic =
          _isForbiddenDemographicCheckbox(lbl, sec) ||
          (hasAsianCheckboxOnPage && /\bprefer\s+not\s+to\s+(?:disclose|answer)\b/.test(lbl));
        if (isWrongRaceOrHispanic) {
          if (await uncheckCheckboxReliable(chk)) filled += 1;
        }
        continue;
      }

      // Race / Ethnicity checkbox -> ONLY Asian (including "Asian (United States of America)" & "Asian (Not Hispanic or Latino)")
      if (
        /\basian\b/.test(lbl) &&
        !/pacific|hawaiian|two\s+or\s+more|white|black|african|american\s+indian|alaska|native\s+hawaiian|decline|prefer\s+not/.test(lbl)
      ) {
        if (await clickCheckboxReliable(chk)) filled += 1;
        continue;
      }
      // Disability CC-305 checkbox -> strictly "No, I do not / don't have a disability"
      if (
        /(?:no,?\s+)?i\s+do(?:n'?t|\s+not)\s+have\s+a\s+disability/.test(lbl) &&
        !_isAffirmativeDisabilityOption(lbl)
      ) {
        if (await clickCheckboxReliable(chk)) filled += 1;
        continue;
      }
      // Veteran checkbox -> strictly "not a protected veteran" / "not a veteran"
      if (
        /veteran/.test(fullCtx) &&
        /\b(?:not\s+a\s+(?:protected\s+)?veteran|i\s+am\s+not\s+a\s+veteran)\b/.test(lbl) &&
        !_isAffirmativeVeteranOption(lbl)
      ) {
        if (await clickCheckboxReliable(chk)) filled += 1;
        continue;
      }
    }

    // 1b. Radio groups for EEO / Disability / Veteran (handles Shadow DOM `<spl-radio-group>` + repairs wrong affirmative Disability/Veteran!)
    for (const rg of collectRadioGroups()) {
      if (!rg.items.some((r) => isVisible(r) || isVisible(closestDeep(r, 'label, spl-radio')))) continue;
      const lbl = `${getSectionHeading(rg.wrap || rg.items[0])} ${rg.label}`.toLowerCase();
      const curTxt = rg.checkedItem ? getRadioOptionText(rg.checkedItem) : '';
      const optWraps = rg.items.map((r) => ({ rad: r, innerText: getRadioOptionText(r) }));

      let cands = null;
      let needsRepair = false;
      if (/disab|cc-?305|physical\s+or\s+mental\s+impairment/.test(lbl) || optWraps.some((o) => /have\s+a\s+disability/i.test(o.innerText))) {
        needsRepair = Boolean(curTxt && _isAffirmativeDisabilityOption(curTxt));
        if (!rg.checkedItem || needsRepair) {
          cands = [
            'No, I do not have a disability and have not had one in the past',
            "No, I don't have a disability, or a history/record of having a disability",
            'No, I do not have a disability',
            "No, I don't have a disability",
            'I do not have a disability',
            'No',
          ];
        }
      } else if (/veteran/.test(lbl) || optWraps.some((o) => /protected\s+veteran|am\s+not\s+a\s+veteran/i.test(o.innerText))) {
        needsRepair = Boolean(curTxt && _isAffirmativeVeteranOption(curTxt));
        if (!rg.checkedItem || needsRepair) {
          cands = [
            'No, I am not a veteran or active member',
            'I am not a veteran',
            'Not a veteran',
            'I am not a protected veteran',
            'No, I am not a protected veteran',
            'Not a protected veteran',
            'No',
          ];
        }
      } else if (!rg.checkedItem && /hispanic|latino/.test(lbl) && !/\brace\b|ethnic/.test(lbl)) {
        cands = ['No', 'No, not Hispanic or Latino', 'Not Hispanic or Latino'];
      } else if (!rg.checkedItem && (/\brace\b|ethnic/.test(lbl))) {
        cands = ['South Asian', 'Asian (Not Hispanic or Latino)', 'Asian (United States of America)', 'Asian'];
      } else if (!rg.checkedItem && /\bgender\b|\bsex\b/.test(lbl) && !/transgender|orientation/.test(lbl)) {
        cands = ['Male', 'Man'];
      }

      if (cands) {
        const matchedOpt = _matchOptionElement(optWraps, cands);
        if (matchedOpt?.rad && (await clickRadioReliable(matchedOpt.rad))) {
          filled += 1;
        }
      }
    }

    // 2. Workday & SmartRecruiters `spl-select` Listbox dropdown buttons: Veteran (also repairs wrong affirmative selection!), Gender, Hispanic, Race/Ethnicity (repairs wrong non-Asian race!), Disability
    const lbButtons = qsaDeep(
      'button[aria-haspopup="listbox"], button.c-spl-select-field, button[data-automation-id*="dropdown"], button[data-automation-id*="veteran"], button[data-automation-id*="gender"], button[data-automation-id*="ethnicity"], button[data-automation-id*="hispanic"]',
    ).filter((b) => !b.disabled && isVisible(b) && !closestDeep(b, '#toby-ext-banner'));

    for (const btn of lbButtons) {
      const autoId = (btn.getAttribute('data-automation-id') || '').toLowerCase();
      const lbl = `${autoId} ${getRichLabel(btn)}`.toLowerCase();
      const txt = (btn.innerText || '').replace(/\s+/g, ' ').trim();
      const isUnselected =
        !txt || /^select(?:\.{3}|\s+one|\s+an?\s+option)?$|^choose(?:\s+one|\s+an?\s+option)?$|^--+$|^please\s+select/i.test(txt);

      const isEthnicityBtn = autoId.includes('ethnicity') || (/\brace\b|ethnic/.test(lbl) && !/are\s+you\s+hispanic/.test(lbl));
      const isHispanicBtn = !isEthnicityBtn && (autoId.includes('hispanic') || /hispanic|latino/.test(lbl));
      const isWrongRaceSelected =
        !isUnselected &&
        !/\basian\b/i.test(txt) &&
        /\b(?:american\s+indian|alaska(?:n)?\s+native|black|african\s+american|native\s+hawaiian|pacific\s+islander|white\b|caucasian|two\s+or\s+more|hispanic|latino)\b/i.test(
          txt,
        );

      if (/veteran/.test(lbl)) {
        // Fix if unselected OR if mistakenly set to an affirmative veteran option (including "I identify as a veteran, just not a protected veteran"!)
        if (isUnselected || _isAffirmativeVeteranOption(txt)) {
          const ok = await selectListboxButtonOption(btn, [
            'No, I am not a veteran or active member',
            'I am not a veteran',
            'Not a veteran',
            'I am not a protected veteran',
            'No, I am not a protected veteran',
            'Not a protected veteran',
            'No',
          ]);
          if (ok) filled += 1;
        }
      } else if (isEthnicityBtn && (isUnselected || isWrongRaceSelected)) {
        if (await selectListboxButtonOption(btn, ['South Asian', 'Asian (Not Hispanic or Latino)', 'Asian (United States of America)', 'Asian'])) {
          filled += 1;
        }
      } else if (isUnselected && isHispanicBtn) {
        if (await selectListboxButtonOption(btn, ['No', 'No, not Hispanic or Latino', 'Not Hispanic or Latino'])) filled += 1;
      } else if (isUnselected && /\bgender\b|\bsex\b/.test(lbl) && !/transgender|orientation/.test(lbl)) {
        if (await selectListboxButtonOption(btn, ['Male', 'Man'])) filled += 1;
      } else if (/disab/.test(lbl)) {
        // Fill if unselected OR repair if mistakenly set to "Yes, I have a disability..."!
        if (isUnselected || _isAffirmativeDisabilityOption(txt)) {
          if (
            await selectListboxButtonOption(btn, [
              'No, I do not have a disability and have not had one in the past',
              "No, I don't have a disability, or a history/record of having a disability",
              'No, I do not have a disability',
              "No, I don't have a disability",
              'I do not have a disability',
              'No',
            ])
          ) {
            filled += 1;
          }
        }
      }
    }

    // 3. Greenhouse & Modern React-Select EEO / U.S. Standard Demographic Comboboxes
    // Run Hispanic/Latino BEFORE Race so conditional `#race` mounts and gets filled in Pass 3b!
    const fillDemographicComboboxes = async (onlyRace = false) => {
      const cbs = qsaDeep('input[role="combobox"], input.cx-select-input').filter(
        (cb) => !cb.disabled && isComboboxVisible(cb) && !(cb.id || '').includes('iti-'),
      );
      for (const cb of cbs) {
        if (hasComboboxValue(cb)) continue;
        const idLow = (cb.id || '').toLowerCase();
        const lbl = getRichLabel(cb).toLowerCase();
        const inDemo = Boolean(cb.closest('.eeoc__container, #demographic-section, .demographic--container, [class*="eeoc"], [class*="demographic"]'));
        const isHispanic = idLow === 'hispanic_ethnicity' || (/hispanic|latino/.test(lbl) && !/\brace\b|\bracial\b|ethnic/.test(lbl));
        const isRace = !isHispanic && (idLow === 'race' || /racial|ethnic|\brace\b/.test(lbl));

        if (onlyRace) {
          if (!isRace) continue;
          if (
            await selectComboboxOption(
              cb,
              ['South Asian', 'Asian (United States of America)', 'Asian (Not Hispanic or Latino)', 'Asian'],
              { openFirst: true },
            )
          ) {
            filled += 1;
          }
          continue;
        }
        if (isRace) continue; // Handled in Pass 3b after Hispanic/Latino triggers conditional #race

        if (idLow === 'veteran_status' || /\bveteran\b/.test(lbl)) {
          if (
            await selectComboboxOption(
              cb,
              [
                'No, I am not a veteran or active member',
                'I am not a veteran',
                'Not a veteran',
                'I am not a protected veteran',
                'No, I am not a protected veteran',
                'Not a protected veteran',
                'No',
              ],
              { openFirst: true },
            )
          ) {
            filled += 1;
          }
        } else if (isHispanic) {
          if (await selectComboboxOption(cb, ['No', 'No, not Hispanic or Latino', 'Not Hispanic or Latino'], { openFirst: true })) {
            filled += 1;
          }
        } else if (/transgender/.test(lbl)) {
          if (await selectComboboxOption(cb, ["I don't wish to answer", 'Decline To Self Identify', 'Prefer not to answer'], { openFirst: true })) {
            filled += 1;
          }
        } else if (/sexual\s*orientation/.test(lbl)) {
          if (await selectComboboxOption(cb, ['Heterosexual', 'Straight', 'Heterosexual or straight'], { openFirst: true })) {
            filled += 1;
          }
        } else if (/pronoun/.test(lbl)) {
          if (await selectComboboxOption(cb, ['He/Him', 'He / Him', 'He/Him/His'], { openFirst: true })) {
            filled += 1;
          }
        } else if (idLow === 'gender' || (/\bgender\b/.test(lbl) && !/transgender/.test(lbl))) {
          if (await selectComboboxOption(cb, ['Male', 'Man'], { openFirst: true })) {
            filled += 1;
          }
        } else if (/disab|chronic\s+condition/.test(lbl) && (inDemo || /self-?identif|major\s+life\s+activit|disability/.test(lbl))) {
          if (
            await selectComboboxOption(
              cb,
              [
                'No, I do not have a disability and have not had one in the past',
                "No, I don't have a disability, or a history/record of having a disability",
                'No, I do not have a disability',
                "No, I don't have a disability",
                'I do not have a disability',
                'No',
              ],
              { openFirst: true },
            )
          ) {
            filled += 1;
          }
        }
      }
    };

    await fillDemographicComboboxes(false);
    // Let conditional `#race` mount after `#hispanic_ethnicity` = "No", then fill Race/Ethnicity comboboxes!
    await sleep(320);
    await fillDemographicComboboxes(true);

    // 4. Voluntary Self-Identification of Disability (Form CC-305) Name & TODAY'S DATE
    // Handles Workday's 3-part MM/DD/YYYY dateSection widget AND single text/date inputs across all ATSs!
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const yyyy = String(now.getFullYear());
    const todayUs = `${mm}/${dd}/${yyyy}`;
    const todayIso = `${yyyy}-${mm}-${dd}`;
    const pageHasDisabilitySelfId =
      /self-?identif.*disab|voluntary\s+self-?identif|cc-?305|form\s+cc|do\s+not\s+have\s+a\s+disability/i.test(
        (document.body?.innerText || '').slice(0, 12000),
      ) || Boolean(document.querySelector('[data-automation-id*="selfIdentifiedDisability"], [data-automation-id*="dateSignedOn"]'));

    if (pageHasDisabilitySelfId) {
      // 4a. Workday split MM / DD / YYYY date widget (`dateSectionMonth-input`, `dateSectionDay-input`, `dateSectionYear-input`)
      const setDatePart = (el, val) => {
        if (!el || el.disabled || el.readOnly || !isVisible(el)) return false;
        const cur = (el.value || el.innerText || '').trim();
        if (cur === val || cur === String(Number(val))) return false;
        el.focus();
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
          setVal(el, val);
        } else if (el.isContentEditable) {
          el.textContent = val;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
        el.dispatchEvent(new Event('blur', { bubbles: true }));
        highlightField(el.closest('[data-automation-id*="date"]') || el, '#10b981');
        return true;
      };

      const isSelfIdDateContext = (el) => {
        const autoId = (el.closest('[data-automation-id*="selfIdentifiedDisability"], [data-automation-id*="dateSignedOn"]')?.getAttribute('data-automation-id') || '').toLowerCase();
        if (autoId) return true;
        const ctx = `${getSectionHeading(el)} ${getRichLabel(el)}`.toLowerCase();
        if (/start\s*date|end\s*date|graduat|from\b|to\b|birth|dob|employ|experien|educat/.test(ctx)) return false;
        return /disab|self-?identif|date\s+signed|today'?s?\s+date|signature|\bdate\b/.test(ctx);
      };

      const mInps = Array.from(document.querySelectorAll('[data-automation-id="dateSectionMonth-input"]'));
      const dInps = Array.from(document.querySelectorAll('[data-automation-id="dateSectionDay-input"]'));
      const yInps = Array.from(document.querySelectorAll('[data-automation-id="dateSectionYear-input"]'));
      for (const mEl of mInps) {
        if (!isSelfIdDateContext(mEl)) continue;
        const grp = mEl.closest('[data-automation-id*="date"], [role="group"], fieldset') || mEl.parentElement?.parentElement || document;
        const dEl = grp.querySelector('[data-automation-id="dateSectionDay-input"]') || dInps[0];
        const yEl = grp.querySelector('[data-automation-id="dateSectionYear-input"]') || yInps[0];
        const c1 = setDatePart(mEl, mm);
        const c2 = dEl ? setDatePart(dEl, dd) : false;
        const c3 = yEl ? setDatePart(yEl, yyyy) : false;
        if (c1 || c2 || c3) filled += 1;
      }

      // 4b. Single-input Disability/Self-ID Name & Date fields (Workday / Greenhouse / SmartRecruiters / Ashby / Lever)
      qsaDeep('input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button])').forEach(
        (inp) => {
          if (inp.disabled || inp.readOnly || !isVisible(inp)) return;
          const autoId = (inp.getAttribute('data-automation-id') || '').toLowerCase();
          if (/datesection/.test(autoId)) return;
          const lbl = getRichLabel(inp).toLowerCase();
          const sec = getSectionHeading(inp).toLowerCase();
          const ctx = `${sec} ${lbl}`;
          const inDisab = /disab|self-?identif|cc-?305/.test(ctx) || /selfidentifieddisability|datesignedon/.test(autoId);
          if (!inDisab) return;

          if (/datesignedon|today'?s?\s+date|date\s+signed|\bdate\b/.test(`${autoId} ${lbl}`) && !/start|end|graduat|birth|dob/.test(lbl)) {
            const targetDate = inp.type === 'date' ? todayIso : todayUs;
            if ((inp.value || '').trim() !== targetDate) {
              if (closestDeep(inp, 'spl-input')) setSrVal(inp, targetDate);
              else {
                setVal(inp, targetDate);
                inp.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
              }
              highlightField(inp, '#10b981');
              filled += 1;
            }
          } else if (/(?:your\s+)?(?:full\s+)?name|signature/.test(`${autoId} ${lbl}`) && !(inp.value || '').trim()) {
            if (closestDeep(inp, 'spl-input')) setSrVal(inp, P.full);
            else {
              setVal(inp, P.full);
              inp.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
            }
            highlightField(inp, '#10b981');
            filled += 1;
          }
        },
      );
    }

    return filled;
  }

  /**
   * Dedicated Greenhouse Standard & Education Block Filler:
   * - Personal Info (#first_name, #last_name, #email, #country -> United States +1, #phone -> 984-382-9995)
   * - Async Geocode Location (#candidate-location -> Raleigh, North Carolina, United States)
   * - Education 1 (NCSU -> Master's Degree, Engineering Management fallback Business Administration, Aug 2025 - May 2027)
   * - Education 2 (auto-clicks "Add another" for VIT -> Bachelor's Degree, Computer Engineering fallback Computer Science, Aug 2019 - Aug 2023;
   *   cleanly removes block --1 if VIT isn't present in that company's Greenhouse school catalog!)
   */
  async function fillGreenhouseStandardAndEducation() {
    if (!isGreenhouseSite()) return 0;
    let filled = 0;

    const fillTextIfEmpty = (sel, val, countIntoOuter = true) => {
      const el = document.querySelector(sel);
      if (!el || el.disabled || el.readOnly || !isVisible(el) || (el.value || '').trim()) return false;
      setVal(el, val);
      el.dispatchEvent(new Event('blur', { bubbles: true }));
      highlightField(el, '#10b981');
      if (countIntoOuter) filled += 1;
      return true;
    };

    // 1. Personal Info
    fillTextIfEmpty('#first_name', P.first);
    fillTextIfEmpty('#last_name', P.last);
    fillTextIfEmpty('#email', P.email);

    const countryCb = document.querySelector('input#country[role="combobox"]');
    if (countryCb && !countryCb.disabled && isComboboxVisible(countryCb) && !hasComboboxValue(countryCb)) {
      if (await selectComboboxOption(countryCb, ['United States +1', 'United States'], { search: ['United States'], openFirst: false })) {
        filled += 1;
      }
    }
    const phoneVal = hasCountryCodeDropdown() ? P.phoneLocal : P.phone;
    fillTextIfEmpty('#phone', phoneVal);

    // 2. Async Geocode Location (City)* (`#candidate-location` or any Greenhouse Location combobox)
    // IMPORTANT: Greenhouse's geocode proxy returns 0 options for "Raleigh, NC",
    // but returns "Raleigh, North Carolina, United States" for "Raleigh, North Carolina" and "Raleigh"!
    const locCb =
      document.querySelector('input#candidate-location[role="combobox"]') ||
      Array.from(document.querySelectorAll('input[role="combobox"]')).find((cb) => {
        if (cb.disabled || !isComboboxVisible(cb) || hasComboboxValue(cb)) return false;
        const lbl = getRichLabel(cb).toLowerCase();
        return /location\s*\(city\)|candidate[-_ ]?location|^location\s*\*?(?:\s*\||$)/.test(lbl) && !/relocat|office|preferred/.test(lbl);
      });
    if (locCb && !locCb.disabled && isComboboxVisible(locCb) && !hasComboboxValue(locCb)) {
      if (
        await selectComboboxOption(
          locCb,
          ['Raleigh, North Carolina, United States', 'Raleigh, North Carolina'],
          { search: ['Raleigh, North Carolina', 'Raleigh'], isAsync: true, openFirst: false },
        )
      ) {
        filled += 1;
      }
    }

    // 3. Education Blocks (`#school--0` NCSU, plus `#school--1` VIT via "Add another")
    const fillGhEduIdx = async (idx, cfg) => {
      let blockFilled = 0;
      const schoolCb = document.querySelector(`input#school--${idx}[role="combobox"]`);
      if (!schoolCb || schoolCb.disabled || !isComboboxVisible(schoolCb)) return { schoolOk: false, blockFilled: 0 };

      let schoolOk = hasComboboxValue(schoolCb);
      if (!schoolOk) {
        schoolOk = await selectComboboxOption(schoolCb, cfg.schools, {
          search: cfg.schoolQueries,
          isAsync: true,
          openFirst: false,
        });
        if (schoolOk) blockFilled += 1;
      }
      if (!schoolOk) return { schoolOk: false, blockFilled };

      const degCb = document.querySelector(`input#degree--${idx}[role="combobox"]`);
      if (degCb && !degCb.disabled && isComboboxVisible(degCb) && !hasComboboxValue(degCb)) {
        if (await selectComboboxOption(degCb, cfg.degrees, { openFirst: true })) blockFilled += 1;
      }
      const discCb = document.querySelector(`input#discipline--${idx}[role="combobox"]`);
      if (discCb && !discCb.disabled && isComboboxVisible(discCb) && !hasComboboxValue(discCb)) {
        if (await selectComboboxOption(discCb, cfg.disciplines, { openFirst: true })) blockFilled += 1;
      }
      const smCb = document.querySelector(`input#start-month--${idx}[role="combobox"]`);
      if (smCb && !smCb.disabled && isComboboxVisible(smCb) && !hasComboboxValue(smCb)) {
        if (await selectComboboxOption(smCb, [cfg.startMonth], { openFirst: true })) blockFilled += 1;
      }
      if (fillTextIfEmpty(`#start-year--${idx}`, cfg.startYear, false)) blockFilled += 1;
      const emCb = document.querySelector(`input#end-month--${idx}[role="combobox"]`);
      if (emCb && !emCb.disabled && isComboboxVisible(emCb) && !hasComboboxValue(emCb)) {
        if (await selectComboboxOption(emCb, [cfg.endMonth], { openFirst: true })) blockFilled += 1;
      }
      if (fillTextIfEmpty(`#end-year--${idx}`, cfg.endYear, false)) blockFilled += 1;
      return { schoolOk: true, blockFilled };
    };

    const edu0 = await fillGhEduIdx(0, {
      schools: ['North Carolina State University - Raleigh', 'North Carolina State University', 'NC State University'],
      schoolQueries: ['North Carolina State University', 'NC State'],
      degrees: ["Master's Degree", "Master's", 'Master of Engineering Management', 'MEM', 'Master of Engineering', 'Master of Science', 'MS', 'M.S.', 'Master'],
      disciplines: ['Engineering Management', 'Engineering', 'Business Administration', 'Business Management', 'Business', 'Management'],
      startMonth: 'August',
      startYear: '2025',
      endMonth: 'May',
      endYear: '2027',
    });
    filled += edu0.blockFilled;

    // Add Education 2 (VIT) cleanly if Education 1 succeeded!
    const eduContainer = document.querySelector('.education--container');
    if (edu0.schoolOk && eduContainer) {
      let addedByToby = false;
      if (!document.querySelector('input#school--1') && eduContainer.dataset.tobyAddedVit !== '1') {
        const addBtn = eduContainer.querySelector('button.add-another-button');
        if (addBtn && isVisible(addBtn)) {
          eduContainer.dataset.tobyAddedVit = '1';
          addBtn.click();
          addedByToby = true;
          await sleep(350);
        }
      }
      if (document.querySelector('input#school--1')) {
        const edu1 = await fillGhEduIdx(1, {
          schools: ['Vellore Institute of Technology', 'Vellore Institute of Technology (VIT)', 'VIT University'],
          schoolQueries: ['Vellore Institute of Technology', 'VIT University'],
          degrees: ["Bachelor's Degree", "Bachelor's", 'Bachelor of Technology', 'B.Tech', 'Bachelor of Engineering', 'Bachelor of Science', 'BS', 'B.S.', 'Bachelor'],
          disciplines: ['Computer Engineering', 'Computer Science and Engineering', 'Computer Science', 'Engineering'],
          startMonth: 'August',
          startYear: '2019',
          endMonth: 'August',
          endYear: '2023',
        });
        if (edu1.schoolOk) {
          filled += edu1.blockFilled;
        } else if (addedByToby) {
          // Roll back Education 2 if this company's Greenhouse school list doesn't include VIT, so no blank required fields remain!
          const forms = eduContainer.querySelectorAll('.education--form');
          const lastForm = forms[forms.length - 1];
          const removeBtn = lastForm?.querySelector('button[aria-label="Remove education"]');
          if (removeBtn) {
            removeBtn.click();
            await sleep(200);
          }
        }
      }
    }

    return filled;
  }

  /**
   * Dedicated SmartRecruiters OneClick UI Step 1 Filler (`jobs.smartrecruiters.com/oneclick-ui/...`):
   * - Personal info: First Name, Last Name, Email, Confirm your email, City ("Raleigh, NC, US"), Phone ("984-382-9995")
   * - Repairs any mangled/partial Easy-Apply resume-parsed values (e.g. Country code reset, "+1" in phone, missing Confirm Email)
   * - Your Profiles: LinkedIn, Website (skips Facebook & X)
   * - Message to the Hiring Team (`#hiring-manager-message-input`): fills with Lauren's tailored Cover Letter body!
   */
  function setSrVal(el, val) {
    if (!el) return;
    el.focus();
    el.dispatchEvent(new Event('focusin', { bubbles: true, composed: true }));
    let inserted = false;
    try {
      el.select?.();
      document.execCommand('delete', false);
      inserted = document.execCommand('insertText', false, val) && el.value === val;
    } catch {
      inserted = false;
    }
    if (!inserted) {
      setVal(el, val);
    } else {
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    }
    const splHost =
      typeof closestDeep === 'function' ? closestDeep(el, 'spl-input, spl-textarea') : el.closest?.('spl-input, spl-textarea');
    if (splHost) {
      try {
        if (splHost.value !== val) splHost.value = val;
        splHost.dispatchEvent(new CustomEvent('splInput', { bubbles: true, composed: true, detail: val }));
        splHost.dispatchEvent(new CustomEvent('splChange', { bubbles: true, composed: true, detail: val }));
      } catch {}
    }
    el.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('focusout', { bubbles: true, composed: true }));
  }

  async function fillSmartRecruitersStep1() {
    if (!isSmartRecruitersSite()) return 0;
    let filled = 0;

    const findSrControl = (hostSels, innerSel, directSel = '') => {
      for (const hSel of hostSels) {
        const hit =
          typeof qsHostDeep === 'function'
            ? qsHostDeep(hSel, innerSel)
            : document.querySelector(`${hSel} ${innerSel}`);
        if (hit) return hit;
      }
      if (directSel) {
        return typeof qsDeep === 'function' ? qsDeep(directSel) : document.querySelector(directSel);
      }
      return null;
    };

    const fillSrText = (hostSels, innerSel, directSel, val, shouldRepair = null) => {
      const el = findSrControl(hostSels, innerSel, directSel);
      if (!el || el.disabled || el.readOnly || !isVisible(el)) return false;
      const cur = (el.value || '').trim();
      if (cur && !(typeof shouldRepair === 'function' && shouldRepair(cur))) return false;
      setSrVal(el, val);
      highlightField(el, '#10b981');
      filled += 1;
      return true;
    };

    fillSrText(
      ['[data-test="personal-info-first-name-input"]', 'spl-input#first-name-input'],
      'input',
      'input#first-name-input',
      P.first,
      (cur) => cur.toLowerCase() !== P.first.toLowerCase() && cur.toLowerCase().includes(P.first.toLowerCase()),
    );
    fillSrText(
      ['[data-test="personal-info-last-name-input"]', 'spl-input#last-name-input'],
      'input',
      'input#last-name-input',
      P.last,
      (cur) => cur.toLowerCase() !== P.last.toLowerCase() && cur.toLowerCase().includes(P.last.toLowerCase()),
    );
    fillSrText(
      ['[data-test="personal-info-email-input"]', 'spl-input#email-input'],
      'input',
      'input#email-input',
      P.email,
      (cur) => cur.toLowerCase() !== P.email.toLowerCase(),
    );
    fillSrText(
      ['[data-test="personal-info-email-confirm-input"]', 'spl-input#confirm-email-input'],
      'input',
      'input#confirm-email-input',
      P.email,
      (cur) => cur.toLowerCase() !== P.email.toLowerCase(),
    );

    // Ensure Phone Country Code stays +1 (United States) if Easy Apply resume parse cleared it!
    const srPhoneHost = typeof qsDeep === 'function' ? qsDeep('spl-phone-field') : document.querySelector('spl-phone-field');
    const srCountryBtn = findSrControl(['spl-phone-field'], 'button.c-spl-select-field, button[aria-label="Country code"]');
    const srPhoneWrapText = [
      srPhoneHost?.innerText || '',
      srPhoneHost?.shadowRoot?.textContent || '',
      srCountryBtn?.innerText || '',
      srCountryBtn?.textContent || '',
    ]
      .join(' ')
      .trim();
    if (srCountryBtn && !srCountryBtn.disabled && isVisible(srCountryBtn) && !/\+\s*1\b/.test(srPhoneWrapText)) {
      if (await selectListboxButtonOption(srCountryBtn, ['United States · + 1', 'United States +1', 'United States'])) {
        filled += 1;
      }
    }

    fillSrText(
      ['spl-phone-field'],
      'input[type="tel"], input[aria-label="Phone number"]',
      'input[aria-label="Phone number"]',
      P.phoneLocal,
      (cur) => cur.startsWith('+1') || cur.replace(/\D/g, '').length > 10,
    );

    // City autocomplete (`spl-autocomplete[data-test="location-autocomplete"]`) -> "Raleigh, NC, US"
    const cityCb = findSrControl(
      ['[data-test="personal-information"] spl-autocomplete[data-test="location-autocomplete"]', 'spl-autocomplete[data-test="location-autocomplete"]'],
      'input[role="combobox"]',
    );
    if (cityCb && !cityCb.disabled && isComboboxVisible(cityCb) && !hasComboboxValue(cityCb)) {
      if (
        await selectComboboxOption(
          cityCb,
          ['Raleigh, NC, US', 'Raleigh, NC', 'Raleigh, North Carolina, United States'],
          { search: ['Raleigh', 'Raleigh, NC'], isAsync: true, openFirst: false },
        )
      ) {
        filled += 1;
      }
    }

    // Your Profiles (LinkedIn + Website only)
    fillSrText(['[data-test="web-profiles-linkedin"]', 'spl-input#linkedin-input'], 'input', 'input#linkedin-input', P.linkedin);
    fillSrText(['[data-test="web-profiles-website"]', 'spl-input#website-input'], 'input', 'input#website-input', P.portfolio);

    // Message to the Hiring Team -> Lauren's tailored Cover Letter body paragraphs!
    if (cachedClText) {
      fillSrText(
        ['[data-test="hiring-manager-message-text"]', 'spl-textarea#hiring-manager-message-input'],
        'textarea',
        'textarea#hiring-manager-message-input',
        cachedClText,
      );
    }

    return filled;
  }

  /**
   * Dedicated Ashby Application Filler (`jobs.ashbyhq.com/<company>/<uuid>/application`):
   * - Single Full Name (`#_systemfield_name`), Email (`#_systemfield_email`), Phone (`#_systemfield_phone`)
   * - Location combobox (`#_systemfield_location` / `input[placeholder*="Start typing"]`) -> "Raleigh, North Carolina, United States"
   * - Custom LinkedIn / GitHub / Portfolio / Yes-No button groups handled via local-first pass ($0)!
   */
  async function fillAshbyApplication() {
    if (!isAshbySite()) return 0;
    let filled = 0;

    const fillAshbyText = (selectors, val, overwriteShortName = false) => {
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el || el.disabled || el.readOnly || !isVisible(el)) continue;
        const cur = (el.value || '').trim();
        if (cur && !(overwriteShortName && cur.toLowerCase() === P.first.toLowerCase())) continue;
        setVal(el, val);
        el.dispatchEvent(new Event('blur', { bubbles: true }));
        highlightField(el, '#10b981');
        filled += 1;
        return true;
      }
      return false;
    };

    fillAshbyText(['input#_systemfield_name', 'input[name="_systemfield_name"]'], P.full, true);
    fillAshbyText(['input#_systemfield_email', 'input[name="_systemfield_email"]'], P.email);
    const phoneVal = hasCountryCodeDropdown() ? P.phoneLocal : P.phone;
    fillAshbyText(['input#_systemfield_phone', 'input[name="_systemfield_phone"]', 'input[type="tel"]'], phoneVal);

    // Ashby Location autocomplete (`#_systemfield_location` or location combobox)
    const locCb =
      document.querySelector('input#_systemfield_location, input[name="_systemfield_location"]') ||
      Array.from(document.querySelectorAll('input[role="combobox"], input[placeholder*="Start typing" i]')).find((el) => {
        if (el.disabled || !isComboboxVisible(el) || hasComboboxValue(el)) return false;
        const lbl = getRichLabel(el).toLowerCase();
        return /\blocation\b|\bcity\b/.test(lbl) && !/relocat|office|preferred/.test(lbl);
      });
    if (locCb && !locCb.disabled && isComboboxVisible(locCb) && !hasComboboxValue(locCb) && !(locCb.value || '').trim()) {
      const ok = await selectComboboxOption(
        locCb,
        ['Raleigh, North Carolina, United States', 'Raleigh, NC, USA', 'Raleigh, NC', 'Raleigh, North Carolina'],
        { search: ['Raleigh, North Carolina', 'Raleigh'], isAsync: true, openFirst: false },
      );
      if (ok) {
        filled += 1;
      } else if ((locCb.getAttribute('role') || '').toLowerCase() !== 'combobox') {
        setVal(locCb, P.loc);
        locCb.dispatchEvent(new Event('blur', { bubbles: true }));
        highlightField(locCb, '#10b981');
        filled += 1;
      }
    }

    return filled;
  }

  /**
   * Dedicated Lever Application Filler (`jobs.lever.co/<company>/<uuid>/apply`):
   * - Single Full Name (`input[name="name"]`), Email, Phone, Current Company (`input[name="org"]`)
   * - Lever Location autocomplete (`input[name="location"]` -> `.location-dropdown` / `.dropdown-results`)
   * - URLs (`urls[LinkedIn]`, `urls[GitHub]`, `urls[Portfolio]` / `urls[Website]` / `urls[Other]`)
   * - Pronouns checkboxes (`He/him`), EEO native selects (`eeo[gender]`, `eeo[race]`, `eeo[veteran]` strictly non-veteran!)
   * - Required privacy/data consent checkboxes (never optional marketing spam)
   */
  async function fillLeverApplication() {
    if (!isLeverSite()) return 0;
    let filled = 0;

    const fillLevText = (selectors, val, forceOverwriteIfTruncated = false) => {
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el || el.disabled || el.readOnly || !isVisible(el)) continue;
        const cur = (el.value || '').trim();
        const shouldFix = forceOverwriteIfTruncated && cur && cur.split(/\s+/).length < 2;
        if (cur && !shouldFix) continue;
        setVal(el, val);
        el.dispatchEvent(new Event('blur', { bubbles: true }));
        highlightField(el, '#10b981');
        filled += 1;
        return true;
      }
      return false;
    };

    fillLevText(['input[name="name"]'], P.full, true);
    fillLevText(['input[name="email"]'], P.email);
    fillLevText(['input[name="phone"]'], hasCountryCodeDropdown() ? P.phoneLocal : P.phone);
    fillLevText(['input[name="org"]'], P.company);
    fillLevText(['input[name="urls[LinkedIn]"]', 'input[name*="linkedin" i]'], P.linkedin);
    fillLevText(['input[name="urls[GitHub]"]', 'input[name*="github" i]'], P.github);
    fillLevText(
      ['input[name="urls[Portfolio]"]', 'input[name="urls[Website]"]', 'input[name="urls[Other]"]', 'input[name*="portfolio" i]'],
      P.portfolio,
    );

    // Lever Location autocomplete (`input[name="location"]` -> `.location-dropdown` / `.dropdown-results`)
    const levLoc = document.querySelector('input[name="location"]');
    if (levLoc && !levLoc.disabled && isVisible(levLoc) && !(levLoc.value || '').trim()) {
      levLoc.focus();
      setVal(levLoc, 'Raleigh, North Carolina');
      let pickedLoc = false;
      for (let i = 0; i < 6; i++) {
        await sleep(200);
        const dropOpts = Array.from(
          document.querySelectorAll('.location-dropdown li, .dropdown-results li, .location-results li, [role="listbox"] [role="option"]'),
        ).filter((o) => isVisible(o) && /raleigh/i.test(o.innerText || ''));
        if (dropOpts.length > 0) {
          const best =
            dropOpts.find((o) => /north carolina|\bnc\b/i.test(o.innerText || '')) || dropOpts[0];
          best.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
          best.click();
          highlightField(levLoc, '#10b981');
          pickedLoc = true;
          filled += 1;
          await sleep(160);
          break;
        }
      }
      if (!pickedLoc) {
        setVal(levLoc, P.loc);
        levLoc.dispatchEvent(new Event('blur', { bubbles: true }));
        highlightField(levLoc, '#10b981');
        filled += 1;
      }
    }

    // Lever Pronouns checkboxes (`input[type="checkbox"][name="pronouns"]` -> "He/him")
    const pronounChks = Array.from(document.querySelectorAll('input[type="checkbox"][name="pronouns"]'));
    if (pronounChks.length > 0 && !pronounChks.some((c) => c.checked)) {
      const heChk = pronounChks.find((c) => /\bhe\s*\/\s*him\b/i.test(`${c.value} ${getRichLabel(c)}`));
      if (heChk && (await clickCheckboxReliable(heChk))) filled += 1;
    }

    // Lever EEO native <select> elements
    const setLeverSelect = (selSelector, candidates) => {
      const sel = document.querySelector(selSelector);
      if (!sel || sel.disabled || !isVisible(sel)) return false;
      const curTxt = (sel.options[sel.selectedIndex]?.text || '').trim().toLowerCase();
      const isVet = /veteran/i.test(selSelector);
      const needsFix = isVet && _isAffirmativeVeteranOption(curTxt);
      if (sel.value && curTxt && !/^select|^choose|^--|^please/.test(curTxt) && !needsFix) return false;
      const chosen = _matchOptionElement(Array.from(sel.options || []), candidates);
      if (!chosen) return false;
      sel.value = chosen.value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      highlightField(sel, '#10b981');
      filled += 1;
      return true;
    };

    setLeverSelect('select[name="eeo[gender]"]', ['Male', 'Man']);
    setLeverSelect('select[name="eeo[race]"]', ['Asian (Not Hispanic or Latino)', 'South Asian', 'Asian']);
    setLeverSelect('select[name="eeo[veteran]"]', [
      'I am not a veteran',
      'I am not a protected veteran',
      'Not a veteran',
      'No, I am not a veteran',
    ]);

    // Required Lever consent/privacy checkbox (never optional marketing consent)
    document.querySelectorAll('input[type="checkbox"]').forEach((chk) => {
      if (chk.disabled || chk.checked) return;
      const nm = (chk.name || '').toLowerCase();
      if (/marketing|newsletter|talent\s*community/.test(nm)) return;
      const lbl = getRichLabel(chk);
      if (isFieldRequired(chk, lbl) && /consent|privacy|acknowledge|agree|policy|certif/i.test(`${nm} ${lbl}`)) {
        chk.click();
        if (chk.checked) {
          highlightField(chk.closest('label') || chk, '#10b981');
          filled += 1;
        }
      }
    });

    return filled;
  }

  /**
   * Dedicated BambooHR Application Filler (`*.bamboohr.com/careers/<id>`):
   * Used heavily by Christian/Faith-Based organizations (e.g., Come and See, IJM) and NC mid-market companies!
   */
  async function fillBambooHrApplication() {
    if (!isBambooHrSite()) return 0;
    let filled = 0;

    const fillBb = (selectors, val) => {
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el || el.disabled || el.readOnly || !isVisible(el) || (el.value || '').trim()) continue;
        setVal(el, val);
        el.dispatchEvent(new Event('blur', { bubbles: true }));
        highlightField(el, '#10b981');
        filled += 1;
        return true;
      }
      return false;
    };

    fillBb(['input[name="firstName"]', 'input#firstName', 'input[data-bi-id*="firstName" i]'], P.first);
    fillBb(['input[name="lastName"]', 'input#lastName', 'input[data-bi-id*="lastName" i]'], P.last);
    fillBb(['input[name="email"]', 'input#email', 'input[type="email"]'], P.email);
    fillBb(['input[name="phone"]', 'input#phone', 'input[type="tel"]'], hasCountryCodeDropdown() ? P.phoneLocal : P.phone);
    fillBb(['input[name="streetAddress"]', 'input[name="address"]', 'input[name="address1"]'], P.streetFull);
    fillBb(['input[name="city"]', 'input#city'], P.city);
    fillBb(['input[name="zip"]', 'input[name="postalCode"]', 'input#zip'], P.zip);
    fillBb(['input[name="linkedinUrl"]', 'input[name*="linkedin" i]'], P.linkedin);
    fillBb(['input[name="websiteUrl"]', 'input[name*="website" i]', 'input[name*="portfolio" i]'], P.portfolio);
    fillBb(['input[name="college"]', 'input[name*="school" i]', 'input[name*="university" i]'], P.school);
    fillBb(['input[name="dateAvailable"]', 'input[name*="available" i]'], P.startDate);

    // State & Country native selects or comboboxes on BambooHR
    const stateSel = document.querySelector('select[name="state"], select#state');
    if (stateSel && !stateSel.disabled && isVisible(stateSel)) {
      const chosen = _matchOptionElement(Array.from(stateSel.options || []), ['North Carolina', 'NC']);
      if (chosen && stateSel.value !== chosen.value) {
        stateSel.value = chosen.value;
        stateSel.dispatchEvent(new Event('change', { bubbles: true }));
        highlightField(stateSel, '#10b981');
        filled += 1;
      }
    }
    const countrySel = document.querySelector('select[name="country"], select#country');
    if (countrySel && !countrySel.disabled && isVisible(countrySel)) {
      const chosen = _matchOptionElement(Array.from(countrySel.options || []), ['United States', 'United States of America', 'US']);
      if (chosen && countrySel.value !== chosen.value) {
        countrySel.value = chosen.value;
        countrySel.dispatchEvent(new Event('change', { bubbles: true }));
        highlightField(countrySel, '#10b981');
        filled += 1;
      }
    }
    const eduSel = document.querySelector('select[name="highestEducation"], select[name*="education" i]');
    if (eduSel && !eduSel.disabled && isVisible(eduSel)) {
      const curTxt = (eduSel.options[eduSel.selectedIndex]?.text || '').trim().toLowerCase();
      if (!eduSel.value || /^select|^choose|^--/.test(curTxt)) {
        const chosen = _matchOptionElement(Array.from(eduSel.options || []), ["Master's", "Master's Degree", "Bachelor's", "Bachelor's Degree"]);
        if (chosen) {
          eduSel.value = chosen.value;
          eduSel.dispatchEvent(new Event('change', { bubbles: true }));
          highlightField(eduSel, '#10b981');
          filled += 1;
        }
      }
    }

    return filled;
  }

  /**
   * Dedicated Workable Application Filler (`apply.workable.com/<company>/j/<shortcode>/apply`):
   * Uses Workable's `data-ui` selectors + Cover Letter textarea + Yes/No custom radio buttons + required GDPR consent!
   */
  async function fillWorkableApplication() {
    if (!isWorkableSite()) return 0;
    let filled = 0;

    const fillWk = (selectors, val) => {
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el || el.disabled || el.readOnly || !isVisible(el) || (el.value || '').trim()) continue;
        setVal(el, val);
        el.dispatchEvent(new Event('blur', { bubbles: true }));
        highlightField(el, '#10b981');
        filled += 1;
        return true;
      }
      return false;
    };

    fillWk(['input[data-ui="firstname"]', 'input[name="firstname"]'], P.first);
    fillWk(['input[data-ui="lastname"]', 'input[name="lastname"]'], P.last);
    fillWk(['input[data-ui="email"]', 'input[name="email"]'], P.email);
    fillWk(['input[data-ui="phone"]', 'input[name="phone"]'], hasCountryCodeDropdown() ? P.phoneLocal : P.phone);
    fillWk(['input[data-ui="address"]', 'input[name="address"]'], P.fullAddress);
    fillWk(['input[name="headline"]', 'input[data-ui="headline"]'], 'Master of Engineering Management Candidate at NC State | Product & Operations');
    fillWk(['input[data-ui="linkedin"]', 'input[name*="linkedin" i]'], P.linkedin);
    fillWk(['input[data-ui="website"]', 'input[data-ui="portfolio"]', 'input[name*="website" i]'], P.portfolio);
    fillWk(['input[data-ui="github"]', 'input[name*="github" i]'], P.github);

    if (cachedClText) {
      fillWk(['textarea[name="cover_letter"]', 'textarea[data-ui="cover_letter"]', 'textarea[name="summary"]'], cachedClText);
    }

    // Workable required privacy/GDPR acknowledgment checkboxes
    document.querySelectorAll('input[type="checkbox"]').forEach((chk) => {
      if (chk.disabled || chk.checked) return;
      const lbl = getRichLabel(chk);
      if (isFieldRequired(chk, lbl) && /privacy|gdpr|consent|agree|acknowledge|terms|policy/i.test(lbl)) {
        chk.click();
        if (chk.checked) {
          highlightField(chk.closest('label') || chk, '#10b981');
          filled += 1;
        }
      }
    });

    return filled;
  }

  /**
   * Dedicated iCIMS Application Filler (`*.icims.com/jobs/<id>/...`, works seamlessly inside `#icims_content_iframe`!):
   * - Prefills iCIMS Email Gate on `/login` step (`input#email`)
   * - Fills standard iCIMS candidate profile fields, address, state/country selects, LinkedIn/Portfolio, and EEO!
   */
  async function fillIcimsApplication() {
    if (!isIcimsSite()) return 0;
    let filled = 0;

    const fillIc = (selectors, val) => {
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el || el.disabled || el.readOnly || !isVisible(el) || (el.value || '').trim()) continue;
        setVal(el, val);
        el.dispatchEvent(new Event('blur', { bubbles: true }));
        highlightField(el, '#10b981');
        filled += 1;
        return true;
      }
      return false;
    };

    // iCIMS initial Email Entry / Login gate
    fillIc(['input#email', 'input[name="email"]', 'input[id*="Email" i]:not([type="hidden"])'], P.email);
    fillIc(['input[id*="FirstName" i]', 'input[name*="FirstName" i]'], P.first);
    fillIc(['input[id*="LastName" i]', 'input[name*="LastName" i]'], P.last);
    fillIc(['input[id*="Phone" i]:not([id*="Type" i])', 'input[name*="PhoneNumber" i]', 'input[type="tel"]'], P.phoneLocal);
    fillIc(['input[id*="AddressStreet1" i]', 'input[name*="Address1" i]', 'input[id*="Street1" i]'], P.address1);
    fillIc(['input[id*="AddressStreet2" i]', 'input[name*="Address2" i]', 'input[id*="Street2" i]'], P.address2);
    fillIc(['input[id*="AddressCity" i]', 'input[name*="City" i]'], P.city);
    fillIc(['input[id*="AddressZip" i]', 'input[name*="PostalCode" i]', 'input[name*="Zip" i]'], P.zip);
    fillIc(['input[id*="LinkedIn" i]', 'input[name*="LinkedIn" i]'], P.linkedin);
    fillIc(['input[id*="Website" i]', 'input[id*="Portfolio" i]'], P.portfolio);

    // iCIMS State, Country & Phone Type native <select> elements
    document.querySelectorAll('select').forEach((sel) => {
      if (sel.disabled || !isVisible(sel)) return;
      const curTxt = (sel.options[sel.selectedIndex]?.text || '').trim().toLowerCase();
      if (sel.value && curTxt && !/^select|^choose|^--|^please|make a selection/.test(curTxt)) return;
      const lbl = `${sel.id} ${sel.name} ${getRichLabel(sel)}`.toLowerCase();
      let cands = null;
      if (/phone.*type/.test(lbl)) cands = ['Mobile', 'Cell', 'Personal'];
      else if (/\bstate\b|province|region/.test(lbl)) cands = ['North Carolina', 'NC'];
      else if (/\bcountry\b/.test(lbl) && !/citizenship/.test(lbl)) cands = ['United States', 'United States of America', 'USA'];
      if (!cands) return;
      const chosen = _matchOptionElement(Array.from(sel.options || []), cands);
      if (chosen) {
        sel.value = chosen.value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        highlightField(sel, '#10b981');
        filled += 1;
      }
    });

    return filled;
  }

  /**
   * Dedicated Oracle Cloud HCM Recruiting Filler (`*.fa.*.oraclecloud.com/hcmUI/CandidateExperience/...`):
   * - Stage A (`/apply/email`): prefills `#primary-email-0` / `name="primary-email"` + checks hidden `0x0` `#legal-disclaimer-checkbox`
   *   via `.apply-flow-input-checkbox__button` (without triggering the Terms modal link!)
   * - Stage B (`/apply/section/<N>`): fills Contact Info, STRICT TOP-DOWN Cascading Address (Country -> Street -> State -> City -> ZIP
   *   so Oracle's geo-lookup never overwrites City/State!), Websites, E-Signature + Today's Date, and required consent checkboxes!
   */
  async function fillOracleCloudApplication() {
    if (!isOracleCloudSite()) return 0;
    let filled = 0;

    const fillOrc = (selectors, val) => {
      for (const sel of selectors) {
        const el = qsDeep(sel);
        if (!el || el.disabled || el.readOnly || !isVisible(el) || (el.value || '').trim()) continue;
        if ((el.getAttribute('role') || '').toLowerCase() === 'combobox') continue;
        el.focus();
        setVal(el, val);
        el.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
        el.dispatchEvent(new Event('focusout', { bubbles: true, composed: true }));
        highlightField(el, '#10b981');
        filled += 1;
        return true;
      }
      return false;
    };

    const fillOrcDropdownByLabel = async (labelRx, excludeRx, candidates, searchQueries = []) => {
      const cbs = qsaDeep('input[role="combobox"], input.cx-select-input').filter((cb) => {
        if (cb.disabled || !isComboboxVisible(cb) || hasComboboxValue(cb)) return false;
        const lbl = `${cb.id} ${cb.name} ${getRichLabel(cb)}`.toLowerCase();
        return labelRx.test(lbl) && (!excludeRx || !excludeRx.test(lbl));
      });
      for (const cb of cbs) {
        if (await selectComboboxOption(cb, candidates, { search: searchQueries, openFirst: true })) {
          filled += 1;
          return true;
        }
      }
      const sels = qsaDeep('select').filter((s) => {
        if (s.disabled || !isVisible(s)) return false;
        const curTxt = (s.options[s.selectedIndex]?.text || '').trim().toLowerCase();
        if (s.value && curTxt && !/^select|^choose|^--|^please/.test(curTxt)) return false;
        const lbl = `${s.id} ${s.name} ${getRichLabel(s)}`.toLowerCase();
        return labelRx.test(lbl) && (!excludeRx || !excludeRx.test(lbl));
      });
      for (const sel of sels) {
        const chosen = _matchOptionElement(Array.from(sel.options || []), candidates);
        if (chosen) {
          sel.value = chosen.value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          highlightField(sel, '#10b981');
          filled += 1;
          return true;
        }
      }
      return false;
    };

    // 1. Email Gate + Contact Info
    fillOrc(
      [
        'input#primary-email-0',
        'input[name="primary-email"]',
        'input[name="email"]',
        'input[id*="email" i][type="email"]',
        'input[data-qa="emailInput"]',
      ],
      P.email,
    );
    fillOrc(['input[name="firstName"]', 'input[name="first-name"]', 'input[id*="first-name" i]', 'input[id*="firstName" i]'], P.first);
    fillOrc(['input[name="lastName"]', 'input[name="last-name"]', 'input[id*="last-name" i]', 'input[id*="lastName" i]'], P.last);

    // Phone country code / type / number
    await fillOrcDropdownByLabel(/phone.*type|device\s*type/, null, ['Mobile', 'Cell', 'Home Mobile', 'Personal'], ['Mobile']);
    fillOrc(
      ['input[name="phoneNumber"]', 'input[name="phone-number"]', 'input[id*="phone-number" i]', 'input[id*="phoneNumber" i]', 'input[type="tel"]'],
      hasCountryCodeDropdown() ? P.phoneLocal : P.phone,
    );

    // 2. ORACLE CLOUD `address-form-v2` + `geo-hierarchy` ADDRESS ENGINE
    // Uses Oracle's exact `Vx` autocomplete attributes (`country-name`, `address-line1`, `address-line2`, `address-level1`, `address-level2`, `postal-code`),
    // Oracle Maps auto-suggest (`geo-hierarchy-oracle-maps-element`), and `geo-hierarchy-search-form-element-v2` (`setParentFormElements` via ZIP 27606)
    // WITHOUT triggering `clearChildFormElements()` on already-populated fields!
    const findOrcAddrCb = (autoCompleteVal, labelRx, excludeRx = null) =>
      qsaDeep('input[role="combobox"], input.cx-select-input').find((cb) => {
        if (cb.disabled || !isComboboxVisible(cb) || hasComboboxValue(cb)) return false;
        const ac = (cb.getAttribute('autocomplete') || '').toLowerCase();
        if (autoCompleteVal && ac === autoCompleteVal) return true;
        const lbl = `${cb.id} ${cb.name} ${ac} ${getRichLabel(cb)}`.toLowerCase();
        return labelRx.test(lbl) && (!excludeRx || !excludeRx.test(lbl));
      }) || null;

    // 2a. Country first (so Oracle renders US address hierarchy!)
    const countryCb = findOrcAddrCb('country-name', /\bcountry\b/, /citizenship|phone|code|birth/);
    let pickedCountry = false;
    if (countryCb) {
      pickedCountry = await selectComboboxOption(countryCb, ['United States', 'United States of America', 'USA'], {
        search: ['United States'],
        openFirst: true,
      });
      if (pickedCountry) {
        filled += 1;
        await sleep(500);
      }
    } else {
      pickedCountry = await fillOrcDropdownByLabel(
        /\bcountry\b/,
        /citizenship|phone|code|birth/,
        ['United States', 'United States of America', 'USA'],
        ['United States'],
      );
      if (pickedCountry) await sleep(500);
    }

    // 2b. Address Line 1: handle BOTH `geo-hierarchy-oracle-maps-element` (`cx-select-input--auto-suggest`) AND plain text input!
    const addr1Cb = findOrcAddrCb('address-line1', /address\s*(?:line\s*)?1|street\s*address/);
    if (addr1Cb) {
      const pickedMaps = await selectComboboxOption(
        addr1Cb,
        ['1511 Graduate Ln, Raleigh, NC 27606', '1511 Graduate Ln, Raleigh, NC', '1511 Graduate Ln'],
        {
          search: ['1511 Graduate Ln, Raleigh, NC 27606', '1511 Graduate Ln, Raleigh'],
          isAsync: true,
          openFirst: false,
        },
      );
      if (pickedMaps) {
        filled += 1;
        // Wait cleanly for Oracle Maps `addressPopulateCallback` to auto-populate State, County, City & ZIP!
        await sleep(1100);
      } else if (!(addr1Cb.value || '').trim()) {
        addr1Cb.focus();
        setVal(addr1Cb, P.address1);
        addr1Cb.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
        highlightField(addr1Cb, '#10b981');
        filled += 1;
      }
    } else {
      fillOrc(
        [
          'input[autocomplete="address-line1"]',
          'input[name="addressLine1"]',
          'input[name="address-line-1"]',
          'input[id*="address-line-1" i]',
          'input[id*="addressLine1" i]',
        ],
        P.address1,
      );
    }

    // 2c. Address Line 2
    fillOrc(
      [
        'input[autocomplete="address-line2"]',
        'input[name="addressLine2"]',
        'input[name="address-line-2"]',
        'input[id*="address-line-2" i]',
        'input[id*="addressLine2" i]',
      ],
      P.address2,
    );

    // 2d. Try Postal Code (`27606`) combobox FIRST if empty: Oracle's `geo-hierarchy-search-form-element-v2` `onChange`
    // calls `setParentFormElements()` and auto-populates State (`NC`), County (`Wake`), and City (`Raleigh`) in one clean shot!
    const zipCbFirst = findOrcAddrCb('postal-code', /postal|zip/);
    if (zipCbFirst) {
      const pickedZipEarly = await selectComboboxOption(zipCbFirst, [P.zip], {
        search: [P.zip],
        isAsync: true,
        openFirst: false,
      });
      if (pickedZipEarly) {
        filled += 1;
        await sleep(900);
      }
    }

    // 2e. Fill ONLY whichever of State (`NC`) -> County (`Wake`) -> City (`Raleigh`) -> ZIP (`27606`) is STILL empty
    // (skipping already-populated fields so Oracle's `clearChildFormElements()` NEVER wipes child fields!)
    const stateCb = findOrcAddrCb('address-level1', /\bstate\b|province|\bregion2\b/, /united\s+states/);
    if (stateCb) {
      if (await selectComboboxOption(stateCb, ['NC', 'North Carolina'], { search: ['NC', 'North Carolina'], isAsync: true, openFirst: true })) {
        filled += 1;
        await sleep(450);
      }
    } else {
      const pickedStateSel = await fillOrcDropdownByLabel(/\bstate\b|province|\bregion2\b/, /united\s+states/, ['NC', 'North Carolina'], ['NC', 'North Carolina']);
      if (pickedStateSel) await sleep(450);
    }

    const countyCb = findOrcAddrCb(null, /\bcounty\b|\bregion1\b/);
    if (countyCb) {
      if (await selectComboboxOption(countyCb, ['Wake', 'Wake County'], { search: ['Wake'], isAsync: true, openFirst: true })) {
        filled += 1;
        await sleep(350);
      }
    }

    const cityCb = findOrcAddrCb('address-level2', /\bcity\b|town/);
    if (cityCb) {
      if (await selectComboboxOption(cityCb, ['Raleigh', 'Raleigh, NC'], { search: ['Raleigh'], isAsync: true, openFirst: false })) {
        filled += 1;
        await sleep(350);
      }
    } else {
      fillOrc(['input[autocomplete="address-level2"]', 'input[name="city"]', 'input[id*="city" i]'], P.city);
    }

    const zipCbLate = findOrcAddrCb('postal-code', /postal|zip/);
    if (zipCbLate) {
      if (await selectComboboxOption(zipCbLate, [P.zip], { search: [P.zip], isAsync: true, openFirst: false })) {
        filled += 1;
      }
    } else {
      fillOrc(
        [
          'input[autocomplete="postal-code"]',
          'input[name="postalCode"]',
          'input[name="postal-code"]',
          'input[id*="postal-code" i]',
          'input[id*="postalCode" i]',
          'input[id*="zip" i]',
        ],
        P.zip,
      );
    }

    // 3. Websites / Profiles
    fillOrc(['input[id*="linkedin" i]', 'input[name*="linkedin" i]'], P.linkedin);
    fillOrc(['input[id*="website" i]', 'input[id*="portfolio" i]', 'input[name*="website" i]'], P.portfolio);
    fillOrc(['input[id*="github" i]', 'input[name*="github" i]'], P.github);

    // 4. Oracle E-Signature (Full Name + Today's Date)
    const now = new Date();
    const todayUs = `${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}/${now.getFullYear()}`;
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    qsaDeep('input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button])').forEach((inp) => {
      if (inp.disabled || inp.readOnly || !isVisible(inp) || (inp.value || '').trim()) return;
      const ctx = `${getSectionHeading(inp)} ${getRichLabel(inp)}`.toLowerCase();
      if (/e-?signature|electronic\s+signature/.test(ctx)) {
        if (/\bdate\b/.test(ctx)) {
          setVal(inp, inp.type === 'date' ? todayIso : todayUs);
          inp.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
          highlightField(inp, '#10b981');
          filled += 1;
        } else if (/full\s*name|legal\s*name|signature|\bname\b/.test(ctx)) {
          setVal(inp, P.full);
          inp.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
          highlightField(inp, '#10b981');
          filled += 1;
        }
      }
    });

    // 5. Oracle Cloud legal / terms / privacy checkboxes (uses clickCheckboxReliable so hidden 0x0 `.input-row__hidden-control` clicks `.apply-flow-input-checkbox__button`!)
    for (const chk of qsaDeep('input[type="checkbox"]')) {
      if (chk.disabled || chk.checked) continue;
      const lbl = `${chk.id} ${getRichLabel(chk)}`;
      if (/legal-disclaimer|terms|privacy|agree|acknowledge|legal\s+disclaimer|consent/i.test(lbl) && !/marketing|newsletter|opt-?out/i.test(lbl)) {
        if (await clickCheckboxReliable(chk)) {
          filled += 1;
        }
      }
    }

    return filled;
  }

  /**
   * Deterministic Work Experience Date Filler & Repair (Oracle Cloud HCM, Workday, Greenhouse, SmartRecruiters):
   * Matches each parsed Experience card strictly by its Employer/Company name against Nitin's real resume dates,
   * filling blank Start/End Month+Year/Date inputs AND repairing any Start Dates previously polluted with `2027` / `May 11, 2027`!
   */
  async function fillKnownExperienceDates() {
    let filled = 0;
    const KNOWN_EXPS = [
      {
        rx: /carmichael|nc\s*state|north\s*carolina\s*state/i,
        startMonth: 'August',
        startMonthShort: 'Aug',
        startMonthNum: '08',
        startYear: '2025',
        current: true,
      },
      {
        rx: /\bamdocs\b/i,
        startMonth: 'August',
        startMonthShort: 'Aug',
        startMonthNum: '08',
        startYear: '2023',
        endMonth: 'July',
        endMonthShort: 'Jul',
        endMonthNum: '07',
        endYear: '2025',
        current: false,
      },
      {
        rx: /\becbee\b/i,
        startMonth: 'November',
        startMonthShort: 'Nov',
        startMonthNum: '11',
        startYear: '2022',
        endMonth: 'May',
        endMonthShort: 'May',
        endMonthNum: '05',
        endYear: '2023',
        current: false,
      },
      {
        rx: /dreams?\s*clues/i,
        startMonth: 'April',
        startMonthShort: 'Apr',
        startMonthNum: '04',
        startYear: '2022',
        endMonth: 'May',
        endMonthShort: 'May',
        endMonthNum: '05',
        endYear: '2022',
        current: false,
      },
    ];

    const isEmployerInput = (inp) => {
      if (!inp || inp.disabled || !isVisible(inp)) return false;
      const lbl = getRichLabel(inp).toLowerCase();
      return /\bemployer\b|\bcompany\b|organization|employer\s*name/.test(lbl) && !/school|university|institution|degree/.test(lbl);
    };

    const empInputs = qsaDeep('input[type="text"], input:not([type])').filter(
      (inp) => isEmployerInput(inp) && (inp.value || '').trim().length > 0,
    );

    const setMonthOrYearField = async (el, candidates, rawTextVal, repairPolluted = false) => {
      if (!el || el.disabled || el.readOnly) return false;
      const isCb = (el.getAttribute('role') || '').toLowerCase() === 'combobox' || el.classList?.contains('cx-select-input');
      const curVal = (el.value || '').trim();
      const isPolluted = repairPolluted && /2027|may\s+11/i.test(curVal);
      if (isCb) {
        if (!isComboboxVisible(el)) return false;
        if (hasComboboxValue(el) && !isPolluted) return false;
        if (isPolluted) {
          const clr = qsDeep('button.icon-clear, .icon-clear, button[aria-label*="Clear" i]', getComboboxContainer(el));
          if (clr) {
            clr.click();
            await sleep(120);
          }
        }
        return await selectComboboxOption(el, candidates, { search: [candidates[0]], openFirst: true });
      }
      if (el.tagName === 'SELECT') {
        if (!isVisible(el)) return false;
        const curTxt = (el.options[el.selectedIndex]?.text || '').trim();
        if (el.value && curTxt && !/^select|^choose|^--|^please/i.test(curTxt) && !(repairPolluted && /2027/i.test(curTxt))) return false;
        const chosen = _matchOptionElement(Array.from(el.options || []), candidates);
        if (chosen) {
          el.value = chosen.value;
          el.dispatchEvent(new Event('change', { bubbles: true }));
          highlightField(el, '#10b981');
          return true;
        }
        return false;
      }
      if (!isVisible(el)) return false;
      if (curVal && !isPolluted) return false;
      setVal(el, rawTextVal);
      el.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
      highlightField(el, '#10b981');
      return true;
    };

    for (const empInp of empInputs) {
      const empVal = (empInp.value || '').trim();
      const match = KNOWN_EXPS.find((k) => k.rx.test(empVal));
      if (!match) continue;

      // Walk up to the tightest Experience card wrapping THIS employer + its date fields (and NEVER a second employer!)
      let card = getParentDeep(empInp);
      let bestCard = null;
      for (let d = 0; card && d < 9; d++) {
        const innerEmps = qsaDeep('input[type="text"], input:not([type])', card).filter(isEmployerInput);
        if (innerEmps.length > 1) break;
        const hasDates = qsaDeep('.datepicker-row, input, select', card).some((n) => {
          const l = `${n.getAttribute?.('aria-label') || ''} ${getRichLabel(n)}`.toLowerCase();
          return /start\s*date|end\s*date|from\s*date|to\s*date/.test(l);
        });
        if (hasDates && innerEmps.length === 1) bestCard = card;
        card = getParentDeep(card);
      }
      if (!bestCard) continue;
      // Never touch an Education card that happens to mention NC State
      if (qsaDeep('input, select, button', bestCard).some((n) => /\bdegree\b|\bgpa\b|\bschool\b/i.test(getRichLabel(n)))) continue;

      // If current role (NC State Carmichael), ensure "I currently work here" / "Current Job" checkbox is checked
      if (match.current) {
        for (const chk of qsaDeep('input[type="checkbox"]', bestCard)) {
          if (!chk.disabled && !chk.checked && /current|present|still\s+work/i.test(getRichLabel(chk))) {
            if (await clickCheckboxReliable(chk)) {
              filled += 1;
              await sleep(160);
            }
          }
        }
      }

      // Fill / repair Start Date and End Date controls inside this single Experience card
      const dateControls = qsaDeep(
        'input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]), select',
        bestCard,
      );
      for (const ctrl of dateControls) {
        const lbl = getRichLabel(ctrl).toLowerCase();
        const isStart = /\bstart\s*date\b|\bfrom\s*date\b|^from\b/.test(lbl);
        const isEnd = !isStart && /\bend\s*date\b|\bto\s*date\b|^to\b/.test(lbl);
        if (!isStart && !isEnd) continue;
        if (isEnd && match.current) continue;

        const mName = isStart ? match.startMonth : match.endMonth;
        const mShort = isStart ? match.startMonthShort : match.endMonthShort;
        const mNum = isStart ? match.startMonthNum : match.endMonthNum;
        const yr = isStart ? match.startYear : match.endYear;
        if (!mName || !yr) continue;

        const isMonthPart = /\bmonth\b/.test(lbl) || Boolean(closestDeep(ctrl, '.datepicker-row__input--month'));
        const isYearPart = /\byear\b/.test(lbl) || Boolean(closestDeep(ctrl, '.datepicker-row__input--year'));
        const isDayPart = /\bday\b/.test(lbl) || Boolean(closestDeep(ctrl, '.datepicker-row__input--day'));

        if (isMonthPart) {
          if (await setMonthOrYearField(ctrl, [mName, mShort, mNum, String(Number(mNum))], mNum, true)) filled += 1;
        } else if (isYearPart) {
          if (await setMonthOrYearField(ctrl, [yr], yr, true)) filled += 1;
        } else if (isDayPart) {
          if (await setMonthOrYearField(ctrl, ['01', '1'], '01', true)) filled += 1;
        } else {
          const ph = (ctrl.getAttribute('placeholder') || '').toLowerCase();
          const formatted =
            ctrl.type === 'date'
              ? `${yr}-${mNum}-01`
              : ctrl.type === 'month'
                ? `${yr}-${mNum}`
                : /dd/.test(ph)
                  ? `${mNum}/01/${yr}`
                  : `${mNum}/${yr}`;
          if (await setMonthOrYearField(ctrl, [formatted], formatted, true)) filled += 1;
        }
      }
    }
    return filled;
  }

  async function selectComboboxOption(cb, targetCandidates, optsOrSearch = {}) {
    let candidates = (Array.isArray(targetCandidates) ? targetCandidates : [targetCandidates])
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    if (!candidates.length) return false;

    const optsCfg = typeof optsOrSearch === 'string' ? { search: optsOrSearch ? [optsOrSearch] : [] } : optsOrSearch || {};
    let searchListRaw = Array.isArray(optsCfg.search)
      ? optsCfg.search
      : optsCfg.search
        ? [optsCfg.search]
        : [];

    const isSplLocation = Boolean(closestDeep(cb, 'spl-autocomplete[data-test="location-autocomplete"]'));
    // Location comboboxes:
    // - SmartRecruiters returns "Raleigh, NC, US" when searching "Raleigh"
    // - Greenhouse Geocode API returns 0 options for "Raleigh, NC", but returns "Raleigh, North Carolina, United States" for "Raleigh, North Carolina"
    const cbLabelLow = getRichLabel(cb).toLowerCase();
    const isLocationCb =
      isSplLocation ||
      (cb.id || '').toLowerCase() === 'candidate-location' ||
      (/location\s*\(city\)|candidate[-_ ]?location|^location\s*\*?(?:\s*\||$)/.test(cbLabelLow) && !/relocat/.test(cbLabelLow));
    if (isLocationCb && candidates.some((c) => /raleigh/i.test(c))) {
      if (isSplLocation) {
        candidates = Array.from(new Set(['Raleigh, NC, US', 'Raleigh, NC', 'Raleigh, North Carolina, United States', ...candidates]));
        searchListRaw = Array.from(new Set(['Raleigh', 'Raleigh, NC', ...searchListRaw]));
      } else {
        candidates = Array.from(new Set(['Raleigh, North Carolina, United States', 'Raleigh, North Carolina', ...candidates]));
        searchListRaw = Array.from(
          new Set([
            'Raleigh, North Carolina',
            'Raleigh',
            ...searchListRaw.filter((q) => !/^raleigh,?\s*nc$/i.test(String(q || '').trim())),
          ]),
        );
      }
    }

    const toggleBtn = getComboboxToggleBtn(cb);
    const splStatic = isSplStaticCombobox(cb);
    const isAsyncOnly = !splStatic && (Boolean(optsCfg.isAsync) || isLocationCb || !toggleBtn);
    const tryOpenFirst = splStatic || (optsCfg.openFirst !== false && !isAsyncOnly);

    try {
      cb.scrollIntoView({ behavior: 'instant', block: 'center' });
    } catch {}

    const clickOptionCleanly = async (chosen) => {
      const chosenTxt = getOptionText(chosen).trim().toLowerCase();
      const lbBefore = getComboboxListbox(cb);
      const innerClickable = chosen.querySelector?.('button, a');
      const clickTarget = innerClickable || chosen;
      try {
        clickTarget.scrollIntoView({ behavior: 'instant', block: 'nearest' });
      } catch {}
      try {
        clickTarget.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, cancelable: true }));
      } catch {}
      clickTarget.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true }));
      clickTarget.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, composed: true, cancelable: true }));
      clickTarget.click();
      await sleep(200);

      const checkSelected = () => {
        if (hasComboboxValue(cb)) return true;
        const curV = (cb.value || '').trim().toLowerCase();
        if (curV && chosenTxt && (curV === chosenTxt || curV.includes(chosenTxt) || chosenTxt.includes(curV))) return true;
        if (lbBefore && !getComboboxListbox(cb) && curV) return true;
        return false;
      };

      // Verify selection committed! If not (e.g. focused React-Select or Oracle cx-select item), retry outer item or press Enter.
      if (!checkSelected() && innerClickable && innerClickable !== chosen) {
        chosen.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true }));
        chosen.click();
        await sleep(160);
      }
      if (!checkSelected() && (chosen.classList?.contains('select__option--is-focused') || chosen.classList?.contains('cx-select__list-item--active') || isOracleCloudSite())) {
        cb.focus();
        cb.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, composed: true, cancelable: true }));
        await sleep(170);
      }

      const selectedOk = checkSelected();
      if (selectedOk) {
        highlightField(cb, '#10b981');
      }
      // Close menu cleanly ONLY if still open (critical for Oracle Preact `cx-select`, where Escape when closed WIPES the value!)
      if (getComboboxListbox(cb) || cb.getAttribute('aria-expanded') === 'true') {
        await closeComboboxMenu(cb);
      }
      return selectedOk;
    };

    // Pass 1: Open WITHOUT typing first (prevents apostrophe/wording mismatches from filtering options down to "No options"!)
    if (tryOpenFirst) {
      await openComboboxMenu(cb);
      let opts = [];
      for (let i = 0; i < (isOracleCloudSite() ? 6 : 4); i++) {
        opts = readComboboxOptionsFor(cb);
        if (opts.length > 0) break;
        await sleep(110);
      }
      if (opts.length > 0) {
        const chosen = _matchOptionElement(opts, candidates);
        if (chosen && (await clickOptionCleanly(chosen))) return true;
      }
    }

    // Pass 2: Type search queries via `typeIntoCombobox` (handles async geocode Location, remote Greenhouse Schools, 244-option Country, Oracle auto-suggest)
    const rawQueries = Array.from(
      new Set(
        [
          ...searchListRaw,
          ...candidates.filter((c) => c.length <= 52 && !(isLocationCb && /^raleigh,?\s*nc$/i.test(c))),
        ]
          .map((q) => String(q || '').trim())
          .filter(Boolean),
      ),
    );
    // Avoid infinite/repetitive typing loops on static dropdowns (cap Pass 2 to 3 concise queries if Pass 1 already tried opening!)
    const queries = tryOpenFirst && isOracleCloudSite() ? rawQueries.slice(0, 3) : rawQueries;

    for (const q of queries) {
      if (!isLocationCb && !getComboboxListbox(cb)) await openComboboxMenu(cb);
      await typeIntoCombobox(cb, q);

      // Oracle `geo-hierarchy` debounces async API lookups by 500ms before fetching, so poll up to ~3.3s!
      const maxPolls =
        isAsyncOnly ||
        (isOracleCloudSite() &&
          (cb.classList?.contains('cx-select-input--auto-suggest') ||
            /address|postal|zip|city|state|county|country|raleigh|27606|graduate|wake|\bnc\b/i.test(`${cbLabelLow} ${q}`))) ||
        /raleigh|north carolina|university|college|school|institute|united states/i.test(q)
          ? 14
          : 6;
      let opts = [];
      for (let p = 0; p < maxPolls; p++) {
        await sleep(240);
        opts = readComboboxOptionsFor(cb);
        if (opts.length > 0) {
          const quickMatch = _matchOptionElement(opts, [...candidates, q]);
          if (quickMatch && (await clickOptionCleanly(quickMatch))) return true;
        }
        if (p >= 5 && hasComboboxNoOptionsMsg(cb)) break;
      }

      if (opts.length > 0) {
        const chosen = _matchOptionElement(opts, [...candidates, q]);
        if (chosen && (await clickOptionCleanly(chosen))) return true;
      }
      await typeIntoCombobox(cb, '');
      await sleep(110);
    }

    await typeIntoCombobox(cb, '');
    await closeComboboxMenu(cb);
    return false;
  }

  async function executeAiActions(actions) {
    let count = 0;
    for (const act of actions || []) {
      if (!act?.id || !act?.action) continue;
      const val = String(act.value || '').trim();
      const nodes = qsaDeep(`[data-toby-id="${CSS.escape(act.id)}"]`);
      if (!nodes.length) continue;
      const el = nodes[0];

      try {
        if (act.action === 'type' && val) {
          const isWdPrompt =
            el.getAttribute('data-automation-id') === 'searchBox' ||
            Boolean(closestDeep(el, '[data-automation-id="multiSelectContainer"], [data-automation-id*="prompt"]'));
          if (isWdPrompt) {
            const cands = [val, ...(Array.isArray(act.fallbacks) ? act.fallbacks : [])];
            if (await selectWorkdayPromptOption(el, cands)) count += 1;
          } else if ((el.getAttribute('role') || '').toLowerCase() === 'combobox' || el.classList?.contains('cx-select-input')) {
            // NEVER plain-type + blur on a React-Select / Oracle cx-select combobox! Always select from its dropdown!
            const cands = [val, ...(Array.isArray(act.fallbacks) ? act.fallbacks : [])];
            const splStatic = isSplStaticCombobox(el);
            const isAsyncCb = !splStatic && (/candidate-location|school--/i.test(el.id || '') || el.classList?.contains('cx-select-input--auto-suggest') || !getComboboxToggleBtn(el));
            if (
              await selectComboboxOption(el, cands, {
                search: act.search ? [act.search] : [],
                isAsync: isAsyncCb,
                openFirst: splStatic || !isAsyncCb,
              })
            ) {
              count += 1;
            }
          } else if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
            if (closestDeep(el, 'spl-input, spl-textarea')) {
              setSrVal(el, val);
            } else {
              setVal(el, val);
              el.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
            }
            highlightField(el, '#10b981');
            count += 1;
          }
        } else if (act.action === 'select' && val) {
          const cands = [val, ...(Array.isArray(act.fallbacks) ? act.fallbacks : [])];
          if (el.tagName === 'SELECT') {
            const chosen = _matchOptionElement(Array.from(el.options || []), cands);
            if (chosen) {
              el.value = chosen.value;
              el.dispatchEvent(new Event('change', { bubbles: true }));
              highlightField(el, '#10b981');
              count += 1;
            }
          } else if (el.tagName === 'BUTTON' || el.getAttribute('aria-haspopup') === 'listbox') {
            if (await selectListboxButtonOption(el, cands)) count += 1;
          } else if (
            el.getAttribute('data-automation-id') === 'searchBox' ||
            Boolean(el.closest('[data-automation-id="multiSelectContainer"], [data-automation-id*="prompt"]'))
          ) {
            if (await selectWorkdayPromptOption(el, cands)) count += 1;
          } else if ((el.getAttribute('role') || '').toLowerCase() === 'combobox' || el.classList?.contains('cx-select-input')) {
            const splStatic = isSplStaticCombobox(el);
            const isAsyncCb = !splStatic && (/candidate-location|school--/i.test(el.id || '') || el.classList?.contains('cx-select-input--auto-suggest') || !getComboboxToggleBtn(el));
            const ok = await selectComboboxOption(el, cands, {
              search: act.search ? [act.search] : [],
              isAsync: isAsyncCb,
              openFirst: splStatic || !isAsyncCb,
            });
            if (ok) count += 1;
          }
        } else if (act.action === 'click' && val) {
          const cands = [val, ...(Array.isArray(act.fallbacks) ? act.fallbacks : [])];
          const targetLower = val.toLowerCase();
          const isRadioNode =
            el.type === 'radio' ||
            (el.getAttribute?.('role') || '').toLowerCase() === 'radio' ||
            el.tagName === 'SPL-RADIO' ||
            el.tagName === 'SPL-RADIO-BUTTON';
          if (isRadioNode) {
            const optWraps = nodes.map((r) => ({ rad: r, innerText: getRadioOptionText(r) }));
            const matchedOpt = _matchOptionElement(optWraps, cands);
            if (matchedOpt?.rad && (await clickRadioReliable(matchedOpt.rad))) {
              count += 1;
            }
          } else {
            const btns = getPillButtons(el);
            const btnWraps = btns.map((b) => ({ btn: b, innerText: getPillButtonText(b) }));
            const matchWrap =
              _matchOptionElement(btnWraps, cands) ||
              btnWraps.find((w) => w.innerText.toLowerCase() === targetLower);
            if (matchWrap?.btn) {
              await clickPillButtonReliable(matchWrap.btn, el);
              count += 1;
            }
          }
        } else if (act.action === 'check' && el.type === 'checkbox' && !el.checked) {
          if (_isForbiddenDemographicCheckbox(getRichLabel(el), getSectionHeading(el))) continue;
          if (await clickCheckboxReliable(el)) count += 1;
        }
      } catch {}
    }
    return count;
  }

  function fillMotivationTextareasFromCoverLetter() {
    if (!cachedClText) return 0;
    const candidates = [];
    qsaDeep('textarea').forEach((ta) => {
      if (ta.disabled || ta.readOnly || !isVisible(ta) || (ta.value || '').trim().length > 0) return;
      const lbl = getRichLabel(ta);
      const hint = getFieldHint(ta);
      const ctx = `${lbl} ${hint}`.toLowerCase();
      if (
        /\bwhy\b|want\s+to\s+work|interested\s+in|excites?\s+you|cover\s*letter|additional\s+info|anything\s+else|tell\s+us\s+about\s+yourself|motivation/.test(
          ctx,
        ) &&
        !/referral|salary|pronoun|address|phone/.test(ctx)
      ) {
        const isPrimaryWhy = /\bwhy\b|want\s+to\s+work|interested\s+in|excites?\s+you/.test(ctx);
        const isReq = isFieldRequired(ta, lbl);
        candidates.push({ ta, isPrimaryWhy, isReq });
      }
    });
    if (!candidates.length) return 0;
    // Prioritize required "Why <Company>?" boxes first so we don't duplicate the exact same text into an optional "Additional Information" box!
    candidates.sort((a, b) => Number(b.isReq) - Number(a.isReq) || Number(b.isPrimaryWhy) - Number(a.isPrimaryWhy));
    let count = 0;
    let usedCoverLetter = false;
    for (const item of candidates) {
      if (usedCoverLetter && !item.isReq) continue;
      if (closestDeep(item.ta, 'spl-textarea')) {
        setSrVal(item.ta, cachedClText);
      } else {
        setVal(item.ta, cachedClText);
        item.ta.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
      }
      highlightField(item.ta, '#10b981');
      count += 1;
      usedCoverLetter = true;
    }
    return count;
  }

  // High-confidence deterministic filler (runs LOCAL-FIRST before Gemini so standard forms cost $0 & finish in ~1s,
  // AND serves as full offline fallback with includeEssays/includeSalary when cloud AI is unavailable!)
  async function runOfflineFallbackFill(opts = {}) {
    const includeEssays = opts.includeEssays !== false;
    const includeSalary = opts.includeSalary !== false;
    const hasCountry = hasCountryCodeDropdown();
    let count = 0;
    if (includeEssays) {
      count += fillMotivationTextareasFromCoverLetter();
    }
    qsaDeep(
      'input:not([type=hidden]):not([type=file]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]):not([type=password])',
    ).forEach((el) => {
        if (el.disabled || el.readOnly || !isVisible(el) || (el.value || '').trim()) return;
        if ((el.getAttribute('role') || '').toLowerCase() === 'combobox' || el.classList?.contains('cx-select-input') || (el.id || '').includes('iti-')) return;
        const h = getRichLabel(el).toLowerCase();
        let val = null;
        if (/first name|\bfname\b|given name/.test(h)) val = P.first;
        else if (/last name|\blname\b|family name|surname/.test(h)) val = P.last;
        else if (
          /full name|legal name/.test(h) ||
          (/^name\b|\bname\s*\*/.test(h) && !/first|last|middle|preferred|company|employer|school|university|referr|user|file|document|account/.test(h))
        ) {
          val = P.full;
        }
        else if (/email/.test(h)) val = P.email;
        else if (/phone|mobile/.test(h)) val = hasCountry ? P.phoneLocal : P.phone;
        else if (/linkedin/.test(h)) val = P.linkedin;
        else if (/github/.test(h)) val = P.github;
        else if (/portfolio|website|personal site|\burl\b/.test(h) && !/facebook|twitter|\bx\s*\(fka/i.test(h)) val = P.portfolio;
        // CRITICAL ORDER: Check Postal/ZIP, County, City, State BEFORE generic `\baddress\b`!
        // (Workday IDs like `address--postalCode` contain `\baddress\b` due to `--` and previously got street address!)
        else if (/postal|zip/.test(h)) val = P.zip;
        else if (/\bcounty\b/.test(h) && !/\bcountry\b/.test(h)) val = P.county;
        else if (/\bcity\b/.test(h)) val = P.city;
        else if (/\bstate\b|province/.test(h) && !/united\s+states/.test(h)) val = P.state;
        else if (/address\s*(?:line\s*)?2|apt|apartment|suite|unit\b/.test(h)) val = P.address2;
        else if (
          /address\s*(?:line\s*)?1|street\s*address|mailing\s*address|home\s*address|\baddress\b/.test(h) &&
          !/postal|zip|city|county|state|province|country|email/.test(h)
        ) {
          val = P.address1;
        }
        else if (/pronoun/.test(h)) val = P.pronouns;
        else if (/citizenship|country\s+of\s+citizenship/.test(h)) val = P.citizenship;
        else if (
          /available\s+to\s+start|earliest\s+(?:possible\s+|available\s+)?start|when\s+can\s+you\s+start|desired\s+start\s*date|anticipated\s+start\s*date|preferred\s+start\s*date/.test(h) ||
          (/start\s*date/.test(h) &&
            !/experien|employ|work\s+history|educat|school|job\s+history|career|position\s+held|previous\s+role/.test(
              getSectionHeading(el).toLowerCase(),
            ) &&
            !closestDeep(el, 'experience-form, education-form, .datepicker-row, [data-automation-id*="workExperience"], [data-automation-id*="education"]'))
        ) {
          val = el.type === 'date' ? P.startDateIso : P.startDate;
        }
        else if (/minimum\s+(?:salary|compensation|pay|base)/.test(h)) val = P.salaryMin;
        else if (includeSalary && /salary|compensation|desired\s+pay/.test(h)) val = el.type === 'number' ? P.salaryNum : P.salaryRange;
        if (val) {
          if (closestDeep(el, 'spl-input')) {
            setSrVal(el, val);
          } else {
            setVal(el, val);
            el.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
          }
          highlightField(el, '#10b981');
          count += 1;
        }
      });

    // Salary / Minimum Salary <textarea> fields (e.g. Oracle Cloud "Please share your minimum salary expectations for this position.")
    qsaDeep('textarea').forEach((ta) => {
      if (ta.disabled || ta.readOnly || !isVisible(ta) || (ta.value || '').trim()) return;
      const h = `${getRichLabel(ta)} ${getFieldHint(ta)}`.toLowerCase();
      let val = null;
      if (/minimum\s+(?:salary|compensation|pay|base)/.test(h)) val = P.salaryMin;
      else if (includeSalary && /salary|compensation|desired\s+pay/.test(h)) val = P.salaryNum;
      if (val) {
        if (closestDeep(ta, 'spl-textarea')) {
          setSrVal(ta, val);
        } else {
          setVal(ta, val);
          ta.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
        }
        highlightField(ta, '#10b981');
        count += 1;
      }
    });

    const _offlineScreeningCandidates = (h) => {
      // Check EEO / Disability / Veteran / Demographics FIRST so verbose Form CC-305 helper paragraphs
      // (which mention "selecting 'Yes'" or "acknowledge" or "qualified") NEVER override Disability -> "No"!
      if (/disab|cc-?305|physical\s+or\s+mental\s+impairment/.test(h)) {
        return [
          'No, I do not have a disability and have not had one in the past',
          "No, I don't have a disability, or a history/record of having a disability",
          'No, I do not have a disability',
          "No, I don't have a disability",
          'I do not have a disability',
          'No',
        ];
      }
      if (/veteran/.test(h)) {
        return ['No, I am not a veteran or active member', 'I am not a veteran', 'Not a veteran', 'I am not a protected veteran', 'No'];
      }
      if (/hispanic|latino/.test(h) && !/\brace\b|ethnic/.test(h)) {
        return ['No', 'No, not Hispanic or Latino', 'Not Hispanic or Latino'];
      }
      if (/\brace\b|ethnic/.test(h)) {
        return ['South Asian', 'Asian (Not Hispanic or Latino)', 'Asian (United States of America)', 'Asian'];
      }
      if (/\bgender\b|\bsex\b/.test(h) && !/transgender|orientation/.test(h)) {
        return ['Male', 'Man'];
      }
      // Work Authorization & Sponsorship (checked BEFORE company-history rules so "employer sponsorship" NEVER misroutes!)
      if (/authorized\s+to\s+work.*without\s+(?:the\s+need\s+for\s+|requiring\s+)?(?:employer\s+|visa\s+)?sponsorship/.test(h)) {
        return ['No'];
      }
      if (
        /\bsponsorship\b|require\s+(?:employer\s+|visa\s+|work\s+|immigration\s+)?sponsorship|\bwork\s+visa\b|\bh-?1b\b/.test(h) &&
        !/without\s+(?:the\s+need\s+for\s+|requiring\s+)?(?:employer\s+|visa\s+)?sponsorship/.test(h)
      ) {
        return ['Yes'];
      }
      if (/authorized\s+to\s+work|legally\s+authorized|eligible\s+to\s+work|stem\s*opt/.test(h)) {
        return ['Yes'];
      }
      // Deterministic state-list residency check (Nitin lives in NC / North Carolina!)
      if (
        /(?:do\s+you\s+(?:currently\s+)?)?(?:live|reside|located)\s+in\s+(?:any\s+of\s+)?(?:the\s+)?following\s+states?\b/.test(h) ||
        (/(?:live|reside|located)\s+in\b/.test(h) && /:\s*[a-z]{2}(?:\s*,\s*[a-z]{2}){2,}/.test(h))
      ) {
        const afterStates = h.includes(':') ? h.slice(h.indexOf(':') + 1) : h.match(/following\s+states?\b(.*)$/)?.[1] || '';
        const hasNC = /\bnc\b|\bnorth\s+carolina\b/.test(afterStates);
        return [hasNC ? 'Yes' : 'No'];
      }
      if (/how\s+did\s+you\s+(?:learn|hear|find)|referral\s+source/.test(h)) {
        return ['Careers Page', 'Company Website', 'LinkedIn', 'Job Board (Other)', 'Job Board', 'Other'];
      }
      if (
        /previously\s+worked.*contractor|worked.*as\s+a\s+contractor|currently\s+working\s+(?:for|at|with).*(?:contractor|consultant|agency|temp)|as\s+a\s+contractor,?\s+consultant|agency\s+temporary/.test(
          h,
        )
      ) {
        return ['Never been a contractor or an employee', 'No', 'Never'];
      }
      if (
        /currently\s+employed|current\s+employee|current\s+contractor|former\s+employee|previously\s+worked|previously\s+employed|ever\s+been\s+employed|ever\s+worked\s+(?:for|at|with)|currently\s+working\s+(?:for|at|with)|relatives\s+(?:at|employed|working)|non-?compete|non-?solicit/.test(
          h,
        )
      ) {
        return ['No', 'Never been a contractor or an employee'];
      }
      if (/highest\s+level\s+of\s+education\s+completed/.test(h)) {
        return ["Bachelor's Degree", 'Bachelors Degree', "Bachelor's"];
      }
      if (/willing\s+to\s+relocate|relocation|willing\s+to\s+travel|working\s+in-?person|in-?office|open\s+to\s+working|hybrid|onsite|on-?site|driver'?s?\s+license|background\s+check|drug\s+screen|at\s+least\s+18/.test(h)) {
        return ['Yes'];
      }
      if (/ai\s+policy|confirm\s+your\s+understanding|selecting\s+["“']?yes["”']?|acknowledge|agree\s+to/.test(h)) {
        return ['Yes'];
      }
      if (/sms|whatsapp|text\s+message/.test(h)) {
        return ['Yes'];
      }
      if (/citizenship/.test(h)) {
        return ['India'];
      }
      if (/\bcounty\b/.test(h) && !/\bcountry\b/.test(h)) {
        return ['Wake', 'Wake County'];
      }
      if (/pronoun/.test(h)) {
        return ['He/Him', 'He / Him', 'He/Him/His'];
      }
      return null;
    };

    // High-confidence self-repair guard: corrects ironclad profile contradictions even if a pill/radio/select was previously mis-selected!
    const _needsHardScreeningRepair = (lbl, curTxt, cands) => {
      const cur = String(curTxt || '').trim().toLowerCase();
      if (!cur || !cands?.length) return false;
      if (/disab|cc-?305/.test(lbl) && _isAffirmativeDisabilityOption(cur)) return true;
      if (/veteran/.test(lbl) && _isAffirmativeVeteranOption(cur)) return true;
      if (
        /\bsponsorship\b|\bwork\s+visa\b|\bh-?1b\b/.test(lbl) &&
        !/without\s+(?:the\s+need\s+for\s+|requiring\s+)?(?:employer\s+|visa\s+)?sponsorship/.test(lbl) &&
        /^no\b/.test(cur)
      ) {
        return true;
      }
      if (
        /authorized\s+to\s+work|legally\s+authorized/.test(lbl) &&
        !/without\s+(?:the\s+need\s+for\s+|requiring\s+)?(?:employer\s+|visa\s+)?sponsorship/.test(lbl) &&
        /^no\b/.test(cur)
      ) {
        return true;
      }
      if (
        (/(?:live|reside|located)\s+in\s+(?:any\s+of\s+)?(?:the\s+)?following\s+states?\b/.test(lbl) ||
          (/(?:live|reside|located)\s+in\b/.test(lbl) && /:\s*[a-z]{2}(?:\s*,\s*[a-z]{2}){2,}/.test(lbl))) &&
        ((cands[0] === 'No' && /^yes\b/.test(cur)) || (cands[0] === 'Yes' && /^no\b/.test(cur)))
      ) {
        return true;
      }
      if (
        /ever\s+been\s+employed|ever\s+worked\s+(?:for|at|with)|currently\s+employed|current\s+employee|former\s+employee|previously\s+worked|previously\s+employed|currently\s+working\s+(?:for|at|with)|contractor|agency\s+temporary|non-?compete|non-?solicit/.test(
          lbl,
        ) &&
        /^yes\b/.test(cur)
      ) {
        return true;
      }
      return false;
    };

    // Native <select> screening + EEO dropdowns
    qsaDeep('select').forEach((sel) => {
      if (sel.disabled || !isVisible(sel)) return;
      const curTxt = (sel.options[sel.selectedIndex]?.text || '').trim().toLowerCase();
      const lbl = `${getRichLabel(sel)} ${getFieldHint(sel)}`.toLowerCase();
      const cands = _offlineScreeningCandidates(lbl);
      const needsRepair = _needsHardScreeningRepair(lbl, curTxt, cands);
      if (sel.value && curTxt && !/^select|^choose|^--|^please/.test(curTxt) && !needsRepair) return;
      if (!cands) return;
      const chosen = _matchOptionElement(Array.from(sel.options || []), cands);
      if (chosen) {
        sel.value = chosen.value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        highlightField(sel, '#10b981');
        count += 1;
      }
    });

    // Ashby / Oracle `cx-select-pills-container` / custom Yes-No & multi-choice pill button groups ($0 local pass + safe self-repair!)
    const seenBg = new Set();
    for (const grp of qsaDeep(PILL_GROUP_SELECTOR)) {
      if (
        seenBg.has(grp) ||
        !isVisible(grp) ||
        closestDeep(grp, '#toby-ext-banner, .search-filters, header, nav') ||
        qsDeep('input[type=radio], [role="radio"], spl-radio', grp)
      ) {
        continue;
      }
      seenBg.add(grp);
      const btns = getPillButtons(grp);
      if (btns.length < 2 || btns.length > 8) continue;
      const activeBtn = btns.find(isButtonChoiceSelected) || null;
      const lbl = `${getButtonGroupLabel(grp, btns)} ${getFieldHint(grp)}`.toLowerCase();
      const cands = _offlineScreeningCandidates(lbl);
      if (!cands) continue;
      if (activeBtn && !_needsHardScreeningRepair(lbl, getPillButtonText(activeBtn), cands)) continue;
      const btnWraps = btns.map((b) => ({ btn: b, innerText: getPillButtonText(b) }));
      const chosenWrap = _matchOptionElement(btnWraps, cands);
      if (chosenWrap?.btn && chosenWrap.btn !== activeBtn) {
        await clickPillButtonReliable(chosenWrap.btn, grp);
        count += 1;
        await sleep(90);
      }
    }

    // Native, Oracle & Shadow-DOM radio screening & EEO groups ($0 local pass + safe self-repair!)
    for (const rg of collectRadioGroups()) {
      if (!rg.items.some((r) => isVisible(r) || isVisible(closestDeep(r, 'label, spl-radio, .apply-flow-input-radio, .cx-select-pill-section')))) continue;
      const lbl = `${rg.label} ${getFieldHint(rg.wrap || rg.items[0])}`.toLowerCase();
      const cands = _offlineScreeningCandidates(lbl);
      if (!cands) continue;
      if (rg.checkedItem && !_needsHardScreeningRepair(lbl, getRadioOptionText(rg.checkedItem), cands)) continue;
      const optWraps = rg.items.map((r) => ({ rad: r, innerText: getRadioOptionText(r) }));
      const matchedOpt = _matchOptionElement(optWraps, cands);
      if (matchedOpt?.rad && matchedOpt.rad !== rg.checkedItem && (await clickRadioReliable(matchedOpt.rad))) {
        count += 1;
        await sleep(80);
      }
    }

    // React-Select / ARIA / Oracle cx-select comboboxes & SmartRecruiters `spl-select` buttons
    const cbs = qsaDeep('input[role="combobox"], input.cx-select-input').filter(
      (cb) => !cb.disabled && isComboboxVisible(cb) && !hasComboboxValue(cb) && !(cb.id || '').includes('iti-') && !cb.classList.contains('c-spl-dropdown-search__input'),
    );
    for (const cb of cbs) {
      const cands = _offlineScreeningCandidates(`${getRichLabel(cb)} ${getFieldHint(cb)}`.toLowerCase());
      if (cands && (await selectComboboxOption(cb, cands, { openFirst: true }))) {
        count += 1;
      }
    }
    const lbBtns = qsaDeep('button.c-spl-select-field, button[aria-haspopup="listbox"]').filter((btn) => {
      if (btn.disabled || !isVisible(btn) || closestDeep(btn, '#toby-ext-banner')) return false;
      const txt = (btn.innerText || '').replace(/\s+/g, ' ').trim();
      return !txt || /^select(?:\.{3}|\s+one|\s+an?\s+option)?$|^choose(?:\s+one)?$|^--+$|^please\s+select/i.test(txt);
    });
    for (const btn of lbBtns) {
      const lbl = `${getRichLabel(btn)} ${getFieldHint(btn)}`.toLowerCase();
      if (/country\s+code/.test(lbl)) continue;
      const cands = _offlineScreeningCandidates(lbl);
      if (cands && (await selectListboxButtonOption(btn, cands))) {
        count += 1;
      }
    }
    return count;
  }

  function findMissingRequiredNodes() {
    const fields = collectUnfilledFields();
    const missing = [];
    for (const f of fields) {
      if (!f.required) continue;
      const el = qsDeep(`[data-toby-id="${CSS.escape(f.id)}"]`);
      if (el) {
        highlightField(el, '#f59e0b');
        missing.push({ el, label: f.label });
      }
    }
    // Also detect required Greenhouse Resume/CV upload groups that still have no file attached!
    document.querySelectorAll('.file-upload[aria-required="true"]').forEach((grp) => {
      if (!isVisible(grp)) return;
      const fi = grp.querySelector('input[type="file"]');
      const hasFile =
        (fi && fi.files && fi.files.length > 0) ||
        Boolean(grp.querySelector('[class*="filename"], [data-testid*="remove"], button[aria-label*="Remove" i]')) ||
        Boolean(grp.querySelector('textarea')?.value?.trim());
      if (!hasFile) {
        highlightField(grp, '#f59e0b');
        missing.push({ el: grp, label: (grp.querySelector('.upload-label')?.innerText || 'Resume/CV').trim() });
      }
    });
    return missing;
  }

  function jumpToNextMissing() {
    const missing = findMissingRequiredNodes();
    if (!missing.length) {
      showBanner('🎉 All required fields look filled! Do a quick scan & hit Submit.', currentJob, true, 0);
      return;
    }
    const item = missing[missingIdx % missing.length];
    missingIdx += 1;
    item.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => {
      try {
        item.el.focus();
      } catch {}
    }, 300);
  }

  function showBanner(text, job, ready = false, missingCount = 0) {
    if (
      window !== window.top &&
      !document.querySelector(
        'input[type="file"], input[id="first_name"], input#_systemfield_name, input[name="resume"], input[role="combobox"], input[id^="rcf"], input[data-ui="firstname"], form#candidate_form',
      )
    ) {
      return;
    }
    let bar = document.getElementById('toby-ext-banner');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'toby-ext-banner';
      Object.assign(bar.style, {
        position: 'fixed',
        top: '14px',
        right: '14px',
        zIndex: '2147483647',
        borderRadius: '15px',
        color: '#ffffff',
        fontFamily: 'system-ui,-apple-system,Segoe UI,sans-serif',
        fontSize: '12.5px',
        fontWeight: '600',
        boxShadow: '0 14px 34px rgba(0,0,0,0.38)',
        maxWidth: '390px',
        lineHeight: '1.35',
        transition: 'all 0.2s ease',
      });
      document.body.appendChild(bar);
    }
    bar.style.background = ready ? 'rgba(6, 78, 59, 0.96)' : 'rgba(15, 23, 42, 0.96)';
    bar.style.border = `2px solid ${ready ? '#34d399' : '#38bdf8'}`;
    bar.style.padding = bannerMinimized ? '7px 11px' : '12px 14px';

    if (bannerMinimized) {
      bar.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;">
          <span>🧠 Toby AI</span>
          <button id="toby-expand-btn" style="border:none;border-radius:7px;padding:3px 8px;background:#34d399;color:#064e3b;font-weight:800;font-size:11px;cursor:pointer;">Expand</button>
        </div>
      `;
      bar.querySelector('#toby-expand-btn')?.addEventListener('click', () => {
        bannerMinimized = false;
        showBanner(text, job, ready, missingCount);
      });
      return;
    }

    const wdStep = detectWorkdayStep();
    const stepSuffix = wdStep ? ` • ${escHtml(wdStep.label)}` : '';
    const jobBadge = job?.company
      ? `<div style="font-size:11px;color:#a7f3d0;margin-bottom:4px;font-weight:700;">Toby AI v${escHtml(TOBY_VERSION)} • ${escHtml(job.company)}${job.row ? ` (Row ${escHtml(job.row)})` : ''}${stepSuffix}</div>`
      : `<div style="font-size:11px;color:#7dd3fc;margin-bottom:4px;font-weight:700;">Toby AI v${escHtml(TOBY_VERSION)} • Local-First + Flash AI${stepSuffix}</div>`;

    bar.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
        <div>${jobBadge}<div>${escHtml(text)}</div></div>
        <div style="display:flex;gap:4px;flex-shrink:0;">
          <button id="toby-min-btn" title="Minimize" style="border:1px solid rgba(255,255,255,0.3);border-radius:7px;padding:2px 7px;background:transparent;color:#fff;font-weight:700;font-size:11px;cursor:pointer;">—</button>
          <button id="toby-close-btn" title="Close" style="border:1px solid rgba(255,255,255,0.3);border-radius:7px;padding:2px 7px;background:transparent;color:#fff;font-weight:700;font-size:11px;cursor:pointer;">✕</button>
        </div>
      </div>
      ${
        ready
          ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:9px;">
              ${
                !job?.row
                  ? `<button id="toby-tailor-btn" style="border:none;border-radius:8px;padding:5px 10px;background:linear-gradient(135deg,#ec4899,#8b5cf6);color:#ffffff;font-weight:800;font-size:11.5px;cursor:pointer;">✨ Tailor This Page</button>`
                  : ''
              }
              <button id="toby-ai-btn" style="border:none;border-radius:8px;padding:5px 10px;background:#fef08a;color:#713f12;font-weight:800;font-size:11.5px;cursor:pointer;">🧠 ${wdStep ? 'Fill This Step' : 'AI Fill Screen'}</button>
              ${
                qsDeep('input[type="file"], [data-automation-id="file-upload-drop-zone"], spl-dropzone')
                  ? `<button id="toby-upload-pdf-btn" style="border:none;border-radius:8px;padding:5px 10px;background:#38bdf8;color:#0f172a;font-weight:800;font-size:11.5px;cursor:pointer;">📄 Upload Resume</button>`
                  : ''
              }
              ${
                isWorkdaySite()
                  ? `<button id="toby-wd-auto-btn" title="Auto-fill each Workday step after you click Save & Continue" style="border:1px solid rgba(255,255,255,0.35);border-radius:8px;padding:5px 9px;background:${workdayAutoContinue ? 'rgba(56,189,248,0.28)' : 'rgba(255,255,255,0.08)'};color:#e0f2fe;font-weight:800;font-size:11px;cursor:pointer;">⚡ Auto-Step: ${workdayAutoContinue ? 'ON' : 'OFF'}</button>`
                  : ''
              }
              ${
                missingCount > 0
                  ? `<button id="toby-missing-btn" style="border:none;border-radius:8px;padding:5px 10px;background:#f59e0b;color:#ffffff;font-weight:800;font-size:11.5px;cursor:pointer;">⬇ Missing (${missingCount})</button>`
                  : ''
              }
              ${job?.row ? `<button id="toby-applied-btn" style="border:none;border-radius:8px;padding:5px 10px;background:#10b981;color:#ffffff;font-weight:800;font-size:11.5px;cursor:pointer;">✅ Mark Applied</button>` : ''}
              ${job?.row ? `<button id="toby-skip-btn" style="border:1px solid rgba(255,255,255,0.35);border-radius:8px;padding:5px 9px;background:rgba(255,255,255,0.1);color:#e2e8f0;font-weight:700;font-size:11.5px;cursor:pointer;">⏭ Skip</button>` : ''}
            </div>`
          : ''
      }
    `;
    bar.querySelector('#toby-close-btn')?.addEventListener('click', () => bar.remove());
    bar.querySelector('#toby-min-btn')?.addEventListener('click', () => {
      bannerMinimized = true;
      showBanner(text, job, ready, missingCount);
    });
    bar.querySelector('#toby-ai-btn')?.addEventListener('click', () => runAiScreenFill(job, true));
    bar.querySelector('#toby-upload-pdf-btn')?.addEventListener('click', async () => {
      if (runInFlight) return;
      runInFlight = true;
      try {
        showBanner('📄 Fetching & uploading your tailored Resume PDF...', currentJob, false);
        await ensureJobAndPdfsLoaded(true);
        const { attachedRes, attachedCl } = await attachCachedPdfsToVisibleFileInputs(true);
        const msg = attachedRes
          ? `✅ Uploaded ${cachedResumeFile?.name || 'tailored Resume PDF'}${attachedCl ? ' + Cover Letter' : ''}!`
          : '⚠️ Could not find a matching tailored PDF for this job yet — click ✨ Tailor This Page first!';
        showBanner(msg, currentJob, true, findMissingRequiredNodes().length);
      } finally {
        runInFlight = false;
      }
    });
    bar.querySelector('#toby-tailor-btn')?.addEventListener('click', async () => {
      if (runInFlight) return;
      runInFlight = true;
      try {
        showBanner('✨ Lauren is crafting a 100%-ATS Resume + human Cover Letter (~15s)...', currentJob, false);
        const srLogoAlt = document.querySelector('img[data-test="topbar-logo"]')?.getAttribute('alt') || '';
        const scraped = {
          url: window.location.href,
          page_title: document.title || '',
          company: srLogoAlt ? srLogoAlt.replace(/\s*logo\s*$/i, '').trim() : '',
          title: (document.querySelector('p[data-test="topbar-job-title"], h1, h2')?.innerText || '').trim().slice(0, 150),
          location: (document.querySelector('p[data-test="topbar-location"]')?.innerText || '').trim().slice(0, 120),
          jd_text: extractPageJobContext(5800),
        };
        const resp = await new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: 'TOBY_TAILOR_THIS_PAGE', scraped }, resolve);
        });
        if (!resp?.ok || !resp.job) {
          showBanner(`⚠️ ${resp?.error || 'Could not tailor this page right now.'}`, currentJob, true, findMissingRequiredNodes().length);
          return;
        }
        currentJob = resp.job;
        if (resp.resume_b64) cachedResumeFile = base64ToPdfFile(resp.resume_b64, resp.resume_name || 'Nitin_Vedanand_Resume.pdf');
        if (resp.cover_letter_b64) cachedClFile = base64ToPdfFile(resp.cover_letter_b64, resp.cover_letter_name || 'Nitin_Vedanand_CoverLetter.pdf');
        if (resp.cover_letter_text) cachedClText = String(resp.cover_letter_text).trim();
        qsaDeep('input[type="file"]').forEach((fi) => delete fi.dataset.tobyPdfAttached);
        const { attachedRes, attachedCl } = await attachCachedPdfsToVisibleFileInputs(true);
        if (attachedRes) await sleep(800);
        showBanner(`✅ Added Row ${resp.job.row} (ATS ${resp.job.ats_match_pct}%)! Filling form with tailored PDFs...`, currentJob, false);
        runInFlight = false;
        await runAiScreenFill(currentJob, true);
      } finally {
        runInFlight = false;
      }
    });
    bar.querySelector('#toby-wd-auto-btn')?.addEventListener('click', () => {
      workdayAutoContinue = !workdayAutoContinue;
      try {
        chrome.storage?.local?.set({ tobyWorkdayAutoStep: workdayAutoContinue });
      } catch {}
      showBanner(text, job, ready, missingCount);
    });
    bar.querySelector('#toby-missing-btn')?.addEventListener('click', jumpToNextMissing);
    bar.querySelector('#toby-applied-btn')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      btn.textContent = 'Saving...';
      chrome.runtime.sendMessage({ type: 'TOBY_MARK_APPLIED', job }, (r) => {
        if (r?.ok) {
          try {
            if (job?.row) sessionStorage.setItem(`toby_auto_applied_row_${job.row}`, '1');
          } catch {}
          showAppliedChainBanner(job, r.nextJob || null, false);
        } else {
          btn.textContent = '⚠️ Retry';
        }
      });
    });
    bar.querySelector('#toby-skip-btn')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      btn.textContent = 'Skipping...';
      chrome.runtime.sendMessage({ type: 'TOBY_SKIP_JOB', job }, (r) => {
        if (r?.ok) {
          showAppliedChainBanner(job, r.nextJob || null, false, 'skipped');
        } else {
          btn.textContent = '⚠️ Retry';
        }
      });
    });
  }

  function showAppliedChainBanner(job, nextJob = null, autoDetected = false, mode = 'applied') {
    if (window !== window.top) return;
    let bar = document.getElementById('toby-ext-banner');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'toby-ext-banner';
      Object.assign(bar.style, {
        position: 'fixed',
        top: '14px',
        right: '14px',
        zIndex: '2147483647',
        borderRadius: '15px',
        color: '#ffffff',
        fontFamily: 'system-ui,-apple-system,Segoe UI,sans-serif',
        fontSize: '12.5px',
        fontWeight: '600',
        boxShadow: '0 14px 34px rgba(0,0,0,0.38)',
        maxWidth: '405px',
        lineHeight: '1.35',
        transition: 'all 0.2s ease',
      });
      document.body.appendChild(bar);
    }
    bannerMinimized = false;
    bar.style.background = mode === 'skipped' ? 'rgba(30, 41, 59, 0.96)' : 'rgba(6, 78, 59, 0.97)';
    bar.style.border = `2px solid ${mode === 'skipped' ? '#94a3b8' : '#34d399'}`;
    bar.style.padding = '12px 14px';

    const comp = job?.company || 'Application';
    const headline =
      mode === 'skipped'
        ? `⏭ Skipped ${comp} in your Live Sheet.`
        : autoDetected
          ? `🎉 Confirmation detected — auto-marked ${comp} as Applied!`
          : `✅ Marked ${comp} as Applied in your Live Sheet!`;

    const nextShortTitle = nextJob ? String(nextJob.title || '').slice(0, 30) : '';
    const nextLabel = nextJob
      ? `▶ Next: ${nextJob.company}${nextShortTitle ? ` — ${nextShortTitle}` : ''}`
      : '▶ Open Next Role';

    bar.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
        <div>
          <div style="font-size:11px;color:#a7f3d0;margin-bottom:4px;font-weight:700;">Toby AI v${escHtml(TOBY_VERSION)} • ${escHtml(comp)}${job?.row ? ` (Row ${escHtml(job.row)})` : ''}</div>
          <div>${escHtml(headline)}</div>
        </div>
        <button id="toby-close-btn" title="Close" style="border:1px solid rgba(255,255,255,0.3);border-radius:7px;padding:2px 7px;background:transparent;color:#fff;font-weight:700;font-size:11px;cursor:pointer;flex-shrink:0;">✕</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:9px;">
        <button id="toby-next-role-btn" style="border:none;border-radius:8px;padding:6px 11px;background:linear-gradient(135deg,#10b981,#059669);color:#ffffff;font-weight:800;font-size:11.5px;cursor:pointer;max-width:270px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(nextLabel)}</button>
        ${job?.row ? `<button id="toby-undo-applied-btn" style="border:1px solid rgba(255,255,255,0.38);border-radius:8px;padding:5px 9px;background:rgba(255,255,255,0.12);color:#f8fafc;font-weight:700;font-size:11.5px;cursor:pointer;">↩ Undo</button>` : ''}
      </div>
    `;

    bar.querySelector('#toby-close-btn')?.addEventListener('click', () => bar.remove());
    bar.querySelector('#toby-next-role-btn')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      const launch = (target) => {
        if (!target?.url) {
          btn.textContent = '🎉 Queue all caught up!';
          return;
        }
        btn.textContent = `🚀 Opening ${target.company}...`;
        chrome.runtime.sendMessage({ type: 'TOBY_START_JOB', job: target, inCurrentTab: false });
      };
      if (nextJob?.url) {
        launch(nextJob);
      } else {
        btn.textContent = '⏳ Finding next role...';
        chrome.runtime.sendMessage({ type: 'TOBY_GET_NEXT_JOB', excludeRow: job?.row || 0 }, (r) => {
          launch(r?.nextJob || null);
        });
      }
    });
    bar.querySelector('#toby-undo-applied-btn')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      btn.textContent = 'Undoing...';
      chrome.runtime.sendMessage({ type: 'TOBY_RESTORE_JOB', job }, (r) => {
        if (r?.ok) {
          try {
            if (job?.row) sessionStorage.removeItem(`toby_auto_applied_row_${job.row}`);
          } catch {}
          showBanner(`↩ Restored ${comp} back to To Apply in your Sheet!`, job, true, 0);
        } else {
          btn.textContent = '⚠️ Retry Undo';
        }
      });
    });
  }

  function extractPageJobContext(maxChars = 1900) {
    try {
      const selectors = [
        '.job-post-content',
        '[class*="job-description"]',
        '[class*="jobDescription"]',
        '[data-testid*="description"]',
        '.ashby-job-posting-brief-description',
        '.posting-headline',
        '.content-intro',
        'article',
        'main',
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const clone = el.cloneNode(true);
        clone.querySelectorAll('form, script, style, nav, footer, #toby-ext-banner').forEach((n) => n.remove());
        const txt = (clone.innerText || '').replace(/\s+/g, ' ').trim();
        if (txt.length >= 120) return txt.slice(0, maxChars);
      }
      const h1 = (document.querySelector('h1, h2')?.innerText || '').trim();
      const paras = Array.from(document.querySelectorAll('p, li'))
        .filter((p) => !p.closest('form, nav, footer, #toby-ext-banner') && isVisible(p))
        .map((p) => (p.innerText || '').trim())
        .filter((t) => t.length >= 30 && t.length <= 500)
        .slice(0, 24);
      return [h1, ...paras].filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, maxChars);
    } catch {
      return '';
    }
  }

  function isIgnorableOptionalField(f) {
    if (f.required) return false;
    const lbl = `${f.label || ''} ${f.hint || ''}`.toLowerCase();
    // Skip optional social/vanity/referral fields we intentionally leave blank so we don't pay for an AI call on them!
    return /\bfacebook\b|\btwitter\b|\bx\s*\(fka|\binstagram\b|\bmiddle\s+name\b|\bpreferred\s+name\b|\bsuffix\b|\breferr(?:ed|al)\s+by\b|\bemployee\s+referral\b|\bother\s+website\b/.test(
      lbl,
    );
  }

  async function runAiPassOnce(job) {
    const allFields = await collectUnfilledFieldsWithOptions();
    const fields = allFields.filter((f) => !isIgnorableOptionalField(f));
    if (!fields.length) return { ok: true, count: 0, skippedAi: true, needsUser: [] };

    // Smart Screenshot Skip: only capture & send a viewport screenshot when at least ONE field
    // lacks explicit DOM options or has a short/ambiguous label (cuts 100% of vision tokens on clean forms!).
    const needsVision = fields.some((f) => {
      if (!f.label || f.label.trim().length < 8) return true;
      if (f.kind === 'workday_prompt' || f.kind === 'checkbox') return true;
      if ((f.kind === 'combobox' || f.kind === 'listbox_button') && !(Array.isArray(f.options) && f.options.length > 0)) {
        return true;
      }
      return false;
    });

    const resp = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: 'TOBY_SMART_FILL',
          fields,
          skipScreenshot: !needsVision,
          hasCountryDropdown: hasCountryCodeDropdown(),
          pageUrl: window.location.href,
          pageTitle: getBestPageTitleForMatch(),
          pageContext: extractPageJobContext(),
          coverLetterText: cachedClText || '',
          job,
        },
        (r) => resolve(r || { ok: false, error: 'No response from background worker' }),
      );
    });
    if (!resp?.ok) {
      return { ok: false, count: 0, error: resp?.error || 'AI error', needsUser: [] };
    }
    const filled = await executeAiActions(resp.actions || []);
    return { ok: true, count: filled, skippedAi: false, needsUser: resp.needs_user || [] };
  }

  async function runAiScreenFill(job, manualClick = false) {
    if (runInFlight) return;
    runInFlight = true;
    try {
      showBanner('⚡ Toby is filling standard fields locally first...', job, false);
      if (!cachedClText || !currentJob) {
        await ensureJobAndPdfsLoaded(false);
      }
      const { attachedRes, attachedCl } = await attachCachedPdfsToVisibleFileInputs(false);
      if (attachedRes) await sleep(800);
      const ghFilled = await fillGreenhouseStandardAndEducation();
      const ashbyFilled = await fillAshbyApplication();
      const leverFilled = await fillLeverApplication();
      const srFilled = await fillSmartRecruitersStep1();
      const bbFilled = await fillBambooHrApplication();
      const wkFilled = await fillWorkableApplication();
      const icFilled = await fillIcimsApplication();
      const orcFilled = await fillOracleCloudApplication();
      const webAddFilled = !isWorkdaySite() ? await addAndFillPortfolioWebsite() : 0;
      const expDatesFilled = await fillKnownExperienceDates();
      const wdStdFilled = await fillWorkdayStandardFields();
      const wdEduFilled = await fillWorkdayEducationBlocks();
      const wdSelfIdFilled = await fillWorkdayVoluntarySelfId();
      // Local-First Pass: fill all high-confidence text & standard screening dropdowns BEFORE calling Gemini ($0!)
      const localPreFilled = await runOfflineFallbackFill({ includeEssays: false, includeSalary: false });
      const seenKeysBefore = new Set(collectUnfilledFields().map((f) => `${f.kind}::${f.label}`));
      let res = await runAiPassOnce(currentJob || job);
      let total =
        (attachedRes ? 1 : 0) +
        (attachedCl ? 1 : 0) +
        ghFilled +
        ashbyFilled +
        leverFilled +
        srFilled +
        bbFilled +
        wkFilled +
        icFilled +
        orcFilled +
        webAddFilled +
        expDatesFilled +
        wdStdFilled +
        wdEduFilled +
        wdSelfIdFilled +
        localPreFilled +
        (res.count || 0);

      if (!res.ok) {
        // Cloud AI unavailable (e.g. HTTP 402 credits depleted or cold start) -> also fill essays & salary locally!
        total += await runOfflineFallbackFill({ includeEssays: true, includeSalary: true });
        const miss = findMissingRequiredNodes().length;
        const isBilling = /402|prepayment|credits?\s+are\s+depleted|billing/i.test(String(res.error || ''));
        const reason = isBilling
          ? '⚠️ AI Studio credits depleted (top up at ai.studio/projects)'
          : `⚡ Cloud AI waking (${res.error?.slice(0, 45) || 'retry'})`;
        showBanner(
          `${reason} — local fill + Cover Letter filled ${total} field${total === 1 ? '' : 's'}${miss > 0 ? ` • ${miss} left` : '!'}.`,
          job,
          true,
          miss,
        );
        return;
      }

      // Dynamic follow-up pass: ONLY check genuinely newly revealed conditional fields (never re-loop on already-seen required fields!)
      if (!res.skippedAi) {
        await sleep(450);
        total += await fillWorkdayVoluntarySelfId();
        const afterFields = collectUnfilledFields();
        const newlyRevealed = afterFields.filter(
          (f) => !seenKeysBefore.has(`${f.kind}::${f.label}`) && (f.required || !isIgnorableOptionalField(f)),
        );
        if (newlyRevealed.length > 0 && newlyRevealed.length <= 12 && total > 0) {
          showBanner(`🧠 Filled ${total} fields — checking ${newlyRevealed.length} newly revealed fields...`, job, false);
          const res2 = await runAiPassOnce(job);
          if (res2.ok) total += res2.count || 0;
        }
      }
      // Guaranteed safety net: if any "Why <Company>?" / Cover Letter textarea is STILL blank, fill cleanly from tailored Cover Letter!
      total += fillMotivationTextareasFromCoverLetter();

      const missCount = findMissingRequiredNodes().length;
      const modeTag = res.skippedAi ? ' (instant local — $0 AI!)' : '';
      const missNote = missCount > 0 ? ` • ${missCount} required field${missCount === 1 ? '' : 's'} highlighted in amber` : ' • All required fields look ready!';
      showBanner(
        `✅ Toby filled ${total} field${total === 1 ? '' : 's'}${modeTag}${missNote}`,
        job,
        true,
        missCount,
      );
    } finally {
      runInFlight = false;
    }
  }

  function isSmartRecruitersListingPage() {
    if (!isSmartRecruitersSite()) return false;
    if (/\/oneclick-ui\//i.test(window.location.pathname || '')) return false;
    return Boolean(document.querySelector('#st-apply, a.js-oneclick, [data-sr-track="apply"]'));
  }

  async function runTobyFill(force = false) {
    const srListing = isSmartRecruitersListingPage();
    const orcDetail = isOracleJobDetailPage();
    const hasFormInputs =
      document.querySelectorAll(
        'input[type="file"], input[id="first_name"], input#_systemfield_name, input[name="resume"], input[data-ui="firstname"], input[name="firstName"], input[name="primary-email"], input#primary-email-0, input[id^="rcf"], input[role="combobox"], spl-input, spl-dropzone, [data-test="personal-information"], .ashby-application-form-root, .apply-flow-page, .apply-flow__content, .apply-flow-section, form',
      ).length > 0;
    const hasOverviewApplyBtn =
      (isAshbySite() || isBambooHrSite() || isWorkableSite()) &&
      Boolean(
        document.querySelector('[data-ui="overview-apply-now"], a[href$="/application"], a[href$="/apply"]') ||
          Array.from(document.querySelectorAll('[role="tab"], button, a')).find((el) =>
            /^application$|^apply for this job$|^apply now$/i.test((el.innerText || '').trim()),
          ),
      );
    if (!hasFormInputs && !hasOverviewApplyBtn && !srListing && !orcDetail && !force) return;
    if (runInFlight) return;
    runInFlight = true;

    try {
      // Oracle Cloud Job Detail Page (`.../job/<id>` before `/apply/email`): load matched job & show banner (pinning job on Apply Now click!)
      if (orcDetail && !hasFormInputs) {
        showBanner('📋 Checking your Live Sheet for this Oracle Cloud role...', currentJob, false);
        const loadedOrc = await ensureJobAndPdfsLoaded(true);
        const orcJob = loadedOrc.job || null;
        if (orcJob?.row) {
          chrome.runtime.sendMessage({ type: 'TOBY_PIN_EXTERNAL_APPLY', job: orcJob });
          showBanner(
            `✅ Matched ${orcJob.company} (Row ${orcJob.row}) — click "Apply Now" and Toby will fill the email gate & full application!`,
            orcJob,
            true,
            0,
          );
        } else {
          showBanner(
            '📋 Oracle Cloud role — click ✨ Tailor This Page here (full JD!) or click "Apply Now" to autofill.',
            null,
            true,
            0,
          );
        }
        return;
      }
      // SmartRecruiters Job Listing Page (`jobs.smartrecruiters.com/<Company>/<PostingId>-...`):
      // Pin the matched Sheet job before clicking "I'm interested" (`#st-apply`) so OneClick UI always loads the exact PDF!
      if (srListing && !hasFormInputs) {
        showBanner('📋 Checking your Live Sheet for this SmartRecruiters role...', currentJob, false);
        const loadedSr = await ensureJobAndPdfsLoaded(true);
        const srJob = loadedSr.job || null;
        const applyBtn = document.querySelector('#st-apply, a.js-oneclick[data-sr-track="apply"], a.js-oneclick');
        if (srJob?.row) {
          chrome.runtime.sendMessage({ type: 'TOBY_PIN_EXTERNAL_APPLY', job: srJob });
          const enterKey = `toby_sr_auto_entered_${window.location.pathname}`;
          let alreadyEntered = false;
          try {
            alreadyEntered = sessionStorage.getItem(enterKey) === '1';
          } catch {}
          if (applyBtn && (!alreadyEntered || force)) {
            try {
              sessionStorage.setItem(enterKey, '1');
            } catch {}
            showBanner(`🚀 Matched ${srJob.company} (Row ${srJob.row}) — opening Easy Apply form...`, srJob, false);
            await sleep(250);
            applyBtn.click();
            return;
          }
          showBanner(
            `✅ Matched ${srJob.company} (Row ${srJob.row}) — click "I'm interested" and Toby will auto-fill OneClick UI!`,
            srJob,
            true,
            0,
          );
        } else {
          showBanner(
            '📋 SmartRecruiters job — click ✨ Tailor This Page here (full JD!) or click "I\'m interested" to autofill.',
            null,
            true,
            0,
          );
        }
        return;
      }

      if (isSmartRecruitersSite() && document.querySelector('[data-test="personal-information"], spl-input, spl-dropzone')) {
        srStep1Filled = true;
      }

      showBanner('📄 Fetching your tailored PDFs & inspecting form layout...', currentJob, false);

      // Click "Application" / "Apply for this job" tab on Ashby, BambooHR, or Workable if landing on Overview
      const appTab =
        document.querySelector('[data-ui="overview-apply-now"]') ||
        Array.from(document.querySelectorAll('[role="tab"], button, a')).find((el) =>
          /^application$|^apply for this job$|^apply now$/i.test((el.innerText || '').trim()) ||
          /\/application\/?$/i.test(el.getAttribute?.('href') || ''),
        );
      if (appTab && !document.querySelector('input[type="file"], input#_systemfield_name, input[data-ui="firstname"], input[name="firstName"]')) {
        try {
          appTab.click();
          await sleep(950);
        } catch {}
      }

      const loaded = await ensureJobAndPdfsLoaded(true);
      const job = loaded.job || null;

      const initStep = detectWorkdayStep();
      if (initStep) {
        lastWorkdayStepKey = initStep.key;
        filledWorkdaySteps.add(initStep.key);
        if (initStep.isReview) {
          showBanner('🎉 Final Workday Review step! Double-check everything, click Submit, then tap ✅ Mark Applied.', job, true, 0);
          return;
        }
      }

      if (isOracleEmailGatePage()) {
        filledExtPaths.add(window.location.pathname || '');
        const emailFilled = await fillOracleCloudApplication();
        const missEmail = findMissingRequiredNodes().length;
        showBanner(
          emailFilled > 0
            ? '🔐 Oracle Cloud Email Gate ready (email filled & terms checked)! Click Next, enter your verification code, and Toby will auto-fill the full form.'
            : '🔐 Oracle Cloud Email Gate — click Next and enter your verification code; Toby will auto-fill the full application right after.',
          job,
          true,
          missEmail,
        );
        return;
      }
      if (isOracleCloudSite() || isBambooHrSite() || isWorkableSite()) {
        filledExtPaths.add(window.location.pathname || '');
      }

      // 1. Attach Resume PDF & Cover Letter PDF (with Workday React setter + Dropzone fallback)
      const { attachedRes, attachedCl } = await attachCachedPdfsToVisibleFileInputs(false);

      // Let Workday / Greenhouse / Ashby auto-parse resume before AI inspects remaining fields
      if (attachedRes) await sleep(initStep?.isAutofillResume ? 1100 : 850);

      // 2. Local-First Pass (Greenhouse + Ashby + Lever + SmartRecruiters + Workday Education + Voluntary Self-ID + Standard Screening)
      //    -> Only calls Gemini Flash-Lite if custom/essay/unmatched fields actually remain!
      showBanner('⚡ Toby is filling standard fields locally first...', job, false);
      const ghFilled = await fillGreenhouseStandardAndEducation();
      const ashbyFilled = await fillAshbyApplication();
      const leverFilled = await fillLeverApplication();
      const srFilled = await fillSmartRecruitersStep1();
      const bbFilled = await fillBambooHrApplication();
      const wkFilled = await fillWorkableApplication();
      const icFilled = await fillIcimsApplication();
      const orcFilled = await fillOracleCloudApplication();
      const webAddFilled = !isWorkdaySite() ? await addAndFillPortfolioWebsite() : 0;
      const expDatesFilled = await fillKnownExperienceDates();
      const wdStdFilled = await fillWorkdayStandardFields();
      const wdEduFilled = await fillWorkdayEducationBlocks();
      const wdSelfIdFilled = await fillWorkdayVoluntarySelfId();
      const localPreFilled = await runOfflineFallbackFill({ includeEssays: false, includeSalary: false });
      const seenKeysBefore = new Set(collectUnfilledFields().map((f) => `${f.kind}::${f.label}`));
      let aiRes = await runAiPassOnce(job);
      let filled =
        (attachedRes ? 1 : 0) +
        (attachedCl ? 1 : 0) +
        ghFilled +
        ashbyFilled +
        leverFilled +
        srFilled +
        bbFilled +
        wkFilled +
        icFilled +
        orcFilled +
        webAddFilled +
        expDatesFilled +
        wdStdFilled +
        wdEduFilled +
        wdSelfIdFilled +
        localPreFilled +
        (aiRes.count || 0);

      if (!aiRes.ok) {
        const fallbackFilled = await runOfflineFallbackFill({ includeEssays: true, includeSalary: true });
        filled += fallbackFilled;
      } else {
        if (!aiRes.skippedAi) {
          // Dynamic follow-up pass: ONLY check genuinely newly revealed conditional fields (never re-loop on already-seen required fields!)
          await sleep(500);
          filled += await fillWorkdayVoluntarySelfId();
          const remainingAfter = collectUnfilledFields();
          const newlyRevealed = remainingAfter.filter(
            (f) => !seenKeysBefore.has(`${f.kind}::${f.label}`) && (f.required || !isIgnorableOptionalField(f)),
          );
          if (newlyRevealed.length > 0 && newlyRevealed.length <= 12) {
            showBanner(`🧠 Checking ${newlyRevealed.length} newly revealed fields...`, job, false);
            const aiRes2 = await runAiPassOnce(job);
            if (aiRes2.ok) filled += aiRes2.count || 0;
          }
        }
        // Guaranteed safety net: if any "Why <Company>?" / Cover Letter textarea is STILL blank, fill cleanly from tailored Cover Letter!
        filled += fillMotivationTextareasFromCoverLetter();
      }

      const missCount = findMissingRequiredNodes().length;
      const pdfSummary =
        attachedRes && attachedCl
          ? `${cachedResumeFile?.name || 'Resume'} + CL attached`
          : attachedRes
            ? `${cachedResumeFile?.name || 'Resume PDF'} attached`
            : job?.row
              ? 'PDFs ready in Loft'
              : 'No tailored PDF yet — click ✨ Tailor This Page';
      const modeTag = aiRes.skippedAi ? ' • $0 local fill' : '';
      const missText = missCount > 0 ? ` • ${missCount} required need review` : ' • Ready to review & Submit!';
      showBanner(`✅ Toby filled ${filled} fields (${pdfSummary}${modeTag})${missText}`, job, true, missCount);
    } finally {
      runInFlight = false;
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'TOBY_TRIGGER_FILL') {
      runTobyFill(true);
    } else if (msg?.type === 'TOBY_TRIGGER_AI_ONLY') {
      runAiScreenFill(currentJob, true);
    }
  });

  // Multi-Page Workday Auto-Continue Watcher: detects when you click "Save and Continue"
  // (waiting cleanly past Workday loading spinners!) and automatically attaches PDFs + fills the next step
  // (pausing safely on the final Review / Submit step — NEVER auto-clicks Submit!)
  function startWorkdayStepWatcher() {
    if (workdayWatcherStarted || !isWorkdaySite()) return;
    workdayWatcherStarted = true;
    let debounceTimer = null;

    const scheduleCheck = (delayMs = 900, retryCount = 0) => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => inspectStepChange(retryCount), delayMs);
    };

    const inspectStepChange = (retryCount = 0) => {
      if (!workdayAutoContinue) return;
      if (runInFlight) {
        if (retryCount < 8) scheduleCheck(850, retryCount + 1);
        return;
      }
      if (isWorkdayLoading()) {
        if (retryCount < 10) scheduleCheck(750, retryCount + 1);
        return;
      }
      if (prefillWorkdaySignInEmail()) return;

      const step = detectWorkdayStep();
      if (!step) return;
      if (filledWorkdaySteps.has(step.key)) {
        lastWorkdayStepKey = step.key;
        return;
      }

      if (step.isReview) {
        lastWorkdayStepKey = step.key;
        filledWorkdaySteps.add(step.key);
        showBanner('🎉 Final Workday Review step! Double-check your answers, click Submit, then tap ✅ Mark Applied.', currentJob, true, 0);
        return;
      }

      const unfilled = collectUnfilledFields();
      const fileInputs = document.querySelectorAll('input[type="file"], [data-automation-id="file-upload-drop-zone"]');
      if (unfilled.length === 0 && fileInputs.length === 0) {
        // Step heading changed but inputs haven't mounted yet — retry without marking step done!
        if (step.key !== lastWorkdayStepKey && retryCount < 6) {
          scheduleCheck(750, retryCount + 1);
        }
        return;
      }

      lastWorkdayStepKey = step.key;
      filledWorkdaySteps.add(step.key);
      (async () => {
        showBanner(`⚡ Detected ${step.label} — loading PDFs & auto-filling this step...`, currentJob, false);
        await ensureJobAndPdfsLoaded(false);
        if (step.isAutofillResume) {
          const { attachedRes } = await attachCachedPdfsToVisibleFileInputs(false);
          showBanner(
            attachedRes
              ? `✅ Uploaded ${cachedResumeFile?.name || 'tailored Resume PDF'}! Click Continue once Workday finishes parsing.`
              : '⚠️ Ready to upload Resume — click 📄 Upload Resume (or ✨ Tailor This Page if new).',
            currentJob,
            true,
            0,
          );
          return;
        }
        // For Screen 2 (My Experience) and all later steps, let `runAiScreenFill` run PDF check ONCE (never double-upload!)
        await runAiScreenFill(currentJob, false);
      })();
    };

    const obs = new MutationObserver(() => {
      scheduleCheck(900, 0);
    });
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true });
    }

    document.addEventListener(
      'click',
      (ev) => {
        const btn = ev.target?.closest?.('button, [role="button"], a');
        if (!btn) return;
        const label = `${btn.innerText || ''} ${btn.getAttribute('data-automation-id') || ''}`;
        if (/save\s+and\s+continue|bottom-navigation-next-button|apply\s+manually|autofill\s+with\s+resume|^next$/i.test(label.trim())) {
          scheduleCheck(1300, 0);
        }
      },
      true,
    );
    window.addEventListener('popstate', () => scheduleCheck(1000, 0));
    window.addEventListener('hashchange', () => scheduleCheck(1000, 0));
  }

  // Ashby SPA Tab Watcher: if you read the Overview tab first and click "Application", auto-fill immediately!
  let ashbyWatcherStarted = false;
  let ashbyFormFilled = false;
  function startAshbyTabWatcher() {
    if (ashbyWatcherStarted || !isAshbySite()) return;
    ashbyWatcherStarted = true;
    let ashbyTimer = null;

    const checkAshbyForm = () => {
      if (ashbyFormFilled || runInFlight) return;
      const hasAshbyForm = Boolean(document.querySelector('input#_systemfield_name, input#_systemfield_resume, .ashby-application-form-root'));
      if (!hasAshbyForm) return;
      const unfilled = collectUnfilledFields();
      const resInp = document.querySelector('input#_systemfield_resume');
      if (unfilled.length === 0 && (!resInp || resInp.dataset.tobyPdfAttached === '1')) {
        ashbyFormFilled = true;
        return;
      }
      ashbyFormFilled = true;
      runTobyFill(true);
    };

    const obs = new MutationObserver(() => {
      clearTimeout(ashbyTimer);
      ashbyTimer = setTimeout(checkAshbyForm, 850);
    });
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener('popstate', () => {
      clearTimeout(ashbyTimer);
      ashbyTimer = setTimeout(checkAshbyForm, 850);
    });
  }

  // Multi-Step SmartRecruiters Watcher (Listing Page + Delayed Angular Step 1 + Step 2):
  // 1. On listing pages (`jobs.smartrecruiters.com/<Company>/<PostingId>`): pins active job on "I'm interested" click,
  //    and catches late-hydrating `#st-apply` buttons (which often appear ~2.2s after navigation!).
  // 2. On OneClick UI (`.../oneclick-ui/...`): Angular takes ~3-6s to hydrate `oc-oneclick-form` + `spl-input` + `spl-dropzone`,
  //    so `runTobyFill(false)` at 1.2s sees 0 fields. This watcher catches Step 1 mount whenever it renders and triggers `runTobyFill(true)`!
  // 3. Once Step 1 has filled and you click "Next" (passing any bot check), Step 2 (Screening Questions, Voluntary EEO, Privacy Checkboxes)
  //    mounts in the SPA -> auto-fills Step 2!
  function startSmartRecruitersStepWatcher() {
    if (srWatcherStarted || !isSmartRecruitersSite()) return;
    srWatcherStarted = true;
    let srTimer = null;

    const inspectSmartRecruiters = () => {
      if (runInFlight) return;

      // A. Listing page late-render catch (`#st-apply` often renders ~2.2s after navigation)
      if (!srListingHandled && isSmartRecruitersListingPage()) {
        srListingHandled = true;
        if (!document.getElementById('toby-ext-banner')) {
          runTobyFill(false);
        }
        return;
      }

      // B. OneClick UI Step 1 delayed Angular mount catch (~3-6s after navigation!)
      const step1El = document.querySelector('[data-test="personal-information"]');
      const hasStep1Controls = Boolean(
        (step1El && isVisible(step1El)) ||
          document.querySelector('spl-input#first-name-input, [data-test="personal-info-first-name-input"], spl-dropzone[data-test="resume-upload"]'),
      );
      if (hasStep1Controls) {
        if (!srStep1Filled) {
          srStep1Filled = true;
          runTobyFill(true);
        }
        return;
      }

      // C. OneClick UI Step 2 mount catch (after Step 1 unmounts on "Next")
      if (srStep2Filled) return;
      if (!/\/oneclick-ui\//i.test(window.location.pathname || '') && !document.querySelector('oc-app-root, oc-oneclick-form')) {
        return;
      }
      const unfilled = collectUnfilledFields();
      if (unfilled.length === 0) return;
      srStep2Filled = true;
      showBanner('⚡ SmartRecruiters Step 2 detected — filling screening & EEO questions...', currentJob, false);
      runAiScreenFill(currentJob, false);
    };

    // Startup poll (up to ~18s) so slow Angular OneClick UI hydration NEVER slips past a quiet MutationObserver!
    let startupPolls = 0;
    const pollInterval = setInterval(() => {
      startupPolls += 1;
      inspectSmartRecruiters();
      if (srStep1Filled || srStep2Filled || (srListingHandled && !/\/oneclick-ui\//i.test(window.location.pathname || '')) || startupPolls >= 28) {
        clearInterval(pollInterval);
      }
    }, 650);

    const obs = new MutationObserver(() => {
      clearTimeout(srTimer);
      srTimer = setTimeout(inspectSmartRecruiters, 700);
    });
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true });
    }
    document.addEventListener(
      'click',
      (ev) => {
        // Pin exact matched Sheet job whenever user clicks "I'm interested" on a SmartRecruiters listing page
        const applyHost = ev.target?.closest?.('#st-apply, a.js-oneclick, [data-sr-track="apply"]');
        if (applyHost) {
          if (currentJob?.row) {
            chrome.runtime.sendMessage({ type: 'TOBY_PIN_EXTERNAL_APPLY', job: currentJob });
          } else {
            ensureJobAndPdfsLoaded(true).then((loaded) => {
              if (loaded?.job?.row) {
                chrome.runtime.sendMessage({ type: 'TOBY_PIN_EXTERNAL_APPLY', job: loaded.job });
              }
            });
          }
          return;
        }
        const nextHost = ev.target?.closest?.('oc-button[data-test="footer-next"], button');
        if (!nextHost) return;
        const txt = (nextHost.innerText || '').trim();
        if (/^next$|^continue$/i.test(txt)) {
          clearTimeout(srTimer);
          srTimer = setTimeout(inspectSmartRecruiters, 1500);
        }
      },
      true,
    );
    window.addEventListener('popstate', () => {
      clearTimeout(srTimer);
      srTimer = setTimeout(inspectSmartRecruiters, 800);
    });
  }

  // Auto-Detect Application Confirmation Screens -> Auto-"Mark Applied" + "▶ Next Role" chaining!
  function detectApplicationConfirmation() {
    if (/linkedin\.com|joinhandshake\.com/i.test(window.location.hostname)) return false;
    // Never fire on a SmartRecruiters / Oracle Cloud job listing or email verification gate!
    if (isSmartRecruitersListingPage()) return false;
    if (typeof isOracleEmailGatePage === 'function' && isOracleEmailGatePage()) return false;
    if (typeof isOracleJobDetailPage === 'function' && isOracleJobDetailPage()) return false;
    if (isSmartRecruitersSite() && document.querySelector('oc-app-root') && !document.querySelector('[data-test="confirmation-page"], oc-confirmation-page')) {
      const hasBodyText = (document.body?.innerText || '').trim().length >= 30;
      if (!hasBodyText) return false;
    }
    // Strict guard: never trigger if an active application form is still visible!
    const activeFormNodes = (
      typeof qsaDeep === 'function'
        ? qsaDeep(
            'input[type="file"], input#first_name, input#_systemfield_name, input[name="resume"], input[data-automation-id="legalNameSection_firstName"], [data-test="personal-information"]',
          )
        : Array.from(
            document.querySelectorAll(
              'input[type="file"], input#first_name, input#_systemfield_name, input[name="resume"], input[data-automation-id="legalNameSection_firstName"], [data-test="personal-information"]',
            ),
          )
    ).filter((n) => isVisible(n));
    if (activeFormNodes.length > 0) return false;
    if (collectUnfilledFields().length >= 3) return false;

    const explicitNode = document.querySelector(
      '[data-automation-id="thankYouMessage"], [data-test="confirmation-page"], [data-ui="application-confirmation"], [data-qa="applicationConfirmation"], .apply-flow-confirmation, .apply-flow__confirmation, .iCIMS_SuccessMessage, #application_confirmation, .application-confirmation, .confirmation-page',
    );
    if (explicitNode && isVisible(explicitNode)) return true;

    const pathLow = (window.location.pathname || '').toLowerCase();
    const urlConfirm = /\/(?:confirmation|thanks|thank-you|submitted)\/?$/.test(pathLow);
    const bodyClone = document.body?.innerText || '';
    const sample = bodyClone.slice(0, 4500);
    const strongCopy =
      /thank\s+you\s+for\s+(?:applying|your\s+application|submitting\s+your\s+application)|your\s+application\s+(?:has\s+been|was)\s+(?:submitted|received)|we\s+(?:have\s+)?received\s+your\s+application|application\s+(?:successfully\s+)?submitted|application\s+sent\b/i.test(
        sample,
      );
    if (strongCopy) return true;
    if (urlConfirm && /thank\s+you|submitted|received/i.test(sample)) return true;
    return false;
  }

  let confirmWatcherStarted = false;
  let confirmInFlight = false;
  function startSubmissionConfirmationWatcher() {
    if (confirmWatcherStarted || window !== window.top) return;
    if (/linkedin\.com|joinhandshake\.com/i.test(window.location.hostname)) return;
    confirmWatcherStarted = true;
    let cTimer = null;

    const checkConfirm = async () => {
      if (confirmInFlight) return;
      if (!detectApplicationConfirmation()) return;
      confirmInFlight = true;
      try {
        if (!currentJob) {
          await ensureJobAndPdfsLoaded(false);
        }
        const job = currentJob;
        if (!job?.row) return;
        const flagKey = `toby_auto_applied_row_${job.row}`;
        try {
          if (sessionStorage.getItem(flagKey) === '1') return;
        } catch {}

        const resp = await new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: 'TOBY_MARK_APPLIED', job }, (r) => resolve(r || {}));
        });
        if (resp?.ok) {
          try {
            sessionStorage.setItem(flagKey, '1');
          } catch {}
          showAppliedChainBanner(job, resp.nextJob || null, true, 'applied');
        }
      } finally {
        confirmInFlight = false;
      }
    };

    setTimeout(checkConfirm, 900);
    const obs = new MutationObserver(() => {
      clearTimeout(cTimer);
      cTimer = setTimeout(checkConfirm, 800);
    });
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener('popstate', () => {
      clearTimeout(cTimer);
      cTimer = setTimeout(checkConfirm, 900);
    });
  }

  // Workday Sign-In / Create Account Email Prefill (NEVER touches password fields — leaves password to Chrome!)
  function prefillWorkdaySignInEmail() {
    if (!isWorkdaySite()) return false;
    const isAuthView = Boolean(
      document.querySelector(
        '[data-automation-id="signInContent"], [data-automation-id="createAccountContent"], [data-automation-id="signInForm"], input[type="password"]',
      ),
    );
    if (!isAuthView) return false;
    const emailInp =
      document.querySelector('input[data-automation-id="email"]') ||
      document.querySelector('[data-automation-id="signInContent"] input[type="text"], [data-automation-id="signInContent"] input[type="email"]') ||
      document.querySelector('input[type="email"][autocomplete="username"], input[type="email"]');
    if (!emailInp || emailInp.disabled || emailInp.readOnly || !isVisible(emailInp)) return false;
    if (!(emailInp.value || '').trim()) {
      setVal(emailInp, P.email);
      emailInp.dispatchEvent(new Event('blur', { bubbles: true }));
      highlightField(emailInp, '#38bdf8');
      showBanner(
        '🔐 Workday Sign-In detected — prefilled your email! Sign in with Chrome Password Manager and Toby will auto-fill Step 1 right after.',
        currentJob,
        true,
        0,
      );
      return true;
    }
    return false;
  }

  // LinkedIn -> External ATS Handoff: pins the matched Sheet job when you click Apply on linkedin.com/jobs/*
  // so destination Workday/Greenhouse/Ashby tabs with non-obvious URL slugs still get your exact tailored PDF!
  let liHandoffStarted = false;
  function startLinkedInApplyHandoff() {
    if (liHandoffStarted || !/linkedin\.com$/i.test(window.location.hostname)) return;
    liHandoffStarted = true;
    let lastHref = '';

    const syncLinkedInJob = async () => {
      if (window.location.href === lastHref && currentJob?.row) return;
      lastHref = window.location.href;
      await ensureJobAndPdfsLoaded(true);
    };
    syncLinkedInJob();

    document.addEventListener(
      'click',
      (ev) => {
        const target = ev.target?.closest?.('button, a');
        if (!target) return;
        const txt = `${target.innerText || ''} ${target.getAttribute('aria-label') || ''}`.trim();
        if (/\bapply\b/i.test(txt) && !/applied/i.test(txt)) {
          if (currentJob?.row) {
            chrome.runtime.sendMessage({ type: 'TOBY_PIN_EXTERNAL_APPLY', job: currentJob });
          } else {
            ensureJobAndPdfsLoaded(true).then((loaded) => {
              if (loaded?.job?.row) {
                chrome.runtime.sendMessage({ type: 'TOBY_PIN_EXTERNAL_APPLY', job: loaded.job });
              }
            });
          }
        }
      },
      true,
    );

    const obs = new MutationObserver(() => {
      if (window.location.href !== lastHref) {
        setTimeout(syncLinkedInJob, 700);
      }
    });
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true });
    }
  }

  // Oracle Cloud HCM & BambooHR / Workable SPA Step Watcher:
  // Catches slow KnockoutJS hydration (~4.6s on Oracle Cloud!), Job Detail -> Email Gate -> `/apply/section/1` -> `/section/2` transitions,
  // and runs STRICTLY ONCE per URL pathname (`filledExtPaths`) so Toby NEVER loops on the same step!
  let extAtsWatcherStarted = false;
  let lastExtPath = '';
  function startOracleAndExtendedStepWatcher() {
    if (extAtsWatcherStarted || (!isOracleCloudSite() && !isBambooHrSite() && !isWorkableSite())) return;
    extAtsWatcherStarted = true;
    let extTimer = null;

    const checkExtStep = () => {
      if (runInFlight) return;
      const curPath = window.location.pathname || '';
      if (filledExtPaths.has(curPath)) return;

      // Catch late-hydrating Oracle Cloud job detail page (~4.6s!)
      if (isOracleJobDetailPage()) {
        if (lastExtPath !== curPath && !document.getElementById('toby-ext-banner')) {
          lastExtPath = curPath;
          filledExtPaths.add(curPath);
          runTobyFill(false);
        }
        return;
      }

      const fields = collectUnfilledFields();
      const hasFileInp = Boolean(qsaDeep('input[type="file"]').length);
      if (!fields.length && !hasFileInp) return;

      // Mark this pathname as handled BEFORE invoking so MutationObserver / banner edits NEVER re-trigger a second loop!
      filledExtPaths.add(curPath);
      const pathChanged = curPath !== lastExtPath;
      lastExtPath = curPath;

      if (isOracleCloudSite() && (pathChanged || hasFileInp || isOracleEmailGatePage())) {
        runTobyFill(true);
      } else {
        runAiScreenFill(currentJob, false);
      }
    };

    // Startup poll for slow Oracle Cloud KnockoutJS hydration (~4.6s after navigation) — stops as soon as handled once!
    if (isOracleCloudSite()) {
      let orcPolls = 0;
      const orcPollInterval = setInterval(() => {
        orcPolls += 1;
        checkExtStep();
        if (filledExtPaths.has(window.location.pathname || '') || orcPolls >= 26) {
          clearInterval(orcPollInterval);
        }
      }, 700);
    }

    const obs = new MutationObserver(() => {
      clearTimeout(extTimer);
      extTimer = setTimeout(checkExtStep, 1100);
    });
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true });
    }
    document.addEventListener(
      'click',
      (ev) => {
        if (!isOracleCloudSite()) return;
        const btn = ev.target?.closest?.('button, a');
        if (!btn) return;
        const txt = `${btn.innerText || ''} ${btn.getAttribute('aria-label') || ''}`.trim();
        if (/^apply\s+now$/i.test(txt)) {
          if (currentJob?.row) {
            chrome.runtime.sendMessage({ type: 'TOBY_PIN_EXTERNAL_APPLY', job: currentJob });
          } else {
            ensureJobAndPdfsLoaded(true).then((loaded) => {
              if (loaded?.job?.row) {
                chrome.runtime.sendMessage({ type: 'TOBY_PIN_EXTERNAL_APPLY', job: loaded.job });
              }
            });
          }
          clearTimeout(extTimer);
          extTimer = setTimeout(checkExtStep, 1700);
        } else if (/^next$|^continue$|^save\s+and\s+continue$/i.test(txt)) {
          clearTimeout(extTimer);
          extTimer = setTimeout(checkExtStep, 1700);
        }
      },
      true,
    );
    window.addEventListener('popstate', () => {
      clearTimeout(extTimer);
      extTimer = setTimeout(checkExtStep, 1100);
    });
  }

  // Auto-run smoothly ~1.2s after ATS form renders
  setTimeout(() => {
    prefillWorkdaySignInEmail();
    runTobyFill(false);
    startWorkdayStepWatcher();
    startSmartRecruitersStepWatcher();
    startAshbyTabWatcher();
    startOracleAndExtendedStepWatcher();
    startSubmissionConfirmationWatcher();
    startLinkedInApplyHandoff();
  }, 1200);
})();
