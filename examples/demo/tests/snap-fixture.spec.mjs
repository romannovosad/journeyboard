// The `snap` fixture itself: what it writes, what it refuses, and the options it takes. It photographs a static
// page and writes into a temporary folder of its own, never into JOURNEYBOARD_SHOTS, so nothing here reaches the
// demo board.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { expect, JOURNEY, test } from 'journeyboard/playwright';

const PAGE = '<main style="font: 16px system-ui; padding: 40px"><h1>Snap fixture</h1><p>Static page.</p></main>';
const FIXED_NOW = new Date('2026-09-29T14:30:00Z');

const ICON = 'http://images.test/icon.svg';
const RED_SQUARE = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#f00"/></svg>';

/** Serves ICON after `delay` ms, the way a real page's icon arrives after the screen it belongs to. */
const serveSlowly = (page, delay) =>
  page.route(`${ICON}*`, async (route) => {
    await new Promise((done) => setTimeout(done, delay));
    await route.fulfill({ contentType: 'image/svg+xml', body: RED_SQUARE });
  });

/** Whether the picture `snap` wrote has the red icon at x, y. */
async function hasIconAt(page, file, x, y) {
  const url = `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`;
  const [r, g, b] = await page.evaluate(
    async ([src, px, py]) => {
      const image = new Image();

      image.src = src;
      await image.decode();
      const canvas = document.createElement('canvas');

      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');

      context.drawImage(image, 0, 0);

      return [...context.getImageData(px, py, 1, 1).data];
    },
    [url, x, y]
  );

  return r > 200 && g < 60 && b < 60;
}

/** The manifest lines every test in this worker has written so far, in file order. */
const manifestLines = (dir) =>
  readdirSync(dir)
    .filter((file) => file.endsWith('.ndjson'))
    .flatMap((file) => readFileSync(path.join(dir, file), 'utf8').trim().split('\n'))
    .map((line) => JSON.parse(line));

