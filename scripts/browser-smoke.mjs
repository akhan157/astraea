import { interruptedEditJourney, sizingJourney } from './sizing-journey.mjs';
import { iterationJourney } from './iteration-journey.mjs';
import { landingJourney } from './landing-journey.mjs';
import { firstVisitJourney } from './first-visit-journey.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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

// Vite preview does not apply Pages' _headers. Exercise the built app with
// the exact production CSP, including worker and WebAssembly restrictions.
const browserName = process.env.ASTRAEA_BROWSER ?? 'chromium';
const browserType = { chromium, firefox, webkit }[browserName];
assert.ok(browserType, `Unknown ASTRAEA_BROWSER: ${browserName}`);
const remote = process.env.ASTRAEA_PREVIEW_URL;
const headers = remote ? '' : await readFile(new URL('../dist/_headers', import.meta.url), 'utf8');
const csp = headers.match(/^  Content-Security-Policy: (.+)$/m)?.[1];
if (!remote) assert.ok(csp, 'Built site must include its Cloudflare CSP');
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
  // Evidence runs may scope the journeys (the server, CSP, browser and the
  // baseline smoke assertion above are always the same ones).
  const only = process.env.ASTRAEA_ONLY_JOURNEYS;
  if (only === undefined || only === 'sizing') await sizingJourney(browser, origin);
  if (only === undefined || only === 'sizing') await interruptedEditJourney(browser, origin);
  if (only === undefined || only === 'iteration') await iterationJourney(browser, origin);
  if (only === undefined || only === 'responsive') await landingJourney(browser, origin);
  if (only === undefined || only === 'responsive') await firstVisitJourney(browser, origin);
  if (only === undefined || only === 'collegiate') await collegiateJourneys(browser, origin);
  if (only === undefined || only === 'v013') await v013Journeys(browser, origin);
  if (only === undefined || only === 'v014') await v014Journeys(browser, origin);
  if (only === undefined || only === 'v015') await v015Journeys(browser, origin);
  if (only === undefined || only === 'responsive') await responsiveJourneys(browser, origin);
  if (only !== 'sizing' && only !== 'iteration' && only !== 'collegiate' && only !== 'responsive' && only !== 'v013' && only !== 'v014' && only !== 'v015') {
    if (only !== 'accuracy') {
      await previewJourneys(page, origin);
      await previewDepth(page, origin);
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
    }
    await accuracyBundleJourneys(page, origin);
    if (only !== 'accuracy') await shareFlightJourney(page, origin);
  }
  assert.deepEqual(errors, [], 'Browser runtime / CSP errors');
} finally {
  await browser?.close();
  if (server) await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
}
