const DEFAULT_SETTINGS = {
  folder: 'webpage-saver',
  askWhere: false
};

function sanitizeFileName(value, fallback) {
  const cleaned = String(value || '')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/^\.+/, '')
    .trim();
  return (cleaned || fallback || '').slice(0, 120);
}

function normalizeFolder(value) {
  const folder = String(value || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .map((part) => sanitizeFileName(part.trim(), ''))
    .filter(Boolean)
    .join('/');
  return folder || DEFAULT_SETTINGS.folder;
}

function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(DEFAULT_SETTINGS, resolve);
  });
}

function getActiveTab() {
  return new Promise((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!tabs[0] || tabs[0].id === undefined) {
        reject(new Error('No active tab is available.'));
        return;
      }
      resolve(tabs[0]);
    });
  });
}

function sendMessageToTab(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function injectContentScript(tabId) {
  return new Promise((resolve, reject) => {
    chrome.scripting.executeScript(
      { target: { tabId }, files: ['content.js'] },
      () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve();
      }
    );
  });
}

async function sendToTab(tabId, message) {
  try {
    return await sendMessageToTab(tabId, message);
  } catch (error) {
    await injectContentScript(tabId);
    return sendMessageToTab(tabId, message);
  }
}

function downloadFile(options) {
  return new Promise((resolve, reject) => {
    chrome.downloads.download(options, (downloadId) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(downloadId);
    });
  });
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

async function requestAsset(url) {
  let lastError;
  for (const credentials of ['include', 'omit']) {
    try {
      const response = await fetch(url, { credentials });
      if (response.ok) {
        return response;
      }
      lastError = new Error(`Asset request failed with status ${response.status}.`);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Asset request failed.');
}

async function fetchAsset(url, as) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS assets can be fetched.');
  }
  const response = await requestAsset(parsed.href);
  if (as === 'text') {
    return response.text();
  }
  const blob = await response.blob();
  if (blob.size > 20 * 1024 * 1024) {
    throw new Error('The asset is larger than 20 MB.');
  }
  const buffer = await blob.arrayBuffer();
  const mimeType = blob.type || 'application/octet-stream';
  return `data:${mimeType};base64,${toBase64(buffer)}`;
}

async function saveActiveTab() {
  const tab = await getActiveTab();
  const snapshot = await sendToTab(tab.id, { type: 'capture-page' });
  if (!snapshot || !snapshot.ok) {
    throw new Error(snapshot && snapshot.error ? snapshot.error : 'The page could not be captured.');
  }

  const settings = await getSettings();
  const folder = normalizeFolder(settings.folder);
  const baseName = sanitizeFileName(snapshot.title, 'webpage') || 'webpage';
  const saveAs = Boolean(settings.askWhere);

  await downloadFile({
    url: `data:text/html;charset=utf-8,${encodeURIComponent(snapshot.html)}`,
    filename: `${folder}/${baseName}.html`,
    saveAs
  });

  let downloadedVideos = 0;
  let skippedVideos = snapshot.skipped || 0;
  const videos = Array.isArray(snapshot.videos) ? snapshot.videos : [];

  for (let index = 0; index < videos.length; index += 1) {
    try {
      await downloadFile({
        url: videos[index].dataUrl,
        filename: `${folder}/${baseName}-video-${index + 1}.jpg`,
        saveAs
      });
      downloadedVideos += 1;
    } catch (error) {
      skippedVideos += 1;
    }
  }

  const skippedText = skippedVideos > 0 ? ` ${skippedVideos} video frame(s) were skipped.` : '';
  return {
    downloadedVideos,
    skippedVideos,
    message: `Saved HTML and ${downloadedVideos} JPG frame(s).${skippedText}`
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'fetch-asset') {
    fetchAsset(message.url, message.as)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === 'save-active-tab') {
    saveActiveTab()
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  return undefined;
});
