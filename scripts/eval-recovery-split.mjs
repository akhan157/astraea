#!/usr/bin/env node
/**
 * Gate 1 Recovery Split Evaluator (`recovery-airframe-split.v1.json`).
 *
 * Computes stratified and equal-airframe-weighted bias/MAE strictly separated
 * into `tuning` vs `heldOut` airframe partitions on the pinned 56-row Wave 1
 * recovery manifest, preserving all explicit exclusions verbatim.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

const splitPath = process.argv[2] || 'docs/internal/2.2-validation/recovery-airframe-split.v1.json';
const auditPathArg = process.argv[3];

const split = JSON.parse(fs.readFileSync(splitPath, 'utf8'));
const auditPath = auditPathArg || split.sourceManifest.path;
const rawAudit = fs.readFileSync(auditPath, 'utf8');
const actualSha = crypto.createHash('sha256').update(rawAudit).digest('hex');

if (!auditPathArg && actualSha !== split.sourceManifest.sha256) {
  console.error(`SHA-256 mismatch for ${auditPath}: expected ${split.sourceManifest.sha256}, got ${actualSha}`);
  process.exit(1);
}

const audit = JSON.parse(rawAudit);
const rows = audit.rows;
const excl = split.preservedExclusions;
const exclMain = new Set([
  ...excl.singleDeployTangled,
  ...excl.singleDeployChuteMismatch,
  ...excl.dualDeployEarlyMainAtApogee,
  ...excl.dualDeployNoMainInLog,
  ...excl.singleDeployOrkDrogueless,
]);
const exclDrogue = new Set([
  ...excl.dualDeployEarlyMainAtApogee,
  ...excl.singleDeployOrkDrogueless,
]);

function summarize(list, predKey, measKey) {
  const valid = list.filter(
    (r) => typeof r[predKey] === 'number' && Number.isFinite(r[predKey]) &&
           typeof r[measKey] === 'number' && Number.isFinite(r[measKey]),
  );
  if (valid.length === 0) return { n: 0, airframes: 0, bias: null, mae: null, afBias: null, afMae: null };
  const errs = valid.map((r) => r[predKey] - r[measKey]);
  const bias = errs.reduce((a, b) => a + b, 0) / errs.length;
  const mae = errs.reduce((a, b) => a + Math.abs(b), 0) / errs.length;
  const byAf = new Map();
  for (const r of valid) {
    const arr = byAf.get(r.airframe) ?? [];
    arr.push(r[predKey] - r[measKey]);
    byAf.set(r.airframe, arr);
  }
  let afBiasSum = 0;
  let afMaeSum = 0;
  for (const arr of byAf.values()) {
    afBiasSum += arr.reduce((a, b) => a + b, 0) / arr.length;
    afMaeSum += arr.reduce((a, b) => a + Math.abs(b), 0) / arr.length;
  }
  return {
    n: valid.length,
    airframes: byAf.size,
    bias: Number(bias.toFixed(3)),
    mae: Number(mae.toFixed(3)),
    afBias: Number((afBiasSum / byAf.size).toFixed(3)),
    afMae: Number((afMaeSum / byAf.size).toFixed(3)),
  };
}

function evalPartition(name, afList) {
  const afSet = new Set(afList);
  const sub = rows.filter((r) => afSet.has(r.airframe));
  const ddDrogue = sub.filter((r) => r.deployType === 'dual-deploy' && !exclDrogue.has(r.id));
  const collMain = sub.filter((r) => r.source === 'collegiate' && r.deployType === 'dual-deploy' && !exclMain.has(r.id));
  const sdMain = sub.filter((r) => r.deployType === 'single-deploy' && !exclMain.has(r.id));
  const cleanTd = sub.filter((r) => r.reachedGround && !exclMain.has(r.id));
  return {
    partition: name,
    airframes: afList.length,
    rows: sub.length,
    ddDrogue: summarize(ddDrogue, 'droguePredMps', 'drogueMeasMps'),
    collegiateMain: summarize(collMain, 'mainPredMps', 'mainMeasMps'),
    singleDeployMain: summarize(sdMain, 'mainPredMps', 'mainMeasMps'),
    cleanTouchdown: summarize(cleanTd, 'touchdownPredMps', 'touchdownMeasMps'),
  };
}

const out = {
  splitFile: path.basename(splitPath),
  auditFile: path.basename(auditPath),
  auditSha256: actualSha,
  tuning: evalPartition('tuning', split.partitions.tuning.airframes),
  heldOut: evalPartition('heldOut', split.partitions.heldOut.airframes),
};

console.log(JSON.stringify(out, null, 2));
