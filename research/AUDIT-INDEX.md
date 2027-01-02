# Awesome-OS Independent Audit Index

> Single honest, zero-404 index for external reviewers. Every item below is explicitly tagged **Verified & Live**, **In Progress**, or **Not Yet Shipped**.

![4-Axis Awesome-OS Systems Lattice (Lean 4-Verified)](./assets/awesome-os-4axis-lattice.svg)

---

## 1. Formal Proofs & Offline Verification Sources (In This Folder)

| File | Role |
| :--- | :--- |
| [`proofs/AwesomeOsInvariants.lean`](./proofs/AwesomeOsInvariants.lean) | Standalone, zero-import Lean 4 proofs: capability `meet` monotonicity, `W^X` exclusivity, `wedge` disjointness, and group conjugation rollback (`q*(qvq*)q = v`). |
| [`proofs/verify-wasi.mjs`](./proofs/verify-wasi.mjs) | Offline `node:wasi` verifier runner targeting `fln-site-engine.wasm` (`franken_lean`). Note: the compiled `.wasm` binary is not bundled in this repo — supply a local `fln-site-engine.wasm` or run `lean` directly on `AwesomeOsInvariants.lean`. |
| [`proofs/stealify-prove.mjs`](./proofs/stealify-prove.mjs) | Generates `StealifyObligations.lean` from `abi.h` + StealifyLang `wedge`/`meet`/`B8G016` specs and invokes `verify-wasi.mjs`. |
| [`abi/abi.h`](./abi/abi.h) · [`abi/abi_selftest.c`](./abi/abi_selftest.c) · [`abi/SHA512SUMS.txt`](./abi/SHA512SUMS.txt) | Verbatim Universal OS/GPU ABI header (`v1.0`, 64 B SQ / 32 B CQ / 192 B ring header) + strict ISO C11 selftest (`35/35` checks pass). **Multi-arch CI `4/4` green** on run [`53305370830`](https://github.com/awesome-os/agent-platform/actions/runs/53305370830) (`linux-x64`, `linux-arm64`, `macos-arm64`, `windows-x64`). |
| [`boot-receipts/emit-boot-receipt.mts`](./boot-receipts/emit-boot-receipt.mts) · [`windows-x64`](./boot-receipts/windows-x64/boot-receipt.json) · [`wsl2-linux-x64`](./boot-receipts/wsl2-linux-x64/boot-receipt.json) · [`macos-arm64-apple-m4`](./boot-receipts/macos-arm64-apple-m4/boot-receipt.json) | Zero-dep, sanitized boot/environment receipt collector + real `SHA-512`-verified receipts: **Windows `x64`** (`bare-metal`, RTX 4060 Ti), **WSL2 Linux `x64`** (`wsl2`), and **Apple M4 `arm64`** (`darwin`, independently run by Rudi Cilibrasi `@cilibrar`, `abi_selftest` `35/35` pass on `aarch64`, exact SHA-512 match). **`isBareMetalMultiArchVerified: true`.** |

---

## 2. Live Public Repos & Standalone Builds (Zero External CAS Required)

| Status | Repository / Artifact | What It Proves |
| :--- | :--- | :--- |
| ✅ Live & CI green | [`awesome-os/b8g-benchmarks`](https://github.com/awesome-os/b8g-benchmarks) | Strict ISO C11 header-only harness, CI green on `ubuntu-latest` (ASan/UBSan) + `windows-latest`, committed verification receipt. |
| ✅ Live & CI green | [`awesome-os/cap-core-libs`](https://github.com/awesome-os/cap-core-libs) | Builds 8 shared C/C++ leaf libs (`core-libs-latest`, `2.91 MiB` zstd) with `clang`/`lld` + `SHA512SUMS.txt`. |
| ✅ Live & CI green | [`awesome-os/engineering-skills`](https://github.com/awesome-os/engineering-skills) | 6 `SKILL.md` engineering skills with negative-tested validator CI (`5/5` pass). |
| ✅ Live & CI green | [`awesome-os/lumi-factory`](https://github.com/awesome-os/lumi-factory) | Deterministic SVG/PNG/CAD generator with `SHA-512` `manifest.json` and Pages deployment. |
| ✅ Public source | [`awesome-os/sectium-jvm`](https://github.com/awesome-os/sectium-jvm) · [`awesome-os/sectium-es`](https://github.com/awesome-os/sectium-es) | Tiny zero-JDK / zero-V8 C11 engines (~75 KB / <100 KB), standalone `zig cc` builds. |
| ✅ Public OS layout | [`awesome-os/awesome-os`](https://github.com/awesome-os/awesome-os) (`os/`) | Public `os/bootloader`, `os/bootstrap`, `os/kernel`, `os/os-release.manifest.json`, `os/projectors`, `os/rootfs`. |
| 🟡 In Progress (`9/12`) | [`awesome-os/chromium-baseline`](https://github.com/awesome-os/chromium-baseline) | Atomic Chromium `160.0.8187.0` TU shards built on free GitHub Actions; `9/12` shards cleared in [`atomic-tu-45445dc8-160.0.8187.0`](https://github.com/awesome-os/chromium-baseline/releases/tag/atomic-tu-45445dc8-160.0.8187.0) with per-shard `.sha512` assets. `blink-modules` (`10/12`) currently building. `isNativeBrowser: false` until `stage3-link` (`libsectium_content.so`). |

---

## 3. Explicitly Not Yet Shipped (Honest Gaps)

| Claim / Request | Status | Notes |
| :--- | :--- | :--- |
| `os/holo-microkernel-zig` (`14 KB` Zig microkernel) | 🗄️ Retired (Option A) | Explicitly retired per audit alignment — zero references remain in `awesome-os` org code. Actual boot stack is Linux-based (`awesome-os/kernel-linux`, `awesome-os/bootloader`, `awesome-os/init`, `awesome-os/distro`, `awesome-os/t2linux`) + verified `abi.h` contract (`4/4` multi-arch CI green). |
| Physical multi-arch receipts (≥ 2 arches) | ✅ Verified (`x86_64` + `arm64`) | **Windows `x64` (`bare-metal`, RTX 4060 Ti)** + **Apple M4 Mac mini `arm64` (`Darwin 27.3.0`, independently verified by Rudi Cilibrasi `@cilibrar`, exact SHA-512 `e355d28f...994b`)** in [`boot-receipts/`](./boot-receipts/README.md). Note: raw Darwin receipt kept verbatim (`environment: "unknown"` due to missing macOS branch in collector v1) so its SHA-512 matches verbatim. **`isBareMetalMultiArchVerified: true`.** |
| Bundled offline `fln-site-engine.wasm` replay artifact in GitHub Releases | 🟡 Pending | `AwesomeOsInvariants.lean` + runner scripts are published above; attaching a pinned SHA-512 `.wasm` release artifact is a follow-up. |
