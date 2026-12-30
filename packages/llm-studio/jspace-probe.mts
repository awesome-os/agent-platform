/**
 * @file packages/llm-studio/jspace-probe.mts
 * @description Pure zero-dependency Jacobian-subspace ("J-space") probe for
 * transformer hidden-state / Jacobian rows.
 *
 * Extracts a compact low-rank orthonormal basis via deterministic power
 * iteration + deflation, measures Grassmannian subspace alignment/drift
 * between a base checkpoint and a LoRA-tuned checkpoint, and emits a
 * SHA-512-addressed `jspace-probe/v1` receipt.
 *
 * Honesty-over-hype contract:
 * - This measures representation geometry ONLY (not consciousness/agency).
 * - `isRealTransformerProbe` must be `false` unless rows come from a live
 *   multi-layer transformer run (e.g. Moxin-7B / Qwen / Llama on GPU).
 *
 * Zero npm dependencies, `erasableSyntaxOnly: true`.
 */
import { canonicalJson, sha512Hex } from '../zer0q-substrate/index.mts';

export interface JspaceExtractOptions {
  readonly rank: number;
  readonly iterations?: number;
  readonly center?: boolean;
}

export interface JspaceBasis {
  readonly inputDim: number;
  readonly sampleCount: number;
  readonly rank: number;
  readonly vectors: readonly (readonly number[])[];
  readonly variances: readonly number[];
  readonly totalVariance: number;
  readonly explainedVarianceRatio: readonly number[];
  readonly cumulativeVariance: number;
  readonly effectiveRank: number;
  readonly digestSha512: string;
}

export interface JspaceAlignment {
  readonly overlap: number;
  readonly drift: number;
  readonly perVectorOverlap: readonly number[];
}

export interface JspaceProbeReceiptV1 {
  readonly schemaVersion: 1;
  readonly kind: 'awesome-os/jspace-probe';
  readonly modelId: string;
  readonly layerIndex: number;
  readonly sourceCheckpointSha512: string | null;
  readonly isRealTransformerProbe: boolean;
  readonly basis: JspaceBasis;
  readonly alignmentToBase: JspaceAlignment | null;
  readonly receiptDigestSha512: string;
}

export interface JspaceDriftGateResult {
  readonly ok: boolean;
  readonly drift: number | null;
  readonly reasons: readonly string[];
}

function dot(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

function norm(v: readonly number[]): number {
  return Math.sqrt(dot(v, v));
}

function normalize(v: number[]): number[] {
  const n = norm(v);
  if (n <= 1e-12) return v.map(() => 0);
  return v.map((x) => x / n);
}

function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

function deterministicInit(dim: number, seed: number): number[] {
  const out = new Array<number>(dim);
  let state = (seed * 2654435761 + 1013904223) >>> 0;
  for (let i = 0; i < dim; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = (state / 0x100000000) * 2 - 1;
  }
  return normalize(out);
}

/**
 * Computes the top-k orthonormal J-space basis vectors from Jacobian /
 * hidden-state sample rows `[sampleCount][inputDim]`.
 */
export function extractJspaceBasis(
  rows: readonly (readonly number[])[],
  options: JspaceExtractOptions,
): JspaceBasis {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('extractJspaceBasis requires at least 1 row');
  }
  const inputDim = rows[0].length;
  if (inputDim === 0) {
    throw new Error('extractJspaceBasis rows must have positive dimension');
  }
  for (let r = 1; r < rows.length; r++) {
    if (rows[r].length !== inputDim) {
      throw new Error(`Row ${r} dimension mismatch: expected ${inputDim}, got ${rows[r].length}`);
    }
  }
  const sampleCount = rows.length;
  const k = Math.max(1, Math.min(options.rank, inputDim, sampleCount));
  const iterations = Math.max(4, options.iterations ?? 40);
  const shouldCenter = options.center !== false;

  // Mean-center rows unless explicitly disabled.
  const mean = new Array<number>(inputDim).fill(0);
  if (shouldCenter) {
    for (const row of rows) {
      for (let j = 0; j < inputDim; j++) mean[j] += row[j];
    }
    for (let j = 0; j < inputDim; j++) mean[j] /= sampleCount;
  }

  const residual: number[][] = rows.map((row) =>
    row.map((val, j) => (shouldCenter ? val - mean[j] : val)),
  );

  let totalVariance = 0;
  for (const row of residual) totalVariance += dot(row, row);
  totalVariance /= sampleCount;

  const vectors: number[][] = [];
  const variances: number[] = [];

  for (let comp = 0; comp < k; comp++) {
    let v = deterministicInit(inputDim, comp + 1);
    for (const prev of vectors) {
      const proj = dot(v, prev);
      for (let j = 0; j < inputDim; j++) v[j] -= proj * prev[j];
    }
    v = normalize(v);

    for (let it = 0; it < iterations; it++) {
      const next = new Array<number>(inputDim).fill(0);
      for (const row of residual) {
        const coeff = dot(row, v);
        for (let j = 0; j < inputDim; j++) next[j] += coeff * row[j];
      }
      for (const prev of vectors) {
        const proj = dot(next, prev);
        for (let j = 0; j < inputDim; j++) next[j] -= proj * prev[j];
      }
      const nextNorm = norm(next);
      if (nextNorm <= 1e-12) {
        v = next;
        break;
      }
      v = next.map((x) => x / nextNorm);
    }

    let variance = 0;
    for (const row of residual) {
      const c = dot(row, v);
      variance += c * c;
    }
    variance /= sampleCount;

    if (norm(v) > 1e-12 && variance > 1e-12) {
      vectors.push(v);
      variances.push(variance);
      // Deflate residual rows along extracted basis vector.
      for (const row of residual) {
        const c = dot(row, v);
        for (let j = 0; j < inputDim; j++) row[j] -= c * v[j];
      }
    }
  }

  const explainedVarianceRatio = variances.map((v) =>
    totalVariance > 1e-12 ? round6(v / totalVariance) : 0,
  );
  const cumulativeVariance = round6(
    explainedVarianceRatio.reduce((acc, ratio) => acc + ratio, 0),
  );

  // Participation ratio (effective rank) over extracted variances.
  const sumV = variances.reduce((a, b) => a + b, 0);
  const sumV2 = variances.reduce((a, b) => a + b * b, 0);
  const effectiveRank = sumV2 > 1e-18 ? round6((sumV * sumV) / sumV2) : 0;

  const roundedVectors = vectors.map((vec) => vec.map(round6));
  const roundedVariances = variances.map(round6);
  const digestSha512 = sha512Hex(
    canonicalJson({
      inputDim,
      sampleCount,
      rank: roundedVectors.length,
      vectors: roundedVectors,
      variances: roundedVariances,
      totalVariance: round6(totalVariance),
    }),
  );

  return {
    inputDim,
    sampleCount,
    rank: roundedVectors.length,
    vectors: roundedVectors,
    variances: roundedVariances,
    totalVariance: round6(totalVariance),
    explainedVarianceRatio,
    cumulativeVariance,
    effectiveRank,
    digestSha512,
  };
}

