# NLnet NGI0 Commons Fund Proposal (2027 Edition) — Holo v11 CAS, `b8g-ghost` & Reproducible Atomic C/C++ Infrastructure

> **Status:** Active 2027 Submission Draft (`v2.0`, updated `2027-01-02`)  
> **Grant Lead / Research Coordinator:** Dr. Rudi Cilibrasi (`@cilibrar`, PhD University of Amsterdam / CWI — ~7 years in NL; co-author of *Clustering by Compression* with Prof. Paul M.B. Vitányi; creator of NCD & CompLearn)  
> **License:** Permissive Open Source (`BSD-3-Clause` / `MIT`, zero proprietary runtime dependencies, zero telemetry)  
> **Independent Audit Index:** https://github.com/awesome-os/agent-platform/blob/main/research/AUDIT-INDEX.md

---

## 1. Project Abstract

**Holo v11 CAS (`b8g-ghost`)** replaces duplicated, mutable software bundles with **content-addressed shared artifacts** pinned to exact cryptographic hashes (`SHA-512` / `SHA-256`) and **dual-layer semantic ABI identity** (`(ABI, fn_name, args) => IMPL`).

Instead of shipping hundreds of megabytes of duplicated C/C++ libraries (V8, BoringSSL, image codecs, Electron/Chromium runtimes) across every container, distro package, and desktop app, applications link against lightweight native stubs pinned to exact content hashes. On first load, missing artifacts hydrate atomically from a local Machine CAS or public static mirror (including GitHub Releases — zero S3/R2/proprietary cloud required), verify cryptographic integrity before execution, and share a single read-only page-cache mapping across all processes.

Paired with **atomic shard compilation** (`awesome-os/chromium-baseline` + `awesome-os/holo-compiler`), independent open-source maintainers and small Linux distributions (including **T2 SDE**) can rebuild massive C/C++ baselines (Chromium `160`, V8, Skia, Dawn, core leaf libraries) on **free/modest CI hardware** rather than costly dedicated build farms.

---

## 2. Problem & Public-Interest Impact

- **Binary & RAM Multiplication:** Traditional package managers and containers scale multiplicatively (`apps × runtime`). Ten Electron apps ship ten copies of the same runtime and codecs. Content-addressed atomic shards reduce this to additive cost (`runtime + Δapp`).
- **Centralization of Browser & Web-Engine Builds:** Rebuilding Chromium/V8 currently requires expensive enterprise build farms, locking independent European/open-source maintainers out of sovereign, telemetry-free baselines.
- **Unverified Trust Boundaries:** Most open-source ecosystems rely on mutable version tags rather than offline-replayable hashes, sanitized cross-arch hardware receipts, and machine-checked capability invariants.

---

## 3. Verified Public Open-Source Foundations (As of `2027-01-02`)

Every item below is **public, zero-404, and independently reproducible on free tooling**:

