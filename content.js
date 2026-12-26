(() => {
  if (globalThis.__webpageSaverLoaded) {
    return;
  }
  globalThis.__webpageSaverLoaded = true;

  const PLACEHOLDER_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  const EMPTY_RESOURCE = 'data:,';

  function waitForEvent(target, eventName, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Timed out waiting for ${eventName}.`));
      }, timeoutMs);

      function cleanup() {
        clearTimeout(timer);
        target.removeEventListener(eventName, done);
        target.removeEventListener('error', fail);
      }

      function done() {
        cleanup();
        resolve();
      }

      function fail() {
        cleanup();
        reject(new Error('The video could not be loaded.'));
      }

      target.addEventListener(eventName, done);
      target.addEventListener('error', fail);
    });
  }

  async function captureFirstFrame(video) {
    if (video.readyState < 2) {
      await waitForEvent(video, 'loadeddata', 8000);
    }

    if (video.currentTime !== 0 && video.seekable.length > 0) {
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            video.removeEventListener('seeked', done);
            reject(new Error('Seeking timed out.'));
          }, 5000);

          function done() {
            clearTimeout(timer);
            resolve();
          }

          video.addEventListener('seeked', done, { once: true });
          video.currentTime = 0;
        });
      } catch (error) {
        return captureCurrentFrame(video);
      }
    }

    return captureCurrentFrame(video);
  }

  function captureCurrentFrame(video) {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) {
      throw new Error('The video has no available frame.');
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.9);
  }

  function sendAssetMessage(url, as) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: 'fetch-asset', url, as }, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!response || !response.ok) {
          reject(new Error(response && response.error ? response.error : 'Asset request failed.'));
          return;
        }
        resolve(response.data);
      });
    });
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('The asset could not be read.'));
      reader.readAsDataURL(blob);
    });
  }

  async function fetchAsset(url, as) {
    if (!url) {
      throw new Error('The asset URL is empty.');
    }
    if (url.startsWith('data:')) {
      if (as !== 'text') {
        return url;
      }
      const dataResponse = await fetch(url);
      return dataResponse.text();
    }

    try {
      return await sendAssetMessage(url, as);
    } catch (backgroundError) {
      const response = await fetch(url, { credentials: 'include' });
      if (!response.ok) {
        throw new Error(`Asset request failed with status ${response.status}.`);
      }
      if (as === 'text') {
        return response.text();
      }
      const blob = await response.blob();
      if (blob.size > 20 * 1024 * 1024) {
        throw new Error('The asset is larger than 20 MB.');
      }
      return blobToDataUrl(blob);
    }
  }

  async function mapLimit(items, limit, callback) {
    const results = new Array(items.length);
    let nextIndex = 0;

    async function worker() {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await callback(items[index], index);
      }
    }

    const workers = Array.from(
      { length: Math.min(limit, items.length) },
      () => worker()
    );
    await Promise.all(workers);
    return results;
  }

  async function replaceAsync(input, regex, replacer) {
    let result = '';
    let lastIndex = 0;
    let match;
    regex.lastIndex = 0;

    while ((match = regex.exec(input)) !== null) {
      result += input.slice(lastIndex, match.index);
      result += await replacer(match);
      lastIndex = regex.lastIndex;
      if (match.index === regex.lastIndex) {
        regex.lastIndex += 1;
      }
    }

    return result + input.slice(lastIndex);
  }

  function resolveUrl(value, baseUrl) {
    try {
      return new URL(value, baseUrl).href;
    } catch (error) {
      return '';
    }
  }

  function sanitizeCss(css) {
    return css
      .replace(/@import[^;]*;/gi, '')
      .replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (match, quote, value) => {
        const url = value.trim();
        if (!url || url.startsWith('data:') || url.startsWith('#') || url.startsWith('about:')) {
          return match;
        }
        return `url("${EMPTY_RESOURCE}")`;
      });
  }

  async function inlineCss(css, baseUrl, seen) {
    let result = await replaceAsync(
      css,
      /@import\s+(?:url\(\s*)?(['"]?)([^'")]+)\1\s*\)?[^;]*;/gi,
      async (match) => {
        const value = match[2].trim();
        if (value.startsWith('data:')) {
          return match[0];
        }
        const url = resolveUrl(value, baseUrl);
        if (!url || seen.has(url)) {
          return '';
        }
        seen.add(url);
        try {
          const importedCss = await fetchAsset(url, 'text');
          return await inlineCss(importedCss, url, seen);
        } catch (error) {
          return '';
        }
      }
    );

    result = await replaceAsync(
      result,
      /url\(\s*(['"]?)(.*?)\1\s*\)/gi,
      async (match) => {
        const value = match[2].trim();
        if (!value || value.startsWith('data:') || value.startsWith('#') || value.startsWith('about:')) {
          return match[0];
        }
        const url = resolveUrl(value, baseUrl);
        if (!url) {
          return `url("${EMPTY_RESOURCE}")`;
        }
        try {
          const dataUrl = await fetchAsset(url, 'dataUrl');
          return `url("${dataUrl}")`;
        } catch (error) {
          return `url("${EMPTY_RESOURCE}")`;
        }
      }
    );

    return result;
  }

  async function inlineStyleElements(clone) {
    const originalStyles = Array.from(document.querySelectorAll('style'));
    const cloneStyles = Array.from(clone.querySelectorAll('style'));

    await mapLimit(originalStyles, 4, async (style, index) => {
      try {
        cloneStyles[index].textContent = await inlineCss(
          style.textContent,
          document.baseURI,
          new Set()
        );
      } catch (error) {
        cloneStyles[index].textContent = sanitizeCss(style.textContent);
      }
    });

    const originalStyled = Array.from(document.querySelectorAll('[style]'));
    const cloneStyled = Array.from(clone.querySelectorAll('[style]'));

    await mapLimit(originalStyled, 4, async (element, index) => {
      const value = element.getAttribute('style') || '';
      try {
        cloneStyled[index].setAttribute('style', await inlineCss(value, document.baseURI, new Set()));
      } catch (error) {
        cloneStyled[index].setAttribute('style', sanitizeCss(value));
      }
    });
  }

  async function inlineStylesheets(clone) {
    const originalLinks = Array.from(document.querySelectorAll('link[rel~="stylesheet"][href]'));
    const cloneLinks = Array.from(clone.querySelectorAll('link[rel~="stylesheet"][href]'));

    await mapLimit(originalLinks, 4, async (link, index) => {
      try {
        const css = await fetchAsset(link.href, 'text');
        const inlinedCss = await inlineCss(css, link.href, new Set([link.href]));
        const style = document.createElement('style');
        style.textContent = inlinedCss;
        cloneLinks[index].replaceWith(style);
      } catch (error) {
        cloneLinks[index].remove();
      }
    });
  }

  async function inlineImages(clone) {
    const originalImages = Array.from(document.querySelectorAll('img'));
    const cloneImages = Array.from(clone.querySelectorAll('img'));

    await mapLimit(originalImages, 4, async (image, index) => {
      const source = image.currentSrc || image.src;
      const cloneImage = cloneImages[index];
      cloneImage.removeAttribute('srcset');
      cloneImage.removeAttribute('sizes');

      if (!source) {
        return;
      }
      if (source.startsWith('data:')) {
        cloneImage.src = source;
        return;
      }

      try {
        cloneImage.src = await fetchAsset(source, 'dataUrl');
      } catch (error) {
        cloneImage.src = PLACEHOLDER_IMAGE;
      }
    });
  }

  function createPlaceholder(text) {
    const paragraph = document.createElement('p');
    paragraph.textContent = text;
    return paragraph;
  }

  async function inlineAudio(clone) {
    const originalAudios = Array.from(document.querySelectorAll('audio'));
    const cloneAudios = Array.from(clone.querySelectorAll('audio'));

    await mapLimit(originalAudios, 4, async (audio, index) => {
      const cloneAudio = cloneAudios[index];
      const sourceElement = audio.querySelector('source');
      const source = audio.currentSrc || audio.src || (sourceElement ? sourceElement.src : '');
      cloneAudio.querySelectorAll('source, track').forEach((element) => element.remove());

      if (!source) {
        cloneAudio.replaceWith(createPlaceholder('Audio unavailable'));
        return;
      }

      try {
        cloneAudio.src = await fetchAsset(source, 'dataUrl');
      } catch (error) {
        cloneAudio.replaceWith(createPlaceholder('Audio unavailable'));
      }
    });
  }

  function replaceVideosWithFrames(clone, frames) {
    const cloneVideos = Array.from(clone.querySelectorAll('video'));
    cloneVideos.forEach((video, index) => {
      const frame = frames[index];
      if (frame && frame.dataUrl) {
        const image = document.createElement('img');
        image.src = frame.dataUrl;
        image.alt = `Video frame ${index + 1}`;
        image.style.maxWidth = '100%';
        video.replaceWith(image);
        return;
      }
      video.replaceWith(createPlaceholder(`Video frame ${index + 1} unavailable`));
    });
  }

  function removeExternalResources(clone) {
    clone.querySelectorAll('script, source, track, link').forEach((element) => element.remove());
    clone.querySelectorAll('iframe, object, embed').forEach((element) => {
      element.replaceWith(createPlaceholder('Embedded content unavailable'));
    });
    clone.querySelectorAll('[srcset]').forEach((element) => element.removeAttribute('srcset'));
    clone.querySelectorAll('[poster]').forEach((element) => element.removeAttribute('poster'));

    clone.querySelectorAll('[src]').forEach((element) => {
      const source = element.getAttribute('src');
      if (!source || source.startsWith('data:') || source.startsWith('#')) {
        return;
      }
      if (element.tagName === 'IMG' || element.tagName === 'INPUT') {
        element.setAttribute('src', PLACEHOLDER_IMAGE);
      } else {
        element.removeAttribute('src');
      }
    });

    clone.querySelectorAll('image, use').forEach((element) => {
      ['href', 'xlink:href'].forEach((attribute) => {
        const value = element.getAttribute(attribute);
        if (value && !value.startsWith('data:') && !value.startsWith('#')) {
          element.removeAttribute(attribute);
        }
      });
    });
  }

  function sanitizeRemainingCss(clone) {
    clone.querySelectorAll('style').forEach((style) => {
      style.textContent = sanitizeCss(style.textContent);
    });
    clone.querySelectorAll('[style]').forEach((element) => {
      element.setAttribute('style', sanitizeCss(element.getAttribute('style') || ''));
    });
  }

  async function capturePage() {
    const videos = Array.from(document.querySelectorAll('video'));
    const frames = await Promise.all(videos.map(async (video) => {
      try {
        return { dataUrl: await captureFirstFrame(video) };
      } catch (error) {
        return { error: error.message };
      }
    }));

    const clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll('script').forEach((script) => script.remove());

    const base = document.createElement('base');
    base.href = document.baseURI;
    const head = clone.querySelector('head');
    if (head) {
      head.prepend(base);
    } else {
      clone.prepend(base);
    }

    await inlineStyleElements(clone);
    await inlineStylesheets(clone);
    await inlineImages(clone);
    await inlineAudio(clone);
    replaceVideosWithFrames(clone, frames);
    removeExternalResources(clone);
    sanitizeRemainingCss(clone);

    const videosToDownload = frames
      .map((frame, index) => ({ ...frame, index }))
      .filter((frame) => frame.dataUrl);

    return {
      ok: true,
      title: document.title || location.hostname,
      html: `<!DOCTYPE html>\n${clone.outerHTML}`,
      videos: videosToDownload,
      skipped: frames.length - videosToDownload.length
    };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type !== 'capture-page') {
      return undefined;
    }
    capturePage()
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  });
})();
