import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  SubstrateCasStore,
  SubstrateKvStore,
  sha512Hex,
} from '../zer0q-substrate/index.mts';
import type { TrainingSample } from '../spinwave-moe/spinwave-moe.mts';
import { runSpinWaveTrainingWorker } from './training-worker.mts';
import type { TrainingPayloadV1 } from './training-payload.mts';

test('runSpinWaveTrainingWorker executes end-to-end payload -> lease -> train -> CAS -> receipt -> evidence', () => {
  const casRoot = mkdtempSync(join(tmpdir(), 'aos-worker-test-'));
  try {
    const classLabels = ['compiler', 'storage'] as const;
    const trainSamples: TrainingSample[] = [
      { input: 'clang compile native c11 shared library linker lld', targetClass: 0 },
      { input: 'build elf64 win64 pe toolchain cross compile -O2', targetClass: 0 },
      { input: 'ninja incremental c++ object compilation cache clang++', targetClass: 0 },
      { input: 'compile wasm32 aot binary linker lld target musl', targetClass: 0 },
      { input: 'holo-compiler compile zig cc target x86_64 -O3', targetClass: 0 },
      { input: 'cross compile native c11 object file clang lld', targetClass: 0 },
      { input: 'store sha512 merkle blob in cas object pack', targetClass: 1 },
      { input: 'deduplicate snapshot archive in content addressed storage', targetClass: 1 },
      { input: 'verify sha512 digest hash inside immutable cas volume', targetClass: 1 },
      { input: 'gc prune unreferenced blobs from cas content storage', targetClass: 1 },
      { input: 'read immutable merkle trie node from cas archive', targetClass: 1 },
      { input: 'compress delta blocks into cas object pack sha512', targetClass: 1 },
    ];
    const valSamples: TrainingSample[] = [
      { input: 'compile c11 native executable clang lld -O3', targetClass: 0 },
      { input: 'cross compile wasm32 binary linker target musl', targetClass: 0 },
      { input: 'verify sha512 blob inside cas storage pack', targetClass: 1 },
      { input: 'deduplicate merkle archive in content addressed cas', targetClass: 1 },
    ];
    const trainSha512 = sha512Hex(JSON.stringify(trainSamples));
    const valSha512 = sha512Hex(JSON.stringify(valSamples));
    const payload: TrainingPayloadV1 = {
      schemaVersion: 1,
      kind: 'awesome-os/training-payload',
      baseWeights: {
        sha512: sha512Hex('spinwave-base'),
        bytes: 10934,
        urls: ['https://github.com/awesome-os/agent-platform'],
      },
      dataset: {
        trainSha512,
        valSha512,
        license: 'Apache-2.0',
        splitHash: sha512Hex(`${trainSha512}|${valSha512}`),
      },
      recipe: {
        codeTriplet: '0.0.0-t5f1b1860.cce80b97.1a5f0f92.0',
        entrypoint: 'packages/llm-studio/training-worker.mts',
        hyperparams: { epochs: 40, learningRate: 0.2 },
        seed: 777,
      },
      requirements: {
        os: 'linux',
        arch: 'x64',
        minVramGb: 0,
        backend: 'cpu',
      },
      budget: {
        maxWallSeconds: 60,
        maxSteps: 100,
        maxVramMb: 4096,
      },
      evalGate: {
        metric: 'val_accuracy',
        direction: 'higher-is-better',
        baselineValue: 0.5,
        minDelta: 0.25,
        valSha512,
      },
    };

    const cas = new SubstrateCasStore(casRoot);
    const kv = new SubstrateKvStore();
    const first = runSpinWaveTrainingWorker({
      payload,
      trainSamples,
      valSamples,
      classLabels,
      cas,
      kv,
      workerId: 'worker-a',
      poolId: 'win11-x64-dev',
    });
    assert.equal(first.status, 'PROMOTED');
    assert.ok(first.casSha512 && first.casSha512.length === 128);
    assert.equal(cas.has(first.casSha512), true);
    assert.equal(first.evidence?.flags.isGpuTrainingVerified, false);

    // Second worker attempting the same payload while lease is active -> LEASE_BUSY
    const busy = runSpinWaveTrainingWorker({
      payload,
      trainSamples,
      valSamples,
      classLabels,
      cas,
      kv,
      workerId: 'worker-b',
      poolId: 'win11-x64-dev',
    });
    assert.equal(busy.status, 'LEASE_BUSY');
  } finally {
    rmSync(casRoot, { recursive: true, force: true });
  }
});
