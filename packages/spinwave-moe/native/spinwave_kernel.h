#ifndef SPINWAVE_KERNEL_H
#define SPINWAVE_KERNEL_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/**
 * B8G Universal ABI Magic v3 ("BGV3" in little-endian: 0x33564742).
 * Shared across Sectium Cloud Control Plane, B8G_ARENA_V1, and SpinWave Bus.
 */
#define B8G_ABI_MAGIC_V3 0x33564742u
#define SPINWAVE_ABI_VERSION 1u
#define SPINWAVE_CACHE_LINE_BYTES 64u

#if defined(_WIN32) || defined(__CYGWIN__)
#  if defined(SPINWAVE_BUILD_DLL)
#    define SPINWAVE_API __declspec(dllexport)
#  else
#    define SPINWAVE_API
#  endif
#elif defined(__wasm__)
#  define SPINWAVE_API __attribute__((visibility("default")))
#elif defined(__GNUC__) || defined(__clang__)
#  define SPINWAVE_API __attribute__((visibility("default")))
#else
#  define SPINWAVE_API
#endif

/**
 * 64-byte cache-line-aligned Spin-Wave Magnonic Cell matching B8G_ARENA_V1.
 *
 * Layout (64 bytes total, 64-byte aligned):
 *   0..3   : re            (in-phase spin-wave amplitude, A * cos(phi))
 *   4..7   : im            (quadrature spin-wave amplitude, A * sin(phi))
 *   8..11  : gamma         (Gilbert damping coefficient, >= 0)
 *   12..15 : energy        (instantaneous magnon energy, re^2 + im^2)
 *   16..19 : epoch         (monotonic propagation / superposition epoch)
 *   20..23 : band_id       (frequency / magnonic band identifier)
 *   24..27 : abi_magic     (B8G_ABI_MAGIC_V3 = 0x33564742)
 *   28..31 : flags         (boundary / cell status flags)
 *   32..35 : velocity_re   (coupled phase momentum real component)
 *   36..39 : velocity_im   (coupled phase momentum imag component)
 *   40..43 : coupling_bias (local exchange stiffness bias)
 *   44..47 : phase_bias    (local phase bias)
 *   48..63 : reserved      (zero-initialized cache-line padding)
 */
typedef struct SpinWaveCell {
    _Alignas(64) float re;
    float im;
    float gamma;
    float energy;
    uint32_t epoch;
    uint32_t band_id;
    uint32_t abi_magic;
    uint32_t flags;
    float velocity_re;
    float velocity_im;
    float coupling_bias;
    float phase_bias;
    uint8_t reserved[16];
} SpinWaveCell;

#if defined(__STDC_VERSION__) && __STDC_VERSION__ >= 201112L
_Static_assert(sizeof(SpinWaveCell) == 64u,
               "SpinWaveCell must be exactly 64 bytes (1 cache line)");
_Static_assert(_Alignof(SpinWaveCell) == 64u,
               "SpinWaveCell must be 64-byte aligned for B8G_ARENA_V1");
#endif

/**
 * Returns B8G_ABI_MAGIC_V3 (0x33564742) for ABI handshake verification.
 */
SPINWAVE_API uint32_t spinwave_abi_magic(void);

/**
 * Initializes a SpinWaveCell with B8G_ABI_MAGIC_V3 and computed initial energy.
 */
SPINWAVE_API void spinwave_cell_init(SpinWaveCell *cell,
                                     float re,
                                     float im,
                                     float gamma,
                                     uint32_t band_id);

/**
 * Spin-wave Majority Gate MAJ(a, b, c) via coherent wave interference.
 * Maps binary {0, 1} -> {-1.0f, +1.0f}, superposes all three waves, and
 * returns 1 iff the resulting phase is constructive (> 0), else 0.
 */
SPINWAVE_API int spinwave_majority_gate(int a, int b, int c);

/**
 * Vectorized batch spin-wave superposition onto a contiguous array of cells:
 *   cells[i].re     += amp[i] * cos_p[i]
 *   cells[i].im     += amp[i] * sin_p[i]
 *   cells[i].energy  = cells[i].re^2 + cells[i].im^2
 *   cells[i].epoch  += 1
 */
SPINWAVE_API void spinwave_superpose_batch(SpinWaveCell *restrict cells,
                                           const float *restrict amp,
                                           const float *restrict cos_p,
                                           const float *restrict sin_p,
                                           size_t n);

/**
 * Advances a 1D damped magnonic chain by one time step using linearized
 * Landau-Lifshitz-Gilbert nearest-neighbor exchange coupling + Gilbert damping.
 * Zero dynamic allocation; safe in-place sliding-window update.
 */
SPINWAVE_API void spinwave_step_damped_chain(SpinWaveCell *restrict cells,
                                             size_t n,
                                             float coupling_k,
                                             float damping_dt);

/**
 * Fast phase-coherence MoE top-1 router using pure FMA dot-product:
 *   score[i] = q_re * exp_re[i] + q_im * exp_im[i]
 * Zero transcendental cos()/sin() calls on the hot path.
 * Uses SIMD branchless argmax on x86_64 (AVX2+FMA / SSE2) and portable C11 fallback.
 */
SPINWAVE_API void spinwave_route_experts(float q_re,
                                         float q_im,
                                         const float *restrict exp_re,
                                         const float *restrict exp_im,
                                         size_t num_experts,
                                         uint32_t *restrict top_idx,
                                         float *restrict top_score);

/**
 * Fast phase-coherence MoE top-K router (sorted descending by coherence score).
 * Returns the number of selected experts (min(k, num_experts)).
 */
SPINWAVE_API size_t spinwave_route_experts_topk(float q_re,
                                                float q_im,
                                                const float *restrict exp_re,
                                                const float *restrict exp_im,
                                                size_t num_experts,
                                                size_t k,
                                                uint32_t *restrict top_idx,
                                                float *restrict top_score);

#ifdef __cplusplus
}
#endif

#endif /* SPINWAVE_KERNEL_H */
