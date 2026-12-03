#include "spinwave_kernel.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>

#if defined(_WIN32)
#  define WIN32_LEAN_AND_MEAN
#  include <windows.h>
#else
#  include <time.h>
#endif

static int g_tests_passed = 0;
static int g_tests_failed = 0;

#define CHECK(cond, msg)                                                      \
    do {                                                                      \
        if (cond) {                                                           \
            ++g_tests_passed;                                                 \
        } else {                                                              \
            ++g_tests_failed;                                                 \
            fprintf(stderr, "FAIL [%s:%d]: %s\n", __FILE__, __LINE__, (msg)); \
        }                                                                     \
    } while (0)

static double now_seconds(void) {
#if defined(_WIN32)
    static LARGE_INTEGER freq;
    if (freq.QuadPart == 0) {
        QueryPerformanceFrequency(&freq);
    }
    LARGE_INTEGER counter;
    QueryPerformanceCounter(&counter);
    return (double)counter.QuadPart / (double)freq.QuadPart;
#else
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec + (double)ts.tv_nsec * 1e-9;
#endif
}

static int approx_eq(float a, float b, float eps) {
    return fabsf(a - b) <= eps;
}

static void test_abi_and_layout(void) {
    CHECK(spinwave_abi_magic() == B8G_ABI_MAGIC_V3, "ABI magic equals 0x33564742");
    CHECK(sizeof(SpinWaveCell) == 64u, "SpinWaveCell sizeof == 64");
    CHECK(_Alignof(SpinWaveCell) == 64u, "SpinWaveCell alignof == 64");

    SpinWaveCell cell;
    spinwave_cell_init(&cell, 3.0f, 4.0f, 0.05f, 7u);
    CHECK(((uintptr_t)&cell & 63u) == 0u, "Stack SpinWaveCell is 64-byte aligned");
    CHECK(cell.abi_magic == B8G_ABI_MAGIC_V3, "Initialized cell carries B8G_ABI_MAGIC_V3");
    CHECK(approx_eq(cell.energy, 25.0f, 1e-5f), "Initialized energy == re^2 + im^2");
    CHECK(cell.band_id == 7u && cell.epoch == 0u, "Initialized band_id and epoch");
}

static void test_majority_gate_truth_table(void) {
    static const int rows[8][4] = {
        {0, 0, 0, 0},
        {0, 0, 1, 0},
        {0, 1, 0, 0},
        {0, 1, 1, 1},
        {1, 0, 0, 0},
        {1, 0, 1, 1},
        {1, 1, 0, 1},
        {1, 1, 1, 1},
    };

    for (size_t r = 0u; r < 8u; ++r) {
        const int got = spinwave_majority_gate(rows[r][0], rows[r][1], rows[r][2]);
        CHECK(got == rows[r][3], "Majority gate truth-table row matches");
    }
}

static void test_superpose_interference(void) {
    SpinWaveCell cells[4];
    for (size_t i = 0u; i < 4u; ++i) {
        spinwave_cell_init(&cells[i], 1.0f, 0.0f, 0.01f, (uint32_t)i);
    }

    /* 0: constructive (+1, 0) -> (2, 0), E=4
     * 1: destructive  (-1, 0) -> (0, 0), E=0
     * 2: quadrature   (0, +1) -> (1, 1), E=2
     * 3: scaled       (0.5, -0.5) -> (1.5, -0.5), E=2.5
     */
    const float amp[4] = {1.0f, 1.0f, 1.0f, 0.70710678f};
    const float cos_p[4] = {1.0f, -1.0f, 0.0f, 0.70710678f};
    const float sin_p[4] = {0.0f, 0.0f, 1.0f, -0.70710678f};

    spinwave_superpose_batch(cells, amp, cos_p, sin_p, 4u);

    CHECK(approx_eq(cells[0].re, 2.0f, 1e-5f) && approx_eq(cells[0].im, 0.0f, 1e-5f) &&
              approx_eq(cells[0].energy, 4.0f, 1e-5f),
          "Constructive interference doubles amplitude and quadruples energy");
    CHECK(approx_eq(cells[1].re, 0.0f, 1e-5f) && approx_eq(cells[1].im, 0.0f, 1e-5f) &&
              approx_eq(cells[1].energy, 0.0f, 1e-5f),
          "Destructive interference cancels wave to zero energy");
    CHECK(approx_eq(cells[2].re, 1.0f, 1e-5f) && approx_eq(cells[2].im, 1.0f, 1e-5f) &&
              approx_eq(cells[2].energy, 2.0f, 1e-5f),
          "Quadrature superposition sums energy orthogonally");
    CHECK(approx_eq(cells[3].re, 1.5f, 1e-4f) && approx_eq(cells[3].im, -0.5f, 1e-4f) &&
              approx_eq(cells[3].energy, 2.5f, 1e-4f),
          "Scaled arbitrary-phase superposition");
    CHECK(cells[0].epoch == 1u && cells[3].epoch == 1u, "Superposition increments epoch");
}

