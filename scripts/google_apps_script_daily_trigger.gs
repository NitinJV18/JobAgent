/**
 * Lauren Daily 9:00 AM ET Cloud Scheduler (Google Apps Script)
 * ------------------------------------------------------------
 * 100% free, runs on Google's cloud servers (even when your PC is off),
 * automatically handles EST/EDT Daylight Saving Time, wakes Render cleanly,
 * keeps Render awake until Lauren finishes emailing your digest, and uses
 * `/api/cron/daily` idempotency so you NEVER receive duplicate emails.
 *
 * ONE-TIME SETUP (takes ~25 seconds):
 *   1. Open your Live Google Sheet -> Extensions -> Apps Script.
 *   2. Replace any starter code in Code.gs with this entire file and click Save (Ctrl+S).
 *   3. In the top toolbar dropdown, select `installDaily9amTriggers` and click Run.
 *   4. Grant permission once when prompted -> Done! Lauren will email you every morning at 9 AM ET.
 */

const RENDER_URL = "https://jobagent-inj9.onrender.com";
const MAX_POLL_HOPS = 6; // 6 hops x ~4 min = up to 24 minutes of Render keep-alive

/**
 * Run this ONCE to install (or reset) the daily 9:00 AM ET + 9:15 AM ET safety-net triggers.
 */
function installDaily9amTriggers() {
  // Remove any older triggers from this script so there are never duplicates.
  const all = ScriptApp.getProjectTriggers();
  for (let i = 0; i < all.length; i++) {
    const fn = all[i].getHandlerFunction();
    if (fn === "triggerLaurenMorning" || fn === "backupLaurenMorning" || fn === "pollLaurenUntilDone") {
      ScriptApp.deleteTrigger(all[i]);
    }
  }

  // Primary daily trigger: ~9:00 AM America/New_York (auto-adjusts for EST/EDT!)
  ScriptApp.newTrigger("triggerLaurenMorning")
    .timeBased()
    .inTimezone("America/New_York")
    .everyDays(1)
    .atHour(9)
    .nearMinute(0)
    .create();

  // Safety-net trigger: ~9:15 AM America/New_York (keeps Render awake or catches cold-start retries;
  // skips in 0.5s if today's email was already delivered!)
  ScriptApp.newTrigger("backupLaurenMorning")
    .timeBased()
    .inTimezone("America/New_York")
    .everyDays(1)
    .atHour(9)
    .nearMinute(15)
    .create();

  PropertiesService.getScriptProperties().deleteProperty("LAUREN_POLL_HOP");
  Logger.log("Installed daily 9:00 AM ET + 9:15 AM ET safety-net triggers for Lauren!");
}

/**
 * Primary 9:00 AM ET entry point.
 */
function triggerLaurenMorning() {
  _runDailyTrigger("google_apps_script_9am");
}

/**
 * 9:15 AM ET safety-net entry point (idempotent via /api/cron/daily).
 */
function backupLaurenMorning() {
  _runDailyTrigger("google_apps_script_backup");
}

/**
 * Core wake + idempotent trigger + keep-alive loop.
 */
function _runDailyTrigger(sourceLabel) {
  if (!_wakeRender()) {
    Logger.log("Render did not wake in time; backup trigger will retry.");
    return;
  }

  const res = _fetchJson(RENDER_URL + "/api/cron/daily?hours=24&source=" + encodeURIComponent(sourceLabel));
  Logger.log("Cron response: " + JSON.stringify(res));

  if (!res) return;
  if (res.skipped) {
    Logger.log("Already completed today: " + (res.reason || "ok"));
    _clearOneShotPollers();
    return;
  }

  if (res.started || res.status === "already_running") {
    PropertiesService.getScriptProperties().setProperty("LAUREN_POLL_HOP", "1");
    _keepAliveWindow(210); // Keep Render awake for 3.5 minutes within Apps Script's 6-min limit
  }
}

/**
 * One-shot continuation trigger so huge 25-35 role runs stay awake past Apps Script's 6-min limit.
 */
function pollLaurenUntilDone() {
  _clearOneShotPollers();
  const props = PropertiesService.getScriptProperties();
  const hop = parseInt(props.getProperty("LAUREN_POLL_HOP") || "1", 10);
  Logger.log("Keep-alive hop #" + hop);
  _keepAliveWindow(210);
}

/**
 * Wake Render free tier from sleep (cold starts take ~30-55 seconds).
 */
function _wakeRender() {
  for (let i = 1; i <= 6; i++) {
    const health = _fetchJson(RENDER_URL + "/api/health");
    if (health && health.ok) {
      Logger.log("Render awake on attempt " + i + " (RSS " + health.server_rss_mb + " MB)");
      return true;
    }
    Logger.log("Waiting for Render cold start (" + i + "/6)...");
    Utilities.sleep(12000);
  }
  return false;
}

/**
 * Poll /api/lauren/status every 25s for `maxSeconds` to keep Render's 15-min idle timer reset.
 * Schedules one continuation trigger if Lauren is still running at the end of the window.
 */
function _keepAliveWindow(maxSeconds) {
  const startMs = Date.now();
  while ((Date.now() - startMs) < maxSeconds * 1000) {
    Utilities.sleep(25000);
    const st = _fetchJson(RENDER_URL + "/api/lauren/status");
    if (!st) continue;
    Logger.log("Status: running=" + st.running + " elapsed=" + st.elapsed_sec + "s exit=" + st.last_exit_code);
    if (!st.running) {
      Logger.log("Lauren finished! exit_code=" + st.last_exit_code);
      PropertiesService.getScriptProperties().deleteProperty("LAUREN_POLL_HOP");
      _clearOneShotPollers();
      return;
    }
  }

  // Still running -> schedule one short follow-up hop so Render never sleeps mid-run.
  const props = PropertiesService.getScriptProperties();
  const hop = parseInt(props.getProperty("LAUREN_POLL_HOP") || "1", 10);
  if (hop < MAX_POLL_HOPS) {
    props.setProperty("LAUREN_POLL_HOP", String(hop + 1));
    _clearOneShotPollers();
    ScriptApp.newTrigger("pollLaurenUntilDone")
      .timeBased()
      .after(90 * 1000) // 90 seconds later
      .create();
    Logger.log("Scheduled keep-alive hop #" + (hop + 1));
  } else {
    props.deleteProperty("LAUREN_POLL_HOP");
  }
}

function _clearOneShotPollers() {
  const all = ScriptApp.getProjectTriggers();
  for (let i = 0; i < all.length; i++) {
    if (all[i].getHandlerFunction() === "pollLaurenUntilDone") {
      ScriptApp.deleteTrigger(all[i]);
    }
  }
}

function _fetchJson(url) {
  try {
    const resp = UrlFetchApp.fetch(url, {
      method: "get",
      muteHttpExceptions: true,
      followRedirects: true,
    });
    const text = resp.getContentText() || "";
    return JSON.parse(text);
  } catch (err) {
    Logger.log("HTTP warning (" + url + "): " + err);
    return null;
  }
}
