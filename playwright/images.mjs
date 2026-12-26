// Waits for a screen's images, so a picture never shows an empty space where an icon belongs.

/**
 * Resolves once every image that will be in the picture has loaded and is ready to paint: those in view, or with
 * `fullPage` every one on the page. A broken image counts as done. After `timeout` milliseconds it gives up and
 * returns false: a picture with a gap beats a failed test. The timer runs here, not in the page, whose clock a test
 * may have frozen.
 */
export async function imagesReady(page, { fullPage = false, timeout }) {
  if (timeout <= 0) return true;
  let timer;
  const gaveUp = new Promise((resolve) => {
    timer = setTimeout(resolve, timeout, false);
  });
  // If the page navigates or closes meanwhile there is nothing left to wait for; the screenshot reports what matters.
  const loaded = page.evaluate(waitForImages, fullPage).then(
    () => true,
    () => true
  );

  try {
    return await Promise.race([loaded, gaveUp]);
  } finally {
    clearTimeout(timer);
  }
}

/** Runs in the page. */
async function waitForImages(fullPage) {
  const all = [...document.images];

  if (all.length === 0) return;
  let wanted;

  if (fullPage) {
    wanted = all.filter((image) => image.checkVisibility());
    // A lazy image further down would not start loading until someone scrolls to it.
    for (const image of wanted) image.loading = 'eager';
  } else {
    // What is in view, as the browser sees it: an image scrolled out of a list or carousel is not.
    wanted = await new Promise((resolve) => {
      const observer = new IntersectionObserver((entries) => {
        observer.disconnect();
        resolve(entries.filter((entry) => entry.isIntersecting).map((entry) => entry.target));
      });

      for (const image of all) observer.observe(image);
    });
  }

  // decode() waits for the download and the decoding, and rejects when the image is broken.
  await Promise.all(wanted.map((image) => image.decode().catch(() => {})));
}
