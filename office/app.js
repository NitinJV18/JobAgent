import { createCozyOfficeScene } from './scene/buildOfficeScene.js';
import { getTobyBookmarkletHref } from './tobyBookmarklet.js';

const STATE_BUBBLES = {
  idle: 'Coffee is fresh. Ready whenever you want me to check new openings.',
  searching: 'Looking through today\'s new US and North Carolina openings...',
  tailoring: 'Drafting your tailored resumes and cover letters...',
  delivering: 'Updating your tracker sheet and sending your email now...',
  celebrating: 'All set — today\'s matches are in your inbox and logged in your sheet.',
};

const FALLBACK_LAUREN = {
  id: 'lauren',
  name: 'Lauren',
  role: 'Job Search & Application Strategist',
  state: 'idle',
  thought_bubble: 'All caught up for now. Ready whenever you want me to check new openings.',
  schedule: 'Daily at 9:00 AM ET',
  last_run_date: '2026-12-03',
  metrics: {
    jobs_today: 15,
    pdfs_today: 30,
    bullseye_count: 3,
    avg_ats_pct: 86,
  },
  links: {
    tracker_sheet: 'https://docs.google.com/spreadsheets/d/1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg/edit',
    drive_folder: 'https://drive.google.com/drive/folders/14NaLsQABu2wlNVQvxHpQBRFDNjYwnKGs',
  },
  recent_jobs: [],
};

const FALLBACK_TOBY = {
  id: 'toby',
  name: 'Toby',
  role: 'Application Copilot',
  state: 'idle',
  thought_bubble: 'Ready whenever you want me to fill out roles from Lauren\'s sheet.',
  schedule: 'On-Demand Copilot',
  current_job: '',
  metrics: {
    queue_count: 15,
    prepped_today: 0,
    waiting_on_you: 0,
    submitted_total: 0,
  },
  links: {
    tracker_sheet: 'https://docs.google.com/spreadsheets/d/1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg/edit',
  },
  queue_preview: [],
};

let lauren = structuredClone(FALLBACK_LAUREN);
let toby = structuredClone(FALLBACK_TOBY);
let demoState = null;
let idleActivityOverride = null;
let tobyIdleOverride = null;
let celebrateHoldUntil = 0;
let selectedDrawer = null;
let mochiPets = 0;
let soundOn = true;
let lofiOn = false;
let lofiCtx = null;
let lofiTimer = null;
let lofiMaster = null;
let lofiNoiseSrc = null;
let toastTimer = null;
let localBridgeAvailable = false;
let bridgeMode = 'static';
let bridgeBaseUrl = '';
let liveRunActive = false;
let demoSequenceTimers = [];

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function playSoftChime(freq = 587.33) {
  if (!soundOn) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.25, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
  } catch {
    // AudioContext blocked until gesture
  }
}

