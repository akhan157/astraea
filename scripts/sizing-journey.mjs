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
      const canvas = page.locator('main canvas[data-viewport-canvas="true"]');
      if (field === 'Root chord') {
        await page.locator('main [data-viewport-size], main [data-webgl-fallback="true"]').first().waitFor();
      }
      const checkQuality = field === 'Root chord' && await canvas.count() > 0;
      const pixels = () => canvas.evaluate(el => el.width);
      // Wait for the shared WebGL buffer to adopt the measured viewport.
      // A newly mounted canvas can still have its default HTML width of 300.
      const cssWidth = checkQuality ? await canvas.evaluate(el => el.clientWidth) : 0;
      if (checkQuality) await expect.poll(pixels).toBeGreaterThan(cssWidth);
      const restingWidth = checkQuality ? await pixels() : 0;
      await page.mouse.down();
      await page.mouse.move(x + box.width * 0.15, y, { steps: 12 });
      const releasedValue = await slider.inputValue();
      if (checkQuality) {
        await expect.poll(async () => Math.abs(await pixels() - cssWidth)).toBeLessThanOrEqual(1);
        await expect(page.getByText(/Last run outline/)).toBeVisible();
        await expect(page.getByRole('banner')).toContainText('Resizing…');
        // The drawing must follow the drag before the project edit commits.
        await expect(page.locator('[data-layout-state]').first()).toHaveAttribute('data-layout-state', 'ready');
      }
      await page.mouse.up();
      if (checkQuality) {
        await expect.poll(pixels).toBe(restingWidth);
        const outline = page.getByText(/Last run outline/);
        await expect(outline).toBeVisible();
        await page.getByRole('button', { name: 'Hide outline', exact: true }).click();
        await expect(outline).toHaveCount(0);
        await page.getByRole('button', { name: 'Show last run', exact: true }).click();
        await expect(outline).toBeVisible();
      }
      await expect(slider).toHaveValue(releasedValue);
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

// Exercise nested actions while a part is selected. Testing each control in
// isolation misses shortcuts that leak through a dialog or disappear on focus.
export async function interruptedEditJourney(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.addInitScript(() => localStorage.setItem('astraea.workstation.toured', '1'));
    await page.goto(new URL('app/', origin).href);
    const fins = page.getByRole('treeitem', { name: 'High-Power Clipped Delta Fins', exact: true });
    await fins.click();
    const slider = page.getByRole('slider', { name: 'Root chord slider' });
    const before = await slider.inputValue();
    await slider.press('ArrowRight');
    const after = await slider.inputValue();
    assert.notEqual(before, after);
    await page.keyboard.press('Control+z');
    await expect(slider).toHaveValue(before);
    await expect(slider).toBeFocused();
    await page.keyboard.press('Control+Shift+z');
    await expect(slider).toHaveValue(after);

    const menu = page.getByRole('button', { name: 'Project menu' });
    await menu.click();
    await page.getByText('Project dashboard', { exact: true }).click();
    await expect(page.getByRole('button', { name: 'Continue editing' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await expect(slider).toBeVisible();
    await expect(slider).toHaveValue(after);

    const input = page.getByRole('textbox', { name: 'Root chord (mm)', exact: true });
    await input.fill(before);
    for (const width of [1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(page.getByRole('button', { name: 'Close inspector' })).toHaveCount(width === 1024 ? 1 : 0);
      await expect(input).toBeFocused();
      await expect(input).toHaveValue(before);
      await expect(slider).toHaveValue(after);
    }
    await input.press('Escape');
    await expect(input).toHaveValue(after);
    await expect(slider).toHaveValue(after);
    // A unit-label scrub is one edit even if the pointer pauses beyond the
    // normal keyboard merge window. Its release must use the final sample.
    const scrub = input.locator('..').locator('[data-scrub]');
    const handle = await scrub.boundingBox();
    await page.mouse.move(handle.x + 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 26, handle.y + handle.height / 2, { steps: 6 });
    await expect(slider).not.toHaveValue(after);
    await page.waitForTimeout(850);
    await page.mouse.move(handle.x - 30, handle.y + handle.height / 2, { steps: 8 });
    const finalSize = await slider.inputValue();
    await page.mouse.up();
    await expect(input).toHaveValue(finalSize);
    await page.keyboard.press('Control+z');
    await expect(slider).toHaveValue(after);
    // Once the edit is over, the normal compact layout still collapses.
    await page.setViewportSize({ width: 1024, height: 800 });
    await expect(input).toHaveCount(0);
    const toggle = page.getByRole('button', { name: 'Toggle inspector' });
    await toggle.click();
    await expect(input).toHaveValue(after);
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    assert.deepEqual(errors, []);
    console.log('Interrupted edits passed slider undo/redo, dashboard dismissal and draft preservation across widths');
  } finally {
    await page.close();
  }
}
