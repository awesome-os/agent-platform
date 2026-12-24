import assert from 'node:assert/strict'
import test from 'node:test'
import { runMdl3TaskBenchmark } from '../benchmarks/mdl-3task.mts'

test('mdl-3task: compiled algorithm wins all 3 tasks with 100% OOD accuracy and strong compression', () => {
  const results = runMdl3TaskBenchmark()
  assert.equal(results.length, 3)

  for (const r of results) {
    assert.equal(
      r.winner,
      r.compiledId,
      `Expected compiled algorithm (${r.compiledId}) to win ${r.task}, got ${r.winner}`,
    )
    assert.equal(r.trainAcc, 1, `Expected 100% train accuracy for ${r.task}`)
    assert.equal(r.oodAcc, 1, `Expected 100% OOD accuracy for ${r.task}`)
    assert.ok(
      r.compiledBits < r.tableBits,
      `Expected compiled bits (${r.compiledBits}) < table bits (${r.tableBits}) for ${r.task}`,
    )
    assert.ok(
      r.compressionRatio > 4,
      `Expected compression ratio > 4x for ${r.task}, got ${r.compressionRatio.toFixed(2)}x`,
    )
    assert.ok(
      r.tableOodAcc < 1,
      `Expected memorized table to fail OOD generalization on ${r.task}, got ${(r.tableOodAcc * 100).toFixed(1)}%`,
    )
  }
})
