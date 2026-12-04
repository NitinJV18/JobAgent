document.getElementById('fill-now').addEventListener('click', async () => {
  const status = document.getElementById('status');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  status.textContent = 'Running Toby autofill...';
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'TOBY_TRIGGER_FILL' });
    status.textContent = '✅ Toby is filling this tab!';
  } catch {
    // Inject autofill.js on-demand if this is a non-prelisted ATS domain!
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['autofill.js'] });
      status.textContent = '✅ Toby injected & filling this tab!';
    } catch (e) {
      status.textContent = '⚠️ Open a job application page first.';
    }
  }
});