static void test_damped_chain_stability(void) {
    enum { N = 64 };
    SpinWaveCell chain[N];
    for (size_t i = 0u; i < N; ++i) {
        spinwave_cell_init(&chain[i], 0.0f, 0.0f, 0.15f, 0u);
    }
    /* Inject localized magnon pulse in the middle of the chain */
    chain[N / 2].re = 2.0f;
    chain[N / 2].im = 0.0f;
    chain[N / 2].energy = 4.0f;

    float initial_energy = 4.0f;
    float prev_total_energy = initial_energy;
    int non_finite = 0;
    int monotonic_decay = 1;

    for (int step = 0; step < 500; ++step) {
        spinwave_step_damped_chain(chain, N, 0.25f, 0.05f);
        float total_energy = 0.0f;
        for (size_t i = 0u; i < N; ++i) {
            if (!isfinite(chain[i].re) || !isfinite(chain[i].im) || !isfinite(chain[i].energy)) {
                non_finite = 1;
            }
            total_energy += chain[i].energy;
        }
        if (total_energy > prev_total_energy + 1e-5f) {
            monotonic_decay = 0;
        }
        prev_total_energy = total_energy;
    }

    CHECK(!non_finite, "Damped chain remains finite across 500 steps");
    CHECK(monotonic_decay, "Damped chain total energy decays monotonically");
    CHECK(prev_total_energy < initial_energy * 0.05f, "Damped chain dissipates energy");
    CHECK(chain[N / 2 - 1].energy > 0.0f && chain[N / 2 + 1].energy > 0.0f,
          "Magnon pulse propagates symmetrically to nearest neighbors");
    CHECK(chain[0].epoch == 500u && chain[N - 1].epoch == 500u,
          "Damped chain increments epoch on all cells");
}

static void test_moe_routing_accuracy(void) {
    enum { NUM_EXPERTS = 64 };
    float exp_re[NUM_EXPERTS];
    float exp_im[NUM_EXPERTS];

    const double two_pi = 6.28318530717958647692;
    for (size_t i = 0u; i < NUM_EXPERTS; ++i) {
        const double theta = two_pi * (double)i / (double)NUM_EXPERTS;
        exp_re[i] = (float)cos(theta);
        exp_im[i] = (float)sin(theta);
    }

    /* Query aligned with expert 19 (slightly offset toward expert 20) */
    const double q_theta = two_pi * 19.2 / (double)NUM_EXPERTS;
    const float q_re = (float)cos(q_theta);
    const float q_im = (float)sin(q_theta);

    uint32_t top1_idx = 999u;
    float top1_score = -10.0f;
    spinwave_route_experts(q_re, q_im, exp_re, exp_im, NUM_EXPERTS, &top1_idx, &top1_score);

    CHECK(top1_idx == 19u, "MoE top-1 selects exact phase-aligned expert 19");
    CHECK(top1_score > 0.999f, "MoE top-1 coherence score is near 1.0");

    uint32_t top4_idx[4] = {0u, 0u, 0u, 0u};
    float top4_score[4] = {0.0f, 0.0f, 0.0f, 0.0f};
    const size_t got_k = spinwave_route_experts_topk(
        q_re, q_im, exp_re, exp_im, NUM_EXPERTS, 4u, top4_idx, top4_score);

    CHECK(got_k == 4u, "MoE top-4 returns 4 experts");
    CHECK(top4_idx[0] == 19u && top4_idx[1] == 20u && top4_idx[2] == 18u && top4_idx[3] == 21u,
          "MoE top-4 ordering matches phase proximity [19, 20, 18, 21]");
    CHECK(top4_score[0] > top4_score[1] && top4_score[1] > top4_score[2] &&
              top4_score[2] > top4_score[3],
          "MoE top-4 scores are strictly descending");

    /* Also test non-SIMD-multiple tail (67 experts, peak at tail index 66) */
    float tail_re[67];
    float tail_im[67];
    for (size_t i = 0u; i < 66u; ++i) {
        tail_re[i] = -1.0f;
        tail_im[i] = 0.0f;
    }
    tail_re[66] = 1.0f;
    tail_im[66] = 0.0f;
    spinwave_route_experts(1.0f, 0.0f, tail_re, tail_im, 67u, &top1_idx, &top1_score);
    CHECK(top1_idx == 66u && approx_eq(top1_score, 1.0f, 1e-6f),
          "MoE top-1 handles non-vector-multiple tail element accurately");
}

