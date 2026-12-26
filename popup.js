const saveButton = document.getElementById('save');
const optionsButton = document.getElementById('options');
const status = document.getElementById('status');

function sendMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

saveButton.addEventListener('click', async () => {
  saveButton.disabled = true;
  status.textContent = 'Saving the page...';
  try {
    const response = await sendMessage({ type: 'save-active-tab' });
    if (!response || !response.ok) {
      throw new Error(response && response.error ? response.error : 'Saving failed.');
    }
    status.textContent = response.message;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    saveButton.disabled = false;
  }
});

optionsButton.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});