function updateCountdown() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(9, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  const diff = Math.max(0, Math.floor((next - now) / 1000));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  const el = document.getElementById('countdown-el');
  if (el) el.textContent = `⏱ Next 9 AM run: ${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

function showToast(msg, durationMs = 3200) {
  const toast = document.getElementById('mochi-toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.style.display = 'none';
  }, durationMs);
}

function showMochiToast() {
  mochiPets += 1;
  const btn = document.getElementById('pet-mochi-btn');
  if (btn) btn.innerHTML = `🐱<span>Mochi (${mochiPets})</span>`;
  showToast(`🐾 Mochi purrs happily! (${mochiPets} ${mochiPets === 1 ? 'pet' : 'pets'})`, 2400);
}

// Gentle procedural Cozy Winter Lo-Fi Web Audio generator (zero external MP3s!)
const LOFI_CHORDS = [
  [261.63, 329.63, 392.0, 493.88], // Cmaj7
  [220.0, 261.63, 329.63, 392.0],  // Am7
  [174.61, 220.0, 261.63, 329.63], // Fmaj7
  [196.0, 246.94, 293.66, 349.23], // G7
];

function startLofiAudio() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!lofiCtx) lofiCtx = new AudioCtx();
    if (lofiCtx.state === 'suspended') lofiCtx.resume();

    lofiMaster = lofiCtx.createGain();
    lofiMaster.gain.setValueAtTime(0.001, lofiCtx.currentTime);
    lofiMaster.gain.linearRampToValueAtTime(0.085, lofiCtx.currentTime + 1.2);

    const lp = lofiCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1150;
    lofiMaster.connect(lp);
    lp.connect(lofiCtx.destination);

    // Subtle warm vinyl / winter rain hush
    const bufSize = lofiCtx.sampleRate * 2;
    const noiseBuf = lofiCtx.createBuffer(1, bufSize, lofiCtx.sampleRate);
    const ch = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      ch[i] = (Math.random() * 2 - 1) * (Math.random() > 0.997 ? 0.35 : 0.04);
    }
    lofiNoiseSrc = lofiCtx.createBufferSource();
    lofiNoiseSrc.buffer = noiseBuf;
    lofiNoiseSrc.loop = true;
    const nGain = lofiCtx.createGain();
    nGain.gain.value = 0.05;
    lofiNoiseSrc.connect(nGain);
    nGain.connect(lofiMaster);
    lofiNoiseSrc.start();

    let step = 0;
    const playChord = () => {
      if (!lofiOn || !lofiCtx || !lofiMaster) return;
      const now = lofiCtx.currentTime;
      const chord = LOFI_CHORDS[step % LOFI_CHORDS.length];
      chord.forEach((freq, idx) => {
        const osc = lofiCtx.createOscillator();
        const g = lofiCtx.createGain();
        osc.type = idx === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.04);
        g.gain.setValueAtTime(0.0001, now + idx * 0.04);
        g.gain.linearRampToValueAtTime(0.2 / chord.length, now + idx * 0.04 + 0.14);
        g.gain.exponentialRampToValueAtTime(0.0005, now + 3.4);
        osc.connect(g);
        g.connect(lofiMaster);
        osc.start(now + idx * 0.04);
        osc.stop(now + 3.5);
      });
      step += 1;
    };
    playChord();
    lofiTimer = setInterval(playChord, 3400);
  } catch {
    // AudioContext blocked until gesture
  }
}

function stopLofiAudio() {
  clearInterval(lofiTimer);
  lofiTimer = null;
  try {
    if (lofiNoiseSrc) {
      lofiNoiseSrc.stop();
      lofiNoiseSrc.disconnect();
      lofiNoiseSrc = null;
    }
    if (lofiMaster && lofiCtx) {
      lofiMaster.gain.cancelScheduledValues(lofiCtx.currentTime);
      lofiMaster.gain.linearRampToValueAtTime(0.0001, lofiCtx.currentTime + 0.25);
    }
  } catch {
    // Ignore cleanup errors
  }
}

function toggleLofiMusic() {
  lofiOn = !lofiOn;
  const btn = document.getElementById('lofi-btn');
  if (btn) btn.classList.toggle('active', lofiOn);
  sceneCtrl.setVinylPlaying(lofiOn);
  if (lofiOn) {
    startLofiAudio();
    showToast('🎵 Cozy winter lo-fi playing on the vinyl player!', 2600);
  } else {
    stopLofiAudio();
    showToast('⏸️ Paused the loft vinyl player.', 2000);
  }
}

function getAutoEasternMood() {
  try {
    const hr = Number(
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        hour: 'numeric',
        hour12: false,
      }).format(new Date()),
    );
    if (hr >= 6 && hr < 17) return 'morning';
    if (hr >= 17 && hr < 20) return 'sunset';
    return 'night';
  } catch {
    const hr = new Date().getHours();
    if (hr >= 6 && hr < 17) return 'morning';
    if (hr >= 17 && hr < 20) return 'sunset';
    return 'night';
  }
}

function applyMood(moodKey, withChime = false) {
  const m = ['morning', 'sunset', 'night'].includes(moodKey) ? moodKey : 'morning';
  document.querySelectorAll('[data-mood]').forEach((b) => {
    b.classList.toggle('active', b.dataset.mood === m);
  });
  document.body.classList.toggle('theme-night', m === 'night');
  sceneCtrl.setMood(m);
  if (withChime) playSoftChime(m === 'night' ? 440 : 587.33);
}

function updateRunButtonUI(running, elapsedSec = 0) {
  const btn = document.getElementById('run-lauren-btn');
  if (!btn) return;
  if (running) {
    const mins = Math.floor(elapsedSec / 60);
    const secs = String(elapsedSec % 60).padStart(2, '0');
    btn.textContent = `⏳ Working (${mins}:${secs})`;
    btn.classList.add('working');
  } else {
    btn.textContent = '▶ Run Lauren';
    btn.classList.remove('working');
  }
}

async function triggerRunLaurenNow() {
  // Cancel any demo sequence timers
  demoSequenceTimers.forEach((id) => clearTimeout(id));
  demoSequenceTimers = [];

  const btn = document.getElementById('run-lauren-btn');
  const drawerBtn = document.getElementById('drawer-run-btn');

  // Always connect to Render (or local bridge) — NEVER silently fake a run when Render is waking from cold start!
  if (!localBridgeAvailable) {
    if (btn) btn.textContent = '⏳ Waking cloud...';
    if (drawerBtn) drawerBtn.textContent = '⏳ Waking cloud...';
    showToast('☁️ Waking Lauren on Render (free tier cold start takes ~25–45s)...', 8000);
    for (let attempt = 1; attempt <= 4; attempt++) {
      await checkLocalBridge();
      if (localBridgeAvailable) break;
      await new Promise((r) => setTimeout(r, 9000));
    }
  }

  const targetBases = Array.from(
    new Set([bridgeBaseUrl, 'https://jobagent-inj9.onrender.com'].filter((b) => b !== null && b !== undefined)),
  );
  for (const base of targetBases) {
    try {
      const res = await fetch(`${base}/api/lauren/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hours: 24 }),
      });
      const data = await res.json();
      if (res.status === 202 || data.started) {
        localBridgeAvailable = true;
        bridgeBaseUrl = base;
        liveRunActive = true;
        demoState = null;
        idleActivityOverride = null;
        updateRunButtonUI(true, 0);
        setActiveCam('lauren');
        showToast('🚀 Lauren started a live cloud job scan! Your Gmail digest & Sheet will update in ~4–6 min.', 6500);
        playSoftChime(659.25);
        pollTelemetry();
        return;
      }
      if (res.status === 409) {
        liveRunActive = true;
        updateRunButtonUI(true, data.status?.elapsed_sec || 0);
        showToast(data.message || 'Lauren is already mid-hunt! Watch her live in the loft.', 4500);
        return;
      }
      showToast(data.message || data.error || 'Could not start Lauren — check Render status.', 5000);
      updateRunButtonUI(false);
      return;
    } catch {
      // Try next endpoint
    }
  }

  updateRunButtonUI(false);
  if (drawerBtn) drawerBtn.textContent = '▶ Run Now';
  showToast('⚠️ Could not reach Render cloud server right now. Wait 30s and click Run Lauren again!', 6000);
}

function getEffectiveLaurenState() {
  if (demoState) return demoState;
  const raw = lauren.state || 'idle';
  // After a real run finishes celebrating, let Lauren relax and roam the room after 18s
  if (raw === 'celebrating' && !liveRunActive) {
    if (celebrateHoldUntil === 0) {
      // If page loaded on an older celebrating timestamp (>25s old), go straight to cozy idle roaming
      const updatedMs = Date.parse(lauren.updated_at || '');
      if (!Number.isNaN(updatedMs) && Date.now() - updatedMs > 25000) {
        return 'idle';
      }
      celebrateHoldUntil = Date.now() + 18000;
    }
    if (Date.now() > celebrateHoldUntil) {
      return 'idle';
    }
  } else if (raw !== 'celebrating') {
    celebrateHoldUntil = 0;
  }
  return raw;
}

