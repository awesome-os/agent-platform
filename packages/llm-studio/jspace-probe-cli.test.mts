import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('jspace-probe-cli emits sealed jspace-probe/v1 receipt and drift gate from JSON input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aos-jspace-cli-'));
  try {
    const inputPath = join(dir, 'rows.json');
    const outPath = join(dir, 'receipt.json');
    const rows = Array.from({ length: 12 }, (_, i) => [Math.sin(i * 0.6) * 4, Math.cos(i * 0.9) * 2, 0, 0]);
    writeFileSync(inputPath, JSON.stringify({ rows, baseRows: rows, modelId: 'moxin-7b-llm-open', layerIndex: 12 }));

    execFileSync(
      process.execPath,
      [
        'packages/llm-studio/jspace-probe-cli.mts',
        `--input=${inputPath}`,
        '--rank=2',
        '--max-drift=0.1',
        `--out=${outPath}`,
      ],
      { encoding: 'utf8' },
    );

    const parsed = JSON.parse(readFileSync(outPath, 'utf8')) as {
      receipt: { kind: string; modelId: string; layerIndex: number; isRealTransformerProbe: boolean; receiptDigestSha512: string };
      gate: { ok: boolean; drift: number };
      nativeProbe: unknown;
    };

    assert.equal(parsed.receipt.kind, 'awesome-os/jspace-probe');
    assert.equal(parsed.receipt.modelId, 'moxin-7b-llm-open');
    assert.equal(parsed.receipt.layerIndex, 12);
    assert.equal(parsed.receipt.isRealTransformerProbe, false);
    assert.match(parsed.receipt.receiptDigestSha512, /^[0-9a-f]{128}$/);
    assert.equal(parsed.gate.ok, true);
    assert.equal(parsed.gate.drift, 0);
    assert.equal(parsed.nativeProbe, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
