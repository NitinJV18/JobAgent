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
let ambientMode = 0; // 0=off, 1=rain, 2=hearth, 3=rain+hearth
let ambientCtx = null;
let ambientMaster = null;
let ambientNodes = [];
let ambientCrackleTimer = null;
let moodMode = 'auto'; // 'auto' | 'morning' | 'sunset' | 'night'
let loftAnalytics = null;
let funnelModalOpen = false;
let pdfPreviewState = null; // { job, tab: 'resume' | 'cl', tweakDraft?: '', atsMatched?: [], atsMissing?: [], cacheBust?: 0 }
let dmModalState = null; // { job, loading: false, alumni_note: '', recruiter_note: '', followup_note: '', angle: '', source: '' }
const dmDraftCache = {};
let drawerWide = false;
let confettiRunning = false;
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

function showToast(msg, durationMs = 3200, action = null) {
  const toast = document.getElementById('mochi-toast');
  if (!toast) return;
  toast.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = msg;
  toast.appendChild(span);
  if (action && action.label && typeof action.onClick === 'function') {
    const btn = document.createElement('button');
    btn.className = 'toast-undo-btn';
    btn.textContent = action.label;
    btn.addEventListener('click', () => {
      clearTimeout(toastTimer);
      toast.style.display = 'none';
      action.onClick();
    });
    toast.appendChild(btn);
  }
  toast.style.display = 'inline-flex';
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

function updateRaleighClockAndAutoMood() {
  const el = document.getElementById('raleigh-clock-el');
  const autoMood = getAutoEasternMood();
  if (el) {
    try {
      const timeStr = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(new Date());
      const icon = autoMood === 'morning' ? '🌤️' : autoMood === 'sunset' ? '🌅' : '🌙';
      el.textContent = `${icon} Raleigh ${timeStr}`;
    } catch {
      el.textContent = '🌤️ Raleigh ET';
    }
  }
  if (moodMode === 'auto') {
    applyMood('auto', false);
  }
}

function applyMood(moodKey, withChime = false) {
  const isAuto = moodKey === 'auto';
  moodMode = isAuto ? 'auto' : ['morning', 'sunset', 'night'].includes(moodKey) ? moodKey : 'morning';
  const effective = isAuto ? getAutoEasternMood() : moodMode;
  document.querySelectorAll('[data-mood]').forEach((b) => {
    b.classList.toggle('active', b.dataset.mood === moodMode);
  });
  document.body.classList.toggle('theme-night', effective === 'night');
  sceneCtrl.setMood(effective);
  if (withChime) playSoftChime(effective === 'night' ? 440 : 587.33);
}

// Cozy Procedural Ambient Soundscapes (100% Web Audio API: Gentle Rain on Loft Windows + Fireplace Hearth)
function stopAmbientAudio() {
  clearInterval(ambientCrackleTimer);
  ambientCrackleTimer = null;
  ambientNodes.forEach((n) => {
    try {
      if (typeof n.stop === 'function') n.stop();
      if (typeof n.disconnect === 'function') n.disconnect();
    } catch {}
  });
  ambientNodes = [];
  try {
    if (ambientMaster && ambientCtx) {
      ambientMaster.gain.cancelScheduledValues(ambientCtx.currentTime);
      ambientMaster.gain.linearRampToValueAtTime(0.0001, ambientCtx.currentTime + 0.25);
    }
  } catch {}
}

function startAmbientAudio(mode) {
  stopAmbientAudio();
  if (!mode) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!ambientCtx) ambientCtx = new AudioCtx();
    if (ambientCtx.state === 'suspended') ambientCtx.resume();

    ambientMaster = ambientCtx.createGain();
    ambientMaster.gain.setValueAtTime(0.001, ambientCtx.currentTime);
    ambientMaster.gain.linearRampToValueAtTime(0.16, ambientCtx.currentTime + 1.0);
    ambientMaster.connect(ambientCtx.destination);

    // 1. Soft Pink-Noise Rain Layer (mode 1 = Rain, mode 3 = Mix)
    if (mode === 1 || mode === 3) {
      const len = ambientCtx.sampleRate * 3;
      const buf = ambientCtx.createBuffer(1, len, ambientCtx.sampleRate);
      const out = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.045;
        b6 = w * 0.115926;
      }
      const src = ambientCtx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const bp = ambientCtx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1050;
      bp.Q.value = 0.55;
      const g = ambientCtx.createGain();
      g.gain.value = mode === 3 ? 0.55 : 0.8;
      src.connect(bp);
      bp.connect(g);
      g.connect(ambientMaster);
      src.start();
      ambientNodes.push(src, bp, g);
    }

    // 2. Warm Fireplace Hearth Layer (mode 2 = Hearth, mode 3 = Mix)
    if (mode === 2 || mode === 3) {
      const len = ambientCtx.sampleRate * 3;
      const buf = ambientCtx.createBuffer(1, len, ambientCtx.sampleRate);
      const out = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        last = (last + 0.025 * w) / 1.025;
        out[i] = last * 2.2;
      }
      const src = ambientCtx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const lp = ambientCtx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 260;
      const g = ambientCtx.createGain();
      g.gain.value = mode === 3 ? 0.65 : 0.85;
      src.connect(lp);
      lp.connect(g);
      g.connect(ambientMaster);
      src.start();
      ambientNodes.push(src, lp, g);

      // Gentle occasional ember crackle pops
      ambientCrackleTimer = setInterval(() => {
        if (!ambientCtx || !ambientMaster || (ambientMode !== 2 && ambientMode !== 3)) return;
        if (Math.random() > 0.55) return;
        const popLen = Math.floor(ambientCtx.sampleRate * 0.025);
        const popBuf = ambientCtx.createBuffer(1, popLen, ambientCtx.sampleRate);
        const pd = popBuf.getChannelData(0);
        for (let i = 0; i < popLen; i++) {
          pd[i] = (Math.random() * 2 - 1) * Math.exp(-i / (popLen * 0.22));
        }
        const ps = ambientCtx.createBufferSource();
        ps.buffer = popBuf;
        const hp = ambientCtx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 1800 + Math.random() * 1400;
        const pg = ambientCtx.createGain();
        pg.gain.value = 0.08 + Math.random() * 0.14;
        ps.connect(hp);
        hp.connect(pg);
        pg.connect(ambientMaster);
        ps.start();
      }, 320);
    }
  } catch {
    // AudioContext blocked until gesture
  }
}

function cycleAmbientMode() {
  ambientMode = (ambientMode + 1) % 4;
  const btn = document.getElementById('ambient-btn');
  const labels = [
    { icon: '🌧️', text: 'Cozy', toast: '🔇 Ambient rain & fireplace off.' },
    { icon: '🌧️', text: 'Rain', toast: '🌧️ Gentle Raleigh rain on the loft windows.' },
    { icon: '🔥', text: 'Hearth', toast: '🔥 Warm crackling fireplace hearth playing.' },
    { icon: '✨', text: 'Rain+Fire', toast: '✨ Cozy rain + fireplace mix playing!' },
  ];
  const cfg = labels[ambientMode];
  if (btn) {
    btn.innerHTML = `${cfg.icon}<span>${cfg.text}</span>`;
    btn.classList.toggle('active', ambientMode > 0);
  }
  startAmbientAudio(ambientMode);
  showToast(cfg.toast, 2500);
}

// Celebratory Fanfare + 60fps Confetti Burst for New Interviews / Offers!
function playCelebrationFanfare() {
  if (!soundOn) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99, 1046.5, 1174.66]; // C5-E5-G5-C6-D6
    notes.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t = ctx.currentTime + idx * 0.085;
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 0.45);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.48);
    });
  } catch {}
}

function triggerConfettiCelebration(headlineMsg = '') {
  playCelebrationFanfare();
  if (headlineMsg) showToast(headlineMsg, 7000);
  const canvas = document.getElementById('confetti-canvas');
  if (!canvas || confettiRunning) return;
  confettiRunning = true;
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  ctx.scale(dpr, dpr);

  const colors = ['#10b981', '#f59e0b', '#ec4899', '#6366f1', '#38bdf8', '#a855f7', '#fbbf24'];
  const pieces = Array.from({ length: 130 }, () => ({
    x: window.innerWidth * (0.15 + Math.random() * 0.7),
    y: -15 - Math.random() * 140,
    vx: (Math.random() - 0.5) * 6.5,
    vy: 2.8 + Math.random() * 4.5,
    w: 7 + Math.random() * 6,
    h: 4 + Math.random() * 5,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.24,
    color: colors[Math.floor(Math.random() * colors.length)],
  }));

  const startMs = performance.now();
  function frame(now) {
    const elapsed = now - startMs;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    let alive = 0;
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.085;
      p.vx *= 0.992;
      p.rot += p.vrot;
      if (p.y < window.innerHeight + 30) alive++;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = elapsed > 2600 ? Math.max(0, 1 - (elapsed - 2600) / 1000) : 1;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (alive > 0 && elapsed < 3700) {
      requestAnimationFrame(frame);
    } else {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      confettiRunning = false;
    }
  }
  requestAnimationFrame(frame);
}

function handleLivePipelineReactions(analytics) {
  if (!analytics) return;
  const key = 'loft_seen_outcomes_v1';
  const celebEvents = Array.isArray(analytics.celebration_events) ? analytics.celebration_events : [];
  const rejRows = Array.isArray(analytics.rejected_rows) ? analytics.rejected_rows : [];

  let prev = null;
  try {
    const raw = localStorage.getItem(key);
    if (raw) prev = JSON.parse(raw);
  } catch {}

  const curCelebKeys = celebEvents.map((e) => `${e.row}:${String(e.status || '').toLowerCase()}`);
  const curRejKeys = rejRows.map((r) => String(r.row));

  // Save current baseline immediately
  try {
    localStorage.setItem(key, JSON.stringify({ celeb: curCelebKeys, rej: curRejKeys }));
  } catch {}

  if (!prev) {
    // First visit on this browser: celebrate only if an active Offer exists right now!
    const offer = celebEvents.find((e) => String(e.status || '').toLowerCase() === 'offer');
    if (offer) {
      triggerConfettiCelebration(`🎉 OFFER DETECTED at ${offer.company} (${offer.title})!!`);
    }
    return;
  }

  const prevCelebSet = new Set(prev.celeb || []);
  const newCelebs = celebEvents.filter((e) => !prevCelebSet.has(`${e.row}:${String(e.status || '').toLowerCase()}`));
  if (newCelebs.length > 0) {
    const top = newCelebs[0];
    celebrateHoldUntil = Date.now() + 20000;
    lauren.state = 'celebrating';
    lauren.thought_bubble = `🎉 HUGE NEWS! ${top.status} at ${top.company}!`;
    toby.thought_bubble = `🙌 Let's go!! ${top.company} moved you to ${top.status}!`;
    tobyLocalStateHoldUntil = Date.now() + 20000;
    triggerConfettiCelebration(`🎉 ${top.status.toUpperCase()} UPDATE: ${top.company} — ${top.title}!`);
    return;
  }

  const prevRejSet = new Set(prev.rej || []);
  const newRejs = rejRows.filter((r) => !prevRejSet.has(String(r.row)));
  if (newRejs.length > 0) {
    const qCnt = toby.metrics?.queue_count ?? 0;
    const names = newRejs.slice(0, 2).map((r) => r.company).join(', ');
    showToast(
      `📬 Inbox Sync marked ${newRejs.length} rejection${newRejs.length === 1 ? '' : 's'} (${names}) in red — ${qCnt} fresh roles ready in Toby!`,
      5800,
    );
  }
}