function syncThoughtBubble() {
  const activeState = getEffectiveLaurenState();
  let stateLabel = activeState;
  let bubble = (demoState && STATE_BUBBLES[demoState]) || lauren.thought_bubble;

  if (activeState === 'idle') {
    stateLabel = idleActivityOverride?.label || 'relaxing';
    bubble = idleActivityOverride?.bubble || STATE_BUBBLES.idle;
  }

  document.getElementById('bubble-state').textContent = `• ${stateLabel}`;
  document.getElementById('bubble-text').textContent = bubble;
  sceneCtrl.setLaurenState(activeState);
}

function syncTobyThoughtBubble() {
  const activeState = toby.state || 'idle';
  let stateLabel = activeState === 'waiting_user' ? 'needs you' : activeState;
  let bubble = toby.thought_bubble || FALLBACK_TOBY.thought_bubble;
  if (activeState === 'idle' && tobyIdleOverride) {
    stateLabel = tobyIdleOverride.label || 'at desk';
    bubble = tobyIdleOverride.bubble || bubble;
  }
  const stEl = document.getElementById('toby-bubble-state');
  const txtEl = document.getElementById('toby-bubble-text');
  if (stEl) stEl.textContent = `• ${stateLabel}`;
  if (txtEl) txtEl.textContent = bubble;
  sceneCtrl.setTobyState(activeState);
}

function isTobyExtensionInstalled() {
  return document.documentElement.dataset.tobyExtension === '1';
}

let tobyLiveSynced = false;
let tobySheetSyncInFlight = false;
let tobyLocalStateHoldUntil = 0;
let laurenLiveSynced = false;
let laurenSheetSyncInFlight = false;

async function syncLaurenFromSheet(showFeedback = false) {
  if (laurenSheetSyncInFlight) return false;
  laurenSheetSyncInFlight = true;
  try {
    for (const base of getCloudApiBases()) {
      try {
        const res = await fetch(`${base}/api/lauren/sheet-summary?t=${Date.now()}`);
        if (!res.ok) continue;
        const data = await res.json();
        if (data?.ok) {
          laurenLiveSynced = true;
          lauren.last_run_date = data.last_run_date || lauren.last_run_date;
          lauren.metrics = { ...(lauren.metrics || {}), ...(data.metrics || {}) };
          lauren.recent_jobs = Array.isArray(data.recent_jobs) ? data.recent_jobs : [];
          sceneCtrl.updateJobsCount(lauren.metrics?.jobs_today ?? lauren.recent_jobs.length);
          if (selectedDrawer === 'lauren') renderDrawer();
          if (showFeedback) {
            showToast(`🔄 Synced Lauren with Live Sheet: ${lauren.metrics.jobs_today} roles from ${lauren.last_run_date}!`, 3200);
            playSoftChime(659.25);
          }
          return true;
        }
      } catch {
        // Try next endpoint
      }
    }
    return false;
  } finally {
    laurenSheetSyncInFlight = false;
  }
}

function applyLiveTobyQueueData(data) {
  if (!data || !data.ok) return false;
  const jobs = Array.isArray(data.jobs) ? data.jobs : [];
  const count = typeof data.count === 'number' ? data.count : jobs.length;
  const appliedCount =
    typeof data.applied_count === 'number' ? data.applied_count : (toby.metrics?.submitted_total ?? 0);
  tobyLiveSynced = true;
  toby.queue_preview = jobs;
  toby.metrics = {
    ...(toby.metrics || {}),
    queue_count: count,
    submitted_total: appliedCount,
    total_count: data.total_count ?? count + appliedCount,
  };
  if ((toby.state || 'idle') === 'idle' && Date.now() > tobyLocalStateHoldUntil) {
    toby.thought_bubble =
      count > 0
        ? `${count} unticked role${count === 1 ? '' : 's'} in your Sheet — click me to fill the next one!`
        : 'All caught up! Zero unticked roles left in your Sheet.';
  }
  sceneCtrl.updateTobyQueueCount(count);
  syncTobyThoughtBubble();
  if (selectedDrawer === 'toby') renderDrawer();
  return true;
}

const IS_GITHUB_PAGES = window.location.hostname.endsWith('github.io');

function getCloudApiBases() {
  const list = [];
  if (bridgeBaseUrl) list.push(bridgeBaseUrl);
  if (!IS_GITHUB_PAGES && localBridgeAvailable && bridgeBaseUrl === '') list.push('');
  list.push('https://jobagent-inj9.onrender.com');
  return Array.from(new Set(list));
}

async function syncTobyFromSheet(showFeedback = false) {
  if (tobySheetSyncInFlight) return false;
  tobySheetSyncInFlight = true;
  const bases = getCloudApiBases();
  try {
    for (const base of bases) {
      try {
        const res = await fetch(`${base}/api/toby/queue?t=${Date.now()}`);
        if (!res.ok) continue;
        const data = await res.json();
        if (applyLiveTobyQueueData(data)) {
          if (showFeedback) {
            showToast(`🔄 Synced live Sheet: ${data.count} unticked, ${data.applied_count ?? 0} applied!`, 3200);
            playSoftChime(659.25);
          }
          return true;
        }
      } catch {
        // Try next endpoint
      }
    }
    if (showFeedback) {
      showToast('⚠️ Could not reach cloud Sheet sync right now — retrying shortly.', 3600);
    }
    return false;
  } finally {
    tobySheetSyncInFlight = false;
  }
}

let pendingTobyOpenFallback = null;

