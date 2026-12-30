import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildJspaceProbeReceipt,
  computeSubspaceAlignment,
  evaluateJspaceDriftGate,
  extractJspaceBasis,
} from './jspace-probe.mts';

test('extractJspaceBasis recovers dominant low-rank subspace and orthonormal vectors', () => {
  // Construct 24 rows lying in span(e0, e1) inside R^6.
  const rows: number[][] = [];
  for (let i = 0; i < 24; i++) {
    const a = Math.sin(i * 0.7) * 5;
    const b = Math.cos(i * 1.1) * 2;
    rows.push([a, b, 0, 0, 0, 0]);
  }
  const basis = extractJspaceBasis(rows, { rank: 3 });

  assert.equal(basis.inputDim, 6);
  assert.equal(basis.sampleCount, 24);
  assert.equal(basis.rank, 2);
  assert.ok(basis.cumulativeVariance > 0.999, `expected ~1.0, got ${basis.cumulativeVariance}`);
  assert.ok(basis.effectiveRank > 1.0 && basis.effectiveRank <= 2.01);
  assert.match(basis.digestSha512, /^[0-9a-f]{128}$/);

  // Verify orthonormality between extracted vectors.
  const [u, v] = basis.vectors;
  const dotUV = u.reduce((acc, x, idx) => acc + x * v[idx], 0);
  assert.ok(Math.abs(dotUV) < 1e-4, `expected orthogonal vectors, dot=${dotUV}`);
});

test('computeSubspaceAlignment yields 0 drift on identical subspace and 1 drift on orthogonal', () => {
  const rowsA = Array.from({ length: 16 }, (_, i) => [Math.sin(i + 0.3), Math.cos(i + 0.2), 0, 0]);
  const rowsB = Array.from({ length: 16 }, (_, i) => [0, 0, Math.sin(i + 0.3), Math.cos(i + 0.2)]);
  const basisA = extractJspaceBasis(rowsA, { rank: 2 });
  const basisB = extractJspaceBasis(rowsB, { rank: 2 });

  const same = computeSubspaceAlignment(basisA, basisA);
  assert.equal(same.overlap, 1);
  assert.equal(same.drift, 0);

  const orth = computeSubspaceAlignment(basisA, basisB);
  assert.equal(orth.overlap, 0);
  assert.equal(orth.drift, 1);
});

test('buildJspaceProbeReceipt keeps isRealTransformerProbe honest false by default and gates drift', () => {
  const rowsBase = Array.from({ length: 16 }, (_, i) => [Math.sin(i), Math.cos(i), 0, 0]);
  const rowsDrift = Array.from({ length: 16 }, (_, i) => [0, 0, Math.sin(i), Math.cos(i)]);
  const base = extractJspaceBasis(rowsBase, { rank: 2 });
  const tuned = extractJspaceBasis(rowsDrift, { rank: 2 });

  const receiptOk = buildJspaceProbeReceipt({
    modelId: 'moxin-7b-llm-open',
    layerIndex: 16,
    basis: base,
    alignmentToBase: computeSubspaceAlignment(base, base),
  });
  assert.equal(receiptOk.isRealTransformerProbe, false);
  assert.match(receiptOk.receiptDigestSha512, /^[0-9a-f]{128}$/);
  assert.equal(evaluateJspaceDriftGate(receiptOk, { maxDrift: 0.25 }).ok, true);

  const receiptDrift = buildJspaceProbeReceipt({
    modelId: 'moxin-7b-llm-open',
    layerIndex: 16,
    basis: tuned,
    alignmentToBase: computeSubspaceAlignment(base, tuned),
  });
  const gate = evaluateJspaceDriftGate(receiptDrift, { maxDrift: 0.25 });
  assert.equal(gate.ok, false);
  assert.equal(gate.drift, 1);
  assert.ok(gate.reasons.some((r) => r.includes('jspace drift')));
});
