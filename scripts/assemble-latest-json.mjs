#!/usr/bin/env node
// Deterministically assemble Tauri's updater manifest (latest.json) from the 7
// signed updater .sig assets on a draft GitHub release, checking that every
// .sig payload is well-formed and its minisign key ID matches the public key
// ID in src-tauri/tauri.conf.json (full Ed25519 signature verification is
// performed by the Tauri updater client against the embedded public key).
//
// Why this exists: the 4 parallel bundle matrix jobs in .github/workflows/release.yml
// race on read-modify-write uploads of latest.json via tauri-action. Running this
// script once in a finalize-manifest job after all bundle jobs finish guarantees
// all 11 platform entries are present, minisign key ID matched, and consistent.
//
// Usage:
//   node scripts/assemble-latest-json.mjs \
//     --version 0.14.0 \
//     --repo akhan157/astraea \
//     --sig-dir /path/to/sigs \
//     --out /path/to/latest.json \
//     [--notes-file FILE | --notes TEXT] \
//     [--pub-date ISO_UTC] \
//     [--tauri-conf src-tauri/tauri.conf.json]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');

/** Return the 7 signed installer filenames expected on a v<version> release. */
export function requiredAssetsForVersion(version) {
  return {
    darwinAarch64: `Astraea.Workstation_${version}_aarch64.app.tar.gz`,
    darwinX64: `Astraea.Workstation_${version}_x64.app.tar.gz`,
    linuxAppImage: `Astraea.Workstation_${version}_amd64.AppImage`,
    linuxDeb: `Astraea.Workstation_${version}_amd64.deb`,
    linuxRpm: `Astraea.Workstation-${version}-1.x86_64.rpm`,
    windowsMsi: `Astraea.Workstation_${version}_x64_en-US.msi`,
    windowsNsis: `Astraea.Workstation_${version}_x64-setup.exe`,
  };
}

/** Return the 11 Tauri updater platform keys mapped to their asset filename. */
export function platformAssetMap(version) {
  const a = requiredAssetsForVersion(version);
  return {
    'darwin-aarch64': a.darwinAarch64,
    'darwin-aarch64-app': a.darwinAarch64,
    'darwin-x86_64': a.darwinX64,
    'darwin-x86_64-app': a.darwinX64,
    'linux-x86_64': a.linuxAppImage,
    'linux-x86_64-appimage': a.linuxAppImage,
    'linux-x86_64-deb': a.linuxDeb,
    'linux-x86_64-rpm': a.linuxRpm,
    'windows-x86_64': a.windowsMsi,
    'windows-x86_64-msi': a.windowsMsi,
    'windows-x86_64-nsis': a.windowsNsis,
  };
}

function decodeBase64Strict(input, label) {
  const cleaned = String(input ?? '').trim();
  if (!cleaned) throw new Error(`${label} is empty`);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned) || cleaned.length % 4 !== 0) {
    throw new Error(`${label} is not valid base64`);
  }
  return Buffer.from(cleaned, 'base64');
}

function extractKeyIdFromMinisignPayload(outerBase64, label) {
  const text = decodeBase64Strict(outerBase64, label).toString('utf8');
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2) {
    throw new Error(`${label} has unexpected minisign format (expected at least 2 lines, got ${lines.length})`);
  }
  const raw = decodeBase64Strict(lines[1], `${label} payload line`);
  if (raw.length < 10) {
    throw new Error(`${label} payload too short (${raw.length} bytes, need at least 10)`);
  }
  return Buffer.from(raw.subarray(2, 10)).reverse().toString('hex').toUpperCase();
}

/** Derive the 16-hex-char uppercase minisign key ID from tauri.conf.json plugins.updater.pubkey. */
export function parseMinisignPubkeyKeyId(pubkeyBase64) {
  return extractKeyIdFromMinisignPayload(pubkeyBase64, 'Updater pubkey');
}

