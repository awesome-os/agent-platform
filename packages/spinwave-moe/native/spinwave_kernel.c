#include "spinwave_kernel.h"

#include <float.h>

#if defined(__x86_64__) || defined(_M_X64) || defined(__i386__) || defined(_M_IX86)
#  if defined(__AVX2__) && defined(__FMA__)
#    include <immintrin.h>
#  elif defined(__SSE2__)
#    include <emmintrin.h>
#  endif
#endif

SPINWAVE_API uint32_t spinwave_abi_magic(void) {
    return B8G_ABI_MAGIC_V3;
}

SPINWAVE_API void spinwave_cell_init(SpinWaveCell *cell,
                                     float re,
                                     float im,
                                     float gamma,
                                     uint32_t band_id) {
    if (!cell) {
        return;
    }
    cell->re = re;
    cell->im = im;
    cell->gamma = gamma < 0.0f ? 0.0f : gamma;
    cell->energy = re * re + im * im;
    cell->epoch = 0u;
    cell->band_id = band_id;
    cell->abi_magic = B8G_ABI_MAGIC_V3;
    cell->flags = 0u;
    cell->velocity_re = 0.0f;
    cell->velocity_im = 0.0f;
    cell->coupling_bias = 0.0f;
    cell->phase_bias = 0.0f;
    for (size_t i = 0; i < sizeof(cell->reserved); ++i) {
        cell->reserved[i] = 0u;
    }
}

SPINWAVE_API int spinwave_majority_gate(int a, int b, int c) {
    const float wa = (a != 0) ? 1.0f : -1.0f;
    const float wb = (b != 0) ? 1.0f : -1.0f;
    const float wc = (c != 0) ? 1.0f : -1.0f;
    return (wa + wb + wc) > 0.0f ? 1 : 0;
}

SPINWAVE_API void spinwave_superpose_batch(SpinWaveCell *restrict cells,
                                           const float *restrict amp,
                                           const float *restrict cos_p,
                                           const float *restrict sin_p,
                                           size_t n) {
    if (!cells || !amp || !cos_p || !sin_p || n == 0u) {
        return;
    }

    size_t i = 0u;

    /* 4-way unrolled loop to hide FMA latency across 64-byte cell strides. */
    for (; i + 4u <= n; i += 4u) {
        const float a0 = amp[i + 0u];
        const float a1 = amp[i + 1u];
        const float a2 = amp[i + 2u];
        const float a3 = amp[i + 3u];

        const float re0 = cells[i + 0u].re + a0 * cos_p[i + 0u];
        const float im0 = cells[i + 0u].im + a0 * sin_p[i + 0u];
        const float re1 = cells[i + 1u].re + a1 * cos_p[i + 1u];
        const float im1 = cells[i + 1u].im + a1 * sin_p[i + 1u];
        const float re2 = cells[i + 2u].re + a2 * cos_p[i + 2u];
        const float im2 = cells[i + 2u].im + a2 * sin_p[i + 2u];
        const float re3 = cells[i + 3u].re + a3 * cos_p[i + 3u];
        const float im3 = cells[i + 3u].im + a3 * sin_p[i + 3u];

        cells[i + 0u].re = re0;
        cells[i + 0u].im = im0;
        cells[i + 0u].energy = re0 * re0 + im0 * im0;
        cells[i + 0u].epoch += 1u;

        cells[i + 1u].re = re1;
        cells[i + 1u].im = im1;
        cells[i + 1u].energy = re1 * re1 + im1 * im1;
        cells[i + 1u].epoch += 1u;

        cells[i + 2u].re = re2;
        cells[i + 2u].im = im2;
        cells[i + 2u].energy = re2 * re2 + im2 * im2;
        cells[i + 2u].epoch += 1u;

        cells[i + 3u].re = re3;
        cells[i + 3u].im = im3;
        cells[i + 3u].energy = re3 * re3 + im3 * im3;
        cells[i + 3u].epoch += 1u;
    }

    for (; i < n; ++i) {
        const float a = amp[i];
        const float re = cells[i].re + a * cos_p[i];
        const float im = cells[i].im + a * sin_p[i];
        cells[i].re = re;
        cells[i].im = im;
        cells[i].energy = re * re + im * im;
        cells[i].epoch += 1u;
    }
}