function triggerAskToby(jobObj = null) {
  const job = jobObj || (toby.queue_preview || [])[0] || null;
  const label = job ? `${job.company} — ${job.title}` : 'your next role';
  setActiveCam('toby');
  tobyIdleOverride = null;

  if (job && isTobyExtensionInstalled()) {
    toby.state = 'filling';
    tobyLocalStateHoldUntil = Date.now() + 18000;
    toby.thought_bubble = `Opening ${job.company} — attaching your tailored PDFs & filling out the form...`;
    syncTobyThoughtBubble();

    // Wait briefly for extension ACK; if extension was reloaded on an open tab (invalidated context),
    // automatically fall back to window.open so a tab ALWAYS opens!
    if (pendingTobyOpenFallback) clearTimeout(pendingTobyOpenFallback);
    pendingTobyOpenFallback = setTimeout(() => {
      pendingTobyOpenFallback = null;
      if (job?.url) {
        window.open(job.url, '_blank', 'noopener,noreferrer');
        showToast(`🌐 Opened ${job.company}! (Refresh this Loft tab once if you recently reloaded Toby in chrome://extensions.)`, 5500);
      }
    }, 450);

    window.postMessage({ type: 'TOBY_FILL_JOB', job }, '*');
    showToast(`👨‍💻 Toby Extension opened ${job.company} — attaching PDFs & filling fields automatically!`, 5000);
    setTimeout(() => {
      toby.state = 'waiting_user';
      toby.thought_bubble = `Filled ${job.company}! Review the open tab and click Submit.`;
      syncTobyThoughtBubble();
    }, 4500);
    playSoftChime(659.25);
    return;
  }

  toby.state = 'waiting_user';
  tobyLocalStateHoldUntil = Date.now() + 12000;
  toby.thought_bubble = `Opened ${label}! Click "👨‍💻 Toby Autofill" in your bookmarks bar to fill the form.`;
  syncTobyThoughtBubble();
  if (job?.url) {
    window.open(job.url, '_blank', 'noopener,noreferrer');
    showToast(`🌐 Opened ${job.company}! Click "👨‍💻 Toby Autofill" on your bookmarks bar (or install toby-extension for auto-PDFs).`, 6000);
  } else {
    showToast('👆 Load toby-extension in Chrome or drag "👨‍💻 Toby Autofill" to your bookmarks bar!', 5500);
  }
  playSoftChime(659.25);
}

async function skipTobyJob(rowNum, company) {
  const rowInt = Number(rowNum);
  const prevQueue = [...(toby.queue_preview || [])];
  const prevCount = toby.metrics?.queue_count ?? prevQueue.length;

  toby.queue_preview = prevQueue.filter((j) => Number(j.row) !== rowInt);
  toby.metrics = { ...(toby.metrics || {}), queue_count: Math.max(0, prevCount - 1) };
  sceneCtrl.updateTobyQueueCount(toby.metrics.queue_count);
  syncTobyThoughtBubble();
  if (selectedDrawer === 'toby') renderDrawer();

  for (const base of getCloudApiBases()) {
    try {
      const res = await fetch(`${base}/api/toby/skip`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ row: rowInt, company }),
      });
      const data = await res.json();
      if (data.ok) {
        if (Array.isArray(data.jobs)) applyLiveTobyQueueData(data);
        showToast(`⏭️ Skipped ${company} in your Live Sheet!`, 3200);
        playSoftChime(523.25);
        return;
      }
    } catch {
      // Try next endpoint
    }
  }
  toby.queue_preview = prevQueue;
  toby.metrics = { ...(toby.metrics || {}), queue_count: prevCount };
  sceneCtrl.updateTobyQueueCount(prevCount);
  if (selectedDrawer === 'toby') renderDrawer();
  showToast('⚠️ Could not reach cloud tracker — set Status to Skipped in your Sheet!', 4200);
}

async function markTobyApplied(rowNum, company, title, jobUrl) {
  // Optimistic instant UI update while the cloud Sheet write completes
  const rowInt = Number(rowNum);
  const prevQueue = [...(toby.queue_preview || [])];
  const prevCount = toby.metrics?.queue_count ?? prevQueue.length;
  const prevSubmitted = toby.metrics?.submitted_total ?? 0;

  toby.queue_preview = prevQueue.filter((j) => Number(j.row) !== rowInt);
  toby.metrics = {
    ...(toby.metrics || {}),
    queue_count: Math.max(0, prevCount - 1),
    submitted_total: prevSubmitted + 1,
  };
  toby.state = 'celebrating';
  tobyLocalStateHoldUntil = Date.now() + 9000;
  toby.thought_bubble = `Checking off ${company} in your Live Google Sheet...`;
  sceneCtrl.updateTobyQueueCount(toby.metrics.queue_count);
  syncTobyThoughtBubble();
  if (selectedDrawer === 'toby') renderDrawer();

  const bases = Array.from(new Set([bridgeBaseUrl, 'https://jobagent-inj9.onrender.com'].filter((b) => b !== null && b !== undefined)));
  for (const base of bases) {
    try {
      const res = await fetch(`${base}/api/toby/mark-applied`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ row: rowInt, company, title, url: jobUrl }),
      });
      const data = await res.json();
      if (data.ok) {
        if (Array.isArray(data.jobs)) {
          applyLiveTobyQueueData(data);
        } else {
          syncTobyFromSheet(false);
        }
        toby.state = 'celebrating';
        toby.thought_bubble = `Checked off ${company} in your Live Google Sheet!`;
        syncTobyThoughtBubble();
        showToast(`✅ Marked ${company} as Applied in your Live Sheet!`, 4000);
        playSoftChime(783.99);
        setTimeout(() => {
          toby.state = 'idle';
          tobyLocalStateHoldUntil = 0;
          syncTobyFromSheet(false);
        }, 5500);
        return;
      }
    } catch {
      // Try next endpoint
    }
  }
  // Roll back optimistic state if cloud failed
  toby.queue_preview = prevQueue;
  toby.metrics = { ...(toby.metrics || {}), queue_count: prevCount, submitted_total: prevSubmitted };
  toby.state = 'idle';
  tobyLocalStateHoldUntil = 0;
  sceneCtrl.updateTobyQueueCount(prevCount);
  syncTobyThoughtBubble();
  if (selectedDrawer === 'toby') renderDrawer();
  showToast('⚠️ Could not reach cloud tracker right now — tick the checkbox directly in your Google Sheet!', 4500);
}

function formatAtsBadge(raw, tier) {
  if (raw === null || raw === undefined || raw === '') return tier || 'Strong Fit';
  const s = String(raw).trim();
  if (s.endsWith('%')) return `${s} ATS`;
  const n = Number(s);
  if (!Number.isNaN(n) && n > 0) {
    const pct = n <= 1 ? Math.round(n * 100) : Math.round(n);
    return `${pct}% ATS`;
  }
  return s || tier || 'Strong Fit';
}

