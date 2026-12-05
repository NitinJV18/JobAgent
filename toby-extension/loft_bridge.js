// Bridges Nitin's Cozy Agent Loft (GitHub Pages / Render) to Toby Chrome Extension
document.documentElement.dataset.tobyExtension = '1';
window.dispatchEvent(new CustomEvent('toby-extension-ready'));

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const msg = event.data;
  if (msg?.type === 'TOBY_FILL_JOB' && msg.job) {
    if (!chrome.runtime?.id) {
      delete document.documentElement.dataset.tobyExtension;
      window.postMessage({ type: 'TOBY_FILL_JOB_ACK', ok: false, reason: 'context_invalidated', job: msg.job }, '*');
      return;
    }
    try {
      chrome.runtime.sendMessage({ type: 'TOBY_START_JOB', job: msg.job }, (resp) => {
        if (chrome.runtime.lastError || !resp?.ok) {
          window.postMessage(
            { type: 'TOBY_FILL_JOB_ACK', ok: false, reason: chrome.runtime.lastError?.message || 'failed', job: msg.job },
            '*',
          );
          return;
        }
        window.postMessage({ type: 'TOBY_FILL_JOB_ACK', ok: true, job: msg.job }, '*');
      });
    } catch {
      delete document.documentElement.dataset.tobyExtension;
      window.postMessage({ type: 'TOBY_FILL_JOB_ACK', ok: false, reason: 'context_invalidated', job: msg.job }, '*');
    }
  } else if (msg?.type === 'LAUREN_HANDSHAKE_HUNT') {
    if (!chrome.runtime?.id) {
      window.postMessage({ type: 'LAUREN_HANDSHAKE_HUNT_ACK', ok: false }, '*');
      return;
    }
    try {
      chrome.runtime.sendMessage(
        { type: 'LAUREN_START_HANDSHAKE_HUNT', hours: Number(msg.hours || 24), url: msg.url || '' },
        (resp) => {
          window.postMessage({ type: 'LAUREN_HANDSHAKE_HUNT_ACK', ok: Boolean(!chrome.runtime.lastError && resp?.ok) }, '*');
        },
      );
    } catch {
      window.postMessage({ type: 'LAUREN_HANDSHAKE_HUNT_ACK', ok: false }, '*');
    }
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'TOBY_SHEET_UPDATED') {
    window.postMessage({ type: 'TOBY_SHEET_UPDATED', payload: msg.payload || null }, '*');
  }
});