function buildFallbackAnalytics() {
  const all = lauren.all_jobs || [];
  const counts = {
    total: toby.metrics?.total_count ?? all.length,
    to_apply: toby.metrics?.queue_count ?? 0,
    applied_active: 0,
    assessment: 0,
    interview: 0,
    offer: 0,
    rejected: 0,
    withdrawn: 0,
    skipped: toby.metrics?.skipped_count ?? 0,
    applied_total: toby.metrics?.submitted_total ?? 0,
  };
  const blank = (label) => ({ label, total: 0, applied: 0, active: 0, interviews: 0, rejected: 0 });
  const by_category = { faith: blank('✝️ Faith'), nc: blank('📍 NC Local'), other: blank('🌐 Other') };
  const by_seniority = { grad: blank('🎓 Grad / Assoc'), mid: blank('💼 Mid-Level'), senior: blank('⚡ Senior Edge') };
  const by_platform = {};
  const by_ats_band = {
    '95_plus': blank('🔥 95–100% ATS'),
    '90_94': blank('✅ 90–94% ATS'),
    '85_89': blank('📊 85–89% ATS'),
    under_85: blank('⚠️ <85% / Unscored'),
  };
  const ghosted_jobs = [];
  let oldest_active_days = 0;
  const nowMs = Date.now();

  all.forEach((j) => {
    const st = String(j.status || 'To Apply').toLowerCase();
    const cat = j.is_christian_org ? 'faith' : j.nc_local ? 'nc' : 'other';
    const tl = String(j.title || '').toLowerCase();
    const sen = /\b(grad|2027|associate|apm|entry|early career|intern|trainee|rotational|ldp)\b/.test(tl)
      ? 'grad'
      : /\b(senior|sr\.|staff|principal|director|lead)\b/.test(tl)
        ? 'senior'
        : 'mid';
    const plat = detectAtsPlatform(j.url);
    if (!by_platform[plat.key]) by_platform[plat.key] = blank(`${plat.icon} ${plat.label}`);
    const rawAts = Number(String(j.ats_match_pct ?? '').replace('%', '').trim());
    const atsVal = !Number.isNaN(rawAts) && rawAts > 0 ? (rawAts <= 1 ? rawAts * 100 : rawAts) : 0;
    const band = atsVal >= 95 ? '95_plus' : atsVal >= 90 ? '90_94' : atsVal >= 85 ? '85_89' : 'under_85';

    by_category[cat].total++;
    by_seniority[sen].total++;
    by_platform[plat.key].total++;
    by_ats_band[band].total++;
    if (j.bucket === 'applied') {
      by_category[cat].applied++;
      by_seniority[sen].applied++;
      by_platform[plat.key].applied++;
      by_ats_band[band].applied++;
      if (st === 'rejected') {
        counts.rejected++;
        by_category[cat].rejected++;
        by_seniority[sen].rejected++;
        by_platform[plat.key].rejected++;
        by_ats_band[band].rejected++;
      } else if (st === 'interview' || st === 'assessment' || st === 'offer') {
        counts[st]++;
        by_category[cat].interviews++;
        by_seniority[sen].interviews++;
        by_platform[plat.key].interviews++;
        by_ats_band[band].interviews++;
      } else if (st === 'withdrawn') {
        counts.withdrawn++;
      } else {
        counts.applied_active++;
        by_category[cat].active++;
        by_seniority[sen].active++;
        by_platform[plat.key].active++;
        by_ats_band[band].active++;
        const dm = `${j.last_email || ''} ${j.date_found || ''}`.match(/(20\d{2}-\d{2}-\d{2})/);
        if (dm) {
          const days = Math.max(0, Math.floor((nowMs - Date.parse(dm[1])) / 86400000));
          oldest_active_days = Math.max(oldest_active_days, days);
          if (days >= 14) {
            ghosted_jobs.push({
              row: j.row,
              company: j.company,
              title: j.title,
              url: j.url,
              days_waiting: days,
              applied_date: dm[1],
            });
          }
        }
      }
    }
  });
  ghosted_jobs.sort((a, b) => b.days_waiting - a.days_waiting);
  const sortedPlatforms = Object.fromEntries(
    Object.entries(by_platform)
      .filter(([, v]) => v.total > 0)
      .sort((a, b) => b[1].applied - a[1].applied || b[1].total - a[1].total),
  );
  const filteredBands = Object.fromEntries(Object.entries(by_ats_band).filter(([, v]) => v.total > 0));
  return {
    counts,
    by_category,
    by_seniority,
    by_platform: sortedPlatforms,
    by_ats_band: filteredBands,
    ghosted_jobs,
    ghosted_count: ghosted_jobs.length,
    oldest_active_days,
    week_velocity: { added_7d: 0, applied_7d: 0, rejected_7d: 0 },
  };
}

