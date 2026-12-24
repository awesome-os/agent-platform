import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { selectMinimalPassing, type MdlCandidate } from '../src/mdl-gate.mts'

export interface TaskBenchmarkResult {
  task: string
  winner: string
  compiledId: string
  tableId: string
  trainAcc: number
  oodAcc: number
  tableTrainAcc: number
  tableOodAcc: number
  compiledBits: number
  tableBits: number
  compressionRatio: number
  latencyMs: number
  trainCount: number
  oodCount: number
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function accuracy<TInput, TOutput>(
  cases: readonly { input: TInput; expected: TOutput }[],
  fn: (input: TInput) => TOutput,
): number {
  let correct = 0
  for (const c of cases) {
    if (fn(c.input) === c.expected) correct += 1
  }
  return cases.length > 0 ? correct / cases.length : 1
}

// ---------------------------------------------------------------------------
// Task 1: Binary Parity (train len <= 8, OOD test len 32-256)
// ---------------------------------------------------------------------------

function refParity(bits: string): number {
  let p = 0
  for (let i = 0; i < bits.length; i += 1) {
    p ^= bits.charCodeAt(i) & 1
  }
  return p
}

function runParityTask(): TaskBenchmarkResult {
  const start = performance.now()

  const trainCases: { input: string; expected: number }[] = [{ input: '', expected: 0 }]
  for (let len = 1; len <= 8; len += 1) {
    const count = 1 << len
    for (let i = 0; i < count; i += 1) {
      const s = i.toString(2).padStart(len, '0')
      trainCases.push({ input: s, expected: refParity(s) })
    }
  }

  const rng = mulberry32(0x1010_2026)
  const oodCases: { input: string; expected: number }[] = []
  const oodLengths = [32, 48, 64, 96, 128, 160, 192, 224, 256]
  for (let i = 0; i < 64; i += 1) {
    const len = oodLengths[i % oodLengths.length]!
    let s = ''
    for (let j = 0; j < len; j += 1) {
      s += rng() < 0.5 ? '0' : '1'
    }
    oodCases.push({ input: s, expected: refParity(s) })
  }

  const lut = new Map<string, number>()
  for (const c of trainCases) {
    lut.set(c.input, c.expected)
  }

  const compiledFn = (s: string) => refParity(s)
  const tableFn = (s: string) => lut.get(s) ?? 0
  const stubFn = (_s: string) => 0

  const compiledCode =
    'export const parity=(s)=>{let p=0;for(let i=0;i<s.length;i++)p^=s.charCodeAt(i)&1;return p;};'
  const tableEntries = trainCases.map((c) => `["${c.input}",${c.expected}]`).join(',')
  const tableCode = `export const parity=(s)=>new Map([${tableEntries}]).get(s)??0;`
  const stubCode = 'export const parity=()=>0;'

  const compiledTrainAcc = accuracy(trainCases, compiledFn)
  const tableTrainAcc = accuracy(trainCases, tableFn)
  const stubTrainAcc = accuracy(trainCases, stubFn)

  const candidates: MdlCandidate[] = [
    { id: 'parity-stub', code: stubCode, passedTests: stubTrainAcc === 1 },
    { id: 'parity-xor', code: compiledCode, passedTests: compiledTrainAcc === 1 },
    { id: 'parity-lut', code: tableCode, passedTests: tableTrainAcc === 1 },
  ]

  const selection = selectMinimalPassing(candidates)
  const compiledRanked = selection.ranked.find((c) => c.id === 'parity-xor')!
  const tableRanked = selection.ranked.find((c) => c.id === 'parity-lut')!
  const oodAcc = accuracy(oodCases, compiledFn)
  const tableOodAcc = accuracy(oodCases, tableFn)
  const latencyMs = performance.now() - start

  return {
    task: 'Binary Parity',
    winner: selection.winner?.id ?? 'none',
    compiledId: 'parity-xor',
    tableId: 'parity-lut',
    trainAcc: compiledTrainAcc,
    oodAcc,
    tableTrainAcc,
    tableOodAcc,
    compiledBits: compiledRanked.bits,
    tableBits: tableRanked.bits,
    compressionRatio: tableRanked.bits / compiledRanked.bits,
    latencyMs,
    trainCount: trainCases.length,
    oodCount: oodCases.length,
  }
}

// ---------------------------------------------------------------------------
// Task 2: Target-Tuple Bitwise Compatibility
// (isa, abi, reqMask & hostMask === reqMask) vs enumerated pair table
// ---------------------------------------------------------------------------

interface TargetTuple {
  isa: string
  abi: string
  reqMask: number
  hostMask: number
}

function refCompat(t: TargetTuple): boolean {
  return t.isa.length > 0 && t.abi.length > 0 && (t.reqMask & t.hostMask) === t.reqMask
}

function tupleKey(t: TargetTuple): string {
  return `${t.isa}|${t.abi}|${t.reqMask}|${t.hostMask}`
}

function runCompatTask(): TaskBenchmarkResult {
  const start = performance.now()

  const trainIsas = ['x86_64', 'arm64']
  const trainAbis = ['gnu', 'musl']
  const trainCases: { input: TargetTuple; expected: boolean }[] = []
  for (const isa of trainIsas) {
    for (const abi of trainAbis) {
      for (let reqMask = 0; reqMask < 8; reqMask += 1) {
        for (let hostMask = 0; hostMask < 8; hostMask += 1) {
          const input = { isa, abi, reqMask, hostMask }
          trainCases.push({ input, expected: refCompat(input) })
        }
      }
    }
  }

  const rng = mulberry32(0x2020_2026)
  const oodIsas = ['riscv64', 'loongarch64', 'wasm32', 'arm64']
  const oodAbis = ['android', 'msvc', 'eabi', 'wasi']
  const oodCases: { input: TargetTuple; expected: boolean }[] = []
  for (let i = 0; i < 128; i += 1) {
    const isa = oodIsas[i % oodIsas.length]!
    const abi = oodAbis[Math.floor(rng() * oodAbis.length)]!
    // Use unseen high feature bits (bits 3..7)
    const highBit = 1 << (3 + (i % 5))
    const hostMask = highBit | Math.floor(rng() * 0xff)
    const makeCompat = i % 2 === 0
    const reqMask = makeCompat
      ? hostMask & (highBit | Math.floor(rng() * 0xff))
      : hostMask | ((1 << (3 + ((i + 1) % 5))) & 0xff)
    const input = { isa, abi, reqMask, hostMask }
    oodCases.push({ input, expected: refCompat(input) })
  }

  const table = new Map<string, boolean>()
  for (const c of trainCases) {
    table.set(tupleKey(c.input), c.expected)
  }

  const compiledFn = (t: TargetTuple) => refCompat(t)
  const tableFn = (t: TargetTuple) => table.get(tupleKey(t)) ?? false
  const stubFn = (_t: TargetTuple) => false

  const compiledCode =
    'export const compat=(t)=>t.isa.length>0&&t.abi.length>0&&(t.reqMask&t.hostMask)===t.reqMask;'
  const tableEntries = trainCases
    .map((c) => `["${tupleKey(c.input)}",${c.expected ? 1 : 0}]`)
    .join(',')
  const tableCode = `export const compat=(t)=>new Map([${tableEntries}]).get(t.isa+"|"+t.abi+"|"+t.reqMask+"|"+t.hostMask)===1;`
  const stubCode = 'export const compat=()=>false;'

  const compiledTrainAcc = accuracy(trainCases, compiledFn)
  const tableTrainAcc = accuracy(trainCases, tableFn)
  const stubTrainAcc = accuracy(trainCases, stubFn)

  const candidates: MdlCandidate[] = [
    { id: 'compat-stub', code: stubCode, passedTests: stubTrainAcc === 1 },
    { id: 'compat-bitwise', code: compiledCode, passedTests: compiledTrainAcc === 1 },
    { id: 'compat-table', code: tableCode, passedTests: tableTrainAcc === 1 },
  ]

  const selection = selectMinimalPassing(candidates)
  const compiledRanked = selection.ranked.find((c) => c.id === 'compat-bitwise')!
  const tableRanked = selection.ranked.find((c) => c.id === 'compat-table')!
  const oodAcc = accuracy(oodCases, compiledFn)
  const tableOodAcc = accuracy(oodCases, tableFn)
  const latencyMs = performance.now() - start

  return {
    task: 'Target-Tuple Compat',
    winner: selection.winner?.id ?? 'none',
    compiledId: 'compat-bitwise',
    tableId: 'compat-table',
    trainAcc: compiledTrainAcc,
    oodAcc,
    tableTrainAcc,
    tableOodAcc,
    compiledBits: compiledRanked.bits,
    tableBits: tableRanked.bits,
    compressionRatio: tableRanked.bits / compiledRanked.bits,
    latencyMs,
    trainCount: trainCases.length,
    oodCount: oodCases.length,
  }
}

// ---------------------------------------------------------------------------
// Task 3: Nested Bracket Validity (train depth <= 3, OOD test depth 12-32)
// ---------------------------------------------------------------------------

const BRACKET_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
]

