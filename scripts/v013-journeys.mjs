import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isHarnessNoise } from './browser-harness-noise.mjs';

/**
 * End-to-end journeys for the v0.13.0 release features under the production CSP:
 *   1. Light / Launch-Field theme toggle + reload persistence
 *   2. Aero Mach-sweep charts (CD/CP) + 1-click Aero CSV export
 *   3. Flight telemetry workbench (extra channels, Hide/Show 3D pose, CSV + SVG export)
 *   4. Monte Carlo drogue deployment delay dispersion
 *   5. Airbrakes 1-click example preset + Verify Altimetry file dropzone
 *   6. Browser Library multi-project save, reload persistence, load, and delete
 *   7. Hierarchical PartsTree indentation under host body tubes
 */
export async function v013Journeys(browser, origin) {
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

    // 1. Light / Launch-Field theme toggle + reload persistence
    const toggle = page.locator('[data-theme-toggle]');
    await toggle.waitFor({ timeout: 30_000 });
    await toggle.click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light', 'Light theme should activate');
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light', 'Light theme should persist across reload');
    console.log('v0.13 journey passed: Light / Launch-Field theme toggles and persists across reload');

    // 7. Hierarchical PartsTree nesting under host tube
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Design', exact: true }).click();
    const nestedItems = page.locator('[role="treeitem"][aria-level="2"]');
    assert.ok((await nestedItems.count()) >= 2, 'PartsTree should visually nest attached parts under host body tube');
    console.log('v0.13 journey passed: PartsTree nests attached fins/parachutes under host tube');

    // 2. Aero Mach-sweep charts + Export aero CSV
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Aero', exact: true }).click();
    await page.getByRole('tab', { name: /Aerodynamic inputs/i }).click();
    const aeroExportBtn = page.getByRole('button', { name: /Export aero CSV/i });
    await aeroExportBtn.waitFor({ timeout: 30_000 });
    await page.waitForFunction(() => !document.querySelector('[data-aero-preview="updating"]'), { timeout: 30_000 });
    const sweepSvgs = page.locator('[data-aero-sweep-charts] svg');
    assert.ok((await sweepSvgs.count()) >= 1, 'Aero Mach sweep charts should render');
    const [aeroDownload] = await Promise.all([
      page.waitForEvent('download'),
      aeroExportBtn.click(),
    ]);
    const aeroCsvPath = await aeroDownload.path();
    assert.ok(aeroCsvPath, 'Aero CSV download path must exist');
    const aeroCsv = await readFile(aeroCsvPath, 'utf8');
    const aeroLines = aeroCsv.trim().split(/\r?\n/);
    assert.ok(aeroLines.length >= 20 && aeroLines[0].toLowerCase().includes('mach'), `Aero CSV must include Mach sweep rows (got ${aeroLines.length})`);
    console.log(`v0.13 journey passed: Aero Mach-sweep charts rendered and exported ${aeroLines.length - 1} CSV rows`);

    // 5a. Airbrakes 1-click example preset
    await page.getByRole('tab', { name: /Air brakes/i }).click();
    await page.getByRole('button', { name: /Load example table/i }).click();
    const areaVal = await page.getByLabel('Air-brake reference area').inputValue();
    assert.ok(Number(areaVal) > 0, 'Airbrakes example preset should populate reference area');

    // 3. Flight telemetry workbench: run sim, extra channels, Hide/Show 3D pose, CSV + SVG export
    await page.getByRole('banner').getByRole('button', { name: /Run simulation/i }).click();
    await page.locator('[aria-label^="Apogee (committed run) "]').waitFor({ timeout: 60_000 });
    await page.getByRole('button', { name: /Accel \(G\)/i }).click();
    await page.getByRole('button', { name: /AoA/i }).click();
    // Flight starts chart-first with 3D playback hidden; toggle 3D playback -> Hide 3D playback.
    await page.getByRole('button', { name: /^3D playback$/i }).click();
    await page.getByRole('button', { name: /Hide 3D playback/i }).waitFor({ timeout: 10_000 });

    const [flightCsvDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Export flight CSV/i }).click(),
    ]);
    const flightCsv = await readFile(await flightCsvDl.path(), 'utf8');
    assert.ok(flightCsv.split(/\r?\n/).length > 20, 'Flight CSV export must contain telemetry rows');

    const [flightSvgDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Export flight SVG/i }).click(),
    ]);
    const flightSvg = await readFile(await flightSvgDl.path(), 'utf8');
    assert.ok(flightSvg.includes('<svg') && flightSvg.includes('Altitude'), 'Flight SVG export must be valid SVG');
    await page.getByRole('button', { name: /Hide 3D playback/i }).click();
    console.log('v0.13 journey passed: Flight workbench channels, Hide/Show 3D pose, and CSV/SVG exports');

    // 4. Monte Carlo drogue delay dispersion
    await page.getByRole('tab', { name: /Monte Carlo/i }).click();
    const drogueInput = page.getByLabel('Monte Carlo drogueDelaySigmaS');
    await drogueInput.scrollIntoViewIfNeeded();
    await drogueInput.fill('1.5');
    const runsInput = page.getByLabel(/Monte Carlo nRuns|^Runs$/i).first();
    await runsInput.fill('6');
    await page.getByRole('button', { name: /Run 6 flights/i }).click();
    await page.locator('[data-dispersion-bands]').waitFor({ state: 'visible', timeout: 60_000 });
    console.log('v0.13 journey passed: Monte Carlo ran with drogue deployment delay dispersion');

    // 5b. Verify Altimetry dropzone
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Verify', exact: true }).click();
    const valToggle = page.locator('[data-validation-toggle]');
    if ((await valToggle.getAttribute('aria-expanded')) === 'false') await valToggle.click();
    await page.locator('[data-altimetry-dropzone]').waitFor({ state: 'visible', timeout: 10_000 });
    console.log('v0.13 journey passed: Airbrakes preset & Verify Altimetry dropzone');

    // 6. Browser Library multi-project save / reload / delete
    await page.getByRole('banner').getByRole('button', { name: 'Project menu', exact: true }).click();
    const slotInput = page.getByLabel('Library project name');
    await slotInput.fill('QA 0.13 Test Rocket');
    await page.getByRole('button', { name: /Save to library/i }).click();
    const delBtn = page.getByRole('button', { name: 'Delete QA 0.13 Test Rocket from browser library' });
    await delBtn.waitFor({ timeout: 10_000 });
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('banner').getByRole('button', { name: 'Project menu', exact: true }).click();
    await delBtn.waitFor({ timeout: 10_000 });
    await delBtn.click();
    await page.keyboard.press('Escape');
    console.log('v0.13 journey passed: Browser Library saved, persisted across reload, and cleaned up');

    // Switch back to Dark cleanly
    await page.locator('[data-theme-toggle]').click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    assert.deepEqual(errors, [], 'v0.13 journeys must produce zero console/CSP errors');
  } finally {
    await context.close();
  }
}
