import assert from 'node:assert/strict';
import { expect } from 'playwright/test';

// Checking only the final values misses the gap between a range input event
// and the worker response. Watch both original panels for the whole gesture.
export async function sizingJourney(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1536, height: 960 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.addInitScript(() => localStorage.setItem('astraea.workstation.toured', '1'));
    await page.goto(new URL('app/', origin).href);
    const strip = page.locator('[data-stability-strip]');
    const budget = page.locator('[data-mass-budget]');
    const margin = strip.locator('[aria-label^="Stability margin at liftoff"]');
    for (const [part, field] of [
      ['High-Power Clipped Delta Fins', 'Root chord'],
      ['High-Power Clipped Delta Fins', 'Tip chord'],
      ['Von Kármán Nosecone', 'Length'],
      ['Booster & Motor Section', 'Length'],
    ]) {
      await page.getByRole('treeitem', { name: part, exact: true }).click();
      const slider = page.getByRole('slider', { name: field + ' slider', exact: true });
      await slider.scrollIntoViewIfNeeded();
      await expect(strip).toHaveAttribute('aria-busy', 'false');
      await expect(budget).toHaveAttribute('aria-busy', 'false');
      const before = await slider.inputValue();
      const oldMargin = await margin.textContent();
      const oldMass = await budget.getByRole('table').textContent();
      const monitor = await page.evaluateHandle(() => {
        const panels = ['[data-stability-strip]', '[data-mass-budget]'].map(selector => document.querySelector(selector));
        let frames = 0, blank = 0, id;
        function sample() {
          frames++;
          if (panels.some(p => !p.isConnected || !p.offsetHeight || !p.textContent.trim())) blank++;
          id = requestAnimationFrame(sample);
        }
        sample();
        return () => { cancelAnimationFrame(id); return { frames, blank }; };
      });
      const box = await slider.boundingBox();
      const min = Number(await slider.getAttribute('min'));
      const max = Number(await slider.getAttribute('max'));
      const x = box.x + 7 + (Number(before) - min) / (max - min) * (box.width - 14);
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + box.width * 0.15, y, { steps: 12 });
      await page.mouse.up();
      await expect(slider).not.toHaveValue(before);
      await expect(strip).toHaveAttribute('aria-busy', 'false');
      await expect(budget).toHaveAttribute('aria-busy', 'false');
      await expect(margin).not.toHaveText(oldMargin);
      await expect(budget.getByRole('table')).not.toHaveText(oldMass);
      const { frames, blank } = await monitor.evaluate(stop => stop());
      await monitor.dispose();
      assert.ok(frames > 1 && blank === 0, part + ' ' + field + ': ' + blank + '/' + frames + ' blank frames');
      console.log('Sizing passed:', part, field, frames, 'frames with both readouts mounted');
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
