import { deflateSync } from 'node:zlib'

export interface MdlCandidate {
  id: string
  code: string | Uint8Array
  passedTests: boolean
}

export interface RankedMdlCandidate extends MdlCandidate {
  bits: number
  rawBits: number
}

export interface MdlSelectionResult {
  winner: RankedMdlCandidate | null
  ranked: RankedMdlCandidate[]
  compressionRatio: number
}

function toBytes(textOrBytes: string | Uint8Array): Uint8Array {
  return typeof textOrBytes === 'string'
    ? Buffer.from(textOrBytes, 'utf8')
    : textOrBytes
}

/**
 * Deterministic compressed description length in bits via zlib DEFLATE (level 9).
 * Approximates Kolmogorov complexity K(x) for ranking functionally equivalent candidates.
 */
export function descriptionLengthBits(textOrBytes: string | Uint8Array): number {
  const bytes = toBytes(textOrBytes)
  const compressed = deflateSync(bytes, { level: 9 })
  return compressed.byteLength * 8
}

/**
 * Occam/MDL candidate selector:
 * 1. Filters strictly to candidates with `passedTests === true`.
 * 2. Ranks passing candidates by shortest compressed description length (`bits`),
 *    breaking ties deterministically by `rawBits`, then `id`.
 * 3. Returns `{ winner, ranked, compressionRatio }` where `compressionRatio` is
 *    the largest passing candidate's bit length divided by the winner's bit length.
 */
export function selectMinimalPassing(
  candidates: readonly MdlCandidate[],
): MdlSelectionResult {
  const ranked: RankedMdlCandidate[] = candidates
    .filter((candidate) => candidate.passedTests === true)
    .map((candidate) => {
      const rawBytes = toBytes(candidate.code)
      return {
        ...candidate,
        bits: descriptionLengthBits(rawBytes),
        rawBits: rawBytes.byteLength * 8,
      }
    })
    .sort((a, b) => a.bits - b.bits || a.rawBits - b.rawBits || a.id.localeCompare(b.id))

  const winner = ranked[0] ?? null
  const worst = ranked[ranked.length - 1] ?? null
  const compressionRatio =
    winner && worst && winner.bits > 0 ? worst.bits / winner.bits : 1

  return { winner, ranked, compressionRatio }
}
