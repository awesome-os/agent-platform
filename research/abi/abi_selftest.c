/*
 * abi_selftest.c — Standalone strict ISO C11 contract self-test for abi.h
 *
 * Compile:
 *   clang -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror -fsanitize=address,undefined abi_selftest.c -o abi_selftest
 *   gcc   -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror -fsanitize=address,undefined abi_selftest.c -o abi_selftest
 */

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "abi.h"

/* ============================================================================
 * Compile-Time Structural Contract Assertions
 * ============================================================================ */

ABI_STATIC_ASSERT(ABI_VERSION_CURRENT == ((1u << 16) | 0u), "ABI_VERSION_CURRENT mismatch");
ABI_STATIC_ASSERT(sizeof(AbiHandle) == 4u, "AbiHandle must be 32-bit");
ABI_STATIC_ASSERT(sizeof(AbiSlabId) == 4u, "AbiSlabId must be 32-bit");
ABI_STATIC_ASSERT(sizeof(AbiModuleId) == 2u, "AbiModuleId must be 16-bit");
ABI_STATIC_ASSERT(sizeof(AbiStatus) == 4u, "AbiStatus must be 32-bit");

ABI_STATIC_ASSERT(sizeof(AbiSlabSlice) == 16u, "AbiSlabSlice must be 16 bytes");
ABI_STATIC_ASSERT(_Alignof(AbiSlabSlice) == 4u, "AbiSlabSlice alignment must be 4");
ABI_STATIC_ASSERT(sizeof(AbiRect) == 16u, "AbiRect must be 16 bytes");
ABI_STATIC_ASSERT(_Alignof(AbiRect) == 4u, "AbiRect alignment must be 4");

ABI_STATIC_ASSERT(sizeof(AbiSqEntry) == 64u, "AbiSqEntry must be 64 bytes");
ABI_STATIC_ASSERT(_Alignof(AbiSqEntry) == 64u, "AbiSqEntry alignment must be 64");
ABI_STATIC_ASSERT(sizeof(AbiCqEntry) == 32u, "AbiCqEntry must be 32 bytes");
ABI_STATIC_ASSERT(_Alignof(AbiCqEntry) == 32u, "AbiCqEntry alignment must be 32");
ABI_STATIC_ASSERT(sizeof(AbiRingHeader) == 192u, "AbiRingHeader must be 192 bytes");
ABI_STATIC_ASSERT(_Alignof(AbiRingHeader) == 64u, "AbiRingHeader alignment must be 64");

/* Cache-line separation inside AbiRingHeader */
ABI_STATIC_ASSERT(offsetof(AbiRingHeader, version) == 0u, "version at cache line 0");
ABI_STATIC_ASSERT(offsetof(AbiRingHeader, sq_tail) == 64u, "sq_tail at cache line 1");
ABI_STATIC_ASSERT(offsetof(AbiRingHeader, cq_tail) == 128u, "cq_tail at cache line 2");

/* ============================================================================
 * Helpers & Architecture Tag
 * ============================================================================ */

static const char *detect_arch(void) {
#if defined(__x86_64__) || defined(_M_X64)
    return "x86_64";
#elif defined(__aarch64__) || defined(_M_ARM64)
    return "aarch64";
#elif defined(__riscv) && (__riscv_xlen == 64)
    return "riscv64";
#elif defined(__i386__) || defined(_M_IX86)
    return "x86";
#elif defined(__arm__) || defined(_M_ARM)
    return "arm";
#else
    return "unknown";
#endif
}

static uint32_t g_checks = 0u;
static uint32_t g_failures = 0u;

static void check(int cond, const char *name) {
    g_checks++;
    if (!cond) {
        g_failures++;
        (void)fprintf(stderr, "FAIL: %s\n", name);
    }
}

/* Monotonic capability meet (greatest lower bound under bitwise subset order) */
static uint64_t cap_meet(uint64_t cap_a, uint64_t cap_b) {
    return cap_a & cap_b;
}

/* W^X exclusivity invariant for memory protection flags */
enum {
    MEM_FLAG_R = 1u << 0,
    MEM_FLAG_W = 1u << 1,
    MEM_FLAG_X = 1u << 2
};

static int wx_exclusive(uint32_t flags) {
    return (flags & (MEM_FLAG_W | MEM_FLAG_X)) != (MEM_FLAG_W | MEM_FLAG_X);
}

/* ============================================================================
 * Contract Test Suites
 * ============================================================================ */

