(() => {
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

  async function fetchAsset(url, as) {
    const response = await chrome.runtime.sendMessage({ type: 'fetch-asset', url, as });
    if (!response || !response.ok) {
      throw new Error(response && response.error ? response.error : 'Asset request failed.');
    }
    return response.data;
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

  function rewriteCssUrls(css, baseUrl) {
    return css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/g, (match, quote, value) => {
      const url = value.trim();
      if (!url || url.startsWith('data:') || url.startsWith('#') || url.startsWith('about:')) {
        return match;
      }
      try {
        return `url("${new URL(url, baseUrl).href}")`;
      } catch (error) {
        return match;
      }
    });
  }

  async function inlineStylesheets(clone) {
    const originalLinks = Array.from(document.querySelectorAll('link[rel~="stylesheet"][href]'));
    const cloneLinks = Array.from(clone.querySelectorAll('link[rel~="stylesheet"][href]'));

    await mapLimit(originalLinks, 4, async (link, index) => {
      try {
        const css = await fetchAsset(link.href, 'text');
        const style = document.createElement('style');
        style.textContent = rewriteCssUrls(css, link.href);
        cloneLinks[index].replaceWith(style);
      } catch (error) {
        return undefined;
      }
      return undefined;
    });
  }

  async function inlineImages(clone) {
    const originalImages = Array.from(document.querySelectorAll('img'));
    const cloneImages = Array.from(clone.querySelectorAll('img'));

    await mapLimit(originalImages, 4, async (image, index) => {
      const source = image.currentSrc || image.src;
      if (!source || source.startsWith('data:')) {
        return;
      }
      try {
        const dataUrl = await fetchAsset(source, 'dataUrl');
        cloneImages[index].src = dataUrl;
        cloneImages[index].removeAttribute('srcset');
        cloneImages[index].removeAttribute('sizes');
      } catch (error) {
        return undefined;
      }
      return undefined;
    });
  }

  function replaceVideosWithFrames(clone, frames) {
    const cloneVideos = Array.from(clone.querySelectorAll('video'));
    frames.forEach((frame, index) => {
      if (!frame.dataUrl || !cloneVideos[index]) {
        return;
      }
      const image = document.createElement('img');
      image.src = frame.dataUrl;
      image.alt = `Video frame ${index + 1}`;
      image.style.maxWidth = '100%';
      cloneVideos[index].replaceWith(image);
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

    await inlineStylesheets(clone);
    await inlineImages(clone);
    replaceVideosWithFrames(clone, frames);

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