function renderFunnelModal() {
  const backdrop = document.getElementById('funnel-modal-backdrop');
  if (!backdrop) return;
  if (!funnelModalOpen) {
    backdrop.style.display = 'none';
    return;
  }
  const data = loftAnalytics || buildFallbackAnalytics();
  const c = data.counts || {};
  const interviewsTotal = (c.assessment || 0) + (c.interview || 0) + (c.offer || 0);
  const vel = data.week_velocity || {};
  const ghosted = data.ghosted_jobs || [];
  const conv = data.conversion_summary || {};
  const fallbackConv = !data.by_platform || !data.by_ats_band ? buildFallbackAnalytics() : null;
  const byPlatform = data.by_platform || fallbackConv?.by_platform || {};
  const byAtsBand = data.by_ats_band || fallbackConv?.by_ats_band || {};

  const renderGroupBars = (obj) => {
    const vals = Object.values(obj || {});
    if (!vals.length) {
      return '<div style="font-size:11.5px;color:var(--muted);padding:4px 0;">No data yet.</div>';
    }
    return vals
      .map((b) => {
        const app = b.applied || 0;
        const pctAct = app > 0 ? Math.round((b.active / app) * 100) : 0;
        const pctInt = app > 0 ? Math.round((b.interviews / app) * 100) : 0;
        const pctRej = app > 0 ? Math.max(0, 100 - pctAct - pctInt) : 0;
        const rateTag =
          app > 0
            ? b.interviews > 0
              ? `${pctInt}% int`
              : `${Math.round((b.rejected / app) * 100)}% rej`
            : '0 applied';
        return `
          <div class="funnel-bar-row">
            <div class="funnel-bar-label">
              <span>${esc(b.label)} <span style="opacity:0.65;font-weight:700;">(${b.total})</span></span>
              <span>${app} app • ${b.interviews} int • ${b.rejected} rej (${rateTag})</span>
            </div>
            <div class="funnel-bar-track">
              <div class="fseg-interview" style="width:${pctInt}%"></div>
              <div class="fseg-active" style="width:${pctAct}%"></div>
              <div class="fseg-rejected" style="width:${pctRej}%"></div>
            </div>
          </div>
        `;
      })
      .join('');
  };

  const ghostHtml =
    ghosted.length > 0
      ? ghosted
          .map((g) => {
            const liSearch = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${g.company} Recruiter OR Hiring Manager`)}`;
            return `
              <div class="ghosted-card">
                <div style="min-width:0;">
                  <div style="font-weight:900;font-size:12.5px;">${esc(g.company)} <span class="ghosted-days">👻 ${g.days_waiting}d waiting</span></div>
                  <div style="font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(g.title)} • Applied ${esc(g.applied_date)}</div>
                </div>
                <div style="display:flex;gap:5px;flex-shrink:0;">
                  <a class="mini-link pdf" href="${esc(liSearch)}" target="_blank" rel="noreferrer">🤝 Recruiter ↗</a>
                  ${g.url ? `<a class="mini-link" href="${esc(g.url)}" target="_blank" rel="noreferrer">Open ↗</a>` : ''}
                </div>
              </div>
            `;
          })
          .join('')
      : `<div style="font-size:12px;font-weight:700;color:var(--muted);padding:6px 2px;">
           ✨ All <strong>${c.applied_active || 0}</strong> active applications are still under 14 days old!
           ${data.oldest_active_days ? `Oldest active app is <strong>${data.oldest_active_days} day${data.oldest_active_days === 1 ? '' : 's'}</strong> old — I'll automatically flag any role that hits 14+ days with no reply.` : ''}
         </div>`;

  backdrop.style.display = 'flex';
  backdrop.innerHTML = `
    <div class="funnel-modal" role="dialog" aria-label="Live Funnel Analytics">
      <div class="funnel-head">
        <div>
          <div class="funnel-title">📊 Live Job Funnel &amp; Follow-Up Radar</div>
          <div class="funnel-sub">
            Synced live from Google Sheets • Last 7 days: +${vel.added_7d ?? 0} added, ${vel.applied_7d ?? 0} applied, ${vel.rejected_7d ?? 0} rejected
          </div>
        </div>
        <button id="funnel-close-btn" class="close-btn" aria-label="Close">✕</button>
      </div>

      <div class="funnel-kpi-grid">
        <div class="funnel-kpi"><div class="funnel-kpi-val">${c.total ?? 0}</div><div class="funnel-kpi-lbl">Tracked</div></div>
        <div class="funnel-kpi k-blue"><div class="funnel-kpi-val">${c.to_apply ?? 0}</div><div class="funnel-kpi-lbl">To Apply</div></div>
        <div class="funnel-kpi k-green"><div class="funnel-kpi-val">${c.applied_active ?? 0}</div><div class="funnel-kpi-lbl">Waiting</div></div>
        <div class="funnel-kpi k-purple"><div class="funnel-kpi-val">${interviewsTotal}</div><div class="funnel-kpi-lbl">Int / Offer</div></div>
        <div class="funnel-kpi k-red"><div class="funnel-kpi-val">${c.rejected ?? 0}</div><div class="funnel-kpi-lbl">Rejected</div></div>
      </div>

      <div class="funnel-split-grid">
        <div class="funnel-section">
          <div class="funnel-section-title"><span>🎯 By Category</span><span style="font-size:10px;opacity:0.65;">Purple=Int • Green=Active • Red=Rej</span></div>
          ${renderGroupBars(data.by_category)}
        </div>
        <div class="funnel-section">
          <div class="funnel-section-title"><span>🎓 By Seniority</span><span style="font-size:10px;opacity:0.65;">Grad vs Mid vs Senior</span></div>
          ${renderGroupBars(data.by_seniority)}
        </div>
      </div>

      <div class="funnel-split-grid">
        <div class="funnel-section">
          <div class="funnel-section-title">
            <span>🌐 By ATS Platform</span>
            <span style="font-size:10px;opacity:0.65;">${conv.best_platform_label ? `⭐ Best: ${esc(conv.best_platform_label)}` : 'Where replies come from'}</span>
          </div>
          ${renderGroupBars(byPlatform)}
        </div>
        <div class="funnel-section">
          <div class="funnel-section-title">
            <span>📈 By Resume ATS Score</span>
            <span style="font-size:10px;opacity:0.65;">${conv.applied_total ? `${conv.response_rate_pct ?? 0}% reply • ${conv.interview_rate_pct ?? 0}% int` : 'Tailoring impact'}</span>
          </div>
          ${renderGroupBars(byAtsBand)}
        </div>
      </div>

      <div class="funnel-section">
        <div class="funnel-section-title">
          <span>👻 Ghosted / 14+ Day Follow-Up Radar (${ghosted.length})</span>
          <span style="font-size:10.5px;color:var(--muted);">Active apps with no reply for 14+ days</span>
        </div>
        <div class="ghosted-list">${ghostHtml}</div>
      </div>

      <div class="funnel-footer">
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <a class="mini-link primary" href="${esc(lauren.links?.tracker_sheet || FALLBACK_LAUREN.links.tracker_sheet)}" target="_blank" rel="noreferrer">📊 Open Live Sheet ↗</a>
          <button id="funnel-refresh-btn" class="mini-link">🔄 Refresh Live</button>
          <button id="funnel-confetti-btn" class="mini-link pdf">🎉 Test Interview Celebration</button>
        </div>
        <button id="funnel-done-btn" class="mini-link">Close</button>
      </div>
    </div>
  `;

  document.getElementById('funnel-close-btn')?.addEventListener('click', () => {
    funnelModalOpen = false;
    renderFunnelModal();
  });
  document.getElementById('funnel-done-btn')?.addEventListener('click', () => {
    funnelModalOpen = false;
    renderFunnelModal();
  });
  document.getElementById('funnel-refresh-btn')?.addEventListener('click', async () => {
    await syncLoftFromSheet(true, true);
    renderFunnelModal();
  });
  document.getElementById('funnel-confetti-btn')?.addEventListener('click', () => {
    funnelModalOpen = false;
    renderFunnelModal();
    triggerConfettiCelebration('🎉 Celebration preview! This triggers automatically whenever Gmail Sync catches an Interview or Offer!');
  });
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
let tobyMutationInFlight = 0;
let lastSheetSyncLabel = '';
let tobyLocalStateHoldUntil = 0;

// Drawer filter/tab UI state (preserved across live background refreshes!)
let laurenTab = 'latest'; // 'latest' | 'all'
let laurenSearch = '';
let tobyTab = 'to_apply'; // 'to_apply' | 'applied' | 'skipped'
let tobyCategory = 'faith'; // 'faith' | 'nc' | 'other'
let tobySearch = '';
let tobySort = 'newest'; // 'newest' | 'fit' | 'ats'
let tobyAtsFilter = 'all'; // 'all' | 'greenhouse' | 'workday' | 'linkedin' | 'handshake' | 'ashby' | 'lever' | 'smartrecruiters' | 'other'
let tobyHideClosed = false;
let tobyLinkCheckInFlight = false;
let tobyLinkCheckLastAt = 0;
let tobyLinkHealth = {};
try {
  const savedHealth = JSON.parse(sessionStorage.getItem('toby_link_health_v1') || '{}');
  if (savedHealth && typeof savedHealth === 'object') tobyLinkHealth = savedHealth;
} catch {}
let lastDrawerRenderSig = '';

function detectAtsPlatform(rawUrl) {
  const u = String(rawUrl || '').toLowerCase();
  if (!u) return { key: 'other', label: 'Other', icon: '🌐', cls: 'ats-other' };
  if (u.includes('greenhouse.io') || u.includes('gh_jid=')) {
    return { key: 'greenhouse', label: 'Greenhouse', icon: '🌿', cls: 'ats-greenhouse' };
  }
  if (u.includes('myworkdayjobs.com') || u.includes('myworkday.com') || /wd\d+\.myworkday/.test(u)) {
    return { key: 'workday', label: 'Workday', icon: '⚙️', cls: 'ats-workday' };
  }
  if (u.includes('linkedin.com')) {
    return { key: 'linkedin', label: 'LinkedIn', icon: '💼', cls: 'ats-linkedin' };
  }
  if (u.includes('joinhandshake.com')) {
    return { key: 'handshake', label: 'Handshake', icon: '🤝', cls: 'ats-handshake' };
  }
  if (u.includes('ashbyhq.com')) {
    return { key: 'ashby', label: 'Ashby', icon: '⚡', cls: 'ats-ashby' };
  }
  if (u.includes('lever.co')) {
    return { key: 'lever', label: 'Lever', icon: '🔧', cls: 'ats-lever' };
  }
  if (u.includes('smartrecruiters.com')) {
    return { key: 'smartrecruiters', label: 'SmartRecruiters', icon: '📋', cls: 'ats-sr' };
  }
  if (u.includes('bamboohr.com')) {
    return { key: 'bamboohr', label: 'BambooHR', icon: '🏢', cls: 'ats-other' };
  }
  if (u.includes('workable.com')) {
    return { key: 'workable', label: 'Workable', icon: '🧩', cls: 'ats-other' };
  }
  if (u.includes('icims.com')) {
    return { key: 'icims', label: 'iCIMS', icon: '🏛️', cls: 'ats-other' };
  }
  if (u.includes('oraclecloud.com')) {
    return { key: 'oracle', label: 'Oracle', icon: '☁️', cls: 'ats-other' };
  }
  return { key: 'other', label: 'Other', icon: '🌐', cls: 'ats-other' };
}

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
  const funnelBtn = document.getElementById('funnel-btn');
  if (funnelBtn) {
    const gCnt = loftAnalytics?.ghosted_count || 0;
    funnelBtn.innerHTML =
      gCnt > 0
        ? `📊<span>Funnel</span><span class="funnel-badge-dot" title="${gCnt} roles waiting 14+ days">${gCnt}</span>`
        : '📊<span>Funnel</span>';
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

  if (snap.analytics) {
    loftAnalytics = snap.analytics;
    handleLivePipelineReactions(snap.analytics);
    const hasActiveCeleb = (snap.analytics.celebration_events || []).length > 0;
    if (typeof sceneCtrl?.setCelebrationGlow === 'function') {
      sceneCtrl.setCelebrationGlow(hasActiveCeleb);
    }
  }

  updateHudLiveBadges();
  syncThoughtBubble();
  syncTobyThoughtBubble();
  // Avoid clobbering active typing or jumping scroll during background 30s polls
  const activeEl = document.activeElement;
  const typingInDrawer =
    activeEl &&
    (activeEl.classList?.contains('drawer-search') || activeEl.id === 'lauren-tailor-url-input');
  if (selectedDrawer && !typingInDrawer) renderDrawer({ force: false });
  if (funnelModalOpen) renderFunnelModal();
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
  if (!force && (loftSyncInFlight || tobyMutationInFlight > 0)) return false;
  loftSyncInFlight = true;
  const syncStartedAt = Date.now();
  try {
    const q = force ? `refresh=1&t=${Date.now()}` : `t=${Date.now()}`;
    for (const base of getCloudApiBases()) {
      try {
        const res = await fetchWithTimeout(`${base}/api/loft/sync?${q}`, {}, 15000);
        if (!res.ok) continue;
        const data = await res.json();
        // Never let a stale background sync overwrite an active user Applied/Skip click!
        if (!force && tobyMutationInFlight > 0 && Date.now() - syncStartedAt < 25000) return false;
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

async function mutateTobyRow(endpoint, bodyObj, successMsg, optimisticBucket, undoAction = null) {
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
    const nextStatus =
      bodyObj.status || (optimisticBucket === 'applied' ? 'Applied' : optimisticBucket === 'skipped' ? 'Skipped' : 'To Apply');
    const updated = { ...targetJob, bucket: optimisticBucket, status: nextStatus };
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

  tobyMutationInFlight += 1;
  let respData = null;
  try {
    const bases = getCloudApiBases();
    for (let attempt = 0; attempt < 2 && !respData?.ok; attempt++) {
      for (const base of bases) {
        try {
          const res = await fetchWithTimeout(
            `${base}${endpoint}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(bodyObj),
            },
            20000,
          );
          const parsed = await res.json().catch(() => null);
          if (res.ok && parsed?.ok) {
            respData = parsed;
            break;
          }
        } catch {
          // Try next base or brief retry
        }
      }
      if (!respData?.ok && attempt === 0) {
        await new Promise((r) => setTimeout(r, 450));
      }
    }
  } finally {
    tobyMutationInFlight = Math.max(0, tobyMutationInFlight - 1);
  }

  if (respData?.ok) {
    try {
      if (respData.snapshot) applyUnifiedLoftSnapshot(respData.snapshot);
      else syncLoftFromSheet(true, false);
    } catch {}
    showToast(successMsg, undoAction ? 6500 : 3600, undoAction);
    playSoftChime(optimisticBucket === 'applied' ? 783.99 : 587.33);
    return true;
  }
  // Roll back on genuine failure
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
  mutateTobyRow(
    '/api/toby/mark-applied',
    { row: Number(rowNum), company, title, url: jobUrl },
    `✅ Marked ${company} as Applied in your Live Sheet!`,
    'applied',
    { label: '↩ Undo', onClick: () => restoreTobyJob(rowNum, company) },
  );
  setTimeout(() => {
    toby.state = 'idle';
    tobyLocalStateHoldUntil = 0;
    syncTobyThoughtBubble();
  }, 5500);
}

function skipTobyJob(rowNum, company) {
  mutateTobyRow(
    '/api/toby/skip',
    { row: Number(rowNum), company },
    `⏭️ Skipped ${company} in your Live Sheet!`,
    'skipped',
    { label: '↩ Undo', onClick: () => restoreTobyJob(rowNum, company) },
  );
}

function restoreTobyJob(rowNum, company) {
  mutateTobyRow('/api/toby/restore', { row: Number(rowNum), company }, `↩️ Restored ${company} to your To Apply queue!`, 'to_apply');
}