async function downloadTobyPdf(driveUrl, fallbackName, btn) {
  if (!driveUrl) return;
  const origText = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Downloading...';
  }
  const bases = Array.from(new Set([bridgeBaseUrl, 'https://jobagent-inj9.onrender.com'].filter((b) => b !== null && b !== undefined)));
  try {
    for (const base of bases) {
      try {
        const res = await fetch(`${base}/api/toby/pdf?url=${encodeURIComponent(driveUrl)}&download=1`);
        if (!res.ok) continue;
        const filename = (res.headers.get('X-Filename') || '').trim() || fallbackName || 'Nitin_Vedanand_Document.pdf';
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
        showToast(`⬇ Downloaded ${filename}`, 3200);
        playSoftChime(698.46);
        return;
      } catch {
        // Try next base
      }
    }
    showToast('⚠️ Direct download failed — opening in Google Drive instead.', 3800);
    window.open(driveUrl, '_blank', 'noopener,noreferrer');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }
}

function renderDrawer() {
  const drawer = document.getElementById('drawer');
  if (!selectedDrawer) {
    drawer.style.display = 'none';
    return;
  }
  drawer.style.display = 'flex';

  if (selectedDrawer === 'lauren') {
    const m = lauren.metrics || {};
    const links = lauren.links || {};
    const jobsHtml = (lauren.recent_jobs || [])
      .map((job) => {
        const stretchCls = String(job.tier || '').includes('Stretch') ? 'stretch' : '';
        const atsLabel = formatAtsBadge(job.ats_match_pct, job.tier);
        const slug = (s) => String(s || '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
        const roleSlug = [slug(job.company), slug(job.title).slice(0, 40)].filter(Boolean).join('_');
        const resFallback = `Nitin_Vedanand_Resume_${roleSlug || 'Role'}.pdf`;
        const clFallback = `Nitin_Vedanand_CoverLetter_${roleSlug || 'Role'}.pdf`;
        return `
          <div class="job-item">
            <div class="job-top">
              <span class="job-company">${esc(job.company)}${job.nc_local ? '<span class="nc-badge">📍 NC</span>' : ''}</span>
              <span class="job-badge ${stretchCls}">${esc(job.match_score)}/10 • ${esc(atsLabel)}</span>
            </div>
            <div class="job-title">${esc(job.title)}</div>
            <div class="job-actions">
              <a class="mini-link primary" href="${esc(job.url)}" target="_blank" rel="noreferrer">Apply ↗</a>
              ${job.resume_drive_url ? `<button class="mini-link pdf toby-dl-btn" data-pdf-url="${esc(job.resume_drive_url)}" data-pdf-name="${esc(resFallback)}" style="border:none;cursor:pointer;">⬇ Resume</button>` : ''}
              ${job.cover_letter_drive_url ? `<button class="mini-link pdf toby-dl-btn" data-pdf-url="${esc(job.cover_letter_drive_url)}" data-pdf-name="${esc(clFallback)}" style="border:none;cursor:pointer;">⬇ Cover Letter</button>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    drawer.innerHTML = `
      <div class="drawer-header">
        <div>
          <div class="drawer-title">Lauren ✨</div>
          <div class="drawer-role">${esc(lauren.role)} • ${esc(lauren.schedule)}</div>
        </div>
        <button id="drawer-close" class="close-btn" aria-label="Close">✕</button>
      </div>
      <div class="drawer-body">
        <div class="run-now-banner">
          <div style="font-size:12px;color:#065f46;font-weight:700;line-height:1.3;">
            ${
              localBridgeAvailable
                ? bridgeMode === 'cloud_render'
                  ? '🟢 Live Cloud Loft (Render)<br><span style="font-weight:600;color:#047857;">Click to run Lauren &amp; email digest now</span>'
                  : '🟢 Live Local Bridge Connected<br><span style="font-weight:600;color:#047857;">Click to run &amp; email digest now</span>'
                : '☁️ Static Preview Mode<br><span style="font-weight:600;color:#047857;">Deploy on Render or run start_loft.bat for live runs</span>'
            }
          </div>
          <button id="drawer-run-btn" class="ctrl-btn run-now">${liveRunActive ? '⏳ Working...' : '▶ Run Now'}</button>
        </div>
        <div class="metrics-grid">
          <div class="metric-tile">
            <div class="metric-val">${esc(m.jobs_today ?? 0)}</div>
            <div class="metric-lbl">Fresh 24h US Roles</div>
          </div>
          <div class="metric-tile">
            <div class="metric-val">${esc(m.pdfs_today ?? 0)}</div>
            <div class="metric-lbl">Tailored 1p PDFs</div>
          </div>
          <div class="metric-tile">
            <div class="metric-val">${esc(m.bullseye_count ?? 0)}</div>
            <div class="metric-lbl">Bullseye Fits</div>
          </div>
          <div class="metric-tile">
            <div class="metric-val">${esc(m.avg_ats_pct ?? 0)}%</div>
            <div class="metric-lbl">Avg ATS Match</div>
          </div>
        </div>
        <div class="action-links">
          <a class="action-link sheet" href="${esc(links.tracker_sheet)}" target="_blank" rel="noreferrer">📊 Live Sheet Tracker</a>
          <button id="drawer-lauren-sync-btn" class="action-link drive" style="border:none;cursor:pointer;font:inherit;">🔄 Sync Sheet</button>
        </div>
        <div class="section-heading">
          <span>Latest Batch (${esc(lauren.last_run_date || 'Today')}) ${laurenLiveSynced ? '• 🟢 Live' : ''}</span>
          <span style="font-size:11px;color:#6c6278">${(lauren.recent_jobs || []).length} roles • ${esc(m.total_tracked ?? 0)} total</span>
        </div>
        <div class="job-list">${jobsHtml || '<div class="future-box">No roles loaded yet.</div>'}</div>
      </div>
    `;
  } else if (selectedDrawer === 'toby') {
    const m = toby.metrics || {};
    const queue = toby.queue_preview || [];
    const sheetUrl = toby.links?.tracker_sheet || FALLBACK_TOBY.links.tracker_sheet;
    const queueHtml = queue
      .map((job, idx) => {
        const slug = (s) => String(s || '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
        const roleSlug = [slug(job.company), slug(job.title).slice(0, 40)].filter(Boolean).join('_');
        const resFallback = `Nitin_Vedanand_Resume_${roleSlug || 'Role'}.pdf`;
        const clFallback = `Nitin_Vedanand_CoverLetter_${roleSlug || 'Role'}.pdf`;
        return `
          <div class="job-item">
            <div class="job-top">
              <span class="job-company">${esc(job.company)}</span>
              <span class="job-badge">${esc(job.match_score)}/10 • ${esc(formatAtsBadge(job.ats_match_pct, job.tier))}</span>
            </div>
            <div class="job-title">${esc(job.title)}</div>
            <div class="job-actions">
              <button class="mini-link primary toby-prep-btn" data-qidx="${idx}" style="border:none;cursor:pointer;">👨‍💻 Fill with Toby</button>
              <button class="mini-link toby-done-btn" data-row="${esc(job.row || 0)}" data-company="${esc(job.company)}" data-title="${esc(job.title)}" data-url="${esc(job.url || '')}" style="border:1px solid #cbd5e1;cursor:pointer;background:#ffffff;color:#475569;">Mark Applied</button>
              <button class="mini-link toby-skip-btn" data-row="${esc(job.row || 0)}" data-company="${esc(job.company)}" style="border:1px solid #e2e8f0;cursor:pointer;background:#f8fafc;color:#64748b;" title="Skip this role in your Sheet">Skip</button>
              ${job.resume_url ? `<button class="mini-link pdf toby-dl-btn" data-pdf-url="${esc(job.resume_url)}" data-pdf-name="${esc(resFallback)}" style="border:none;cursor:pointer;">⬇ Resume</button>` : ''}
              ${job.cover_letter_url ? `<button class="mini-link pdf toby-dl-btn" data-pdf-url="${esc(job.cover_letter_url)}" data-pdf-name="${esc(clFallback)}" style="border:none;cursor:pointer;">⬇ Cover Letter</button>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    const extActive = isTobyExtensionInstalled();
    const bookmarkletHref = getTobyBookmarkletHref();
    drawer.innerHTML = `
      <div class="drawer-header">
        <div>
          <div class="drawer-title">Toby 👨‍💻</div>
          <div class="drawer-role">${esc(toby.role)} • Desk #2 • ${extActive ? 'Chrome Extension Active' : 'Works on Any PC'}</div>
        </div>
        <button id="drawer-close" class="close-btn" aria-label="Close">✕</button>
      </div>
      <div class="drawer-body">
        <div class="run-now-banner" style="flex-direction:column;align-items:stretch;gap:8px;">
          ${
            extActive
              ? `<div style="font-size:12px;color:#065f46;font-weight:700;line-height:1.35;">
                  🟢 Toby Chrome Extension Active<br>
                  <span style="font-weight:600;color:#047857;">Click any role below — Toby opens the tab, attaches Resume + Cover Letter PDFs, and fills the form automatically!</span>
                </div>
                <button id="drawer-toby-btn" class="ctrl-btn run-now" style="justify-content:center;">👨‍💻 Fill Top Role Now</button>`
              : `<div style="font-size:12px;color:#065f46;font-weight:700;line-height:1.35;">
                  ⭐ Auto-PDF Extension or 1-Click Bookmarklet<br>
                  <span style="font-weight:600;color:#047857;">Load <code>toby-extension/</code> in Chrome for automatic PDF uploads, or drag this bookmarklet to your bar:</span>
                </div>
                <div style="display:flex;align-items:center;gap:8px;">
                  <a id="toby-bookmarklet-link" class="ctrl-btn run-now" href="${esc(bookmarkletHref)}" draggable="true" style="text-decoration:none;flex:1;justify-content:center;" title="Drag me onto your Chrome Bookmarks Bar!">👨‍💻 Toby Autofill</a>
                  <button id="drawer-toby-btn" class="ctrl-btn" style="background:#ffffff;border:1px solid #6ee7b7;color:#065f46;">Next Role ↗</button>
                </div>`
          }
        </div>
        <div class="metrics-grid">
          <div class="metric-tile">
            <div class="metric-val">${esc(m.queue_count ?? queue.length)}</div>
            <div class="metric-lbl">Unticked in Sheet</div>
          </div>
          <div class="metric-tile">
            <div class="metric-val">${esc(m.submitted_total ?? 0)}</div>
            <div class="metric-lbl">Submitted Total</div>
          </div>
        </div>
        <div class="action-links">
          <a class="action-link sheet" href="${esc(sheetUrl)}" target="_blank" rel="noreferrer">📊 Live Sheet Tracker</a>
          <button id="drawer-toby-sync-btn" class="action-link drive" style="border:none;cursor:pointer;font:inherit;">🔄 Sync Sheet</button>
        </div>
        <div class="section-heading">
          <span>Ready-to-Apply Queue ${tobyLiveSynced ? '• 🟢 Live' : ''}</span>
          <span style="font-size:11px;color:#6c6278">${queue.length} shown</span>
        </div>
        <div class="job-list">${queueHtml || '<div class="future-box">No unticked roles in queue yet!</div>'}</div>
      </div>
    `;
  } else {
    const title = 'Desk #3 — Open Seat 🪴';
    drawer.innerHTML = `
      <div class="drawer-header">
        <div>
          <div class="drawer-title">${title}</div>
          <div class="drawer-role">Ready for your next Antigravity Agent</div>
        </div>
        <button id="drawer-close" class="close-btn" aria-label="Close">✕</button>
      </div>
      <div class="drawer-body">
        <div class="future-box">
          <strong>This desk is reserved for your next teammate!</strong><br><br>
          Great next agents for Nitin's Cozy Loft:<br>
          • <strong>Interview Prep Coach</strong> (researches companies where your Sheet moves to <em>Interview</em>)<br>
          • <strong>Portfolio &amp; Content Agent</strong> (drafts LinkedIn posts from your NC State MEM case studies)<br>
          • <strong>Inbox &amp; Calendar Chief of Staff</strong> (daily 8 AM briefing &amp; follow-up nudges)<br><br>
          When we add Agent #2 or #3, it simply emits its state into <code>office/state/agents.json</code> and automatically moves into this desk!
        </div>
      </div>
    `;
  }

  document.getElementById('drawer-close')?.addEventListener('click', () => {
    selectedDrawer = null;
    renderDrawer();
  });
  document.getElementById('drawer-run-btn')?.addEventListener('click', () => {
    triggerRunLaurenNow();
  });
  document.getElementById('drawer-lauren-sync-btn')?.addEventListener('click', () => {
    syncLaurenFromSheet(true);
  });
  document.getElementById('toby-bookmarklet-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    showToast('👆 Drag "👨‍💻 Toby Autofill" up to your Chrome Bookmarks Bar (Ctrl+Shift+B to show bar)!', 4800);
    playSoftChime(587.33);
  });
  document.getElementById('drawer-toby-btn')?.addEventListener('click', () => {
    const first = (toby.queue_preview || [])[0];
    triggerAskToby(first || null);
  });
  document.getElementById('drawer-toby-sync-btn')?.addEventListener('click', () => {
    syncTobyFromSheet(true);
  });
  drawer.querySelectorAll('.toby-prep-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.qidx);
      const job = (toby.queue_preview || [])[idx] || null;
      triggerAskToby(job);
    });
  });
  drawer.querySelectorAll('.toby-done-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      markTobyApplied(btn.dataset.row || 0, btn.dataset.company || '', btn.dataset.title || '', btn.dataset.url || '');
    });
  });
  drawer.querySelectorAll('.toby-skip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      skipTobyJob(btn.dataset.row || 0, btn.dataset.company || '');
    });
  });
  drawer.querySelectorAll('.toby-dl-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      downloadTobyPdf(btn.dataset.pdfUrl || '', btn.dataset.pdfName || '', btn);
    });
  });
}

