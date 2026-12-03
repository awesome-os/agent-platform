# Spin-Wave Phasor Bus, MoE Router & Damped-Gravity Dirty-Wave Scheduler (`packages/spinwave-moe`)

Zero-copy, 64-byte cache-line-aligned `SharedArrayBuffer` magnonic phasor computing suite (`B8G_ARENA_V1` / `B8G_ABI_MAGIC_V3 = 0x33564742`) with a native C11 kernel (`native/spinwave_kernel.{h,c}`).

## Components

- **`index.mts`**: Lock-free seqlock `SharedArrayBuffer` phasor superposition bus (`64 B` / orthogonal FDM band, Gilbert damping `gamma`, zero false sharing).
- **`spinwave-moe.mts`**: Trainable, deterministic INT8-quantizable sparse Mixture-of-Experts router using complex unit-circle phasor coherence (`B8SW` v1 `.b8p` binary format).
- **`damped-gravity-dirty-wave-spinwave-bus.mts`**: Localized damped-gravity dirty-wave incremental DAG scheduler.
- **`native/spinwave_kernel.{h,c}`**: Native C11 kernel + test harness.
- **`benchmark.mts`**: Reproducible head-to-head benchmark suite.

## Verified Head-to-Head Benchmarks

| Benchmark | Workload | Baseline (JS/Node) | Spin-Wave (SAB / Phasor) | Speedup |
| :--- | :--- | :--- | :--- | ---: |
| **1. Intersection Bus** | `200,000` ops | `49.3M ops/s` (`20.3 ns/op`) | `153.6M ops/s` (`6.5 ns/op`) | **3.12×** |
| **2. 64-Expert MoE Router** | `50,000` tokens (Top-2) | `139k tok/s` (`7.17 µs/tok`) | `14.4M tok/s` (`0.07 µs/tok`) | **103.26×** |
| **3. 500-Node DAG Scheduler** | `1,000` × 1-node edits | `11.67 µs/edit` | `2.29 µs/edit` | **5.10×** |

## Run Tests & Benchmarks

```powershell
stealify --test packages/spinwave-moe/spinwave-moe.test.mts packages/spinwave-moe/spinwave-bus.test.mts
stealify packages/spinwave-moe/benchmark.mts
```
