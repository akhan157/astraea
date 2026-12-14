import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const appVersion = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version;

// The load event excludes lazy screenshots. Leaving while a worker fetch is
// pending can produce a Firefox console error. Check the actual images before
// navigation so broken assets fail here with their URL.
export async function checkLandingScreenshots(page) {
  const screenshots = page.locator('img[src*="/landing/"]');
  assert.ok(await screenshots.count(), 'Expected landing screenshots');
  await screenshots.evaluateAll(images => Promise.all(images.map(async image => {
    image.loading = 'eager';
    try {
      await image.decode();
    } catch {
      throw new Error(`Could not decode landing screenshot ${image.src}`);
    }
  })));
}

export async function landingJourney(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(origin);
    assert.equal(await page.locator('.eyebrow').textContent(), `Free · Open source · v${appVersion} · Browser, macOS, Windows and Linux`, 'Landing version must come from package.json');
    if (process.env.ASTRAEA_REVIEW_DIR) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${process.env.ASTRAEA_REVIEW_DIR}/landing.png`, animations: 'disabled' });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: `${process.env.ASTRAEA_REVIEW_DIR}/phone.png`, animations: 'disabled' });
      await page.setViewportSize({ width: 1280, height: 800 });
    }
    const tabs = page.locator('[data-stage-tab]');
    assert.equal(await tabs.count(), 8);
    assert.equal(await page.locator('[data-stage-tab][tabindex="0"]').count(), 1);
    const selected = () => page.locator('[data-stage-tab][aria-selected="true"]').getAttribute('data-stage-tab');
    await tabs.nth(1).press('End');
    assert.equal(await selected(), 'build');
    await tabs.last().press('Home');
    assert.equal(await selected(), 'mission');
    await tabs.first().press('ArrowLeft');
    assert.equal(await selected(), 'build');
    await page.locator('[data-hero-theme="light"]').click();
    assert.match(await page.locator('[data-hero-img]').getAttribute('src'), /hero-light/);
    const coverage = page.locator('#validation');
    assert.deepEqual(await coverage.locator('.coverage-total .mono').allTextContents(),
      ['32 of 37', '31 of 37', '24 of 37', '12 of 37']);
    await coverage.locator('.coverage-builds > summary').press('Enter');
    const cohorts = coverage.locator('details details');
    assert.equal(await cohorts.count(), 6);
    await cohorts.last().locator('summary').press('Space');
    assert.equal(await cohorts.last().locator('.mono').last().innerText(), '0 of 1');
    assert.match(await cohorts.last().locator('a').last().getAttribute('href'), /B27-SCORES.json$/);
    for (const cohort of await cohorts.all()) {
      if (await cohort.getAttribute('open') === null) await cohort.locator('summary').press('Enter');
      assert.equal(await cohort.getByRole('link', { name: /^Frozen predictions for / }).count(), 1);
      assert.equal(await cohort.getByRole('link', { name: /^Original scores for / }).count(), 1);
    }
    for (const width of [1280, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() => document.fonts.ready);
      const layout = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        nav: document.querySelector('.nav').offsetHeight,
        rail: document.querySelector('.stage-rail').offsetHeight,
        preview: document.querySelector('.hero-frame').getBoundingClientRect().top + scrollY,
      }));
      assert.ok(layout.width <= width, `Page exceeds ${width}px: ${JSON.stringify(layout)}`);
      assert.ok(layout.nav < 120, `Navigation exceeds two rows at ${width}px`);
      if (width <= 768) assert.ok(layout.rail <= 230, `Task controls too tall at ${width}px`);
      if (width >= 390) assert.ok(layout.preview < 800, `Preview below first screen at ${width}px`);
    }
    assert.deepEqual(errors, []);
    console.log('Landing page passed keyboard, theme and five viewport checks');
  } finally {
    await page.close();
  }
}