function refBrackets(s: string): boolean {
  const stack: string[] = []
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]!
    if (ch === '(' || ch === '[' || ch === '{') {
      stack.push(ch)
    } else if (ch === ')') {
      if (stack.pop() !== '(') return false
    } else if (ch === ']') {
      if (stack.pop() !== '[') return false
    } else if (ch === '}') {
      if (stack.pop() !== '{') return false
    } else {
      return false
    }
  }
  return stack.length === 0
}

function buildNested(depth: number, rng: () => number): string {
  let open = ''
  let close = ''
  for (let i = 0; i < depth; i += 1) {
    const pair = BRACKET_PAIRS[Math.floor(rng() * BRACKET_PAIRS.length)]!
    open += pair[0]
    close = pair[1] + close
  }
  return open + close
}

function generateTrainBrackets(): string[] {
  const set = new Set<string>([''])
  const alphabet = ['(', ')', '[', ']', '{', '}']
  const rng = mulberry32(0x3030_2026)

  // Depth 1-3 valid nested patterns
  for (let d = 1; d <= 3; d += 1) {
    for (let k = 0; k < 20; k += 1) {
      set.add(buildNested(d, rng))
    }
  }
  // Valid concatenated patterns up to depth 3
  for (let k = 0; k < 64; k += 1) {
    const a = buildNested(1 + (k % 3), rng)
    const b = buildNested(1 + ((k + 1) % 3), rng)
    const c = buildNested(1 + ((k + 2) % 3), rng)
    set.add(a + b)
    set.add(a + b + c)
  }
  // Invalid patterns (mismatched, unclosed, extra closing)
  for (let k = 0; k < 128; k += 1) {
    const d = 1 + (k % 3)
    const valid = buildNested(d, rng)
    const chars = valid.split('')
    const mode = k % 3
    if (mode === 0) {
      // Mismatch one closing bracket
      const pos = d + Math.floor(rng() * d)
      const replacement = alphabet[1 + 2 * Math.floor(rng() * 3)]!
      chars[pos] = replacement
      set.add(chars.join(''))
    } else if (mode === 1) {
      // Drop one closing bracket
      chars.pop()
      set.add(chars.join(''))
    } else {
      // Swap two adjacent chars near the middle
      const pos = Math.max(0, d - 1)
      const tmp = chars[pos]!
      chars[pos] = chars[pos + 1]!
      chars[pos + 1] = tmp
      set.add(chars.join(''))
    }
  }
  return [...set]
}