/**
 * Computes Grassmannian subspace overlap in `[0, 1]` and drift (`1 - overlap`)
 * between two orthonormal J-space bases of the same `inputDim`.
 */
export function computeSubspaceAlignment(
  base: JspaceBasis,
  tuned: JspaceBasis,
): JspaceAlignment {
  if (base.inputDim !== tuned.inputDim) {
    throw new Error(`Dimension mismatch: base=${base.inputDim}, tuned=${tuned.inputDim}`);
  }
  if (base.vectors.length === 0 || tuned.vectors.length === 0) {
    return { overlap: 0, drift: 1, perVectorOverlap: [] };
  }
  const perVectorOverlap: number[] = [];
  for (const u of tuned.vectors) {
    let projSq = 0;
    for (const v of base.vectors) {
      const c = dot(u, v);
      projSq += c * c;
    }
    perVectorOverlap.push(round6(Math.min(1, Math.max(0, projSq))));
  }
  const overlap = round6(
    perVectorOverlap.reduce((acc, x) => acc + x, 0) / perVectorOverlap.length,
  );
  return {
    overlap,
    drift: round6(Math.max(0, 1 - overlap)),
    perVectorOverlap,
  };
}

export function buildJspaceProbeReceipt(input: {
  readonly modelId: string;
  readonly layerIndex: number;
  readonly sourceCheckpointSha512?: string | null;
  readonly isRealTransformerProbe?: boolean;
  readonly basis: JspaceBasis;
  readonly alignmentToBase?: JspaceAlignment | null;
}): JspaceProbeReceiptV1 {
  const core = {
    schemaVersion: 1 as const,
    kind: 'awesome-os/jspace-probe' as const,
    modelId: input.modelId,
    layerIndex: input.layerIndex,
    sourceCheckpointSha512: input.sourceCheckpointSha512 ?? null,
    isRealTransformerProbe: Boolean(input.isRealTransformerProbe),
    basis: input.basis,
    alignmentToBase: input.alignmentToBase ?? null,
  };
  return {
    ...core,
    receiptDigestSha512: sha512Hex(canonicalJson(core)),
  };
}

export function evaluateJspaceDriftGate(
  receipt: JspaceProbeReceiptV1,
  opts: { readonly maxDrift: number; readonly minCumulativeVariance?: number },
): JspaceDriftGateResult {
  const reasons: string[] = [];
  const minVar = opts.minCumulativeVariance ?? 0.5;

  if (receipt.basis.cumulativeVariance < minVar) {
    reasons.push(
      `cumulativeVariance ${receipt.basis.cumulativeVariance} < minCumulativeVariance ${minVar}`,
    );
  }
  const drift = receipt.alignmentToBase ? receipt.alignmentToBase.drift : null;
  if (drift !== null && drift > opts.maxDrift) {
    reasons.push(`jspace drift ${drift} > maxDrift ${opts.maxDrift}`);
  }
  return { ok: reasons.length === 0, drift, reasons };
}