SPINWAVE_API void spinwave_step_damped_chain(SpinWaveCell *restrict cells,
                                             size_t n,
                                             float coupling_k,
                                             float damping_dt) {
    if (!cells || n == 0u) {
        return;
    }

    if (n == 1u) {
        float damp = 1.0f - (cells[0].gamma * damping_dt);
        if (damp < 0.0f) {
            damp = 0.0f;
        } else if (damp > 1.0f) {
            damp = 1.0f;
        }
        const float re = cells[0].re * damp;
        const float im = cells[0].im * damp;
        cells[0].re = re;
        cells[0].im = im;
        cells[0].energy = re * re + im * im;
        cells[0].epoch += 1u;
        return;
    }

    const float dt_k = coupling_k * damping_dt;

    /* Reflecting (Neumann) left boundary: prev == cur at i = 0 */
    float prev_re = cells[0].re;
    float prev_im = cells[0].im;

    for (size_t i = 0u; i < n; ++i) {
        const float cur_re = cells[i].re;
        const float cur_im = cells[i].im;

        /* Reflecting (Neumann) right boundary: next == cur at i = n - 1 */
        const float next_re = (i + 1u < n) ? cells[i + 1u].re : cur_re;
        const float next_im = (i + 1u < n) ? cells[i + 1u].im : cur_im;

        /* 1D discrete Laplacian: psi[i-1] + psi[i+1] - 2*psi[i] */
        const float lap_re = (prev_re + next_re) - 2.0f * cur_re;
        const float lap_im = (prev_im + next_im) - 2.0f * cur_im;

        const float gamma = cells[i].gamma;
        float damp = 1.0f - (gamma * damping_dt);
        if (damp < 0.0f) {
            damp = 0.0f;
        } else if (damp > 1.0f) {
            damp = 1.0f;
        }

        /* Linearized LLG exchange + Gilbert dissipative diffusion + damping */
        const float new_re = (cur_re + dt_k * (lap_im + gamma * lap_re)) * damp;
        const float new_im = (cur_im + dt_k * (-lap_re + gamma * lap_im)) * damp;

        cells[i].velocity_re = new_re - cur_re;
        cells[i].velocity_im = new_im - cur_im;
        cells[i].re = new_re;
        cells[i].im = new_im;
        cells[i].energy = new_re * new_re + new_im * new_im;
        cells[i].epoch += 1u;

        prev_re = cur_re;
        prev_im = cur_im;
    }
}