static void test_version_and_modules(void) {
    static const uint16_t mod_ids[] = {
        ABI_MOD_KERNEL,
        ABI_MOD_FS,
        ABI_MOD_NET,
        ABI_MOD_PROC,
        ABI_MOD_DISPLAY,
        ABI_MOD_GPU_CUDA,
        ABI_MOD_GPU_ROCM,
        ABI_MOD_GPU_METAL,
        ABI_MOD_GPU_DAWN,
        ABI_MOD_BOOT_GOP,
        ABI_MOD_PDF,
        ABI_MOD_PRINT,
        ABI_MOD_EXT
    };
    const size_t n = sizeof(mod_ids) / sizeof(mod_ids[0]);
    size_t i, j;
    int all_unique = 1;
    int all_nonzero = 1;

    check(ABI_VERSION_CURRENT == ABI_MAKE_VERSION(ABI_VERSION_MAJOR, ABI_VERSION_MINOR),
          "ABI_VERSION_CURRENT matches ABI_MAKE_VERSION");
    check((ABI_VERSION_CURRENT >> 16) == ABI_VERSION_MAJOR,
          "ABI_VERSION_CURRENT major field");
    check((ABI_VERSION_CURRENT & 0xFFFFu) == ABI_VERSION_MINOR,
          "ABI_VERSION_CURRENT minor field");
    check(ABI_MAX_FN_ARGS == 8u, "ABI_MAX_FN_ARGS == 8");
    check(strcmp(ABI_MODULE_ENTRY_SYMBOL, "abi_module_entry") == 0,
          "ABI_MODULE_ENTRY_SYMBOL matches abi_module_entry");

    for (i = 0u; i < n; i++) {
        if (mod_ids[i] == 0u) {
            all_nonzero = 0;
        }
        for (j = i + 1u; j < n; j++) {
            if (mod_ids[i] == mod_ids[j]) {
                all_unique = 0;
            }
        }
    }
    check(all_nonzero, "all ABI_MOD_* IDs are nonzero");
    check(all_unique, "all ABI_MOD_* IDs are distinct");
}

static void test_error_codes(void) {
    static const AbiStatus errs[] = {
        ABI_ERR_UNKNOWN,
        ABI_ERR_INVALID_ARG,
        ABI_ERR_BAD_HANDLE,
        ABI_ERR_NOT_FOUND,
        ABI_ERR_ACCESS,
        ABI_ERR_AGAIN,
        ABI_ERR_BUSY,
        ABI_ERR_UNSUPPORTED,
        ABI_ERR_OVERFLOW,
        ABI_ERR_CANCELED,
        ABI_ERR_CLOSED,
        ABI_ERR_TIMEOUT
    };
    const size_t n = sizeof(errs) / sizeof(errs[0]);
    size_t i, j;
    int all_negative = 1;
    int all_unique = 1;

    check(ABI_OK == 0, "ABI_OK == 0");
    for (i = 0u; i < n; i++) {
        if (errs[i] >= 0) {
            all_negative = 0;
        }
        for (j = i + 1u; j < n; j++) {
            if (errs[i] == errs[j]) {
                all_unique = 0;
            }
        }
    }
    check(all_negative, "all ABI_ERR_* codes are strictly negative");
    check(all_unique, "all ABI_ERR_* codes are distinct");
}

static void test_geometry_and_slab_slice(void) {
    AbiSlabSlice slice;
    AbiRect rect;

    memset(&slice, 0, sizeof(slice));
    slice.slab_id = 7u;
    slice.offset = 64u;
    slice.length = 4096u;
    slice._pad = 0u;

    check(sizeof(AbiSlabSlice) == 16u, "sizeof(AbiSlabSlice) == 16");
    check(offsetof(AbiSlabSlice, slab_id) == 0u &&
          offsetof(AbiSlabSlice, offset) == 4u &&
          offsetof(AbiSlabSlice, length) == 8u &&
          offsetof(AbiSlabSlice, _pad) == 12u,
          "AbiSlabSlice field offsets");
    check(slice.slab_id == 7u && slice.offset == 64u && slice.length == 4096u,
          "AbiSlabSlice field round-trip");

    memset(&rect, 0, sizeof(rect));
    rect.x = -1920;
    rect.y = 0;
    rect.width = 3840;
    rect.height = 2160;

    check(sizeof(AbiRect) == 16u, "sizeof(AbiRect) == 16");
    check(offsetof(AbiRect, x) == 0u &&
          offsetof(AbiRect, y) == 4u &&
          offsetof(AbiRect, width) == 8u &&
          offsetof(AbiRect, height) == 12u,
          "AbiRect field offsets");
    check(rect.x == -1920 && rect.y == 0 && rect.width == 3840 && rect.height == 2160,
          "AbiRect signed coordinates round-trip");
}

