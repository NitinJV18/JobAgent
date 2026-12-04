const statusEl = document.getElementById('status');

// Load live Sheet stats via background worker
chrome.runtime.sendMessage({ type: 'TOBY_GET_LOFT_SYNC' }, (data) => {
  if (data?.ok && data.toby) {
    document.getElementById('s-queue').textContent = data.toby.count ?? 0;
    document.getElementById('s-applied').textContent = data.toby.applied_count ?? 0;
    document.getElementById('s-skipped').textContent = data.toby.skipped_count ?? 0;
    statusEl.textContent = `🟢 Live Sheet synced (${data.toby.total_count ?? 0} total tracked).`;
  } else {
    statusEl.textContent = '☁️ Ready — click below on any job application page.';
  }
});

async function runOnActiveTab(msgType, label) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  statusEl.textContent = `${label}...`;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: msgType });
    statusEl.textContent = `✅ ${label} started!`;
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['autofill.js'] });
      statusEl.textContent = '✅ Injected Toby AI into this page!';
    } catch {
      statusEl.textContent = '⚠️ Open a job application tab first.';
    }
  }
}

document.getElementById('fill-now').addEventListener('click', () => runOnActiveTab('TOBY_TRIGGER_FILL', 'PDF attach + AI Fill'));
document.getElementById('ai-only').addEventListener('click', () => runOnActiveTab('TOBY_TRIGGER_AI_ONLY', 'AI Screen Fill'));
