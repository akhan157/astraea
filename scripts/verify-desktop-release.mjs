// Offline gate for both draft finalization and promotion of a published release.
// The directory contains latest.json, the installers and their detached .sig files.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assembleLatestJson, platformAssetMap, parseMinisignPubkeyKeyId } from './assemble-latest-json.mjs';

export function checkDesktopConfig(config, repo) {
  const updater = config.plugins.updater;
  const base = `https://github.com/${repo}/releases`;
  const endpoints = [`${base}/download/update-feed/latest.json`, `${base}/latest/download/latest.json`];
  if (JSON.stringify(updater.endpoints) !== JSON.stringify(endpoints)) {
    throw new Error('Unexpected updater repository or endpoint order');
  }
  if (parseMinisignPubkeyKeyId(updater.pubkey) !== 'D20343727B047CFA') {
    throw new Error('Unexpected updater key ID');
  }
  const packet = Buffer.from(lines(updater.pubkey)[1], 'base64');
  if (createHash('sha256').update(packet).digest('hex') !== '3c0bccb020ca9c19824d78614f2cf6232a762b3ee2ffdd400b738b01648ae89f') {
    throw new Error('Unexpected updater public key');
  }
  if (config.bundle.createUpdaterArtifacts !== true || !config.bundle.active ||
      config.bundle.targets !== 'all' || config.productName !== 'Astraea Workstation') {
    throw new Error('Desktop bundle settings disagree with the updater asset list');
  }
}

function lines(encoded) {
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) throw new Error('Invalid minisign base64');
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r?\n$/, '').split(/\r?\n/);
}

// Mirror minisign-verify: ED signs BLAKE2b-512, legacy Ed signs raw bytes.
// A second Ed25519 signature authenticates the first signature and trusted comment.
export function verifyInstaller(bytes, signature, pubkey, version, asset, requireVersion) {
  const key = Buffer.from(lines(pubkey)[1], 'base64');
  const parts = lines(signature);
  const raw = Buffer.from(parts[1] ?? '', 'base64');
  const algorithm = raw.toString('latin1', 0, 2);
  if (key.length !== 42 || key.toString('latin1', 0, 2) !== 'Ed' ||
      parts.length !== 4 || !parts[2].startsWith('trusted comment: ') ||
      raw.toString('base64') !== parts[1] || raw.length !== 74 || !['ED', 'Ed'].includes(algorithm) ||
      !raw.subarray(2, 10).equals(key.subarray(2, 10)) ||
      !/^[A-Za-z0-9+/]{86}==$/.test(parts[3])) {
    throw new Error(`Invalid minisign format or key for ${asset}`);
  }
  const publicKey = createPublicKey({
    format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: key.subarray(10).toString('base64url') },
  });
  const message = algorithm === 'ED' ? createHash('blake2b512').update(bytes).digest() : bytes;
  const sig = raw.subarray(10);
  const comment = parts[2].slice('trusted comment: '.length);
  if (!bytes.length || !verify(null, message, publicKey, sig) ||
      !verify(null, Buffer.concat([sig, Buffer.from(comment)]), publicKey, Buffer.from(parts[3], 'base64'))) {
    throw new Error(`Signature verification failed for ${asset}`);
  }
  const versions = comment.split('\t').filter(field => field.startsWith('version:'));
  if ((requireVersion && !versions.length) || versions.length > 1 ||
      (versions.length && versions[0].slice(8).replace(/^v/, '') !== version)) {
    throw new Error(`Missing or inconsistent signed version for ${asset}`);
  }
}

export function verifyRelease(dir, tag, repo, pubkey, requireVersion) {
  const feed = JSON.parse(readFileSync(join(dir, 'latest.json'), 'utf8'));
  if (typeof feed.version !== 'string' || `v${feed.version}` !== tag) {
    throw new Error(`Manifest version disagrees with ${tag}`);
  }
  if ((feed.notes != null && typeof feed.notes !== 'string') ||
      (feed.pub_date != null && (typeof feed.pub_date !== 'string' || !Number.isFinite(Date.parse(feed.pub_date))))) {
    throw new Error('Invalid manifest notes or publication date');
  }
  const { platforms } = assembleLatestJson({ version: feed.version, repo, sigDir: dir, pubkey }).manifest;
  if (!feed.platforms || Object.keys(feed.platforms).length !== Object.keys(platforms).length) {
    throw new Error('Unexpected platform count');
  }
  const verified = new Set();
  for (const [name, asset] of Object.entries(platformAssetMap(feed.version))) {
    const entry = feed.platforms[name];
    if (entry?.url !== platforms[name].url || entry.signature !== platforms[name].signature) {
      throw new Error(`Incorrect URL or detached signature for ${name}`);
    }
    if (!verified.has(asset)) {
      verifyInstaller(readFileSync(join(dir, asset)), entry.signature, pubkey, feed.version, asset, requireVersion);
      verified.add(asset);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [dir, tag, mode] = process.argv.slice(2);
  if (!['draft', 'published'].includes(mode)) throw new Error('Expected draft or published');
  const config = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url)));
  checkDesktopConfig(config, process.env.GH_REPO);
  verifyRelease(dir, tag, process.env.GH_REPO, config.plugins.updater.pubkey,
    mode === 'draft' || config.plugins.updater.requireSignedVersion === true);
  console.log(`Verified installer signatures and platform mappings for ${tag}`);
}
