/**
 * Toby 1-Click Application Autofill Bookmarklet
 * Works on ANY PC/Mac/browser straight from GitHub Pages (zero install, syncs via Chrome bookmarks).
 * Uses React/Vue-safe native value setters + input/change/blur events across Greenhouse, Ashby,
 * Lever, SmartRecruiters, and Workday forms. NEVER clicks Submit or touches CAPTCHAs.
 */

function tobyBookmarkletPayload() {
  const P = {
    first: 'Nitin',
    middle: 'Jeremiah',
    last: 'Vedanand',
    full: 'Nitin Jeremiah Vedanand',
    email: 'nitinjvedanand@gmail.com',
    phone: '984-382-9995',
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
    const wrap = el.closest('.field,.application-question,[class*="field"],[class*="Field"],[class*="question"],[class*="Question"],.ashby-application-form-field-entry');
    if (wrap) {
      const l = wrap.querySelector('label,legend,h3,h4,span');
      if (l) parts.push((l.innerText || '').slice(0, 140));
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
    if (/portfolio|website|personal site|personal url|other website/.test(h)) return P.portfolio;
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

  let filled = 0;
  const docs = [document];
  document.querySelectorAll('iframe').forEach((f) => {
    try {
      if (f.contentDocument) docs.push(f.contentDocument);
    } catch {}
  });

  docs.forEach((doc) => {
    doc.querySelectorAll('input:not([type=hidden]):not([type=file]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio])').forEach((el) => {
      if (el.disabled || el.readOnly || (el.value || '').trim()) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const val = matchText(getHint(el, doc));
      if (val) {
        setVal(el, val);
        filled += 1;
      }
    });

    doc.querySelectorAll('select').forEach((sel) => {
      if (sel.disabled) return;
      const h = getHint(sel, doc);
      let kws = null;
      if (/authorized|legally|eligible to work|relocat/.test(h)) kws = ['yes'];
      else if (/sponsor|visa|h 1b|h1b/.test(h)) kws = ['yes'];
      else if (/veteran/.test(h)) kws = ['not a protected', 'decline', 'prefer not', 'do not wish'];
      else if (/gender|race|ethnic|hispanic|disab/.test(h)) kws = ['decline', 'prefer not', 'do not wish', 'choose not'];
      else if (/country/.test(h)) kws = ['united states'];
      else if (/how did you hear|source/.test(h)) kws = ['company website', 'career', 'job board', 'other'];
      if (!kws) return;
      for (const opt of Array.from(sel.options || [])) {
        const txt = (opt.text || '').trim().toLowerCase();
        if (kws.some((k) => txt.includes(k))) {
          sel.value = opt.value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          filled += 1;
          break;
        }
      }
    });
  });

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
  return `javascript:(${src})();`;
}