async function checkTobyQueueLinks({ force = false, silent = false } = {}) {
  const queue = (toby.queue_preview || []).filter((j) => j?.row && j?.url);
  if (!queue.length) {
    if (!silent) showToast('✨ Your To Apply queue is empty — nothing to check!', 3000);
    return;
  }
  if (tobyLinkCheckInFlight) return;
  tobyLinkCheckInFlight = true;
  if (selectedDrawer === 'toby') renderDrawer({ force: true });

  let resp = null;
  const payload = {
    jobs: queue.slice(0, 60).map((j) => ({ row: Number(j.row), url: j.url })),
    force: Boolean(force),
  };
  for (const base of getCloudApiBases()) {
    try {
      const r = await fetchWithTimeout(
        `${base}/api/toby/check-links`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        35000,
      );
      if (r.ok) {
        resp = await r.json();
        if (resp?.ok) break;
      }
    } catch {}
  }

  tobyLinkCheckInFlight = false;
  if (resp?.ok && resp.results) {
    tobyLinkCheckLastAt = Date.now();
    tobyLinkHealth = { ...tobyLinkHealth, ...resp.results };
    try {
      sessionStorage.setItem('toby_link_health_v1', JSON.stringify(tobyLinkHealth));
    } catch {}
    const s = resp.summary || {};
    const closedCnt = Number(s.closed || 0);
    if (!silent) {
      showToast(
        closedCnt > 0
          ? `🚫 Found ${closedCnt} closed posting${closedCnt === 1 ? '' : 's'} (${s.open || 0} open, ${s.unknown || 0} login-gated).`
          : `✅ Checked ${resp.checked_count || 0} links — no closed postings found!`,
        5200,
      );
      playSoftChime(closedCnt > 0 ? 440 : 659.25);
    } else if (closedCnt > 0) {
      showToast(`🚫 Heads up: ${closedCnt} queued job${closedCnt === 1 ? ' has' : 's have'} closed — click 🧹 Skip All Closed to clean your queue!`, 5500);
    }
  } else if (!silent) {
    showToast('⚠️ Could not check job links right now — Render may be waking up. Try again in 20s.', 4500);
  }
  if (selectedDrawer === 'toby') renderDrawer({ force: true });
}

async function skipClosedTobyJobs() {
  const closedRows = (toby.queue_preview || [])
    .filter((j) => tobyLinkHealth[String(j.row)]?.status === 'closed')
    .map((j) => Number(j.row))
    .filter((r) => r >= 2);
  if (!closedRows.length) {
    showToast('✨ No closed postings left to clear!', 3000);
    return;
  }
  showToast(`🧹 Clearing ${closedRows.length} closed posting${closedRows.length === 1 ? '' : 's'} from your Live Sheet...`, 4000);
  for (const base of getCloudApiBases()) {
    try {
      const r = await fetchWithTimeout(
        `${base}/api/toby/skip-batch`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rows: closedRows, reason: 'Posting closed' }),
        },
        20000,
      );
      if (r.ok) {
        const data = await r.json();
        closedRows.forEach((row) => {
          delete tobyLinkHealth[String(row)];
        });
        try {
          sessionStorage.setItem('toby_link_health_v1', JSON.stringify(tobyLinkHealth));
        } catch {}
        if (data?.snapshot) applyUnifiedLoftSnapshot(data.snapshot);
        showToast(`✅ ${data.message || `Skipped ${closedRows.length} closed postings!`}`, 4800);
        playSoftChime(659.25);
        if (selectedDrawer === 'toby') renderDrawer({ force: true });
        return;
      }
    } catch {}
  }
  showToast('⚠️ Could not batch-skip closed jobs — please retry in a moment.', 4200);
}

function setTobyRowStatus(rowNum, company, newStatus) {
  const low = String(newStatus || '').toLowerCase();
  const bucket = low === 'skipped' ? 'skipped' : low === 'to apply' ? 'to_apply' : 'applied';
  if (low === 'interview' || low === 'offer') {
    triggerConfettiCelebration(`🎉 ${newStatus.toUpperCase()} at ${company}!!`);
  }
  mutateTobyRow(
    '/api/toby/set-status',
    { row: Number(rowNum), company, status: newStatus },
    `✅ Updated ${company} status to ${newStatus}!`,
    bucket,
  );
}

function getInlinePdfUrl(rawUrl) {
  if (!rawUrl) return '';
  const base = bridgeBaseUrl || (IS_GITHUB_PAGES ? 'https://jobagent-inj9.onrender.com' : '');
  return `${base}/api/toby/pdf?url=${encodeURIComponent(rawUrl)}`;
}

async function retailorExistingJob(job, triggerBtn = null, customInstructions = '') {
  if (!job?.url) {
    showToast('⚠️ Missing job URL for re-tailoring.', 3200);
    return;
  }
  const origTxt = triggerBtn ? triggerBtn.textContent : '';
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = '⏳ ~15s...';
  }
  const tweakClean = String(customInstructions || '').trim();
  showToast(
    tweakClean
      ? `✨ Applying your tweak for ${job.company} & re-rendering 1-page PDFs (~15s)...`
      : `✨ Lauren is re-tailoring ${job.company} with plain-English CL + 100% ATS resume...`,
    8500,
  );
  let resp = null;
  for (const base of getCloudApiBases()) {
    try {
      const r = await fetchWithTimeout(
        `${base}/api/lauren/tailor-single`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: job.url,
            company: job.company || '',
            title: job.title || '',
            location: job.location || '',
            custom_instructions: tweakClean,
            compact: true,
          }),
        },
        115000,
      );
      resp = await r.json();
      if (r.ok && resp?.ok) break;
    } catch {}
  }
  if (triggerBtn) {
    triggerBtn.disabled = false;
    triggerBtn.textContent = origTxt;
  }
  if (resp?.ok && resp.job) {
    showToast(`✅ Re-tailored ${resp.job.company} (ATS ${resp.job.ats_match_pct}%)!`, 5500);
    playSoftChime(783.99);
    await syncLoftFromSheet(true, false);
    if (pdfPreviewState && Number(pdfPreviewState.job?.row) === Number(resp.job.row)) {
      pdfPreviewState.job = { ...pdfPreviewState.job, ...resp.job };
      pdfPreviewState.tweakDraft = '';
      pdfPreviewState.atsMatched = Array.isArray(resp.ats_matched_keywords) ? resp.ats_matched_keywords : [];
      pdfPreviewState.atsMissing = Array.isArray(resp.ats_missing_truthful) ? resp.ats_missing_truthful : [];
      pdfPreviewState.cacheBust = Date.now();
      renderPdfPreviewModal();
    }
  } else {
    showToast(`⚠️ ${resp?.error || 'Could not re-tailor that URL right now — open the job page and click ✨ Tailor This Page in Chrome!'}`, 6000);
  }
}

async function openOutreachDmModal(job, { force = false, angle = '' } = {}) {
  if (!job?.company) return;
  const key = `${job.row || 0}::${job.company}::${angle.trim().toLowerCase()}`;
  const cached = !force ? dmDraftCache[key] : null;
  dmModalState = {
    job,
    loading: !cached,
    alumni_note: cached?.alumni_note || '',
    recruiter_note: cached?.recruiter_note || '',
    followup_note: cached?.followup_note || '',
    angle: angle || dmModalState?.angle || '',
    source: cached?.source || '',
  };
  renderOutreachDmModal();
  if (cached) return;

  let resp = null;
  for (const base of getCloudApiBases()) {
    try {
      const r = await fetchWithTimeout(
        `${base}/api/toby/outreach-dm`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            company: job.company || '',
            title: job.title || '',
            track: job.track || '',
            is_christian_org: Boolean(job.is_christian_org),
            angle: angle || '',
            force: Boolean(force),
          }),
        },
        22000,
      );
      if (r.ok) {
        resp = await r.json();
        if (resp?.ok) break;
      }
    } catch {}
  }

  if (!dmModalState || dmModalState.job?.row !== job.row) return;
  if (resp?.ok) {
    dmDraftCache[key] = resp;
    dmModalState.loading = false;
    dmModalState.alumni_note = resp.alumni_note || '';
    dmModalState.recruiter_note = resp.recruiter_note || '';
    dmModalState.followup_note = resp.followup_note || '';
    dmModalState.source = resp.source || '';
  } else {
    dmModalState.loading = false;
    dmModalState.alumni_note = `Hi! Fellow Wolfpack member here finishing my Master of Engineering Management at NC State (May 2027). I just applied for the ${job.title || 'role'} at ${job.company} and would love to connect and hear about your experience on the team!`;
    dmModalState.recruiter_note = `Hi! I am finishing my Master of Engineering Management at NC State (May 2027, 4 yrs SWE and ops background) and just applied for the ${job.title || 'role'} at ${job.company}. Would love to connect!`;
    dmModalState.followup_note = `Thanks for connecting! I recently applied for the ${job.title || 'role'} at ${job.company} and would love a quick 10 minute chat whenever you have a spare moment.`;
    dmModalState.source = 'offline-fallback';
  }
  renderOutreachDmModal();
}

