/**
 * Records the captioned walkthrough videos on the site's guide page, one per
 * front end, from a running preview of the built app.
 *   node scripts/record-walkthrough.mjs <flightline|current> <outdir> [baseUrl]
 * Frames come from the browser's own screencast, so a real graphics card gives
 * a smooth picture. Needs ffmpeg.
 */
import { chromium } from 'playwright';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [ui = 'flightline', out = '.', base = 'http://127.0.0.1:4180'] = process.argv.slice(2);
const flightline = ui === 'flightline';
const frames = fs.mkdtempSync(path.join(out, `frames-${ui}-`));
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.2 });
const page = await context.newPage();
page.setDefaultTimeout(12000);
await page.addInitScript(() => {
  // Saving goes to the browser library here, so no file dialog can cover the picture.
  delete window.showSaveFilePicker;
});
await page.goto(`${base}/app/?ui=${ui}`);
// The first visit a new user gets, in the Essentials layout, with the example rocket already flown.
await page.locator('[data-run-status="ok"]').waitFor({ timeout: 40000 });
await page.keyboard.press('Escape');
await page.waitForTimeout(700);
await page.evaluate(() => {
  const bar = document.createElement('div');
  bar.id = 'wt-cap';
  bar.style.cssText = 'position:fixed;left:50%;bottom:64px;transform:translateX(-50%);z-index:99999;max-width:900px;padding:14px 24px;border-radius:12px;background:#05070bf2;border:1px solid #4cc8e8;color:#fff;font:600 23px/1.35 Archivo,system-ui,sans-serif;text-align:center;pointer-events:none;opacity:0;transition:opacity .25s;box-shadow:0 12px 40px #000a';
  const dot = document.createElement('div');
  dot.id = 'wt-dot';
  dot.style.cssText = 'position:fixed;left:800px;top:450px;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;z-index:100000;pointer-events:none;background:#ffd34d88;border:2.5px solid #ffd34d;box-shadow:0 0 0 2px #0008';
  document.body.append(bar, dot);
  window.addEventListener('mousemove', (e) => { dot.style.left = `${e.clientX}px`; dot.style.top = `${e.clientY}px`; }, true);
  window.addEventListener('mousedown', () => dot.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.8)' }, { transform: 'scale(1)' }], 350), true);
});

const cdp = await context.newCDPSession(page);
const shots = [];
const writes = [];
cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
  const file = path.join(frames, `${String(shots.length).padStart(6, '0')}.jpg`);
  shots.push({ file, t: metadata.timestamp });
  writes.push(fs.promises.writeFile(file, Buffer.from(data, 'base64')));
  void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });

const chapters = [];
const started = Date.now();
let at = { x: 800, y: 450 };
const wait = (ms) => page.waitForTimeout(ms);
const say = async (text, chapter) => {
  if (chapter) chapters.push({ t: (Date.now() - started) / 1000, title: chapter });
  await page.evaluate((value) => { const e = document.getElementById('wt-cap'); e.textContent = value; e.style.opacity = value ? 1 : 0; }, text);
  await wait(Math.max(1900, text.length * 42));
};
const glide = async (target) => {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error('nothing to point at');
  const to = { x: box.x + Math.min(box.width / 2, 120), y: box.y + box.height / 2 };
  for (let i = 1; i <= 24; i++) {
    const k = 0.5 - Math.cos((i / 24) * Math.PI) / 2;
    await page.mouse.move(at.x + (to.x - at.x) * k, at.y + (to.y - at.y) * k);
    await wait(14);
  }
  at = to;
};
const click = async (target) => { await glide(target); await wait(120); await target.click(); await wait(500); };
const type = async (target, text) => { await click(target); await target.fill(''); await target.pressSequentially(text, { delay: 70 }); };
const nav = (name) => page.locator('nav button, aside button').filter({ hasText: name }).first();
const tab = (name) => page.getByRole('tab', { name }).or(page.getByRole('button', { name, exact: typeof name === 'string' })).first();
const runIt = async () => { await click(page.getByRole('button', { name: /^Run simulation/ }).first()); await page.locator('[data-run-status="ok"]').waitFor({ timeout: 40000 }); await wait(1200); };

const { default: script } = await import('./walkthrough-steps.mjs');
let failed = null;
try { await script({ page, flightline, say, click, glide, type, nav, tab, runIt, wait }); } catch (err) {
  failed = err;
  await page.screenshot({ path: path.join(out, `failed-${ui}.png`) });
}
await cdp.send('Page.stopScreencast');
const endT = shots.length ? shots.at(-1).t + 0.8 : 0;
await Promise.all(writes);
await browser.close();

// Each frame is held for as long as it was on screen.
const list = shots.map((s, i) => `file '${s.file}'\nduration ${Math.max(0.001, (shots[i + 1]?.t ?? endT) - s.t).toFixed(4)}`).join('\n');
const listFile = path.join(frames, 'list.txt');
fs.writeFileSync(listFile, `${list}\nfile '${shots.at(-1).file}'\n`);
const video = path.join(out, `walkthrough-${ui}.mp4`);
const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-vf', 'fps=30,scale=1920:1080:flags=lanczos:out_range=tv,format=yuv420p', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-c:v', 'libx264', '-crf', '25', '-preset', 'medium', '-movflags', '+faststart', video], { stdio: 'inherit' });
fs.rmSync(frames, { recursive: true, force: true });
fs.writeFileSync(path.join(out, `chapters-${ui}.json`), JSON.stringify(chapters, null, 1));
console.log(ui, `${shots.length} frames, ${(endT - shots[0].t).toFixed(1)} s, ffmpeg ${made.status}`, failed ? `STOPPED: ${String(failed).slice(0, 300)}` : 'complete');
process.exitCode = failed || made.status ? 1 : 0;
