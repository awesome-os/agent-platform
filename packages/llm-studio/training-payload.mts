/**
 * @file packages/llm-studio/training-payload.mts
 * @description Sealed `training-payload/v1` envelope for distributing reproducible,
 * budget-bounded, SHA-512-verified training jobs across heterogeneous GPU workers.
 *
 * Reuses `canonicalJson`, `sha512Hex`, and `SubstrateKvStore` from
 * `packages/zer0q-substrate/index.mts` — zero npm dependencies, `erasableSyntaxOnly: true`.
 */
import {
  canonicalJson,
  sha512Hex,
  type LeaseRecord,
  type SubstrateKvStore,
} from '../zer0q-substrate/index.mts';

const SHA512_RE = /^[0-9a-f]{128}$/;

export type ComputeBackend = 'cuda' | 'metal' | 'rocm' | 'cpu';
export type MetricDirection = 'higher-is-better' | 'lower-is-better';

export interface WeightShardRef {
  readonly sha512: string;
  readonly bytes: number;
  readonly urls: readonly string[];
}

export interface DatasetSplitRef {
  readonly trainSha512: string;
  readonly valSha512: string;
  readonly license: string;
  readonly splitHash: string;
}

export interface TrainingRecipe {
  readonly codeTriplet: string;
  readonly entrypoint: string;
  readonly hyperparams: Readonly<Record<string, number | string | boolean>>;
  readonly seed: number;
}

export interface HardwareRequirements {
  readonly os: string;
  readonly arch: string;
  readonly minVramGb: number;
  readonly backend: ComputeBackend;
}

export interface TrainingBudget {
  readonly maxWallSeconds: number;
  readonly maxSteps: number;
  readonly maxVramMb: number;
}

export interface EvalGateSpec {
  readonly metric: string;
  readonly direction: MetricDirection;
  readonly baselineValue: number;
  readonly minDelta: number;
  readonly valSha512: string;
}

export interface TrainingPayloadV1 {
  readonly schemaVersion: 1;
  readonly kind: 'awesome-os/training-payload';
  readonly baseWeights: WeightShardRef;
  readonly dataset: DatasetSplitRef;
  readonly recipe: TrainingRecipe;
  readonly requirements: HardwareRequirements;
  readonly budget: TrainingBudget;
  readonly evalGate: EvalGateSpec;
}

export interface TrainingReceiptV1 {
  readonly schemaVersion: 1;
  readonly kind: 'awesome-os/training-receipt';
  readonly payloadDigest: string;
  readonly workerId: string;
  readonly poolId: string;
  readonly deltaSha512: string;
  readonly deltaBytes: number;
  readonly wallSeconds: number;
  readonly steps: number;
  readonly peakVramMb: number;
  readonly metric: string;
  readonly metricValue: number;
  readonly valSha512: string;
}

export interface ReceiptEvaluation {
  readonly promote: boolean;
  readonly reasons: readonly string[];
  readonly deltaFromBaseline: number;
}