function renderOutreachDmModal() {
  const backdrop = document.getElementById('dm-modal-backdrop');
  if (!backdrop) return;
  if (!dmModalState || !dmModalState.job) {
    backdrop.style.display = 'none';
    backdrop.innerHTML = '';
    return;
  }
  const { job, loading, alumni_note, recruiter_note, followup_note, angle, source } = dmModalState;
  const ncsuLi = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${job.company} North Carolina State University`)}`;
  const recLi = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${job.company} Recruiter OR Hiring Manager`)}`;
  const teamLi = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${job.company} ${String(job.title || 'Product Manager').split(/[-,(]/)[0].trim()}`)}`;

  backdrop.style.display = 'flex';
  backdrop.innerHTML = `
    <div class="dm-modal" role="dialog" aria-label="Referral Outreach DMs">
      <div class="funnel-head">
        <div>
          <div class="funnel-title" style="font-size:18px;">💬 Referral &amp; Alumni Outreach — ${esc(job.company)}</div>
          <div class="funnel-sub">${esc(job.title || '')} • Ready-to-paste &lt;300 char LinkedIn notes${source ? ` (${esc(source)})` : ''}</div>
        </div>
        <button id="dm-close-btn" class="close-btn" aria-label="Close">✕</button>
      </div>

      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <a class="mini-link primary" href="${esc(ncsuLi)}" target="_blank" rel="noreferrer">🎓 NC State Alumni ↗</a>
        <a class="mini-link pdf" href="${esc(recLi)}" target="_blank" rel="noreferrer">🤝 Recruiters &amp; HMs ↗</a>
        <a class="mini-link" href="${esc(teamLi)}" target="_blank" rel="noreferrer">💼 Team Peers ↗</a>
      </div>

      <div class="pdf-tweak-row">
        <input id="dm-angle-input" class="pdf-tweak-input" type="text" placeholder="Optional custom angle (e.g. mention NexaFlow project or church ministry)..." value="${esc(angle || '')}" />
        <button id="dm-regen-btn" class="mini-link lauren-primary" ${loading ? 'disabled' : ''}>${loading ? '⏳ Drafting...' : '🔄 Regenerate'}</button>
      </div>

      ${
        loading
          ? '<div class="future-box">✨ Drafting personalized Wolfpack Alumni &amp; Recruiter LinkedIn notes...</div>'
          : `
            <div class="dm-card">
              <div class="dm-card-head">
                <span>🎓 NC State Alumni Connection Note</span>
                <span id="dm-alumni-cnt" class="dm-char-count ${alumni_note.length > 300 ? 'over' : ''}">${alumni_note.length}/300 chars</span>
              </div>
              <textarea id="dm-alumni-ta" class="dm-textarea">${esc(alumni_note)}</textarea>
              <div style="display:flex;justify-content:flex-end;">
                <button id="dm-copy-alumni" class="mini-link primary">📋 Copy Alumni Note</button>
              </div>
            </div>

            <div class="dm-card">
              <div class="dm-card-head">
                <span>🤝 Recruiter / Hiring Manager Note</span>
                <span id="dm-rec-cnt" class="dm-char-count ${recruiter_note.length > 300 ? 'over' : ''}">${recruiter_note.length}/300 chars</span>
              </div>
              <textarea id="dm-rec-ta" class="dm-textarea">${esc(recruiter_note)}</textarea>
              <div style="display:flex;justify-content:flex-end;">
                <button id="dm-copy-rec" class="mini-link pdf">📋 Copy Recruiter Note</button>
              </div>
            </div>

            <div class="dm-card">
              <div class="dm-card-head">
                <span>☕ After-Connect Follow-Up</span>
                <span class="dm-char-count">Send after they accept</span>
              </div>
              <textarea id="dm-follow-ta" class="dm-textarea">${esc(followup_note)}</textarea>
              <div style="display:flex;justify-content:flex-end;">
                <button id="dm-copy-follow" class="mini-link">📋 Copy Follow-Up</button>
              </div>
            </div>
          `
      }
    </div>
  `;

  document.getElementById('dm-close-btn')?.addEventListener('click', () => {
    dmModalState = null;
    renderOutreachDmModal();
  });
  document.getElementById('dm-regen-btn')?.addEventListener('click', () => {
    const ang = (document.getElementById('dm-angle-input')?.value || '').trim();
    openOutreachDmModal(job, { force: true, angle: ang });
  });
  const bindCopy = (btnId, taId, cntId, label) => {
    const ta = document.getElementById(taId);
    const cnt = cntId ? document.getElementById(cntId) : null;
    ta?.addEventListener('input', () => {
      if (cnt) {
        cnt.textContent = `${ta.value.length}/300 chars`;
        cnt.classList.toggle('over', ta.value.length > 300);
      }
    });
    document.getElementById(btnId)?.addEventListener('click', async () => {
      const txt = (ta?.value || '').trim();
      if (!txt) return;
      try {
        await navigator.clipboard.writeText(txt);
        showToast(`📋 Copied ${label} (${txt.length} chars) — paste right into LinkedIn!`, 3500);
        playSoftChime(783.99);
      } catch {
        ta?.select();
        document.execCommand('copy');
        showToast(`📋 Copied ${label}!`, 3000);
      }
    });
  };
  bindCopy('dm-copy-alumni', 'dm-alumni-ta', 'dm-alumni-cnt', 'Alumni Note');
  bindCopy('dm-copy-rec', 'dm-rec-ta', 'dm-rec-cnt', 'Recruiter Note');
  bindCopy('dm-copy-follow', 'dm-follow-ta', null, 'Follow-Up Message');
}

function renderPdfPreviewModal() {
  const backdrop = document.getElementById('pdf-modal-backdrop');
  if (!backdrop) return;
  if (!pdfPreviewState || !pdfPreviewState.job) {
    backdrop.style.display = 'none';
    backdrop.innerHTML = '';
    return;
  }
  const { job, tab, tweakDraft = '', atsMatched = [], atsMissing = [], cacheBust = 0 } = pdfPreviewState;
  const resUrl = job.resume_url || job.resume_drive_url || '';
  const clUrl = job.cover_letter_url || job.cover_letter_drive_url || '';
  const activeTab = tab === 'cl' && clUrl ? 'cl' : resUrl ? 'resume' : 'cl';
  const activeRaw = activeTab === 'cl' ? clUrl : resUrl;
  const baseFrame = activeRaw ? getInlinePdfUrl(activeRaw) : '';
  const frameUrl = baseFrame ? `${baseFrame}${cacheBust ? `&v=${cacheBust}` : ''}` : '';

  backdrop.style.display = 'flex';
  backdrop.innerHTML = `
    <div class="pdf-modal" role="dialog" aria-label="PDF Preview">
      <div class="pdf-modal-head">
        <div style="min-width:0;">
          <div style="font-family:'Fredoka',sans-serif;font-size:16px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${job.is_christian_org ? '✝️ ' : ''}${esc(job.company)} — ${esc(job.title)}
          </div>
          <div style="font-size:11px;font-weight:700;color:var(--muted);">
            Fit ${esc(job.match_score)}/10 • ${esc(formatAtsBadge(job.ats_match_pct, job.tier))}${job.h1b_note ? ` • ${esc(job.h1b_note.slice(0, 70))}` : ''}
          </div>
        </div>
        <div class="pdf-modal-tabs">
          ${resUrl ? `<button id="pdf-tab-res" class="mini-link ${activeTab === 'resume' ? 'primary' : ''}">📄 Resume</button>` : ''}
          ${clUrl ? `<button id="pdf-tab-cl" class="mini-link ${activeTab === 'cl' ? 'primary' : ''}">✉️ Cover Letter</button>` : ''}
          ${activeRaw ? `<button id="pdf-dl-active" class="mini-link pdf">⬇ Download</button>` : ''}
          ${job.url ? `<a class="mini-link" href="${esc(job.url)}" target="_blank" rel="noreferrer">Open Job ↗</a>` : ''}
          <button id="pdf-close-btn" class="close-btn" aria-label="Close">✕</button>
        </div>
      </div>
      ${
        job.url
          ? `<div class="pdf-tweak-bar">
               <div class="pdf-tweak-row">
                 <input id="pdf-tweak-input" class="pdf-tweak-input" type="text" placeholder="Guided tweak (e.g. Emphasize NexaFlow, mention worship/pastoral care, add SQL focus)..." value="${esc(tweakDraft)}" />
                 <button id="pdf-retailor-btn" class="mini-link lauren-primary" title="Apply tweak and regenerate Resume + Cover Letter PDFs in place (~15s)">✨ Tweak &amp; Re-Render</button>
               </div>
               <div class="pdf-tweak-chips">
                 <span style="font-size:10.5px;font-weight:800;color:var(--muted);">Quick add:</span>
                 <button class="tweak-chip" data-tweak="Feature NexaFlow Logistics supply chain project prominently">+ NexaFlow</button>
                 <button class="tweak-chip" data-tweak="Naturally highlight Raleigh church worship and pastoral care community service in the cover letter">+ Faith/Ministry</button>
                 <button class="tweak-chip" data-tweak="Emphasize SQL, KPI dashboards, A/B testing, and data analytics impact">+ Analytics/SQL</button>
                 <button class="tweak-chip" data-tweak="Keep the cover letter extra concise (~185 words), warm, and conversational">+ Concise CL</button>
               </div>
               ${
                 atsMatched.length > 0
                   ? `<div class="pdf-ats-strip">✅ ATS Matched: ${esc(atsMatched.slice(0, 10).join(', '))}${atsMissing.length ? ` • ⚠️ Check: ${esc(atsMissing.slice(0, 4).join(', '))}` : ''}</div>`
                   : ''
               }
             </div>`
          : ''
      }
      <div class="pdf-modal-frame-wrap">
        ${frameUrl ? `<iframe class="pdf-modal-frame" src="${esc(frameUrl)}" title="PDF Document Preview"></iframe>` : '<div style="padding:32px;color:#fff;text-align:center;">No PDF attached to this row yet. Click ✨ Tweak &amp; Re-Render above!</div>'}
      </div>
    </div>
  `;

  document.getElementById('pdf-close-btn')?.addEventListener('click', () => {
    pdfPreviewState = null;
    renderPdfPreviewModal();
  });
  document.getElementById('pdf-tab-res')?.addEventListener('click', () => {
    pdfPreviewState.tab = 'resume';
    renderPdfPreviewModal();
  });
  document.getElementById('pdf-tab-cl')?.addEventListener('click', () => {
    pdfPreviewState.tab = 'cl';
    renderPdfPreviewModal();
  });
  document.getElementById('pdf-dl-active')?.addEventListener('click', (e) => {
    downloadTobyPdf(activeRaw, '', e.currentTarget);
  });
  const tweakInp = document.getElementById('pdf-tweak-input');
  tweakInp?.addEventListener('input', () => {
    if (pdfPreviewState) pdfPreviewState.tweakDraft = tweakInp.value;
  });
  backdrop.querySelectorAll('.tweak-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      if (!tweakInp) return;
      const add = chip.dataset.tweak || '';
      const cur = tweakInp.value.trim();
      tweakInp.value = cur ? `${cur}; ${add}` : add;
      if (pdfPreviewState) pdfPreviewState.tweakDraft = tweakInp.value;
      tweakInp.focus();
    });
  });
  document.getElementById('pdf-retailor-btn')?.addEventListener('click', (e) => {
    const customInst = (document.getElementById('pdf-tweak-input')?.value || '').trim();
    retailorExistingJob(job, e.currentTarget, customInst);
  });
}

function formatDateGroupLabel(isoDate) {
  if (!isoDate) return 'Earlier';
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
    const todayIso = fmt.format(new Date());
    const yestIso = fmt.format(new Date(Date.now() - 86400000));
    const parts = String(isoDate).slice(0, 10).split('-');
    const pretty = parts.length === 3
      ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
      : isoDate;
    if (isoDate === todayIso) return `Today • ${pretty}`;
    if (isoDate === yestIso) return `Yesterday • ${pretty}`;
    return pretty;
  } catch {
    return isoDate;
  }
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

