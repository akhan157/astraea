// Run after building. Frame timing is diagnostic only, never a CI gate.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { port: 0, host: '127.0.0.1' } });
let browser;
try {
  const hardware = process.env.ASTRAEA_HARDWARE === '1';
  browser = await chromium.launch({ args: hardware ? ['--use-angle=gl', '--enable-gpu']
    : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const view of ['3D', '2D']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(() => localStorage.setItem('astraea.workstation.toured', '1'));
    await page.goto(new URL('app/', server.resolvedUrls.local[0]).href);
    await page.getByRole('treeitem', { name: 'High-Power Clipped Delta Fins', exact: true }).click();
    if (view === '2D') {
      const more = page.getByRole('button', { name: 'More tools', exact: true });
      if (await more.isVisible()) await more.click();
      await page.getByRole('radio', { name: '2D', exact: true }).click();
      await page.getByRole('img', { name: 'Side and aft views with dimensions' }).waitFor();
    } else {
      const canvas = page.locator('main canvas:visible').first();
      await canvas.waitFor();
      const renderer = await canvas.evaluate(el => {
        const gl = el.getContext('webgl2');
        const ext = gl?.getExtension('WEBGL_debug_renderer_info');
        return ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
      });
      console.log('WebGL renderer', renderer);
      if (hardware) assert.ok(renderer && !/swiftshader|llvmpipe|software|lavapipe/i.test(renderer), 'Hardware renderer unavailable');
    }
    const slider = page.getByRole('slider', { name: 'Root chord slider' });
    await slider.scrollIntoViewIfNeeded();
    await page.waitForSelector('[data-mass-budget][aria-busy=false]');
    await page.waitForTimeout(1200);
    const box = await slider.boundingBox();
    const x = box.x + box.width / 3;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    const monitor = await slider.evaluateHandle(input => {
      const budget = document.querySelector('[data-mass-budget]');
      const gaps = [];
      let last = performance.now(), missing = 0, events = 0, id;
      input.addEventListener('input', () => events++);
      function sample() {
        const now = performance.now();
        gaps.push(now - last);
        last = now;
        if (!input.isConnected || !budget.isConnected || !budget.offsetHeight) missing++;
        id = requestAnimationFrame(sample);
      }
      id = requestAnimationFrame(sample);
      return () => {
        cancelAnimationFrame(id);
        gaps.sort((a, b) => a - b);
        const percentile = p => gaps[Math.floor(gaps.length * p)];
        return { events, frames: gaps.length, missing, medianMs: percentile(.5), p95Ms: percentile(.95),
          over100ms: gaps.filter(n => n > 100).length, maxMs: gaps.at(-1) };
      };
    });
    for (let i = 0; i < 6; i++) {
      await page.mouse.move(x + (i % 2 ? -1 : 1) * box.width * .09, y, { steps: 16 });
    }
    await page.mouse.up();
    const result = await monitor.evaluate(stop => stop());
    await page.waitForSelector('[data-mass-budget][aria-busy=false]');
    console.log(browser.version(), view, result);
    assert.ok(result.events > 0 && result.frames > 1 && result.missing === 0);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
