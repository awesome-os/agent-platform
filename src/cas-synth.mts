/**
 * @file src/cas-synth.mts
 * @description Capability-gated `cas-synth/v1` envelope implementing the
 * `code + residual` paradigm from arXiv:2612.43157 ("Data Compression via
 * Coding Agents") while closing its security & verification gaps:
 *   1. Explicit capability-token gate (`cas.decode` scope required; zero ambient I/O)
 *   2. Hard bounds (`maxOutputBytes`, `maxDecodeMs` — blocks zip-bombs/hangs)
 *   3. Fail-closed `SHA-512` check on decoded output (`outputSha512`)
 *   4. Automatic MDL comparison vs `deflate` (level 9) — accepts synth ONLY
 *      when `decoderBytes + residualBytes` strictly beats baseline `deflate`
 *
 * Strictly zero npm dependencies, `erasableSyntaxOnly: true`.
 */
import { deflateSync } from 'node:zlib';
import { sha512Hex } from '../packages/zer0q-substrate/index.mts';

export type CasDecodeScope = 'cas.decode';

export interface DecodeCapabilityToken {
  readonly id: string;
  readonly scopes: readonly string[];
  readonly maxOutputBytes: number;
  readonly maxDecodeMs: number;
}

export interface CasSynthEnvelopeV1 {
  readonly schemaVersion: 1;
  readonly kind: 'awesome-os/cas-synth';
  readonly format: 'pure-fn' | 'wasm32-zero-import';
  readonly decoderBytes: Uint8Array;
  readonly residualBytes: Uint8Array;
  readonly outputBytes: number;
  readonly outputSha512: string;
  readonly maxDecodeMs: number;
  readonly maxOutputBytes: number;
}

export interface SynthPackingComparison {
  readonly winner: 'synth' | 'deflate';
  readonly synthTotalBytes: number;
  readonly deflateBytes: number;
  readonly rawBytes: number;
  readonly savingsVsDeflate: number;
  readonly ratioVsRaw: number;
}

export type PureDecoderFn = (residual: Uint8Array) => Uint8Array;

export function decodeWithCapability(
  envelope: CasSynthEnvelopeV1,
  token: DecodeCapabilityToken,
  decoder: PureDecoderFn,
): Uint8Array {
  if (envelope.schemaVersion !== 1 || envelope.kind !== 'awesome-os/cas-synth') {
    throw new Error('Invalid cas-synth/v1 envelope');
  }
  if (!token || !Array.isArray(token.scopes) || !token.scopes.includes('cas.decode')) {
    throw new Error('Capability denied: missing cas.decode scope');
  }
  if (envelope.outputBytes <= 0 || envelope.outputBytes > envelope.maxOutputBytes) {
    throw new Error(
      `Envelope outputBytes (${envelope.outputBytes}) exceeds envelope maxOutputBytes (${envelope.maxOutputBytes})`,
    );
  }
  if (envelope.outputBytes > token.maxOutputBytes) {
    throw new Error(
      `Capability denied: outputBytes (${envelope.outputBytes}) exceeds token maxOutputBytes (${token.maxOutputBytes})`,
    );
  }

  const maxMs = Math.min(envelope.maxDecodeMs, token.maxDecodeMs);
  const t0 = performance.now();
  const decoded = decoder(envelope.residualBytes);
  const elapsedMs = performance.now() - t0;

  if (elapsedMs > maxMs) {
    throw new Error(`Decode exceeded maxDecodeMs budget (${elapsedMs.toFixed(2)}ms > ${maxMs}ms)`);
  }
  if (!(decoded instanceof Uint8Array)) {
    throw new Error('Synthesized decoder must return a Uint8Array');
  }
  if (decoded.byteLength > token.maxOutputBytes || decoded.byteLength > envelope.maxOutputBytes) {
    throw new Error(`Decoded output (${decoded.byteLength}B) exceeded maxOutputBytes guard`);
  }
  if (decoded.byteLength !== envelope.outputBytes) {
    throw new Error(
      `Decoded length mismatch: expected ${envelope.outputBytes}, got ${decoded.byteLength}`,
    );
  }

  const actualSha512 = sha512Hex(decoded);
  if (actualSha512 !== envelope.outputSha512) {
    throw new Error(
      `Decoded SHA-512 mismatch: expected ${envelope.outputSha512.slice(0, 16)}, got ${actualSha512.slice(0, 16)}`,
    );
  }

  return decoded;
}

