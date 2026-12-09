/**
 * JobAgent Automatic Gmail -> Google Sheet Status Sync (Rejections, Interviews, Assessments, Offers)
 * ---------------------------------------------------------------------------------------------------
 * 100% FREE, runs automatically every hour on Google's cloud servers (even when your PC is off),
 * needs ZERO App Passwords or extra servers, and updates your `Applications` tab automatically.
 *
 * ONE-TIME SETUP (~30 seconds):
 *   1. Open your JobAgent Google Sheet -> Extensions -> Apps Script.
 *   2. Click the "+" next to Files -> Script -> name it `InboxSync` (keeps your 9 AM Lauren trigger separate!).
 *   3. Paste this entire file into `InboxSync.gs` and press Ctrl+S to save.
 *   4. In the top toolbar dropdown, select `installInboxAutoSync` and click Run once.
 *   5. Approve the Google permission prompt (Gmail read/label + Sheets edit) -> Done!
 *      It immediately syncs the last 14 days of emails and then runs automatically every hour.
 */

const SHEET_TAB_NAME = "Applications";
const SYNCED_GMAIL_LABEL = "JobAgent-Synced";
const RENDER_REFRESH_URL = "https://jobagent-inj9.onrender.com/api/loft/sync?refresh=1";

// Generic ATS / email domains that should NOT be treated as a company name
const GENERIC_EMAIL_DOMAINS = {
  "gmail.com": true, "googlemail.com": true, "yahoo.com": true, "outlook.com": true,
  "hotmail.com": true, "icloud.com": true, "ncsu.edu": true, "resend.dev": true,
  "greenhouse.io": true, "greenhouse-mail.io": true, "ashbyhq.com": true,
  "lever.co": true, "hire.lever.co": true, "myworkday.com": true, "workday.com": true,
  "smartrecruiters.com": true, "icims.com": true, "taleo.net": true, "bamboohr.com": true,
  "jobvite.com": true, "ultipro.com": true, "paylocity.com": true, "adp.com": true,
  "linkedin.com": true, "indeed.com": true, "joinhandshake.com": true, "ziprecruiter.com": true,
  "glassdoor.com": true, "calendly.com": true, "goodtime.io": true, "hackerrank.com": true,
  "codesignal.com": true, "hirevue.com": true, "docusign.net": true, "workablemail.com": true,
};

// Status hierarchy (prevents downgrading an Offer or overwriting a manual Withdrawn)
const PROTECTED_STATUSES = { "Offer": true, "Withdrawn": true };

/**
 * Run this ONCE to install the automatic hourly Gmail -> Sheet sync trigger
 * and immediately run a 14-day catch-up scan.
 */
function installInboxAutoSync() {
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === "syncJobEmailsHourly") {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }

  ScriptApp.newTrigger("syncJobEmailsHourly")
    .timeBased()
    .everyHours(1)
    .create();

  Logger.log("Installed hourly Gmail -> Sheet rejection/interview auto-sync trigger!");
  syncJobEmailsToSheet(14, false);
}

/**
 * Scheduled hourly trigger entry point (checks the last 3 days of unsynced emails).
 */
function syncJobEmailsHourly() {
  syncJobEmailsToSheet(3, false);
}

/**
 * Optional preview: logs what would be updated over the last 14 days WITHOUT editing your Sheet.
 */
function testInboxSyncDryRun() {
  syncJobEmailsToSheet(14, true);
}

/**
 * Core sync engine: scans recent Gmail threads, classifies Rejections / Interviews /
 * Assessments / Offers, matches the exact company + role row in `Applications`, and updates Col B & Col O.
 */