static void test_ring_contracts(void) {
    AbiSqEntry sq;
    AbiCqEntry cq;
    AbiRingHeader hdr;
    const uint32_t sq_cap = 64u;
    const uint32_t cq_cap = 128u;

    check(sizeof(AbiSqEntry) == 64u && _Alignof(AbiSqEntry) == 64u,
          "AbiSqEntry size/alignment == 64");
    check(sizeof(AbiCqEntry) == 32u && _Alignof(AbiCqEntry) == 32u,
          "AbiCqEntry size/alignment == 32");
    check(sizeof(AbiRingHeader) == 192u && _Alignof(AbiRingHeader) == 64u,
          "AbiRingHeader size == 192, alignment == 64");
    check(offsetof(AbiRingHeader, sq_tail) == 64u &&
          offsetof(AbiRingHeader, cq_tail) == 128u,
          "AbiRingHeader cache-line isolation");

    check(offsetof(AbiSqEntry, module_id) == 0u &&
          offsetof(AbiSqEntry, op) == 2u &&
          offsetof(AbiSqEntry, flags) == 4u &&
          offsetof(AbiSqEntry, handle) == 8u &&
          offsetof(AbiSqEntry, slab_id) == 12u &&
          offsetof(AbiSqEntry, buf_offset) == 16u &&
          offsetof(AbiSqEntry, buf_len) == 20u &&
          offsetof(AbiSqEntry, arg0) == 24u &&
          offsetof(AbiSqEntry, arg1) == 32u &&
          offsetof(AbiSqEntry, user_data) == 40u &&
          offsetof(AbiSqEntry, reserved) == 48u,
          "AbiSqEntry field offsets");

    check(offsetof(AbiCqEntry, kind) == 0u &&
          offsetof(AbiCqEntry, module_id) == 2u &&
          offsetof(AbiCqEntry, code) == 4u &&
          offsetof(AbiCqEntry, flags) == 6u &&
          offsetof(AbiCqEntry, result) == 8u &&
          offsetof(AbiCqEntry, aux) == 12u &&
          offsetof(AbiCqEntry, user_data) == 16u &&
          offsetof(AbiCqEntry, payload) == 24u,
          "AbiCqEntry field offsets");

    memset(&sq, 0, sizeof(sq));
    sq.module_id = ABI_MOD_DISPLAY;
    sq.op = 0x0001u;
    sq.flags = ABI_SQF_BATCH_MORE | ABI_SQF_NONBLOCK;
    sq.user_data = 0x123456789ABCDEF0ULL;

    memset(&cq, 0, sizeof(cq));
    cq.kind = ABI_CQ_COMPLETION;
    cq.module_id = sq.module_id;
    cq.code = sq.op;
    cq.flags = ABI_CQF_QUEUED;
    cq.result = ABI_OK;
    cq.user_data = sq.user_data;

    check(cq.kind == ABI_CQ_COMPLETION && cq.user_data == sq.user_data &&
          cq.module_id == ABI_MOD_DISPLAY && cq.result == ABI_OK,
          "SQ -> CQ correlation round-trip");

    memset(&hdr, 0, sizeof(hdr));
    hdr.version = ABI_VERSION_CURRENT;
    hdr.sq_mask = sq_cap - 1u;
    hdr.cq_mask = cq_cap - 1u;
    hdr.sq_offset = (uint32_t)sizeof(AbiRingHeader);
    hdr.cq_offset = hdr.sq_offset + sq_cap * (uint32_t)sizeof(AbiSqEntry);

    check(((sq_cap & (sq_cap - 1u)) == 0u) && ((cq_cap & (cq_cap - 1u)) == 0u),
          "SQ/CQ capacities are powers of 2");
    check((hdr.sq_offset % _Alignof(AbiSqEntry)) == 0u &&
          (hdr.cq_offset % _Alignof(AbiCqEntry)) == 0u,
          "SQ/CQ ring buffer offsets preserve entry alignment");
}

