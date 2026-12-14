import assert from 'node:assert/strict';
import { expect } from 'playwright/test';

// Isolated context so the returning-user preference in browser-smoke cannot hide the welcome.
export async function firstVisitJourney(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    // Exercise the browser download fallback without opening a native OS file picker.
    await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined }));
    await page.goto(new URL('app/', origin).href);
    const button = name => page.getByRole('button', { name });
    const start = button(/^Try a guided example$/);
    await start.waitFor();
    assert.ok(await start.evaluate(el => el === document.activeElement), 'Keyboard starts on the guided example');
    const rect = await start.boundingBox();
    assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= 800, 'Starter action visible without scrolling');
    if (process.env.ASTRAEA_REVIEW_DIR) {
      await page.screenshot({ path: `${process.env.ASTRAEA_REVIEW_DIR}/welcome.png`, animations: 'disabled' });
    }
    assert.equal(await button(/^Workspace · Essentials$/).getAttribute('aria-expanded'), 'false');
    assert.equal(await button(/^Browse examples$/).getAttribute('aria-expanded'), 'false');
    await page.setViewportSize({ width: 800, height: 600 });
    const welcome = page.getByRole('dialog', { name: 'Start a rocket' });
    assert.ok(await welcome.evaluate(el => el.scrollHeight <= el.clientHeight), 'First visit fits without scrolling at 800 × 600');
    await button(/^Browse examples$/).click();
    await button(/^Estes Alpha III/).waitFor();
    await button(/^Browse examples$/).click();
    await page.setViewportSize({ width: 1280, height: 800 });
    await start.click();
    await button(/^Minimize$/).click();
    await button(/^More tools$/).click();
    await button(/^Compare revision$/).waitFor();
    await button(/^Fewer tools$/).click();
    await button(/^Show guide/).click();
    const guide = page.getByRole('dialog', { name: 'Guided tour' });
    const next = () => guide.getByRole('button', { name: 'Next', exact: true }).click();
    await next();
    const field = page.locator('[data-inspector-panel] input[inputmode=decimal]:visible:not([disabled])').first();
    const resume = async step => {
      await button(/^Help menu$/).click();
      await button(/^Learning center & glossary/).click();
      await button(new RegExp(`^Resume guided example \\(Step ${step} of 6\\)$`)).click();
      await guide.getByText(`Step ${step} / 6`, { exact: true }).waitFor();
    };
    const before = await field.inputValue();
    assert.ok(Number.isFinite(Number(before)) && before.length);
    await field.fill(String(Number(before) + 1));
    await field.press('Enter');
    await guide.getByText('Change any value in the Inspector').locator('xpath=ancestor::li').locator('svg.lucide-circle-check').waitFor();
    await page.reload();
    await resume(2);
    await guide.getByText(/Your earlier edit is recorded/).waitFor();
    const restored = await field.inputValue();
    const edited = String(Number(restored) + 1);
    await field.fill(edited);
    await field.press('Enter');
    await expect(field).toHaveValue(edited);
    const undo = guide.getByRole('button', { name: /Try Undo/ });
    await expect(undo).toBeEnabled();
    await undo.press('Control+z');
    // The guide observes the history change before the blurred inspector
    // necessarily renders it. Require both outcomes from a single shortcut.
    await expect(guide.getByText(/Reverse your edit with Undo/).locator('xpath=ancestor::li')
      .locator('svg.lucide-circle-check')).toBeVisible();
    await expect(field).toHaveValue(restored);

    // Retain the extra run and reload. This path used to exceed the library slot limit.
    await page.getByRole("banner").getByRole("button", { name: /Run simulation/ }).click();
    const status = page.locator('[data-run-status="ok"]').filter({ hasText: /Run #\d+ · current/ });
    await status.waitFor();
    assert.equal(await page.getByRole('tab', { name: 'Results', exact: true }).getAttribute('aria-selected'), 'true');
    await page.getByRole('columnheader', { name: 'Change', exact: true }).waitFor();
    const previousRun = Number((await status.innerText()).match(/Run #(\d+)/)[1]);
    await next();
    await guide.getByText(`Run #${previousRun} · current — results match your design`, { exact: true }).waitFor();
    await guide.getByText('The result above was already here. Run again to see the run number change.').waitFor();
    await guide.getByRole('button', { name: 'Pause', exact: true }).click();
    await resume(3);
    await guide.getByText('The result above was already here. Run again to see the run number change.').waitFor();
    await guide.getByRole('button', { name: 'Run simulation' }).click();
    await guide.getByText(`Run #${previousRun + 1} · current — results match your design`, { exact: true }).waitFor();
    assert.equal(await guide.getByText('The result above was already here. Run again to see the run number change.').count(), 0);
    await page.reload();
    await resume(3);
    await guide.getByText('Check that the new results match your design').locator('xpath=ancestor::li').locator('svg.lucide-circle-check').waitFor();
    await next();
    await guide.getByText(/Current liftoff stability/).waitFor();
    await guide.getByRole('button', { name: 'Time (seconds)' }).click();
    await guide.getByText(/Time is on the Flight timeline/).waitFor();
    await guide.getByRole('button', { name: 'Speed (Mach)' }).click();
    await guide.getByText(/Correct. Speed increases/).waitFor();
    const slope = page.getByRole('img', { name: /Normal force slope/ });
    await slope.getByText('Mach', { exact: true }).waitFor();
    assert.equal(await slope.getByText('M 3.11').count(), 0);
    await page.getByRole('button', { name: 'Full range', exact: true }).click();
    await slope.getByText('M 3.11').waitFor();
    await page.getByRole('button', { name: 'Fit data', exact: true }).click();
    await next();
    await guide.getByRole('button', { name: /^Inspect / }).click();
    await next();
    await page.getByLabel('Copy name').fill('  ');
    await button(/Save to library/).click();
    await guide.getByText(/Enter a name for your copy/).waitFor();
    await page.getByLabel('Copy name').fill('Practice copy');
    await button(/Save to library/).click();
    await button(/Reopen saved copy/).click();
    await page.getByText(/Reopened “Practice copy”/).first().waitFor();
    await button(/^Done$/).click();
    await page.getByText(/^Revisions/).first().click();
    await page.getByLabel('Revision checkpoint label').fill('First checkpoint');
    await button(/^Save revision$/).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      button(/^Download history$/).click(),
    ]);
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const bundle = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    assert.equal(bundle.ledger.revisions.at(-1).label, 'First checkpoint');
    await page.reload();
    await page.getByRole('banner').waitFor();
    assert.equal(await start.count(), 0);
    // The responsive suite uses a returning Engineering profile. Check the
    // first-time three-workspace Essentials rail (Design, Results, Checks + More)
    // and its progressive disclosures before switching to Research.
    const stages = page.getByRole('navigation', { name: 'Workspaces' });
    for (const [stage, label, viaMore] of [
      ['Aero', 'aero tools', true],
      ['Results', 'studies', false],
      ['Checks', 'report exports', false],
      ['Build', 'CAD, simulator, motor and flight track exports', true],
    ]) {
      if (viaMore) {
        await stages.getByRole('button', { name: 'More workspaces', exact: true }).click();
        await page.getByRole('dialog', { name: 'More workspaces' }).getByRole('button', { name: new RegExp(`^${stage}\\b`) }).click();
      } else {
        await stages.getByRole('button', { name: stage, exact: true }).click();
      }
      if (stage === 'Checks') {
        const checksTable = page.getByRole('table', { name: 'All checks' });
        await checksTable.waitFor();
        const rowCount = await checksTable.locator('[data-score-row]').count();
        const countedTotal = await page.evaluate(() => {
          return Array.from(document.querySelectorAll('[data-verdict-count]'))
            .reduce((sum, el) => sum + Number(el.firstElementChild?.textContent ?? 0), 0);
        });
        assert.equal(rowCount, countedTotal, 'Essentials Checks rows match verdict counts 1-to-1');
      }
      const show = page.getByRole('button', { name: 'Show ' + label, exact: true });
      const hide = page.getByRole('button', { name: 'Hide ' + label, exact: true });
      await show.click();
      assert.equal(await hide.getAttribute('aria-expanded'), 'true', stage);
      await hide.press('Enter');
      assert.equal(await show.getAttribute('aria-expanded'), 'false', stage);
    }
    await stages.getByRole('button', { name: 'Design', exact: true }).click();
    await button(/^Help menu$/).click();
    await button(/^Research$/).click();
    await page.keyboard.press('Escape');
    await page.locator('summary').filter({ hasText: 'Run provenance' }).click();
    await button(/^How to compare runs$/).click();
    await page.getByRole('dialog', { name: 'Help & Learning Center' }).waitFor();
    await button(/^Engineering$/).click();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByText(/Run provenance ·/).count(), 0);
    // Practice with a real library entry present. A lesson must not replace it.
    await button(/^Help menu$/).click();
    await button(/^Learning center & glossary/).click();
    const search = page.getByRole('searchbox', { name: 'Search help and glossary' });
    await search.waitFor();
    assert.ok(await search.evaluate(el => el === document.activeElement), 'Help starts in search');
    await search.press('Control+k');
    assert.ok(await search.evaluate(el => el === document.activeElement), 'Help keeps focus when palette shortcut is pressed');
    const searchPosition = await search.boundingBox();
    await search.fill('zzzz-no-help-results');
    await page.getByText(/No matching topics/).waitFor();
    assert.deepEqual(await search.boundingBox(), searchPosition, 'Search stays in place when filtering');
    await search.fill('lost work');
    await search.press('ArrowDown');
    const recovery = page.getByRole('option', { name: /Recover missing work/ });
    assert.ok(await recovery.evaluate(el => el === document.activeElement), 'Down focuses the search result');
    await page.keyboard.press('Tab');
    assert.ok(await page.getByRole('region', { name: 'Topic details' }).evaluate(el => el === document.activeElement));
    await search.fill('');
    await search.press('Tab');
    await page.keyboard.press('ArrowRight');
    await page.getByRole('tab', { name: /Lessons/, selected: true }).waitFor({ timeout: 4000 });
    await page.getByRole('option', { name: /Organize saved projects/ }).click();
    await button(/^Save to library as Atlas · Trial$/).click();
    await button(/^Search for Trial$/).click();
    await page.getByText('Lesson complete', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-help-trigger]:focus', { timeout: 4000 });
    await button(/^Project menu$/).click();
    await page.getByText('Project dashboard', { exact: true }).click();
    const dashboard = page.getByRole('dialog', { name: 'Project dashboard' });
    await dashboard.getByRole('searchbox').fill('Practice copy');
    const remove = dashboard.getByRole('button', { name: 'Delete Practice copy from browser library' });
    await remove.press('Enter');
    const cancel = dashboard.getByRole('button', { name: 'Cancel', exact: true });
    assert.ok(await cancel.evaluate(el => el === document.activeElement), 'Cancel receives focus');
    await cancel.press('Enter');
    assert.ok(await remove.evaluate(el => el === document.activeElement), 'Focus returns to the original row');
    await dashboard.getByRole('button', { name: 'Pin Practice copy' }).click();
    await dashboard.getByRole('button', { name: 'Unpin Practice copy' }).waitFor();
    await dashboard.getByRole('button', { name: 'Continue editing' }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Project menu', null, { timeout: 3000 });
    assert.deepEqual(errors, []);
    console.log('First visit passed with guided save, reopen and reload');
  } finally {
    await page.close();
  }
}
