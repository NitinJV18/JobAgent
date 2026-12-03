import { createCozyOfficeScene } from './scene/buildOfficeScene.js';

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

let lauren = structuredClone(FALLBACK_LAUREN);
let demoState = null;
let idleActivityOverride = null;
let celebrateHoldUntil = 0;
let selectedDrawer = null;
let mochiPets = 0;
let soundOn = true;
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
  if (btn) btn.textContent = `🐱 Mochi (${mochiPets})`;
  showToast(`🐾 Mochi purrs happily! (${mochiPets} ${mochiPets === 1 ? 'pet' : 'pets'})`, 2400);
}

function updateRunButtonUI(running, elapsedSec = 0) {
  const btn = document.getElementById('run-lauren-btn');
  if (!btn) return;
  if (running) {
    const mins = Math.floor(elapsedSec / 60);
    const secs = String(elapsedSec % 60).padStart(2, '0');
    btn.textContent = `⏳ Lauren Working (${mins}:${secs})`;
    btn.classList.add('working');
  } else {
    btn.textContent = localBridgeAvailable ? '▶ Run Lauren Now' : '▶ Watch Lauren Work';
    btn.classList.remove('working');
  }
}

async function triggerRunLaurenNow() {
  // Cancel any demo sequence timers
  demoSequenceTimers.forEach((id) => clearTimeout(id));
  demoSequenceTimers = [];

  if (localBridgeAvailable) {
    try {
      const res = await fetch(`${bridgeBaseUrl}/api/lauren/run`, { method: 'POST' });
      const data = await res.json();
      if (res.status === 202 || data.started) {
        liveRunActive = true;
        demoState = null;
        idleActivityOverride = null;
        updateRunButtonUI(true, 0);
        setActiveCam('lauren');
        showToast('🚀 Lauren started a fresh job scan! Watch her work — your email digest is on the way.', 5500);
        playSoftChime(659.25);
        pollTelemetry();
        return;
      }
      showToast(data.message || data.error || 'Lauren is already working!', 3500);
      return;
    } catch {
      // Fall through to hosted demo walkthrough
    }
  }

  // Hosted static preview fallback (no Render/local bridge): brief walkthrough then return to idle roaming
  showToast('✨ Playing workflow preview! (Open on Render or run start_loft.bat for live runs)', 5500);
  playSoftChime(659.25);
  const steps = [
    { delay: 0, state: 'searching', cam: 'lauren' },
    { delay: 4500, state: 'tailoring', cam: 'lauren' },
    { delay: 9500, state: 'delivering', cam: 'mail' },
    { delay: 14500, state: 'celebrating', cam: 'overview' },
    { delay: 20500, state: null, cam: 'overview' },
  ];
  updateRunButtonUI(true, 0);
  steps.forEach((step, idx) => {
    const tid = setTimeout(() => {
      demoState = step.state;
      if (step.state) idleActivityOverride = null;
      syncThoughtBubble();
      sceneCtrl.setCameraPreset(step.cam);
      if (step.state === 'celebrating') {
        updateRunButtonUI(false);
        playSoftChime(783.99);
      }
    }, step.delay);
    demoSequenceTimers.push(tid);
  });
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
        const atsLabel = job.ats_match_pct ? `${job.ats_match_pct}% ATS` : job.tier;
        return `
          <div class="job-item">
            <div class="job-top">
              <span class="job-company">${esc(job.company)}${job.nc_local ? '<span class="nc-badge">📍 NC</span>' : ''}</span>
              <span class="job-badge ${stretchCls}">${esc(job.match_score)}/10 • ${esc(atsLabel)}</span>
            </div>
            <div class="job-title">${esc(job.title)}</div>
            <div class="job-actions">
              <a class="mini-link primary" href="${esc(job.url)}" target="_blank" rel="noreferrer">Apply ↗</a>
              ${job.resume_drive_url ? `<a class="mini-link pdf" href="${esc(job.resume_drive_url)}" target="_blank" rel="noreferrer">Resume PDF</a>` : ''}
              ${job.cover_letter_drive_url ? `<a class="mini-link pdf" href="${esc(job.cover_letter_drive_url)}" target="_blank" rel="noreferrer">Cover Letter</a>` : ''}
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
          <a class="action-link drive" href="${esc(links.drive_folder)}" target="_blank" rel="noreferrer">📁 Drive PDFs</a>
        </div>
        <div class="section-heading">
          <span>Latest Batch (${esc(lauren.last_run_date || 'Today')})</span>
          <span style="font-size:11px;color:#6c6278">${(lauren.recent_jobs || []).length} roles</span>
        </div>
        <div class="job-list">${jobsHtml || '<div class="future-box">No roles loaded yet.</div>'}</div>
      </div>
    `;
  } else {
    const title = selectedDrawer === 'slot-2' ? 'Desk #2 — Open Seat 🌱' : 'Desk #3 — Open Seat 🪴';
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
}

function setActiveCam(preset) {
  document.querySelectorAll('[data-cam]').forEach((b) => {
    b.classList.toggle('active', b.dataset.cam === preset);
  });
  sceneCtrl.setCameraPreset(preset);
}

// Mount Three.js scene
const thoughtAnchor = document.getElementById('thought-anchor');
const sceneCtrl = createCozyOfficeScene({
  container: document.getElementById('canvas-mount'),
  initialJobsCount: lauren.metrics.jobs_today,
  onSelectObject(id) {
    if (id === 'mochi') {
      showMochiToast();
      playSoftChime(698.46);
    } else if (id === 'lauren') {
      selectedDrawer = 'lauren';
      setActiveCam('lauren');
      renderDrawer();
      playSoftChime(587.33);
    } else if (id === 'mail') {
      sceneCtrl.setCameraPreset('mail');
      selectedDrawer = 'lauren';
      renderDrawer();
      playSoftChime(659.25);
    } else if (id === 'vinyl') {
      showToast('🎵 Toggled the loft vinyl record player!', 2200);
      playSoftChime(523.25);
    } else if (id === 'slot-2' || id === 'slot-3') {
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
  onBubbleProject({ x, y, visible }) {
    thoughtAnchor.style.left = `${x}px`;
    thoughtAnchor.style.top = `${y - 14}px`;
    thoughtAnchor.style.opacity = visible ? '1' : '0';
  },
});

// Wire HUD controls
thoughtAnchor.addEventListener('click', () => {
  selectedDrawer = 'lauren';
  setActiveCam('lauren');
  renderDrawer();
  playSoftChime(587.33);
});

document.querySelectorAll('[data-mood]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const m = btn.dataset.mood;
    document.querySelectorAll('[data-mood]').forEach((b) => b.classList.toggle('active', b === btn));
    sceneCtrl.setMood(m);
    playSoftChime(m === 'night' ? 440 : 587.33);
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
  // Check same-origin first (works natively on Render & localhost), then Render cloud URL,
  // then localhost so GitHub Pages also connects live!
  const candidates = ['.', 'https://jobagent-inj9.onrender.com', 'http://localhost:5173', 'http://127.0.0.1:5173'];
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
      lauren = data.agents.lauren;
      sceneCtrl.updateJobsCount(lauren.metrics?.jobs_today ?? 15);
      syncThoughtBubble();
      if (selectedDrawer === 'lauren') renderDrawer();
    }
  } catch {
    // Fallback already active
  }
}

updateCountdown();
setInterval(updateCountdown, 1000);
syncThoughtBubble();
checkLocalBridge().then(pollTelemetry);
setInterval(pollTelemetry, 2500);