function _computeDrawerRenderSig() {
  if (!selectedDrawer) return 'closed';
  const extActive = isTobyExtensionInstalled();
  if (selectedDrawer === 'toby') {
    const arr =
      tobyTab === 'applied'
        ? toby.applied_jobs || []
        : tobyTab === 'skipped'
          ? toby.skipped_jobs || []
          : toby.queue_preview || [];
    const itemsSig = arr.map((j) => `${j.row}:${j.status}:${j.bucket}:${tobyLinkHealth[String(j.row)]?.status || ''}`).join(',');
    return `toby|${loftLiveSynced}|${extActive}|${tobyTab}|${tobyCategory}|${tobySort}|${tobyAtsFilter}|${tobySearch}|${tobyHideClosed}|${tobyLinkCheckInFlight}|${toby.metrics?.queue_count}|${toby.metrics?.submitted_total}|${toby.metrics?.skipped_count}|${itemsSig}`;
  }
  if (selectedDrawer === 'lauren') {
    const arr = laurenTab === 'all' ? lauren.all_jobs || [] : lauren.recent_jobs || [];
    const itemsSig = arr.map((j) => `${j.row}:${j.status}:${j.bucket}`).join(',');
    return `lauren|${loftLiveSynced}|${liveRunActive}|${laurenTab}|${laurenSearch}|${lauren.last_run_date}|${lauren.metrics?.total_tracked}|${itemsSig}`;
  }
  return `desk3|${selectedDrawer}`;
}