function syncJobEmailsToSheet(lookbackDays, dryRun) {
  const days = lookbackDays || 3;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_TAB_NAME);
  if (!sheet) {
    Logger.log("Tab '" + SHEET_TAB_NAME + "' not found.");
    return;
  }

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  // Read A2:P{lastRow} in one fast call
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

  const label = dryRun ? null : _getOrCreateLabel(SYNCED_GMAIL_LABEL);
  const query = "newer_than:" + days + "d -label:" + SYNCED_GMAIL_LABEL + " -from:me -category:promotions -category:social";
  const threads = GmailApp.search(query, 0, 80);
  Logger.log("Scanning " + threads.length + " recent Gmail threads (lookback=" + days + "d, dryRun=" + !!dryRun + ")...");

  let updatedCount = 0;
  for (let t = 0; t < threads.length; t++) {
    const thread = threads[t];
    const messages = thread.getMessages();
    if (!messages.length) continue;

    // Inspect the newest message in the thread
    const msg = messages[messages.length - 1];
    const from = msg.getFrom() || "";
    const subject = msg.getSubject() || "";
    const body = (msg.getPlainBody() || "").slice(0, 3500);
    const msgDate = Utilities.formatDate(msg.getDate(), "America/New_York", "yyyy-MM-dd");

    if (_isJobAlertOrDigest(from, subject, body)) continue;

    const detectedStatus = _classifyEmailStatus(subject, body);
    if (!detectedStatus) continue;

    const match = _findBestSheetRow(rows, from, subject, body, detectedStatus);
    if (!match) continue;

    // Skip if already protected or already at the same status
    if (PROTECTED_STATUSES[match.status]) continue;
    if (detectedStatus === "Applied" && match.status !== "To Apply") continue;
    if (match.status === detectedStatus) {
      if (label) thread.addLabel(label);
      continue;
    }
    // Don't downgrade an Interview/Assessment back to Applied
    if (detectedStatus === "Applied" && (match.status === "Interview" || match.status === "Assessment" || match.status === "Rejected")) {
      continue;
    }

    const cleanSubj = subject.replace(/\s+/g, " ").trim().slice(0, 75);
    const note = detectedStatus + " (" + msgDate + "): " + cleanSubj;

    Logger.log(
      (dryRun ? "[DRY RUN] " : "[UPDATED] ") +
        "Row " + match.rowNum + " | " + match.company + " — " + match.role +
        " | " + match.status + " -> " + detectedStatus + " | Email: " + cleanSubj
    );

    if (!dryRun) {
      sheet.getRange(match.rowNum, 1, 1, 2).setValues([[true, detectedStatus]]);
      sheet.getRange(match.rowNum, 15).setValue(note);
      match.status = detectedStatus;
      match.applied = true;
      if (label) thread.addLabel(label);
    }
    updatedCount++;
  }

  Logger.log("Finished Gmail sync. Rows updated: " + updatedCount);

  // Bust Render's 5s cache only if something actually changed
  if (!dryRun && updatedCount > 0) {
    try {
      UrlFetchApp.fetch(RENDER_REFRESH_URL, { muteHttpExceptions: true });
    } catch (e) {}
  }
}

function _isJobAlertOrDigest(from, subject, body) {
  const f = from.toLowerCase();
  const s = subject.toLowerCase();
  const head = (s + " " + body.slice(0, 400).toLowerCase());
  if (s.indexOf("lauren jobagent digest") !== -1 || f.indexOf("resend.dev") !== -1) return true;
  if (f.indexOf("jobalerts-noreply@linkedin.com") !== -1 || f.indexOf("jobs-listings@linkedin.com") !== -1) return true;
  if (/\b(new jobs? match|jobs? for you|job alert|recommended jobs|similar jobs|top job picks|daily job digest|weekly job)\b/i.test(head)) {
    return true;
  }
  return false;
}

/**
 * Classifies email status. Checks Rejection BEFORE Interview so emails like
 * "we won't be moving forward to the interview stage" are accurately marked Rejected!
 */
