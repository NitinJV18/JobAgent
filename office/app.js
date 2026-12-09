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
  thought_bubble: 'Syncing with your live Google Sheet...',
  schedule: 'Daily at 9:07 AM ET',
  last_run_date: '',
  dates: [],
  metrics: {
    jobs_today: null,
    pdfs_today: null,
    bullseye_count: null,
    avg_ats_pct: null,
    total_tracked: null,
  },
  links: {
    tracker_sheet: 'https://docs.google.com/spreadsheets/d/1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg/edit',
    drive_folder: 'https://drive.google.com/drive/folders/1dF63tiZM_5i9aRZdKAGVLp-Z9isWFD3q',
  },
  recent_jobs: [],
  all_jobs: [],
};

const FALLBACK_TOBY = {
  id: 'toby',
  name: 'Toby',
  role: 'AI Application Copilot',
  state: 'idle',
  thought_bubble: 'Syncing live queue from your Google Sheet...',
  schedule: 'On-Demand AI Copilot',
  current_job: '',
  metrics: {
    queue_count: null,
    submitted_total: null,
    skipped_count: null,
    total_count: null,
  },
  links: {
    tracker_sheet: 'https://docs.google.com/spreadsheets/d/1pS5CTUamZGqecYftqtcIKLPTjB28dezVFGYNpk5Clfg/edit',
  },
  queue_preview: [],
  applied_jobs: [],
  skipped_jobs: [],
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

let loftLiveSynced = false;
let loftSyncInFlight = false;
let lastSheetSyncLabel = '';
let tobyLocalStateHoldUntil = 0;

// Drawer filter/tab UI state (preserved across live background refreshes!)
let laurenTab = 'latest'; // 'latest' | 'all'
let laurenSearch = '';
let tobyTab = 'to_apply'; // 'to_apply' | 'applied' | 'skipped'
let tobyCategory = 'faith'; // 'faith' | 'nc' | 'other'
let tobySearch = '';
let tobySort = 'fit'; // 'fit' | 'newest' | 'ats'

const IS_GITHUB_PAGES = window.location.hostname.endsWith('github.io');

function getCloudApiBases() {
  const list = [];
  if (bridgeBaseUrl) list.push(bridgeBaseUrl);
  if (!IS_GITHUB_PAGES && localBridgeAvailable && bridgeBaseUrl === '') list.push('');
  list.push('https://jobagent-inj9.onrender.com');
  return Array.from(new Set(list));
}

function updateHudLiveBadges() {
  const pill = document.getElementById('hud-sheet-pill');
  const tobyBtn = document.getElementById('inspect-toby-btn');
  const qCount = toby.metrics?.queue_count;
  const appCount = toby.metrics?.submitted_total;
  if (pill) {
    if (loftLiveSynced && qCount !== null && qCount !== undefined) {
      pill.textContent = `🟢 ${qCount} To Apply • ${appCount ?? 0} Applied`;
    } else {
      pill.textContent = '⏳ Syncing Live Sheet...';
    }
  }
  if (tobyBtn) {
    tobyBtn.textContent = loftLiveSynced && qCount !== null && qCount !== undefined ? `👨‍💻 Toby (${qCount})` : '👨‍💻 Toby';
  }
}

function applyUnifiedLoftSnapshot(snap) {
  if (!snap || !snap.ok) return false;
  loftLiveSynced = true;
  lastSheetSyncLabel = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  if (snap.lauren) {
    const l = snap.lauren;
    lauren.last_run_date = l.last_run_date || lauren.last_run_date;
    lauren.dates = Array.isArray(l.dates) ? l.dates : [];
    lauren.metrics = { ...(lauren.metrics || {}), ...(l.metrics || {}) };
    lauren.recent_jobs = Array.isArray(l.recent_jobs) ? l.recent_jobs : [];
    lauren.all_jobs = Array.isArray(l.all_jobs) ? l.all_jobs : lauren.recent_jobs;
    if (!liveRunActive && (lauren.state || 'idle') === 'idle') {
      lauren.thought_bubble = `${lauren.metrics.jobs_today ?? 0} roles from ${lauren.last_run_date || 'latest run'} (${lauren.metrics.total_tracked ?? 0} tracked in Sheet).`;
    }
    sceneCtrl.updateJobsCount(lauren.metrics?.jobs_today ?? lauren.recent_jobs.length);
  }

  if (snap.toby) {
    const t = snap.toby;
    const jobs = Array.isArray(t.jobs) ? t.jobs : [];
    const count = typeof t.count === 'number' ? t.count : jobs.length;
    const appliedCount = typeof t.applied_count === 'number' ? t.applied_count : 0;
    const skippedCount = typeof t.skipped_count === 'number' ? t.skipped_count : 0;
    const totalCount = typeof t.total_count === 'number' ? t.total_count : count + appliedCount + skippedCount;

    toby.queue_preview = jobs;
    toby.applied_jobs = Array.isArray(t.applied_jobs) ? t.applied_jobs : [];
    toby.skipped_jobs = Array.isArray(t.skipped_jobs) ? t.skipped_jobs : [];
    toby.metrics = {
      ...(toby.metrics || {}),
      queue_count: count,
      submitted_total: appliedCount,
      skipped_count: skippedCount,
      total_count: totalCount,
    };
    if ((toby.state || 'idle') === 'idle' && Date.now() > tobyLocalStateHoldUntil) {
      toby.thought_bubble =
        count > 0
          ? `${count} unticked role${count === 1 ? '' : 's'} ready in your Sheet — click me to AI-fill!`
          : 'All caught up! Zero unticked roles left in your Sheet.';
    }
    sceneCtrl.updateTobyQueueCount(count);
  }

  if (snap.run_status) {
    const wasRunning = liveRunActive;
    liveRunActive = Boolean(snap.run_status.running);
    updateRunButtonUI(liveRunActive, snap.run_status.elapsed_sec || 0);
    if (wasRunning && !liveRunActive && snap.run_status.last_exit_code === 0) {
      celebrateHoldUntil = Date.now() + 18000;
      showToast('🎉 Lauren finished! Sheet & inbox updated.', 6000);
      playSoftChime(783.99);
    }
  }

  updateHudLiveBadges();
  syncThoughtBubble();
  syncTobyThoughtBubble();
  // Avoid clobbering active typing inside search inputs
  const activeEl = document.activeElement;
  const typingInDrawer = activeEl && activeEl.classList?.contains('drawer-search');
  if (selectedDrawer && !typingInDrawer) renderDrawer();
  return true;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function syncLoftFromSheet(force = false, showFeedback = false) {
  if (loftSyncInFlight && !force) return false;
  loftSyncInFlight = true;
  try {
    const q = force ? `refresh=1&t=${Date.now()}` : `t=${Date.now()}`;
    for (const base of getCloudApiBases()) {
      try {
        const res = await fetchWithTimeout(`${base}/api/loft/sync?${q}`, {}, 15000);
        if (!res.ok) continue;
        const data = await res.json();
        if (applyUnifiedLoftSnapshot(data)) {
          localBridgeAvailable = true;
          if (base) bridgeBaseUrl = base;
          bridgeMode = base.includes('onrender.com') || IS_GITHUB_PAGES ? 'cloud_render' : 'live_local';
          if (showFeedback) {
            const c = data.toby?.count ?? 0;
            const a = data.toby?.applied_count ?? 0;
            showToast(`🔄 Synced Live Sheet: ${c} To Apply, ${a} Applied (${data.lauren?.metrics?.total_tracked ?? 0} total)!`, 3400);
            playSoftChime(659.25);
          }
          return true;
        }
      } catch {
        // Try next base
      }
    }
    if (showFeedback) {
      showToast('☁️ Cloud server is waking up (~25s on Render free tier) — retrying automatically...', 4200);
    }
    return false;
  } finally {
    loftSyncInFlight = false;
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
    toby.thought_bubble = `Opening ${job.company} — attaching tailored PDFs & running AI form fill...`;
    syncTobyThoughtBubble();

    if (pendingTobyOpenFallback) clearTimeout(pendingTobyOpenFallback);
    pendingTobyOpenFallback = setTimeout(() => {
      pendingTobyOpenFallback = null;
      if (job?.url) {
        window.open(job.url, '_blank', 'noopener,noreferrer');
        showToast(`🌐 Opened ${job.company}! (Refresh this Loft tab once if you recently reloaded Toby in chrome://extensions.)`, 5500);
      }
    }, 450);

    window.postMessage({ type: 'TOBY_FILL_JOB', job }, '*');
    showToast(`🧠 Toby Extension opened ${job.company} — attaching PDFs & AI-filling fields!`, 5000);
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
  toby.thought_bubble = `Opened ${label}! Click "👨‍💻 Toby Autofill" or install toby-extension for AI fill + auto-PDFs.`;
  syncTobyThoughtBubble();
  if (job?.url) {
    window.open(job.url, '_blank', 'noopener,noreferrer');
    showToast(`🌐 Opened ${job.company}! Use Toby Extension (or bookmarklet) to fill the form.`, 5500);
  } else {
    showToast('👆 No unticked roles left in your Sheet!', 4000);
  }
  playSoftChime(659.25);
}

async function mutateTobyRow(endpoint, bodyObj, successMsg, optimisticBucket) {
  const rowInt = Number(bodyObj.row);
  // Optimistic instant move between buckets
  const snapBackup = {
    q: [...(toby.queue_preview || [])],
    a: [...(toby.applied_jobs || [])],
    s: [...(toby.skipped_jobs || [])],
    m: { ...(toby.metrics || {}) },
  };
  const targetJob =
    snapBackup.q.find((j) => Number(j.row) === rowInt) ||
    snapBackup.a.find((j) => Number(j.row) === rowInt) ||
    snapBackup.s.find((j) => Number(j.row) === rowInt);

  if (targetJob) {
    toby.queue_preview = snapBackup.q.filter((j) => Number(j.row) !== rowInt);
    toby.applied_jobs = snapBackup.a.filter((j) => Number(j.row) !== rowInt);
    toby.skipped_jobs = snapBackup.s.filter((j) => Number(j.row) !== rowInt);
    const updated = { ...targetJob, bucket: optimisticBucket, status: optimisticBucket === 'applied' ? 'Applied' : optimisticBucket === 'skipped' ? 'Skipped' : 'To Apply' };
    if (optimisticBucket === 'to_apply') toby.queue_preview.unshift(updated);
    if (optimisticBucket === 'applied') toby.applied_jobs.unshift(updated);
    if (optimisticBucket === 'skipped') toby.skipped_jobs.unshift(updated);
    toby.metrics = {
      ...(toby.metrics || {}),
      queue_count: toby.queue_preview.length,
      submitted_total: toby.applied_jobs.length,
      skipped_count: toby.skipped_jobs.length,
    };
    sceneCtrl.updateTobyQueueCount(toby.metrics.queue_count);
    updateHudLiveBadges();
    if (selectedDrawer) renderDrawer();
  }

  for (const base of getCloudApiBases()) {
    try {
      const res = await fetch(`${base}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyObj),
      });
      const data = await res.json();
      if (data.ok) {
        if (data.snapshot) applyUnifiedLoftSnapshot(data.snapshot);
        else syncLoftFromSheet(true, false);
        showToast(successMsg, 3600);
        playSoftChime(optimisticBucket === 'applied' ? 783.99 : 587.33);
        return true;
      }
    } catch {
      // Try next base
    }
  }
  // Roll back on failure
  toby.queue_preview = snapBackup.q;
  toby.applied_jobs = snapBackup.a;
  toby.skipped_jobs = snapBackup.s;
  toby.metrics = snapBackup.m;
  sceneCtrl.updateTobyQueueCount(toby.metrics.queue_count ?? 0);
  updateHudLiveBadges();
  if (selectedDrawer) renderDrawer();
  showToast('⚠️ Could not reach cloud Sheet tracker — please retry in a moment.', 4200);
  return false;
}

function markTobyApplied(rowNum, company, title, jobUrl) {
  toby.state = 'celebrating';
  tobyLocalStateHoldUntil = Date.now() + 7000;
  toby.thought_bubble = `Checked off ${company} in your Live Sheet!`;
  syncTobyThoughtBubble();
  mutateTobyRow('/api/toby/mark-applied', { row: Number(rowNum), company, title, url: jobUrl }, `✅ Marked ${company} as Applied in your Live Sheet!`, 'applied');
  setTimeout(() => {
    toby.state = 'idle';
    tobyLocalStateHoldUntil = 0;
    syncTobyThoughtBubble();
  }, 5500);
}

function skipTobyJob(rowNum, company) {
  mutateTobyRow('/api/toby/skip', { row: Number(rowNum), company }, `⏭️ Skipped ${company} in your Live Sheet!`, 'skipped');
}

function restoreTobyJob(rowNum, company) {
  mutateTobyRow('/api/toby/restore', { row: Number(rowNum), company }, `↩️ Restored ${company} to your To Apply queue!`, 'to_apply');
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
    drawer.className = 'drawer';
    return;
  }
  drawer.style.display = 'flex';
  drawer.className = `drawer ${selectedDrawer === 'toby' ? 'theme-toby' : selectedDrawer === 'lauren' ? 'theme-lauren' : ''}`;

  const shortDocStem = (company, title) => {
    const cleanComp = String(company || 'Company')
      .split('/')[0]
      .replace(/\b(inc\.?|corp\.?|corporation|llc|ltd\.?|limited|co\.?|company|careers|usa|foundation)\b/gi, ' ')
      .replace(/[^A-Za-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .reduce((acc, w) => {
        const tok = /[A-Z]/.test(w.slice(1)) ? w : w.charAt(0).toUpperCase() + w.slice(1);
        if (!acc) return tok.slice(0, 18);
        return acc.length + tok.length <= 18 ? acc + tok : acc;
      }, '') || 'Company';
    const t = String(title || '');
    let shortRole = 'Role';
    if (/\b(associate\s+product\s+manager|apm)\b/i.test(t)) shortRole = 'APM';
    else if (/\bai\s+product\s+manager\b/i.test(t)) shortRole = 'AI_PM';
    else if (/\btechnical\s+product\s+manager\b/i.test(t)) shortRole = 'Tech_PM';
    else if (/\bproduct\s+operations\b/i.test(t)) shortRole = 'ProductOps';
    else if (/\bproduct\s+manager\b/i.test(t)) shortRole = 'PM';
    else if (/\btechnical\s+program\s+manager\b|\btpm\b/i.test(t)) shortRole = 'TPM';
    else if (/\bbusiness\s+operations\b|\bbizops\b/i.test(t)) shortRole = 'BizOps';
    else if (/\bstrategy\s*(&|and)\s*operations\b/i.test(t)) shortRole = 'StratOps';
    else if (/\bproject\s+manager\b/i.test(t)) shortRole = 'ProjMgr';
    else if (/\bprogram\s+manager\b/i.test(t)) shortRole = 'ProgMgr';
    else if (/\boperations\s+manager\b/i.test(t)) shortRole = 'OpsMgr';
    else if (/\bsupply\s+chain\b/i.test(t)) shortRole = 'SupplyChain';
    else {
      shortRole = t.replace(/\([^)]*\)/g, ' ').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).slice(0, 2).join('') || 'Role';
      shortRole = shortRole.slice(0, 14);
    }
    return `${cleanComp}_${shortRole}`;
  };
  const pdfFallbacks = (job) => {
    const stem = shortDocStem(job.company, job.title);
    return {
      res: `Nitin_Vedanand_${stem}_Resume.pdf`,
      cl: `Nitin_Vedanand_${stem}_CoverLetter.pdf`,
    };
  };

  const syncPillHtml = loftLiveSynced
    ? `<span class="sync-pill">🟢 Synced ${esc(lastSheetSyncLabel || 'Live')}</span>`
    : `<span class="sync-pill syncing">⏳ Syncing Sheet...</span>`;

  const totalTracked = toby.metrics?.total_count ?? lauren.metrics?.total_tracked ?? 0;
  const appliedCnt = toby.metrics?.submitted_total ?? 0;
  const toApplyCnt = toby.metrics?.queue_count ?? 0;
  const skippedCnt = toby.metrics?.skipped_count ?? 0;
  const pctApplied = totalTracked > 0 ? Math.round((appliedCnt / totalTracked) * 100) : 0;
  const pctToApply = totalTracked > 0 ? Math.round((toApplyCnt / totalTracked) * 100) : 0;
  const pctSkipped = totalTracked > 0 ? Math.max(0, 100 - pctApplied - pctToApply) : 0;

  if (selectedDrawer === 'lauren') {
    const m = lauren.metrics || {};
    const links = lauren.links || {};
    const sourceList = laurenTab === 'all' ? (lauren.all_jobs || lauren.recent_jobs || []) : (lauren.recent_jobs || []);
    const q = laurenSearch.trim().toLowerCase();
    const filtered = q
      ? sourceList.filter((j) =>
          `${j.company} ${j.title} ${j.location} ${j.track} ${j.status}`.toLowerCase().includes(q),
        )
      : sourceList;

    const jobsHtml = !loftLiveSynced
      ? '<div class="future-box">⏳ Pulling your latest jobs directly from Google Sheets...</div>'
      : filtered
          .map((job) => {
            const stretchCls = String(job.tier || '').includes('Stretch') ? 'stretch' : '';
            const atsLabel = formatAtsBadge(job.ats_match_pct, job.tier);
            const fb = pdfFallbacks(job);
            const bucket = job.bucket || 'to_apply';
            const rawStatus = String(job.status || '').trim();
            const isRejected = rawStatus.toLowerCase() === 'rejected';
            const isInterview = rawStatus.toLowerCase() === 'interview';
            const isOffer = rawStatus.toLowerCase() === 'offer';
            const chipCls = isRejected ? 'rejected' : isInterview ? 'interview' : isOffer ? 'offer' : bucket;
            const statusText = isRejected
              ? '✕ Rejected'
              : isInterview
                ? '🎯 Interview'
                : isOffer
                  ? '🎉 Offer'
                  : bucket === 'applied'
                    ? '✓ Applied'
                    : bucket === 'skipped'
                      ? '⏭ Skipped'
                      : 'To Apply';
            return `
              <div class="job-item${isRejected ? ' is-rejected' : ''}">
                <div class="job-top">
                  <span class="job-company">${esc(job.company)}${job.is_christian_org ? '<span class="faith-badge">✝️ Faith</span>' : ''}${job.nc_local ? '<span class="nc-badge">📍 NC</span>' : ''}</span>
                  <span class="job-badge ${stretchCls}">${esc(job.match_score)}/10 • ${esc(atsLabel)}</span>
                </div>
                <div class="job-title">${esc(job.title)}</div>
                <div class="job-meta-row">
                  <span class="status-chip ${esc(chipCls)}">${esc(statusText)}</span>
                  ${job.date_found ? `<span>📅 ${esc(job.date_found)}</span>` : ''}
                  ${job.location ? `<span>• ${esc(String(job.location).slice(0, 38))}</span>` : ''}
                </div>
                <div class="job-actions">
                  <button class="mini-link primary lauren-toby-btn" data-row="${esc(job.row || 0)}">🧠 Fill with Toby</button>
                  <a class="mini-link" href="${esc(job.url)}" target="_blank" rel="noreferrer">Open ↗</a>
                  ${job.resume_drive_url ? `<button class="mini-link pdf toby-dl-btn" data-pdf-url="${esc(job.resume_drive_url)}" data-pdf-name="${esc(fb.res)}">⬇ Resume</button>` : ''}
                  ${job.cover_letter_drive_url ? `<button class="mini-link pdf toby-dl-btn" data-pdf-url="${esc(job.cover_letter_drive_url)}" data-pdf-name="${esc(fb.cl)}">⬇ Cover Letter</button>` : ''}
                </div>
              </div>
            `;
          })
          .join('');

    drawer.innerHTML = `
      <div class="drawer-header">
        <div class="drawer-agent-row">
          <div class="drawer-avatar">👩‍💻</div>
          <div>
            <div class="drawer-title">Lauren <span style="font-size:13px;">✨</span></div>
            <div class="drawer-role">${esc(lauren.role)} • 9:07 AM ET</div>
            <div style="margin-top:4px;">${syncPillHtml}</div>
          </div>
        </div>
        <div class="drawer-header-actions">
          <button id="drawer-sync-btn" class="close-btn" title="Force refresh from Google Sheet">🔄</button>
          <button id="drawer-close" class="close-btn" aria-label="Close">✕</button>
        </div>
      </div>
      <div class="drawer-body">
        <div class="run-now-banner">
          <div style="font-size:12px;color:#065f46;font-weight:700;line-height:1.35;">
            <span class="banner-title">${liveRunActive ? '🔥 Lauren is hunting live right now!' : '🟢 Render Cloud Ready'}</span><br>
            <span class="banner-sub" style="font-weight:600;color:#047857;">Scans 24h US + NC roles, tailors 1p PDFs, updates Sheet &amp; emails digest</span>
          </div>
          <button id="drawer-run-btn" class="ctrl-btn run-now">${liveRunActive ? '⏳ Working...' : '▶ Run Now'}</button>
        </div>

        <div class="metrics-grid cols-4">
          <div class="metric-tile accent-rose">
            <div class="metric-val">${m.jobs_today ?? '—'}</div>
            <div class="metric-lbl">Latest Batch</div>
          </div>
          <div class="metric-tile accent-sky">
            <div class="metric-val">${m.pdfs_today ?? '—'}</div>
            <div class="metric-lbl">1p PDFs</div>
          </div>
          <div class="metric-tile accent-emerald">
            <div class="metric-val">${m.bullseye_count ?? '—'}</div>
            <div class="metric-lbl">Bullseye</div>
          </div>
          <div class="metric-tile">
            <div class="metric-val">${m.avg_ats_pct !== null && m.avg_ats_pct !== undefined ? `${m.avg_ats_pct}%` : '—'}</div>
            <div class="metric-lbl">Avg ATS</div>
          </div>
        </div>

        <div class="pipeline-bar-wrap">
          <div class="pipeline-bar-meta">
            <span>Sheet Pipeline (${totalTracked} tracked)</span>
            <span>${appliedCnt} applied • ${toApplyCnt} to apply • ${skippedCnt} skipped</span>
          </div>
          <div class="pipeline-bar">
            <div class="pipeline-seg applied" style="width:${pctApplied}%"></div>
            <div class="pipeline-seg to-apply" style="width:${pctToApply}%"></div>
            <div class="pipeline-seg skipped" style="width:${pctSkipped}%"></div>
          </div>
        </div>

        <div class="action-links">
          <a class="action-link sheet" href="${esc(links.tracker_sheet)}" target="_blank" rel="noreferrer">📊 Open Live Sheet</a>
          <button id="switch-to-toby-btn" class="action-link drive" style="border:none;cursor:pointer;font:inherit;">👨‍💻 Open Toby (${toApplyCnt})</button>
        </div>

        <div class="action-links" style="margin-top:-6px;">
          <button id="lauren-handshake-hunt-btn" class="mini-link primary" style="justify-content:center;padding:7px 9px;cursor:pointer;">🤖 Auto-Hunt Handshake</button>
          <a class="mini-link pdf" style="justify-content:center;padding:7px 9px;" href="https://www.linkedin.com/jobs/search/?keywords=Associate%20Product%20Manager%20OR%20Product%20Manager%20Graduate&location=United%20States&f_TPR=r86400&f_E=2%2C3&sortBy=DD" target="_blank" rel="noreferrer">💼 LinkedIn 24h Grad ↗</a>
        </div>

        <div class="drawer-tabs">
          <button class="drawer-tab ${laurenTab === 'latest' ? 'active' : ''}" data-lauren-tab="latest">Latest (${esc(lauren.last_run_date || '—')}) • ${(lauren.recent_jobs || []).length}</button>
          <button class="drawer-tab ${laurenTab === 'all' ? 'active' : ''}" data-lauren-tab="all">All Tracked • ${totalTracked}</button>
        </div>

        <div class="drawer-filter-row">
          <input id="lauren-search-input" class="drawer-search" type="search" placeholder="Search company, role, city..." value="${esc(laurenSearch)}" />
        </div>

        <div class="job-list">${jobsHtml || '<div class="future-box">No matching roles found.</div>'}</div>
      </div>
    `;
  } else if (selectedDrawer === 'toby') {
    const sheetUrl = toby.links?.tracker_sheet || FALLBACK_TOBY.links.tracker_sheet;
    const rawList =
      tobyTab === 'applied'
        ? (toby.applied_jobs || [])
        : tobyTab === 'skipped'
          ? (toby.skipped_jobs || [])
          : (toby.queue_preview || []);

    const isFaithJob = (j) => Boolean(j.is_christian_org);
    const isNcJob = (j) => !j.is_christian_org && Boolean(j.nc_local);
    const isOtherJob = (j) => !j.is_christian_org && !j.nc_local;

    const faithJobs = rawList.filter(isFaithJob);
    const ncJobs = rawList.filter(isNcJob);
    const otherJobs = rawList.filter(isOtherJob);

    const catList =
      tobyCategory === 'faith' ? faithJobs : tobyCategory === 'nc' ? ncJobs : otherJobs;

    const q = tobySearch.trim().toLowerCase();
    let list = q
      ? catList.filter((j) => `${j.company} ${j.title} ${j.location} ${j.track}`.toLowerCase().includes(q))
      : [...catList];

    if (tobySort === 'fit') {
      list.sort((a, b) => (b.is_christian_org ? 1 : 0) - (a.is_christian_org ? 1 : 0) || (parseFloat(b.match_score) || 0) - (parseFloat(a.match_score) || 0));
    } else if (tobySort === 'newest') {
      list.sort((a, b) => String(b.date_found || '').localeCompare(String(a.date_found || '')) || (Number(b.row) - Number(a.row)));
    } else if (tobySort === 'ats') {
      list.sort((a, b) => (Number(b.ats_match_pct) || 0) - (Number(a.ats_match_pct) || 0));
    }

    const activeCatLabel =
      tobyCategory === 'faith' ? 'Faith-Based' : tobyCategory === 'nc' ? 'North Carolina' : 'Other';
    const topBtnLabel =
      tobyCategory === 'faith'
        ? '🧠 AI-Fill Top Faith Match'
        : tobyCategory === 'nc'
          ? '🧠 AI-Fill Top NC Match'
          : '🧠 AI-Fill Top Role Now';
    const topTargetJob = list[0] || (toby.queue_preview || [])[0] || null;

    let emptyStateHtml = `<div class="future-box">No ${esc(activeCatLabel)} roles in "${esc(tobyTab.replace('_', ' '))}" right now.`;
    if (tobyCategory === 'faith' && ncJobs.length > 0) {
      emptyStateHtml += `<br><button class="mini-link primary toby-cat-jump" data-jump-cat="nc" style="margin-top:8px;">📍 Jump to North Carolina (${ncJobs.length})</button>`;
    } else if ((tobyCategory === 'faith' || tobyCategory === 'nc') && otherJobs.length > 0) {
      emptyStateHtml += `<br><button class="mini-link primary toby-cat-jump" data-jump-cat="other" style="margin-top:8px;">🌐 Jump to Other Roles (${otherJobs.length})</button>`;
    }
    emptyStateHtml += '</div>';

    const queueHtml = !loftLiveSynced
      ? '<div class="future-box">⏳ Syncing your live Google Sheet queue...</div>'
      : list
          .map((job) => {
            const stretchCls = String(job.tier || '').includes('Stretch') ? 'stretch' : '';
            const fb = pdfFallbacks(job);
            const isToApply = tobyTab === 'to_apply';
            const rawStatus = String(job.status || '').trim();
            const isRejected = rawStatus.toLowerCase() === 'rejected';
            const isInterview = rawStatus.toLowerCase() === 'interview';
            const isOffer = rawStatus.toLowerCase() === 'offer';
            const chipCls = isRejected ? 'rejected' : isInterview ? 'interview' : isOffer ? 'offer' : tobyTab;
            const chipLabel = isRejected
              ? '✕ Rejected'
              : isInterview
                ? '🎯 Interview'
                : isOffer
                  ? '🎉 Offer'
                  : tobyTab === 'applied'
                    ? '✓ Applied'
                    : '⏭ Skipped';
            return `
              <div class="job-item${isRejected ? ' is-rejected' : ''}">
                <div class="job-top">
                  <span class="job-company">${esc(job.company)}${job.is_christian_org ? '<span class="faith-badge">✝️ Faith</span>' : ''}${job.nc_local ? '<span class="nc-badge">📍 NC</span>' : ''}</span>
                  <span class="job-badge ${stretchCls}">${esc(job.match_score)}/10 • ${esc(formatAtsBadge(job.ats_match_pct, job.tier))}</span>
                </div>
                <div class="job-title">${esc(job.title)}</div>
                <div class="job-meta-row">
                  ${job.date_found ? `<span>📅 ${esc(job.date_found)}</span>` : ''}
                  ${job.location ? `<span>• ${esc(String(job.location).slice(0, 42))}</span>` : ''}
                </div>
                <div class="job-actions">
                  ${
                    isToApply
                      ? `<button class="mini-link primary toby-prep-btn" data-row="${esc(job.row || 0)}">🧠 Fill with Toby</button>
                         <button class="mini-link done toby-done-btn" data-row="${esc(job.row || 0)}" data-company="${esc(job.company)}" data-title="${esc(job.title)}" data-url="${esc(job.url || '')}">✓ Applied</button>
                         <button class="mini-link skip toby-skip-btn" data-row="${esc(job.row || 0)}" data-company="${esc(job.company)}">✕ Skip</button>`
                      : `<span class="status-chip ${esc(chipCls)}">${esc(chipLabel)}</span>
                         <button class="mini-link skip toby-restore-btn" data-row="${esc(job.row || 0)}" data-company="${esc(job.company)}">↩ Move to Queue</button>
                         <a class="mini-link" href="${esc(job.url)}" target="_blank" rel="noreferrer">Open ↗</a>`
                  }
                  ${job.resume_url ? `<button class="mini-link pdf toby-dl-btn" data-pdf-url="${esc(job.resume_url)}" data-pdf-name="${esc(fb.res)}">⬇ Resume</button>` : ''}
                  ${job.cover_letter_url ? `<button class="mini-link pdf toby-dl-btn" data-pdf-url="${esc(job.cover_letter_url)}" data-pdf-name="${esc(fb.cl)}">⬇ Cover Letter</button>` : ''}
                </div>
              </div>
            `;
          })
          .join('');

    const extActive = isTobyExtensionInstalled();
    const bookmarkletHref = getTobyBookmarkletHref();
    drawer.innerHTML = `
      <div class="drawer-header">
        <div class="drawer-agent-row">
          <div class="drawer-avatar">👨‍💻</div>
          <div>
            <div class="drawer-title">Toby <span style="font-size:13px;">🧠</span></div>
            <div class="drawer-role">AI Application Copilot • ${extActive ? 'Chrome Extension Active' : 'Any-PC Mode'}</div>
            <div style="margin-top:4px;">${syncPillHtml}</div>
          </div>
        </div>
        <div class="drawer-header-actions">
          <button id="drawer-sync-btn" class="close-btn" title="Force refresh from Google Sheet">🔄</button>
          <button id="drawer-close" class="close-btn" aria-label="Close">✕</button>
        </div>
      </div>
      <div class="drawer-body">
        <div class="run-now-banner" style="flex-direction:column;align-items:stretch;gap:8px;">
          ${
            extActive
              ? `<div style="font-size:12px;color:#065f46;font-weight:700;line-height:1.35;">
                  <span class="banner-title">🟢 Toby AI Extension Connected</span><br>
                  <span class="banner-sub" style="font-weight:600;color:#047857;">Auto-attaches Resume + Cover Letter PDFs &amp; uses Gemini Vision AI to understand every field on screen!</span>
                </div>
                <button id="drawer-toby-btn" class="ctrl-btn run-now" data-top-row="${esc(topTargetJob?.row || 0)}" style="justify-content:center;">${esc(topBtnLabel)}</button>`
              : `<div style="font-size:12px;color:#065f46;font-weight:700;line-height:1.35;">
                  <span class="banner-title">⭐ Install Toby Extension or Drag Bookmarklet</span><br>
                  <span class="banner-sub" style="font-weight:600;color:#047857;">Load <code>toby-extension/</code> in Chrome for AI fill + auto-PDFs, or drag this bookmarklet:</span>
                </div>
                <div style="display:flex;align-items:center;gap:8px;">
                  <a id="toby-bookmarklet-link" class="ctrl-btn run-now" href="${esc(bookmarkletHref)}" draggable="true" style="text-decoration:none;flex:1;justify-content:center;">👨‍💻 Toby Autofill</a>
                  <button id="drawer-toby-btn" class="ctrl-btn" style="background:#ffffff;border:1px solid #6ee7b7;color:#065f46;">Next Role ↗</button>
                </div>`
          }
        </div>

        <div class="metrics-grid cols-3">
          <div class="metric-tile accent-sky">
            <div class="metric-val">${loftLiveSynced ? toApplyCnt : '—'}</div>
            <div class="metric-lbl">To Apply</div>
          </div>
          <div class="metric-tile accent-emerald">
            <div class="metric-val">${loftLiveSynced ? appliedCnt : '—'}</div>
            <div class="metric-lbl">Applied</div>
          </div>
          <div class="metric-tile accent-slate">
            <div class="metric-val">${loftLiveSynced ? skippedCnt : '—'}</div>
            <div class="metric-lbl">Skipped</div>
          </div>
        </div>

        <div class="pipeline-bar-wrap">
          <div class="pipeline-bar-meta">
            <span>Application Progress</span>
            <span>${appliedCnt} of ${totalTracked} applied (${pctApplied}%)</span>
          </div>
          <div class="pipeline-bar">
            <div class="pipeline-seg applied" style="width:${pctApplied}%"></div>
            <div class="pipeline-seg to-apply" style="width:${pctToApply}%"></div>
            <div class="pipeline-seg skipped" style="width:${pctSkipped}%"></div>
          </div>
        </div>

        <div class="action-links">
          <a class="action-link sheet" href="${esc(sheetUrl)}" target="_blank" rel="noreferrer">📊 Open Live Sheet</a>
          <button id="switch-to-lauren-btn" class="action-link drive" style="border:none;cursor:pointer;font:inherit;">✨ Lauren's Batches</button>
        </div>

        <div class="drawer-tabs">
          <button class="drawer-tab ${tobyTab === 'to_apply' ? 'active' : ''}" data-toby-tab="to_apply">To Apply (${toApplyCnt})</button>
          <button class="drawer-tab ${tobyTab === 'applied' ? 'active' : ''}" data-toby-tab="applied">Applied (${appliedCnt})</button>
          <button class="drawer-tab ${tobyTab === 'skipped' ? 'active' : ''}" data-toby-tab="skipped">Skipped (${skippedCnt})</button>
        </div>

        <div class="drawer-tabs category-tabs">
          <button class="drawer-tab cat-faith ${tobyCategory === 'faith' ? 'active' : ''}" data-toby-cat="faith">✝️ Faith (${faithJobs.length})</button>
          <button class="drawer-tab cat-nc ${tobyCategory === 'nc' ? 'active' : ''}" data-toby-cat="nc">📍 NC (${ncJobs.length})</button>
          <button class="drawer-tab cat-other ${tobyCategory === 'other' ? 'active' : ''}" data-toby-cat="other">🌐 Other (${otherJobs.length})</button>
        </div>

        <div class="drawer-filter-row">
          <input id="toby-search-input" class="drawer-search" type="search" placeholder="Filter ${esc(activeCatLabel)} roles..." value="${esc(tobySearch)}" />
          <select id="toby-sort-select" class="drawer-sort" title="Sort queue">
            <option value="fit" ${tobySort === 'fit' ? 'selected' : ''}>Best Fit</option>
            <option value="newest" ${tobySort === 'newest' ? 'selected' : ''}>Newest</option>
            <option value="ats" ${tobySort === 'ats' ? 'selected' : ''}>ATS %</option>
          </select>
        </div>

        <div class="job-list">${queueHtml || emptyStateHtml}</div>
      </div>
    `;
  } else {
    drawer.innerHTML = `
      <div class="drawer-header">
        <div>
          <div class="drawer-title">Desk #3 — Open Seat 🪴</div>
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
          • <strong>Inbox &amp; Calendar Chief of Staff</strong> (daily 8 AM briefing &amp; follow-up nudges)
        </div>
      </div>
    `;
  }

  // Bind Drawer Events
  document.getElementById('drawer-close')?.addEventListener('click', () => {
    selectedDrawer = null;
    renderDrawer();
  });
  document.getElementById('drawer-sync-btn')?.addEventListener('click', () => {
    syncLoftFromSheet(true, true);
  });
  document.getElementById('drawer-run-btn')?.addEventListener('click', () => {
    triggerRunLaurenNow();
  });
  document.getElementById('lauren-handshake-hunt-btn')?.addEventListener('click', () => {
    const hsUrl = 'https://ncsu.joinhandshake.com/stu/postings';
    const hasExt = document.documentElement.dataset.tobyExtension === '1';
    if (!hasExt) {
      window.open(hsUrl, '_blank', 'noopener');
      showToast('Opened NC State Handshake — click 🤖 Auto-Hunt in Lauren’s bottom-right widget!', 4500);
      return;
    }
    let acked = false;
    const onAck = (ev) => {
      if (ev.source !== window || ev.data?.type !== 'LAUREN_HANDSHAKE_HUNT_ACK') return;
      acked = true;
      window.removeEventListener('message', onAck);
      if (ev.data?.ok) {
        showToast('🤖 Opening Handshake — Lauren will auto-filter, click fresh jobs & add matches to your Sheet!', 5000);
      } else {
        window.open(hsUrl, '_blank', 'noopener');
      }
    };
    window.addEventListener('message', onAck);
    window.postMessage({ type: 'LAUREN_HANDSHAKE_HUNT', hours: 24, url: hsUrl }, '*');
    setTimeout(() => {
      if (!acked) {
        window.removeEventListener('message', onAck);
        window.open(hsUrl, '_blank', 'noopener');
      }
    }, 450);
  });
  document.getElementById('switch-to-toby-btn')?.addEventListener('click', () => {
    selectedDrawer = 'toby';
    setActiveCam('toby');
    renderDrawer();
    playSoftChime(622.25);
  });
  document.getElementById('switch-to-lauren-btn')?.addEventListener('click', () => {
    selectedDrawer = 'lauren';
    setActiveCam('lauren');
    renderDrawer();
    playSoftChime(587.33);
  });
  drawer.querySelectorAll('[data-lauren-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      laurenTab = btn.dataset.laurenTab;
      renderDrawer();
    });
  });
  drawer.querySelectorAll('[data-toby-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      tobyTab = btn.dataset.tobyTab;
      renderDrawer();
    });
  });
  drawer.querySelectorAll('[data-toby-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      tobyCategory = btn.dataset.tobyCat;
      renderDrawer();
      playSoftChime(tobyCategory === 'faith' ? 659.25 : tobyCategory === 'nc' ? 587.33 : 523.25);
    });
  });
  drawer.querySelectorAll('.toby-cat-jump').forEach((btn) => {
    btn.addEventListener('click', () => {
      tobyCategory = btn.dataset.jumpCat || 'other';
      renderDrawer();
    });
  });
  document.getElementById('lauren-search-input')?.addEventListener('input', (e) => {
    laurenSearch = e.target.value || '';
    const pos = e.target.selectionStart;
    renderDrawer();
    const nextInp = document.getElementById('lauren-search-input');
    if (nextInp) {
      nextInp.focus();
      nextInp.setSelectionRange(pos, pos);
    }
  });
  document.getElementById('toby-search-input')?.addEventListener('input', (e) => {
    tobySearch = e.target.value || '';
    const pos = e.target.selectionStart;
    renderDrawer();
    const nextInp = document.getElementById('toby-search-input');
    if (nextInp) {
      nextInp.focus();
      nextInp.setSelectionRange(pos, pos);
    }
  });
  document.getElementById('toby-sort-select')?.addEventListener('change', (e) => {
    tobySort = e.target.value;
    renderDrawer();
  });
  document.getElementById('toby-bookmarklet-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    showToast('👆 Drag "👨‍💻 Toby Autofill" up to your Chrome Bookmarks Bar (Ctrl+Shift+B)!', 4800);
    playSoftChime(587.33);
  });
  document.getElementById('drawer-toby-btn')?.addEventListener('click', (e) => {
    const topRow = Number(e.currentTarget?.dataset?.topRow || 0);
    const pool = [...(toby.queue_preview || []), ...(toby.applied_jobs || []), ...(toby.skipped_jobs || [])];
    const target = (topRow && pool.find((j) => Number(j.row) === topRow)) || (toby.queue_preview || [])[0];
    triggerAskToby(target || null);
  });

  const findJobByRow = (rowNum) => {
    const r = Number(rowNum);
    return (
      (toby.queue_preview || []).find((j) => Number(j.row) === r) ||
      (lauren.all_jobs || []).find((j) => Number(j.row) === r) ||
      (lauren.recent_jobs || []).find((j) => Number(j.row) === r) ||
      null
    );
  };

  drawer.querySelectorAll('.toby-prep-btn, .lauren-toby-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      triggerAskToby(findJobByRow(btn.dataset.row));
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
  drawer.querySelectorAll('.toby-restore-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      restoreTobyJob(btn.dataset.row || 0, btn.dataset.company || '');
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
  initialJobsCount: lauren.metrics.jobs_today ?? 0,
  initialTobyQueueCount: toby.metrics.queue_count ?? 0,
  onSelectObject(id, info) {
    if (id === 'mochi') {
      showMochiToast();
      playSoftChime(698.46);
    } else if (id === 'lauren') {
      selectedDrawer = 'lauren';
      setActiveCam('lauren');
      renderDrawer();
      syncLoftFromSheet(false, false);
      playSoftChime(587.33);
    } else if (id === 'toby') {
      selectedDrawer = 'toby';
      setActiveCam('toby');
      renderDrawer();
      syncLoftFromSheet(false, false);
      playSoftChime(622.25);
    } else if (id === 'mail') {
      sceneCtrl.setCameraPreset('mail');
      selectedDrawer = 'lauren';
      renderDrawer();
      syncLoftFromSheet(false, false);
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
  syncLoftFromSheet(false, false);
  playSoftChime(587.33);
});
tobyThoughtAnchor?.addEventListener('click', () => {
  selectedDrawer = 'toby';
  setActiveCam('toby');
  renderDrawer();
  syncLoftFromSheet(false, false);
  playSoftChime(622.25);
});
document.getElementById('hud-sheet-pill')?.addEventListener('click', () => {
  selectedDrawer = 'toby';
  setActiveCam('toby');
  renderDrawer();
  syncLoftFromSheet(true, false);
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
    if (event.data?.payload?.snapshot) {
      applyUnifiedLoftSnapshot(event.data.payload.snapshot);
    } else {
      syncLoftFromSheet(true, false);
    }
  }
});

window.addEventListener('toby-extension-ready', () => {
  if (selectedDrawer === 'toby') renderDrawer();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    syncLoftFromSheet(false, false);
  }
});
window.addEventListener('focus', () => {
  syncLoftFromSheet(false, false);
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
  if (selectedDrawer === 'lauren') {
    setActiveCam('lauren');
    syncLoftFromSheet(false, false);
  }
  renderDrawer();
  playSoftChime(587.33);
});

document.getElementById('inspect-toby-btn')?.addEventListener('click', () => {
  selectedDrawer = selectedDrawer === 'toby' ? null : 'toby';
  if (selectedDrawer === 'toby') {
    setActiveCam('toby');
    syncLoftFromSheet(false, false);
  }
  renderDrawer();
  playSoftChime(622.25);
});

document.getElementById('run-lauren-btn').addEventListener('click', () => {
  triggerRunLaurenNow();
});

async function checkLocalBridge() {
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
        if (selectedDrawer) renderDrawer();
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

// Lightweight live telemetry polling — ONLY polls /api/lauren/status + /state/agents.json while a run is active!
// When idle, unified /api/loft/sync handles everything every 30s (zero Render memory/request bloat).
async function pollTelemetry() {
  if (!liveRunActive) return;
  try {
    if (localBridgeAvailable) {
      const sRes = await fetch(`${bridgeBaseUrl}/api/lauren/status?t=${Date.now()}`);
      if (sRes.ok) {
        const st = await sRes.json();
        const wasRunning = liveRunActive;
        liveRunActive = Boolean(st.running);
        updateRunButtonUI(liveRunActive, st.elapsed_sec || 0);
        if (wasRunning && !liveRunActive) {
          if (st.last_exit_code === 0) {
            celebrateHoldUntil = Date.now() + 18000;
            showToast('🎉 Lauren finished! Check your inbox & Live Sheet Tracker.', 6000);
            playSoftChime(783.99);
            syncLoftFromSheet(true, false);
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
      lauren.state = incoming.state || lauren.state;
      lauren.thought_bubble = incoming.thought_bubble || lauren.thought_bubble;
      lauren.updated_at = incoming.updated_at;
      syncThoughtBubble();
    }
  } catch {
    // Transient network error during run
  }
}

applyMood(getAutoEasternMood(), false);
updateCountdown();
setInterval(updateCountdown, 1000);
updateHudLiveBadges();
syncThoughtBubble();
syncTobyThoughtBubble();

// Immediately sync BOTH Lauren & Toby from Live Google Sheet on load (with automatic retry if Render is waking)
async function initialBootSync() {
  const ok = await syncLoftFromSheet(false, false);
  if (!ok) {
    // Render free tier cold start (~20-40s): retry smoothly until synced
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 7000));
      if (await syncLoftFromSheet(false, false)) break;
    }
  }
}
initialBootSync();
checkLocalBridge();
setInterval(pollTelemetry, 3000);
setInterval(() => syncLoftFromSheet(false, false), 30000);
