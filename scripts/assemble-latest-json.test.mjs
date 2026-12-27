import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assembleLatestJson,
  parseMinisignPubkeyKeyId,
  parseMinisignSigKeyId,
  platformAssetMap,
  requiredAssetsForVersion,
} from './assemble-latest-json.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const TAURI_CONF = JSON.parse(readFileSync(resolve(ROOT, 'src-tauri/tauri.conf.json'), 'utf8'));
const REPO_PUBKEY = TAURI_CONF.plugins.updater.pubkey;

/** Build a structurally valid Tauri base64-encoded minisign .sig payload for a given 16-hex key ID. */
function makeFakeSig(keyIdHex, fileName) {
  const keyBytesLE = Buffer.from(keyIdHex, 'hex').reverse();
  const payload = Buffer.alloc(74, 0xab);
  payload.write('RU', 0, 'ascii');
  keyBytesLE.copy(payload, 2);
  const sigText = [
    'untrusted comment: signature from tauri secret key',
    payload.toString('base64'),
    `trusted comment: timestamp:1796880409\tfile:${fileName}\tversion:0.14.0`,
    Buffer.alloc(64, 0xcd).toString('base64'),
  ].join('\n') + '\n';
  return Buffer.from(sigText, 'utf8').toString('base64');
}

const tempDirs = [];
function makeSigDir(version, keyIdHex = 'D20343727B047CFA', omit = []) {
  const dir = mkdtempSync(join(tmpdir(), 'astraea-manifest-test-'));
  tempDirs.push(dir);
  for (const asset of Object.values(requiredAssetsForVersion(version))) {
    const sigFile = `${asset}.sig`;
    if (omit.includes(sigFile)) continue;
    writeFileSync(join(dir, sigFile), makeFakeSig(keyIdHex, asset));
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('scripts/assemble-latest-json.mjs', () => {
  it('derives the expected minisign key ID from src-tauri/tauri.conf.json', () => {
    expect(parseMinisignPubkeyKeyId(REPO_PUBKEY)).toBe('D20343727B047CFA');
  });

  it('builds all 11 platform keys with verified signatures and release URLs', () => {
    const version = '0.14.0';
    const sigDir = makeSigDir(version, 'D20343727B047CFA');
    const pubDate = '2026-12-10T12:00:00.000Z';
    const { manifest, expectedKeyId } = assembleLatestJson({
      version,
      repo: 'akhan157/astraea',
      notes: 'Astraea 0.14.0 beta notes',
      pubDate,
      sigDir,
      pubkey: REPO_PUBKEY,
    });

    expect(expectedKeyId).toBe('D20343727B047CFA');
    expect(manifest.version).toBe(version);
    expect(manifest.notes).toBe('Astraea 0.14.0 beta notes');
    expect(manifest.pub_date).toBe(pubDate);

    const expectedPlatforms = Object.keys(platformAssetMap(version));
    expect(expectedPlatforms).toHaveLength(11);
    expect(Object.keys(manifest.platforms).sort()).toEqual([...expectedPlatforms].sort());

    const prefix = `https://github.com/akhan157/astraea/releases/download/v${version}/`;
    for (const [platform, asset] of Object.entries(platformAssetMap(version))) {
      const entry = manifest.platforms[platform];
      expect(entry.url).toBe(`${prefix}${asset}`);
      expect(parseMinisignSigKeyId(entry.signature, platform)).toBe('D20343727B047CFA');
    }

    // Alias platforms share identical signature and URL with their canonical bundle
    expect(manifest.platforms['darwin-aarch64']).toEqual(manifest.platforms['darwin-aarch64-app']);
    expect(manifest.platforms['darwin-x86_64']).toEqual(manifest.platforms['darwin-x86_64-app']);
    expect(manifest.platforms['linux-x86_64']).toEqual(manifest.platforms['linux-x86_64-appimage']);
    expect(manifest.platforms['windows-x86_64']).toEqual(manifest.platforms['windows-x86_64-msi']);
  });

  it('rejects a .sig file signed by the wrong minisign key ID', () => {
    const version = '0.14.0';
    const sigDir = makeSigDir(version, 'D20343727B047CFA');
    const rpmSig = `Astraea.Workstation-${version}-1.x86_64.rpm.sig`;
    writeFileSync(join(sigDir, rpmSig), makeFakeSig('DEADBEEFCAFEBABE', rpmSig));

    expect(() =>
      assembleLatestJson({
        version,
        repo: 'akhan157/astraea',
        sigDir,
        pubkey: REPO_PUBKEY,
      }),
    ).toThrow(/DEADBEEFCAFEBABE.*expected D20343727B047CFA/);
  });

  it('rejects when one or more required .sig files are missing', () => {
    const version = '0.14.0';
    const missingFile = `Astraea.Workstation_${version}_x64-setup.exe.sig`;
    const sigDir = makeSigDir(version, 'D20343727B047CFA', [missingFile]);

    expect(() =>
      assembleLatestJson({
        version,
        repo: 'akhan157/astraea',
        sigDir,
        pubkey: REPO_PUBKEY,
      }),
    ).toThrow(new RegExp(`Missing 1 required .sig file.*${missingFile.replaceAll('.', '\\.')}`));
  });

  it('rejects malformed or empty .sig contents', () => {
    const version = '0.14.0';
    const sigDir = makeSigDir(version, 'D20343727B047CFA');
    writeFileSync(join(sigDir, `Astraea.Workstation_${version}_aarch64.app.tar.gz.sig`), 'not-valid-base64!!!');

    expect(() =>
      assembleLatestJson({
        version,
        repo: 'akhan157/astraea',
        sigDir,
        pubkey: REPO_PUBKEY,
      }),
    ).toThrow(/not valid base64/);
  });
});
