import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

it('keeps the website and README graphic aligned with every roadmap priority', () => {
  const priorities = read('docs/roadmap.md').split('### Design iteration')[1];
  const expected = [...priorities.matchAll(/^\| (\w+) \| \*\*(.+?)\*\*/gm)]
    .map(([, status, title]) => [status.toLowerCase(), title]);
  expect(expected.length).toBeGreaterThan(0);
  const web = [...read('index.html').matchAll(/<li><span class="status-(\w+)">(\w+)<\/span>([^<]+)<\/li>/g)]
    .map(([, style, status, title]) => {
      expect(style).toBe(status.toLowerCase());
      return [style, title];
    });
  const svg = [...read('docs/roadmap.svg').matchAll(/class="label \w+">(\w+)<\/text>\s*<text [^>]*class="item">([^<]+)<\/text>/g)]
    .map(([, status, title]) => [status.toLowerCase(), title]);
  expect(web).toEqual(expected);
  expect(svg).toEqual(expected);
});