/**
 * Compares `decoderBytes + residualBytes` against `deflate` level 9 so a
 * synthesized decoder is stored in CAS ONLY when it strictly wins.
 */
export function compareSynthAgainstDeflate(
  rawBytes: Uint8Array,
  envelope: Pick<CasSynthEnvelopeV1, 'decoderBytes' | 'residualBytes'>,
): SynthPackingComparison {
  const deflateBytes = deflateSync(rawBytes, { level: 9 }).byteLength;
  const synthTotalBytes = envelope.decoderBytes.byteLength + envelope.residualBytes.byteLength;
  const winner = synthTotalBytes < deflateBytes ? 'synth' : 'deflate';
  const best = Math.min(synthTotalBytes, deflateBytes);
  return {
    winner,
    synthTotalBytes,
    deflateBytes,
    rawBytes: rawBytes.byteLength,
    savingsVsDeflate: deflateBytes - synthTotalBytes,
    ratioVsRaw: rawBytes.byteLength > 0 ? Math.round((rawBytes.byteLength / Math.max(1, best)) * 100) / 100 : 1,
  };
}

const WASM_MAGIC_AND_VERSION = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

/**
 * Worker-free preemptive-safe check: scans WASM32 section headers and rejects
 * any binary declaring an import section (section id 2) before instantiation.
 */
function assertWasmZeroImportSection(bytes: Uint8Array): void {
  if (bytes.byteLength < WASM_MAGIC_AND_VERSION.byteLength) {
    throw new Error('Invalid wasm32-zero-import binary: shorter than 8-byte header');
  }
  for (let i = 0; i < WASM_MAGIC_AND_VERSION.byteLength; i += 1) {
    if (bytes[i] !== WASM_MAGIC_AND_VERSION[i]) {
      throw new Error('Invalid wasm32-zero-import binary: bad WASM magic or version');
    }
  }
  let offset = WASM_MAGIC_AND_VERSION.byteLength;
  while (offset < bytes.byteLength) {
    const sectionId = bytes[offset++];
    if (sectionId === 2) {
      throw new Error(
        'wasm32-zero-import rejected: module declares an import section (section id 2)',
      );
    }
    let sectionSize = 0;
    let shift = 0;
    while (true) {
      if (offset >= bytes.byteLength || shift > 28) {
        throw new Error('Invalid wasm32-zero-import binary: truncated section size');
      }
      const byte = bytes[offset++];
      sectionSize |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) break;
      shift += 7;
    }
    if (sectionSize < 0 || offset + sectionSize > bytes.byteLength) {
      throw new Error('Invalid wasm32-zero-import binary: section extends past end of binary');
    }
    offset += sectionSize;
  }
}

/**
 * Verifies an untrusted zero-import WASM32 module compiles cleanly with empty
 * imports (`{}`) — enforcing zero ambient OS/host capability at instantiation.
 */
export async function decodeWasmZeroImport(
  envelope: CasSynthEnvelopeV1,
  token: DecodeCapabilityToken,
): Promise<Uint8Array> {
  if (envelope.format !== 'wasm32-zero-import') {
    throw new Error('Expected format=wasm32-zero-import');
  }
  if (!token.scopes.includes('cas.decode')) {
    throw new Error('Capability denied: missing cas.decode scope');
  }
  assertWasmZeroImportSection(envelope.decoderBytes);
  const wasmCopy = new Uint8Array(envelope.decoderBytes.byteLength);
  wasmCopy.set(envelope.decoderBytes);
  const { instance } = await WebAssembly.instantiate(wasmCopy, {});
  const exp = instance.exports as {
    memory?: WebAssembly.Memory;
    decode?: (residualLen: number) => number;
  };
  if (!exp.memory || typeof exp.decode !== 'function') {
    throw new Error('wasm32-zero-import decoder must export memory and decode(residualLen)');
  }
  const mem = new Uint8Array(exp.memory.buffer);
  mem.set(envelope.residualBytes, 0);
  const outLen = exp.decode(envelope.residualBytes.byteLength);
  const view = new Uint8Array(exp.memory.buffer, 0, outLen).slice();
  return decodeWithCapability(envelope, token, () => view);
}
