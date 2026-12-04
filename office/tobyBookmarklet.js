/**
 * Toby 1-Click Application Autofill Bookmarklet
 * Works on ANY PC/Mac/browser straight from GitHub Pages (zero install, syncs via Chrome bookmarks).
 * Supports native inputs, <select>, radio buttons, AND Greenhouse/Ashby React-Select comboboxes.
 * NEVER clicks Submit or touches CAPTCHAs.
 */

async function tobyBookmarkletPayload() {
  const P = {
    first: 'Nitin',
    middle: 'Jeremiah',
    last: 'Vedanand',
    full: 'Nitin Jeremiah Vedanand',
    email: 'nitinjvedanand@gmail.com',
    phone: '+1 9843829995',
    city: 'Raleigh',
    loc: 'Raleigh, NC',
    zip: '27606',
    country: 'United States',
    linkedin: 'https://www.linkedin.com/in/nitinjv/',
    portfolio: 'https://nitinjv18.github.io/pm-portfolio/',
    github: 'https://github.com/NitinJV18',
    school: 'North Carolina State University',
    degree: 'Master of Engineering Management',
    major: 'Engineering Management',
    gpa: '3.9',
    grad: '2027',
    company: 'North Carolina State University',
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const setVal = (el, val) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  };

  const getHint = (el, doc) => {
    const parts = [];
    ['id', 'name', 'placeholder', 'aria-label', 'autocomplete', 'data-testid'].forEach((a) => {
      const v = el.getAttribute(a);
      if (v) parts.push(v);
    });
    if (el.id) {
      try {
        const lbl = doc.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl) parts.push(lbl.innerText || '');
      } catch {}
    }
    const wl = el.closest('label');
    if (wl) parts.push(wl.innerText || '');
    const wrap = el.closest('.field,.application-question,.select,.select-shell,[class*="field"],[class*="Field"],[class*="question"],[class*="Question"],.ashby-application-form-field-entry,fieldset');
    if (wrap) {
      const l = wrap.querySelector('label,legend,h3,h4,.label');
      if (l) parts.push((l.innerText || '').slice(0, 180));
    }
    return parts.join(' | ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  };

  const matchText = (h) => {
    if (!h || /password|otp|security code|verify code|captcha|salary|compensation/.test(h)) return null;
    if (/first name|\bfname\b|given name/.test(h)) return P.first;
    if (/last name|\blname\b|family name|surname/.test(h)) return P.last;
    if (/middle name/.test(h)) return P.middle;
    if (/preferred name|nickname/.test(h)) return P.first;
    if (/full name|legal name|your name|^name$/.test(h)) return P.full;
    if (/email/.test(h)) return P.email;
    if (/phone|mobile|telephone/.test(h)) return P.phone;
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
  };

  const matchChoice = (h) => {
    if (/authorized|legally|eligible to work|right to work|relocat/.test(h)) {
      return (t) => t === 'yes' || t.startsWith('yes');
    }
    if (/sponsor|visa|h 1b|h1b|immigration/.test(h)) {
      return (t) => t === 'yes' || t.startsWith('yes');
    }
    if (/gender|sex/.test(h)) {
      return (t) => (t === 'male' || t === 'man' || (t.includes('male') && !t.includes('female')));
    }
    if (/hispanic|latino/.test(h)) {
      return (t) => t === 'no' || t.startsWith('no,') || t.startsWith('no ');
    }
    if (/race|ethnic/.test(h)) {
      return (t) => t.includes('asian') && !t.includes('not');
    }
    if (/veteran/.test(h)) {
      return (t) => t.includes('not a protected veteran') || t.includes('not a veteran') || t === 'no';
    }
    if (/disab/.test(h)) {
      return (t) => t.includes('no, i do not') || t.includes('do not have a disability') || t === 'no';
    }
    if (/country/.test(h)) {
      return (t) => t === 'united states' || t.includes('united states of america') || t.includes('united states (+1)');
    }
    if (/how did you hear|source/.test(h)) {
      return (t) => t.includes('company website') || t.includes('career') || t.includes('job board');
    }
    return null;
  };

  let filled = 0;
  const docs = [document];
  document.querySelectorAll('iframe').forEach((f) => {
    try {
      if (f.contentDocument) docs.push(f.contentDocument);
    } catch {}
  });

  for (const doc of docs) {
    // 1. Standard text / email / tel / url inputs (skip comboboxes handled below)
    doc.querySelectorAll('input:not([type=hidden]):not([type=file]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio])').forEach((el) => {
      if (el.disabled || el.readOnly || (el.value || '').trim()) return;
      if ((el.getAttribute('role') || '').toLowerCase() === 'combobox') return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const val = matchText(getHint(el, doc));
      if (val) {
        setVal(el, val);
        filled += 1;
      }
    });

    // 2. Native <select> dropdowns
    doc.querySelectorAll('select').forEach((sel) => {
      if (sel.disabled) return;
      const matcher = matchChoice(getHint(sel, doc));
      if (!matcher) return;
      for (const opt of Array.from(sel.options || [])) {
        const txt = (opt.text || '').trim().toLowerCase();
        if (txt && matcher(txt)) {
          sel.value = opt.value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          filled += 1;
          break;
        }
      }
    });

    // 3. Radio button groups (Ashby / custom forms)
    const handledNames = new Set();
    doc.querySelectorAll('input[type=radio]').forEach((rad) => {
      if (rad.disabled || !rad.name || handledNames.has(rad.name)) return;
      const wrap = rad.closest('fieldset,.field,.application-question,[class*="field"],[class*="Field"],[class*="question"]');
      const qHint = (wrap ? (wrap.querySelector('legend,label,h3,h4')?.innerText || '') : getHint(rad, doc)).toLowerCase();
      const matcher = matchChoice(qHint);
      if (!matcher) return;
      const group = Array.from(doc.querySelectorAll('input[type=radio][name="' + CSS.escape(rad.name) + '"]'));
      for (const r of group) {
        const lbl = (r.closest('label')?.innerText || (r.id && doc.querySelector('label[for="' + CSS.escape(r.id) + '"]')?.innerText) || r.value || '').trim().toLowerCase();
        if (lbl && matcher(lbl)) {
          r.click();
          handledNames.add(rad.name);
          filled += 1;
          break;
        }
      }
    });

    // 4. React-Select / ARIA comboboxes (Greenhouse, Ashby, Workday)
    const combos = Array.from(doc.querySelectorAll('input[role="combobox"]'));
    for (const cb of combos) {
      if (cb.disabled) continue;
      const rect = cb.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      const hint = getHint(cb, doc);
      const matcher = matchChoice(hint);
      const textVal = !matcher ? matchText(hint) : null;
      if (!matcher && !textVal) continue;
      try {
        cb.focus();
        cb.click();
        if (textVal) setVal(cb, textVal);
        else cb.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true }));
        await sleep(180);
        const opts = Array.from(doc.querySelectorAll('[role="option"], [class*="select__option"]'));
        let picked = false;
        for (const o of opts) {
          const txt = (o.innerText || '').trim().toLowerCase();
          if (!txt) continue;
          if ((matcher && matcher(txt)) || (textVal && txt.includes(textVal.toLowerCase()))) {
            o.click();
            filled += 1;
            picked = true;
            break;
          }
        }
        if (!picked) {
          cb.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        }
        await sleep(60);
      } catch {}
    }
  }

  let el = document.getElementById('toby-autofill-banner');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toby-autofill-banner';
    Object.assign(el.style, {
      position: 'fixed', top: '14px', right: '14px', zIndex: '2147483647',
      padding: '12px 16px', borderRadius: '14px', color: '#ffffff',
      background: '#065f46', border: '2px solid #34d399',
      fontFamily: 'system-ui,-apple-system,sans-serif', fontSize: '13px',
      fontWeight: '700', boxShadow: '0 10px 28px rgba(0,0,0,0.3)',
      maxWidth: '350px', lineHeight: '1.35', cursor: 'pointer',
    });
    el.onclick = () => el.remove();
    document.body.appendChild(el);
  }
  el.textContent = filled > 0
    ? `✅ Toby filled ${filled} fields! Attach your tailored Resume & Cover Letter PDFs, review, and click Submit.`
    : '👨‍💻 Toby checked this page — open the Application tab/form if needed, then click Toby Autofill again!';
}

export function getTobyBookmarkletHref() {
  const src = tobyBookmarkletPayload.toString().replace(/\s+/g, ' ').trim();
  return `javascript:void((${src})());`;
}
