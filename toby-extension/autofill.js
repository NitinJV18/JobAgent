/**
 * Toby Application Copilot — Content Script (Greenhouse, Ashby, Lever, SmartRecruiters, Workday)
 * Automatically attaches Lauren's exact tailored 1-page Resume PDF & Cover Letter PDF via DataTransfer,
 * fills all standard inputs + React-Select dropdowns + radio groups, and PAUSES right before Submit!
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
    city: 'Raleigh',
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
    grad: '2027',
    company: 'North Carolina State University',
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function base64ToPdfFile(b64, filename) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], filename, { type: 'application/pdf' });
  }

  function attachFileToInput(inputEl, file) {
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      inputEl.files = dt.files;
      inputEl.dispatchEvent(new Event('change', { bubbles: true }));
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    } catch {
      return false;
    }
  }

  function setVal(el, val) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function getHint(el) {
    const parts = [];
    const lby = el.getAttribute('aria-labelledby');
    if (lby) {
      lby.split(/\s+/).forEach((id) => {
        const node = document.getElementById(id);
        if (node) parts.push(node.innerText || '');
      });
    }
    if (el.id) {
      try {
        const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl) parts.push(lbl.innerText || '');
      } catch {}
    }
    const wl = el.closest('label');
    if (wl) parts.push(wl.innerText || '');
    ['id', 'name', 'aria-label', 'placeholder', 'autocomplete', 'data-testid'].forEach((a) => {
      const v = el.getAttribute(a);
      if (v) parts.push(v);
    });
    if (parts.join('').trim().length < 3) {
      const wrap = el.closest('.application-question,.ashby-application-form-field-entry,fieldset,.file-upload');
      if (wrap) {
        const l = wrap.querySelector('label,legend,h3,h4,span');
        if (l) parts.push((l.innerText || '').slice(0, 160));
      }
    }
    return parts.join(' | ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function hasCountryCodeDropdown() {
    return Array.from(document.querySelectorAll('input[role="combobox"], select')).some((el) =>
      /\bcountry\b/.test(getHint(el)),
    );
  }

  function matchText(h) {
    if (!h || /password|otp|security code|verify code|captcha|salary|compensation|country|search/.test(h)) return null;
    if (/first name|\bfname\b|given name/.test(h)) return P.first;
    if (/last name|\blname\b|family name|surname/.test(h)) return P.last;
    if (/middle name/.test(h)) return P.middle;
    if (/preferred name|nickname/.test(h)) return P.first;
    if (/full name|legal name|your name|^name$/.test(h)) return P.full;
    if (/email/.test(h)) return P.email;
    if (/phone|mobile|telephone/.test(h)) return hasCountryCodeDropdown() ? P.phoneLocal : P.phone;
    if (/linkedin/.test(h)) return P.linkedin;
    if (/github/.test(h)) return P.github;
    if (/portfolio|website|web site|homepage|home page|personal site|personal url|other website|blog|link|url/.test(h)) return P.portfolio;
    if (/postal|zip/.test(h)) return P.zip;
    if (/^city$|current city/.test(h)) return P.city;
    if (/location|where are you located|where are you based/.test(h)) return P.loc;
    if (/school|university|college/.test(h)) return P.school;
    if (/degree/.test(h)) return P.degree;
    if (/discipline|major|field of study/.test(h)) return P.major;
    if (/\bgpa\b/.test(h)) return P.gpa;
    if (/graduation year|grad year/.test(h)) return P.grad;
    if (/current company|current employer/.test(h)) return P.company;
    return null;
  }

  function matchChoice(h) {
    if (!h || /sms|whatsapp|privacy|acknowledge/.test(h)) return null;
    if (/country/.test(h)) {
      return {
        search: 'United States',
        test: (t) =>
          /\bunited states\b/.test(t) &&
          !t.includes('minor') &&
          !t.includes('virgin') &&
          !t.includes('outlying'),
      };
    }
    if (/location|city/.test(h)) {
      return {
        search: 'Raleigh, NC',
        asyncSearch: true,
        test: (t) => t.includes('raleigh') && (t.includes('north carolina') || t.includes('nc')),
      };
    }
    if (/school|university|college/.test(h)) {
      return {
        search: 'North Carolina State University',
        asyncSearch: true,
        test: (t) => t.includes('north carolina state'),
      };
    }
    if (/degree/.test(h)) {
      return { search: 'Master', test: (t) => t.includes('master') };
    }
    if (/authorized|legally|eligible to work|right to work|relocat/.test(h)) {
      return { test: (t) => t === 'yes' || t.startsWith('yes') };
    }
    if (/sponsor|visa|h 1b|h1b|immigration/.test(h)) {
      return { test: (t) => t === 'yes' || t.startsWith('yes') };
    }
    if (/have you worked|previously worked|former employee|worked at/.test(h)) {
      return { test: (t) => t === 'no' || t.startsWith('no') };
    }
    if (/gender|sex/.test(h)) {
      return { test: (t) => t === 'male' || t === 'man' || (t.includes('male') && !t.includes('female')) };
    }
    if (/hispanic|latino/.test(h)) {
      return { test: (t) => t === 'no' || t.startsWith('no,') || t.startsWith('no ') };
    }
    if (/race|ethnic/.test(h)) {
      return {
        prefer: (t) => t.includes('south asian') || t === 'asian' || t.startsWith('asian ('),
        test: (t) => t.includes('asian') && !t.includes('not'),
      };
    }
    if (/veteran/.test(h)) {
      return { test: (t) => t.includes('not a protected veteran') || t.includes('not a veteran') || t === 'no' || t.startsWith('no,') };
    }
    if (/disab/.test(h)) {
      return { test: (t) => t.includes('no, i do not') || t.includes('do not have a disability') || t === 'no' || t.startsWith('no,') };
    }
    if (/how did you hear|source/.test(h)) {
      return { test: (t) => t.includes('company website') || t.includes('career') || t.includes('job board') };
    }
    return null;
  }

  function showBanner(text, job, ready = false) {
    // Allow banner inside embedded ATS iframes (e.g. Datadog/Dropbox/Toast Greenhouse embeds) if this frame has the form
    if (window !== window.top && !document.querySelector('input[type="file"], input[id="first_name"], input[role="combobox"]')) {
      return;
    }
    let bar = document.getElementById('toby-ext-banner');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'toby-ext-banner';
      Object.assign(bar.style, {
        position: 'fixed', top: '14px', right: '14px', zIndex: '2147483647',
        padding: '12px 15px', borderRadius: '14px', color: '#ffffff',
        fontFamily: 'system-ui,-apple-system,sans-serif', fontSize: '13px',
        fontWeight: '600', boxShadow: '0 12px 30px rgba(0,0,0,0.35)',
        maxWidth: '370px', lineHeight: '1.35',
      });
      document.body.appendChild(bar);
    }
    bar.style.background = ready ? '#065f46' : '#0f172a';
    bar.style.border = `2px solid ${ready ? '#34d399' : '#38bdf8'}`;
    bar.innerHTML = `
      <div style="margin-bottom:${ready ? '8px' : '0'};">${text}</div>
      ${
        ready
          ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button id="toby-refill-btn" style="border:none;border-radius:8px;padding:5px 10px;background:#ffffff;color:#065f46;font-weight:700;font-size:12px;cursor:pointer;">↻ Re-Fill</button>
              ${job?.row ? `<button id="toby-applied-btn" style="border:none;border-radius:8px;padding:5px 10px;background:#10b981;color:#ffffff;font-weight:700;font-size:12px;cursor:pointer;">✅ Mark Applied in Sheet</button>` : ''}
              <button id="toby-close-btn" style="border:1px solid rgba(255,255,255,0.4);border-radius:8px;padding:5px 9px;background:transparent;color:#ffffff;font-weight:700;font-size:12px;cursor:pointer;margin-left:auto;">✕</button>
            </div>`
          : ''
      }
    `;
    bar.querySelector('#toby-close-btn')?.addEventListener('click', () => bar.remove());
    bar.querySelector('#toby-refill-btn')?.addEventListener('click', () => runTobyFill(true));
    bar.querySelector('#toby-applied-btn')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      btn.textContent = 'Saving...';
      chrome.runtime.sendMessage({ type: 'TOBY_MARK_APPLIED', job }, (r) => {
        btn.textContent = r?.ok ? '✅ Saved to Sheet!' : '⚠️ Retry';
      });
    });
  }

  async function runTobyFill(force = false) {
    // Only auto-run if this page looks like an application form (or forced from popup/button)
    const hasFormInputs =
      document.querySelectorAll('input[type="file"], input[id="first_name"], input[role="combobox"], form').length > 0;
    if (!hasFormInputs && !force) return;

    showBanner('👨‍💻 Toby is fetching your tailored PDFs & filling out this form...', null, false);

    // Click "Application" tab on Ashby if we landed on Overview
    const appTab = Array.from(document.querySelectorAll('[role="tab"], button, a')).find((el) =>
      /^application$|^apply for this job$/i.test((el.innerText || '').trim()),
    );
    if (appTab && !document.querySelector('input[type="file"]')) {
      try {
        appTab.click();
        await sleep(900);
      } catch {}
    }

    const resp = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'TOBY_GET_JOB_AND_PDFS', pageUrl: window.location.href }, resolve);
    });

    const job = resp?.job || null;
    const slug = (s) => (s || '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const roleSlug = [slug(job?.company || 'Application'), slug(job?.title || '').slice(0, 42)]
      .filter(Boolean)
      .join('_');
    const resumeFileName = resp?.resumeName || `Nitin_Vedanand_Resume_${roleSlug}.pdf`;
    const clFileName = resp?.coverLetterName || `Nitin_Vedanand_CoverLetter_${roleSlug}.pdf`;
    const resumeFile = resp?.resumeB64 ? base64ToPdfFile(resp.resumeB64, resumeFileName) : null;
    const clFile = resp?.coverLetterB64 ? base64ToPdfFile(resp.coverLetterB64, clFileName) : null;

    let filled = 0;
    let attachedRes = false;
    let attachedCl = false;

    // 1. Attach Resume PDF & Cover Letter PDF to <input type="file">
    const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'));
    fileInputs.forEach((fi, idx) => {
      const h = getHint(fi);
      if ((/cover|letter/.test(h) || (idx === 1 && attachedRes)) && clFile && !attachedCl) {
        if (attachFileToInput(fi, clFile)) {
          attachedCl = true;
          filled += 1;
        }
      } else if ((/resume|cv/.test(h) || idx === 0) && resumeFile && !attachedRes) {
        if (attachFileToInput(fi, resumeFile)) {
          attachedRes = true;
          filled += 1;
        }
      }
    });

    // Give Greenhouse a moment if Resume upload auto-parses fields
    if (attachedRes) await sleep(600);

    // 2. Standard text inputs
    document
      .querySelectorAll(
        'input:not([type=hidden]):not([type=file]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio])',
      )
      .forEach((el) => {
        if (el.disabled || el.readOnly || (el.value || '').trim()) return;
        if ((el.getAttribute('role') || '').toLowerCase() === 'combobox') return;
        if ((el.id || '').includes('iti-')) return;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        const val = matchText(getHint(el));
        if (val) {
          setVal(el, val);
          el.dispatchEvent(new Event('blur', { bubbles: true }));
          filled += 1;
        }
      });

    // 3. Native <select> dropdowns
    document.querySelectorAll('select').forEach((sel) => {
      if (sel.disabled) return;
      const rule = matchChoice(getHint(sel));
      if (!rule) return;
      const opts = Array.from(sel.options || []);
      const pick = (fn) => {
        for (const opt of opts) {
          const txt = (opt.text || '').trim().toLowerCase();
          if (txt && fn(txt)) {
            sel.value = opt.value;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            filled += 1;
            return true;
          }
        }
        return false;
      };
      if (!(rule.prefer && pick(rule.prefer))) pick(rule.test);
    });

    // 4. Radio buttons
    const handledNames = new Set();
    document.querySelectorAll('input[type=radio]').forEach((rad) => {
      if (rad.disabled || !rad.name || handledNames.has(rad.name)) return;
      const wrap = rad.closest('fieldset,.field,.application-question,[class*="field"],[class*="question"]');
      const qHint = (wrap ? wrap.querySelector('legend,label,h3,h4')?.innerText || '' : getHint(rad)).toLowerCase();
      const rule = matchChoice(qHint);
      if (!rule) return;
      const group = Array.from(document.querySelectorAll(`input[type=radio][name="${CSS.escape(rad.name)}"]`));
      for (const r of group) {
        const lbl = (
          r.closest('label')?.innerText ||
          (r.id && document.querySelector(`label[for="${CSS.escape(r.id)}"]`)?.innerText) ||
          r.value ||
          ''
        )
          .trim()
          .toLowerCase();
        if (lbl && ((rule.prefer && rule.prefer(lbl)) || rule.test(lbl))) {
          r.click();
          handledNames.add(rad.name);
          filled += 1;
          break;
        }
      }
    });

    // 5. React-Select / ARIA comboboxes (Greenhouse, Ashby, Workday)
    const combos = Array.from(document.querySelectorAll('input[role="combobox"]'));
    for (const cb of combos) {
      if (cb.disabled || (cb.id || '').includes('iti-')) continue;
      const rect = cb.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      const rule = matchChoice(getHint(cb));
      if (!rule) continue;
      try {
        const ctrl = cb.closest('.select__control, [class*="control"]');
        const toggleBtn = ctrl ? ctrl.querySelector('button') : null;
        if (toggleBtn) {
          toggleBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
          toggleBtn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
          toggleBtn.click();
        } else if (ctrl) {
          ctrl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        }
        cb.focus();
        if (rule.search) {
          setVal(cb, rule.search);
          await sleep(rule.asyncSearch ? 700 : 250);
        } else {
          await sleep(220);
        }
        const opts = Array.from(document.querySelectorAll('.select__option, [class*="select__option"], [role="option"]')).filter((o) => {
          if (o.closest('.iti__country-list')) return false;
          const r = o.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        let picked = false;
        const pickOpt = (fn) => {
          for (const o of opts) {
            const txt = (o.innerText || '').trim().toLowerCase();
            if (txt && fn(txt)) {
              o.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
              o.click();
              filled += 1;
              picked = true;
              return true;
            }
          }
          return false;
        };
        if (!(rule.prefer && pickOpt(rule.prefer))) pickOpt(rule.test);
        if (!picked) {
          if (toggleBtn) toggleBtn.click();
          else cb.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
        }
        await sleep(110);
      } catch {}
    }

    const pdfSummary =
      attachedRes && attachedCl
        ? 'Resume + Cover Letter PDFs attached'
        : attachedRes
          ? 'Resume PDF attached'
          : 'PDFs ready in Toby sidebar';
    showBanner(`✅ Toby filled ${filled} fields (${pdfSummary})! Review below & hit Submit.`, job, true);
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'TOBY_TRIGGER_FILL') {
      runTobyFill(true);
    }
  });

  // Auto-fill smoothly ~1.2s after ATS page finishes rendering
  setTimeout(() => runTobyFill(false), 1200);
})();