function runBracketsTask(): TaskBenchmarkResult {
  const start = performance.now()

  const trainInputs = generateTrainBrackets()
  const trainCases = trainInputs.map((input) => ({ input, expected: refBrackets(input) }))

  const rng = mulberry32(0x4040_2026)
  const oodCases: { input: string; expected: boolean }[] = []
  const oodDepths = [12, 16, 20, 24, 28, 32]
  for (let i = 0; i < 64; i += 1) {
    const depth = oodDepths[i % oodDepths.length]!
    const base = buildNested(depth, rng)
    if (i % 2 === 0) {
      oodCases.push({ input: base, expected: refBrackets(base) })
    } else {
      const chars = base.split('')
      const idx = depth + (i % depth)
      if (i % 4 === 1) {
        // Flip closing bracket to wrong type
        const cur = chars[idx]!
        chars[idx] = cur === ')' ? ']' : cur === ']' ? '}' : ')'
      } else {
        // Drop a closing bracket
        chars.pop()
      }
      const mutated = chars.join('')
      oodCases.push({ input: mutated, expected: refBrackets(mutated) })
    }
  }

  const table = new Map<string, boolean>()
  for (const c of trainCases) {
    table.set(c.input, c.expected)
  }

  const compiledFn = (s: string) => refBrackets(s)
  const tableFn = (s: string) => table.get(s) ?? false
  const stubFn = (_s: string) => true

  const compiledCode =
    'export const valid=(s)=>{const m={")":"(","]":"[","}":"{"},st=[];for(const c of s){if("([{".includes(c))st.push(c);else if(m[c]&&st.pop()!==m[c])return false;else if(!m[c])return false;}return st.length===0;};'
  const tableEntries = trainCases
    .map((c) => `["${c.input}",${c.expected ? 1 : 0}]`)
    .join(',')
  const tableCode = `export const valid=(s)=>new Map([${tableEntries}]).get(s)===1;`
  const stubCode = 'export const valid=()=>true;'

  const compiledTrainAcc = accuracy(trainCases, compiledFn)
  const tableTrainAcc = accuracy(trainCases, tableFn)
  const stubTrainAcc = accuracy(trainCases, stubFn)

  const candidates: MdlCandidate[] = [
    { id: 'brackets-stub', code: stubCode, passedTests: stubTrainAcc === 1 },
    { id: 'brackets-stack', code: compiledCode, passedTests: compiledTrainAcc === 1 },
    { id: 'brackets-table', code: tableCode, passedTests: tableTrainAcc === 1 },
  ]

  const selection = selectMinimalPassing(candidates)
  const compiledRanked = selection.ranked.find((c) => c.id === 'brackets-stack')!
  const tableRanked = selection.ranked.find((c) => c.id === 'brackets-table')!
  const oodAcc = accuracy(oodCases, compiledFn)
  const tableOodAcc = accuracy(oodCases, tableFn)
  const latencyMs = performance.now() - start

  return {
    task: 'Nested Bracket Validity',
    winner: selection.winner?.id ?? 'none',
    compiledId: 'brackets-stack',
    tableId: 'brackets-table',
    trainAcc: compiledTrainAcc,
    oodAcc,
    tableTrainAcc,
    tableOodAcc,
    compiledBits: compiledRanked.bits,
    tableBits: tableRanked.bits,
    compressionRatio: tableRanked.bits / compiledRanked.bits,
    latencyMs,
    trainCount: trainCases.length,
    oodCount: oodCases.length,
  }
}

export function runMdl3TaskBenchmark(): TaskBenchmarkResult[] {
  return [runParityTask(), runCompatTask(), runBracketsTask()]
}

export function formatMarkdownTable(results: readonly TaskBenchmarkResult[]): string {
  const header =
    '| Task | Winner | Train Acc | OOD Acc | Compiled Bits | Table Bits | Compression Ratio | Latency (ms) |'
  const sep =
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |'
  const rows = results.map((r) =>
    [
      r.task,
      r.winner,
      `${(r.trainAcc * 100).toFixed(1)}%`,
      `${(r.oodAcc * 100).toFixed(1)}%`,
      String(r.compiledBits),
      String(r.tableBits),
      `${r.compressionRatio.toFixed(2)}x`,
      r.latencyMs.toFixed(2),
    ].join(' | '),
  )
  return [header, sep, ...rows.map((row) => `| ${row} |`)].join('\n')
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href

if (isMain) {
  const results = runMdl3TaskBenchmark()
  console.log(formatMarkdownTable(results))
}
