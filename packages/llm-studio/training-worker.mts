/**
 * @file packages/llm-studio/training-worker.mts
 * @description Real end-to-end `training-payload/v1` worker runner tying together:
 *   - `verifyTrainingPayload` + `claimTrainingPayloadLease` + `evaluateTrainingReceipt`
 *   - `SpinWaveMoEModel` deterministic training & INT8 `.b8p` export
 *   - `SubstrateCasStore` (`v11/files/<aa>/<sha512>`) immutable artifact storage
 *   - Ready-to-submit `.evidence.json` for `awesome-os/infra/hw-evidence.yml`
 *
 * Strictly zero npm dependencies, `erasableSyntaxOnly: true`.
 */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  SpinWaveMoEModel,
  type TrainingSample,
} from '../spinwave-moe/spinwave-moe.mts';
import {
  SubstrateCasStore,
  SubstrateKvStore,
  sha512Hex,
} from '../zer0q-substrate/index.mts';
import {
  claimTrainingPayloadLease,
  computePayloadDigest,
  evaluateTrainingReceipt,
  verifyTrainingPayload,
  type ReceiptEvaluation,
  type TrainingPayloadV1,
  type TrainingReceiptV1,
} from './training-payload.mts';

export interface WorkerRunInput {
  readonly payload: TrainingPayloadV1;
  readonly trainSamples: readonly TrainingSample[];
  readonly valSamples: readonly TrainingSample[];
  readonly classLabels: readonly string[];
  readonly cas: SubstrateCasStore;
  readonly kv: SubstrateKvStore;
  readonly workerId: string;
  readonly poolId: string;
  readonly leaseTtlMs?: number;
}

export interface WorkerRunOutput {
  readonly status: 'PROMOTED' | 'REJECTED' | 'LEASE_BUSY';
  readonly leaseKey: string;
  readonly casSha512?: string;
  readonly casBytes?: number;
  readonly receipt?: TrainingReceiptV1;
  readonly evaluation?: ReceiptEvaluation;
  readonly evidence?: {
    readonly target: string;
    readonly triplet: string;
    readonly poolId: string;
    readonly status: 'verified' | 'partial';
    readonly flags: Readonly<Record<string, boolean | number | string>>;
    readonly runUrl: string;
    readonly notes: string;
  };
}

export function runSpinWaveTrainingWorker(input: WorkerRunInput): WorkerRunOutput {
  const payload = verifyTrainingPayload(input.payload);
  const { key: leaseKey, lease } = claimTrainingPayloadLease(input.kv, payload, {
    owner: input.workerId,
    ttlMs: input.leaseTtlMs ?? 60_000,
  });
  if (!lease) {
    return { status: 'LEASE_BUSY', leaseKey };
  }

  const t0 = performance.now();
  const epochs = Math.min(
    payload.budget.maxSteps,
    typeof payload.recipe.hyperparams.epochs === 'number'
      ? payload.recipe.hyperparams.epochs
      : 35,
  );
  const learningRate =
    typeof payload.recipe.hyperparams.learningRate === 'number'
      ? payload.recipe.hyperparams.learningRate
      : 0.2;

  const model = new SpinWaveMoEModel({
    vocabSize: 256,
    dPhasor: 16,
    numExperts: 16,
    topK: 2,
    classLabels: input.classLabels,
    seed: payload.recipe.seed,
  });

  model.train(input.trainSamples, {
    epochs,
    learningRate,
    lrDecay: 0.97,
    weightDecay: 1e-4,
    seed: payload.recipe.seed,
  });

  const valEval = model.evaluate(input.valSamples);
  const b8p = model.toB8pBuffer();
  const casPut = input.cas.put(b8p, { pin: true });
  const wallSeconds = Math.max(0.001, (performance.now() - t0) / 1000);
  const peakVramMb = Math.max(1, Math.round(process.memoryUsage().rss / (1024 * 1024)));

  const receipt: TrainingReceiptV1 = {
    schemaVersion: 1,
    kind: 'awesome-os/training-receipt',
    payloadDigest: computePayloadDigest(payload),
    workerId: input.workerId,
    poolId: input.poolId,
    deltaSha512: casPut.sha512,
    deltaBytes: b8p.byteLength,
    wallSeconds,
    steps: epochs,
    peakVramMb,
    metric: payload.evalGate.metric,
    metricValue: valEval.accuracy,
    valSha512: payload.evalGate.valSha512,
  };

  const evaluation = evaluateTrainingReceipt(payload, receipt);
  const status = evaluation.promote ? 'PROMOTED' : 'REJECTED';

  return {
    status,
    leaseKey,
    casSha512: casPut.sha512,
    casBytes: b8p.byteLength,
    receipt,
    evaluation,
    evidence: {
      target: 'agent-platform',
      triplet: payload.recipe.codeTriplet,
      poolId: input.poolId,
      status: evaluation.promote ? 'verified' : 'partial',
      flags: {
        trainingLoopVerified: evaluation.promote,
        isGpuTrainingVerified: false,
        valAccuracy: Math.round(valEval.accuracy * 10000) / 10000,
        b8pBytes: b8p.byteLength,
        steps: epochs,
      },
      runUrl: 'https://github.com/awesome-os/agent-platform',
      notes: `training-payload/v1 ${status}: SpinWaveMoE val=${(valEval.accuracy * 100).toFixed(1)}% (${valEval.correct}/${valEval.total}), .b8p=${b8p.byteLength}B, sha512=${casPut.sha512.slice(0, 16)}.`,
    },
  };
}

if (
  process.argv[1] &&
  realpathSync(fileURLToPath(import.meta.url)).toLowerCase() ===
    realpathSync(process.argv[1]).toLowerCase()
) {
  const casRoot = mkdtempSync(join(tmpdir(), 'aos-train-worker-'));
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
        sha512: sha512Hex('spinwave-init-v1'),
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
        seed: 20261230,
      },
      requirements: {
        os: process.platform === 'win32' ? 'windows' : process.platform,
        arch: process.arch,
        minVramGb: 0,
        backend: 'cpu',
      },
      budget: {
        maxWallSeconds: 60,
        maxSteps: 100,
        maxVramMb: 2048,
      },
      evalGate: {
        metric: 'val_accuracy',
        direction: 'higher-is-better',
        baselineValue: 0.5,
        minDelta: 0.25,
        valSha512,
      },
    };
    const out = runSpinWaveTrainingWorker({
      payload,
      trainSamples,
      valSamples,
      classLabels,
      cas: new SubstrateCasStore(casRoot),
      kv: new SubstrateKvStore(),
      workerId: 'local-cli-worker',
      poolId: process.platform === 'win32' ? 'win11-x64-dev' : 'ubuntu-24.04-x64',
    });
    console.log(JSON.stringify(out, null, 2));
    if (out.status !== 'PROMOTED') process.exitCode = 1;
  } finally {
    rmSync(casRoot, { recursive: true, force: true });
  }
}
