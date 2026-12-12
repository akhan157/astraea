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

    const [download] = await Promise.all([page.waitForEvent('download'), button('Download history').click()]);
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    const { ledger } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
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
    assert.deepEqual(errors, []);
    console.log('Project iteration passed branching, checkpoint history, reload and comparison');
  } finally {
    await page.close();
  }
}
