// Two pages, one fresh origin. Use the real browser backends and library implementation.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false }, logLevel: 'error' });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const context = await browser.newContext();
  const pages = await Promise.all([context.newPage(), context.newPage()]);
  for (const page of pages) {
    await page.route('**/blank.html', route => route.fulfill({ contentType: 'text/html', body: '<title>Storage test</title>' }));
    await page.goto(new URL('blank.html', server.resolvedUrls.local[0]).href);
    await page.evaluate(async () => {
      const { createProjectLibrary } = await import('/src/state/projectLibrary.ts');
      const { createProjectEnvelope } = await import('/src/formats/projectJson.ts');
      const { PRESET_ESTES_ALPHA } = await import('/src/state/presets.ts');
      window.doc = createProjectEnvelope({ vehicle: PRESET_ESTES_ALPHA });
      window.backends = [createProjectLibrary(), createProjectLibrary({ indexedDB: null })];
    });
  }
  for (const index of [0, 1]) {
    const save = (expect) => Promise.all(pages.map(page => page.evaluate(async ({ index, expect }) => {
      try {
        const saved = await window.backends[index].saveProjectSlot('Shared', window.doc, { expect });
        if (saved.temporary) throw new Error('Expected persistent storage');
        return 'saved';
      } catch (err) {
        if (!['LibraryBusyError', 'LibraryNameConflictError'].includes(err.name)) throw err;
        return 'conflict';
      }
    }, { index, expect })));
    assert.deepEqual((await save(null)).sort(), ['conflict', 'saved']);
    const rows = await pages[0].evaluate(i => window.backends[i].listSavedProjects(), index);
    assert.equal(rows.length, 1);
    assert.deepEqual((await save(rows[0])).sort(), ['conflict', 'saved']);
    console.log(index ? 'localStorage' : 'IndexedDB', 'passed concurrent create and update');
  }
  const ids = await pages[0].evaluate(async () => {
    const { createProjectLibrary } = await import('/src/state/projectLibrary.ts');
    const other = createProjectLibrary({ indexedDB: null });
    const saves = await Promise.all([window.backends[1], other].map(library =>
      library.saveProjectSlot('Same tab', window.doc)));
    return saves.map(save => save.id);
  });
  assert.equal(ids[0], ids[1], 'Same-tab saves should serialize into one slot');
  const key = await pages[0].evaluate(async () => {
    const { useRevisionStore } = await import('/src/state/revisionStore.ts');
    const { readHistoryBackup } = await import('/src/state/revisionBackup.ts');
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === 'astraea.revisions.v1') throw new DOMException('Full', 'QuotaExceededError');
      return original.call(this, name, value);
    };
    try {
      const state = useRevisionStore.getState();
      if (!state.saveCheckpoint({ label: 'Overflow checkpoint' })) throw new Error('Save failed');
      const copy = await readHistoryBackup(state.projectKey);
      if (!copy) throw new Error('Missing IndexedDB backup');
      return state.projectKey;
    } finally { Storage.prototype.setItem = original; }
  });
  const label = await pages[1].evaluate(async key => {
    const { readHistoryBackup } = await import('/src/state/revisionBackup.ts');
    const { useRevisionStore } = await import('/src/state/revisionStore.ts');
    const backup = await readHistoryBackup(key);
    const result = useRevisionStore.getState().importBundleJson(JSON.stringify(backup));
    if (!result.ok) throw new Error(result.error);
    return useRevisionStore.getState().ledger.revisions.at(-1).label;
  }, key);
  assert.equal(label, 'Overflow checkpoint');
  console.log('Chromium recovered an IndexedDB backup after a simulated quota failure');
} finally {
  await browser?.close();
  await server.close();
}
