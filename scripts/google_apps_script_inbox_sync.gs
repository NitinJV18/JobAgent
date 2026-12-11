/**
 * JobAgent Automatic Gmail -> Google Sheet Status Sync (v2.2)
 * ---------------------------------------------------------------------------------------------------
 * 100% FREE, runs automatically every hour on Google's cloud servers (even when your PC is off),
 * needs ZERO App Passwords or extra servers, and updates your `Applications` tab automatically.
 *
 * What it does on every hourly run:
 *   - "Thank you for applying" confirmations: verifies the job is marked `Applied` on your Sheet
 *     (auto-updates `To Apply` -> `Applied` if you forgot!), labels `JobAgent-Synced`, and ARCHIVES it.
 *   - Rejections: marks the row `Rejected` (red in Sheet & Loft), labels `JobAgent-Synced`, and ARCHIVES it.
 *   - Assessments / Interviews / Offers: updates Sheet status, STARS the message, applies a dedicated
 *     label (`JobAgent-Assessment` / `JobAgent-Interview` / `JobAgent-Offer`), and KEEPS it in your Inbox!
 *
 * ONE-TIME SETUP / UPDATE (~20 seconds):
 *   1. Open your JobAgent Google Sheet -> Extensions -> Apps Script.
 *   2. Open `InboxSync.gs` (or click "+" -> Script -> name it `InboxSync`).
 *   3. Select all, paste this entire file, and press Ctrl+S to save.
 *   4. In the top toolbar dropdown, select `installInboxAutoSync` and click Run once.
 *   5. Check Execution Log -> you'll see every verified/updated, archived, and starred email!
 */

const SHEET_TAB_NAME = "Applications";
const SYNCED_GMAIL_LABEL = "JobAgent-Synced";
const ASSESSMENT_GMAIL_LABEL = "JobAgent-Assessment";
const INTERVIEW_GMAIL_LABEL = "JobAgent-Interview";
const OFFER_GMAIL_LABEL = "JobAgent-Offer";
const ARCHIVE_SYNCED_APPLIED_AND_REJECTED = true; // Archives matched Applied & Rejected threads out of Inbox
const TRASH_INSTEAD_OF_ARCHIVE = false;           // Keep false to Archive safely (never lose emails); set true to Move to Trash
const PROCESSED_IDS_KEY = "JOBAGENT_PROCESSED_MSG_IDS_V3";
const MAX_PROCESSED_IDS = 500;
const RENDER_REFRESH_URL = "https://jobagent-inj9.onrender.com/api/loft/sync?refresh=1";
const COZY_LOFT_URL = "https://nitinjv18.github.io/JobAgent/";
const FAITH_ORG_RE = /life\.?church|youversion|come\s+and\s+see|pushpay|resi\b|subsplash|planning\s+center|logos|faithlife|gloo\b|hallow\b|bibleproject|compassion\s+international|world\s+vision|samaritan'?s?\s+purse|thrivent|ramsey\s+solutions|rightnow\s+media|international\s+justice\s+mission|habitat\s+for\s+humanity|adventhealth|chick-?fil-?a|cru\b|church|ministries|ministry|christian|gospel|bible|baptist|fellowship|faith/i;
const NC_LOCAL_RE = /raleigh|durham|cary|chapel\s+hill|morrisville|apex|research\s+triangle|\brtp\b|charlotte|greensboro|winston-salem|asheville|wilmington|boone|north\s+carolina|,\s*nc\b/i;

// Generic ATS / email domains that should NOT be treated as a company name
const GENERIC_EMAIL_DOMAINS = {
  "gmail.com": true, "googlemail.com": true, "yahoo.com": true, "outlook.com": true,
  "hotmail.com": true, "icloud.com": true, "ncsu.edu": true, "resend.dev": true,
  "greenhouse.io": true, "greenhouse-mail.io": true, "ashbyhq.com": true,
  "lever.co": true, "hire.lever.co": true, "myworkday.com": true, "myworkdayjobs.com": true,
  "workday.com": true, "smartrecruiters.com": true, "icims.com": true, "taleo.net": true,
  "bamboohr.com": true, "jobvite.com": true, "ultipro.com": true, "paylocity.com": true,
  "adp.com": true, "linkedin.com": true, "indeed.com": true, "joinhandshake.com": true,
  "ziprecruiter.com": true, "glassdoor.com": true, "calendly.com": true, "goodtime.io": true,
  "hackerrank.com": true, "codesignal.com": true, "hirevue.com": true, "docusign.net": true,
  "workablemail.com": true, "yello.co": true, "cognitoforms.com": true, "eightfold.ai": true,
  "brassring.com": true, "oraclecloud.com": true, "successfactors.com": true, "avature.net": true,
  "phenompeople.com": true, "recruitee.com": true, "breezy.hr": true, "teamtailor.com": true,
  "pinpointhq.com": true, "rippling.com": true, "rippling-ats.com": true, "gem.com": true,
  "applytojob.com": true, "dayforce.com": true, "paycomonline.net": true, "jazzhr.com": true,
};

// Statuses that should never be overwritten automatically
const PROTECTED_STATUSES = { "Offer": true, "Withdrawn": true };

/**
 * Run this ONCE to install (or refresh):
 *   1) Hourly Gmail -> Sheet rejection / interview / assessment auto-sync trigger
 *   2) Sunday 6:00 PM ET Weekly Strategy Recap email trigger
 * and immediately run a 14-day catch-up inbox scan.
 */
function installInboxAutoSync() {
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    const fn = existing[i].getHandlerFunction();
    if (fn === "syncJobEmailsHourly" || fn === "sendWeeklyJobRecapEmail") {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }

  ScriptApp.newTrigger("syncJobEmailsHourly")
    .timeBased()
    .everyHours(1)
    .create();

  ScriptApp.newTrigger("sendWeeklyJobRecapEmail")
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(18)
    .create();

  Logger.log("Installed hourly Gmail -> Sheet auto-sync + Sunday 6 PM ET Weekly Recap trigger (v2.2)!");
  syncJobEmailsToSheet(14, false);
}