function setActiveCam(preset) {
  document.querySelectorAll('[data-cam]').forEach((b) => {
    b.classList.toggle('active', b.dataset.cam === preset);
  });
  sceneCtrl.setCameraPreset(preset);
}

// Mount Three.js scene
const thoughtAnchor = document.getElementById('thought-anchor');
const tobyThoughtAnchor = document.getElementById('toby-thought-anchor');
const sceneCtrl = createCozyOfficeScene({
  container: document.getElementById('canvas-mount'),
  initialJobsCount: lauren.metrics.jobs_today,
  initialTobyQueueCount: toby.metrics.queue_count,
  onSelectObject(id, info) {
    if (id === 'mochi') {
      showMochiToast();
      playSoftChime(698.46);
    } else if (id === 'lauren') {
      selectedDrawer = 'lauren';
      setActiveCam('lauren');
      renderDrawer();
      syncLaurenFromSheet(false);
      playSoftChime(587.33);
    } else if (id === 'toby') {
      selectedDrawer = 'toby';
      setActiveCam('toby');
      renderDrawer();
      syncTobyFromSheet(false);
      playSoftChime(622.25);
    } else if (id === 'mail') {
      sceneCtrl.setCameraPreset('mail');
      selectedDrawer = 'lauren';
      renderDrawer();
      playSoftChime(659.25);
    } else if (id === 'vinyl') {
      toggleLofiMusic();
    } else if (id === 'tree') {
      const mode = info?.mode || 'twinkle';
      showToast(`🎄 Tree lights switched to ${mode} mode!`, 2300);
      playSoftChime(880);
    } else if (id === 'slot-3') {
      selectedDrawer = id;
      renderDrawer();
      playSoftChime(523.25);
    }
  },
  onIdleActivity(info) {
    idleActivityOverride = info;
    if (getEffectiveLaurenState() === 'idle') {
      syncThoughtBubble();
    }
  },
  onTobyIdleActivity(info) {
    tobyIdleOverride = info;
    if ((toby.state || 'idle') === 'idle') {
      syncTobyThoughtBubble();
    }
  },
  onBubbleProject({ x, y, visible }) {
    thoughtAnchor.style.left = `${x}px`;
    thoughtAnchor.style.top = `${y - 14}px`;
    thoughtAnchor.style.opacity = visible ? '1' : '0';
  },
  onTobyBubbleProject({ x, y, visible }) {
    if (!tobyThoughtAnchor) return;
    tobyThoughtAnchor.style.left = `${x}px`;
    tobyThoughtAnchor.style.top = `${y - 14}px`;
    tobyThoughtAnchor.style.opacity = visible ? '1' : '0';
  },
});