function renderDrawer(opts = {}) {
  const { resetScroll = false, force = true } = opts || {};
  const drawer = document.getElementById('drawer');
  if (!selectedDrawer) {
    drawer.style.display = 'none';
    drawer.className = 'drawer';
    const veil = document.getElementById('drawer-veil');
    if (veil) veil.style.display = 'none';
    lastDrawerRenderSig = 'closed';
    return;
  }

  const nextSig = `${_computeDrawerRenderSig()}|wide=${drawerWide}`;
  const veil = document.getElementById('drawer-veil');
  if (!force && nextSig === lastDrawerRenderSig && drawer.style.display === 'flex') {
    // Nothing in the drawer list changed — only refresh the sync timestamp pill in-place without touching scroll!
    const syncEl = drawer.querySelector('.sync-pill');
    if (syncEl && loftLiveSynced) {
      syncEl.classList.remove('syncing');
      syncEl.textContent = `🟢 Live Sheet • Synced ${lastSheetSyncLabel || 'just now'}`;
    }
    return;
  }

  // Preserve current scroll positions before re-rendering DOM so background updates never snap to top!
  const prevDrawerScroll = resetScroll ? 0 : drawer.scrollTop || 0;
  const prevBodyScroll = resetScroll ? 0 : drawer.querySelector('.drawer-body')?.scrollTop || 0;
  const prevListScroll = resetScroll ? 0 : drawer.querySelector('.job-list')?.scrollTop || 0;

  lastDrawerRenderSig = nextSig;
  drawer.style.display = 'flex';
  drawer.className = `drawer ${selectedDrawer === 'toby' ? 'theme-toby' : selectedDrawer === 'lauren' ? 'theme-lauren' : ''}${drawerWide ? ' wide' : ''}`;
  if (veil) veil.style.display = drawerWide || window.innerWidth <= 768 ? 'block' : 'none';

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

    let lastLaurenDate = '';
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
            const dateKey = String(job.date_found || '').slice(0, 10);
            let dividerHtml = '';
            if (laurenTab === 'all' && dateKey && dateKey !== lastLaurenDate) {
              lastLaurenDate = dateKey;
              dividerHtml = `<div class="date-divider"><span class="date-divider-pill">📅 ${esc(formatDateGroupLabel(dateKey))}</span></div>`;
            }
            const hasPdfs = Boolean(job.resume_drive_url || job.cover_letter_drive_url);
            const atsPlat = detectAtsPlatform(job.url);
            return `${dividerHtml}
              <div class="job-item${isRejected ? ' is-rejected' : ''}">
                <div class="job-top">
                  <span class="job-company">${esc(job.company)}${job.is_christian_org ? '<span class="faith-badge">✝️ Faith</span>' : ''}${job.nc_local ? '<span class="nc-badge">📍 NC</span>' : ''}</span>
                  <span class="job-badge ${stretchCls}">${esc(job.match_score)}/10 • ${esc(atsLabel)}</span>
                </div>
                <div class="job-title">${esc(job.title)}</div>
                <div class="job-meta-row">
                  <span class="status-chip ${esc(chipCls)}">${esc(statusText)}</span>
                  <span class="ats-pill ${esc(atsPlat.cls)}">${atsPlat.icon} ${esc(atsPlat.label)}</span>
                  ${job.date_found ? `<span>📅 ${esc(job.date_found)}</span>` : ''}
                  ${job.location ? `<span>• ${esc(String(job.location).slice(0, 38))}</span>` : ''}
                </div>
                <div class="job-actions">
                  <button class="mini-link primary lauren-toby-btn" data-row="${esc(job.row || 0)}">🧠 Fill with Toby</button>
                  <a class="mini-link" href="${esc(job.url)}" target="_blank" rel="noreferrer">Open ↗</a>
                  ${hasPdfs ? `<button class="mini-link pdf toby-preview-btn" data-row="${esc(job.row || 0)}">👁 Preview</button>` : ''}
                  ${job.resume_drive_url ? `<button class="mini-link pdf toby-dl-btn" data-pdf-url="${esc(job.resume_drive_url)}" data-pdf-name="${esc(fb.res)}">⬇ Resume</button>` : ''}
                  ${job.cover_letter_drive_url ? `<button class="mini-link pdf toby-dl-btn" data-pdf-url="${esc(job.cover_letter_drive_url)}" data-pdf-name="${esc(fb.cl)}">⬇ CL</button>` : ''}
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
          <button id="drawer-wide-btn" class="close-btn" title="${drawerWide ? 'Compact view (W)' : 'Wide 2-column view (W)'}">${drawerWide ? '⤡' : '⤢'}</button>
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

        <div class="tailor-url-box">
          <input id="lauren-tailor-url-input" class="drawer-search" type="url" placeholder="Paste any job URL to tailor 1-click..." />
          <button id="lauren-tailor-url-btn" class="mini-link lauren-primary" style="padding:7px 11px;white-space:nowrap;">✨ Tailor</button>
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

    const atsCounts = {
      greenhouse: 0,
      workday: 0,
      linkedin: 0,
      handshake: 0,
      ashby: 0,
      lever: 0,
      smartrecruiters: 0,
      bamboohr: 0,
      workable: 0,
      icims: 0,
      oracle: 0,
      other: 0,
    };
    catList.forEach((j) => {
      const k = detectAtsPlatform(j.url).key;
      atsCounts[k] = (atsCounts[k] || 0) + 1;
    });

    const atsFiltered =
      tobyAtsFilter === 'all' ? catList : catList.filter((j) => detectAtsPlatform(j.url).key === tobyAtsFilter);

    const q = tobySearch.trim().toLowerCase();
    let list = q
      ? atsFiltered.filter((j) => `${j.company} ${j.title} ${j.location} ${j.track} ${detectAtsPlatform(j.url).label}`.toLowerCase().includes(q))
      : [...atsFiltered];

    const isJobClosed = (j) => tobyTab === 'to_apply' && tobyLinkHealth[String(j.row)]?.status === 'closed';
    const totalClosedInQueue = (toby.queue_preview || []).filter((j) => tobyLinkHealth[String(j.row)]?.status === 'closed').length;
    const catClosedCount = catList.filter((j) => tobyLinkHealth[String(j.row)]?.status === 'closed').length;

    if (tobyTab === 'to_apply' && tobyHideClosed) {
      list = list.filter((j) => !isJobClosed(j));
    }

    if (tobySort === 'fit') {
      list.sort(
        (a, b) =>
          (isJobClosed(a) ? 1 : 0) - (isJobClosed(b) ? 1 : 0) ||
          (b.is_christian_org ? 1 : 0) - (a.is_christian_org ? 1 : 0) ||
          (parseFloat(b.match_score) || 0) - (parseFloat(a.match_score) || 0),
      );
    } else if (tobySort === 'newest') {
      list.sort(
        (a, b) =>
          (isJobClosed(a) ? 1 : 0) - (isJobClosed(b) ? 1 : 0) ||
          String(b.date_found || '').localeCompare(String(a.date_found || '')) ||
          Number(b.row) - Number(a.row),
      );
    } else if (tobySort === 'ats') {
      list.sort(
        (a, b) =>
          (isJobClosed(a) ? 1 : 0) - (isJobClosed(b) ? 1 : 0) ||
          (Number(b.ats_match_pct) || 0) - (Number(a.ats_match_pct) || 0),
      );
    }

    const activeCatLabel =
      tobyCategory === 'faith' ? 'Faith-Based' : tobyCategory === 'nc' ? 'North Carolina' : 'Other';
    const topBtnLabel =
      tobyCategory === 'faith'
        ? '🧠 AI-Fill Top Faith Match'
        : tobyCategory === 'nc'
          ? '🧠 AI-Fill Top NC Match'
          : '🧠 AI-Fill Top Role Now';
    const topTargetJob =
      list.find((j) => !isJobClosed(j)) ||
      (toby.queue_preview || []).find((j) => tobyLinkHealth[String(j.row)]?.status !== 'closed') ||
      list[0] ||
      (toby.queue_preview || [])[0] ||
      null;

    let emptyStateHtml = `<div class="future-box">No ${esc(activeCatLabel)} roles in "${esc(tobyTab.replace('_', ' '))}" right now.`;
    if (tobyCategory === 'faith' && ncJobs.length > 0) {
      emptyStateHtml += `<br><button class="mini-link primary toby-cat-jump" data-jump-cat="nc" style="margin-top:8px;">📍 Jump to North Carolina (${ncJobs.length})</button>`;
    } else if ((tobyCategory === 'faith' || tobyCategory === 'nc') && otherJobs.length > 0) {
      emptyStateHtml += `<br><button class="mini-link primary toby-cat-jump" data-jump-cat="other" style="margin-top:8px;">🌐 Jump to Other Roles (${otherJobs.length})</button>`;
    }
    emptyStateHtml += '</div>';

    let lastTobyDate = '';
    const queueHtml = !loftLiveSynced
      ? '<div class="future-box">⏳ Syncing your live Google Sheet queue...</div>'
      : list
          .map((job) => {
            const stretchCls = String(job.tier || '').includes('Stretch') ? 'stretch' : '';
            const fb = pdfFallbacks(job);
            const isToApply = tobyTab === 'to_apply';
            const isAppliedTab = tobyTab === 'applied';
            const rawStatus = String(job.status || 'Applied').trim();
            const stLow = rawStatus.toLowerCase();
            const isRejected = stLow === 'rejected';
            const statusSelectCls = isRejected
              ? 'st-rejected'
              : stLow === 'interview'
                ? 'st-interview'
                : stLow === 'assessment'
                  ? 'st-assessment'
                  : stLow === 'offer'
                    ? 'st-offer'
                    : stLow === 'withdrawn'
                      ? 'st-withdrawn'
                      : '';
            const dateKey = String(job.date_found || '').slice(0, 10);
            let dividerHtml = '';
            if (tobySort === 'newest' && dateKey && dateKey !== lastTobyDate) {
              lastTobyDate = dateKey;
              dividerHtml = `<div class="date-divider"><span class="date-divider-pill">📅 ${esc(formatDateGroupLabel(dateKey))}</span></div>`;
            }
            const hasPdfs = Boolean(job.resume_url || job.cover_letter_url);
            const atsPlat = detectAtsPlatform(job.url);
            const linkHealth = isToApply ? tobyLinkHealth[String(job.row)] || null : null;
            const isClosedCard = linkHealth?.status === 'closed';
            const ncsuLi = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${job.company} North Carolina State University`)}`;
            const recLi = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${job.company} Recruiter OR Hiring Manager`)}`;
            const statusOpts = ['Applied', 'Assessment', 'Interview', 'Offer', 'Rejected', 'Withdrawn', 'To Apply']
              .map((s) => `<option value="${s}" ${rawStatus.toLowerCase() === s.toLowerCase() ? 'selected' : ''}>${s}</option>`)
              .join('');
            return `${dividerHtml}
              <div class="job-item${isRejected ? ' is-rejected' : ''}${isClosedCard ? ' is-closed' : ''}">
                <div class="job-top">
                  <span class="job-company">${esc(job.company)}${job.is_christian_org ? '<span class="faith-badge">✝️ Faith</span>' : ''}${job.nc_local ? '<span class="nc-badge">📍 NC</span>' : ''}${isClosedCard ? `<span class="closed-pill" title="${esc(linkHealth.reason || 'Posting closed')}">🚫 Closed</span>` : ''}</span>
                  <span class="job-badge ${stretchCls}">${esc(job.match_score)}/10 • ${esc(formatAtsBadge(job.ats_match_pct, job.tier))}</span>
                </div>
                <div class="job-title">${esc(job.title)}</div>
                <div class="job-meta-row">
                  <span class="ats-pill ${esc(atsPlat.cls)}">${atsPlat.icon} ${esc(atsPlat.label)}</span>
                  ${job.date_found ? `<span>📅 ${esc(job.date_found)}</span>` : ''}
                  ${job.location ? `<span>• ${esc(String(job.location).slice(0, 38))}</span>` : ''}
                  ${isClosedCard && linkHealth?.reason ? `<span class="closed-reason">• ${esc(linkHealth.reason)}</span>` : ''}
                </div>
                ${
                  job.h1b_note || job.last_email
                    ? `<div class="job-extra-details">
                         ${job.h1b_note ? `<div>🛂 ${esc(String(job.h1b_note).slice(0, 95))}</div>` : ''}
                         ${isAppliedTab && job.last_email ? `<div>📬 ${esc(String(job.last_email).slice(0, 95))}</div>` : ''}
                       </div>`
                    : ''
                }
                <div class="job-actions">
                  ${
                    isToApply
                      ? `<button class="mini-link primary toby-prep-btn" data-row="${esc(job.row || 0)}">🧠 Fill with Toby</button>
                         <button class="mini-link done toby-done-btn" data-row="${esc(job.row || 0)}" data-company="${esc(job.company)}" data-title="${esc(job.title)}" data-url="${esc(job.url || '')}">✓ Applied</button>
                         <button class="mini-link skip toby-skip-btn" data-row="${esc(job.row || 0)}" data-company="${esc(job.company)}">✕ Skip</button>
                         <button class="mini-link pdf toby-dm-btn" data-row="${esc(job.row || 0)}" title="Draft 1-click NC State Alumni & Recruiter LinkedIn DMs">💬 DM</button>`
                      : isAppliedTab
                        ? `<select class="status-select ${statusSelectCls} toby-status-select" data-row="${esc(job.row || 0)}" data-company="${esc(job.company)}" title="Update status in Live Google Sheet">${statusOpts}</select>
                           <button class="mini-link primary toby-dm-btn" data-row="${esc(job.row || 0)}" title="Draft 1-click NC State Alumni & Recruiter LinkedIn DMs">💬 Copy DM</button>
                           <a class="mini-link pdf" href="${esc(ncsuLi)}" target="_blank" rel="noreferrer" title="Find NC State Alumni at ${esc(job.company)}">🎓 Alumni ↗</a>
                           <a class="mini-link" href="${esc(recLi)}" target="_blank" rel="noreferrer" title="Find Recruiters / Hiring Managers">🤝 Recruiter ↗</a>
                           <a class="mini-link" href="${esc(job.url)}" target="_blank" rel="noreferrer">Open ↗</a>`
                        : `<span class="status-chip skipped">⏭ Skipped</span>
                           <button class="mini-link skip toby-restore-btn" data-row="${esc(job.row || 0)}" data-company="${esc(job.company)}">↩ Move to Queue</button>
                           <a class="mini-link" href="${esc(job.url)}" target="_blank" rel="noreferrer">Open ↗</a>`
                  }
                  ${hasPdfs ? `<button class="mini-link pdf toby-preview-btn" data-row="${esc(job.row || 0)}">👁 Preview</button>` : ''}
                  ${job.resume_url ? `<button class="mini-link pdf toby-dl-btn" data-pdf-url="${esc(job.resume_url)}" data-pdf-name="${esc(fb.res)}">⬇ Res</button>` : ''}
                  ${job.cover_letter_url ? `<button class="mini-link pdf toby-dl-btn" data-pdf-url="${esc(job.cover_letter_url)}" data-pdf-name="${esc(fb.cl)}">⬇ CL</button>` : ''}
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
          <button id="drawer-wide-btn" class="close-btn" title="${drawerWide ? 'Compact view (W)' : 'Wide 2-column view (W)'}">${drawerWide ? '⤡' : '⤢'}</button>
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

        <div class="action-links cols-3">
          <a class="action-link sheet" href="${esc(sheetUrl)}" target="_blank" rel="noreferrer">📊 Sheet</a>
          <button id="toby-check-links-btn" class="action-link check-links" style="border:none;cursor:pointer;font:inherit;" ${tobyLinkCheckInFlight ? 'disabled' : ''} title="Check queued links for closed or expired postings">${tobyLinkCheckInFlight ? '⏳ Checking...' : totalClosedInQueue > 0 ? `🚫 ${totalClosedInQueue} Closed` : '🔍 Check Closed'}</button>
          <button id="switch-to-lauren-btn" class="action-link drive" style="border:none;cursor:pointer;font:inherit;">✨ Lauren</button>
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
          <select id="toby-ats-select" class="drawer-sort" title="Filter by ATS / Job Site">
            <option value="all" ${tobyAtsFilter === 'all' ? 'selected' : ''}>All Sites (${catList.length})</option>
            ${atsCounts.greenhouse || tobyAtsFilter === 'greenhouse' ? `<option value="greenhouse" ${tobyAtsFilter === 'greenhouse' ? 'selected' : ''}>🌿 Greenhouse (${atsCounts.greenhouse})</option>` : ''}
            ${atsCounts.workday || tobyAtsFilter === 'workday' ? `<option value="workday" ${tobyAtsFilter === 'workday' ? 'selected' : ''}>⚙️ Workday (${atsCounts.workday})</option>` : ''}
            ${atsCounts.linkedin || tobyAtsFilter === 'linkedin' ? `<option value="linkedin" ${tobyAtsFilter === 'linkedin' ? 'selected' : ''}>💼 LinkedIn (${atsCounts.linkedin})</option>` : ''}
            ${atsCounts.handshake || tobyAtsFilter === 'handshake' ? `<option value="handshake" ${tobyAtsFilter === 'handshake' ? 'selected' : ''}>🤝 Handshake (${atsCounts.handshake})</option>` : ''}
            ${atsCounts.ashby || tobyAtsFilter === 'ashby' ? `<option value="ashby" ${tobyAtsFilter === 'ashby' ? 'selected' : ''}>⚡ Ashby (${atsCounts.ashby})</option>` : ''}
            ${atsCounts.lever || tobyAtsFilter === 'lever' ? `<option value="lever" ${tobyAtsFilter === 'lever' ? 'selected' : ''}>🔧 Lever (${atsCounts.lever})</option>` : ''}
            ${atsCounts.smartrecruiters || tobyAtsFilter === 'smartrecruiters' ? `<option value="smartrecruiters" ${tobyAtsFilter === 'smartrecruiters' ? 'selected' : ''}>📋 SmartRec (${atsCounts.smartrecruiters})</option>` : ''}
            ${atsCounts.bamboohr || tobyAtsFilter === 'bamboohr' ? `<option value="bamboohr" ${tobyAtsFilter === 'bamboohr' ? 'selected' : ''}>🏢 BambooHR (${atsCounts.bamboohr})</option>` : ''}
            ${atsCounts.workable || tobyAtsFilter === 'workable' ? `<option value="workable" ${tobyAtsFilter === 'workable' ? 'selected' : ''}>🧩 Workable (${atsCounts.workable})</option>` : ''}
            ${atsCounts.icims || tobyAtsFilter === 'icims' ? `<option value="icims" ${tobyAtsFilter === 'icims' ? 'selected' : ''}>🏛️ iCIMS (${atsCounts.icims})</option>` : ''}
            ${atsCounts.oracle || tobyAtsFilter === 'oracle' ? `<option value="oracle" ${tobyAtsFilter === 'oracle' ? 'selected' : ''}>☁️ Oracle (${atsCounts.oracle})</option>` : ''}
            ${atsCounts.other || tobyAtsFilter === 'other' ? `<option value="other" ${tobyAtsFilter === 'other' ? 'selected' : ''}>🌐 Other (${atsCounts.other})</option>` : ''}
          </select>
          <select id="toby-sort-select" class="drawer-sort" title="Sort queue">
            <option value="newest" ${tobySort === 'newest' ? 'selected' : ''}>Newest First</option>
            <option value="fit" ${tobySort === 'fit' ? 'selected' : ''}>Best Fit</option>
            <option value="ats" ${tobySort === 'ats' ? 'selected' : ''}>ATS %</option>
          </select>
        </div>

        ${
          tobyTab === 'to_apply' && totalClosedInQueue > 0
            ? `<div class="closed-banner">
                 <div class="closed-banner-text">🚫 <strong>${totalClosedInQueue}</strong> closed posting${totalClosedInQueue === 1 ? '' : 's'} detected${catClosedCount !== totalClosedInQueue ? ` (${catClosedCount} in ${esc(activeCatLabel)})` : ''}</div>
                 <div class="closed-banner-actions">
                   <button id="toby-toggle-closed-btn" class="mini-link">${tobyHideClosed ? '👁 Show' : '🙈 Hide'}</button>
                   <button id="toby-skip-closed-btn" class="mini-link skip">🧹 Skip All Closed (${totalClosedInQueue})</button>
                 </div>
               </div>`
            : ''
        }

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
  document.getElementById('drawer-wide-btn')?.addEventListener('click', () => {
    drawerWide = !drawerWide;
    renderDrawer({ force: true });
    playSoftChime(drawerWide ? 659.25 : 523.25);
  });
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
  document.getElementById('lauren-tailor-url-btn')?.addEventListener('click', async () => {
    const inp = document.getElementById('lauren-tailor-url-input');
    const btn = document.getElementById('lauren-tailor-url-btn');
    const rawUrl = (inp?.value || '').trim();
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
      showToast('Paste a valid https:// job URL first (or click ✨ Tailor This Page in the Chrome extension!).', 4000);
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ ~15s...';
    }
    showToast('✨ Lauren is fetching that job, writing a human cover letter & 100%-ATS resume...', 8000);
    let tailoredResp = null;
    for (const base of getCloudApiBases()) {
      try {
        const res = await fetchWithTimeout(
          `${base}/api/lauren/tailor-single`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: rawUrl, compact: true }),
          },
          110000,
        );
        tailoredResp = await res.json();
        if (res.ok && tailoredResp?.ok) break;
      } catch {}
    }
    if (btn) {
      btn.disabled = false;
      btn.textContent = '✨ Tailor';
    }
    if (tailoredResp?.ok && tailoredResp.job) {
      const j = tailoredResp.job;
      if (inp) inp.value = '';
      showToast(`✅ Tailored ${j.company} — ${j.title} (Row ${j.row} • ATS ${j.ats_match_pct}%)!`, 6500);
      playSoftChime(783.99);
      await syncLoftFromSheet(true, false);
    } else {
      showToast(`⚠️ ${tailoredResp?.error || 'Could not read that URL directly — open it in Chrome and click ✨ Tailor This Page in the extension!'}`, 6500);
    }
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
  document.getElementById('toby-check-links-btn')?.addEventListener('click', () => {
    checkTobyQueueLinks({ force: true, silent: false });
  });
  document.getElementById('toby-toggle-closed-btn')?.addEventListener('click', () => {
    tobyHideClosed = !tobyHideClosed;
    renderDrawer({ force: true });
  });
  document.getElementById('toby-skip-closed-btn')?.addEventListener('click', () => {
    skipClosedTobyJobs();
  });

  // Non-blocking background closed-link check once per 15 min when Toby's To Apply queue is open & synced
  if (
    selectedDrawer === 'toby' &&
    loftLiveSynced &&
    !tobyLinkCheckInFlight &&
    Date.now() - tobyLinkCheckLastAt > 15 * 60 * 1000 &&
    (toby.queue_preview || []).length > 0
  ) {
    tobyLinkCheckLastAt = Date.now();
    setTimeout(() => {
      checkTobyQueueLinks({ force: false, silent: true });
    }, 450);
  }
  drawer.querySelectorAll('[data-lauren-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      laurenTab = btn.dataset.laurenTab;
      renderDrawer({ resetScroll: true });
    });
  });
  drawer.querySelectorAll('[data-toby-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      tobyTab = btn.dataset.tobyTab;
      renderDrawer({ resetScroll: true });
    });
  });
  drawer.querySelectorAll('[data-toby-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      tobyCategory = btn.dataset.tobyCat;
      renderDrawer({ resetScroll: true });
      playSoftChime(tobyCategory === 'faith' ? 659.25 : tobyCategory === 'nc' ? 587.33 : 523.25);
    });
  });
  drawer.querySelectorAll('.toby-cat-jump').forEach((btn) => {
    btn.addEventListener('click', () => {
      tobyCategory = btn.dataset.jumpCat || 'other';
      renderDrawer({ resetScroll: true });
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
  document.getElementById('toby-ats-select')?.addEventListener('change', (e) => {
    tobyAtsFilter = e.target.value;
    renderDrawer({ resetScroll: true });
  });
  document.getElementById('toby-sort-select')?.addEventListener('change', (e) => {
    tobySort = e.target.value;
    renderDrawer({ resetScroll: true });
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
      (toby.applied_jobs || []).find((j) => Number(j.row) === r) ||
      (toby.skipped_jobs || []).find((j) => Number(j.row) === r) ||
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
  drawer.querySelectorAll('.toby-preview-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const job = findJobByRow(btn.dataset.row || 0);
      if (!job) return;
      pdfPreviewState = { job, tab: 'resume', tweakDraft: '', atsMatched: [], atsMissing: [], cacheBust: 0 };
      renderPdfPreviewModal();
      playSoftChime(659.25);
    });
  });
  drawer.querySelectorAll('.toby-dm-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const job = findJobByRow(btn.dataset.row || 0);
      if (!job) return;
      openOutreachDmModal(job);
      playSoftChime(659.25);
    });
  });
  drawer.querySelectorAll('.toby-status-select').forEach((sel) => {
    sel.addEventListener('change', (e) => {
      setTobyRowStatus(sel.dataset.row || 0, sel.dataset.company || '', e.target.value);
    });
  });

  // Restore scroll positions cleanly (unless user explicitly switched tabs/sort)
  const restoreScrolls = () => {
    if (prevDrawerScroll) drawer.scrollTop = prevDrawerScroll;
    const bodyEl = drawer.querySelector('.drawer-body');
    if (bodyEl && prevBodyScroll) bodyEl.scrollTop = prevBodyScroll;
    const listEl = drawer.querySelector('.job-list');
    if (listEl && prevListScroll) listEl.scrollTop = prevListScroll;
  };
  restoreScrolls();
  if (prevDrawerScroll || prevBodyScroll || prevListScroll) {
    requestAnimationFrame(restoreScrolls);
  }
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

