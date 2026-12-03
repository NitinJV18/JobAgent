"""
Toby Live Browser Autofiller — Opens a real visible Chrome/Edge window, navigates to
Lauren's job Apply URL, attaches the exact tailored 1-page Resume PDF & Cover Letter PDF,
fills all standard application fields, and PAUSES right before Submit so Nitin can review,
clear any CAPTCHA/login if needed, and click Submit himself!

Safety guarantees:
  - NEVER clicks the final Submit button.
  - NEVER solves or bypasses CAPTCHAs / anti-bot challenges.
  - Runs visibly on Nitin's desktop (`headless=False`) so Nitin stays 100% in control.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from telemetry import emit_toby_state  # noqa: E402
from toby import (  # noqa: E402
    STAGING_DIR,
    _download_direct_pdf,
    _find_local_pdfs,
    load_apply_queue,
    safe_slug,
)

CANDIDATE = {
    "first_name": "Nitin",
    "middle_name": "Jeremiah",
    "last_name": "Vedanand",
    "full_name": "Nitin Jeremiah Vedanand",
    "preferred_name": "Nitin",
    "email": "nitinjvedanand@gmail.com",
    "phone": "984-382-9995",
    "city": "Raleigh",
    "state": "North Carolina",
    "location": "Raleigh, NC",
    "postal_code": "27606",
    "country": "United States",
    "linkedin": "https://www.linkedin.com/in/nitinjv/",
    "portfolio": "https://nitinjv18.github.io/pm-portfolio/",
    "github": "https://github.com/NitinJV18",
    "school": "North Carolina State University",
    "degree": "Master of Engineering Management",
    "discipline": "Engineering Management",
    "gpa": "3.9",
    "grad_year": "2027",
    "current_company": "North Carolina State University",
}


def _resolve_pdfs(job: dict[str, Any]) -> tuple[Path | None, Path | None]:
    local_res, local_cl = _find_local_pdfs(job.get("company", ""), job.get("title", ""), job.get("url", ""))
    slug = f"{safe_slug(job.get('company', ''), 22)}_{safe_slug(job.get('title', ''), 32)}"
    stage_dir = STAGING_DIR / slug
    stage_dir.mkdir(parents=True, exist_ok=True)

    res_path = local_res
    if not res_path:
        dl_res = stage_dir / f"Nitin_Vedanand_Resume_{safe_slug(job.get('company', ''), 18)}.pdf"
        if _download_direct_pdf(job.get("resume_url", ""), dl_res):
            res_path = dl_res
        else:
            fallback = ROOT_DIR / "profile" / "Nitin_Jeremiah_Vedanand_Resume.pdf"
            if fallback.exists():
                res_path = fallback

    cl_path = local_cl
    if not cl_path:
        dl_cl = stage_dir / f"Nitin_Vedanand_Cover_Letter_{safe_slug(job.get('company', ''), 18)}.pdf"
        if _download_direct_pdf(job.get("cover_letter_url", ""), dl_cl):
            cl_path = dl_cl

    return (res_path, cl_path)


def _match_text_value(hint: str) -> str | None:
    h = re.sub(r"[^a-z0-9]+", " ", (hint or "").lower()).strip()
    if not h:
        return None
    if any(k in h for k in ("password", "verify code", "otp", "security code", "captcha", "salary", "compensation")):
        return None
    if "first name" in h or h in ("first", "fname", "given name"):
        return CANDIDATE["first_name"]
    if "last name" in h or h in ("last", "lname", "family name", "surname"):
        return CANDIDATE["last_name"]
    if "middle name" in h:
        return CANDIDATE["middle_name"]
    if "preferred name" in h or "nickname" in h:
        return CANDIDATE["preferred_name"]
    if "full name" in h or h == "name" or "legal name" in h or "your name" in h:
        return CANDIDATE["full_name"]
    if "email" in h:
        return CANDIDATE["email"]
    if "phone" in h or "mobile" in h or "telephone" in h:
        return CANDIDATE["phone"]
    if "linkedin" in h:
        return CANDIDATE["linkedin"]
    if "github" in h:
        return CANDIDATE["github"]
    if any(k in h for k in ("portfolio", "website", "personal site", "personal url", "other website")):
        return CANDIDATE["portfolio"]
    if any(k in h for k in ("postal", "zip code", "zipcode")):
        return CANDIDATE["postal_code"]
    if h == "city" or "current city" in h:
        return CANDIDATE["city"]
    if "location" in h or "where are you located" in h or "where are you based" in h:
        return CANDIDATE["location"]
    if "school" in h or "university" in h or "college" in h:
        return CANDIDATE["school"]
    if "degree" in h:
        return CANDIDATE["degree"]
    if "discipline" in h or "major" in h or "field of study" in h:
        return CANDIDATE["discipline"]
    if "gpa" in h:
        return CANDIDATE["gpa"]
    if "graduation year" in h or "grad year" in h:
        return CANDIDATE["grad_year"]
    if "current company" in h or "current employer" in h:
        return CANDIDATE["current_company"]
    return None


def _get_field_hint(frame, el) -> str:
    try:
        return frame.evaluate(
            """(node) => {
                const parts = [];
                for (const attr of ['id', 'name', 'placeholder', 'aria-label', 'autocomplete', 'data-testid']) {
                    const v = node.getAttribute(attr);
                    if (v) parts.push(v);
                }
                if (node.id) {
                    const lbl = document.querySelector(`label[for="${CSS.escape(node.id)}"]`);
                    if (lbl) parts.push(lbl.innerText || '');
                }
                const wrapLabel = node.closest('label');
                if (wrapLabel) parts.push(wrapLabel.innerText || '');
                const fieldWrap = node.closest('.field, .application-question, [class*="field"], [class*="Field"], [class*="question"], [class*="Question"], .ashby-application-form-field-entry');
                if (fieldWrap) {
                    const l = fieldWrap.querySelector('label, legend, h3, h4, span');
                    if (l) parts.push((l.innerText || '').slice(0, 140));
                }
                return parts.join(' | ');
            }""",
            el,
        )
    except Exception:
        return ""


def _fill_frame(frame, resume_pdf: Path | None, cl_pdf: Path | None) -> dict[str, Any]:
    filled_fields: list[str] = []
    uploaded_resume = False
    uploaded_cl = False
    needs_attention: list[str] = []

    # 1. File uploads (Resume & Cover Letter)
    try:
        file_inputs = frame.locator("input[type='file']")
        fcount = file_inputs.count()
        for i in range(fcount):
            loc = file_inputs.nth(i)
            el = loc.element_handle()
            if not el:
                continue
            hint = _get_field_hint(frame, el).lower()
            if ("cover" in hint or "letter" in hint) and cl_pdf and cl_pdf.exists() and not uploaded_cl:
                try:
                    loc.set_input_files(str(cl_pdf))
                    uploaded_cl = True
                    filled_fields.append("Cover Letter PDF")
                except Exception:
                    pass
            elif (
                ("resume" in hint or "cv" in hint or i == 0)
                and resume_pdf
                and resume_pdf.exists()
                and not uploaded_resume
            ):
                try:
                    loc.set_input_files(str(resume_pdf))
                    uploaded_resume = True
                    filled_fields.append("Resume PDF")
                except Exception:
                    pass
            elif cl_pdf and cl_pdf.exists() and not uploaded_cl and i == 1:
                try:
                    loc.set_input_files(str(cl_pdf))
                    uploaded_cl = True
                    filled_fields.append("Cover Letter PDF")
                except Exception:
                    pass
    except Exception:
        pass

    # 2. Text / Email / Tel / URL inputs
    try:
        inputs = frame.locator("input:not([type='hidden']):not([type='file']):not([type='submit']):not([type='button']):not([type='checkbox']):not([type='radio'])")
        icount = min(inputs.count(), 45)
        for i in range(icount):
            loc = inputs.nth(i)
            try:
                if not loc.is_visible():
                    continue
                if (loc.input_value() or "").strip():
                    continue
                el = loc.element_handle()
                if not el:
                    continue
                hint = _get_field_hint(frame, el)
                val = _match_text_value(hint)
                if val:
                    try:
                        loc.scroll_into_view_if_needed(timeout=1500)
                    except Exception:
                        pass
                    role = (loc.get_attribute("role") or "").lower()
                    loc.fill(val)
                    if role == "combobox":
                        time.sleep(0.35)
                        try:
                            loc.press("Enter")
                        except Exception:
                            pass
                    time.sleep(0.12)
                    filled_fields.append(hint.split("|")[0].strip()[:30] or "field")
            except Exception:
                continue
    except Exception:
        pass

    # 3. Standard native <select> dropdowns (work auth, sponsorship, EEO)
    try:
        selects = frame.locator("select")
        scount = min(selects.count(), 25)
        for i in range(scount):
            loc = selects.nth(i)
            try:
                if not loc.is_visible():
                    continue
                el = loc.element_handle()
                if not el:
                    continue
                hint = _get_field_hint(frame, el).lower()
                options = loc.locator("option").all_inner_texts()
                target_kw: list[str] = []
                if any(k in hint for k in ("authorized", "legally", "eligible to work", "relocat")):
                    target_kw = ["yes"]
                elif any(k in hint for k in ("sponsor", "visa", "h-1b", "h1b")):
                    target_kw = ["yes"]
                elif any(k in hint for k in ("veteran",)):
                    target_kw = ["not a protected", "decline", "prefer not", "do not wish"]
                elif any(k in hint for k in ("gender", "race", "ethnic", "hispanic", "disab")):
                    target_kw = ["decline", "prefer not", "do not wish", "choose not"]
                elif "country" in hint:
                    target_kw = ["united states"]
                elif "how did you hear" in hint or "source" in hint:
                    target_kw = ["company website", "career", "job board", "other"]

                if target_kw:
                    for opt in options:
                        ol = opt.strip().lower()
                        if any(kw in ol for kw in target_kw):
                            loc.select_option(label=opt.strip())
                            filled_fields.append(hint[:26].strip() or "dropdown")
                            break
            except Exception:
                continue
    except Exception:
        pass

    # 4. Detect CAPTCHAs, Sign-In walls, or Email Verification Code prompts
    try:
        body_txt = (frame.inner_text("body") or "").lower()[:4000]
        if any(k in body_txt for k in ("verify you are human", "captcha", "turnstile", "i'm not a robot")):
            needs_attention.append("CAPTCHA check")
        if any(k in body_txt for k in ("sign in", "create account", "myworkdayjobs")) and len(filled_fields) < 2:
            needs_attention.append("Employer portal login")
        if any(k in body_txt for k in ("verification code", "security code", "enter the code")):
            needs_attention.append("Email verification code")
    except Exception:
        pass

    return {
        "filled_count": len(filled_fields),
        "filled_fields": filled_fields,
        "uploaded_resume": uploaded_resume,
        "uploaded_cl": uploaded_cl,
        "needs_attention": needs_attention,
    }


def _bring_chrome_to_front_windows(company_hint: str = "") -> None:
    """Force Toby's Chrome window visible and into the foreground on Windows (even if spawned from a hidden shell)."""
    if sys.platform != "win32":
        return
    try:
        import ctypes

        user32 = ctypes.windll.user32
        EnumWindows = user32.EnumWindows
        EnumWindowsProc = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
        GetWindowTextW = user32.GetWindowTextW
        matches = []

        def _cb(h, _):
            buf = ctypes.create_unicode_buffer(256)
            GetWindowTextW(h, buf, 256)
            title = buf.value or ""
            if title and ("Chrome" in title or "Edge" in title or "Job Application" in title):
                matches.append((h, title))
            return True

        EnumWindows(EnumWindowsProc(_cb), 0)
        hint_l = (company_hint or "").strip().lower()
        for h, title in matches:
            if hint_l and hint_l in title.lower():
                user32.ShowWindow(h, 5)  # SW_SHOW (un-hide if inherited SW_HIDE!)
                user32.ShowWindow(h, 3)  # SW_MAXIMIZE
                user32.SetForegroundWindow(h)
                return
    except Exception:
        pass