static void run_benchmarks(void) {
    printf("\n=== SpinWave Native C11 Magnonic Kernel Benchmarks ===\n");

    /* 1) 1,000,000 spinwave_superpose_batch intersection ops */
    {
        enum { BATCH = 1000, ITERS = 1000 }; /* 1,000,000 total cell ops */
        static SpinWaveCell cells[BATCH];
        static float amp[BATCH];
        static float cos_p[BATCH];
        static float sin_p[BATCH];

        for (size_t i = 0u; i < BATCH; ++i) {
            spinwave_cell_init(&cells[i], 0.1f, -0.1f, 0.02f, (uint32_t)(i & 7u));
            amp[i] = 0.001f * (float)(1u + (i & 15u));
            cos_p[i] = 0.8660254f;
            sin_p[i] = 0.5f;
        }

        /* Warmup */
        spinwave_superpose_batch(cells, amp, cos_p, sin_p, BATCH);

        const double t0 = now_seconds();
        for (int it = 0; it < ITERS; ++it) {
            spinwave_superpose_batch(cells, amp, cos_p, sin_p, BATCH);
        }
        const double dt = now_seconds() - t0;
        const double total_ops = (double)BATCH * (double)ITERS;
        const double ns_per_op = (dt * 1e9) / total_ops;
        const double mops = (total_ops / dt) / 1e6;

        volatile float sink = cells[BATCH - 1].energy;
        (void)sink;

        printf("1. Superpose Batch  (1,000,000 ops)         : %7.3f ms | %6.2f ns/op    | %8.2f M ops/sec\n",
               dt * 1e3, ns_per_op, mops);
    }

    /* 2) 100,000 64-expert spinwave_route_experts MoE routing calls */
    {
        enum { NUM_EXPERTS = 64, TOKENS = 100000 };
        float exp_re[NUM_EXPERTS];
        float exp_im[NUM_EXPERTS];
        const double two_pi = 6.28318530717958647692;

        for (size_t i = 0u; i < NUM_EXPERTS; ++i) {
            const double theta = two_pi * (double)i / (double)NUM_EXPERTS;
            exp_re[i] = (float)cos(theta);
            exp_im[i] = (float)sin(theta);
        }

        uint32_t idx_acc = 0u;
        float score_acc = 0.0f;

        /* Warmup */
        for (int w = 0; w < 1000; ++w) {
            uint32_t idx = 0u;
            float sc = 0.0f;
            spinwave_route_experts(0.7071f, 0.7071f, exp_re, exp_im, NUM_EXPERTS, &idx, &sc);
            idx_acc ^= idx;
            score_acc += sc;
        }

        const double t0 = now_seconds();
        for (int t = 0; t < TOKENS; ++t) {
            const float qr = exp_re[t & 63];
            const float qi = exp_im[t & 63];
            uint32_t idx = 0u;
            float sc = 0.0f;
            spinwave_route_experts(qr, qi, exp_re, exp_im, NUM_EXPERTS, &idx, &sc);
            idx_acc += idx;
            score_acc += sc;
        }
        const double dt = now_seconds() - t0;
        const double ns_per_tok = (dt * 1e9) / (double)TOKENS;
        const double mtok = ((double)TOKENS / dt) / 1e6;

        volatile uint32_t sink_i = idx_acc;
        volatile float sink_f = score_acc;
        (void)sink_i;
        (void)sink_f;

        printf("2. MoE 64-Expert    (100,000 tokens)        : %7.3f ms | %6.2f ns/token | %8.2f M tokens/sec\n",
               dt * 1e3, ns_per_tok, mtok);
    }

    /* 3) 10,000 256-cell damped magnonic chain steps */
    {
        enum { CHAIN_N = 256, STEPS = 10000 };
        static SpinWaveCell chain[CHAIN_N];
        for (size_t i = 0u; i < CHAIN_N; ++i) {
            spinwave_cell_init(&chain[i], (i == 128u) ? 1.0f : 0.0f, 0.0f, 0.05f, 0u);
        }

        /* Warmup */
        for (int w = 0; w < 100; ++w) {
            spinwave_step_damped_chain(chain, CHAIN_N, 0.2f, 0.05f);
        }

        const double t0 = now_seconds();
        for (int s = 0; s < STEPS; ++s) {
            spinwave_step_damped_chain(chain, CHAIN_N, 0.2f, 0.05f);
        }
        const double dt = now_seconds() - t0;
        const double us_per_step = (dt * 1e6) / (double)STEPS;

        volatile float sink = chain[128].energy;
        (void)sink;

        printf("3. Damped Chain 256 (10,000 steps)          : %7.3f ms | %6.3f us/step\n",
               dt * 1e3, us_per_step);
    }
}

int main(void) {
    test_abi_and_layout();
    test_majority_gate_truth_table();
    test_superpose_interference();
    test_damped_chain_stability();
    test_moe_routing_accuracy();

    printf("SpinWave C11 Kernel Tests: %d passed, %d failed (total %d)\n",
           g_tests_passed, g_tests_failed, g_tests_passed + g_tests_failed);

    if (g_tests_failed != 0) {
        return 1;
    }

    run_benchmarks();
    return 0;
}
