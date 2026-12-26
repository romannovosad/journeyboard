// Waits for a screen's images, so a picture never shows an empty space where an icon belongs.

/** setTimeout's largest delay; anything longer, Infinity included, would fire at once. */
const MAX_DELAY = 2 ** 31 - 1;

/** How often a pass may fail (a navigation cuts it off) before the wait ends. */
const MAX_FAILURES = 5;

/**
 * Resolves to true once every image that will be in the picture has loaded and is ready to paint: those in view, or
 * with `fullPage` every one on the page. A broken image counts as done. After `timeout` milliseconds it resolves to
 * false: a picture with a gap beats a failed test. The timer runs here, not in the page, whose clock a test may have
 * frozen.
 */
export async function imagesReady(page, { fullPage = false, timeout }) {
  let stopped = false;
  let timer;
  const gaveUp = new Promise((resolve) => {
    timer = setTimeout(resolve, Math.min(timeout, MAX_DELAY), false);
  });
  // The page may change while it waits (a fallback for a broken image, a re-render, a redirect), so it looks again
  // until a pass starts with everything loaded.
  const settle = async () => {
    let failures = 0;

    while (!stopped) {
      try {
        if (await page.evaluate(waitForImages, fullPage)) return true;
      } catch {
        failures += 1;

        // A closed page is the screenshot's to report.
        if (page.isClosed() || failures === MAX_FAILURES) return true;
        // Not the load event: it waits for images out of view too.
        await page.waitForLoadState('domcontentloaded').catch(() => {});
      }
    }

    return false;
  };

  try {
    return await Promise.race([settle(), gaveUp]);
  } finally {
    stopped = true;
    clearTimeout(timer);
  }
}

/** Runs in the page: waits for the images there are now. Returns whether they had all loaded when it started. */
async function waitForImages(fullPage) {
  const all = [...document.images];
  let wanted = all;

  if (fullPage) {
    wanted = all.filter((image) => image.checkVisibility());
    // A lazy image further down would not start loading until someone scrolls to it.
    for (const image of wanted) image.loading = 'eager';
  } else if (!all.every((image) => image.complete)) {
    // What is in view, as the browser sees it: an image scrolled out of a list or carousel is not.
    wanted = await new Promise((resolve) => {
      const observer = new IntersectionObserver((entries) => {
        observer.disconnect();
        resolve(entries.filter((entry) => entry.isIntersecting).map((entry) => entry.target));
      });

      for (const image of all) observer.observe(image);
    });
  }

  const loaded = wanted.every((image) => image.complete);

  // An image a re-render takes away may never settle, so that ends the pass too.
  let removals;
  const removed = new Promise((resolve) => {
    removals = new MutationObserver(() => {
      if (wanted.some((image) => !image.isConnected)) resolve();
    });
    removals.observe(document, { childList: true, subtree: true });
  });

  // decode() waits for the download and the decoding, and rejects when the image is broken.
  await Promise.race([Promise.all(wanted.map((image) => image.decode().catch(() => {}))), removed]);
  removals.disconnect();

  return loaded;
}