document.getElementById('ambient-btn')?.addEventListener('click', () => {
  cycleAmbientMode();
});

document.getElementById('funnel-btn')?.addEventListener('click', () => {
  funnelModalOpen = !funnelModalOpen;
  renderFunnelModal();
  playSoftChime(659.25);
});

document.getElementById('funnel-modal-backdrop')?.addEventListener('click', (e) => {
  if (e.target === e.currentTarget) {
    funnelModalOpen = false;
    renderFunnelModal();
  }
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

document.getElementById('drawer-veil')?.addEventListener('click', () => {
  selectedDrawer = null;
  renderDrawer();
});

document.getElementById('pdf-modal-backdrop')?.addEventListener('click', (e) => {
  if (e.target === e.currentTarget) {
    pdfPreviewState = null;
    renderPdfPreviewModal();
  }
});
document.getElementById('dm-modal-backdrop')?.addEventListener('click', (e) => {
  if (e.target === e.currentTarget) {
    dmModalState = null;
    renderOutreachDmModal();
  }
});

document.getElementById('shortcuts-btn')?.addEventListener('click', () => {
  showToast('⌨️ Shortcuts: T Toby • L Lauren • F Funnel • W Wide Mode • / Search • M Mochi • Esc Close', 6000);
  playSoftChime(587.33);
});

// Mobile Bottom Tab Bar
document.getElementById('mob-lauren-btn')?.addEventListener('click', () => {
  funnelModalOpen = false;
  renderFunnelModal();
  selectedDrawer = selectedDrawer === 'lauren' ? null : 'lauren';
  if (selectedDrawer === 'lauren') {
    setActiveCam('lauren');
    syncLoftFromSheet(false, false);
  }
  renderDrawer({ resetScroll: true });
});
document.getElementById('mob-toby-btn')?.addEventListener('click', () => {
  funnelModalOpen = false;
  renderFunnelModal();
  selectedDrawer = selectedDrawer === 'toby' ? null : 'toby';
  if (selectedDrawer === 'toby') {
    setActiveCam('toby');
    syncLoftFromSheet(false, false);
  }
  renderDrawer({ resetScroll: true });
});
document.getElementById('mob-funnel-btn')?.addEventListener('click', () => {
  selectedDrawer = null;
  renderDrawer();
  funnelModalOpen = !funnelModalOpen;
  renderFunnelModal();
});
document.getElementById('mob-run-btn')?.addEventListener('click', () => {
  triggerRunLaurenNow();
});

// Power-User Keyboard Shortcuts (ignored while typing inside inputs/textareas/selects)
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = (document.activeElement?.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || document.activeElement?.isContentEditable;

  if (e.key === 'Escape') {
    if (dmModalState) {
      dmModalState = null;
      renderOutreachDmModal();
    } else if (pdfPreviewState) {
      pdfPreviewState = null;
      renderPdfPreviewModal();
    } else if (funnelModalOpen) {
      funnelModalOpen = false;
      renderFunnelModal();
    } else if (selectedDrawer) {
      selectedDrawer = null;
      renderDrawer();
    }
    return;
  }
  if (typing) return;

  const k = e.key.toLowerCase();
  if (k === 't') {
    selectedDrawer = selectedDrawer === 'toby' ? null : 'toby';
    if (selectedDrawer === 'toby') {
      setActiveCam('toby');
      syncLoftFromSheet(false, false);
    }
    renderDrawer({ resetScroll: true });
    playSoftChime(622.25);
  } else if (k === 'l') {
    selectedDrawer = selectedDrawer === 'lauren' ? null : 'lauren';
    if (selectedDrawer === 'lauren') {
      setActiveCam('lauren');
      syncLoftFromSheet(false, false);
    }
    renderDrawer({ resetScroll: true });
    playSoftChime(587.33);
  } else if (k === 'f') {
    funnelModalOpen = !funnelModalOpen;
    renderFunnelModal();
    playSoftChime(659.25);
  } else if (k === 'w' && selectedDrawer) {
    drawerWide = !drawerWide;
    renderDrawer({ force: true });
    playSoftChime(drawerWide ? 659.25 : 523.25);
  } else if (k === 'm') {
    sceneCtrl.triggerPetMochi();
    setActiveCam('lounge');
    showMochiToast();
    playSoftChime(740);
  } else if (e.key === '/') {
    const inp = document.getElementById(selectedDrawer === 'lauren' ? 'lauren-search-input' : 'toby-search-input');
    if (inp) {
      e.preventDefault();
      inp.focus();
    }
  } else if (e.key === '?') {
    showToast('⌨️ Shortcuts: T Toby • L Lauren • F Funnel • W Wide Mode • / Search • M Mochi • Esc Close', 6000);
  }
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
        if (selectedDrawer) renderDrawer({ force: false });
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

applyMood('auto', false);
updateRaleighClockAndAutoMood();
setInterval(updateRaleighClockAndAutoMood, 30000);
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