export function verifyTrainingPayload(raw: unknown): TrainingPayloadV1 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('training-payload must be an object');
  }
  const p = raw as Partial<TrainingPayloadV1>;
  if (p.schemaVersion !== 1 || p.kind !== 'awesome-os/training-payload') {
    throw new Error('Invalid training-payload schemaVersion or kind');
  }
  if (!p.baseWeights || !SHA512_RE.test(p.baseWeights.sha512)) {
    throw new Error('baseWeights.sha512 must be a 128-char lowercase hex SHA-512');
  }
  if (!Number.isFinite(p.baseWeights.bytes) || p.baseWeights.bytes <= 0) {
    throw new Error('baseWeights.bytes must be positive');
  }
  if (!Array.isArray(p.baseWeights.urls) || p.baseWeights.urls.length === 0) {
    throw new Error('baseWeights.urls must contain at least one mirror URL');
  }
  if (!p.dataset || !SHA512_RE.test(p.dataset.trainSha512) || !SHA512_RE.test(p.dataset.valSha512)) {
    throw new Error('dataset trainSha512 and valSha512 must be valid SHA-512 digests');
  }
  if (p.dataset.trainSha512 === p.dataset.valSha512) {
    throw new Error('dataset trainSha512 and valSha512 must be strictly disjoint');
  }
  if (!p.dataset.license || !p.dataset.license.trim()) {
    throw new Error('dataset.license is required');
  }
  if (!p.recipe || !p.recipe.codeTriplet || !p.recipe.entrypoint) {
    throw new Error('recipe.codeTriplet and recipe.entrypoint are required');
  }
  if (!Number.isInteger(p.recipe.seed)) {
    throw new Error('recipe.seed must be an integer');
  }
  if (
    !p.budget ||
    p.budget.maxWallSeconds <= 0 ||
    p.budget.maxSteps <= 0 ||
    p.budget.maxVramMb <= 0
  ) {
    throw new Error('budget caps (maxWallSeconds, maxSteps, maxVramMb) must be positive');
  }
  if (!p.evalGate || !p.evalGate.metric || p.evalGate.valSha512 !== p.dataset.valSha512) {
    throw new Error('evalGate.valSha512 must match dataset.valSha512');
  }
  if (!Number.isFinite(p.evalGate.minDelta) || p.evalGate.minDelta < 0) {
    throw new Error('evalGate.minDelta must be non-negative');
  }
  return p as TrainingPayloadV1;
}

export function computePayloadDigest(payload: TrainingPayloadV1): string {
  return sha512Hex(canonicalJson(payload));
}

export function leaseKeyForPayload(payload: TrainingPayloadV1): string {
  const digest = computePayloadDigest(payload);
  return `train:${digest.slice(0, 16)}:s${payload.recipe.seed}`;
}

export function claimTrainingPayloadLease(
  kv: SubstrateKvStore,
  payload: TrainingPayloadV1,
  opts: { readonly owner: string; readonly ttlMs: number; readonly nowMs?: number },
): { readonly key: string; readonly lease: LeaseRecord | null } {
  const key = leaseKeyForPayload(payload);
  const lease = kv.acquireLease(key, opts);
  return { key, lease };
}

export function evaluateTrainingReceipt(
  payload: TrainingPayloadV1,
  receipt: TrainingReceiptV1,
): ReceiptEvaluation {
  const reasons: string[] = [];
  const expectedDigest = computePayloadDigest(payload);

  if (receipt.payloadDigest !== expectedDigest) {
    reasons.push('payloadDigest mismatch');
  }
  if (!SHA512_RE.test(receipt.deltaSha512)) {
    reasons.push('invalid deltaSha512');
  }
  if (receipt.deltaBytes <= 0) {
    reasons.push('deltaBytes must be positive');
  }
  if (receipt.valSha512 !== payload.evalGate.valSha512) {
    reasons.push('valSha512 mismatch against evalGate');
  }
  if (receipt.metric !== payload.evalGate.metric) {
    reasons.push(`metric mismatch: expected ${payload.evalGate.metric}, got ${receipt.metric}`);
  }
  if (receipt.wallSeconds > payload.budget.maxWallSeconds) {
    reasons.push(`wallSeconds ${receipt.wallSeconds} exceeded budget ${payload.budget.maxWallSeconds}`);
  }
  if (receipt.steps > payload.budget.maxSteps) {
    reasons.push(`steps ${receipt.steps} exceeded budget ${payload.budget.maxSteps}`);
  }
  if (receipt.peakVramMb > payload.budget.maxVramMb) {
    reasons.push(`peakVramMb ${receipt.peakVramMb} exceeded budget ${payload.budget.maxVramMb}`);
  }

  const deltaFromBaseline = receipt.metricValue - payload.evalGate.baselineValue;
  const improved =
    payload.evalGate.direction === 'higher-is-better'
      ? deltaFromBaseline >= payload.evalGate.minDelta
      : -deltaFromBaseline >= payload.evalGate.minDelta;

  if (!improved) {
    reasons.push(
      `metric ${receipt.metricValue} did not beat baseline ${payload.evalGate.baselineValue} by minDelta ${payload.evalGate.minDelta} (${payload.evalGate.direction})`,
    );
  }

  return {
    promote: reasons.length === 0,
    reasons,
    deltaFromBaseline,
  };
}
