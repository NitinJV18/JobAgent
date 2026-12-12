/**
 * Toby 1-Click Application Autofill Bookmarklet
 * Works on ANY PC/Mac/browser straight from GitHub Pages (zero install, syncs via Chrome bookmarks).
 * Supports native inputs, <select>, radio buttons, AND Greenhouse/Ashby/Workday React-Select comboboxes.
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
    phoneLocal: '984-382-9995',
    address1: '1511 Graduate Ln',
    address2: 'Apt 003',
    fullAddress: '1511 Graduate Ln, Apt 003, Raleigh, NC 27606',
    city: 'Raleigh',
    county: 'Wake',
    state: 'North Carolina',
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

  const setVal = (el, val) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  const getHint = (el, doc) => {
    const parts = [];
    // 1. Highest-precision: explicit aria-labelledby or label[for=id]
    const lby = el.getAttribute('aria-labelledby');
    if (lby) {
      lby.split(/\s+/).forEach((id) => {
        const node = doc.getElementById(id);
        if (node) parts.push(node.innerText || '');
      });
    }
    if (el.id) {
      try {
        const lbl = doc.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl) parts.push(lbl.innerText || '');
      } catch {}
    }
    const wl = el.closest('label');
    if (wl) parts.push(wl.innerText || '');
    ['id', 'name', 'aria-label', 'placeholder', 'autocomplete'].forEach((a) => {
      const v = el.getAttribute(a);
      if (v) parts.push(v);
    });
    // 2. Fallback to nearest question wrapper ONLY if no direct label was found
    if (parts.join('').trim().length < 3) {
      const wrap = el.closest('.application-question,.ashby-application-form-field-entry,fieldset');
      if (wrap) {
        const l = wrap.querySelector('label,legend,h3,h4');
        if (l) parts.push((l.innerText || '').slice(0, 160));
      }
    }
    return parts.join(' | ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  };

  const matchText = (h, doc) => {
    if (!h || /password|otp|security code|verify code|captcha|salary|compensation|country|search/.test(h)) return null;
    if (/first name|\bfname\b|given name/.test(h)) return P.first;
    if (/last name|\blname\b|family name|surname/.test(h)) return P.last;
    if (/middle name/.test(h)) return P.middle;
    if (/preferred name|nickname/.test(h)) return P.first;
    if (/full name|legal name|your name|^name$/.test(h)) return P.full;
    if (/email/.test(h)) return P.email;
    if (/phone|mobile|telephone/.test(h)) {
      const hasCountry = Array.from((doc || document).querySelectorAll('input[role="combobox"], select')).some((el) => /country/.test(getHint(el, doc || document)));
      return hasCountry ? P.phoneLocal : P.phone;
    }
    if (/linkedin/.test(h)) return P.linkedin;
    if (/github/.test(h)) return P.github;
    if (/portfolio|website|web site|homepage|home page|personal site|personal url|other website|blog|link|url/.test(h)) return P.portfolio;
    if (/postal|zip/.test(h)) return P.zip;
    if (/\bcounty\b/.test(h)) return P.county;
    if (/^city$|current city|\bcity\b/.test(h)) return P.city;
    if (/^state$|state province/.test(h)) return P.state;
    if (/address\s*(?:line\s*)?2|apt|apartment|suite|unit\b/.test(h)) return P.address2;
    if (/address\s*(?:line\s*)?1|street\s*address|mailing\s*address|home\s*address|\baddress\b/.test(h) && !/postal|zip|\bcity\b|\bcounty\b|\bstate\b|province|\bcountry\b|email/.test(h)) return P.address1;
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
    if (!h || /sms|whatsapp|privacy|acknowledge/.test(h)) return null;
    if (/\bcountry\b/.test(h)) {
      return {
        search: 'United States',
        test: (t) => /\bunited states\b/.test(t) && !t.includes('minor') && !t.includes('virgin') && !t.includes('outlying'),
      };
    }
    if (/^state$|state\s*\/?\s*province/.test(h)) {
      return {
        search: 'North Carolina',
        test: (t) => t === 'nc' || t.includes('north carolina'),
      };
    }
    if (/\blocation\b|\bcity\b/.test(h)) {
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
    if (/\bcounty\b/.test(h) && !/\bcountry\b/.test(h)) {
      return {
        search: 'Wake',
        test: (t) => t === 'wake' || t.includes('wake county'),
      };
    }
    if (/degree/.test(h)) {
      return {
        search: 'Master',
        test: (t) => (t.includes('master') || /(?:^|\s|\()m\.?s\.?(?:$|\s|\))/.test(t) || /\bmem\b/.test(t)) && !t.includes('bachelor'),
      };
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
    if (/\bgender\b|\bsex\b/.test(h)) {
      return { test: (t) => t === 'male' || t === 'man' || (t.includes('male') && !t.includes('female')) };
    }
    if (/race|ethnic/.test(h)) {
      return {
        prefer: (t) => (t.includes('south asian') || t === 'asian' || t.startsWith('asian (')) && !/american indian|black|white|hawaiian|pacific|two or more/.test(t),
        test: (t) => t.includes('asian') && !/american indian|black|white|hawaiian|pacific|two or more|decline|prefer not/.test(t),
      };
    }
    if (/hispanic|latino/.test(h)) {
      return {
        test: (t) => (t === 'no' || t.startsWith('no,') || t.startsWith('no ') || t.includes('not hispanic')) && !/american indian|black|white|hawaiian|pacific|two or more/.test(t),
      };
    }
    if (/veteran/.test(h)) {
      return {
        prefer: (t) => (t.includes('not a veteran') && !t.includes('identify as a veteran') && !t.includes('just not')),
        test: (t) =>
          !t.includes('identify as a veteran') &&
          !t.includes('just not') &&
          (t.includes('not a veteran') || t.includes('not a protected veteran') || t === 'no' || t.startsWith('no,')),
      };
    }
    if (/disab/.test(h)) {
      return { test: (t) => t.includes('no, i do not') || t.includes('do not have a disability') || t === 'no' || t.startsWith('no,') };
    }
    if (/how did you hear|source/.test(h)) {
      return { test: (t) => t.includes('company website') || t.includes('career') || t.includes('job board') };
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
    // 1. Standard text / email / tel / url inputs (skip comboboxes & phone country search)
    doc.querySelectorAll('input:not([type=hidden]):not([type=file]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio])').forEach((el) => {
      if (el.disabled || el.readOnly || (el.value || '').trim()) return;
      if ((el.getAttribute('role') || '').toLowerCase() === 'combobox') return;
      if ((el.id || '').includes('iti-')) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const val = matchText(getHint(el, doc), doc);
      if (val) {
        setVal(el, val);
        el.dispatchEvent(new Event('blur', { bubbles: true }));
        filled += 1;
      }
    });

    // 2. Native <select> dropdowns
    doc.querySelectorAll('select').forEach((sel) => {
      if (sel.disabled) return;
      const rule = matchChoice(getHint(sel, doc));
      if (!rule) return;
      const opts = Array.from(sel.options || []);
      const pick = (fn) => opts.find((opt) => {
        const txt = (opt.text || '').trim().toLowerCase();
        return txt && fn(txt);
      });
      const hit = (rule.prefer && pick(rule.prefer)) || pick(rule.test);
      if (hit) {
        sel.value = hit.value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        filled += 1;
      }
    });

    // 3. Radio button groups
    const handledNames = new Set();
    doc.querySelectorAll('input[type=radio]').forEach((rad) => {
      if (rad.disabled || !rad.name || handledNames.has(rad.name)) return;
      const wrap = rad.closest('fieldset,.field,.application-question,[class*="field"],[class*="question"]');
      const qHint = (wrap ? (wrap.querySelector('legend,label,h3,h4')?.innerText || '') : getHint(rad, doc)).toLowerCase();
      const rule = matchChoice(qHint);
      if (!rule) return;
      const group = Array.from(doc.querySelectorAll('input[type=radio][name="' + CSS.escape(rad.name) + '"]'));
      for (const r of group) {
        const lbl = (r.closest('label')?.innerText || (r.id && doc.querySelector('label[for="' + CSS.escape(r.id) + '"]')?.innerText) || r.value || '').trim().toLowerCase();
        if (lbl && rule.test(lbl)) {
          r.click();
          handledNames.add(rad.name);
          filled += 1;
          break;
        }
      }
    });

    const combos = Array.from(doc.querySelectorAll('input[role="combobox"]'));
    for (const cb of combos) {
      if (cb.disabled || (cb.id || '').includes('iti-')) continue;
      const rect = cb.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      const hint = getHint(cb, doc);
      const rule = matchChoice(hint);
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
        const opts = Array.from(doc.querySelectorAll('.select__option, [class*="select__option"], [role="option"]')).filter((o) => {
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
        if (!(rule.prefer && pickOpt(rule.prefer))) {
          pickOpt(rule.test);
        }
        if (!picked) {
          if (toggleBtn) toggleBtn.click();
          else cb.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
        }
        await sleep(120);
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
  const src = tobyBookmarkletPayload
    .toString()
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return `javascript:void((${src})());`;
}
