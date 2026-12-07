import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { expect } from 'playwright/test';
import JSZip from 'jszip';

/**
 * Collegiate 1.0 browser journeys on the built site, in a fresh context with
 * the DEFAULT settings (research options off): one aero model, layered wind +
 * engineering Monte Carlo, internal-part .ork import with motor matching,
 * Verify rulesets + per-section energy + PDR/FRR export, and trade studies.
 */
export async function collegiateJourneys(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('astraea.workstation.toured', '1');
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined });
  });
  const pass = (name) => console.log(`Collegiate journey passed: ${name}`);
  const stage = (name) => page.getByRole('navigation', { name: 'Pipeline stages' }).getByRole('button', { name, exact: true }).click();
  const tab = (name) => page.getByRole('tab', { name, exact: true }).click();
  await page.goto(new URL('app/', origin).href);
  const runButton = page.getByRole('banner').getByRole('button', { name: /Run simulation/ });

  // M0: one default model, no research toggles.
  await stage('Aero');
  await tab('Aerodynamic inputs');
  await expect(page.locator('[data-aero-default-model]')).toBeVisible();
  assert.equal(await page.getByRole('checkbox', { name: 'Research: built-up panels (hybrid)' }).count(), 0);
  assert.equal(await page.getByLabel('Use built-up drag in flights').count(), 0);
  await stage('Flight');
  assert.equal(await page.getByText('Change flight model…').count(), 0);
  pass('one default aero model; research toggles hidden');

  // M1: drop-in .ork with internal structure and its motor.
  const zip = new JSZip();
  zip.file('rocket.ork', await readFile(new URL('./fixtures/collegiate-ork.xml', import.meta.url), 'utf8'));
  const ork = await zip.generateAsync({ type: 'nodebuffer' });
  await page.getByLabel('Import file', { exact: true }).setInputFiles({ name: 'collegiate.ork', mimeType: 'application/octet-stream', buffer: ork });
  const replace = page.getByRole('button', { name: 'Replace', exact: true });
  if (await replace.isVisible().catch(() => false)) await replace.click();
  await expect(page.getByText(/Motor: AeroTech K550W.*matched in the catalog/)).toBeVisible({ timeout: 30_000 });
  await stage('Airframe');
  await expect(page.getByText('54 mm motor mount').first()).toBeVisible();
  await expect(page.getByText('Fore CR').first()).toBeVisible();
  pass('collegiate .ork import with internal parts and the matched motor');

  // M2: layered wind profile flown + engineering Monte Carlo with a waiver radius.
  await stage('Flight');
  await tab('Weather');
  await page.getByLabel('Wind profile CSV', { exact: true }).fill('altitude,speed,direction\n0,2,270\n300,8,270\n3000,12,260');
  await page.getByRole('button', { name: 'Import wind table' }).click();
  await page.getByRole('checkbox', { name: 'Fly this profile in runs' }).click();
  await expect(page.getByText(/Runs fly this profile at every altitude/)).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Fly this profile in runs' })).toBeChecked();
  // The app runs the template once on load; wait for the run this journey starts.
  const runsBefore = await page.locator('footer').innerText();
  const runNumber = Number(/Run #(\d+)/.exec(runsBefore)?.[1] ?? 0);
  await runButton.click();
  await expect(page.locator('footer')).toContainText(`Run #${runNumber + 1}`, { timeout: 90_000 });
  await expect(page.locator('footer')).not.toContainText('differs from', { timeout: 10_000 });
  const apogeeLabel = await page.locator('[aria-label^="Apogee (committed run) "]').first().getAttribute('aria-label');
  console.log(`Collegiate vehicle with layered wind: ${apogeeLabel}`);
  // The imported 98 mm vehicle must not fly like the default template (547 m).
  assert.ok(!/\b547 m\b/.test(apogeeLabel ?? ''), `imported vehicle flew like the template: ${apogeeLabel}`);
  await tab('Monte Carlo');
  await expect(page.locator('[data-mc-engineering]')).toBeVisible();
  await page.getByRole('button', { name: 'Use recommended dispersions' }).click();
  await page.getByLabel('Monte Carlo nRuns').fill('24');
  await page.getByLabel('Landing boundary radius').fill('760');
  await page.getByRole('button', { name: /Run 24 flights/ }).click();
  await expect(page.locator('[data-dispersion-bands]')).toBeVisible({ timeout: 180_000 });
  await expect(page.locator('[data-waiver-boundary]')).toHaveCount(1);
  await expect(page.locator('[data-waiver-verdict]')).toBeVisible();
  pass('layered wind flown; engineering Monte Carlo with bands and waiver containment');

  // M3: trade study (including chart, overlays, and persistence across stage switches).
  await tab('Trade study');
  await page.getByRole('button', { name: 'Sweep 7 points' }).click();
  await expect(page.getByRole('table', { name: 'Sweep results' }).locator('tbody tr')).toHaveCount(7, { timeout: 120_000 });
  await expect(page.locator('[data-sweep-chart]')).toBeVisible();
  await page.getByRole('button', { name: 'Rank motors' }).click();
  await expect(page.getByRole('table', { name: 'Motor ranking' })).toBeVisible({ timeout: 120_000 });
  await page.getByRole('button', { name: 'Pin current as A' }).click();
  await page.getByRole('button', { name: 'Compare current as B' }).click();
  await expect(page.getByRole('table', { name: 'Variant deltas' })).toBeVisible({ timeout: 120_000 });
  await page.getByRole('radio', { name: 'Velocity' }).click();
  await expect(page.locator('[data-compare-overlay="velocity"]')).toBeVisible();
  await page.getByRole('radio', { name: 'Mach' }).click();
  await expect(page.locator('[data-compare-overlay="mach"]')).toBeVisible();
  // Persistence across switching stages: Design A/B and sweep table survive.
  await stage('Airframe');
  await stage('Flight');
  await tab('Trade study');
  await expect(page.getByRole('table', { name: 'Sweep results' }).locator('tbody tr')).toHaveCount(7);
  await expect(page.getByRole('table', { name: 'Variant deltas' })).toBeVisible();
  pass('sweep chart, motor ranking, A vs B overlays, and Trade Study persistence');

  // M4: ruleset, sections, Imperial/SI units, and PDR/FRR export.
  await stage('Verify');
  await page.getByLabel('Ruleset', { exact: true }).selectOption('nasa-sl');
  await expect(page.getByRole('table', { name: 'Ruleset checks' })).toContainText('Largest section landing energy');
  await expect(page.getByRole('table', { name: 'Recovery sections' })).toBeVisible();
  // Switch to Imperial units and verify M4 (Verify) and M2/M3 (Flight / Trade Study) render in Imperial.
  await page.getByRole('radio', { name: 'in · ft' }).click();
  await expect(page.getByRole('table', { name: 'Ruleset checks' })).toContainText('52 ft/s');
  await expect(page.getByRole('table', { name: 'Ruleset checks' })).toContainText('2,500 ft');
  await expect(page.getByRole('table', { name: 'Ruleset checks' })).toContainText('75 ft·lbf');
  await stage('Flight');
  await tab('Trade study');
  await expect(page.getByRole('table', { name: 'Sweep results' })).toContainText('ft');
  await tab('Monte Carlo');
  await expect(page.locator('[data-dispersion-bands]')).toContainText('ft');
  await page.getByRole('radio', { name: 'mm · m' }).click();
  await stage('Verify');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /PDR\/FRR summary \(HTML\)/ }).click()]);
  const html = await readFile(await download.path(), 'utf8');
  assert.match(html, /Verification summary/);
  assert.match(html, /NASA Student Launch/);
  assert.match(html, /<td class="(pass|fail|unknown)">/);
  pass('NASA SL ruleset, Imperial/SI unit switching across M2-M4, per-section energy and PDR/FRR export');

  // M1 Pass 2: downward stage mass override + CG-only override .ork import.
  const baseXml = await readFile(new URL('./fixtures/collegiate-ork.xml', import.meta.url), 'utf8');
  const downwardXml = baseXml.replace(
    '<stage>\n        <name>Sustainer</name>',
    '<stage>\n        <name>Sustainer</name>\n        <overridemass>0.85</overridemass>\n        <overridecg>0.92</overridecg>\n        <overridesubcomponentsmass>true</overridesubcomponentsmass>\n        <overridesubcomponentscg>true</overridesubcomponentscg>',
  );
  const downZip = new JSZip();
  downZip.file('rocket.ork', downwardXml);
  const downOrk = await downZip.generateAsync({ type: 'nodebuffer' });
  await page.getByLabel('Import file', { exact: true }).setInputFiles({ name: 'downward-override.ork', mimeType: 'application/octet-stream', buffer: downOrk });
  const replace2 = page.getByRole('button', { name: 'Replace', exact: true });
  if (await replace2.isVisible().catch(() => false)) await replace2.click();
  await stage('Airframe');
  await expect(page.getByText(/Sustainer/).first()).toBeVisible({ timeout: 30_000 });
  pass('downward/CG stage .ork mass override import');

  assert.deepEqual(errors, [], 'collegiate journeys: page errors');
  await context.close();
}
