import assert from 'node:assert/strict';
import { expect } from 'playwright/test';

// A returning user starts with an empty browser library. Exercise actual UI
// actions and downloaded files so this also catches broken persistence wiring.
export async function iterationJourney(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const revisions = page.getByRole('tab', { name: /^Revisions/ });
  const downloadText = async label => {
    const [download] = await Promise.all([page.waitForEvent('download'), (typeof label === 'string' ? button(label) : label).click()]);
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8');
  };
  const checkpoint = async (label, note) => {
    await page.getByLabel('Revision checkpoint label').fill(label);
    await page.getByLabel('Revision checkpoint note').fill(note);
    await button('Save revision').click();
    await expect(page.getByRole('list', { name: 'Saved revision snapshots' })).toContainText(note);
  };
  try {
    await page.addInitScript(() => {
      localStorage.setItem('astraea.workstation.toured', '1');
      Object.defineProperty(window, 'showSaveFilePicker', { value: undefined });
    });
    await page.goto(new URL('app/', origin).href);
    await revisions.click();
    await checkpoint('Review A', 'Original review copy');
    await button('Branch').click();
    await page.getByLabel('New variant name').fill('Field notes');
    await button('Create variant').click();
    await expect(revisions).toContainText('Field notes');
    await checkpoint('Review B', 'Second review copy');

    const { ledger } = JSON.parse(await downloadText('Download history'));
    const baseline = ledger.revisions.find(r => r.label === 'Review A');
    const target = ledger.revisions.find(r => r.label === 'Review B');
    const branch = ledger.variants.find(v => v.name === 'Field notes');
    assert.equal(branch.branchedFromRevisionId, baseline.id);
    assert.equal(target.variantId, branch.id);
    assert.equal(target.note, 'Second review copy');
    assert.equal(ledger.activeVariantId, branch.id);

    await page.reload();
    await revisions.click();
    await page.getByLabel('Comparison baseline snapshot').selectOption(baseline.id);
    await page.getByLabel('Comparison target snapshot').selectOption(target.id);
    await expect(page.getByRole('table', { name: 'Snapshot metric comparison' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Verification check comparison' })).toBeVisible();
    await button('Add note').click();
    await page.getByLabel('Note title').fill('Decision memo');
    await page.getByLabel('Note body').fill('Private meeting details');
    await page.getByLabel('Revision', { exact: true }).selectOption(target.id);
    await button('Save note').click();
    await expect(page.getByRole('article', { name: 'Decision memo' })).toContainText('Review B');
    for (const format of ['HTML', 'Markdown']) {
      const report = await downloadText('Download ' + format);
      for (const text of ['Review A', 'Review B', 'Provenance', 'Limitations']) assert.ok(report.includes(text), text);
      assert.doesNotMatch(report, /Private meeting details|Second review copy/);
      if (format === 'HTML') {
        const printPage = await browser.newPage();
        try {
          await printPage.emulateMedia({ media: 'print' });
          await printPage.setContent(report);
          await expect(printPage.getByRole('heading', { name: 'Astraea comparison report' })).toBeVisible();
          assert.ok(await printPage.evaluate(() => document.body.scrollWidth <= innerWidth));
        } finally {
          await printPage.close();
        }
      }
    }
    await button('Set up team').click();
    await page.getByLabel('Team name', { exact: true }).fill('Test group');
    await page.getByLabel('Your name as project owner').fill('Alex');
    await page.getByLabel('Contributors (one per line, excluding owner)').fill('Sam');
    await button('Save team').click();
    const discussion = page.getByRole('region', { name: 'Checkpoint discussion' });
    await discussion.getByRole('combobox').selectOption(target.id);
    await discussion.getByRole('textbox').fill('Explain the change');
    await button('Request changes').click();
    await page.getByLabel('Your name', { exact: true }).selectOption('Sam');
    await discussion.getByRole('textbox').fill('Review complete');
    await expect(button('Approve for team review')).toBeDisabled();
    await button('Resolve request #1').click();
    await discussion.getByRole('textbox').fill('See decision memo');
    await button('Resolve request').click();
    await discussion.getByRole('textbox').fill('Review complete');
    await button('Approve for team review').click();
    await expect(discussion.getByRole('status')).toContainText('Approved for team review');
    for (const label of ['Export printable HTML', 'Export Markdown']) {
      const report = await downloadText(label);
      assert.match(report, /Review complete/);
      assert.doesNotMatch(report, /Private meeting details|Second review copy/);
    }
    const name = page.getByRole('textbox', { name: 'Vehicle name' });
    await name.fill('Unfinished review');
    await name.press('Tab');
    const snapshots = page.getByRole('list', { name: 'Saved revision snapshots' });
    await snapshots.getByRole('listitem').filter({ hasText: 'Second review copy' })
      .getByRole('button', { name: 'Restore', exact: true }).click();
    const warning = page.getByRole('alertdialog', { name: 'Unsaved changes protection' });
    await warning.getByRole('button', { name: 'Cancel' }).click();
    await expect(name).toHaveValue('Unfinished review');
    await expect(warning).toHaveCount(0);
    await button('Project menu').click();
    await page.getByText('Project dashboard', { exact: true }).click();
    await button('Project timeline').click();
    const timeline = page.getByRole('region', { name: 'Project timeline' });
    await timeline.getByLabel('Search timeline').fill('private meeting');
    await timeline.getByLabel('Filter by variant').selectOption({ label: 'Field notes' });
    const memo = timeline.getByRole('button', { name: /Decision memo/ });
    await memo.press('Enter');
    await timeline.getByRole('button', { name: /Checkpoint · Review B/ }).press('Enter');
    await expect(timeline.getByRole('heading', { name: 'Review B' })).toBeVisible();
    await button('Back to results').press('Enter');
    await expect(memo).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(name).toHaveValue('Unfinished review');
    await button('Project menu').click();
    const archive = await downloadText(page.locator('[data-project="archive-download"]'));
    const clean = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    clean.on('pageerror', error => errors.push(error.message));
    try {
      await clean.addInitScript(interfaceMode => {
        localStorage.setItem('astraea.onboarding.v1', JSON.stringify({ welcomeDismissed: true, interfaceMode }));
      }, browser.browserType().name() === 'webkit' ? 'research' : 'essentials');
      await clean.goto(new URL('app/', origin).href);
      const vehicle = clean.getByRole('textbox', { name: 'Vehicle name' });
      await vehicle.fill('Keep this work');
      await vehicle.press('Tab');
      const openProjectMore = async () => {
        const more = clean.locator('[data-project-more]');
        if (await more.count() > 0 && await more.evaluate(el => !el.hasAttribute('open'))) {
          await more.locator('summary').click();
        }
      };
      await clean.getByRole('button', { name: 'Project menu' }).click();
      await openProjectMore();
      const upload = async content => {
        const [chooser] = await Promise.all([
          clean.waitForEvent('filechooser'), clean.locator('[data-project="archive-import"]').click(),
        ]);
        await chooser.setFiles({ name: 'test.astraea-archive.json', mimeType: 'application/json', buffer: Buffer.from(content) });
      };
      const damaged = JSON.parse(archive);
      damaged.historyJson += ' ';
      await upload(JSON.stringify(damaged));
      await expect(clean.getByText(/Archive integrity check failed/)).toBeVisible();
      await expect(vehicle).toHaveValue('Keep this work');
      await upload(archive);
      const review = clean.getByRole('alertdialog', { name: 'Review project archive' });
      await expect(review).toContainText('unsaved changes');
      await review.getByText('Keep my project').click();
      await expect(vehicle).toHaveValue('Keep this work');
      await upload(archive);
      await review.getByText('Replace project').click();
      await expect(vehicle).toHaveValue('Unfinished review');
      await clean.getByLabel('Library project name').fill('Archive copy');
      await clean.locator('[data-project="library-save"]').click();
      const savedCopy = clean.getByTitle('Open Archive copy (Unfinished review)');
      await expect(savedCopy).toBeVisible();
      // Recreate the stores before reopening. In-memory state can mask a missing ledger.
      await clean.reload();
      await clean.getByRole('button', { name: 'Project menu' }).click();
      await openProjectMore();
      await savedCopy.click();
      // An immediate reload can recover the previous edited snapshot before
      // the debounced session write. Acknowledge that specific warning.
      const replacement = clean.getByRole('alertdialog', { name: 'Replace the current design?' });
      const opened = clean.getByText(/Opened “Archive copy” from browser library/).first();
      await expect(replacement.or(opened).first()).toBeVisible();
      if (await replacement.isVisible()) {
        await expect(replacement).toContainText('You can’t undo this replacement');
        await replacement.getByRole('button', { name: 'Replace', exact: true }).click();
      }
      await expect(opened).toBeVisible();
      await clean.keyboard.press('Escape');
      await clean.getByRole('tab', { name: /^Revisions/ }).click();
      await expect(clean.getByRole('article', { name: 'Decision memo' })).toContainText('Review B');
      const restored = clean.getByRole('region', { name: 'Checkpoint discussion' });
      await restored.getByRole('combobox').selectOption(target.id);
      await expect(restored.getByRole('status')).toContainText('Approved for team review');
      await expect(clean.getByLabel('Your name', { exact: true })).toHaveValue('');
      await expect(clean.getByLabel('Comparison baseline snapshot')).toContainText('Review A');
      await expect(clean.getByRole('tab', { name: /^Revisions/ })).toContainText('Field notes');
    } finally {
      await clean.close();
    }
    assert.deepEqual(errors, []);
    console.log('Project iteration passed branching, comparison reports, timeline links and archive recovery');
  } finally {
    await page.close();
  }
}
