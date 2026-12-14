// @vitest-environment jsdom
import JSZip from 'jszip';
import { afterEach, describe, expect, it } from 'vitest';
import { saveExport } from './bundle';

const ENG = 'Estes C6 18 70 Estes 8.8 6.06 14.2 0.0125 0.0248\n0.00 0.0\n1.86 0.0\n';
const TRACE = JSON.stringify({ astraeaTrace: 1 });

function installTauri(typedPath: string | null, suggested?: string[]) {
  const written = new Map<string, string | Uint8Array>();
  (window as unknown as { __TAURI__?: unknown }).__TAURI__ = {
    dialog: { save: async ({ defaultPath }: { defaultPath: string }) => { suggested?.push(defaultPath); return typedPath; } },
    fs: {
      writeTextFile: async (path: string, text: string) => void written.set(path, text),
      writeFile: async (path: string, data: Uint8Array) => void written.set(path, data),
    },
  };
  return written;
}

afterEach(() => {
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__;
});

describe('saveExport', () => {
  it('distinguishes evidence downloads for different formats of the same project', async () => {
    const suggested: string[] = [];
    installTauri(null, suggested);
    for (const ext of ['step', 'stl', 'astraea.json']) await saveExport('sample.' + ext, 'sample', TRACE);
    expect(suggested).toEqual(['sample.step.zip', 'sample.stl.zip', 'sample.astraea.json.zip']);
  });

  it.each(['C:\\out\\motor.eng', '/home/me/motor'])('refuses %s without writing to a different path', async path => {
    const written = installTauri(path);
    await expect(saveExport('motor.eng', ENG, TRACE)).rejects.toThrow(/Choose a filename ending in \.zip/);
    expect(written.size).toBe(0);
  });

  it('writes the archive to the exact approved path, including extension case', async () => {
    const path = 'C:\\out\\motor.eng.ZIP';
    const written = installTauri(path);
    const result = await saveExport('motor.eng', ENG, TRACE);
    expect([...written.keys()]).toEqual([path]);
    expect(result.savedAs).toBe('motor.eng.ZIP');
    expect(result.offered).toContain('motor.eng.ZIP');
    const zip = await JSZip.loadAsync(written.get(path) as Uint8Array);
    expect(await zip.file('motor.eng')?.async('string')).toBe(ENG);
    expect(await zip.file('motor.eng.trace.json')?.async('string')).toBe(TRACE);
  });

  it('keeps a .zip name the user chose and reports the name actually written', async () => {
    const written = installTauri('/home/me/my-motor.zip');
    const result = await saveExport('motor.eng', ENG, TRACE);
    expect([...written.keys()]).toEqual(['/home/me/my-motor.zip']);
    expect(result.savedAs).toBe('my-motor.zip');
  });

  it('writes the plain, readable file under its real extension when the trace is off', async () => {
    const written = installTauri('/home/me/motor.eng');
    const result = await saveExport('motor.eng', ENG, null);
    expect(written.get('/home/me/motor.eng')).toBe(ENG);
    expect(result.savedAs).toBe('motor.eng');
  });

  it('reports a cancelled dialog without writing', async () => {
    const written = installTauri(null);
    const result = await saveExport('motor.eng', ENG, TRACE);
    expect(result.via).toBe('cancelled');
    expect(result.savedAs).toBeNull();
    expect(written.size).toBe(0);
  });
});
