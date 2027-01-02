#!/usr/bin/env node
// Runs AwesomeOsInvariants.lean (or any .lean file) through third_party/franken_lean's
// fln-site-engine.wasm under node:wasi — zero external Lean/C++ toolchain required.

import { closeSync, existsSync, openSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WASI } from "node:wasi";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..", "..");

const wasmTargetDir = join(
  rootDir,
  "third_party",
  "franken_lean",
  "web",
  "engine",
  "target",
  "wasm32-wasip1",
);
const releaseWasm = join(wasmTargetDir, "release", "fln-site-engine.wasm");
const debugWasm = join(wasmTargetDir, "debug", "fln-site-engine.wasm");

const wasmPath = process.argv[2] ?? (existsSync(releaseWasm) ? releaseWasm : debugWasm);
const leanPath = process.argv[3] ?? join(__dirname, "AwesomeOsInvariants.lean");

const wasmBytes = readFileSync(wasmPath);
const module = await WebAssembly.compile(wasmBytes);

const outFile = join(tmpdir(), `fln-wasi-out-${process.pid}-${Date.now()}.json`);
const stdinFd = openSync(leanPath, "r");
const stdoutFd = openSync(outFile, "w");

const t0 = performance.now();
let exitCode = 1;
try {
  const wasi = new WASI({
    version: "preview1",
    args: ["fln-site-engine", "lean"],
    env: {},
    stdin: stdinFd,
    stdout: stdoutFd,
    stderr: 2,
    returnOnExit: true,
  });
  const instance = await WebAssembly.instantiate(module, wasi.getImportObject());
  exitCode = wasi.start(instance);
} finally {
  closeSync(stdinFd);
  closeSync(stdoutFd);
}
const elapsedMs = (performance.now() - t0).toFixed(1);

const rawOut = readFileSync(outFile, "utf8");
try { unlinkSync(outFile); } catch {}

if (exitCode !== 0) {
  console.error(`fln-site-engine.wasm exited with code ${exitCode}`);
  console.error(rawOut);
  process.exit(exitCode);
}

const report = JSON.parse(rawOut);
if (!report.ok) {
  console.error("Engine error:", report.error ?? report.partitionError);
  process.exit(1);
}

let accepted = 0;
let failed = 0;
console.log(
  `FrankenLean WASI Judge | seed=${report.seedDeclarations} decls (${(report.seedMicros / 1000).toFixed(1)} ms) | total=${elapsedMs} ms\n`,
);

for (const cmd of report.commands) {
  const name = cmd.name ?? cmd.text.split(/\s+/).slice(0, 2).join(" ");
  if (cmd.status === "accepted") {
    accepted++;
    console.log(
      `  [PASS] ${name.padEnd(32)} steps=${String(cmd.steps ?? 0).padStart(4)}  depth=${String(cmd.depth ?? 0).padStart(2)}  check=${(cmd.checkMicros / 1000).toFixed(2)} ms`,
    );
  } else {
    failed++;
    console.log(`  [FAIL] ${name}: ${cmd.status} — ${cmd.error ?? cmd.parseError ?? "unknown"}`);
  }
}

console.log(`\nSummary: ${accepted} accepted, ${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
