# Post-von-Neumann Capability Packing: Safe, Verifiable Synthesized Decompression and Hardware-Grounded Agent Execution in Awesome-OS

**Author:** Frank Lemanschik (Awesome-OS)  
**License:** `CC-BY-4.0` (paper text & diagrams) · `Apache-2.0` (referenced code & schemas)  
**Date:** 2026-12-30  
**Project:** [Awesome-OS](https://awesome-os.github.io/) · [Org Control Plane & DAG](https://awesome-os.github.io/infra/) · [Agent Platform](https://github.com/awesome-os/agent-platform)

> **Honesty Contract:** Every metric, commit hash, test count, and hardware probe reported in this draft was executed and verified directly on real hardware or GitHub Actions CI on 2026-12-29–30. Unbuilt or unverified layers are explicitly marked as limitations.

---

## Abstract

Recent work (*"Data Compression via Coding Agents"*, Yaniv Leviathan, Google Research, `arXiv:2612.43157`, Dec 2026) demonstrated that autonomous coding agents can synthesize self-contained decompressor programs tailored to individual artifacts—reducing aggregate compressed size by **23.7%** across 49 real files compared to an oracle over 18 state-of-the-art compressors while decoding **5.1× faster**. However, deploying synthesized decompressors inside a real operating system or content-addressed store (CAS) exposes two unsolved systems problems: **(1) execution safety** (running arbitrary agent-generated decoders creates remote code execution and zip-bomb risks), and **(2) reproducible provenance** (heterogeneous clients require deterministic verification of both the artifact and the hardware capabilities used to build and evaluate it).

We present **Awesome-OS**, a minimal-foundation operating-system ecosystem built on a permanent low-level core (`C`/`C++`/`ASM`) and zero-dependency erasable TypeScript (`.mts`). First, we introduce **`cas-synth/v1`**, a capability-gated `code + residual` envelope that enforces explicit `cas.decode` tokens, empty-import WebAssembly (`wasm32-zero-import`) isolation, hard output/time budgets (`maxOutputBytes`, `maxDecodeMs`), fail-closed `SHA-512` output verification, and automatic Minimum Description Length (MDL) gating against `deflate` level 9. Second, we embed `cas-synth/v1` into a complete, live control plane combining **`SemVer-Triplet` ABI pinning** (`0.0.0-t<abi8>.<sig8>.<impl8>.0`), an **82-repo acyclic dependency DAG** (`67/67` sealed ABIs), a **4-verb agent interface (`agent-cap/v1`)** exposed over CLI and stdio MCP, and **`training-payload/v1`**, a lease-locked envelope for reproducible model-training distribution.

---

## 1. Introduction: From Bloated Stacks to Tiny Foundations

Modern software stacks inherit deep dependency trees, redundant runtimes, and ambient OS authority by default. When coding agents generate specialized programs—whether custom decompressors (`arXiv:2612.43157`) or lightweight machine-learning models—the surrounding host infrastructure often dwarfs the artifact itself.

Awesome-OS treats **minimalism and explicit authority** as first-class systems invariants:

1. **The Great Collapse:** Keep only **`C`, `C++`, and `ASM`** (`-std=c11 -O2 -Wall -Wextra -Wpedantic -Werror`) at the native low-level boundary; express everything above in zero-dependency erasable TypeScript (`.mts`), native Web Components (`CustomElements`), and platform built-ins (`node:sqlite`, Web Crypto `crypto.subtle`, `WebAssembly`).
2. **Zero Ambient Authority:** Every subsystem—display sinks, decompression decoders, training workers, and hardware probes—accepts explicit capability scopes rather than inheriting full OS access.
3. **Honesty Over Hype:** Loaders and control-plane endpoints emit measured boolean flags (`isHardwareCodec`, `isNativeBrowser`, `isUpstreamGpu`, `isGpuTrainingVerified`) that remain `false` until a real runtime session verifies them on silicon.

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph CP["Control Plane (awesome-os/infra)"]
    DAG["82-Repo DAG\n67/67 Sealed ABIs"]
    HWM["hw-matrix.json\nMeasured HW Pools"]
    MCP["agent-cap/v1\nCLI + stdio MCP"]
    RADAR["Ecosystem Radar\n226 + 426 Repos"]
  end

  subgraph CAS["Content-Addressed Packing (agent-platform)"]
    SYNTH["cas-synth/v1\ndecoder + residual + SHA-512"]
    MDL["mdl-gate.mts\nvs deflate L9"]
    TRAIN["training-payload/v1\nTTL Lease + Eval Gate"]
  end

  subgraph RT["Verified Runtimes & Edge"]
    UGDF["UGDF/1.0\nNVDEC/NVENC 13.1"]
    OSM["Osmium\nWebRTC + mTLS Gate"]
    UI["user-interfaces\nZero-Vite PWA"]
  end

  MCP --> HWM
  DAG --> TRAIN
  MDL --> SYNTH
  SYNTH --> CAS
  TRAIN -->|"PROMOTED .b8p"| HWM
  UGDF -->|"live silicon evidence"| HWM
  OSM --> UI
  HWM --> RADAR
```

### 2.1 Capability-Gated Synthesized Decompression (`cas-synth/v1`)

Building directly on the `code + residual` paradigm of `arXiv:2612.43157`, `src/cas-synth.mts` in `awesome-os/agent-platform` wraps every synthesized decompressor in a fail-closed contract:

- **Explicit Capability Token:** Decoding requires a `DecodeCapabilityToken` carrying the `"cas.decode"` scope. Missing scopes fail immediately before executing a single instruction.
- **Zero-Import WebAssembly Isolation:** For untrusted decoders (`format: "wasm32-zero-import"`), `decodeWasmZeroImport()` instantiates the module with an empty import object (`{}`), guaranteeing zero filesystem, network, environment, or host syscall access.
- **Resource & Zip-Bomb Guards:** Both the envelope and caller token specify `maxOutputBytes` and `maxDecodeMs`; the stricter limit applies. Outputs exceeding either bound are rejected.
- **Fail-Closed Integrity:** The decoded byte array is hashed with `SHA-512` and rejected unless `sha512(decoded) === envelope.outputSha512`.
- **Automatic MDL Competition:** `compareSynthAgainstDeflate()` compares `decoderBytes + residualBytes` against `deflateSync(rawBytes, { level: 9 })`. A synthesized decoder enters CAS **only** when it strictly beats standard compression.

Unlike general-purpose codecs, `cas-synth/v1` exploits the same asymmetric economics noted by Leviathan: agent synthesis cost is paid **once** at CAS ingest or release time, while every downstream boot, browser load, and peer pull benefits from smaller transfer sizes and fast deterministic decode.

### 2.2 Hardware-Grounded Agent Control Plane (`agent-cap/v1`)

Rather than expecting coding agents to parse fragmented documentation or guess platform support, `awesome-os/infra` exposes one four-verb contract over CLI (`tools/aos-cap.mts`), stdio MCP (`tools/aos-cap-mcp.mts`), and committed JSON (`manifests/hw-matrix.json`):

1. **`probe()`** — reports host OS/arch/CPU count alongside honest hardware flags.
2. **`request(spec)`** — resolves a target against `DEPS.json` and measured hardware evidence into `hit`, `partial` (with explicit gap diagnostics), or `miss` (emitting a structured `craftBrief`).
3. **`test(ref, hwPool)`** — executes strict C11/TS verification on matching hardware runners and records evidence via `.github/workflows/hw-evidence.yml` (`dry_run: true` default).
4. **`consume(triplet)`** — fails closed unless the target is registered, verified, and matches the pinned `SemVer-Triplet`.

### 2.3 Reproducible Training Distribution (`training-payload/v1`)

`packages/llm-studio/training-payload.mts` and `training-worker.mts` connect `zer0q` CAS (`v11/files/<aa>/<sha512>`) to `agent-cap/v1` pools:

- Enforces strictly disjoint `trainSha512 !== valSha512` datasets, 128-hex `SHA-512` digests, mirror URL lists, and hard budgets (`maxWallSeconds`, `maxSteps`, `maxVramMb`).
- Coordinates heterogeneous workers via `SubstrateKvStore` atomic TTL leases (`train:<digest16>:s<seed>`), returning `LEASE_BUSY` to duplicate claimants.
- Promotes output `.b8p`/delta shards **only** when `evaluateTrainingReceipt()` confirms budget compliance and strict held-out metric improvement (`minDelta`).

---

## 3. Verified Empirical Results (2026-12-29–30)

All results below come from real local runs and GitHub Actions CI without mocked hardware claims.

| Component / Experiment | Commit | Environment | Measured Result |
| :--- | :--- | :--- | :--- |
| **`cas-synth/v1` vs `deflate` L9** (4,000-row formula CSV) | `6a3c510` | Node.js `v27` | **`> 100×` ratio vs raw**; strictly beats `deflate` L9; missing scope, `maxOutputBytes`, and tampered `SHA-512` all rejected (`4.9 ms`) |
| **Canterbury Corpus (`11` files, `2,816,188 B`)** | `research/canterbury-benchmark.mts` | Node.js `v27` | **`11/11` `SHA-512` verified**; `deflate-L9` `2.064 bpb` (`6.30 ms`), `zstd-L19` `1.468 bpb` (`4.21 ms`), `brotli-L11` **`1.395 bpb`** (`6.91 ms`), `cas-synth/v1` (stride search) `1.395 bpb` (`9.57 ms`, **`+2.66 ms`** gate+`SHA-512` overhead; `11/11` vs `deflate-L9` `-32.4%`, `11/11` vs `zstd-L19` `-4.95%`, **`0/11` beats `brotli-L11`**) |
| **`cas-synth/v1` structured wins (`3/3` `SHA-512` verified)** | `research/cas-synth-wins-benchmark.mts` | Node.js `v27` | **`ledger-50k-csv`**: `1.77 MB → 396 B` (`0.0018 bpb`, **`184.6×` smaller than `brotli-L11`**); **`telemetry-harmonic-int16`**: `262 KB → 431 B` (`0.0132 bpb`, **`18.5×` smaller than `zstd-L19`**); **`ci-events-20k-jsonl`**: `1.38 MB → 355 B` (`0.0021 bpb`, **`102.8×` smaller than `zstd-L19`**) |
| **`training-worker.mts` closed loop** (`SpinWaveMoE`) | `54d12b6` | `win11-x64-dev` | **`PROMOTED`**: `val_accuracy = 100% (4/4)`, `.b8p = 9,844 B`, `0.0099 s`; `LEASE_BUSY` enforced; earlier 6-sample run (`50%`) honestly **`REJECTED`** |
| **Zero-SDK CUDA PTX 7.0 SGD kernel** (`cuda_ptx_sgd_probe.c`) | `8740e32` | Windows 11 (`RTX 4060 Ti`) | **`isGpuTrainingVerified: true`** (`156 KB` strict C11, zero Python / zero `nvcc` / zero CUDA SDK); loss **`8.243469 → 0.000828`** in `16` steps (`cuResult: 0`) |
| **Live `qwen2.5:7b` J-space & `libllama.dll` C11 probe** | `ea56d0a` / `f1819a5` | Windows 11 (`llama-server.exe`) | **`isRealTransformerProbe: true`** (`3584`-dim, top-4 cum. var `0.9673`, eff. rank `1.65`); `20/20` + `4/4` `libllama`/`ggml-base` C API symbols (`153 KB`, `zeroPython: true`) |
| **Fail-closed CAS weight mirrors** (`cas-weight-mirror.mts`) | `67187ee` / `8740e32` | `win11-x64-dev` + CI | Ordered mirror failover on 404/length/`SHA-512` mismatch; real digest pinned for `qwen2.5:7b` (`4,683,073,952 B`), honest `null` for `moxin-org/Moxin-7B-LLM` |
| **`aos-wgpu` Phase 0–3a** (`webgpu.h` + WGSL → SPIR-V 1.0) | `f7db5df` (`cap-dawn`) | Windows 11 (`RTX 4060 Ti`) + Linux CI | **`isNativeGpuVerified: true`**, **`wgslCompiledInC11: true`** (`116 KB` core DLL, `22/228` funcs, `584 B` SPIR-V 1.0, `1024/1024` bit-for-bit on Vulkan `1.4.341`; CI `llvmpipe` hardware-gated to `false`; CI `52772680973` **`success`**) |
| **`UGDF` live CUDA / NVDEC / NVENC probe** | `34c5a45` / `f0c4fce` | Windows 11 **&** Linux/WSL2 (`RTX 4060 Ti`) | **`isHardwareCodec: true`** on **both OSes** (`cuCtxCreate_v2`, NVENC `13.1`, NVDEC H.264 + HEVC, zero FFmpeg, zero SDK headers); headless CI honestly reports `false` |
| **`awesome-os/agent-platform` full suite** | `8740e32` | `win11-x64-dev` + CI | Full suite green (`Holo-CI` `52719126042`, `CI` `52719125405`); `SpinWaveMoE` `95.8%` val (`10,934 B`, `9.32 µs/sample`) |
| **`awesome-os/infra` DAG + FS audit + Radar** | `ff6ef31` | GitHub Actions + local | **82 repos**, `237` edges, **`67/67` sealed ABIs**, `0` cycles, `0` islands, **`coupled=0`**, **`44/44` tests**; radar tracks `chromium-baseline`, `cap-analytics`, `stealify/node`, `gpu2exe` |
| **`awesome-os/Osmium` + `win-omarchy`** | `0b155ff` / `7907421` | CI + local | `Osmium` WebCodecs `0x4D534F46` frame loop (`8/8` pass); `win-omarchy` strict C11 `ivshmem_frame_ring` (`0x53485649`, 64B seqlock, CI green) |
| **`awesome-os/chromium-baseline` atomic `160.0.8187.0`** | `8306ff8` (`infra#26`) | GitHub Actions + Releases | `src/` (`515.22 MB`), **`144` public dep shards**, `clang` (`102 MB`) + `rust-toolchain`/Crubit (`412 MB`) live on GitHub Releases; `stage2-tu` (`mojo`) clearing final `gn gen` stubs (**`isNativeBrowserBuilt: false`**) |
| **`awesome-os/cap-chromium-content`** | `661be07` | 9-arch CI + Windows | All **9 `sectium_*` entrypoints** compiled (`146 KB` CPU shim), **`18/18` pass**, honest **`isNativeBrowser: false`** |

---

## 4. Honest Limitations & Open Frontiers

A credible systems paper separates verified foundations from unfinished work:

1. **Semantic Synthesis Beyond Stride Transforms & Silesia Corpus:** We now benchmark `cas-synth/v1` on the **official 11-file Canterbury Corpus** (`research/evidence/canterbury-cas-synth.json`). Simple fixed byte-stride `xor`/`delta` transforms never beat `brotli-L11` (`0/11`; `identity+brotli11` selected via MDL gate every time, adding only `2.66 ms` total for capability + `SHA-512` verification). Beating `brotli-L11` on real files requires autonomous synthesis of domain-specific decoders (e.g., columnar BIFF/Excel record models for `kennedy.xls`, 2D bitplane models for `ptt5`, or order-k context models), plus extending the benchmark to the `212 MB` Silesia Corpus.
2. **In-Process JS vs Hardened Sandbox:** `decodeWithCapability()` isolates pure JS decoders by convention (argument passing + token check); untrusted third-party decoders **must** use `decodeWasmZeroImport()` or an isolated OS/Worker sandbox with preemptive timeout termination.
3. **Display Kit Live Media & Native Browser:** `UGDF` proves live CUDA/NVDEC/NVENC capability on RTX 4060 Ti, `Osmium` (`0b155ff`) adds the WebCodecs frame-loop adapter, `win-omarchy` (`7907421`) adds the C11 `ivshmem` seqlock ring, and `chromium-baseline` now mirrors `src/` + `144` public deps + `clang`/Rust/Crubit on GitHub Releases (`infra#26`). However, a full end-to-end live NVENC→WebRTC→WebCodecs media benchmark and a linked Blink/V8 `//content:content` binary (`isNativeBrowser: true`) are still unfinished.
4. **Planetary-Scale Weight Storage & Multi-Node GPU Compute:** Single-GPU training (`isGpuTrainingVerified: true`, `8740e32`) and fail-closed multi-mirror CAS weight resolution (`cas-weight-mirror.mts`, `67187ee`) are now verified, but multi-region S3/R2/LAN weight mirrors and multi-node GPU scheduling beyond the single RTX 4060 Ti remain unbuilt.
5. **`aos-wgpu` Coverage Beyond Compute:** `aos-wgpu` Phase 0–3a (`f7db5df`) proves end-to-end WGSL → SPIR-V 1.0 → Vulkan compute on RTX 4060 Ti (`isNativeGpuVerified: true`), but only `22/228` `webgpu.h` functions and the core `@compute` WGSL subset are implemented; render pipelines, D3D12/Metal backends, and `UGDF` swap-in are next.

---

## 5. Conclusion

*Data Compression via Coding Agents* (`arXiv:2612.43157`) proves that synthesizing tiny artifact-specific programs can decisively beat fixed codecs in both size and decode speed. By pairing that insight with **capability tokens (`cas.decode`), empty-import `wasm32` sandboxing, fail-closed `SHA-512` integrity, MDL gating, `SemVer-Triplet` provenance, and hardware-grounded agent interfaces (`agent-cap/v1`)**, Awesome-OS turns an academic compression result into a safe, auditable systems primitive—while keeping the surrounding foundation small enough for a single engineer and their coding agents to understand end-to-end.

---

## References

1. Y. Leviathan, *"Data Compression via Coding Agents"*, Google Research, `arXiv:2612.43157`, December 2026.
2. Awesome-OS Org Control Plane & Live DAG: https://awesome-os.github.io/infra/
3. Awesome-OS Vector Logo Kit: https://awesome-os.github.io/assets/logos/
4. Awesome-OS UI Catalog (`<feega-studio>` PWA): https://awesome-os.github.io/user-interfaces/