/**
 * Preview & immediately email yourself a Sunday Weekly Recap right now!
 */
function testWeeklyRecapNow() {
  sendWeeklyJobRecapEmail();
}

/**
 * Scheduled hourly trigger entry point (checks the last 5 days of emails).
 */
function syncJobEmailsHourly() {
  syncJobEmailsToSheet(5, false);
}

/**
 * Preview mode: logs every detected Rejection/Interview/Assessment/Offer over the last 14 days
 * WITHOUT editing your Sheet or marking messages as processed.
 */
function testInboxSyncDryRun() {
  syncJobEmailsToSheet(14, true);
}

/**
 * Utility: clears remembered processed message IDs if you ever want to re-run a full 14-day scan.
 */
function resetInboxSyncHistory() {
  PropertiesService.getScriptProperties().deleteProperty(PROCESSED_IDS_KEY);
  Logger.log("Cleared processed Gmail message history. Run installInboxAutoSync() to re-scan.");
}

/**
 * Core sync engine: scans recent Gmail messages (inspecting EVERY message inside grouped threads
 * and stripping HTML/CSS on HTML-only emails), classifies Rejections / Interviews / Assessments /
 * Offers, matches the exact company + role row in `Applications`, and updates Col A, Col B & Col O.
 */
function syncJobEmailsToSheet(lookbackDays, dryRun) {
  const days = lookbackDays || 5;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_TAB_NAME);
  if (!sheet) {
    Logger.log("Tab '" + SHEET_TAB_NAME + "' not found.");
    return;
  }

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  // Read A2:P{lastRow} in one fast batch call
  const values = sheet.getRange(2, 1, lastRow - 1, 16).getValues();
  const rows = [];
  for (let i = 0; i < values.length; i++) {
    const r = values[i];
    const company = String(r[3] || "").trim();
    const role = String(r[4] || "").trim();
    if (!company) continue;
    rows.push({
      rowNum: i + 2,
      applied: r[0] === true || String(r[0]).toUpperCase() === "TRUE",
      status: String(r[1] || "To Apply").trim(),
      company: company,
      companyAliases: _companyAliases(company),
      role: role,
      roleTokens: _meaningfulTokens(role),
    });
  }

  const processed = dryRun ? { map: {}, list: [] } : _loadProcessedIds();
  const syncedLabel = dryRun ? null : _getOrCreateLabel(SYNCED_GMAIL_LABEL);
  const assessmentLabel = dryRun ? null : _getOrCreateLabel(ASSESSMENT_GMAIL_LABEL);
  const interviewLabel = dryRun ? null : _getOrCreateLabel(INTERVIEW_GMAIL_LABEL);
  const offerLabel = dryRun ? null : _getOrCreateLabel(OFFER_GMAIL_LABEL);

  // Two-pass search: (1) targeted ATS/application query across ALL categories (even Updates/Promotions),
  // plus (2) general recent inbox safety net for short recruiter replies.
  // NOTE: We intentionally do NOT filter `-label:JobAgent-Synced` in Gmail search because Gmail groups
  // multiple applications/updates from the same ATS into one thread! Per-message IDs prevent duplicates.
  const q1 =
    "newer_than:" + days + "d -from:me -in:trash -in:spam " +
    "(application OR candidate OR applicants OR interview OR assessment OR offer OR position OR role OR applying OR applied OR submitted OR confirmation OR interest OR recruiting OR careers OR greenhouse OR smartrecruiters OR workday OR lever OR ashby OR icims OR linkedin)";
  const q2 =
    "newer_than:" + Math.min(days, 3) + "d -from:me -in:trash -in:spam -category:promotions -category:social";

  const seenThreadIds = {};
  const threads = [];
  const batch1 = GmailApp.search(q1, 0, 150);
  for (let i = 0; i < batch1.length; i++) {
    const id = batch1[i].getId();
    if (!seenThreadIds[id]) {
      seenThreadIds[id] = true;
      threads.push(batch1[i]);
    }
  }
  const batch2 = GmailApp.search(q2, 0, 50);
  for (let i = 0; i < batch2.length; i++) {
    const id = batch2[i].getId();
    if (!seenThreadIds[id]) {
      seenThreadIds[id] = true;
      threads.push(batch2[i]);
    }
  }

  const cutoffMs = Date.now() - (days + 1) * 24 * 60 * 60 * 1000;
  Logger.log("Scanning " + threads.length + " Gmail threads (lookback=" + days + "d, dryRun=" + !!dryRun + ")...");

  let updatedCount = 0;
  let archivedCount = 0;
  let starredCount = 0;
  let inspectedMsgs = 0;
  let processedDirty = false;

  for (let t = 0; t < threads.length; t++) {
    const thread = threads[t];
    const messages = thread.getMessages();
    if (!messages.length) continue;

    let threadSynced = false;
    let threadShouldArchive = false;
    let threadHasActionable = false; // Assessment / Interview / Offer -> STAR + dedicated label + KEEP in Inbox!
    const threadActionLabels = {};

    // Inspect EVERY message in chronological order (handles grouped threads like 3 Flexport emails
    // OR an "Applied" confirmation followed days later by a "Rejected" or "Interview" email in the same thread!)
    for (let m = 0; m < messages.length; m++) {
      const msg = messages[m];
      const msgId = msg.getId();
      if (!dryRun && processed.map[msgId]) continue;

      const msgTime = msg.getDate();
      if (msgTime && msgTime.getTime() < cutoffMs) continue;

      inspectedMsgs++;
      const from = msg.getFrom() || "";
      const subject = msg.getSubject() || "";
      const payload = _extractEmailPayload(msg);
      const msgDate = Utilities.formatDate(msgTime || new Date(), "America/New_York", "yyyy-MM-dd");

      if (_isJobAlertOrDigest(from, subject, payload.cleanText, payload.rawSignal)) continue;

      const detectedStatus = _classifyEmailStatus(subject, payload.cleanText, payload.rawSignal);
      if (!detectedStatus) continue;

      const match = _findBestSheetRow(rows, from, subject, payload.cleanText, detectedStatus);
      const cleanSubj = subject.replace(/\s+/g, " ").trim().slice(0, 80);

      if (!match) {
        if (detectedStatus !== "Applied") {
          Logger.log("[UNMATCHED " + detectedStatus + "] (" + msgDate + ") From: " + from + " | Subject: " + cleanSubj);
        }
        continue;
      }

      const isActionable = detectedStatus === "Assessment" || detectedStatus === "Interview" || detectedStatus === "Offer";

      // Helper to mark Gmail actions (Star + distinct label for Assessment/Interview/Offer; Archive for synced Applied/Rejected)
      const recordGmailAction = function () {
        threadSynced = true;
        if (isActionable) {
          threadHasActionable = true;
          threadActionLabels[detectedStatus] = true;
          if (!dryRun) {
            try { msg.star(); } catch (e) {}
          }
          starredCount++;
        } else {
          threadShouldArchive = true;
        }
      };

      // Skip overwriting protected statuses (Offer / Withdrawn), but still handle Gmail organization safely
      if (PROTECTED_STATUSES[match.status]) {
        if (!dryRun) { _markProcessed(processed, msgId); processedDirty = true; }
        recordGmailAction();
        continue;
      }

      // "Thank you for applying" confirmation when Sheet is ALREADY Applied / Assessment / Interview / Rejected:
      // Verified on Sheet -> archive the confirmation mail cleanly without downgrading Sheet status!
      if (detectedStatus === "Applied" && match.status !== "To Apply") {
        Logger.log(
          (dryRun ? "[DRY RUN VERIFIED] " : "[VERIFIED ON SHEET -> ARCHIVE] ") +
            "Row " + match.rowNum + " | " + match.company + " — " + match.role +
            " (Sheet already " + match.status + ") | Email: " + cleanSubj
        );
        if (!dryRun) {
          _markProcessed(processed, msgId);
          processedDirty = true;
        }
        recordGmailAction();
        continue;
      }

      // Same status already set on Sheet (e.g. already Rejected / Assessment / Interview)
      if (match.status === detectedStatus) {
        Logger.log(
          (dryRun ? "[DRY RUN ALREADY " : "[ALREADY ") + detectedStatus + "] Row " + match.rowNum + " | " + match.company +
          " — " + match.role + " | Email: " + cleanSubj
        );
        if (!dryRun) {
          _markProcessed(processed, msgId);
          processedDirty = true;
        }
        recordGmailAction();
        continue;
      }

      const note = detectedStatus + " (" + msgDate + "): " + cleanSubj;
      Logger.log(
        (dryRun ? "[DRY RUN] " : "[UPDATED] ") +
          "Row " + match.rowNum + " | " + match.company + " — " + match.role +
          " | " + match.status + " -> " + detectedStatus +
          (isActionable ? " [STAR + KEEP IN INBOX]" : " [ARCHIVE]") +
          " | Email: " + cleanSubj
      );

      if (!dryRun) {
        sheet.getRange(match.rowNum, 1, 1, 2).setValues([[true, detectedStatus]]);
        sheet.getRange(match.rowNum, 15).setValue(note);
        _markProcessed(processed, msgId);
        processedDirty = true;
      }
      recordGmailAction();
      // Update in-memory row state in BOTH live and dryRun modes so grouped duplicate emails
      // (e.g. 3 Flexport rejections) accurately cascade across Rows 19, 20, 21!
      match.status = detectedStatus;
      match.applied = true;
      updatedCount++;
    }

    // Apply Gmail labels & Archive / Keep-in-Inbox cleanly at thread level
    if (threadSynced) {
      if (!dryRun) {
        if (syncedLabel) {
          try { thread.addLabel(syncedLabel); } catch (e) {}
        }
        if (threadActionLabels["Assessment"] && assessmentLabel) {
          try { thread.addLabel(assessmentLabel); } catch (e) {}
        }
        if (threadActionLabels["Interview"] && interviewLabel) {
          try { thread.addLabel(interviewLabel); } catch (e) {}
        }
        if (threadActionLabels["Offer"] && offerLabel) {
          try { thread.addLabel(offerLabel); } catch (e) {}
        }
      }

      // NEVER archive a thread that contains an Assessment, Interview, or Offer!
      // Only archive synced "Thank you for applying" & Rejection threads!
      if (!threadHasActionable && threadShouldArchive && ARCHIVE_SYNCED_APPLIED_AND_REJECTED) {
        if (!dryRun) {
          try {
            if (TRASH_INSTEAD_OF_ARCHIVE) {
              thread.moveToTrash();
            } else if (typeof thread.isInInbox !== "function" || thread.isInInbox()) {
              thread.moveToArchive();
            }
          } catch (e) {}
        }
        archivedCount++;
      }
    }
  }

  if (!dryRun && processedDirty) {
    _saveProcessedIds(processed);
  }

  Logger.log(
    "Finished Gmail sync. Messages scanned: " + inspectedMsgs +
    " | Rows updated: " + updatedCount +
    " | Threads archived: " + archivedCount +
    " | Actionable starred: " + starredCount
  );

  // Bust Render's 5s cache immediately so Toby & the Loft reflect the new statuses right away
  if (!dryRun && updatedCount > 0) {
    try {
      UrlFetchApp.fetch(RENDER_REFRESH_URL, { muteHttpExceptions: true });
    } catch (e) {}
  }
}

