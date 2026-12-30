import assert from 'node:assert/strict';
import test from 'node:test';
import { SubstrateKvStore } from '../zer0q-substrate/index.mts';
import {
  claimTrainingPayloadLease,
  computePayloadDigest,
  evaluateTrainingReceipt,
  verifyTrainingPayload,
  type TrainingPayloadV1,
} from './training-payload.mts';

const H_BASE = 'a'.repeat(128);
const H_TRAIN = 'b'.repeat(128);
const H_VAL = 'c'.repeat(128);
const H_DELTA = 'd'.repeat(128);

function samplePayload(): TrainingPayloadV1 {
  return {
    schemaVersion: 1,
    kind: 'awesome-os/training-payload',
    baseWeights: {
      sha512: H_BASE,
      bytes: 1_048_576,
      urls: ['https://cas.awesome-os.dev/v11/files/aa/' + H_BASE],
    },
    dataset: {
      trainSha512: H_TRAIN,
      valSha512: H_VAL,
      license: 'Apache-2.0',
      splitHash: 'e'.repeat(128),
    },
    recipe: {
      codeTriplet: '0.0.0-t5f1b1860.cce80b97.1a5f0f92.0',
      entrypoint: 'packages/llm-studio/lora-engine.mts',
      hyperparams: { rank: 16, lr: 2e-4 },
      seed: 42,
    },
    requirements: {
      os: 'linux',
      arch: 'x64',
      minVramGb: 12,
      backend: 'cuda',
    },
    budget: {
      maxWallSeconds: 600,
      maxSteps: 500,
      maxVramMb: 15_000,
    },
    evalGate: {
      metric: 'val_loss',
      direction: 'lower-is-better',
      baselineValue: 2.1,
      minDelta: 0.05,
      valSha512: H_VAL,
    },
  };
}

test('verifyTrainingPayload accepts valid envelopes and rejects disjoint/SHA/budget violations', () => {
  const valid = verifyTrainingPayload(samplePayload());
  assert.equal(valid.recipe.seed, 42);

  assert.throws(
    () =>
      verifyTrainingPayload({
        ...samplePayload(),
        dataset: { ...samplePayload().dataset, valSha512: H_TRAIN },
      }),
    /strictly disjoint/,
  );

  assert.throws(
    () =>
      verifyTrainingPayload({
        ...samplePayload(),
        baseWeights: { ...samplePayload().baseWeights, sha512: 'bad' },
      }),
    /SHA-512/,
  );

  assert.throws(
    () =>
      verifyTrainingPayload({
        ...samplePayload(),
        budget: { maxWallSeconds: 0, maxSteps: 10, maxVramMb: 1000 },
      }),
    /positive/,
  );
});

test('claimTrainingPayloadLease enforces atomic TTL exclusivity via SubstrateKvStore', () => {
  const kv = new SubstrateKvStore();
  const p = samplePayload();
  const first = claimTrainingPayloadLease(kv, p, { owner: 'rtx4060ti-a', ttlMs: 10_000, nowMs: 1000 });
  assert.ok(first.lease !== null);

  const second = claimTrainingPayloadLease(kv, p, { owner: 'rtx4060ti-b', ttlMs: 10_000, nowMs: 2000 });
  assert.equal(second.lease, null);

  const afterExpiry = claimTrainingPayloadLease(kv, p, { owner: 'rtx4060ti-b', ttlMs: 10_000, nowMs: 12_000 });
  assert.ok(afterExpiry.lease !== null);
});

test('evaluateTrainingReceipt promotes strict wins and rejects budget overruns or regressions', () => {
  const p = samplePayload();
  const digest = computePayloadDigest(p);

  const win = evaluateTrainingReceipt(p, {
    schemaVersion: 1,
    kind: 'awesome-os/training-receipt',
    payloadDigest: digest,
    workerId: 'wsl2-rtx4060ti-x64',
    poolId: 'wsl2-rtx4060ti-x64',
    deltaSha512: H_DELTA,
    deltaBytes: 4096,
    wallSeconds: 180,
    steps: 250,
    peakVramMb: 10_240,
    metric: 'val_loss',
    metricValue: 1.98,
    valSha512: H_VAL,
  });
  assert.equal(win.promote, true);
  assert.equal(win.reasons.length, 0);

  const bad = evaluateTrainingReceipt(p, {
    schemaVersion: 1,
    kind: 'awesome-os/training-receipt',
    payloadDigest: digest,
    workerId: 'wsl2-rtx4060ti-x64',
    poolId: 'wsl2-rtx4060ti-x64',
    deltaSha512: H_DELTA,
    deltaBytes: 4096,
    wallSeconds: 999,
    steps: 600,
    peakVramMb: 18_000,
    metric: 'val_loss',
    metricValue: 2.09,
    valSha512: H_VAL,
  });
  assert.equal(bad.promote, false);
  assert.ok(bad.reasons.some((r) => r.includes('wallSeconds')));
  assert.ok(bad.reasons.some((r) => r.includes('did not beat baseline')));
});