SPINWAVE_API void spinwave_route_experts(float q_re,
                                         float q_im,
                                         const float *restrict exp_re,
                                         const float *restrict exp_im,
                                         size_t num_experts,
                                         uint32_t *restrict top_idx,
                                         float *restrict top_score) {
    if (!exp_re || !exp_im || num_experts == 0u) {
        if (top_idx) {
            *top_idx = 0u;
        }
        if (top_score) {
            *top_score = 0.0f;
        }
        return;
    }

    uint32_t best_i = 0u;
    float best_s = -FLT_MAX;
    size_t i = 0u;

#if defined(__AVX2__) && defined(__FMA__)
    if (num_experts >= 8u) {
        const __m256 vq_re = _mm256_set1_ps(q_re);
        const __m256 vq_im = _mm256_set1_ps(q_im);
        const __m256i vstep = _mm256_set1_epi32(8);

        __m256i vidx = _mm256_setr_epi32(0, 1, 2, 3, 4, 5, 6, 7);
        __m256 vbest_s = _mm256_set1_ps(-FLT_MAX);
        __m256i vbest_i = _mm256_setzero_si256();

        for (; i + 8u <= num_experts; i += 8u) {
            const __m256 ere = _mm256_loadu_ps(exp_re + i);
            const __m256 eim = _mm256_loadu_ps(exp_im + i);
            const __m256 score = _mm256_fmadd_ps(vq_re, ere, _mm256_mul_ps(vq_im, eim));
            const __m256 mask = _mm256_cmp_ps(score, vbest_s, _CMP_GT_OQ);
            vbest_s = _mm256_blendv_ps(vbest_s, score, mask);
            vbest_i = _mm256_blendv_epi8(vbest_i, vidx, _mm256_castps_si256(mask));
            vidx = _mm256_add_epi32(vidx, vstep);
        }

        float lane_s[8];
        uint32_t lane_i[8];
        _mm256_storeu_ps(lane_s, vbest_s);
        _mm256_storeu_si256((__m256i *)lane_i, vbest_i);

        for (size_t l = 0u; l < 8u; ++l) {
            if (lane_s[l] > best_s || (lane_s[l] == best_s && lane_i[l] < best_i)) {
                best_s = lane_s[l];
                best_i = lane_i[l];
            }
        }
    }
#elif defined(__SSE2__)
    if (num_experts >= 4u) {
        const __m128 vq_re = _mm_set1_ps(q_re);
        const __m128 vq_im = _mm_set1_ps(q_im);
        const __m128i vstep = _mm_set1_epi32(4);

        __m128i vidx = _mm_setr_epi32(0, 1, 2, 3);
        __m128 vbest_s = _mm_set1_ps(-FLT_MAX);
        __m128i vbest_i = _mm_setzero_si128();

        for (; i + 4u <= num_experts; i += 4u) {
            const __m128 ere = _mm_loadu_ps(exp_re + i);
            const __m128 eim = _mm_loadu_ps(exp_im + i);
            const __m128 score = _mm_add_ps(_mm_mul_ps(vq_re, ere), _mm_mul_ps(vq_im, eim));
            const __m128 mask = _mm_cmpgt_ps(score, vbest_s);
            const __m128i imask = _mm_castps_si128(mask);

            vbest_s = _mm_or_ps(_mm_and_ps(mask, score), _mm_andnot_ps(mask, vbest_s));
            vbest_i = _mm_or_si128(_mm_and_si128(imask, vidx), _mm_andnot_si128(imask, vbest_i));
            vidx = _mm_add_epi32(vidx, vstep);
        }

        float lane_s[4];
        uint32_t lane_i[4];
        _mm_storeu_ps(lane_s, vbest_s);
        _mm_storeu_si128((__m128i *)lane_i, vbest_i);

        for (size_t l = 0u; l < 4u; ++l) {
            if (lane_s[l] > best_s || (lane_s[l] == best_s && lane_i[l] < best_i)) {
                best_s = lane_s[l];
                best_i = lane_i[l];
            }
        }
    }
#endif

    for (; i < num_experts; ++i) {
        const float score = q_re * exp_re[i] + q_im * exp_im[i];
        if (score > best_s) {
            best_s = score;
            best_i = (uint32_t)i;
        }
    }

    if (top_idx) {
        *top_idx = best_i;
    }
    if (top_score) {
        *top_score = best_s;
    }
}

SPINWAVE_API size_t spinwave_route_experts_topk(float q_re,
                                                float q_im,
                                                const float *restrict exp_re,
                                                const float *restrict exp_im,
                                                size_t num_experts,
                                                size_t k,
                                                uint32_t *restrict top_idx,
                                                float *restrict top_score) {
    if (!exp_re || !exp_im || !top_idx || !top_score || num_experts == 0u || k == 0u) {
        return 0u;
    }

    const size_t out_k = k < num_experts ? k : num_experts;
    if (out_k == 1u) {
        spinwave_route_experts(q_re, q_im, exp_re, exp_im, num_experts, top_idx, top_score);
        return 1u;
    }

    for (size_t j = 0u; j < out_k; ++j) {
        top_score[j] = -FLT_MAX;
        top_idx[j] = 0u;
    }

    for (size_t i = 0u; i < num_experts; ++i) {
        const float score = q_re * exp_re[i] + q_im * exp_im[i];
        if (score <= top_score[out_k - 1u]) {
            continue;
        }

        size_t pos = out_k - 1u;
        while (pos > 0u && score > top_score[pos - 1u]) {
            top_score[pos] = top_score[pos - 1u];
            top_idx[pos] = top_idx[pos - 1u];
            --pos;
        }
        top_score[pos] = score;
        top_idx[pos] = (uint32_t)i;
    }

    return out_k;
}