function _classifyEmailStatus(subject, body) {
  const text = (subject + "\n" + body.slice(0, 2200)).replace(/\s+/g, " ");

  // 1. REJECTED (high-precision patterns)
  const rejectPatterns = [
    /\bunfortunately\b.{0,120}\b(not\s+(?:be\s+)?moving\s+forward|unable\s+to\s+(?:move\s+forward|proceed|offer|advance)|decided\s+(?:not\s+to|to\s+pursue|to\s+move\s+forward\s+with\s+other)|not\s+selected|other\s+candidates|another\s+candidate|filled\s+the\s+(?:role|position)|not\s+a\s+match)/i,
    /\b(?:will|won'?t|cannot|can'?t|are\s+unable\s+to)\s+(?:not\s+)?(?:be\s+)?(?:moving|move)\s+forward\s+with\s+your\s+(?:application|candidacy)/i,
    /\bdecided\s+not\s+to\s+(?:move\s+forward|proceed|advance)\b/i,
    /\bnot\s+(?:be\s+)?moving\s+forward\s+with\s+your\s+(?:application|candidacy)\b/i,
    /\b(?:pursu(?:e|ing)|moving\s+forward\s+with|selected)\s+other\s+candidates\b/i,
    /\bregret\s+to\s+inform\s+you\b/i,
    /\b(?:position|role)\s+has\s+(?:now\s+)?been\s+(?:filled|closed)\b/i,
    /\byour\s+application\s+(?:was|has)\s+not\s+(?:been\s+)?selected\b/i,
    /\bwe\s+won'?t\s+be\s+moving\s+forward\b/i,
    /\bnot\s+progressing\s+with\s+your\s+application\b/i,
  ];
  for (let i = 0; i < rejectPatterns.length; i++) {
    if (rejectPatterns[i].test(text)) return "Rejected";
  }

  // 2. OFFER
  if (/\b(pleased\s+to\s+offer|formal\s+offer|offer\s+letter|extend\s+(?:you\s+)?an\s+offer)\b/i.test(text)) {
    return "Offer";
  }

  // 3. INTERVIEW
  if (/\b(interview\s+invitation|invite\s+you\s+to\s+(?:an\s+)?interview|schedule\s+(?:an|your)\s+(?:interview|phone\s+screen|call)|hiring\s+manager\s+(?:screen|interview|call)|select\s+a\s+time\s+for\s+your\s+(?:interview|chat)|calendly\.com|goodtime\.io)\b/i.test(text)) {
    return "Interview";
  }

  // 4. ASSESSMENT
  if (/\b(online\s+assessment|coding\s+assessment|technical\s+assessment|hackerrank|codesignal|codility|hirevue|take-?home\s+(?:assignment|challenge|case|project)|complete\s+(?:your|the)\s+assessment)\b/i.test(text)) {
    return "Assessment";
  }

  // 5. APPLIED CONFIRMATION
  if (/\b(thank\s+you\s+for\s+applying|thanks\s+for\s+applying|we\s+(?:have\s+)?received\s+your\s+application|application\s+(?:has\s+been\s+)?received)\b/i.test(text)) {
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
    "remote": 1, "hybrid": 1, "grad": 1, "2027": 1, "2026": 1,
  };
  const words = String(text || "").toLowerCase().match(/[a-z0-9]+/g) || [];
  const out = [];
  for (let i = 0; i < words.length; i++) {
    if (words[i].length >= 3 && !stop[words[i]]) out.push(words[i]);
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
  return root.split(".")[0]; // e.g. "doordash" from "mail.doordash.com"
}

function _escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function _findBestSheetRow(rows, from, subject, body, detectedStatus) {
  const fromLow = from.toLowerCase();
  const subjLow = subject.toLowerCase();
  const bodyHead = body.slice(0, 1800).toLowerCase();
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
      const re = new RegExp("\\b" + _escapeRegex(alias) + "\\b", "i");
      if (senderDomainRoot && (senderDomainRoot === alias.replace(/\s+/g, "") || alias.replace(/\s+/g, "").indexOf(senderDomainRoot) === 0 && senderDomainRoot.length >= 4)) {
        compScore = Math.max(compScore, 10);
      }
      if (re.test(fromLow)) compScore = Math.max(compScore, 9);
      if (re.test(subjLow)) compScore = Math.max(compScore, 8);
      if (alias.length >= 4 && re.test(bodyHead)) compScore = Math.max(compScore, 5);
    }

    if (compScore === 0) continue;

    // Disambiguate multiple roles at the same company by matching role title words
    let roleScore = 0;
    const hay = subjLow + " " + bodyHead;
    for (let k = 0; k < row.roleTokens.length; k++) {
      if (hay.indexOf(row.roleTokens[k]) !== -1) roleScore += 1.5;
    }

    // Prefer Applied / Assessment / Interview rows over To Apply for rejection/interview emails
    let stateBonus = 0;
    if (detectedStatus !== "Applied" && (row.status === "Applied" || row.status === "Assessment" || row.status === "Interview")) {
      stateBonus = 3;
    } else if (detectedStatus === "Applied" && row.status === "To Apply") {
      stateBonus = 3;
    }

    const total = compScore + Math.min(roleScore, 12) + stateBonus;
    if (total > bestScore) {
      bestScore = total;
      bestRow = row;
    }
  }

  // Require strong company match (at least domain/sender/subject, or body + role overlap)
  return bestScore >= 8 ? bestRow : null;
}

function _getOrCreateLabel(name) {
  let lbl = GmailApp.getUserLabelByName(name);
  if (!lbl) lbl = GmailApp.createLabel(name);
  return lbl;
}