| Component | Public URL | Verified Evidence |
| :--- | :--- | :--- |
| **Independent Audit Index** | [`agent-platform/research/AUDIT-INDEX.md`](https://github.com/awesome-os/agent-platform/blob/main/research/AUDIT-INDEX.md) | Zero-404 index separating verified artifacts from honestly flagged open items. |
| **Universal OS/GPU ABI (`abi.h`) + Strict C11 Selftest** | [`agent-platform/research/abi/`](https://github.com/awesome-os/agent-platform/tree/main/research/abi) | **`4/4` multi-arch CI green** — run [`53305370830`](https://github.com/awesome-os/agent-platform/actions/runs/53305370830) (`linux-x64`, `linux-arm64`, `macos-arm64`, `windows-x64`), `35/35` checks under GCC `-Werror -fsanitize=address,undefined` & Clang `-Werror` + `SHA512SUMS.txt`. |
| **Multi-Arch Physical Hardware Receipts** | [`agent-platform/research/boot-receipts/`](https://github.com/awesome-os/agent-platform/tree/main/research/boot-receipts) | **`isBareMetalMultiArchVerified: true`** — sanitized `SHA-512` receipts for Windows `x64` (`bare-metal`, RTX 4060 Ti), WSL2 Linux `x64` (`wsl2`), and **Apple M4 `arm64`** (`Darwin 27.3.0`, independently verified by Dr. Rudi Cilibrasi, exact SHA-512 `e355d28f...994b`). |
| **Lean 4 Capability & Isolation Proofs** | [`agent-platform/research/proofs/`](https://github.com/awesome-os/agent-platform/tree/main/research/proofs) | Standalone zero-import Lean 4 proofs (`AwesomeOsInvariants.lean`): `meet` monotonicity, `W^X` exclusivity, `wedge` disjointness, conjugation rollback (`q*(qvq*)q = v`), plus `node:wasi` runner scripts. |
| **Shared Leaf Codec/Font Libraries (`cap-core-libs`)** | [`awesome-os/cap-core-libs`](https://github.com/awesome-os/cap-core-libs) | All 8 `use_system_*` Chromium leaf libraries (`expat 2.6.4`, `brotli 1.1.0`, `libwebp 1.5.0`, `libjpeg-turbo 3.1.0`, `libpng 1.6.45`, `freetype 2.13.3`, `harfbuzz 12.3.2`, `zlib-ng 2.2.4`) built with `clang`/`lld` into a **`2.91 MiB` zstd** archive + `SHA512SUMS.txt`. |
| **Atomic Chromium `160.0.8187.0` Content Shards** | [`awesome-os/chromium-baseline`](https://github.com/awesome-os/chromium-baseline) | Built on **free GitHub Actions + GitHub Releases** (zero R2/S3/LAN). **`9/12` shards cleared** in [`atomic-tu-45445dc8-160.0.8187.0`](https://github.com/awesome-os/chromium-baseline/releases/tag/atomic-tu-45445dc8-160.0.8187.0) (incl. `libblink_platform.so` `121.5 MiB` & full `libblink_core.so` `155.3 MiB`). `blink-modules`, `content-01`, `content-02` currently building in parallel. *Honesty flag: `isNativeBrowser: false` until `stage3-link` (`libsectium_content.so`).* |
| **Strict C11 Benchmark Harness** | [`awesome-os/b8g-benchmarks`](https://github.com/awesome-os/b8g-benchmarks) | Header-only ISO C11 harness, green CI on Linux (ASan/UBSan) + Windows, committed verification receipts. |
| **Reproducible Asset/CAD Pipeline** | [`awesome-os/lumi-factory`](https://github.com/awesome-os/lumi-factory) | Deterministic SVG/PNG/CAD pipeline with `SHA-512` `manifest.json` + Build123d/OCCT watertight 3D CAD exports. |
| **Agent Engineering Skills** | [`awesome-os/engineering-skills`](https://github.com/awesome-os/engineering-skills) | 6 `SKILL.md` skills with negative-tested validator CI (`5/5` pass). |
| **Compression & CAS Packing Research** | [`agent-platform/research/capability-packing-paper.md`](https://github.com/awesome-os/agent-platform/blob/main/research/capability-packing-paper.md) | Formal packing analysis, `cas-synth/v1`, Canterbury/Silesia corpus benchmarks — directly building on algorithmic compression & NCD principles. |

*Scope integrity note:* the stale `os/holo-microkernel-zig` reference was formally retired (`df17462`); the current bootable stack is Linux-based (`awesome-os/kernel-linux`, `awesome-os/bootloader`, `awesome-os/init`, `awesome-os/distro`, `awesome-os/t2linux`) paired with the verified `abi.h` contract.

---

## 4. Proposed Milestones (6 Months — Requested Budget: €35,000)

| Milestone | Deliverable | Verification Gate | Budget |
| :--- | :--- | :--- | :---: |
| **M1 — Hardened Holo v11 / `b8g-ghost` Loader & Ed25519 Verification** | Complete ELF64/PE64/Mach-O content-addressed loader with refcounted dispose lifecycle, `SHA-512` + `Ed25519` signature verification, and zero-copy symbol forwarding behind `abi.h`. | Multi-arch CI green (`linux-x64`, `linux-arm64`, `macos-arm64`, `windows-x64`) under `-Werror` & ASan/UBSan + physical ARM64/x64 receipts. | €9,000 |
| **M2 — Automated Atomic Hydration & Disjoint Bucket CAS** | Wire `hydrate-plan.mts` + `atomic-build-plan.json` (`70` disjoint `.o` buckets, `overlap=0`, `cycles=0`) into end-to-end incremental builds, eliminating redundant transitive recompilation (`5–10×` faster updates). | Reproducible incremental Chromium `160` → `161` delta build on free GitHub Actions + T2 SDE package recipe & disk/RAM deduplication benchmarks. | €10,000 |
| **M3 — Dual-Layer Semantic Hashing & NCD-Guided CAS Packing (`B8G_SEMANTIC_V1`)** | Canonical C11/C++ & TypeScript AST hashing separating `abi_hash` from `impl_hash`, paired with **Normalized Compression Distance (NCD)** similarity clustering (guided by Dr. Rudi Cilibrasi) to group maximally compressible shard packs. | Deterministic Canterbury/Silesia + real C/C++ object corpus benchmarks showing measurable byte reduction & zero false hot-swaps. | €9,000 |
| **M4 — Offline Replayable Verification Bundle & Public Audit Docs** | Publish pinned `fln-site-engine.wasm` (`SHA-512`) so anyone can replay `AwesomeOsInvariants.lean` offline via `node:wasi`, complete security threat model, and deliver public European open-source developer handbook. | 1-command offline replay verified by independent reviewer + signed GitHub Releases archive. | €7,000 |

---

## 5. Team & Grant Stewardship

- **Technical Lead & Project Founder:** Frank Lemanschik (`awesome-os` / `stealify`) — architecture, CI automation, atomic Chromium/CAS pipelines, and open-source release engineering.
- **Grant Coordinator & Compression Research Advisor:** Dr. Rudi Cilibrasi (`@cilibrar`) — PhD from **University of Amsterdam (UvA)**, former **CWI Amsterdam** researcher (~7 years in the Netherlands), co-author of *Clustering by Compression* (IEEE Trans. Information Theory, 2005) with **Prof. Paul M.B. Vitányi** (available for academic reference if requested), creator of **NCD** and **CompLearn**.
- **Public Verification & Review Trail:** Continuous open-source tracking in [`awesome-os/infra#26`](https://github.com/awesome-os/infra/issues/26) and [`AUDIT-INDEX.md`](https://github.com/awesome-os/agent-platform/blob/main/research/AUDIT-INDEX.md).

## 6. Licensing & Sustainability

All code, specifications, verification scripts, and build recipes are published under permissive open-source licenses (**BSD-3-Clause / MIT**) with zero proprietary runtime dependencies, zero telemetry, and full reproducibility on standard POSIX/Windows toolchains and free public CI.
