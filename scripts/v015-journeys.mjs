import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isHarnessNoise } from './browser-harness-noise.mjs';

/**
 * End-to-end journeys for the v0.15.0 (Astraea 1.1 RANS-calibrated transonic &
 * boattail model) UI under the production CSP:
 *   1. Aero → Aerodynamic inputs displays Transonic & boattail model defaulting
 *      to Astraea 1.1 RANS-calibrated in both Dark and Light themes cleanly.
 *   2. Switching to Classic Rogers/RASAero parity marks committed flight runs
 *      stale (diff.ts → WhyStale change list), re-running clears staleness, and
 *      switching back to Astraea 1.1 RANS-calibrated marks stale & re-runs cleanly.
 */
export async function v015Journeys(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !isHarnessNoise(msg.text())) errors.push(msg.text());
  });

  try {
    await page.addInitScript(() => {
      localStorage.setItem('astraea.workstation.toured', '1');
    });
    await page.goto(new URL('app/', origin).href, { waitUntil: 'networkidle' });

    // 1. Verify default Transonic & boattail model in Dark & Light themes
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Aero', exact: true }).click();
    await page.getByRole('tab', { name: /Aerodynamic inputs/i }).click();
    const modelSelect = page.getByRole('combobox', { name: /Transonic and boattail model/i });
    await modelSelect.waitFor({ timeout: 30_000 });
    await page.waitForFunction(() => !document.querySelector('[data-aero-preview="updating"]'), { timeout: 30_000 });

    assert.equal(await modelSelect.inputValue(), 'rans_matrix_a', 'Default transonic/boattail model must be Astraea 1.1 RANS-calibrated');
    const optionTexts = await modelSelect.locator('option').allTextContents();
    assert.deepEqual(optionTexts, ['Astraea 1.1 RANS-calibrated', 'Classic Rogers/RASAero parity']);

    // Check select box fits cleanly inside viewport in Dark and Light themes
    for (const themeAction of ['dark', 'light']) {
      if (themeAction === 'light') {
        await page.getByRole('button', { name: /Switch to light launch-field theme/i }).click();
        assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
      }
      const box = await modelSelect.boundingBox();
      assert.ok(box && box.width >= 200 && box.height >= 24 && box.x + box.width <= 1440, `Transonic model select box clipped in ${themeAction} theme: ${JSON.stringify(box)}`);
    }
    await page.getByRole('button', { name: /Switch to dark theme/i }).click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');

    // 2. Run a baseline flight under default Astraea 1.1 RANS-calibrated
    await page.getByRole('banner').getByRole('button', { name: /Run simulation/i }).click();
    const apogee = page.locator('[aria-label^="Apogee (committed run) "]');
    await apogee.waitFor({ timeout: 60_000 });
    await page.locator('[data-stage-header]').getByText(/^Current$/i).waitFor({ timeout: 15_000 });

    // 3. Switch to Classic Rogers/RASAero parity -> must mark Flight stale
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Aero', exact: true }).click();
    await page.getByRole('tab', { name: /Aerodynamic inputs/i }).click();
    await modelSelect.selectOption('classic_oracle');
    assert.equal(await modelSelect.inputValue(), 'classic_oracle');
    await page.waitForFunction(() => !document.querySelector('[data-aero-preview="updating"]'), { timeout: 30_000 });

    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Flight', exact: true }).click();
    const staleBadge = page.locator('[data-stage-header]').getByRole('button', { name: /Stale/i });
    await staleBadge.waitFor({ timeout: 10_000 });
    await staleBadge.click();
    const popover = page.getByText('What changed since the last run').locator('..').locator('..');
    await popover.waitFor({ timeout: 5_000 });
    const staleText1 = await popover.textContent();
    assert.ok(staleText1?.includes('Transonic / boattail model'), `Stale popover must list Transonic / boattail model (got: ${staleText1})`);
    assert.ok(staleText1?.includes('Astraea 1.1 RANS') && staleText1?.includes('Classic parity'), `Stale popover must show human-readable model labels (got: ${staleText1})`);
    await page.keyboard.press('Escape');

    // 4. Re-run -> clears staleness
    await page.getByRole('banner').getByRole('button', { name: /Run simulation/i }).click();
    await page.locator('[data-stage-header]').getByText(/^Current$/i).waitFor({ timeout: 60_000 });

    // 5. Switch back to Astraea 1.1 RANS-calibrated -> marks Flight stale again, then re-run
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Aero', exact: true }).click();
    await page.getByRole('tab', { name: /Aerodynamic inputs/i }).click();
    await modelSelect.selectOption('rans_matrix_a');
    assert.equal(await modelSelect.inputValue(), 'rans_matrix_a');
    await page.waitForFunction(() => !document.querySelector('[data-aero-preview="updating"]'), { timeout: 30_000 });

    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Flight', exact: true }).click();
    await staleBadge.waitFor({ timeout: 10_000 });
    await staleBadge.click();
    await popover.waitFor({ timeout: 5_000 });
    const staleText2 = await popover.textContent();
    assert.ok(staleText2?.includes('Transonic / boattail model'), `Stale popover must list Transonic / boattail model on revert (got: ${staleText2})`);
    assert.ok(staleText2?.includes('Classic parity') && staleText2?.includes('Astraea 1.1 RANS'), `Stale popover must show Classic parity -> Astraea 1.1 RANS (got: ${staleText2})`);
    await page.keyboard.press('Escape');

    await page.getByRole('banner').getByRole('button', { name: /Run simulation/i }).click();
    await page.locator('[data-stage-header]').getByText(/^Current$/i).waitFor({ timeout: 60_000 });

    console.log('v0.15 journey passed: Transonic & boattail model selector (Dark/Light), staleness tracking, and re-run cycle');
    assert.deepEqual(errors, [], 'v0.15 journeys must produce zero console/CSP errors');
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
    await v015Journeys(browser, server.resolvedUrls.local[0]);
    console.log(`${browserName} v0.15 standalone journey suite passed`);
  } finally {
    await browser?.close();
    await new Promise((res, rej) => server.httpServer.close((err) => (err ? rej(err) : res())));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await runStandalone();
}
