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
    company: 'North Carolina State University',
  };

  let currentJob = null;
  let missingIdx = 0;
  let bannerMinimized = false;
  let runInFlight = false;
  let cachedResumeFile = null;
  let cachedClFile = null;
  let workdayAutoContinue = true;
  let workdayWatcherStarted = false;
  let lastWorkdayStepKey = '';
  const filledWorkdaySteps = new Set();

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function isWorkdaySite() {
    if (/\.myworkdayjobs\.com$|\.myworkday\.com$/i.test(window.location.hostname)) return true;
    return Boolean(
      document.querySelector('[data-automation-id="progressBar"], [data-automation-id="bottom-navigation-next-button"]'),
    );
  }

  function detectWorkdayStep() {
    if (!isWorkdaySite()) return null;
    const isAutofillResumeUrl = /autofillWithResume/i.test(window.location.pathname + window.location.hash);
    const activeEl =
      document.querySelector('[data-automation-id="progressBarActiveStep"]') ||
      document.querySelector('[aria-current="step"]');
    const headingEl =
      document.querySelector('[data-automation-id="applyFlowPage"] h2') ||
      document.querySelector('main h2') ||
      document.querySelector('h2');
    let title = ((activeEl?.innerText || headingEl?.innerText || '').replace(/\s+/g, ' ').trim()).slice(0, 60);
    if (!title && isAutofillResumeUrl) title = 'Autofill with Resume';
    if (!title && document.querySelector('[data-automation-id="file-upload-drop-zone"]')) {
      title = 'Upload Resume';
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
    return {
      title,
      stepNum,
      totalSteps,
      isReview: /\breview\b/i.test(title),
      isAutofillResume: isAutofillResumeUrl || /autofill\s+with\s+resume/i.test(title),
      key: `${title.toLowerCase()}::${window.location.pathname}`,
      label: stepNum && totalSteps ? `Step ${stepNum}/${totalSteps}: ${title}` : title,
    };
  }

  let jobFetchPromise = null;
  async function ensureJobAndPdfsLoaded(forceRefresh = false) {
    if (!forceRefresh && currentJob && cachedResumeFile) {
      return { job: currentJob, resumeFile: cachedResumeFile, clFile: cachedClFile };
    }
    if (jobFetchPromise && !forceRefresh) return jobFetchPromise;
    jobFetchPromise = (async () => {
      try {
        const resp = await new Promise((resolve) => {
          chrome.runtime.sendMessage(
            { type: 'TOBY_GET_JOB_AND_PDFS', pageUrl: window.location.href, pageTitle: document.title || '' },
            (r) => resolve(r || {}),
          );
        });
        const job = resp?.job || currentJob || null;
        if (job) currentJob = job;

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

        if (resp?.resumeB64) cachedResumeFile = base64ToPdfFile(resp.resumeB64, resumeFileName);
        if (resp?.coverLetterB64) cachedClFile = base64ToPdfFile(resp.coverLetterB64, clFileName);
        return { job: currentJob, resumeFile: cachedResumeFile, clFile: cachedClFile };
      } finally {
        jobFetchPromise = null;
      }
    })();
    return jobFetchPromise;
  }

  function hasWorkdayUploadedFileNear(el) {
    const scope =
      el?.closest('[data-automation-id="resumeSection"], [data-automation-id*="file-upload"], [data-automation-id*="attachment"], section, form') ||
      document;
    const uploadedItems = Array.from(
      scope.querySelectorAll(
        '[data-automation-id="file-upload-item"], [data-automation-id="file-upload-successful"], [data-automation-id="file-upload-item-name"]',
      ),
    ).filter((n) => isVisible(n) && (n.innerText || '').trim().length > 0);
    return uploadedItems.length > 0;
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

      // On Workday, verify React accepted the file; if not, also trigger Drag-and-Drop on the dropzone!
      if (isWorkdaySite()) {
        await sleep(650);
        if (hasWorkdayUploadedFileNear(inputEl)) {
          highlightField(
            inputEl.closest('[data-automation-id="file-upload-drop-zone"]') || inputEl.parentElement || inputEl,
            '#10b981',
          );
          return true;
        }
        const dropZone =
          inputEl.closest('[data-automation-id="file-upload-drop-zone"]') ||
          document.querySelector('[data-automation-id="file-upload-drop-zone"]');
        if (dropZone) {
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
          await sleep(700);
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

    const rawInputs = Array.from(
      document.querySelectorAll('input[type="file"], input[data-automation-id="file-upload-input-ref"]'),
    );
    const hasDropZone = Boolean(document.querySelector('[data-automation-id="file-upload-drop-zone"]'));
    if (!rawInputs.length && !hasDropZone) return { attachedRes, attachedCl };

    // Always lazily load the tailored PDFs from background.js if Workday SPA navigated here after Sign-In!
    if (!cachedResumeFile) {
      await ensureJobAndPdfsLoaded(false);
    }
    if (!cachedResumeFile && !cachedClFile) return { attachedRes, attachedCl };

    const wdMode = isWorkdaySite();
    const wdStep = detectWorkdayStep();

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
    if (desc && desc.set) desc.set.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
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

  function getSectionHeading(el) {
    let heading = '';
    let schoolCtx = '';
    let cur = el.parentElement;
    for (let depth = 0; cur && depth < 10; depth++) {
      if (!heading) {
        const h = cur.querySelector(
          ':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > legend, :scope > .section-header, :scope > [data-automation-id="educationSectionHeader"]',
        );
        if (h && (h.innerText || '').trim()) {
          heading = (h.innerText || '').trim().slice(0, 70);
        }
      }
      if (!schoolCtx) {
        const schoolInp = Array.from(cur.querySelectorAll('input[type="text"], input:not([type])')).find((inp) => {
          if (inp === el || !isVisible(inp)) return false;
          const v = (inp.value || '').trim();
          if (!v) return false;
          const lbl = getRichLabel(inp).toLowerCase();
          return /school|university|institution/.test(lbl);
        });
        if (schoolInp) {
          schoolCtx = (schoolInp.value || '').trim().slice(0, 60);
        }
      }
      if (heading && schoolCtx) break;
      cur = cur.parentElement;
    }
    if (heading && schoolCtx) return `${heading} | School: ${schoolCtx}`;
    if (schoolCtx) return `Education | School: ${schoolCtx}`;
    return heading;
  }

  function getRichLabel(el) {
    const parts = [];
    const lby = el.getAttribute('aria-labelledby');
    if (lby) {
      lby.split(/\s+/).forEach((id) => {
        const n = document.getElementById(id);
        if (n) parts.push((n.innerText || '').trim());
      });
    }
    if (el.id) {
      try {
        const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l) parts.push((l.innerText || '').trim());
      } catch {}
    }
    const wl = el.closest('label');
    if (wl) parts.push((wl.innerText || '').trim());
    const wrap = el.closest(
      '.application-question,.ashby-application-form-field-entry,fieldset,.field,[class*="field"],[class*="question"],[data-automation-id*="formField"]',
    );
    if (wrap) {
      const qEl = wrap.querySelector('legend,label,h3,h4,[class*="label"],[data-automation-id*="label"]');
      if (qEl) parts.push((qEl.innerText || '').trim());
    }
    ['aria-label', 'placeholder', 'name', 'id', 'autocomplete'].forEach((a) => {
      const v = el.getAttribute(a);
      if (v) parts.push(v);
    });
    return Array.from(new Set(parts.filter(Boolean))).join(' | ').replace(/\s+/g, ' ').slice(0, 300);
  }

  function isFieldRequired(el, labelTxt) {
    if (el.required || el.getAttribute('aria-required') === 'true') return true;
    return /\*/.test(labelTxt);
  }

  function hasCountryCodeDropdown() {
    return Array.from(document.querySelectorAll('input[role="combobox"], select')).some((el) => {
      if (!isVisible(el)) return false;
      return /\bcountry\b/i.test(getRichLabel(el));
    });
  }

  function collectUnfilledFields() {
    document.querySelectorAll('[data-toby-id]').forEach((n) => n.removeAttribute('data-toby-id'));
    const fields = [];
    let seq = 0;

    // 1. Text inputs, textareas & Workday prompt searchboxes
    document
      .querySelectorAll(
        'input:not([type=hidden]):not([type=file]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]):not([type=password]), textarea',
      )
      .forEach((el) => {
        if (el.disabled || el.readOnly || !isVisible(el)) return;
        if ((el.id || '').includes('iti-')) return;
        if ((el.getAttribute('role') || '').toLowerCase() === 'combobox') return;
        const promptContainer = el.closest('[data-automation-id="multiSelectContainer"], [data-automation-id*="prompt"]');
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
          placeholder: el.getAttribute('placeholder') || '',
          required: isFieldRequired(el, label),
        });
      });

    // 2. Native <select>
    document.querySelectorAll('select').forEach((sel) => {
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

    // 3. React-Select / ARIA comboboxes
    document.querySelectorAll('input[role="combobox"]').forEach((cb) => {
      if (cb.disabled || !isVisible(cb) || (cb.id || '').includes('iti-')) return;
      const ctrl = cb.closest('.select__control, [class*="control"]');
      const existingVal = ctrl?.querySelector('.select__single-value, [class*="singleValue"], .select__multi-value');
      if (existingVal && (existingVal.innerText || '').trim()) return;
      const label = getRichLabel(cb);
      const id = `tf_${seq++}`;
      cb.setAttribute('data-toby-id', id);
      fields.push({
        id,
        kind: 'combobox',
        section: getSectionHeading(cb),
        label,
        required: isFieldRequired(cb, label),
      });
    });

    // 3b. Workday & ARIA listbox dropdown buttons (e.g. Degree* "Select One ▼")
    document
      .querySelectorAll('button[aria-haspopup="listbox"], button[data-automation-id="degree"], button[data-automation-id*="dropdown"]')
      .forEach((btn) => {
        if (btn.disabled || !isVisible(btn) || btn.closest('#toby-ext-banner')) return;
        const txt = (btn.innerText || '').replace(/\s+/g, ' ').trim();
        if (txt && !/^select(\s+one)?$|^choose(\s+one)?$|^--+$|^please\s+select/i.test(txt)) return;
        const label = getRichLabel(btn);
        if (!label || /captcha|search jobs|filter|sign in|menu|language/i.test(label)) return;
        const id = `tf_${seq++}`;
        btn.setAttribute('data-toby-id', id);
        fields.push({
          id,
          kind: 'listbox_button',
          section: getSectionHeading(btn),
          label,
          required: isFieldRequired(btn, label),
        });
      });

    // 4. Unchecked radio groups
    const seenRadios = new Set();
    document.querySelectorAll('input[type=radio]').forEach((rad) => {
      if (rad.disabled || !rad.name || seenRadios.has(rad.name)) return;
      seenRadios.add(rad.name);
      const group = Array.from(document.querySelectorAll(`input[type=radio][name="${CSS.escape(rad.name)}"]`));
      if (group.some((r) => r.checked)) return;
      if (!group.some((r) => isVisible(r) || isVisible(r.closest('label')))) return;
      const wrap = rad.closest('fieldset,.field,.application-question,.ashby-application-form-field-entry,[class*="question"]');
      const label = (wrap?.querySelector('legend,label,h3,h4')?.innerText || getRichLabel(rad)).trim().replace(/\s+/g, ' ').slice(0, 280);
      const options = [];
      const id = `tf_${seq++}`;
      group.forEach((r) => {
        r.setAttribute('data-toby-id', id);
        const optTxt = (
          r.closest('label')?.innerText ||
          (r.id && document.querySelector(`label[for="${CSS.escape(r.id)}"]`)?.innerText) ||
          r.value ||
          ''
        ).trim();
        if (optTxt) options.push(optTxt);
      });
      if (options.length > 0) {
        fields.push({
          id,
          kind: 'radio',
          section: getSectionHeading(rad),
          label,
          options,
          required: isFieldRequired(rad, label),
        });
      }
    });

    // 5. Ashby / custom Yes-No pill button groups
    document.querySelectorAll('.ashby-application-form-yesno, [role="radiogroup"]').forEach((grp) => {
      if (!isVisible(grp) || grp.querySelector('input[type=radio]')) return;
      const btns = Array.from(grp.querySelectorAll('button')).filter((b) => isVisible(b));
      if (btns.length < 2 || btns.length > 8) return;
      if (btns.some((b) => b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-checked') === 'true')) return;
      const id = `tf_${seq++}`;
      grp.setAttribute('data-toby-id', id);
      const wrap = grp.closest('.ashby-application-form-field-entry,.application-question,fieldset,[class*="field"]');
      const label = (wrap?.querySelector('label,legend,h3,h4')?.innerText || grp.getAttribute('aria-label') || '')
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 280);
      fields.push({
        id,
        kind: 'button_group',
        section: getSectionHeading(grp),
        label,
        options: btns.map((b) => (b.innerText || '').trim()).filter(Boolean),
        required: isFieldRequired(grp, label),
      });
    });

    // 6. Unchecked checkboxes (privacy / acknowledgment / Race & Ethnicity / Disability self-id)
    // Includes Workday custom checkboxes where native <input> has opacity:0 inside a visible checkboxPanel/label!
    document.querySelectorAll('input[type=checkbox]').forEach((chk) => {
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

  function getCheckboxVisualTarget(chk) {
    if (!chk) return null;
    if (isVisible(chk)) return chk;
    const panel = chk.closest('[data-automation-id="checkboxPanel"], [data-automation-id="checkbox"], label');
    if (panel && isVisible(panel)) return panel;
    if (chk.id) {
      try {
        const lbl = document.querySelector(`label[for="${CSS.escape(chk.id)}"]`);
        if (lbl && isVisible(lbl)) return lbl;
      } catch {}
    }
    const parent = chk.parentElement;
    if (parent && isVisible(parent) && parent.getBoundingClientRect().height <= 80) return parent;
    return null;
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

  function _isNegatedText(txt) {
    return /\b(?:not|no|never|none|neither|do\s+not|don'?t|non-?veteran)\b/i.test(String(txt || ''));
  }

  function _isAffirmativeVeteranOption(txt) {
    const t = String(txt || '').toLowerCase();
    // HARD BLOCK: "I identify as a veteran, just not a protected veteran" STILL claims veteran status!
    if (/\b(?:identify\s+as\s+a\s+veteran|just\s+not\s+a\s+protected\s+veteran|identify\s+as\s+one\s+or\s+more|i\s+am\s+a\s+(?:protected\s+)?veteran|disabled\s+veteran|recently\s+separated|active\s+duty|armed\s+forces|medal\s+veteran)\b/.test(t)) {
      return true;
    }
    if (/\b(?:i\s+am\s+not\s+a\s+(?:protected\s+)?veteran|no,?\s+i\s+am\s+not|non-?veteran|do\s+not\s+identify|not\s+applicable)\b/.test(t)) {
      return false;
    }
    return /\b(?:protected\s+veteran|yes\b)\b/.test(t);
  }

  function _isSafeMatch(targetLower, optText) {
    const t = String(optText || '').trim().toLowerCase();
    if (!t) return false;

    // 1. Strict Gender guard
    if ((targetLower === 'male' || targetLower === 'man') && t.includes('female')) return false;
    // 2. Strict Degree guard
    if (targetLower.includes('master') && t.includes('bachelor')) return false;
    if (targetLower.includes('bachelor') && t.includes('master')) return false;
    // 3. Strict Veteran negation guard (NEVER pick an affirmative veteran option for Nitin!)
    if (targetLower.includes('veteran') && _isNegatedText(targetLower)) {
      if (_isAffirmativeVeteranOption(t)) return false;
      if (!_isNegatedText(t)) return false;
    }
    // 4. General negation polarity guard (except "Asian (Not Hispanic or Latino)" where "not" modifies Hispanic)
    const targetNeg = _isNegatedText(targetLower) && !targetLower.includes('asian');
    const optNeg = _isNegatedText(t) && !t.includes('not hispanic');
    if (targetNeg && !optNeg) return false;
    if (!targetNeg && targetLower !== 'asian' && optNeg && (targetLower === 'yes' || targetLower.startsWith('yes'))) return false;
    return true;
  }

  function _matchOptionElement(opts, candidates) {
    const list = Array.isArray(candidates) ? candidates : [candidates];
    for (const rawTarget of list) {
      const targetLower = String(rawTarget || '').toLowerCase().trim();
      if (!targetLower) continue;
      const safeOpts = opts.filter((o) => _isSafeMatch(targetLower, o.innerText || o.text || ''));
      if (!safeOpts.length) continue;

      const isUS = /\bunited states\b/.test(targetLower);
      if (isUS) {
        const usMatch = safeOpts.find((o) => {
          const t = (o.innerText || o.text || '').trim().toLowerCase();
          return /\bunited states\b/.test(t) && !t.includes('minor') && !t.includes('virgin') && !t.includes('outlying');
        });
        if (usMatch) return usMatch;
      }
      // Special high-precision Veteran negative matcher (prefers "I am not a veteran" over "not a protected veteran"!)
      if (targetLower.includes('veteran') && _isNegatedText(targetLower)) {
        const notVetExact = safeOpts.find((o) => {
          const t = (o.innerText || o.text || '').trim().toLowerCase();
          return /\b(?:i\s+am\s+not\s+a\s+veteran|not\s+a\s+veteran|non-?veteran)\b/.test(t) && !t.includes('protected');
        });
        if (notVetExact) return notVetExact;
        const vetNo = safeOpts.find((o) => {
          const t = (o.innerText || o.text || '').trim().toLowerCase();
          return (
            /\b(?:i\s+am\s+not\s+a\s+protected\s+veteran|not\s+a\s+protected\s+veteran|no,?\s+i\s+am\s+not)\b/.test(t) &&
            !t.includes('wish to answer') &&
            !t.includes('wish to self') &&
            !t.includes('decline')
          );
        });
        if (vetNo) return vetNo;
      }
      // 1. Exact match
      let m = safeOpts.find((o) => (o.innerText || o.text || '').trim().toLowerCase() === targetLower);
      if (m) return m;
      // 2. Starts-with match
      m = safeOpts.find((o) => (o.innerText || o.text || '').trim().toLowerCase().startsWith(targetLower));
      if (m) return m;
      // 3. Contains match
      m = safeOpts.find((o) => (o.innerText || o.text || '').trim().toLowerCase().includes(targetLower));
      if (m) return m;
      // 4. Token overlap for multi-word terms like "Business Administration" / "Computer Engineering"
      const tokens = targetLower.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !['the', 'and', 'for', 'not'].includes(w));
      if (tokens.length >= 2) {
        m = safeOpts.find((o) => {
          const t = (o.innerText || o.text || '').trim().toLowerCase();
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
    btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    btn.click();

    const readListboxOpts = () =>
      Array.from(
        document.querySelectorAll(
          'ul[role="listbox"] li, [role="listbox"] [role="option"], [data-automation-id="promptOption"], [role="option"]',
        ),
      ).filter((o) => {
        if (!isVisible(o) || o.closest('#toby-ext-banner')) return false;
        const t = (o.innerText || '').trim().toLowerCase();
        return t && !/^select(\s+one)?$|^no\s+items|^loading/.test(t);
      });

    let opts = [];
    for (let i = 0; i < 6; i++) {
      await sleep(160);
      opts = readListboxOpts();
      if (opts.length > 0) break;
    }

    const chosen = _matchOptionElement(opts, candidates);
    if (chosen) {
      chosen.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      chosen.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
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
        ? ["Master's", "Master's Degree", 'Master of Engineering', 'Master of Science', 'Master', 'Graduate']
        : ["Bachelor's", "Bachelor's Degree", 'Bachelor of Technology', 'Bachelor of Engineering', 'Bachelor of Science', 'Bachelor', 'Undergraduate'];

      const fieldCandidates = isNcsu
        ? ['Engineering Management', 'Business Administration', 'Business Management', 'Business Admin', 'Management']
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
        if (pCont && pCont.querySelector('[data-automation-id="selectedItem"], [data-automation-id="selectedItemList"] li')) {
          continue;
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

    // 1. Checkboxes: Race/Ethnicity ("Asian") & Disability ("No, I do not have a disability") & Veteran ("not a veteran")
    const allCheckboxes = Array.from(document.querySelectorAll('input[type=checkbox]')).filter(
      (chk) => !chk.disabled && !chk.checked && Boolean(getCheckboxVisualTarget(chk)),
    );
    for (const chk of allCheckboxes) {
      const lbl = getRichLabel(chk).toLowerCase();
      const sec = getSectionHeading(chk).toLowerCase();
      const fullCtx = `${sec} ${lbl}`;

      // Race / Ethnicity checkbox -> Asian (including "Asian (United States of America)" & "Asian (Not Hispanic or Latino)")
      if (
        /\basian\b/.test(lbl) &&
        !/pacific|hawaiian|two\s+or\s+more|white|black|african|american\s+indian|alaska|native\s+hawaiian|decline|prefer\s+not/.test(lbl)
      ) {
        if (await clickCheckboxReliable(chk)) filled += 1;
        continue;
      }
      // Disability CC-305 checkbox -> strictly "No, I do not have a disability"
      if (
        /no,?\s+i\s+do\s+not\s+have\s+a\s+disability|i\s+do\s+not\s+have\s+a\s+disability|no,?\s+i\s+don'?t\s+have\s+a\s+disability/.test(lbl)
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

    // 2. Workday Listbox dropdown buttons: Veteran (also repairs wrong affirmative selection!), Gender, Hispanic, Race, Disability
    const lbButtons = Array.from(
      document.querySelectorAll('button[aria-haspopup="listbox"], button[data-automation-id*="dropdown"], button[data-automation-id*="veteran"], button[data-automation-id*="gender"], button[data-automation-id*="ethnicity"], button[data-automation-id*="hispanic"]'),
    ).filter((b) => !b.disabled && isVisible(b) && !b.closest('#toby-ext-banner'));

    for (const btn of lbButtons) {
      const lbl = getRichLabel(btn).toLowerCase();
      const txt = (btn.innerText || '').replace(/\s+/g, ' ').trim();
      const isUnselected = !txt || /^select(\s+one)?$|^choose(\s+one)?$|^--+$|^please\s+select/i.test(txt);

      if (/veteran/.test(lbl)) {
        // Fix if unselected OR if mistakenly set to an affirmative veteran option (including "I identify as a veteran, just not a protected veteran"!)
        if (isUnselected || _isAffirmativeVeteranOption(txt)) {
          const ok = await selectListboxButtonOption(btn, [
            'I am not a veteran',
            'Not a veteran',
            'I am not a protected veteran',
            'No, I am not a protected veteran',
            'Not a protected veteran',
            'No',
          ]);
          if (ok) filled += 1;
        }
      } else if (isUnselected && /hispanic|latino/.test(lbl)) {
        if (await selectListboxButtonOption(btn, ['No', 'No, not Hispanic or Latino', 'Not Hispanic or Latino'])) filled += 1;
      } else if (isUnselected && /race|ethnic/.test(lbl)) {
        if (await selectListboxButtonOption(btn, ['Asian (United States of America)', 'Asian (Not Hispanic or Latino)', 'South Asian', 'Asian'])) {
          filled += 1;
        }
      } else if (isUnselected && /\bgender\b|\bsex\b/.test(lbl)) {
        if (await selectListboxButtonOption(btn, ['Male', 'Man'])) filled += 1;
      } else if (isUnselected && /disab/.test(lbl)) {
        if (
          await selectListboxButtonOption(btn, [
            'No, I do not have a disability',
            'I do not have a disability',
            'No, I do not have a disability and have not had one in the past',
            'No',
          ])
        ) {
          filled += 1;
        }
      }
    }

    return filled;
  }

  async function selectComboboxOption(cb, targetVal, searchHint = '') {
    const ctrl = cb.closest('.select__control, [class*="control"]');
    const toggleBtn = ctrl ? ctrl.querySelector('button') : null;
    if (toggleBtn) {
      toggleBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      toggleBtn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      toggleBtn.click();
    } else if (ctrl) {
      ctrl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      ctrl.click();
    }
    cb.focus();

    const searchTxt = (searchHint || '').trim();
    const isAsync = /raleigh|north carolina|university|college|school/i.test(searchTxt || targetVal);
    if (searchTxt) {
      setVal(cb, searchTxt);
      await sleep(isAsync ? 680 : 320);
    } else {
      await sleep(260);
    }

    const readVisibleOpts = () =>
      Array.from(document.querySelectorAll('.select__option, [class*="select__option"], [role="option"]')).filter(
        (o) => !o.closest('.iti__country-list') && isVisible(o),
      );

    let opts = readVisibleOpts();
    // If empty and we haven't typed yet, try typing the target value as a search query!
    if (opts.length === 0 && !searchTxt && targetVal.length <= 36) {
      setVal(cb, targetVal);
      await sleep(450);
      opts = readVisibleOpts();
    }

    const chosen = _matchOptionElement(opts, [targetVal]);
    if (chosen) {
      chosen.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      chosen.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      chosen.click();
      highlightField(cb, '#10b981');
      await sleep(120);
      return true;
    }

    // Close menu cleanly if no match
    if (toggleBtn) toggleBtn.click();
    else cb.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    await sleep(90);
    return false;
  }

  async function executeAiActions(actions) {
    let count = 0;
    for (const act of actions || []) {
      if (!act?.id || !act?.action) continue;
      const val = String(act.value || '').trim();
      const nodes = Array.from(document.querySelectorAll(`[data-toby-id="${CSS.escape(act.id)}"]`));
      if (!nodes.length) continue;
      const el = nodes[0];

      try {
        if (act.action === 'type' && val) {
          const isWdPrompt =
            el.getAttribute('data-automation-id') === 'searchBox' ||
            Boolean(el.closest('[data-automation-id="multiSelectContainer"], [data-automation-id*="prompt"]'));
          if (isWdPrompt) {
            const cands = [val, ...(Array.isArray(act.fallbacks) ? act.fallbacks : [])];
            if (await selectWorkdayPromptOption(el, cands)) count += 1;
          } else if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
            setVal(el, val);
            el.dispatchEvent(new Event('blur', { bubbles: true }));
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
          } else if ((el.getAttribute('role') || '').toLowerCase() === 'combobox') {
            let ok = false;
            for (const cand of cands) {
              ok = await selectComboboxOption(el, cand, act.search || cand);
              if (ok) break;
            }
            if (ok) count += 1;
          }
        } else if (act.action === 'click' && val) {
          const targetLower = val.toLowerCase();
          if (el.type === 'radio') {
            const matchRad = nodes.find((r) => {
              const t = (
                r.closest('label')?.innerText ||
                (r.id && document.querySelector(`label[for="${CSS.escape(r.id)}"]`)?.innerText) ||
                r.value ||
                ''
              )
                .trim()
                .toLowerCase();
              return t === targetLower || t.startsWith(targetLower) || t.includes(targetLower);
            });
            if (matchRad) {
              matchRad.click();
              highlightField(matchRad.closest('label') || matchRad, '#10b981');
              count += 1;
            }
          } else {
            const btns = Array.from(el.querySelectorAll('button')).filter((b) => isVisible(b));
            const matchBtn =
              btns.find((b) => (b.innerText || '').trim().toLowerCase() === targetLower) ||
              btns.find((b) => (b.innerText || '').trim().toLowerCase().startsWith(targetLower)) ||
              btns.find((b) => (b.innerText || '').trim().toLowerCase().includes(targetLower));
            if (matchBtn) {
              matchBtn.click();
              highlightField(matchBtn, '#10b981');
              count += 1;
            }
          }
        } else if (act.action === 'check' && el.type === 'checkbox' && !el.checked) {
          if (await clickCheckboxReliable(el)) count += 1;
        }
      } catch {}
    }
    return count;
  }

  // Fallback deterministic filler ONLY if cloud AI is temporarily unreachable
  async function runOfflineFallbackFill() {
    const hasCountry = hasCountryCodeDropdown();
    let count = 0;
    document
      .querySelectorAll('input:not([type=hidden]):not([type=file]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]):not([type=password])')
      .forEach((el) => {
        if (el.disabled || el.readOnly || !isVisible(el) || (el.value || '').trim()) return;
        if ((el.getAttribute('role') || '').toLowerCase() === 'combobox' || (el.id || '').includes('iti-')) return;
        const h = getRichLabel(el).toLowerCase();
        let val = null;
        if (/first name|\bfname\b|given name/.test(h)) val = P.first;
        else if (/last name|\blname\b|family name|surname/.test(h)) val = P.last;
        else if (/full name|legal name/.test(h)) val = P.full;
        else if (/email/.test(h)) val = P.email;
        else if (/phone|mobile/.test(h)) val = hasCountry ? P.phoneLocal : P.phone;
        else if (/linkedin/.test(h)) val = P.linkedin;
        else if (/github/.test(h)) val = P.github;
        else if (/portfolio|website|personal site|url/.test(h)) val = P.portfolio;
        else if (/address\s*(?:line\s*)?2|apt|apartment|suite|unit\b/.test(h)) val = P.address2;
        else if (/address\s*(?:line\s*)?1|street\s*address|mailing\s*address|home\s*address|\baddress\b/.test(h)) val = P.address1;
        else if (/postal|zip/.test(h)) val = P.zip;
        else if (/\bcity\b/.test(h)) val = P.city;
        else if (/\bstate\b|province/.test(h)) val = P.state;
        if (val) {
          setVal(el, val);
          el.dispatchEvent(new Event('blur', { bubbles: true }));
          highlightField(el, '#10b981');
          count += 1;
        }
      });
    return count;
  }

  function findMissingRequiredNodes() {
    const fields = collectUnfilledFields();
    const missing = [];
    for (const f of fields) {
      if (!f.required) continue;
      const el = document.querySelector(`[data-toby-id="${CSS.escape(f.id)}"]`);
      if (el) {
        highlightField(el, '#f59e0b');
        missing.push({ el, label: f.label });
      }
    }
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
      !document.querySelector('input[type="file"], input[id="first_name"], input[role="combobox"]')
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
    const stepSuffix = wdStep ? ` • ${wdStep.label}` : '';
    const jobBadge = job?.company
      ? `<div style="font-size:11px;color:#a7f3d0;margin-bottom:4px;font-weight:700;">Toby AI v2.5 • ${job.company}${job.row ? ` (Row ${job.row})` : ''}${stepSuffix}</div>`
      : `<div style="font-size:11px;color:#7dd3fc;margin-bottom:4px;font-weight:700;">Toby AI v2.5 • Gemini Vision + Layout${stepSuffix}</div>`;

    bar.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
        <div>${jobBadge}<div>${text}</div></div>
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
                document.querySelector('input[type="file"], [data-automation-id="file-upload-drop-zone"]')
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
        const scraped = {
          url: window.location.href,
          page_title: document.title || '',
          company: '',
          title: (document.querySelector('h1, h2')?.innerText || '').trim().slice(0, 150),
          location: '',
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
        document.querySelectorAll('input[type="file"]').forEach((fi) => delete fi.dataset.tobyPdfAttached);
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
      showBanner(text, job, ready, missingCount);
    });
    bar.querySelector('#toby-missing-btn')?.addEventListener('click', jumpToNextMissing);
    bar.querySelector('#toby-applied-btn')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      btn.textContent = 'Saving...';
      chrome.runtime.sendMessage({ type: 'TOBY_MARK_APPLIED', job }, (r) => {
        btn.textContent = r?.ok ? '✅ Synced to Sheet!' : '⚠️ Retry';
      });
    });
    bar.querySelector('#toby-skip-btn')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      btn.textContent = 'Skipping...';
      chrome.runtime.sendMessage({ type: 'TOBY_SKIP_JOB', job }, (r) => {
        btn.textContent = r?.ok ? '⏭ Skipped!' : '⚠️ Retry';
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

  async function runAiPassOnce(job) {
    const fields = collectUnfilledFields();
    if (!fields.length) return { ok: true, count: 0, needsUser: [] };
    const resp = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: 'TOBY_SMART_FILL',
          fields,
          hasCountryDropdown: hasCountryCodeDropdown(),
          pageUrl: window.location.href,
          pageTitle: document.title || '',
          pageContext: extractPageJobContext(),
          job,
        },
        (r) => resolve(r || { ok: false, error: 'No response from background worker' }),
      );
    });
    if (!resp?.ok) {
      return { ok: false, count: 0, error: resp?.error || 'AI error', needsUser: [] };
    }
    const filled = await executeAiActions(resp.actions || []);
    return { ok: true, count: filled, needsUser: resp.needs_user || [] };
  }

  async function runAiScreenFill(job, manualClick = false) {
    if (runInFlight) return;
    runInFlight = true;
    try {
      showBanner('🧠 Toby AI is reading the screen layout & filling fields...', job, false);
      const { attachedRes, attachedCl } = await attachCachedPdfsToVisibleFileInputs(false);
      if (attachedRes) await sleep(800);
      const wdEduFilled = await fillWorkdayEducationBlocks();
      const wdSelfIdFilled = await fillWorkdayVoluntarySelfId();
      let res = await runAiPassOnce(currentJob || job);
      let total = (attachedRes ? 1 : 0) + (attachedCl ? 1 : 0) + wdEduFilled + wdSelfIdFilled + (res.count || 0);

      if (!res.ok) {
        // Cloud AI unavailable (e.g. cold start) -> use local deterministic fallback cleanly!
        total = await runOfflineFallbackFill();
        const miss = findMissingRequiredNodes().length;
        showBanner(
          `⚡ Cloud AI waking (${res.error?.slice(0, 45) || 'retry'}) — local fill updated ${total} fields. Click 🧠 AI Fill Screen in a few sec!`,
          job,
          true,
          miss,
        );
        return;
      }

      // Dynamic follow-up pass: if selecting Country / Sponsorship revealed NEW fields, fill them too!
      await sleep(450);
      const afterFields = collectUnfilledFields().filter((f) => f.required);
      if (afterFields.length > 0 && afterFields.length <= 12 && total > 0) {
        showBanner(`🧠 Filled ${total} fields — checking ${afterFields.length} newly revealed required fields...`, job, false);
        const res2 = await runAiPassOnce(job);
        if (res2.ok) total += res2.count || 0;
      }

      const missCount = findMissingRequiredNodes().length;
      const missNote = missCount > 0 ? ` • ${missCount} required field${missCount === 1 ? '' : 's'} highlighted in amber` : ' • All required fields look ready!';
      showBanner(
        `✅ Toby AI filled ${total} field${total === 1 ? '' : 's'}${missNote}`,
        job,
        true,
        missCount,
      );
    } finally {
      runInFlight = false;
    }
  }

  async function runTobyFill(force = false) {
    const hasFormInputs =
      document.querySelectorAll('input[type="file"], input[id="first_name"], input[role="combobox"], form').length > 0;
    if (!hasFormInputs && !force) return;
    if (runInFlight) return;
    runInFlight = true;

    try {
      showBanner('📄 Fetching your tailored PDFs & inspecting form layout...', currentJob, false);

      // Click "Application" tab on Ashby if landing on Overview
      const appTab = Array.from(document.querySelectorAll('[role="tab"], button, a')).find((el) =>
        /^application$|^apply for this job$/i.test((el.innerText || '').trim()),
      );
      if (appTab && !document.querySelector('input[type="file"]')) {
        try {
          appTab.click();
          await sleep(900);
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

      // 1. Attach Resume PDF & Cover Letter PDF (with Workday React setter + Dropzone fallback)
      const { attachedRes, attachedCl } = await attachCachedPdfsToVisibleFileInputs(false);

      // Let Workday / Greenhouse / Ashby auto-parse resume before AI inspects remaining fields
      if (attachedRes) await sleep(initStep?.isAutofillResume ? 1100 : 850);

      // 2. Workday Education + Voluntary Self-ID Pass + AI-First Visual + Layout Pass
      showBanner('🧠 Toby AI is reading the screen layout & filling every field...', job, false);
      const wdEduFilled = await fillWorkdayEducationBlocks();
      const wdSelfIdFilled = await fillWorkdayVoluntarySelfId();
      let aiRes = await runAiPassOnce(job);
      let filled = (attachedRes ? 1 : 0) + (attachedCl ? 1 : 0) + wdEduFilled + wdSelfIdFilled + (aiRes.count || 0);

      if (!aiRes.ok) {
        const fallbackFilled = await runOfflineFallbackFill();
        filled += fallbackFilled;
      } else {
        // Dynamic follow-up pass for newly revealed conditional fields (e.g. after selecting Country or Sponsorship)
        await sleep(500);
        const remainingReq = collectUnfilledFields().filter((f) => f.required);
        if (remainingReq.length > 0 && remainingReq.length <= 12) {
          showBanner(`🧠 Checking ${remainingReq.length} newly revealed fields...`, job, false);
          const aiRes2 = await runAiPassOnce(job);
          if (aiRes2.ok) filled += aiRes2.count || 0;
        }
      }

      const missCount = findMissingRequiredNodes().length;
      const pdfSummary =
        attachedRes && attachedCl
          ? 'Resume + Cover Letter attached'
          : attachedRes
            ? 'Resume PDF attached'
            : 'PDFs ready in Loft';
      const missText = missCount > 0 ? ` • ${missCount} required need review` : ' • Ready to review & Submit!';
      showBanner(`✅ Toby AI filled ${filled} fields (${pdfSummary})${missText}`, job, true, missCount);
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
  // and automatically attaches PDFs + fills the next step (pausing safely on the final Review page!)
  function startWorkdayStepWatcher() {
    if (workdayWatcherStarted || !isWorkdaySite()) return;
    workdayWatcherStarted = true;
    let debounceTimer = null;

    const inspectStepChange = () => {
      if (!workdayAutoContinue || runInFlight) return;
      const step = detectWorkdayStep();
      if (!step || step.key === lastWorkdayStepKey) return;
      lastWorkdayStepKey = step.key;
      if (filledWorkdaySteps.has(step.key)) return;

      if (step.isReview) {
        filledWorkdaySteps.add(step.key);
        showBanner('🎉 Final Workday Review step! Double-check your answers, click Submit, then tap ✅ Mark Applied.', currentJob, true, 0);
        return;
      }

      const unfilled = collectUnfilledFields();
      const fileInputs = document.querySelectorAll('input[type="file"], [data-automation-id="file-upload-drop-zone"]');
      if (unfilled.length === 0 && fileInputs.length === 0) return;

      filledWorkdaySteps.add(step.key);
      (async () => {
        showBanner(`⚡ Detected ${step.label} — loading PDFs & auto-filling this step...`, currentJob, false);
        await ensureJobAndPdfsLoaded(false);
        const { attachedRes } = await attachCachedPdfsToVisibleFileInputs(false);
        if (step.isAutofillResume) {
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
        if (attachedRes) await sleep(900);
        await runAiScreenFill(currentJob, false);
      })();
    };

    const obs = new MutationObserver(() => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(inspectStepChange, 950);
    });
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true });
    }

    document.addEventListener(
      'click',
      (ev) => {
        const btn = ev.target?.closest?.('button, [role="button"]');
        if (!btn) return;
        const label = `${btn.innerText || ''} ${btn.getAttribute('data-automation-id') || ''}`;
        if (/save\s+and\s+continue|bottom-navigation-next-button|^next$/i.test(label.trim())) {
          clearTimeout(debounceTimer);
          debounceTimer = setTimeout(inspectStepChange, 1400);
        }
      },
      true,
    );
  }

  // Auto-run smoothly ~1.2s after ATS form renders
  setTimeout(() => {
    runTobyFill(false);
    startWorkdayStepWatcher();
  }, 1200);
})();