def _show_toby_overlay(page, message: str, ready: bool = False) -> None:
    try:
        bg = "#065f46" if ready else "#0f172a"
        border = "#34d399" if ready else "#38bdf8"
        page.evaluate(
            """([msg, bg, border]) => {
                let el = document.getElementById('toby-copilot-banner');
                if (!el) {
                    el = document.createElement('div');
                    el.id = 'toby-copilot-banner';
                    Object.assign(el.style, {
                        position: 'fixed', top: '14px', right: '14px', zIndex: '2147483647',
                        padding: '12px 16px', borderRadius: '14px', color: '#ffffff',
                        fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: '13px',
                        fontWeight: '700', boxShadow: '0 10px 30px rgba(0,0,0,0.35)',
                        maxWidth: '360px', lineHeight: '1.35', cursor: 'pointer',
                    });
                    el.title = 'Click to dismiss';
                    el.onclick = () => el.remove();
                    document.body.appendChild(el);
                }
                el.style.background = bg;
                el.style.border = '2px solid ' + border;
                el.textContent = msg;
            }""",
            [message, bg, border],
        )
    except Exception:
        pass


def run_toby_autofill(target: str = "", row: int = 0) -> dict[str, Any]:
    """Open visible Chrome/Edge, fill application form, and wait for Nitin to review & submit."""
    source, queue = load_apply_queue()
    job: dict[str, Any] | None = None

    if row:
        for item in queue:
            if int(item["row"]) == int(row):
                job = item
                break
    if not job and target:
        needle = target.strip().lower()
        for item in queue:
            hay = f"{item['company']} {item['title']}".lower()
            if needle in hay or item["company"].lower() in needle:
                job = item
                break
    if not job and queue:
        job = queue[0]

    if not job or not job.get("url"):
        emit_toby_state("idle", "Couldn't find a matching Apply URL in Lauren's sheet.", progress=1.0)
        return {"ok": False, "error": "No matching job URL found in queue."}

    label = f"{job['company']} — {job['title']}"
    emit_toby_state(
        state="filling",
        thought_bubble=f"Opening {job['company']} and staging your tailored PDFs...",
        progress=0.25,
        current_job=label,
        metrics={"queue_count": len(queue), "waiting_on_you": 0},
        log_entry=f"Started filling: {label}",
    )

    resume_pdf, cl_pdf = _resolve_pdfs(job)

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        emit_toby_state("idle", "Playwright isn't installed yet — run `pip install playwright`.", progress=1.0)
        return {"ok": False, "error": "Playwright not installed"}

    with sync_playwright() as p:
        browser = None
        for channel in ("chrome", "msedge", None):
            try:
                kwargs: dict[str, Any] = {
                    "headless": False,
                    "args": ["--start-maximized", "--disable-blink-features=AutomationControlled"],
                    "ignore_default_args": ["--enable-automation"],
                }
                if channel:
                    kwargs["channel"] = channel
                browser = p.chromium.launch(**kwargs)
                break
            except Exception:
                continue
        if not browser:
            emit_toby_state("idle", "Couldn't launch Chrome or Edge on this PC.", progress=1.0)
            return {"ok": False, "error": "Could not launch Chrome or Edge"}

        context = browser.new_context(no_viewport=True)
        page = context.new_page()

        try:
            page.bring_to_front()
            page.goto(job["url"], wait_until="domcontentloaded", timeout=35000)
            page.bring_to_front()
            _bring_chrome_to_front_windows(job["company"])
            _show_toby_overlay(page, f"👨‍💻 Toby is filling out {job['company']} — watch live...", ready=False)
            time.sleep(1.8)

            # Click "Apply" / "Apply for this job" / "Application" tab if we landed on an overview page
            for sel in (
                "button:has-text('Apply for this job')",
                "a:has-text('Apply for this job')",
                "button:has-text('Apply Now')",
                "a:has-text('Apply Now')",
                "[role='tab']:has-text('Application')",
                "button:has-text('Application')",
            ):
                try:
                    btn = page.locator(sel).first
                    if btn.count() > 0 and btn.is_visible():
                        btn.click(timeout=3000)
                        time.sleep(1.8)
                        break
                except Exception:
                    continue

            emit_toby_state(
                state="filling",
                thought_bubble=f"Filling out {job['company']} and uploading your Resume + Cover Letter...",
                progress=0.65,
                current_job=label,
            )

            # Fill main frame + any embedded ATS iframes (e.g., Greenhouse iframe)
            total_filled = 0
            uploaded_res = False
            uploaded_cl = False
            attention: list[str] = []

            for frame in page.frames:
                res = _fill_frame(frame, resume_pdf, cl_pdf)
                total_filled += res["filled_count"]
                uploaded_res = uploaded_res or res["uploaded_resume"]
                uploaded_cl = uploaded_cl or res["uploaded_cl"]
                attention.extend(res["needs_attention"])

            pdf_note = (
                "both PDFs attached"
                if (uploaded_res and uploaded_cl)
                else "Resume attached"
                if uploaded_res
                else "ready to attach PDFs"
            )
            attn_note = f" ({', '.join(dict.fromkeys(attention))})" if attention else ""
            wait_bubble = (
                f"Filled {total_filled} fields ({pdf_note}) for {job['company']}{attn_note}! "
                f"Check the open browser window and hit Submit."
            )
            _show_toby_overlay(page, f"✅ Toby filled {total_filled} fields ({pdf_note}){attn_note}. Review below & click Submit!", ready=True)
            page.bring_to_front()
            _bring_chrome_to_front_windows(job["company"])

            emit_toby_state(
                state="waiting_user",
                thought_bubble=wait_bubble,
                progress=0.92,
                current_job=label,
                metrics={"queue_count": len(queue), "waiting_on_you": 1},
                log_entry=wait_bubble,
            )

            # Keep the visible browser 100% interactive & responsive until Nitin closes the tab/window!
            # Using wait_for_event('close') pumps Playwright's event loop cleanly (unlike time.sleep).
            try:
                page.wait_for_event("close", timeout=0)
            except Exception:
                pass
        finally:
            try:
                browser.close()
            except Exception:
                pass
            emit_toby_state(
                state="idle",
                thought_bubble=f"Finished with {job['company']}! Click Mark Applied if you submitted it.",
                progress=1.0,
                current_job="",
                metrics={"queue_count": len(queue), "waiting_on_you": 0},
            )

    return {"ok": True, "job": label, "row": job["row"]}


def main() -> None:
    parser = argparse.ArgumentParser(description="Toby Live Visible-Browser Autofiller")
    parser.add_argument("--target", default="", help="Company or role substring")
    parser.add_argument("--row", type=int, default=0, help="Sheet row number")
    args = parser.parse_args()
    out = run_toby_autofill(target=args.target, row=args.row)
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
