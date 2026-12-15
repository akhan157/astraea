import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isHarnessNoise } from './browser-harness-noise.mjs';

/**
 * End-to-end journeys for the v0.14.0 (Astraea 1.1 beta) features under the production CSP:
 *   1. Nose shapes (PowerLaw n=0.65, SecantOgive k=1.8, LvHaack) + Mach 6.0 Aero sweep chart + CSV export
 *   2. Native 2-stage creation (Add booster stage) + Forward canards + tilt-lockout control
 *      + 2-stage flight run + booster landing summary + booster trajectory toggle + clean working-session save
 */
export async function v014Journeys(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !isHarnessNoise(msg.text())) errors.push(msg.text());
  });

  try {
    await page.addInitScript(() => {
      localStorage.setItem('astraea.workstation.toured', '1');
      Object.defineProperty(window, 'showSaveFilePicker', { value: undefined });
    });
    await page.goto(new URL('app/', origin).href, { waitUntil: 'networkidle' });

    // 1. Nose shapes (PowerLaw n=0.65, SecantOgive k=1.8, LvHaack)
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Design', exact: true }).click();
    await page.locator('[role="treeitem"]').first().click();

    const profileSelect = page.getByRole('combobox', { name: 'Profile' });
    await profileSelect.waitFor({ timeout: 30_000 });

    await profileSelect.selectOption({ label: 'Power Law' });
    const powerInput = page.getByRole('textbox', { name: 'Power exponent n', exact: true });
    await powerInput.waitFor({ timeout: 10_000 });
    assert.equal(await page.getByRole('textbox', { name: 'Ogive radius ratio k', exact: true }).count(), 0);
    await powerInput.fill('0.65');
    await powerInput.press('Enter');

    await profileSelect.selectOption({ label: 'Secant Ogive' });
    const ogiveInput = page.getByRole('textbox', { name: 'Ogive radius ratio k', exact: true });
    await ogiveInput.waitFor({ timeout: 10_000 });
    assert.equal(await page.getByRole('textbox', { name: 'Power exponent n', exact: true }).count(), 0);
    await ogiveInput.fill('1.8');
    await ogiveInput.press('Enter');

    await profileSelect.selectOption({ label: 'LV-Haack' });
    assert.equal(await page.getByRole('textbox', { name: 'Power exponent n', exact: true }).count(), 0);
    assert.equal(await page.getByRole('textbox', { name: 'Ogive radius ratio k', exact: true }).count(), 0);

    const applyBtn = page.getByRole('button', { name: /Apply staged edits/i });
    if (await applyBtn.isVisible()) await applyBtn.click();
    console.log('v0.14 journey passed: PowerLaw (n=0.65), SecantOgive (k=1.8), and LvHaack nose shapes');

    // 1b. Mach 6.0 Aero sweep chart + honest M <= 1.79 blind / M <= 2.50 dev validation scope note + CSV export
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Aero', exact: true }).click();
    await page.getByRole('tab', { name: /Aerodynamic inputs/i }).click();
    const aeroExportBtn = page.getByRole('button', { name: /Export aero CSV/i });
    await aeroExportBtn.waitFor({ timeout: 30_000 });
    await page.waitForFunction(() => !document.querySelector('[data-aero-preview="updating"]'), { timeout: 30_000 });

    const scopeNote = await page.locator('[data-aero-default-model="true"]').textContent();
    assert.ok(scopeNote?.includes('Mach 6.0') && scopeNote?.includes('M 1.79') && scopeNote?.includes('M 2.50'), `Aero default note must state Mach 6.0 ceiling and M 1.79 blind / M 2.50 dev scope (got: ${scopeNote})`);
    const sweepCaption = await page.locator('[data-aero-sweep-charts]').textContent();
    assert.ok(sweepCaption?.includes('61 points') && sweepCaption?.includes('6.0'), `Aero sweep chart must show 61 points to Mach 6.0 (got: ${sweepCaption})`);

    const [aeroDownload] = await Promise.all([
      page.waitForEvent('download'),
      aeroExportBtn.click(),
    ]);
    const aeroCsvPath = await aeroDownload.path();
    assert.ok(aeroCsvPath, 'Aero CSV download path must exist');
    const aeroLines = (await readFile(aeroCsvPath, 'utf8')).trim().split(/\r?\n/);
    assert.equal(aeroLines.length, 62, `Aero CSV must export 61 Mach rows + header (got ${aeroLines.length})`);
    assert.ok(aeroLines[61].startsWith('6.000,'), `Last Aero CSV row must be Mach 6.000 (got ${aeroLines[61]})`);
    console.log('v0.14 journey passed: Mach 6.0 Aero sweep chart, M <= 1.79 blind / M <= 2.50 dev scope note, and 61-row CSV export');

    // 2. Native 2-stage creation + Forward canards + tilt-lockout control
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Design', exact: true }).click();
    await page.getByRole('button', { name: /Add part/i }).click();
    await page.getByRole('button', { name: /Forward canards/i }).click();
    await page.locator('[role="treeitem"]', { hasText: /Forward Canards/i }).waitFor({ timeout: 10_000 });

    await page.getByRole('button', { name: /Add part/i }).click();
    await page.getByRole('button', { name: /Add booster stage/i }).click();
    await page.locator('[data-stage-badge="S1"]').first().waitFor({ timeout: 10_000 });
    assert.ok((await page.locator('[data-stage-badge="S1"]').count()) >= 2, 'Booster components should display S1 badge');
    assert.ok((await page.locator('[data-stage-badge="S2"]').count()) >= 1, 'Sustainer components should display S2 badge');

    const enableLockout = page.getByRole('button', { name: /Enable max ignition tilt lockout/i });
    await enableLockout.scrollIntoViewIfNeeded();
    await enableLockout.click();
    const tiltInput = page.getByRole('textbox', { name: /Max ignition tilt lockout/i });
    await tiltInput.waitFor({ timeout: 10_000 });
    assert.equal((await tiltInput.inputValue()).trim(), '20.0', 'Default max ignition tilt lockout should seed at 20.0 deg');

    // Run 2-stage flight
    await page.getByRole('banner').getByRole('button', { name: /Run simulation/i }).click();
    await page.locator('[aria-label^="Apogee (committed run) "]').waitFor({ timeout: 60_000 });

    // Confirm working-session autosave succeeds without error banner on 2-stage runs
    await page.waitForTimeout(700);
    assert.equal(await page.getByText(/Working session could not be saved/i).count(), 0, '2-stage flight must save cleanly to working session');

    // Verify booster altitude overlay curve & toggle in Timeline
    const boosterToggle = page.locator('[data-channel-toggle="booster"]');
    await boosterToggle.waitFor({ timeout: 15_000 });
    await page.locator('[data-pane-overlay="altitude"]').waitFor({ timeout: 10_000 });
    await boosterToggle.click();
    assert.equal(await page.locator('[data-pane-overlay="altitude"]').count(), 0, 'Booster altitude overlay should hide when toggled off');
    await boosterToggle.click();
    await page.locator('[data-pane-overlay="altitude"]').waitFor({ timeout: 10_000 });

    // Verify booster landing summary card & stage events & tilt-lockout notice on Events tab
    await page.getByRole('tab', { name: /^Events$/i }).click();
    await page.locator('[data-booster-summary="true"]').waitFor({ timeout: 10_000 });
    const eventsText = await page.locator('[data-booster-summary="true"]').textContent();
    assert.ok(eventsText?.includes('Jettisoned booster landing'), 'Events tab must display jettisoned booster landing summary');
    assert.ok((await page.getByText('Stage separation').count()) >= 1, 'Events tab must list Stage separation');
    const lockoutOrCleared = (await page.locator('[data-ignition-lockout="true"], [data-ignition-tilt-cleared="true"]').count());
    assert.ok(lockoutOrCleared >= 1, 'Events tab must report upper-stage ignition tilt-lockout status');

    // Verify clearing tilt-lockout control works cleanly
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Design', exact: true }).click();
    const clearLockout = page.getByRole('button', { name: /Clear max ignition tilt lockout/i });
    await clearLockout.scrollIntoViewIfNeeded();
    await clearLockout.click();
    await page.getByRole('button', { name: /Enable max ignition tilt lockout/i }).waitFor({ timeout: 10_000 });
    console.log('v0.14 journey passed: 2-stage creation, canards, tilt lockout, booster landing summary & trajectory toggle');

    assert.deepEqual(errors, [], 'v0.14 journeys must produce zero console/CSP errors');
  } finally {
    await context.close();
  }
}

async function runStandalone() {
  const { chromium, firefox, webkit } = await import('playwright');
  const { preview } = await import('vite');
  const browserName = process.env.ASTRAEA_BROWSER ?? 'chromium';
  const browserType = { chromium, firefox, webkit }[browserName];
  assert.ok(browserType, `Unknown ASTRAEA_BROWSER: ${browserName}`);
  const headers = await readFile(new URL('../dist/_headers', import.meta.url), 'utf8');
  const csp = headers.match(/^  Content-Security-Policy: (.+)$/m)?.[1];
  assert.ok(csp, 'Built site must include its Cloudflare CSP');
  const server = await preview({
    preview: { host: '127.0.0.1', port: 0, open: false, headers: { 'Content-Security-Policy': csp } },
  });
  let browser;
  try {
    browser = await browserType.launch(browserName === 'chromium' ? {
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    } : {});
    await v014Journeys(browser, server.resolvedUrls.local[0]);
    console.log(`${browserName} v0.14 standalone journey suite passed`);
  } finally {
    await browser?.close();
    await new Promise((res, rej) => server.httpServer.close((err) => (err ? rej(err) : res())));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await runStandalone();
}