/**
 * Extracts clean, readable text from BOTH plain-text and HTML email bodies.
 * Critical for HTML-only emails (Amazon Jobs, Workday) and invisible-preheader emails (LinkedIn),
 * where raw CSS/HTML tags otherwise push the real body past character truncation limits!
 */
function _extractEmailPayload(msg) {
  const plainRaw = String(msg.getPlainBody() || "");
  const htmlRaw = String(msg.getBody() || "");

  const cleanPlain = _stripHtmlAndJunk(plainRaw);
  const cleanHtml = _stripHtmlAndJunk(htmlRaw);

  let combined = "";
  if (cleanPlain && cleanHtml) {
    // Include plain text first, then clean HTML if HTML contains extra content (e.g., LinkedIn rejections)
    if (cleanHtml.length > cleanPlain.length + 80 || cleanPlain.slice(0, 120) !== cleanHtml.slice(0, 120)) {
      combined = cleanPlain.slice(0, 3500) + "\n" + cleanHtml.slice(0, 4500);
    } else {
      combined = cleanPlain.slice(0, 5000);
    }
  } else {
    combined = (cleanHtml || cleanPlain).slice(0, 5000);
  }

  // Keep a lightweight signal scan of raw HTML/plain for machine markers like LinkedIn rejection links
  const rawSignal = (plainRaw + "\n" + htmlRaw).slice(0, 120000);
  return { cleanText: combined, rawSignal: rawSignal };
}

