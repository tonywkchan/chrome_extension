const folderInput = document.getElementById('folder');
const askWhereInput = document.getElementById('askWhere');
const saveButton = document.getElementById('save');
const status = document.getElementById('status');

chrome.storage.sync.get(
  { folder: 'webpage-saver', askWhere: false },
  (settings) => {
    folderInput.value = settings.folder;
    askWhereInput.checked = settings.askWhere;
  }
);

saveButton.addEventListener('click', () => {
  const folder = folderInput.value.trim().replace(/\\/g, '/');
  const parts = folder.split('/');
  if (folder.startsWith('/') || parts.includes('..')) {
    status.textContent = 'Enter a relative folder without .. path segments.';
    return;
  }

  chrome.storage.sync.set(
    { folder: folder || 'webpage-saver', askWhere: askWhereInput.checked },
    () => {
      if (chrome.runtime.lastError) {
        status.textContent = chrome.runtime.lastError.message;
        return;
      }
      status.textContent = 'Settings saved.';
    }
  );
});