static void test_capability_meet_monotonic(void) {
    static const uint64_t caps[] = {
        ABI_CAP_PROACTOR_NATIVE_IO,
        ABI_CAP_IPC_FD_PASSING,
        ABI_CAP_PROCESS_JOB_TREE,
        ABI_CAP_OUTPUTS,
        ABI_CAP_OUTPUT_HDR,
        ABI_CAP_LAYER_SHELL,
        ABI_CAP_EXCLUSIVE_ZONE,
        ABI_CAP_INPUT_REGION,
        ABI_CAP_WALLPAPER_LAYER,
        ABI_CAP_FOREIGN_TOPLEVEL,
        ABI_CAP_TOPLEVEL_GEOMETRY,
        ABI_CAP_WORKSPACES,
        ABI_CAP_WINDOW_PREVIEW,
        ABI_CAP_GPU_SURFACE_EXPORT,
        ABI_CAP_GLOBAL_SHORTCUTS,
        ABI_CAP_ELEVATED_CONTROL
    };
    const size_t n = sizeof(caps) / sizeof(caps[0]);
    uint64_t combined = 0ULL;
    size_t i;
    int all_single_bit = 1;
    int all_disjoint = 1;

    for (i = 0u; i < n; i++) {
        if (caps[i] == 0ULL || (caps[i] & (caps[i] - 1ULL)) != 0ULL) {
            all_single_bit = 0;
        }
        if ((combined & caps[i]) != 0ULL) {
            all_disjoint = 0;
        }
        combined |= caps[i];
    }
    check(all_single_bit, "all ABI_CAP_* constants are single-bit masks");
    check(all_disjoint, "all ABI_CAP_* constants are pairwise disjoint");

    {
        static const uint64_t samples[] = {
            0ULL,
            ABI_CAP_OUTPUTS | ABI_CAP_LAYER_SHELL | ABI_CAP_INPUT_REGION,
            ABI_CAP_OUTPUTS | ABI_CAP_OUTPUT_HDR | ABI_CAP_GPU_SURFACE_EXPORT,
            ABI_CAP_PROACTOR_NATIVE_IO | ABI_CAP_IPC_FD_PASSING | ABI_CAP_PROCESS_JOB_TREE,
            ABI_CAP_ELEVATED_CONTROL | ABI_CAP_GLOBAL_SHORTCUTS
        };
        const size_t sn = sizeof(samples) / sizeof(samples[0]);
        size_t a, b, c;
        int monotonic = 1;
        int algebraic = 1;

        for (a = 0u; a < sn; a++) {
            if (cap_meet(samples[a], samples[a]) != samples[a]) {
                algebraic = 0;
            }
            if (cap_meet(samples[a], 0ULL) != 0ULL) {
                algebraic = 0;
            }
            if (cap_meet(samples[a], combined) != samples[a]) {
                algebraic = 0;
            }
            for (b = 0u; b < sn; b++) {
                const uint64_t m = cap_meet(samples[a], samples[b]);
                /* Never introduces bits absent from either operand */
                if ((m & ~samples[a]) != 0ULL || (m & ~samples[b]) != 0ULL) {
                    monotonic = 0;
                }
                if (m != cap_meet(samples[b], samples[a])) {
                    algebraic = 0;
                }
                for (c = 0u; c < sn; c++) {
                    if (cap_meet(m, samples[c]) != cap_meet(samples[a], cap_meet(samples[b], samples[c]))) {
                        algebraic = 0;
                    }
                }
            }
        }
        check(monotonic, "capability meet never amplifies beyond either operand");
        check(algebraic, "capability meet is idempotent, commutative, associative, bounded");
    }

    {
        const uint64_t parent = ABI_CAP_OUTPUTS | ABI_CAP_LAYER_SHELL;
        const uint64_t child_req = ABI_CAP_OUTPUTS | ABI_CAP_ELEVATED_CONTROL;
        const uint64_t granted = cap_meet(parent, child_req);
        check(granted == ABI_CAP_OUTPUTS, "delegated capability meet strips unheld elevated bit");
    }
}

static void test_wx_exclusivity(void) {
    uint32_t flags;
    int all_expected = 1;

    for (flags = 0u; flags < 8u; flags++) {
        const int is_wx = ((flags & MEM_FLAG_W) != 0u) && ((flags & MEM_FLAG_X) != 0u);
        const int ok = wx_exclusive(flags);
        if (ok != (!is_wx)) {
            all_expected = 0;
        }
    }
    check(all_expected, "W^X exclusivity holds across all R/W/X combinations");
    check(wx_exclusive(MEM_FLAG_R | MEM_FLAG_W) == 1, "W^X allows R+W");
    check(wx_exclusive(MEM_FLAG_R | MEM_FLAG_X) == 1, "W^X allows R+X");
    check(wx_exclusive(MEM_FLAG_W | MEM_FLAG_X) == 0, "W^X rejects W+X");
    check(wx_exclusive(MEM_FLAG_R | MEM_FLAG_W | MEM_FLAG_X) == 0, "W^X rejects R+W+X");
}

int main(void) {
    test_version_and_modules();
    test_error_codes();
    test_geometry_and_slab_slice();
    test_ring_contracts();
    test_capability_meet_monotonic();
    test_wx_exclusivity();

    (void)printf(
        "{\"passed\":%s,\"checks\":%u,\"abiVersion\":\"%u.%u\",\"pointerBits\":%u,\"arch\":\"%s\"}\n",
        (g_failures == 0u) ? "true" : "false",
        g_checks,
        ABI_VERSION_MAJOR,
        ABI_VERSION_MINOR,
        (unsigned)(sizeof(void *) * 8u),
        detect_arch()
    );

    return (g_failures == 0u) ? 0 : 1;
}
