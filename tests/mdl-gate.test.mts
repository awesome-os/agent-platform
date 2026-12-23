import assert from 'node:assert/strict'
import test from 'node:test'
import { descriptionLengthBits, selectMinimalPassing } from '../src/mdl-gate.mts'

function buildHardcodedParityLookup(): string {
  const entries: string[] = []
  for (let i = 0; i < 256; i += 1) {
    let x = i
    let p = 0
    while (x > 0) {
      p ^= x & 1
      x >>= 1
    }
    const key = `0x${i.toString(16).padStart(2, '0')}`
    entries.push(`  [${key}, ${p}],`)
  }
  return `export function parity(n) {\n  const lut = new Map([\n${entries.join('\n')}\n  ]);\n  return lut.get(n & 0xff) ?? 0;\n}`
}

test('mdl-gate: descriptionLengthBits is deterministic for string and Uint8Array inputs', () => {
  const source = 'export const parity = (n) => ((n ^= n >>> 16), (n ^= n >>> 8), (n ^= n >>> 4), (0x6996 >>> (n & 0xf)) & 1);'
  const bitsStr1 = descriptionLengthBits(source)
  const bitsStr2 = descriptionLengthBits(source)
  const bitsBuf = descriptionLengthBits(new TextEncoder().encode(source))

  assert.equal(bitsStr1, bitsStr2)
  assert.equal(bitsStr1, bitsBuf)
  assert.ok(bitsStr1 > 0)
  assert.equal(bitsStr1 % 8, 0)
})

test('mdl-gate: selects compact algorithmic parity over bloated lookup table and rejects tiny failing candidate', () => {
  const tinyFailing = 'export const parity = () => 0;'
  const cleanAlgorithmic =
    'export const parity = (n) => { let p = 0; for (; n; n &= n - 1) p ^= 1; return p; };'
  const bloatedLut = buildHardcodedParityLookup()

  const result = selectMinimalPassing([
    { id: 'tiny-broken', code: tinyFailing, passedTests: false },
    { id: 'bloated-lut', code: bloatedLut, passedTests: true },
    { id: 'xor-popcount', code: cleanAlgorithmic, passedTests: true },
  ])

  assert.ok(result.winner !== null)
  assert.equal(result.winner.id, 'xor-popcount')
  assert.equal(result.ranked.length, 2)
  assert.equal(result.ranked.some((c) => c.id === 'tiny-broken'), false)
  assert.ok(
    result.compressionRatio > 5,
    `Expected massive bit reduction (>5x), got ${result.compressionRatio.toFixed(2)}x`,
  )
  assert.ok(result.ranked[0]!.bits < result.ranked[1]!.bits)
})

test('mdl-gate: returns null winner when no candidate passes tests', () => {
  const result = selectMinimalPassing([
    { id: 'fail-a', code: 'return 0', passedTests: false },
    { id: 'fail-b', code: 'return 1', passedTests: false },
  ])

  assert.equal(result.winner, null)
  assert.deepEqual(result.ranked, [])
  assert.equal(result.compressionRatio, 1)
})
