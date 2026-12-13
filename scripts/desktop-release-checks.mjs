// Run with node --test scripts/desktop-release-checks.mjs. No network or release credentials.
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assembleLatestJson, requiredAssetsForVersion } from './assemble-latest-json.mjs';
import { checkDesktopConfig, verifyInstaller, verifyRelease } from './verify-desktop-release.mjs';
import { shouldPromote } from './update-feed.mjs';

test('serialized automatic publications only advance the current feed in numeric order', () => {
  for (const tags of [['v1.10.0', 'v1.9.2', 'v1.10.0'], ['v1.9.2', 'v1.10.0', 'v0.99.99']]) {
    let version = '1.9.1';
    for (const tag of tags) {
      if (shouldPromote('release', tag, { version })) version = tag.slice(1);
    }
    assert.equal(version, '1.10.0');
  }
  assert.equal(shouldPromote('release', 'v1.0.0', { version: '1.0.0' }), false);
  assert.equal(shouldPromote('release', 'v2.0.0', { version: '1.99.99' }), true);
  assert.equal(shouldPromote('workflow_dispatch', 'v1.0.0', { version: '2.0.0' }), true);
  assert.equal(shouldPromote('workflow_dispatch', 'v1.0.0', null), true);
  for (const version of [undefined, 1, '1.2', '01.2.3', '1.2.3-rc.1']) {
    assert.throws(() => shouldPromote('release', 'v2.0.0', { version }));
    assert.throws(() => shouldPromote('workflow_dispatch', 'v' + version));
  }
  assert.throws(() => shouldPromote('push', 'v1.0.0'));
});

const repo = 'akhan157/astraea';
const version = '1.2.3';
const encode = value => Buffer.from(value).toString('base64');

test('production config pins the key ID, updater artifacts and feed before stable fallback', () => {
  const config = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url)));
  checkDesktopConfig(config, repo);
  assert.throws(() => checkDesktopConfig(config, 'owner/fork'), /endpoint/);
  const changed = structuredClone(config);
  changed.plugins.updater.requireSignedVersion = false;
  assert.throws(() => checkDesktopConfig(changed, repo), /signed versions/);
  changed.plugins.updater.requireSignedVersion = true;
  const lines = Buffer.from(changed.plugins.updater.pubkey, 'base64').toString().split('\n');
  const packet = Buffer.from(lines[1], 'base64');
  packet[20] ^= 1; // Same ID, different key material.
  lines[1] = encode(packet);
  changed.plugins.updater.pubkey = encode(lines.join('\n'));
  assert.throws(() => checkDesktopConfig(changed, repo), /Unexpected updater public key/);
  config.plugins.updater.endpoints.reverse();
  assert.throws(() => checkDesktopConfig(config, repo), /endpoint/);
});

test('public Tauri updater test vector verifies with its signed version', () => {
  // tauri-plugin-updater src/updater.rs, PUBLIC_KEY and SIGNATURE for b"test".
  const key = encode('untrusted comment: minisign public key: A49EF4746FA6E6D7\nRWTX5qZvdPSepDGWg2bz8n6ArQnBMwgQK1geVosorcbLzcunD+KJ+cYe');
  const sig = encode('untrusted comment: signature from tauri secret key\nRUTX5qZvdPSepPF2zsjvP/L/TQtBLRnWRvaq+4omK1UEugtQp/USrGiI1v762sDy3id3aor7bRC9ETyeot6lMHHrWoZ5hjUM1Qc=\ntrusted comment: timestamp:1791649051\tfile:payload\tversion:2.0.0\nDDq2CLOEl5cQmC2eJRHlnZPVViOZsu1CjpPKQoei4A/XBfkDqGO0B+QMrcrHgEQ5qV3mne75tdFWhJpqUXh9AA==');
  verifyInstaller(Buffer.from('test'), sig, key, '2.0.0', 'payload');
  assert.throws(() => verifyInstaller(Buffer.from('test'), sig, key, version, 'payload'), /signed version/);
});

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const id = Buffer.from('12345678');
const keyBytes = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
const pubkey = encode('untrusted comment: fixture\n' + encode(Buffer.concat([Buffer.from('Ed'), id, keyBytes])));

function signature(bytes, comment) {
  const sig = sign(null, createHash('blake2b512').update(bytes).digest(), privateKey);
  const global = sign(null, Buffer.concat([sig, Buffer.from(comment)]), privateKey);
  return encode(['untrusted comment: fixture', encode(Buffer.concat([Buffer.from('ED'), id, sig])),
    'trusted comment: ' + comment, encode(global)].join('\n'));
}

test('production enforcement rejects historical signatures without versions', () => {
  const bytes = Buffer.from('old');
  const sig = signature(bytes, 'timestamp:123');
  assert.throws(() => verifyInstaller(bytes, sig, pubkey, version, 'old'), /signed version/);
  const altered = encode(Buffer.from(sig, 'base64').toString().replace('123', '124'));
  assert.throws(() => verifyInstaller(bytes, altered, pubkey, version, 'old'), /verification failed/);
});

test('draft and feed agree on all seven files, detached signatures and eleven routes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const assets = Object.values(requiredAssetsForVersion(version));
  assert.equal(new Set(assets).size, 7);
  for (const asset of assets) {
    const bytes = Buffer.from(asset);
    writeFileSync(join(dir, asset), bytes);
    writeFileSync(join(dir, asset + '.sig'), signature(bytes, 'file:' + asset + '\tversion:' + version));
  }
  const { manifest } = assembleLatestJson({ version, repo, sigDir: dir, pubkey });
  assert.equal(Object.keys(manifest.platforms).length, 11);
  const check = (feed = manifest) => {
    writeFileSync(join(dir, 'latest.json'), JSON.stringify(feed));
    verifyRelease(dir, 'v' + version, repo, pubkey);
  };
  check();
  assert.throws(() => check({ ...manifest, version: '1.2.4' }), /version/);
  assert.throws(() => check({ ...manifest, pub_date: 'invalid' }), /publication date/);
  const p = manifest.platforms;
  const alias = 'windows-x86_64';
  assert.match(p[alias].url, /_x64_en-US\.msi$/);
  for (const change of [
    { url: p['windows-x86_64-nsis'].url },
    { url: p[alias].url + '?other' },
    { signature: p['linux-x86_64'].signature },
  ]) {
    assert.throws(() => check({ ...manifest, platforms: { ...p, [alias]: { ...p[alias], ...change } } }), /Incorrect/);
  }
  assert.throws(() => check({ ...manifest, platforms: { ...p, extra: p[alias] } }), /platform count/);
  const missing = { ...p };
  delete missing[alias];
  assert.throws(() => check({ ...manifest, platforms: missing }), /platform count/);
  writeFileSync(join(dir, assets[0]), 'corrupt');
  assert.throws(() => check(), /verification failed/);
  rmSync(join(dir, assets[0]));
  assert.throws(() => check(), /ENOENT/);
  rmSync(join(dir, assets[0] + '.sig'));
  assert.throws(() => check(), /Missing 1 required/);
});
