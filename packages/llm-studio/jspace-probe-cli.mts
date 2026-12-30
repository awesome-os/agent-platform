#!/usr/bin/env node
/**
 * @file packages/llm-studio/jspace-probe-cli.mts
 * @description End-to-end zero-Python CLI for Awesome-OS J-space probing.
 *
 * Supports:
 *   --input=<file.json>        JSON file containing `number[][]` or `{ rows, baseRows?, modelId?, layerIndex?, isRealTransformerProbe? }`
 *   --url=<embeddings-url>     OpenAI-compatible `/v1/embeddings` endpoint (e.g. llama-server --embeddings)
 *   --model=<id>               Model identifier (default: "unknown-model")
 *   --layer=<index>            Layer index (-1 for final pooled hidden state, default: -1)
 *   --rank=<k>                 Basis rank (default: 4)
 *   --max-drift=<float>        Optional drift gate threshold (default: 0.5)
 *   --llama-probe=<binary>     Optional path to compiled `jspace_llama_probe` C11 verifier
 *   --out=<receipt.json>       Optional output path for the sealed `jspace-probe/v1` receipt
 *
 * Zero Python. Zero NumPy. Zero npm deps. `erasableSyntaxOnly: true`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  buildJspaceProbeReceipt,
  computeSubspaceAlignment,
  evaluateJspaceDriftGate,
  extractJspaceBasis,
} from './jspace-probe.mts';

interface InputPayload {
  readonly rows: readonly (readonly number[])[];
  readonly baseRows?: readonly (readonly number[])[];
  readonly modelId?: string;
  readonly layerIndex?: number;
  readonly isRealTransformerProbe?: boolean;
}

function getArg(name: string): string | null {
  const prefix = `--${name}=`;
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
  }
  return null;
}

async function fetchEmbeddings(url: string, model: string, inputs: readonly string[]): Promise<number[][]> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, input: inputs }),
  });
  if (!res.ok) {
    throw new Error(`Embeddings request failed (${res.status}): ${await res.text()}`);
  }
  const json = (await res.json()) as { data?: Array<{ index: number; embedding: number[] }> };
  if (!Array.isArray(json.data) || json.data.length !== inputs.length) {
    throw new Error('Unexpected /v1/embeddings response shape');
  }
  return [...json.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
}

function loadInputPayload(filePath: string): InputPayload {
  const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
  if (Array.isArray(parsed)) {
    return { rows: parsed as number[][] };
  }
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as InputPayload).rows)) {
    return parsed as InputPayload;
  }
  throw new Error(`Invalid input JSON in ${filePath}: expected number[][] or { rows: number[][] }`);
}

async function main(): Promise<void> {
  const inputPath = getArg('input');
  const url = getArg('url');
  const modelArg = getArg('model');
  const layerArg = getArg('layer');
  const rank = Number(getArg('rank') ?? '4');
  const maxDrift = Number(getArg('max-drift') ?? '0.5');
  const llamaProbePath = getArg('llama-probe');
  const outPath = getArg('out');

  let nativeProbe: Record<string, unknown> | null = null;
  if (llamaProbePath) {
    const raw = execFileSync(llamaProbePath, [], { encoding: 'utf8' });
    nativeProbe = JSON.parse(raw) as Record<string, unknown>;
  }

  let payload: InputPayload;
  if (inputPath) {
    payload = loadInputPayload(inputPath);
  } else if (url) {
    const model = modelArg ?? 'qwen2.5:7b';
    const prompts = [
      'Zero-copy shared memory ring buffers avoid kernel context switches across IPC boundaries.',
      'Deterministic builds pin every compiler input with SHA-512 content hashes.',
      'Capability tokens attenuate file system access to an explicit directory handle.',
      'The lighthouse keeper watched the amber fog roll slowly over the harbor wall.',
      'A stray tabby cat slept on the warm windowsill beside a chipped ceramic mug.',
      'Fresh rain darkened the cobblestones along the narrow bakery alley at dawn.',
    ];
    const rows = await fetchEmbeddings(url, model, prompts);
    payload = { rows, modelId: model, layerIndex: -1, isRealTransformerProbe: true };
  } else {
    throw new Error('Provide either --input=<file.json> or --url=<embeddings-endpoint>');
  }

  const basis = extractJspaceBasis(payload.rows, { rank });
  const alignmentToBase = payload.baseRows
    ? computeSubspaceAlignment(extractJspaceBasis(payload.baseRows, { rank }), basis)
    : null;

  const receipt = buildJspaceProbeReceipt({
    modelId: modelArg ?? payload.modelId ?? 'unknown-model',
    layerIndex: layerArg !== null ? Number(layerArg) : (payload.layerIndex ?? -1),
    isRealTransformerProbe: Boolean(payload.isRealTransformerProbe),
    basis,
    alignmentToBase,
  });

  const gate = evaluateJspaceDriftGate(receipt, { maxDrift });
  const output = { receipt, gate, nativeProbe };
  const serialized = JSON.stringify(output, null, 2) + '\n';

  if (outPath) {
    writeFileSync(outPath, serialized, 'utf8');
  }
  process.stdout.write(serialized);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