function _stripHtmlAndJunk(raw) {
  if (!raw) return "";
  return raw
    .replace(/<(head|style|script|title)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:nbsp|zwnj|zwj|shy);/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&ndash;|&mdash;/gi, "-")
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&quot;|&rdquo;|&ldquo;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#\d+;/g, " ")
    // Strip invisible Unicode preheader spacers (LinkedIn / Chase / Dropbox)
    .replace(/[\u034f\u200b-\u200f\u2060\ufeff\u00ad]/g, " ")
    // Strip inline CSS blocks occasionally leaked into plain-text fallbacks
    .replace(/[a-z0-9.,#\s_-]+\{[^}]{0,300}\}/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function _isJobAlertOrDigest(from, subject, cleanBody, rawSignal) {
  const f = from.toLowerCase();
  const s = subject.toLowerCase();
  const head = s + " " + cleanBody.slice(0, 500).toLowerCase();

  // Lauren's own daily email digests
  if (s.indexOf("lauren jobagent digest") !== -1 || f.indexOf("resend.dev") !== -1) return true;
  // Job alerts & saved-job reminders
  if (f.indexOf("jobalerts-noreply@linkedin.com") !== -1 || f.indexOf("jobs-listings@linkedin.com") !== -1) return true;
  if (f.indexOf("freshersworld") !== -1 || f.indexOf("freshers") !== -1 || s.indexOf("freshersworld") !== -1) return true;
  if (/email_jobs_saved_job_reminder|email_jobs_jymbii|email_job_alert/i.test(rawSignal || "")) return true;
  if (/\b(new jobs? match|new job opportunities for you|this job is a match|jobs? for you|job alert|recommended jobs|similar jobs|top job picks|daily job digest|weekly job|saved job at .+ is still available|apply now to ['‘"])\b/i.test(head)) {
    return true;
  }
  // Security / OTP / verification codes & marketing newsletters
  if (/\b(verification code|security code|verify your (?:email|new device|candidate account)|reset your password|one-time passcode)\b/i.test(s)) {
    return true;
  }
  if (/(?:@mcmap\.chase\.com|aws-marketing-email|@duolingo\.com|@uber\.com|@custcomm\.icici)/i.test(f)) {
    return true;
  }
  return false;
}

/**
 * Classifies email status. Checks Rejection BEFORE Interview/Applied so emails like
 * "we won't be moving forward to the interview stage" or "Thank you for applying... we decided to
 * move forward with other candidates" are ALWAYS marked Rejected!
 */
function _classifyEmailStatus(subject, cleanBody, rawSignal) {
  const text = (subject + "\n" + cleanBody.slice(0, 4000)).replace(/\s+/g, " ");

  // 1. REJECTED (high-precision patterns covering all major ATS templates)
  if (/email_jobs_application_rejected/i.test(rawSignal || "")) {
    return "Rejected";
  }

  const rejectPatterns = [
    // "decided to move forward / progress / proceed / advance with other candidates / applicants"
    /\b(?:decided|chosen|elected|opted|going|plan(?:ning)?)\s+to\s+(?:move\s+forward|proceed|progress|advance|pursue|continue|go\s+forward)\s+with\s+(?:other|another)\s+(?:candidates?|applicants?)\b/i,
    // "moving forward / progressing / proceeding / pursuing / selected other candidates / applicants"
    /\b(?:moving\s+forward|proceeding|progressing|advancing|pursuing|going\s+forward)\s+with\s+(?:other|another)\s+(?:candidates?|applicants?)\b/i,
    // Toast / Greenhouse: "other applicants who more closely match our needs"
    /\b(?:other|another)\s+(?:candidates?|applicants?)\s+(?:who|whose|that)\s+(?:more\s+closely|better)\s+(?:match|fit|align)\b/i,
    /\b(?:received|identified|found|selected|chosen)\s+(?:other|another)\s+(?:candidates?|applicants?)\s+(?:who|whose)\b/i,
    // Dropbox / Workday / Greenhouse: "decided not to" OR "decided to not" move forward
    /\b(?:decided|chosen|elected)\s+(?:not\s+to|to\s+not)\s+(?:move\s+forward|proceed|progress|advance|continue|pursue|consider)\b/i,
    // Bosch / SmartRecruiters: "we will not be considering you for this position"
    /\b(?:will|shall|are|have)\s+(?:not\s+(?:be\s+)?|no\s+longer\s+(?:be\s+)?)(?:moving\s+forward|proceeding|progressing|advancing|continuing|considering\s+(?:you|your\s+application))\b/i,
    // "won't / cannot / unable to move forward / consider"
    /\b(?:won'?t|cannot|can'?t|are\s+unable\s+to|unable\s+to)\s+(?:be\s+)?(?:moving\s+forward|move\s+forward|proceed(?:ing)?|progress(?:ing)?|advanc(?:e|ing)|consider(?:ing)?\s+(?:you|your\s+application|applicants?))\b/i,
    /\bnot\s+(?:be\s+)?(?:moving|proceeding|progressing|advancing)\s+forward\s+with\s+your\s+(?:application|candidacy)\b/i,
    // Momentum: "not be the news you were hoping for"
    /\bnot\s+be\s+the\s+news\s+you\s+(?:were|are)\s+hoping\s+for\b/i,
    // Deutsche Bank / Workday: "you have not been selected" / "your application was not selected"
    // (explicitly avoids "if you are not selected" disclaimers inside confirmation emails!)
    /\byour\s+application\s+(?:was|has)\s+not\s+(?:been\s+)?selected\b/i,
    /\byou\s+(?:have|were)\s+not\s+(?:been\s+)?selected(?:\s+for|\s+to\s+move\s+forward|\s+at\s+this\s+time)?\b/i,
    /\bno\s+longer\s+(?:under\s+consideration|being\s+considered)\b/i,
    /\bregret\s+to\s+inform\s+you\b/i,
    /\b(?:position|role|requisition)\s+has\s+(?:now\s+)?been\s+(?:filled|closed|cancelled|canceled)\b/i,
    /\bunfortunately\b.{0,140}\b(?:not\s+(?:be\s+)?(?:moving|proceeding|progressing|advancing)\s+forward|unable\s+to\s+(?:move\s+forward|proceed|offer|advance|consider)|decided\s+(?:not\s+to|to\s+not|to\s+pursue|to\s+progress|to\s+move\s+forward\s+with\s+other)|not\s+(?:been\s+)?selected|other\s+(?:candidates?|applicants?)|another\s+(?:candidate|applicant)|filled\s+the\s+(?:role|position)|not\s+a\s+(?:strong\s+)?match|cannot\s+offer|will\s+not\s+be\s+considering)\b/i,
  ];
  for (let i = 0; i < rejectPatterns.length; i++) {
    if (rejectPatterns[i].test(text)) return "Rejected";
  }

  // 2. OFFER (strict job-offer wording only; ignores bank/credit card bonus offers)
  if (/\b(pleased\s+to\s+offer\s+you\s+the|formal\s+(?:job\s+)?offer|offer\s+of\s+employment|offer\s+letter|extend\s+(?:you\s+)?an\s+offer\s+(?:of\s+employment|for\s+the))\b/i.test(text)) {
    return "Offer";
  }

  // 3. INTERVIEW
  if (/\b(interview\s+invitation|invite\s+you\s+to\s+(?:an\s+)?interview|schedule\s+(?:an|your)\s+(?:interview|phone\s+screen|introductory\s+call|recruiter\s+call)|hiring\s+manager\s+(?:screen|interview|call)|select\s+a\s+time\s+for\s+your\s+(?:interview|chat)|calendly\.com|goodtime\.io)\b/i.test(text)) {
    return "Interview";
  }

  // 4. ASSESSMENT
  if (/\b(online\s+assessment|coding\s+assessment|technical\s+assessment|hackerrank|codesignal|codility|hirevue|take-?home\s+(?:assignment|challenge|case|project)|complete\s+(?:your|the)\s+(?:online\s+)?assessment)\b/i.test(text)) {
    return "Assessment";
  }

  // 5. APPLIED CONFIRMATION ("Thank you for applying" / "Application received/submitted" — flips `To Apply` -> `Applied` & archives once verified!)
  if (
    /\b(thank\s+you\s+for\s+(?:applying|your\s+application|submitting\s+your\s+application|your\s+interest\s+in\s+(?:joining|working|the\s+|a\s+career))|thanks\s+for\s+(?:applying|your\s+application|submitting)|we\s+(?:have\s+)?received\s+your\s+application|your\s+application\s+(?:has\s+been\s+|was\s+)?(?:received|submitted|sent\s+to)|application\s+(?:confirmation|received|submitted)|successfully\s+applied)\b/i.test(
      text
    )
  ) {
    return "Applied";
  }

  return null;
}

function _companyAliases(company) {
  const parts = String(company || "").split(/[\/|]/);
  const aliases = [];
  for (let i = 0; i < parts.length; i++) {
    const cleaned = parts[i]
      .replace(/\b(inc\.?|incorporated|corp\.?|corporation|llc|ltd\.?|limited|co\.?|company|careers|usa|u\.s\.a\.?|group|holdings|international)\b/gi, " ")
      .replace(/[^A-Za-z0-9.&\s-]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    if (cleaned.length >= 2) aliases.push(cleaned);
    const compact = cleaned.replace(/[\s.-]+/g, "");
    if (compact.length >= 3 && compact !== cleaned) aliases.push(compact);
  }
  return aliases;
}

function _meaningfulTokens(text) {
  const stop = {
    "the": 1, "and": 1, "for": 1, "with": 1, "of": 1, "in": 1, "to": 1, "at": 1,
    "a": 1, "an": 1, "i": 1, "ii": 1, "iii": 1, "us": 1, "usa": 1, "new": 1,
    "remote": 1, "hybrid": 1, "grad": 1, "2027": 1, "2026": 1, "position": 1, "role": 1,
  };
  const words = String(text || "").toLowerCase().match(/[a-z0-9]+/g) || [];
  const seen = {};
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.length >= 3 && !stop[w] && !seen[w]) {
      seen[w] = true;
      out.push(w);
    }
  }
  return out;
}

function _extractSenderDomain(from) {
  const m = String(from || "").toLowerCase().match(/@([a-z0-9.-]+\.[a-z]{2,})/);
  if (!m) return "";
  const full = m[1];
  const parts = full.split(".");
  const root = parts.length >= 2 ? parts.slice(-2).join(".") : full;
  if (GENERIC_EMAIL_DOMAINS[full] || GENERIC_EMAIL_DOMAINS[root]) return "";
  return root.split(".")[0]; // e.g. "amazon" from "mail.amazon.jobs", "flexport" from "flexport.com"
}

function _escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function _findBestSheetRow(rows, from, subject, cleanBody, detectedStatus) {
  const fromLow = from.toLowerCase();
  const subjLow = subject.toLowerCase();
  const bodyHead = cleanBody.slice(0, 2600).toLowerCase();
  const senderDomainRoot = _extractSenderDomain(from);

  let bestRow = null;
  let bestScore = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (PROTECTED_STATUSES[row.status]) continue;
    if (row.status === "Skipped") continue;

    let compScore = 0;
    for (let a = 0; a < row.companyAliases.length; a++) {
      const alias = row.companyAliases[a];
      const aliasCompact = alias.replace(/\s+/g, "");
      const re = new RegExp("\\b" + _escapeRegex(alias) + "\\b", "i");
      if (
        senderDomainRoot &&
        (senderDomainRoot === aliasCompact ||
          (senderDomainRoot.length >= 4 && aliasCompact.indexOf(senderDomainRoot) === 0))
      ) {
        compScore = Math.max(compScore, 10);
      }
      if (re.test(fromLow)) compScore = Math.max(compScore, 9);
      if (re.test(subjLow)) compScore = Math.max(compScore, 8);
      if (alias.length >= 4 && re.test(bodyHead)) compScore = Math.max(compScore, 5);
    }

    if (compScore === 0) continue;

    // Disambiguate multiple roles at the same company with strong role-title weighting
    // (Role match weighs up to 16 pts so an exact role match ALWAYS beats a different role
    // at the same company, while stateBonus=2.5 cleanly breaks ties across identical rows!)
    let matchedTokens = 0;
    const hay = subjLow + " " + bodyHead;
    for (let k = 0; k < row.roleTokens.length; k++) {
      const tokRe = new RegExp("\\b" + _escapeRegex(row.roleTokens[k]) + "\\b", "i");
      if (tokRe.test(hay)) matchedTokens++;
    }
    const ratio = row.roleTokens.length ? matchedTokens / row.roleTokens.length : 0;
    const roleScore = Math.min(16, matchedTokens * 2.5 + ratio * 8);

    // Prefer active Applied/Assessment/Interview rows for rejections/interviews
    let stateBonus = 0;
    if (
      detectedStatus !== "Applied" &&
      (row.status === "Applied" || row.status === "Assessment" || row.status === "Interview")
    ) {
      stateBonus = 2.5;
    } else if (detectedStatus === "Applied" && row.status === "To Apply") {
      stateBonus = 2.5;
    }

    // For generic "Applied" confirmations, require either role token overlap OR strong From/Subject company match (>=8)
    if (detectedStatus === "Applied" && roleScore === 0 && compScore < 8) continue;

    const total = compScore + roleScore + stateBonus;
    if (total > bestScore) {
      bestScore = total;
      bestRow = row;
    }
  }

  // Require strong company match (domain/sender/subject, or body mention + clear role overlap)
  return bestScore >= 8 ? bestRow : null;
}

function _loadProcessedIds() {
  const raw = PropertiesService.getScriptProperties().getProperty(PROCESSED_IDS_KEY) || "";
  const list = raw ? raw.split(",").filter(Boolean) : [];
  const map = {};
  for (let i = 0; i < list.length; i++) map[list[i]] = true;
  return { map: map, list: list };
}

function _markProcessed(state, msgId) {
  if (!state.map[msgId]) {
    state.map[msgId] = true;
    state.list.push(msgId);
  }
}

function _saveProcessedIds(state) {
  const trimmed = state.list.slice(-MAX_PROCESSED_IDS);
  PropertiesService.getScriptProperties().setProperty(PROCESSED_IDS_KEY, trimmed.join(","));
}

function _getOrCreateLabel(name) {
  let lbl = GmailApp.getUserLabelByName(name);
  if (!lbl) lbl = GmailApp.createLabel(name);
  return lbl;
}

// ===================================================================================================
// SUNDAY EVENING WEEKLY STRATEGY RECAP EMAIL (runs automatically every Sunday ~6:00 PM ET)
// ===================================================================================================

function _extractHyperlinkUrl(formula, fallbackVal) {
  const f = String(formula || "");
  const m = f.match(/HYPERLINK\("([^"]+)"/i);
  if (m) return m[1].replace(/""/g, '"');
  const v = String(fallbackVal || "").trim();
  return /^https?:\/\//i.test(v) ? v : "";
}

function _parseIsoDateSafe(val) {
  if (!val) return null;
  if (val instanceof Date && !isNaN(val.getTime())) return val;
  const m = String(val).match(/(20\d{2}-\d{2}-\d{2})/);
  if (!m) return null;
  const parts = m[1].split("-");
  return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
}

function _escHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sendWeeklyJobRecapEmail() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_TAB_NAME);
  if (!sheet) return;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  const range = sheet.getRange(2, 1, lastRow - 1, 16);
  const values = range.getValues();
  const formulas = range.getFormulas();
  const now = new Date();
  const dayMs = 24 * 60 * 60 * 1000;

  const stats = {
    total: 0, toApply: 0, active: 0, interviews: 0, rejected: 0, skipped: 0,
    added7d: 0, applied7d: 0, rejected7d: 0,
  };
  const cats = {
    faith: { label: "✝️ Faith-Based", total: 0, applied: 0, interviews: 0, rejected: 0 },
    nc: { label: "📍 North Carolina", total: 0, applied: 0, interviews: 0, rejected: 0 },
    other: { label: "🌐 Other US", total: 0, applied: 0, interviews: 0, rejected: 0 },
  };
  const untouchedPriority = [];
  const ghosted14d = [];

  for (let i = 0; i < values.length; i++) {
    const r = values[i];
    const f = formulas[i];
    const company = String(r[3] || "").trim();
    const role = String(r[4] || "").trim();
    if (!company && !role) continue;

    stats.total++;
    const appliedBool = r[0] === true || String(r[0]).toUpperCase() === "TRUE";
    const status = String(r[1] || "To Apply").trim();
    const stLow = status.toLowerCase();
    const dateFound = _parseIsoDateSafe(r[2]);
    const lastEmail = String(r[14] || "").trim();
    const actionDate = _parseIsoDateSafe(lastEmail) || dateFound;
    const daysSinceFound = dateFound ? Math.floor((now.getTime() - dateFound.getTime()) / dayMs) : 999;
    const daysSinceAction = actionDate ? Math.floor((now.getTime() - actionDate.getTime()) / dayMs) : 0;

    const fit = parseFloat(r[8]) || 0;
    const loc = String(r[12] || "").trim();
    const url = _extractHyperlinkUrl(f[5], r[15]) || String(r[15] || "").trim();
    const resUrl = _extractHyperlinkUrl(f[6], r[6]);
    const clUrl = _extractHyperlinkUrl(f[7], r[7]);

    const isFaith = FAITH_ORG_RE.test(company) || FAITH_ORG_RE.test(role);
    const isNc = !isFaith && NC_LOCAL_RE.test(loc);
    const catKey = isFaith ? "faith" : isNc ? "nc" : "other";
    cats[catKey].total++;

    if (daysSinceFound <= 7) stats.added7d++;

    const isSkipped = stLow === "skipped" || stLow === "not interested" || stLow === "passed";
    if (isSkipped) {
      stats.skipped++;
      continue;
    }

    const isApplied = appliedBool || stLow === "applied" || stLow === "assessment" || stLow === "interview" || stLow === "offer" || stLow === "rejected" || stLow === "withdrawn";
    if (!isApplied) {
      stats.toApply++;
      if (isFaith || isNc || fit >= 9.0) {
        untouchedPriority.push({ company, role, fit, loc, url, resUrl, clUrl, isFaith, isNc });
      }
      continue;
    }

    cats[catKey].applied++;
    if (stLow === "rejected") {
      stats.rejected++;
      cats[catKey].rejected++;
      if (daysSinceAction <= 7) stats.rejected7d++;
    } else if (stLow === "interview" || stLow === "assessment" || stLow === "offer") {
      stats.interviews++;
      cats[catKey].interviews++;
    } else if (stLow !== "withdrawn") {
      stats.active++;
      if (daysSinceAction <= 7) stats.applied7d++;
      if (daysSinceAction >= 14) {
        ghosted14d.push({ company, role, url, daysWaiting: daysSinceAction });
      }
    }
  }

  untouchedPriority.sort(function (a, b) {
    return (b.isFaith ? 1 : 0) - (a.isFaith ? 1 : 0) || (b.isNc ? 1 : 0) - (a.isNc ? 1 : 0) || b.fit - a.fit;
  });
  ghosted14d.sort(function (a, b) { return b.daysWaiting - a.daysWaiting; });

  const weekDate = Utilities.formatDate(now, "America/New_York", "MMM d, yyyy");
  const subject = "📊 JobAgent Weekly Recap (" + weekDate + "): " + stats.applied7d + " Applied, " + stats.toApply + " Queued";

  const topRowsHtml = untouchedPriority.slice(0, 8).map(function (j) {
    const tag = j.isFaith
      ? '<span style="background:#f3e8ff;color:#6b21a8;padding:1px 6px;border-radius:8px;font-size:10px;font-weight:700;">✝️ Faith</span> '
      : j.isNc
        ? '<span style="background:#fee2e2;color:#b91c1c;padding:1px 6px;border-radius:8px;font-size:10px;font-weight:700;">📍 NC</span> '
        : "";
    const links = [
      j.url ? '<a href="' + _escHtml(j.url) + '" style="color:#0f172a;font-weight:700;">Apply</a>' : "",
      j.resUrl ? '<a href="' + _escHtml(j.resUrl) + '" style="color:#2563eb;font-weight:700;">Resume</a>' : "",
      j.clUrl ? '<a href="' + _escHtml(j.clUrl) + '" style="color:#059669;font-weight:700;">Cover Letter</a>' : "",
    ].filter(Boolean).join(" · ");
    return '<tr><td style="padding:8px 6px;border-bottom:1px solid #e5e7eb;font-size:13px;">' +
      tag + "<strong>" + _escHtml(j.company) + "</strong> — " + _escHtml(j.role) +
      '<div style="font-size:11px;color:#64748b;">' + _escHtml(j.loc) + " • Fit " + j.fit.toFixed(1) + "/10</div>" +
      '</td><td style="padding:8px 6px;border-bottom:1px solid #e5e7eb;font-size:12px;white-space:nowrap;">' + links + "</td></tr>";
  }).join("");

  const ghostHtml = ghosted14d.length
    ? ghosted14d.slice(0, 8).map(function (g) {
        const li = "https://www.linkedin.com/search/results/people/?keywords=" + encodeURIComponent(g.company + " Recruiter OR Hiring Manager");
        return '<li style="margin-bottom:6px;font-size:13px;"><strong>' + _escHtml(g.company) + "</strong> — " + _escHtml(g.role) +
          ' <span style="color:#b45309;font-weight:700;">(' + g.daysWaiting + 'd waiting)</span> · ' +
          '<a href="' + li + '" style="color:#2563eb;font-weight:700;">Find Recruiter ↗</a></li>';
      }).join("")
    : '<p style="font-size:13px;color:#475569;margin:0;">All active applications are still under 14 days old — nothing ghosted yet!</p>';

  const catHtml = Object.keys(cats).map(function (k) {
    const c = cats[k];
    return '<tr><td style="padding:6px;border-bottom:1px solid #f1f5f9;font-size:13px;font-weight:700;">' + c.label +
      '</td><td style="padding:6px;border-bottom:1px solid #f1f5f9;font-size:13px;">' + c.total +
      '</td><td style="padding:6px;border-bottom:1px solid #f1f5f9;font-size:13px;">' + c.applied +
      '</td><td style="padding:6px;border-bottom:1px solid #f1f5f9;font-size:13px;color:#6d28d9;font-weight:700;">' + c.interviews +
      '</td><td style="padding:6px;border-bottom:1px solid #f1f5f9;font-size:13px;color:#dc2626;">' + c.rejected + "</td></tr>";
  }).join("");

  const html =
    '<div style="font-family:Segoe UI,Arial,sans-serif;max-width:640px;margin:0 auto;color:#0f172a;">' +
    '<div style="background:linear-gradient(135deg,#0f172a,#312e81);color:#fff;padding:18px 20px;border-radius:14px 14px 0 0;">' +
    '<h2 style="margin:0 0 4px 0;font-size:19px;">📊 Nitin\'s Sunday JobAgent Weekly Recap</h2>' +
    '<div style="font-size:12.5px;opacity:0.85;">Week ending ' + weekDate + " • Live Google Sheet Snapshot</div></div>" +
    '<div style="border:1px solid #e2e8f0;border-top:none;border-radius:0 0 14px 14px;padding:18px 20px;background:#ffffff;">' +
    '<table style="width:100%;border-collapse:separate;border-spacing:6px;margin-bottom:16px;"><tr>' +
    '<td style="background:#f8fafc;border-radius:10px;padding:10px;text-align:center;"><div style="font-size:20px;font-weight:800;color:#2563eb;">+' + stats.added7d + '</div><div style="font-size:11px;color:#64748b;">Found (7d)</div></td>' +
    '<td style="background:#ecfdf5;border-radius:10px;padding:10px;text-align:center;"><div style="font-size:20px;font-weight:800;color:#059669;">' + stats.applied7d + '</div><div style="font-size:11px;color:#047857;">Applied (7d)</div></td>' +
    '<td style="background:#f3e8ff;border-radius:10px;padding:10px;text-align:center;"><div style="font-size:20px;font-weight:800;color:#7c3aed;">' + stats.interviews + '</div><div style="font-size:11px;color:#6b21a8;">Int / Offer</div></td>' +
    '<td style="background:#fef2f2;border-radius:10px;padding:10px;text-align:center;"><div style="font-size:20px;font-weight:800;color:#dc2626;">' + stats.rejected7d + '</div><div style="font-size:11px;color:#991b1b;">Rej (7d)</div></td>' +
    '<td style="background:#eff6ff;border-radius:10px;padding:10px;text-align:center;"><div style="font-size:20px;font-weight:800;color:#1d4ed8;">' + stats.toApply + '</div><div style="font-size:11px;color:#1e40af;">In Queue</div></td>' +
    "</tr></table>" +
    '<h3 style="margin:14px 0 8px;font-size:14.5px;">🎯 Top Priority Untouched Roles Still in Queue</h3>' +
    (topRowsHtml ? '<table style="width:100%;border-collapse:collapse;">' + topRowsHtml + "</table>" : '<p style="font-size:13px;color:#475569;">All top Faith & NC roles are applied!</p>') +
    '<h3 style="margin:18px 0 8px;font-size:14.5px;">👻 14+ Day Follow-Up Radar (' + ghosted14d.length + ")</h3>" +
    (ghosted14d.length ? '<ul style="padding-left:18px;margin:0;">' + ghostHtml + "</ul>" : ghostHtml) +
    '<h3 style="margin:18px 0 8px;font-size:14.5px;">📈 Pipeline Breakdown (' + stats.total + " Total Tracked)</h3>" +
    '<table style="width:100%;border-collapse:collapse;"><tr><th align="left" style="font-size:11px;color:#64748b;padding:4px 6px;">Category</th><th align="left" style="font-size:11px;color:#64748b;padding:4px 6px;">Total</th><th align="left" style="font-size:11px;color:#64748b;padding:4px 6px;">Applied</th><th align="left" style="font-size:11px;color:#64748b;padding:4px 6px;">Int/Offer</th><th align="left" style="font-size:11px;color:#64748b;padding:4px 6px;">Rejected</th></tr>' + catHtml + "</table>" +
    '<div style="margin-top:20px;text-align:center;">' +
    '<a href="' + COZY_LOFT_URL + '" style="display:inline-block;padding:10px 16px;background:#059669;color:#fff;text-decoration:none;border-radius:9px;font-weight:700;font-size:13px;margin:4px;">🏠 Open Cozy Agent Loft</a>' +
    '<a href="' + ss.getUrl() + '" style="display:inline-block;padding:10px 16px;background:#0f172a;color:#fff;text-decoration:none;border-radius:9px;font-weight:700;font-size:13px;margin:4px;">📊 Open Live Sheet</a>' +
    "</div></div></div>";

  const recipient = Session.getActiveUser().getEmail() || "nitinjvedanand@gmail.com";
  GmailApp.sendEmail(
    recipient,
    subject,
    "Weekly Recap: +" + stats.added7d + " found, " + stats.applied7d + " applied this week, " + stats.toApply + " in queue, " + ghosted14d.length + " waiting 14+ days. Open Loft: " + COZY_LOFT_URL,
    { htmlBody: html }
  );
  Logger.log("Sent Sunday Weekly Recap email to " + recipient + "!");
}