test.describe('snap fixture', () => {
  test.use({
    journeyboard: {
      requireTag: JOURNEY,
      prepare: (page) => page.clock.setFixedTime(FIXED_NOW),
    },
  });

  test.describe('with a shots folder', () => {
    // One folder per worker process; the fixture creates it on the first snap.
    const dir = path.join(tmpdir(), `journeyboard-snap-${process.pid}`);

    test.use({ journeyShotsDir: dir });
    test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

    test('writes one JPEG per call and a manifest line in call order', { tag: JOURNEY }, async ({ page, snap }) => {
      await page.setContent(PAGE);
      await snap('fixture/first', { title: 'First' });
      await snap('fixture/second');

      const jpeg = readFileSync(path.join(dir, 'fixture', 'first.jpg'));

      expect(jpeg.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(existsSync(path.join(dir, 'fixture', 'second.jpg'))).toBe(true);

      // Other tests in this worker write to the same folder; keep this test's lines.
      const lines = manifestLines(dir).filter((entry) => entry.step === 'first' || entry.step === 'second');

      expect(lines).toEqual([
        {
          flow: 'fixture',
          step: 'first',
          title: 'First',
          test: 'tests/snap-fixture.spec.mjs',
          testTitle: expect.stringContaining('writes one JPEG per call'),
          order: 0,
        },
        expect.objectContaining({ flow: 'fixture', step: 'second', title: '', order: 1 }),
      ]);
    });

    test('the same screen twice gives the same bytes', { tag: JOURNEY }, async ({ page, snap }) => {
      await page.setContent(PAGE);
      await snap('fixture/same-a');
      await page.setContent(PAGE);
      await snap('fixture/same-b');

      expect(readFileSync(path.join(dir, 'fixture', 'same-a.jpg'))).toEqual(
        readFileSync(path.join(dir, 'fixture', 'same-b.jpg'))
      );
    });

    test('prepare runs before the test body', { tag: JOURNEY }, async ({ page, snap }) => {
      await page.setContent(PAGE);
      await snap('fixture/clock');

      expect(await page.evaluate(() => new Date().toISOString())).toBe(FIXED_NOW.toISOString());
    });

    test('from names the screen a branching test starts from', { tag: JOURNEY }, async ({ page, snap }) => {
      await page.setContent(PAGE);
      await snap('fixture/branch-start', { title: 'Branch start', from: 'fixture/first' });
      await snap('fixture/branch-next');

      const lines = manifestLines(dir).filter((entry) => entry.step.startsWith('branch-'));

      expect(lines).toEqual([
        expect.objectContaining({ step: 'branch-start', from: 'fixture/first', order: 0 }),
        expect.not.objectContaining({ from: expect.anything() }),
      ]);
    });

    test.describe('images', () => {
      // Longer than the test may run: a snap that waits for an image it should not wait for fails the test.
      test.use({ journeyboard: { requireTag: JOURNEY, imageTimeout: 120_000 } });

      const picture = (step) => path.join(dir, 'fixture', `${step}.jpg`);
      const icon = (attributes = '') => `<img src="${ICON}" ${attributes}>`;

      test('waits for an image that is still loading', { tag: JOURNEY }, async ({ page, snap }) => {
        await serveSlowly(page, 500);
        await page.setContent(PAGE);
        // A step change inside an app: no navigation, so no load event to wait for.
        await page.evaluate((html) => {
          document.body.innerHTML = html;
          document.body.style.margin = '0';
        }, icon('width="40" height="40" loading="lazy" decoding="async"'));
        await snap('fixture/slow-image');

        expect(await hasIconAt(page, picture('slow-image'), 20, 20)).toBe(true);
      });

      test('waits for an image whose size is not known yet', { tag: JOURNEY }, async ({ page, snap }) => {
        await serveSlowly(page, 500);
        await page.setContent(`<body style="margin: 0">${icon()}</body>`, { waitUntil: 'commit' });
        await snap('fixture/unsized-image');

        expect(await hasIconAt(page, picture('unsized-image'), 20, 20)).toBe(true);
      });

      test('waits on a frozen clock too', { tag: JOURNEY }, async ({ page, snap }) => {
        await page.clock.install({ time: FIXED_NOW });
        await page.clock.pauseAt(new Date(FIXED_NOW.getTime() + 1000));
        await serveSlowly(page, 500);
        await page.setContent(`<body style="margin: 0">${icon()}</body>`, { waitUntil: 'commit' });
        await snap('fixture/frozen-clock');

        expect(await hasIconAt(page, picture('frozen-clock'), 20, 20)).toBe(true);
      });

      test('waits for the fallback a broken image switches to', { tag: JOURNEY }, async ({ page, snap }) => {
        await serveSlowly(page, 500);
        await page.route('http://images.test/broken.svg', async (route) => {
          await new Promise((done) => setTimeout(done, 200));
          await route.abort();
        });
        await page.setContent(
          `<body style="margin: 0"><img src="http://images.test/broken.svg" onerror="this.onerror = null; this.src = '${ICON}'"></body>`,
          { waitUntil: 'commit' }
        );
        await snap('fixture/fallback-image');

        expect(await hasIconAt(page, picture('fallback-image'), 20, 20)).toBe(true);
      });

      test('waits for an image that replaces another', { tag: JOURNEY }, async ({ page, snap }) => {
        await serveSlowly(page, 600);
        await page.route('http://images.test/first.svg', () => {});
        await page.setContent('<body style="margin: 0"><img src="http://images.test/first.svg"></body>', { waitUntil: 'commit' });
        await page.evaluate((html) => {
          setTimeout(() => {
            document.body.innerHTML = html;
          }, 200);
        }, icon());
        await snap('fixture/replaced-image');

        expect(await hasIconAt(page, picture('replaced-image'), 20, 20)).toBe(true);
      });

      test('waits for the images of a page it is redirected to', { tag: JOURNEY }, async ({ page, snap }) => {
        await serveSlowly(page, 500);
        await page.route('http://images.test/first.svg', () => {});
        await page.route('http://app.test/*', (route) =>
          route.fulfill({
            contentType: 'text/html',
            body: route.request().url().endsWith('/start')
              ? `<body><img src="http://images.test/first.svg"><script>setTimeout(() => location.assign('/end'), 200)</script></body>`
              : `<body style="margin: 0">${icon()}<div style="height: 9000px"></div><img src="http://images.test/first.svg"></body>`,
          })
        );
        await page.goto('http://app.test/start', { waitUntil: 'commit' });
        await page.locator('img').waitFor({ state: 'attached' });
        await snap('fixture/redirected');

        expect(page.url()).toBe('http://app.test/end');
        expect(await hasIconAt(page, picture('redirected'), 20, 20)).toBe(true);
      });

      test('loaded images need no IntersectionObserver, which a test may have stubbed', { tag: JOURNEY }, async ({ page, snap }) => {
        await serveSlowly(page, 0);
        await page.setContent(`<body style="margin: 0">${icon()}</body>`);
        await page.evaluate(() => {
          window.IntersectionObserver = class {
            observe() {}
            disconnect() {}
          };
        });
        await snap('fixture/stubbed-observer');

        expect(await hasIconAt(page, picture('stubbed-observer'), 20, 20)).toBe(true);
      });

      test('a broken image does not hold the picture up', { tag: JOURNEY }, async ({ page, snap }) => {
        await page.route(ICON, (route) => route.abort());
        await page.setContent(`<body>${icon()}<img></body>`);
        await snap('fixture/broken-image');

        expect(existsSync(picture('broken-image'))).toBe(true);
      });

      test('an image out of view or hidden does not hold the picture up', { tag: JOURNEY }, async ({ page, snap }) => {
        await page.route(ICON, () => {}); // never answered
        await page.setContent(
          `<body>${icon('hidden')}
            <div style="height: 50px; overflow: hidden"><div style="height: 300px"></div>${icon('loading="lazy"')}</div>
            <div style="height: 20000px"></div>${icon()}${icon('loading="lazy"')}</body>`,
          { waitUntil: 'commit' }
        );
        await snap('fixture/out-of-view');

        expect(existsSync(picture('out-of-view'))).toBe(true);
      });

      test('a full-page picture has the images further down', { tag: JOURNEY }, async ({ page, snap }) => {
        await serveSlowly(page, 500);
        await page.setContent(
          `<body style="margin: 0"><div style="height: 9000px"></div>${icon('loading="lazy" style="display: block"')}</body>`
        );
        await snap('fixture/full-page', { fullPage: true });

        expect(await hasIconAt(page, picture('full-page'), 20, 9020)).toBe(true);
      });
    });

    test.describe('an image that never answers', () => {
      test.use({ journeyboard: { requireTag: JOURNEY, imageTimeout: 300 } });

      test('delays the picture up to imageTimeout, then it is taken', { tag: JOURNEY }, async ({ page, snap }) => {
        await page.route(ICON, () => {});
        await page.setContent(`<body><img src="${ICON}"></body>`, { waitUntil: 'commit' });
        const start = Date.now();

        await snap('fixture/stuck-image');

        expect(Date.now() - start).toBeGreaterThanOrEqual(290);
        expect(existsSync(path.join(dir, 'fixture', 'stuck-image.jpg'))).toBe(true);
      });

      test.describe('on every screen', () => {
        test.use({ journeyboard: { requireTag: JOURNEY, imageTimeout: 1500 } });

        test('images that do load leave the time for later pictures alone', { tag: JOURNEY }, async ({ page, snap }) => {
          await serveSlowly(page, 500); // well under the 1500 ms each time, over it in total

          for (const step of ['slow-one', 'slow-two', 'slow-three', 'slow-four']) {
            await page.setContent(`<body style="margin: 0"><img src="${ICON}?${step}"></body>`, { waitUntil: 'commit' });
            await snap(`fixture/${step}`);
            expect(await hasIconAt(page, path.join(dir, 'fixture', `${step}.jpg`), 20, 20), step).toBe(true);
          }
        });

        test('costs the test imageTimeout once, not once per picture', { tag: JOURNEY }, async ({ page, snap }) => {
          await page.route(ICON, () => {});
          await page.setContent(`<body><img src="${ICON}"></body>`, { waitUntil: 'commit' });
          const start = Date.now();

          for (const step of ['stuck-one', 'stuck-two', 'stuck-three', 'stuck-four']) await snap(`fixture/${step}`);

          // Four full waits would be 6 s.
          expect(Date.now() - start).toBeLessThan(4000);
          expect(existsSync(path.join(dir, 'fixture', 'stuck-four.jpg'))).toBe(true);
        });
      });
    });

    test('rejects a from that is not flow/step', { tag: JOURNEY }, async ({ page, snap }) => {
      await page.setContent(PAGE);
      await expect(snap('fixture/bad-from', { from: 'First screen' })).rejects.toThrow(/from "First screen" must be/);
    });

    test('rejects a name that is not flow/step', { tag: JOURNEY }, async ({ page, snap }) => {
      await page.setContent(PAGE);
      await expect(snap('Onboarding/Step 1')).rejects.toThrow(/must be flow\/step/);
    });
  });

  test.describe('without a shots folder', () => {
    test.use({ journeyShotsDir: '' });

    test('snap writes nothing', { tag: JOURNEY }, async ({ page, snap }) => {
      await page.setContent(PAGE);
      await snap('fixture/nothing');

      // With no folder, a write would land relative to the working directory.
      expect(existsSync(path.join(process.cwd(), 'fixture'))).toBe(false);
      expect(readdirSync(process.cwd()).filter((file) => file.endsWith('.ndjson'))).toEqual([]);
    });
  });

  // With requireTag set, the fixture refuses an untagged test before its body runs.
  test.fail('snap in an untagged test fails', async ({ snap }) => {
    await snap('fixture/untagged');
  });
});