/** Derive the 16-hex-char uppercase minisign key ID from a Tauri .sig file's base64 text. */
export function parseMinisignSigKeyId(sigBase64, assetName = 'signature') {
  return extractKeyIdFromMinisignPayload(sigBase64, `Signature for ${assetName}`);
}

/**
 * Assemble latest.json from downloaded .sig files and verify minisign key ID match.
 * Full Ed25519 signature verification is performed by the Tauri updater.
 * Throws on any missing .sig file, malformed minisign payload, or key ID mismatch.
 */
export function assembleLatestJson({
  version,
  repo,
  notes = '',
  pubDate = new Date().toISOString(),
  sigDir,
  pubkey,
}) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version ?? '')) {
    throw new Error(`Invalid version: ${JSON.stringify(version)}`);
  }
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo ?? '')) {
    throw new Error(`Invalid GitHub repository: ${JSON.stringify(repo)}`);
  }
  if (!sigDir) {
    throw new Error('sigDir is required');
  }
  const expectedKeyId = parseMinisignPubkeyKeyId(pubkey);
  const assets = Object.values(requiredAssetsForVersion(version));
  const missing = [];
  const sigByAsset = new Map();

  for (const asset of assets) {
    const sigFile = `${asset}.sig`;
    const sigPath = resolve(sigDir, sigFile);
    if (!existsSync(sigPath)) {
      missing.push(sigFile);
      continue;
    }
    const sigText = readFileSync(sigPath, 'utf8').trim();
    const keyId = parseMinisignSigKeyId(sigText, sigFile);
    if (keyId !== expectedKeyId) {
      throw new Error(
        `${sigFile} signed with minisign key ID ${keyId}, expected ${expectedKeyId}`,
      );
    }
    sigByAsset.set(asset, sigText);
  }

  if (missing.length > 0) {
    throw new Error(
      `Missing ${missing.length} required .sig file(s) in ${sigDir}: ${missing.join(', ')}`,
    );
  }

  const baseUrl = `https://github.com/${repo}/releases/download/v${version}`;
  const platforms = {};
  for (const [platform, asset] of Object.entries(platformAssetMap(version))) {
    platforms[platform] = {
      signature: sigByAsset.get(asset),
      url: `${baseUrl}/${asset}`,
    };
  }

  return {
    manifest: {
      version,
      notes,
      pub_date: pubDate,
      platforms,
    },
    expectedKeyId,
  };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const val = argv[i + 1];
    if (val === undefined || val.startsWith('--')) {
      throw new Error(`Option --${key} requires a value`);
    }
    out[key] = val;
    i += 1;
  }
  return out;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const version = opts.version;
  const repo = opts.repo ?? process.env.GH_REPO;
  const sigDir = opts['sig-dir'];
  const outPath = opts.out;
  const tauriConfPath = resolve(ROOT, opts['tauri-conf'] ?? 'src-tauri/tauri.conf.json');
  const pubDate = opts['pub-date'] ?? new Date().toISOString();
  const notes = opts['notes-file']
    ? readFileSync(resolve(opts['notes-file']), 'utf8').trim()
    : (opts.notes ?? '');

  if (!version || !repo || !sigDir || !outPath) {
    console.error(
      'usage: node scripts/assemble-latest-json.mjs --version X.Y.Z --repo owner/repo --sig-dir DIR --out FILE [--notes-file FILE | --notes TEXT] [--pub-date ISO] [--tauri-conf PATH]',
    );
    process.exit(2);
  }

  const tauriConf = JSON.parse(readFileSync(tauriConfPath, 'utf8'));
  const pubkey = tauriConf?.plugins?.updater?.pubkey;
  const { manifest, expectedKeyId } = assembleLatestJson({
    version,
    repo,
    notes,
    pubDate,
    sigDir,
    pubkey,
  });

  writeFileSync(resolve(outPath), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(
    `Assembled ${outPath} for v${version} with ${Object.keys(manifest.platforms).length} platforms (minisign key ID matched: ${expectedKeyId}).`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