// Wire HUD controls
thoughtAnchor.addEventListener('click', () => {
  selectedDrawer = 'lauren';
  setActiveCam('lauren');
  renderDrawer();
  syncLaurenFromSheet(false);
  playSoftChime(587.33);
});
tobyThoughtAnchor?.addEventListener('click', () => {
  selectedDrawer = 'toby';
  setActiveCam('toby');
  renderDrawer();
  syncTobyFromSheet(false);
  playSoftChime(622.25);
});

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.data?.type === 'TOBY_FILL_JOB_ACK') {
    if (pendingTobyOpenFallback) {
      clearTimeout(pendingTobyOpenFallback);
      pendingTobyOpenFallback = null;
    }
    if (!event.data.ok && event.data.job?.url) {
      window.open(event.data.job.url, '_blank', 'noopener,noreferrer');
      showToast(`🌐 Opened ${event.data.job.company || 'role'}! Refresh this Loft tab once to reconnect Toby Extension.`, 5500);
    }
  }
  if (event.data?.type === 'TOBY_SHEET_UPDATED') {
    if (event.data?.payload && Array.isArray(event.data.payload.jobs)) {
      applyLiveTobyQueueData(event.data.payload);
    } else {
      syncTobyFromSheet(false);
    }
  }
});

window.addEventListener('toby-extension-ready', () => {
  if (selectedDrawer === 'toby') renderDrawer();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    syncTobyFromSheet(false);
    syncLaurenFromSheet(false);
  }
});
window.addEventListener('focus', () => {
  syncTobyFromSheet(false);
  syncLaurenFromSheet(false);
});

