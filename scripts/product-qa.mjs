// Exercise the built workstation with fresh profiles. Never use a user project.
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createServer, preview } from 'vite';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { resolveParallelWorkers, runParallelShards, selectGroups } from './journey-shards.mjs';

const headers = await readFile(new URL('../dist/_headers', import.meta.url), 'utf8');
const csp = headers.match(/^  Content-Security-Policy: (.+)$/m)?.[1];
assert.ok(csp);
const stages = ['Design', 'Aero', 'Flight', 'Verify', 'Build'];
const rounds = Number(process.env.QA_ROUNDS ?? 2);
assert.ok(Number.isSafeInteger(rounds) && rounds > 0);
const parallelWorkers = resolveParallelWorkers(process.env, {
  maxWorkers: process.env.QA_LARGE === '1' ? 7 : 6,
});
if (parallelWorkers > 1) {
  await runParallelShards(fileURLToPath(import.meta.url), parallelWorkers, { label: 'Product QA' });
  process.exit(0);
}
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false,
  headers: { 'Content-Security-Policy': csp } } });
const errors = [];
let browser;
try {
  browser = await chromium.launch({ args: process.env.ASTRAEA_HARDWARE === '1'
    ? ['--use-angle=gl', '--enable-gpu'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const origin = server.resolvedUrls.local[0];
  const modeGroup = (mode, seconds) => ({ name: mode, seconds, run: () => workspaceControls(browser, origin, mode) });
  // Every group opens its own browser context. Seconds are from a slow CI runner
  // and only balance the shards.
  const groups = [
    modeGroup('essentials', 49),
    modeGroup('advanced', 56),
    modeGroup('research', 59),
    { name: 'occupied-slot', seconds: 19, run: () => occupiedSlot(browser, origin) },
    { name: 'immediate-reload', seconds: 83, run: () => immediateReload(browser, origin) },
    { name: 'cross-tab-library', seconds: 30, run: () => crossTabLibrary(browser, origin) },
    ...(process.env.QA_LARGE === '1'
      ? [{ name: 'large-session', seconds: 45, run: () => largeSession(browser, origin) }] : []),
  ];
  const selected = selectGroups(groups, undefined, process.env.ASTRAEA_JOURNEY_SHARD);
  console.log(`Product QA groups: ${selected.map((group) => group.name).join(', ')}`);
  for (const group of selected) await group.run();
  assert.deepEqual(errors, []);
  console.log('Product QA finished with no page errors');
} finally {
  await browser?.close();
  await server.close();
}

async function workspaceControls(browser, origin, mode) {
  const page = await browser.newPage({ viewport: { width: 1536, height: 960 } });
  page.setDefaultTimeout(8000);
  page.on('pageerror', err => errors.push([mode, err.message]));
  await page.addInitScript(interfaceMode => {
    localStorage.setItem('astraea.workstation.toured', '1');
    localStorage.setItem('astraea.onboarding.v1', JSON.stringify({ welcomeDismissed: true, interfaceMode }));
  }, mode);
  await page.goto(new URL('app/', origin).href);
  const nav = page.getByRole('navigation', { name: 'Workspaces' });
  const main = page.getByRole('main');
  const go = async name => {
    await nav.getByRole('button', { name, exact: true }).click();
    await expect(main).toHaveAttribute('aria-label', name);
  };
  await page.locator('[data-mass-budget][aria-busy=false]').waitFor();
  const parts = page.getByRole('treeitem');
  const total = await parts.count();
  assert.equal(total, 7);
  let exercised = 0;
  for (let n = 0; n < total; n++) {
    await parts.nth(n).click();
    const sliders = page.locator('[data-inspector-panel] input[type=range]:enabled');
    const count = await sliders.count();
    exercised += count;
    for (let i = 0; i < count; i++) {
      const slider = sliders.nth(i);
      const before = await slider.inputValue();
      const label = await slider.getAttribute('aria-label');
      const max = await slider.getAttribute('max');
      await slider.press(Number(before) >= Number(max) ? 'ArrowLeft' : 'ArrowRight');
      if (await slider.inputValue() === before) {
        assert.fail('No visible step ' + [mode, n, label, before].join(' '));
      }
      await page.keyboard.press('Control+z');
      await expect(slider, mode + ' ' + n + ' ' + label).toHaveValue(before);
      await expect(slider).toBeFocused();
    }
    console.log('Part', mode, n, count);
  }
  assert.ok(exercised >= 26, 'Too few controls in ' + mode);
  const session = await page.context().newCDPSession(page);
  for (let round = 0; round < rounds; round++) {
    for (const name of round % 2 ? [...stages].reverse() : stages) {
      await go(name);
      await expect(main.getByRole('heading', { level: 1 })).toHaveCount(1);
      const ready = { Build: '[data-export-gallery]', Verify: '[data-verify-verdict]' };
      await expect(main.locator(ready[name] ?? '[role="tab"]').first()).toBeVisible();
      const tabs = main.getByRole('tab');
      const names = await tabs.allInnerTexts();
      if (round === 0) console.log('Tabs', mode, name, JSON.stringify(names));
      for (const label of round % 2 ? names.reverse() : names) {
        const tab = tabs.filter({ hasText: label.split('\n')[0] }).first();
        await tab.click();
        await expect(tab).toHaveAttribute('aria-selected', 'true');
        await expect(main).toBeVisible();
      }
    }
    await go('Design');
    await main.getByRole('tab', { name: 'Mass budget' }).click();
    await page.locator('[data-mass-budget][aria-busy=false]').waitFor();
    await session.send('HeapProfiler.collectGarbage');
    const metrics = await session.send('Memory.getDOMCounters');
    const heap = await session.send('Runtime.getHeapUsage');
    console.log('Round', mode, round, metrics, heap.usedSize);
  }
  await page.close();
}

async function crossTabLibrary(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    await context.clock.setFixedTime(new Date('2026-01-01T12:00:00Z'));
    await context.addInitScript(() => localStorage.setItem('astraea.workstation.toured', '1'));
    const open = async (importExample = false) => {
      const page = await context.newPage();
      page.on('pageerror', err => errors.push(['library', err.message]));
      await page.goto(new URL('app/', origin).href);
      if (importExample) {
        await page.locator('[data-mass-budget][aria-busy=false]').waitFor();
        await page.getByRole('button', { name: 'Help menu' }).click();
        await page.getByRole('button', { name: /^Start screen/ }).click();
        const picker = page.getByLabel('Import a rocket file');
        await picker.setInputFiles({ name: 'empty.json', mimeType: 'application/json', buffer: Buffer.alloc(0) });
        await expect(page.getByRole('alert').filter({ hasText: /Could not load empty.json/ }).first()).toBeVisible();
        await picker.setInputFiles('scripts/fixtures/cosmic-cargo-2986.astraea.json');
        await expect(picker).toHaveCount(0);
        await expect(page.getByLabel('Vehicle name', { exact: true })).toHaveValue('Cosmic Cargo (estimated)');
      }
      await page.getByRole('button', { name: 'Project menu' }).click();
      await page.getByLabel('Library project name').fill('Shared QA');
      return page;
    };
    const save = page => page.locator('[data-project=library-save]').click();
    const first = await open(true);
    await save(first);
    await expect(first.locator('[data-project=library-open]')).toBeVisible();
    const second = await open();
    await second.locator('[data-project=library-delete]').click();
    const original = await first.locator('[data-project=library-open]').getAttribute('data-library-id');
    assert.match(original, /^import-/);
    // Recreate the imported slot. A plain overwrite increments updatedAt
    // even with a frozen clock and would never exercise token-only conflicts.
    await first.locator('[data-project=library-delete]').click();
    await first.getByText('Confirm delete', { exact: true }).click();
    await expect(first.locator('[data-project=library-open]')).toHaveCount(0);
    await first.getByLabel('Library project name').fill('Shared QA');
    await save(first);
    await expect(first.locator('[data-project=library-open]')).toHaveAttribute('data-library-id', original);
    await second.getByText('Confirm delete', { exact: true }).click();
    await expect(second.locator('[data-project-status=error]')).toContainText('another tab');
    await save(second);
    await expect(second.locator('[data-library-conflict]')).toBeVisible();
    // The confirmation refers to the revision the second tab originally saw.
    await second.locator('[data-project=library-replace]').click();
    await expect(second.locator('[data-project-status=error]')).toContainText('Nothing was overwritten');
    const reader = await open();
    await expect(reader.locator('[data-project=library-open]')).toHaveCount(1);
    console.log('Two-tab stale delete and overwrite rejected at identical timestamps');
  } finally {
    await context.close();
  }
}

// Opt in to a heavier fixture. Load the test generator in Node so it never
// ships with the workstation or needs a project from the user's machine.
async function largeSession(browser, origin) {
  const modules = await createServer({ server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' });
  let buffer;
  try {
    const { largeProject } = await modules.ssrLoadModule('/src/io/largeProject.fixture.ts');
    const { writeProject } = await modules.ssrLoadModule('/src/formats/projectJson.ts');
    const project = largeProject(4);
    project.vehicle.name = 'QA large session';
    buffer = Buffer.from(writeProject(project));
  } finally {
    await modules.close();
  }
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  let encoders = 0;
  page.on('worker', worker => {
    if (worker.url().includes('workingSessionWorker')) encoders++;
  });
  page.on('pageerror', err => errors.push(['large', err.message]));
  await page.addInitScript(() => localStorage.setItem('astraea.workstation.toured', '1'));
  await page.goto(new URL('app/', origin).href);
  await page.locator('[data-mass-budget][aria-busy=false]').waitFor();
  await page.getByLabel('Import file', { exact: true }).setInputFiles({
    name: 'qa.astraea.json', mimeType: 'application/json', buffer,
  });
  const vehicle = page.getByLabel('Vehicle name', { exact: true });
  const slider = page.getByRole('slider', { name: 'Root chord slider' });
  const select = async () => {
    await expect(vehicle).toHaveValue('QA large session', { timeout: 30000 });
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Design', exact: true }).click();
    await page.getByRole('treeitem', { name: /Stabilizer Fins/ }).click();
    await slider.focus();
  };
  await select();
  const before = await slider.inputValue();
  await slider.evaluate(element => {
    // Capture the last input synchronously. On a busy runner, autosave can
    // start before Playwright returns from the last keyboard command.
    let edit = 0;
    element.addEventListener('input', () => {
      edit++;
      window.qaCommitted = false;
      window.qaEncoded = undefined;
    });
    // Observe the transaction settling without parsing the large JSON in the timing window.
    window.qaCommitted = false;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (request) {
      if (request?.snapshot?.project && edit > 0) {
        const captured = edit;
        this.addEventListener('message', ({ data }) => {
          if (captured === edit) window.qaEncoded = data;
        }, { once: true });
      }
      return post.apply(this, arguments);
    };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'astraea.working-session.v1' && typeof value === 'string' && value === window.qaEncoded) {
        const captured = edit;
        this.transaction.addEventListener('complete', () => {
          if (captured === edit) window.qaCommitted = true;
        });
      }
      return put.apply(this, arguments);
    };
    window.qaLongTasks = [];
    new PerformanceObserver(list => window.qaLongTasks.push(...list.getEntries().map(e => e.duration)))
      .observe({ type: 'longtask' });
  });
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight');
  const edited = await slider.inputValue();
  assert.notEqual(edited, before);
  await page.waitForFunction(() => window.qaCommitted, undefined, { timeout: 30000 });
  await page.waitForTimeout(100); // allow long-task observer delivery
  console.log('Large project bytes', buffer.length, 'long tasks (ms)', await page.evaluate(() => window.qaLongTasks));
  assert.ok(encoders > 0, 'large autosave did not start a background encoder');
  // Simulate losing the page before it can run its best-effort final save.
  // Otherwise that synchronous path can mask a broken background autosave.
  await page.evaluate(() => window.addEventListener('pagehide', event => event.stopImmediatePropagation(),
    { capture: true, once: true }));
  await page.reload();
  await select();
  await expect(slider).toHaveValue(edited);
  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByLabel('Library project name').fill('QA heavy');
  await page.locator('[data-project=library-save]').click();
  await expect(page.locator('[data-project=library-open]')).toHaveCount(1, { timeout: 30000 });
  await page.reload();
  await select();
  await expect(slider).toHaveValue(edited);
  console.log('Large project edit recovered', before, edited);
  await page.close();
}


async function immediateReload(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', err => errors.push(['immediate reload', err.message]));
  await page.addInitScript(() => {
    localStorage.setItem('astraea.workstation.toured', '1');
    // Require the save confirmation itself to be sufficient for recovery.
    window.addEventListener('pagehide', event => event.stopImmediatePropagation(), true);
  });
  await page.goto(new URL('app/', origin).href);
  const ready = () => page.locator('[data-mass-budget][aria-busy=false]').waitFor();
  const name = page.getByLabel('Vehicle name', { exact: true });
  await ready();
  for (const [i, target] of ['save', 'save', 'save', 'library-save', 'library-save'].entries()) {
    const expected = 'Immediate reload ' + i;
    await name.fill(expected);
    await name.press('Tab');
    await page.getByRole('button', { name: 'Project menu' }).click();
    if (target === 'library-save') await page.getByLabel('Library project name').fill(expected);
    await page.locator('[data-project=' + target + ']').click();
    await expect(page.locator('[data-project-status=ok]')).toContainText(target === 'save' ? 'Saved in this browser' : expected);
    await page.reload();
    await ready();
    assert.equal(await name.inputValue(), expected, 'stale state after ' + target);
    // Continue working from automatic recovery, without explicitly opening
    // the slot first. A fresh handle must not forget the last saved revision.
    if (i < 2) continue;
    await page.getByRole('button', { name: 'Project menu' }).click();
    if (target === 'save') await page.locator('[data-project=open]').click();
    else await page.locator('[data-project=library-open]').filter({ hasText: expected }).click();
    await expect(page.locator('[data-project-status=ok]')).toContainText('Opened');
    await expect(name).toHaveValue(expected);
    await page.keyboard.press('Escape');
  }
  // The command palette has no slot revision to confirm an overwrite with.
  await page.getByRole('button', { name: /Command palette/ }).click();
  await page.getByText('Save to browser library', { exact: true }).click();
  await page.getByRole('button', { name: 'Project menu' }).click();
  await expect(page.locator('[data-project-status=error]')).toContainText('Nothing was overwritten');
  await page.locator('[data-project=library-save]').click();
  await expect(page.locator('[data-library-conflict]')).toBeVisible();
  await page.getByRole('button', { name: 'Keep it', exact: true }).click();
  await expect(page.locator('[data-library-conflict]')).toHaveCount(0);
  const libraryName = page.getByLabel('Library project name');
  await expect(libraryName).toBeFocused();
  const remove = page.locator('[data-project=library-delete]').first();
  await remove.click();
  const deletion = page.getByRole('group', { name: 'Confirm deletion' });
  await expect(deletion).toBeVisible();
  await page.locator('[data-project=library-save]').click();
  await expect(deletion).toHaveCount(0);
  await expect(page.locator('[data-library-conflict]')).toBeVisible();
  await remove.click();
  await expect(page.locator('[data-library-conflict]')).toHaveCount(0);
  await expect(deletion.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(remove).toBeFocused();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 844, height: 390 });
  await name.fill('Unsaved follow-up');
  await name.press('Tab');
  const project = page.getByRole('button', { name: 'Project menu' });
  await project.click();
  const row = page.locator('[data-project=library-open]').first();
  await row.focus();
  await page.keyboard.press('Enter');
  const prompt = page.getByRole('alertdialog');
  await expect(prompt).toBeInViewport({ ratio: 0.95 });
  await expect(page.getByRole('button', { name: 'Keep my design' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(prompt).toBeVisible();
  await page.keyboard.press('Escape');
  await project.click();
  await expect(prompt).toHaveCount(0);
  await expect(name).toHaveValue('Unsaved follow-up');
  console.log('Five immediate reloads recovered the confirmed browser saves');
  await page.close();
}

async function occupiedSlot(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', err => errors.push(['occupied slot', err.message]));
  await page.addInitScript(() => localStorage.setItem('astraea.workstation.toured', '1'));
  try {
    await page.goto(new URL('app/', origin).href);
    const name = page.getByLabel('Vehicle name', { exact: true });
    const action = async (hook, message) => {
      await page.getByRole('button', { name: 'Project menu' }).click();
      await page.locator('[data-project=' + hook + ']').click();
      const replace = page.getByRole('button', { name: 'Replace', exact: true });
      if (await replace.isVisible()) await replace.click();
      await expect(page.locator('[data-project-status]')).toContainText(message);
      await page.keyboard.press('Escape');
    };
    await name.fill('Original browser copy');
    await name.press('Tab');
    await action('save', 'Saved in this browser');
    await action('open', 'Opened the copy');
    await page.getByLabel('Import file', { exact: true }).setInputFiles('scripts/fixtures/cosmic-cargo-2986.astraea.json');
    await expect(name).toHaveValue('Cosmic Cargo (estimated)');
    await action('save', 'already has a copy');
    await expect(name).toHaveValue('Cosmic Cargo (estimated)');
    await action('open', 'Opened the copy');
    await expect(name).toHaveValue('Original browser copy');
    console.log('Imported document left the existing browser copy intact');
  } finally {
    await page.close();
  }
}
