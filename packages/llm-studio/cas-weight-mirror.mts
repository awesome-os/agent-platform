/**
 * @file packages/llm-studio/cas-weight-mirror.mts
 * @description Fail-closed multi-mirror CAS weight resolver for
 * `training-payload/v1` (`WeightShardRef`).
 *
 * Resolution order:
 *   1. Local `SubstrateCasStore` cache hit (`v11/files/<aa>/<sha512>`), verified
 *      against exact byte length and SHA-512 before returning.
 *   2. Ordered mirror URLs (LAN cache / R2 / S3 / Hugging Face), failing over
 *      on HTTP error, network error, byte-length mismatch, or SHA-512 mismatch.
 *   3. Atomic commit into `SubstrateCasStore` only after full verification.
 *
 * Zero npm dependencies, `erasableSyntaxOnly: true`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { SubstrateCasStore, sha512Hex } from '../zer0q-substrate/index.mts';
import type { WeightShardRef } from './training-payload.mts';

export interface MirrorAttempt {
  readonly url: string;
  readonly ok: boolean;
  readonly status?: number;
  readonly bytes?: number;
  readonly reason?: string;
}

export interface WeightResolveResult {
  readonly sha512: string;
  readonly path: string;
  readonly bytes: number;
  readonly source: 'local-cas' | 'mirror';
  readonly mirrorUrl: string | null;
  readonly attempts: readonly MirrorAttempt[];
}

export interface ResolveWeightOptions {
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

const SHA512_RE = /^[0-9a-f]{128}$/;

function assertValidRef(ref: WeightShardRef): string {
  const expected = ref.sha512.trim().toLowerCase();
  if (!SHA512_RE.test(expected)) {
    throw new Error(`Invalid weight SHA-512 digest: "${ref.sha512}"`);
  }
  if (!Number.isFinite(ref.bytes) || ref.bytes <= 0) {
    throw new Error(`Invalid weight byte length: ${ref.bytes}`);
  }
  if (!Array.isArray(ref.urls)) {
    throw new Error('WeightShardRef.urls must be an array');
  }
  return expected;
}

export async function resolveWeightShard(
  cas: SubstrateCasStore,
  ref: WeightShardRef,
  options?: ResolveWeightOptions,
): Promise<WeightResolveResult> {
  const expectedSha = assertValidRef(ref);
  const attempts: MirrorAttempt[] = [];
  const existingPath = cas.blobPath(expectedSha, false);

  // 1. Check local CAS cache first, re-verifying exact length & SHA-512.
  if (existsSync(existingPath)) {
    const cached = readFileSync(existingPath);
    if (cached.byteLength === ref.bytes && sha512Hex(cached) === expectedSha) {
      return {
        sha512: expectedSha,
        path: existingPath,
        bytes: cached.byteLength,
        source: 'local-cas',
        mirrorUrl: null,
        attempts,
      };
    }
    attempts.push({
      url: `file://${existingPath}`,
      ok: false,
      bytes: cached.byteLength,
      reason: 'local-cas-integrity-mismatch',
    });
  }

  // 2. Try ordered mirror URLs until one yields exact bytes + SHA-512.
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? 30_000;

  for (const url of ref.urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, { signal: controller.signal });
      if (!res.ok) {
        attempts.push({ url, ok: false, status: res.status, reason: `http-${res.status}` });
        continue;
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength !== ref.bytes) {
        attempts.push({
          url,
          ok: false,
          status: res.status,
          bytes: buf.byteLength,
          reason: `byte-length-mismatch (expected ${ref.bytes}, got ${buf.byteLength})`,
        });
        continue;
      }
      const actualSha = sha512Hex(buf);
      if (actualSha !== expectedSha) {
        attempts.push({
          url,
          ok: false,
          status: res.status,
          bytes: buf.byteLength,
          reason: 'sha512-mismatch',
        });
        continue;
      }

      const stored = cas.put(buf);
      attempts.push({ url, ok: true, status: res.status, bytes: buf.byteLength });
      return {
        sha512: stored.sha512,
        path: stored.path,
        bytes: stored.size,
        source: 'mirror',
        mirrorUrl: url,
        attempts,
      };
    } catch (err) {
      attempts.push({
        url,
        ok: false,
        reason: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearTimeout(timer);
    }
  }

  const summary = attempts.map((a) => `${a.url} -> ${a.reason ?? 'failed'}`).join('; ');
  throw new Error(`All weight mirrors failed for sha512=${expectedSha.slice(0, 16)}...: ${summary || 'no mirrors configured'}`);
}
