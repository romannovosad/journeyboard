// The `snap` fixture itself: what it writes, what it refuses, and the options it takes. It photographs a static
// page and writes into a temporary folder of its own, never into JOURNEYBOARD_SHOTS, so nothing here reaches the
// demo board.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { expect, JOURNEY, test } from 'journeyboard/playwright';

const PAGE = '<main style="font: 16px system-ui; padding: 40px"><h1>Snap fixture</h1><p>Static page.</p></main>';
const FIXED_NOW = new Date('2026-09-29T14:30:00Z');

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