document.querySelectorAll('[data-mood]').forEach((btn) => {
  btn.addEventListener('click', () => {
    applyMood(btn.dataset.mood, true);
  });
});

document.querySelectorAll('[data-cam]').forEach((btn) => {
  btn.addEventListener('click', () => {
    setActiveCam(btn.dataset.cam);
    playSoftChime(523.25);
  });
});

document.getElementById('pet-mochi-btn').addEventListener('click', () => {
  sceneCtrl.triggerPetMochi();
  setActiveCam('lounge');
  showMochiToast();
  playSoftChime(740);
});

document.getElementById('lofi-btn')?.addEventListener('click', () => {
  toggleLofiMusic();
});

document.getElementById('sound-btn').addEventListener('click', (e) => {
  soundOn = !soundOn;
  e.currentTarget.textContent = soundOn ? '🔊' : '🔇';
});

document.getElementById('inspect-btn').addEventListener('click', () => {
  selectedDrawer = selectedDrawer === 'lauren' ? null : 'lauren';
  if (selectedDrawer === 'lauren') setActiveCam('lauren');
  renderDrawer();
  playSoftChime(587.33);
});

document.getElementById('run-lauren-btn').addEventListener('click', () => {
  triggerRunLaurenNow();
});

async function checkLocalBridge() {
  // On GitHub Pages, go straight to Render cloud (skip 404 self-check & blocked localhost probes on work networks)
  const candidates = IS_GITHUB_PAGES
    ? ['https://jobagent-inj9.onrender.com']
    : ['.', 'https://jobagent-inj9.onrender.com', 'http://localhost:5173', 'http://127.0.0.1:5173'];
  for (const base of candidates) {
    try {
      const res = await fetch(`${base}/api/health?t=${Date.now()}`);
      if (!res.ok) continue;
      const info = await res.json();
      if (info?.mode === 'live_local' || info?.mode === 'cloud_render') {
        localBridgeAvailable = true;
        bridgeMode = info.mode;
        bridgeBaseUrl = base === '.' ? '' : base;
        const st = info.lauren || {};
        liveRunActive = Boolean(st.running);
        updateRunButtonUI(liveRunActive, st.elapsed_sec || 0);
        if (selectedDrawer === 'lauren') renderDrawer();
        return;
      }
    } catch {
      // Try next candidate
    }
  }
  localBridgeAvailable = false;
  bridgeMode = 'static';
  bridgeBaseUrl = '';
  updateRunButtonUI(false);
}

// Load & poll live telemetry JSON
async function pollTelemetry() {
  try {
    if (localBridgeAvailable) {
      const sRes = await fetch(`${bridgeBaseUrl}/api/lauren/status?t=${Date.now()}`);
      if (sRes.ok) {
        const st = await sRes.json();
        const wasRunning = liveRunActive;
        liveRunActive = Boolean(st.running);
        if (liveRunActive && demoState) {
          demoState = null;
          idleActivityOverride = null;
        }
        updateRunButtonUI(liveRunActive, st.elapsed_sec || 0);
        if (wasRunning && !liveRunActive) {
          if (st.last_exit_code === 0) {
            celebrateHoldUntil = Date.now() + 18000;
            showToast('🎉 Lauren finished! Check your inbox & Live Sheet Tracker.', 6000);
            playSoftChime(783.99);
            syncTobyFromSheet(false);
            syncLaurenFromSheet(false);
          } else if (st.last_error) {
            showToast(`⚠️ Lauren hit a snag: ${st.last_error}`, 7000);
          }
        }
      }
    }
    const stateUrl = localBridgeAvailable ? `${bridgeBaseUrl}/state/agents.json?t=${Date.now()}` : `./state/agents.json?t=${Date.now()}`;
    const res = await fetch(stateUrl);
    if (!res.ok) return;
    const data = await res.json();
    if (data?.agents?.lauren) {
      const incoming = data.agents.lauren;
      if (laurenLiveSynced) {
        // Keep live Sheet metrics & recent_jobs while still syncing live working animation & thought bubble
        lauren = {
          ...incoming,
          last_run_date: lauren.last_run_date,
          metrics: lauren.metrics,
          recent_jobs: lauren.recent_jobs,
        };
      } else {
        lauren = incoming;
      }
      sceneCtrl.updateJobsCount(lauren.metrics?.jobs_today ?? 15);
      syncThoughtBubble();
      if (selectedDrawer === 'lauren') renderDrawer();
    }
    if (data?.agents?.toby && !tobyLiveSynced && Date.now() > tobyLocalStateHoldUntil) {
      toby = data.agents.toby;
      if (toby.state && toby.state !== 'idle') tobyIdleOverride = null;
      sceneCtrl.updateTobyQueueCount(toby.metrics?.queue_count ?? (toby.queue_preview?.length || 0));
      syncTobyThoughtBubble();
      if (selectedDrawer === 'toby') renderDrawer();
    }
  } catch {
    // Fallback already active
  }
}

applyMood(getAutoEasternMood(), false);
updateCountdown();
setInterval(updateCountdown, 1000);
syncThoughtBubble();
syncTobyThoughtBubble();
// Fire live Sheet syncs immediately in parallel for both Toby and Lauren
syncTobyFromSheet(false);
syncLaurenFromSheet(false);
checkLocalBridge().then(() => {
  pollTelemetry();
  syncTobyFromSheet(false);
  syncLaurenFromSheet(false);
});
setInterval(pollTelemetry, 2500);
setInterval(() => syncTobyFromSheet(false), 15000);
setInterval(() => syncLaurenFromSheet(false), 30000);
