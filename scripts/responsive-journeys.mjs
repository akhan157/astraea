import assert from 'node:assert/strict';

/**
 * Responsive layout journeys (0.12 audit, issues #20–#24, #27 and #28): at desktop,
 * the smallest supported laptop and phone portrait/landscape windows, every
 * stage, top-bar control, status-bar unit toggle and Flight dock tab must be
 * reachable by a user, and Verify must judge an over-stable margin the same way
 * in its ruleset table and its stability gate.
 *
 * "Reachable" means on screen now, or inside a container the user can scroll
 * (overflow auto/scroll). A control clipped by overflow:hidden fails even
 * though a script could scroll it, because a person cannot.
 */
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
  { width: 844, height: 390 },
];
const STAGES = ['Design', 'Aero', 'Flight', 'Verify', 'Build'];
const DOCK_TABS = ['Timeline', 'Events', 'Mission & Weather', 'Monte Carlo', 'Trade study', 'Results'];

async function reachable(locator) {
  if ((await locator.count()) === 0) return 'not found';
  return locator.first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return 'zero size';
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const ar = a.getBoundingClientRect();
      const cs = getComputedStyle(a);
      const clipX = r.left < ar.left - 1 || r.right > ar.right + 1;
      const clipY = r.top < ar.top - 1 || r.bottom > ar.bottom + 1;
      if (clipX && cs.overflowX !== 'visible' && !/auto|scroll/.test(cs.overflowX)) return `clipped by overflow-x:${cs.overflowX} <${a.tagName.toLowerCase()}>`;
      if (clipY && cs.overflowY !== 'visible' && !/auto|scroll/.test(cs.overflowY)) return `clipped by overflow-y:${cs.overflowY} <${a.tagName.toLowerCase()}>`;
      if ((clipX && /auto|scroll/.test(cs.overflowX)) || (clipY && /auto|scroll/.test(cs.overflowY))) return 'ok';
    }
    return r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1 ? 'ok' : 'off-screen';
  });
}

export async function responsiveJourneys(browser, origin) {
  const failures = [];
  const check = async (where, name, locator) => {
    const verdict = await reachable(locator);
    if (verdict !== 'ok') failures.push(`${where}: ${name} ${verdict}`);
  };
  for (const viewport of VIEWPORTS) {
    const where = `${viewport.width}×${viewport.height}`;
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem('astraea.workstation.toured', '1'));
    await page.goto(new URL('app/', origin).href);
    await page.locator('header, button:has-text("Continue anyway")').first().waitFor({ timeout: 60_000 });
    const gate = page.getByRole('button', { name: 'Continue anyway' });
    if (await gate.isVisible()) await gate.click();
    const header = page.locator('header').first();
    await header.waitFor();
    const rail = page.getByRole('navigation', { name: 'Workspaces' });
    for (const name of STAGES) await check(where, `stage ${name}`, rail.getByRole('button', { name, exact: true }));
    for (const name of ['Toggle parts panel', 'Project menu', 'Toggle inspector']) await check(where, name, header.getByRole('button', { name, exact: true }));
    await check(where, 'Search', header.getByRole('button', { name: /^Command palette/ }));
    // Wait out a restored session's run, so the button carries its idle name.
    await header.getByRole('button', { name: /Run simulation/ }).waitFor({ timeout: 90_000 });
    await check(where, 'Run', header.getByRole('button', { name: /Run simulation/ }));
    await check(where, 'in · ft', page.locator('footer').getByText('in · ft', { exact: true }));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${where}: the page must not scroll sideways`);

    await rail.getByRole('button', { name: 'Flight', exact: true }).click();
    await header.getByRole('button', { name: /Run simulation/ }).click();
    await page.getByRole('tab', { name: 'Results', exact: true }).waitFor({ timeout: 90_000 });
    // Measure the finished run, not the running/stale strip.
    await header.getByRole('button', { name: /Run simulation/ }).waitFor({ timeout: 90_000 });
    await page.waitForFunction(() => !/Running/.test(document.querySelector('footer')?.textContent ?? ''), undefined, { timeout: 90_000 });
    await page.waitForTimeout(500);
    for (const name of DOCK_TABS) await check(where, `dock tab ${name}`, page.getByRole('tab', { name, exact: true }));
    // The first finding's Go-to button stays on screen, not cut off by the header strip.
    const goTo = page.locator('[data-first-finding] button');
    if (await goTo.count()) {
      const box = await goTo.boundingBox();
      const strip = await page.locator('[data-run-summary]').boundingBox();
      if (viewport.width >= 1280 && box && strip && box.x + box.width > strip.x + strip.width + 1) failures.push(`${where}: first finding Go-to button cut off by the run summary strip (button ${Math.round(box.x)}–${Math.round(box.x + box.width)}, strip ends ${Math.round(strip.x + strip.width)})`);
    }
    // Expand gives Trade study the stage when 3D pose is open; Restore puts the dock back.
    await page.getByRole('tab', { name: 'Trade study', exact: true }).click();
    const showPose = page.getByRole('button', { name: /Show 3D pose/i });
    if (await showPose.isVisible().catch(() => false)) await showPose.click();
    const before = (await page.getByRole('tabpanel').boundingBox())?.height ?? 0;
    await page.getByRole('button', { name: 'Expand panel' }).click();
    const expanded = (await page.getByRole('tabpanel').boundingBox())?.height ?? 0;
    if (viewport.height >= 800) assert.ok(expanded > before + 100, `${where}: Expand must enlarge the dock (${before} → ${expanded} px)`);
    await page.getByRole('button', { name: 'Restore panel size' }).click();

    if (viewport.width === 1440) {
      await rail.getByRole('button', { name: 'Verify', exact: true }).click();
      const overStable = page.locator('[data-score-row="rule:marginMaxCal"]');
      const gateRow = page.locator('[data-score-row="static_margin"]');
      const gateText = await gateRow.innerText();
      const status = await overStable.locator('[data-check-status]').getAttribute('data-check-status');
      if (/Caution/i.test(gateText)) assert.equal(status, 'caution', 'Verify: the over-stable ruleset row must agree with the Caution stability gate');
      assert.notEqual(status, 'fail', 'Verify: an over-stable margin is a screen, never a fail');
    }
    await context.close();
  }
  assert.deepEqual(failures, [], `Responsive layout:\n${failures.join('\n')}`);
  console.log(`Responsive journeys passed: stages, top bar, units, dock tabs and Expand reachable at ${VIEWPORTS.map((v) => `${v.width}×${v.height}`).join(', ')}; Verify over-stable reads caution`);
}
