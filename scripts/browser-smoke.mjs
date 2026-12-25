import { interruptedEditJourney, sizingJourney } from './sizing-journey.mjs';
import { iterationJourney } from './iteration-journey.mjs';
import { landingJourney } from './landing-journey.mjs';
import { firstVisitJourney } from './first-visit-journey.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';
import { preview } from 'vite';
import { calibrationJourney, previewJourneys, shareFlightJourney } from './preview-journeys.mjs';
import { accuracyBundleJourneys, previewDepth } from './preview-depth.mjs';
import { isHarnessNoise } from './browser-harness-noise.mjs';
import { collegiateJourneys } from './collegiate-journeys.mjs';
import { responsiveJourneys } from './responsive-journeys.mjs';
import { v013Journeys } from './v013-journeys.mjs';
import { v014Journeys } from './v014-journeys.mjs';
import { v015Journeys } from './v015-journeys.mjs';
import { resolveParallelWorkers, runParallelShards, selectGroups } from './journey-shards.mjs';

// Vite preview does not apply Pages' _headers. Exercise the built app with
// the exact production CSP, including worker and WebAssembly restrictions.
const browserName = process.env.ASTRAEA_BROWSER ?? 'chromium';
const browserType = { chromium, firefox, webkit }[browserName];
assert.ok(browserType, `Unknown ASTRAEA_BROWSER: ${browserName}`);
const remote = process.env.ASTRAEA_PREVIEW_URL;
const headers = remote ? '' : await readFile(new URL('../dist/_headers', import.meta.url), 'utf8');
const csp = headers.match(/^  Content-Security-Policy: (.+)$/m)?.[1];
if (!remote) assert.ok(csp, 'Built site must include its Cloudflare CSP');
const parallelWorkers = resolveParallelWorkers(process.env, { maxWorkers: 8 });
if (parallelWorkers > 1) {
  await runParallelShards(fileURLToPath(import.meta.url), parallelWorkers, { label: browserName });
  process.exit(0);
}
const server = remote ? null : await preview({ preview: {
  host: '127.0.0.1', port: 0, open: false,
  headers: { 'Content-Security-Policy': csp },
} });
let browser;
try {
  browser = await browserType.launch(browserName === 'chromium' ? {
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  } : {});
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  const watch = (target) => {
    target.on('pageerror', (error) => errors.push(error.message));
    target.on('console', (message) => {
      if (message.type() === 'error' && !isHarnessNoise(message.text())) errors.push(message.text());
    });
  };
  watch(page);
  page.context().on('page', watch);
  const origin = remote ?? server.resolvedUrls.local[0];
  await page.addInitScript(() => localStorage.setItem('astraea.workstation.toured', '1'));
  // The existing journeys exercise the research aero/flight-model toggles, which
  // are hidden by default (Milestone 0); collegiate-journeys.mjs checks the default.
  await page.addInitScript(() => localStorage.setItem('astraea.research-models.v1', 'on'));
  const response = await page.goto(new URL('app/', origin).href);
  assert.equal(response.status(), 200);
  assert.ok(response.headers()['content-security-policy'], 'App must receive a CSP');
  // A cold software-GL start can show the labeled WebGL fallback for a beat
  // before the first real context exists. Accept either signal, never the
  // absence of both (verified on the initial Design workspace before switching to chart-first Flight).
  await page.locator('main canvas:visible, [data-webgl-fallback="true"]').first().waitFor({ timeout: 30_000 });
  const webglFallback = await page.locator('[data-webgl-fallback="true"]').count();
  assert.ok(webglFallback > 0 || await page.locator('main canvas:visible').count(), '3D viewport must render');
  await page.getByRole('banner').getByRole('button', { name: /Run simulation/ }).click({ timeout: 60_000 });
  const apogee = page.locator('[aria-label^="Apogee (committed run) "]');
  await apogee.waitFor({ timeout: 60_000 });
  const label = await apogee.getAttribute('aria-label');
  const meters = Number(label.match(/run\) ([\d,.]+) m/)[1].replaceAll(',', ''));
  // Regression pin from the packaged desktop NASA Student Launch baseline.
  // Rounded UI values: not an independent physical-validation claim.
  // K3: the default flight is now the built-up drag (546.5 m on this template, was 532.8 m on the
  // legacy tables); the legacy figure stays reachable with "Use built-up drag in flights" off.
  assert.ok(Math.abs(meters - 547) < 2, `K3 default NASA Student Launch ~547 m (legacy tables: ~534 m); browser returned ${label}`);
  console.log(`${browserName} smoke passed: ${label}; WebAssembly workers under production CSP`);
  // Independent journeys, in run order. Seconds are Chromium times on a slow CI
  // runner and only balance the shards.
  const groups = [
    { name: 'sizing', seconds: 59, run: async () => {
      await sizingJourney(browser, origin);
      await interruptedEditJourney(browser, origin);
    } },
    { name: 'iteration', seconds: 65, run: () => iterationJourney(browser, origin) },
    { name: 'responsive', seconds: 106, run: async () => {
      await landingJourney(browser, origin);
      await firstVisitJourney(browser, origin);
    } },
    { name: 'collegiate', seconds: 25, run: () => collegiateJourneys(browser, origin) },
    { name: 'v013', seconds: 55, run: () => v013Journeys(browser, origin) },
    { name: 'v014', seconds: 36, run: () => v014Journeys(browser, origin) },
    { name: 'v015', seconds: 23, run: () => v015Journeys(browser, origin) },
    { name: 'responsive', seconds: 87, run: () => responsiveJourneys(browser, origin) },
    // previewDepth continues on the project that previewJourneys leaves open.
    { name: 'preview', seconds: 329, run: async () => {
      await previewJourneys(page, origin);
      await previewDepth(page, origin);
    } },
    { name: 'calibration', seconds: 62, run: async () => {
      // This workflow imports an unrelated file and needs an empty single-copy
      // slot. Never let it replace the other tab's project from previewDepth.
      const isolated = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
      try {
        isolated.on('page', watch);
        const isolatedPage = await isolated.newPage();
        await isolatedPage.addInitScript(() => {
          if (location.origin === 'null') return;
          localStorage.setItem('astraea.workstation.toured', '1');
          localStorage.setItem('astraea.research-models.v1', 'on');
          Object.defineProperty(window, 'showSaveFilePicker', { value: undefined });
        });
        await calibrationJourney(isolatedPage, origin);
      } finally {
        await isolated.close();
      }
    } },
    // Share opens on the project the accuracy journeys leave in this browser.
    { name: 'accuracy', seconds: 100, run: async () => {
      await accuracyBundleJourneys(page, origin);
      await shareFlightJourney(page, origin);
    } },
  ];
  const selected = selectGroups(groups, process.env.ASTRAEA_ONLY_JOURNEYS, process.env.ASTRAEA_JOURNEY_SHARD);
  console.log(`${browserName} journeys: ${selected.map((group) => group.name).join(', ')}`);
  for (const group of selected) await group.run();
  assert.deepEqual(errors, [], 'Browser runtime / CSP errors');
  console.log(`${browserName} finished with no browser runtime or CSP errors`);
} finally {
  await browser?.close();
  if (server) await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
}
