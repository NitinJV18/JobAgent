// Bridges Nitin's Cozy Agent Loft (GitHub Pages / Render) to Toby Chrome Extension
document.documentElement.dataset.tobyExtension = '1';

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const msg = event.data;
  if (msg?.type === 'TOBY_FILL_JOB' && msg.job) {
    chrome.runtime.sendMessage({ type: 'TOBY_START_JOB', job: msg.job }, (resp) => {
      window.postMessage({ type: 'TOBY_FILL_JOB_ACK', ok: Boolean(resp?.ok), job: msg.job }, '*');
    });
  }
});
