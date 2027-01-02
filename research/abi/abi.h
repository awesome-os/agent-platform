/*
 * abi.h — Universal OS, Display Manager & GPU Dynamic Module ABI (v1.0)
 *
 * Shared binary contract across Windows, macOS, Linux/Wayland, and UEFI Boot GOP:
 *   1. Dynamic versioned dispatch tables with runtime type reflection (sync fast-path)
 *   2. Lock-free SharedArrayBuffer (SAB) SQ/CQ ring buffers & zero-copy slabs (async/events)
 *   3. Cross-module point-to-point ring linking (link_ring)
 *
 * Compatible with C11+, C++17/20, MSVC, Clang, and GCC.
 */

#ifndef AWESOME_OS_ABI_H
#define AWESOME_OS_ABI_H

#include <stddef.h>
#include <stdint.h>

#if defined(__cplusplus)
  #define ABI_ALIGNAS(n) alignas(n)
  #define ABI_STATIC_ASSERT(cond, msg) static_assert(cond, msg)
#elif defined(__STDC_VERSION__) && __STDC_VERSION__ >= 201112L
  #define ABI_ALIGNAS(n) _Alignas(n)
  #define ABI_STATIC_ASSERT(cond, msg) _Static_assert(cond, msg)
#elif defined(_MSC_VER)
  #define ABI_ALIGNAS(n) __declspec(align(n))
  #define ABI_STATIC_ASSERT(cond, msg) typedef char abi_static_assert_##__LINE__[(cond) ? 1 : -1]
#else
  #define ABI_ALIGNAS(n) __attribute__((aligned(n)))
  #define ABI_STATIC_ASSERT(cond, msg) typedef char abi_static_assert_##__LINE__[(cond) ? 1 : -1]
#endif

#if defined(_WIN32)
  #define ABI_EXPORT __declspec(dllexport)
#else
  #define ABI_EXPORT __attribute__((visibility("default")))
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* ============================================================================
 * 1. Versioning & Primitive Types
 * ============================================================================ */

#define ABI_VERSION_MAJOR 1u
#define ABI_VERSION_MINOR 0u
#define ABI_MAKE_VERSION(maj, min) (((uint32_t)(maj) << 16) | ((uint32_t)(min) & 0xFFFFu))
#define ABI_VERSION_CURRENT ABI_MAKE_VERSION(ABI_VERSION_MAJOR, ABI_VERSION_MINOR)

#define ABI_MAX_FN_ARGS 8u

typedef uint32_t AbiHandle;   /* Opaque handle (index + generation); 0 = invalid */
typedef uint32_t AbiSlabId;   /* Registered SharedArrayBuffer slab ID; 0 = none */
typedef uint16_t AbiModuleId; /* Subsystem namespace ID */
typedef int32_t  AbiStatus;   /* >= 0 success / byte count; < 0 AbiError */

/* Standard Module IDs */
enum {
    ABI_MOD_KERNEL    = 0x0001u,
    ABI_MOD_FS        = 0x0002u,
    ABI_MOD_NET       = 0x0003u,
    ABI_MOD_PROC      = 0x0004u,
    ABI_MOD_DISPLAY   = 0x0005u,
    ABI_MOD_GPU_CUDA  = 0x0010u,
    ABI_MOD_GPU_ROCM  = 0x0011u,
    ABI_MOD_GPU_METAL = 0x0012u,
    ABI_MOD_GPU_DAWN  = 0x0013u,
    ABI_MOD_BOOT_GOP  = 0x0020u,
    ABI_MOD_PDF       = 0x0030u,
    ABI_MOD_PRINT     = 0x0031u,
    ABI_MOD_EXT       = 0x00FFu,
};

/* Normalized Negative Error Codes (OS-agnostic) */
enum {
    ABI_OK              =   0,
    ABI_ERR_UNKNOWN     =  -1,
    ABI_ERR_INVALID_ARG =  -2,
    ABI_ERR_BAD_HANDLE  =  -3,
    ABI_ERR_NOT_FOUND   =  -4,
    ABI_ERR_ACCESS      =  -5, /* Includes Win32 UIPI & macOS TCC denied */
    ABI_ERR_AGAIN       =  -6,
    ABI_ERR_BUSY        =  -7,
    ABI_ERR_UNSUPPORTED =  -8,
    ABI_ERR_OVERFLOW    =  -9,
    ABI_ERR_CANCELED    = -10,
    ABI_ERR_CLOSED      = -11,
    ABI_ERR_TIMEOUT     = -12,
};

/* Capability Bitmasks (Wayland wl_registry model) */
#define ABI_CAP_PROACTOR_NATIVE_IO (1ULL << 0)
#define ABI_CAP_IPC_FD_PASSING     (1ULL << 1)
#define ABI_CAP_PROCESS_JOB_TREE   (1ULL << 2)
#define ABI_CAP_OUTPUTS            (1ULL << 8)
#define ABI_CAP_OUTPUT_HDR         (1ULL << 9)
#define ABI_CAP_LAYER_SHELL        (1ULL << 10)
#define ABI_CAP_EXCLUSIVE_ZONE     (1ULL << 11)
#define ABI_CAP_INPUT_REGION       (1ULL << 12)
#define ABI_CAP_WALLPAPER_LAYER    (1ULL << 13)
#define ABI_CAP_FOREIGN_TOPLEVEL   (1ULL << 14)
#define ABI_CAP_TOPLEVEL_GEOMETRY  (1ULL << 15)
#define ABI_CAP_WORKSPACES         (1ULL << 16)
#define ABI_CAP_WINDOW_PREVIEW     (1ULL << 17)
#define ABI_CAP_GPU_SURFACE_EXPORT (1ULL << 18)
#define ABI_CAP_GLOBAL_SHORTCUTS   (1ULL << 19)
#define ABI_CAP_ELEVATED_CONTROL   (1ULL << 20)

typedef struct AbiSlabSlice {
    AbiSlabId slab_id;
    uint32_t  offset;
    uint32_t  length;
    uint32_t  _pad;
} AbiSlabSlice;

typedef struct AbiRect {
    int32_t x;
    int32_t y;
    int32_t width;
    int32_t height;
} AbiRect;

/* ============================================================================
 * 2. Lock-Free SharedArrayBuffer (SAB) SQ/CQ Ring Contract
 * ============================================================================ */

/* Submission Queue Entry flags */
enum {
    ABI_SQF_NONE       = 0u,
    ABI_SQF_BATCH_MORE = 1u << 0, /* Coalesce/batch with following SQ entries (e.g. DeferWindowPos) */
    ABI_SQF_NONBLOCK   = 1u << 1,
};

/* Submission Queue Entry — 64 bytes (1 cache line), Producer -> Consumer */
typedef struct AbiSqEntry {
    ABI_ALIGNAS(64) uint16_t module_id; /* Target AbiModuleId */
    uint16_t  op;                       /* Module-scoped opcode (matches AbiFnDesc.op_id) */
    uint32_t  flags;       /* ABI_SQF_* */
    AbiHandle handle;      /* Target resource handle (or 0) */
    AbiSlabId slab_id;     /* Registered SAB slab ID containing payload/buffer */
    uint32_t  buf_offset;  /* Byte offset within slab */
    uint32_t  buf_len;     /* Byte length within slab */
    uint64_t  arg0;        /* File offset / secondary handle / packed coords */
    uint64_t  arg1;        /* Extra flags / packed size / timeout */
    uint64_t  user_data;   /* Opaque correlation ID echoed in CQ (JS Promise slot) */
    uint64_t  reserved[2];
} AbiSqEntry;

ABI_STATIC_ASSERT(sizeof(AbiSqEntry) == 64, "AbiSqEntry must be exactly 64 bytes");

/* Completion Queue Entry kinds & flags */
enum {
    ABI_CQ_COMPLETION = 0u, /* Response to an SQ entry (matched by user_data) */
    ABI_CQ_EVENT      = 1u, /* Unsolicited OS/display/module event */
};

enum {
    ABI_CQF_NONE     = 0u,
    ABI_CQF_COALESCE = 1u << 0, /* Snapshot event: newer supersedes undelivered older */
    ABI_CQF_QUEUED   = 1u << 1, /* Delta/action event: never drop or coalesce */
    ABI_CQF_MORE     = 1u << 2, /* Multi-shot watch/stream remains active */
};

/* Completion / Event Queue Entry — 32 bytes, Consumer -> Producer */
typedef struct AbiCqEntry {
    ABI_ALIGNAS(32) uint16_t kind; /* ABI_CQ_COMPLETION | ABI_CQ_EVENT */
    uint16_t module_id;            /* Source AbiModuleId */
    uint16_t code;      /* Event type (EVENT) or echoed opcode (COMPLETION) */
    uint16_t flags;     /* ABI_CQF_* */
    int32_t  result;    /* AbiStatus (>= 0 value/bytes, < 0 AbiError) */
    uint32_t aux;       /* Aux metadata (e.g. slab_id or written byte length) */
    uint64_t user_data; /* Correlation ID (COMPLETION) or source AbiHandle (EVENT) */
    uint64_t payload;   /* Inline 64-bit payload OR slab byte offset */
} AbiCqEntry;

ABI_STATIC_ASSERT(sizeof(AbiCqEntry) == 32, "AbiCqEntry must be exactly 32 bytes");

/* Ring Header placed at byte 0 of every Ring SharedArrayBuffer (3 cache lines = 192 bytes) */
typedef struct AbiRingHeader {
    /* Cache line 0: immutable configuration */
    ABI_ALIGNAS(64) uint32_t version; /* ABI_VERSION_CURRENT */
    uint32_t sq_mask;    /* sq_capacity - 1 (power of 2) */
    uint32_t cq_mask;    /* cq_capacity - 1 (power of 2) */
    uint32_t sq_offset;  /* Byte offset of AbiSqEntry[] from ring base */
    uint32_t cq_offset;  /* Byte offset of AbiCqEntry[] from ring base */
    uint32_t _pad0[11];

    /* Cache line 1: SQ producer/consumer indices */
    volatile uint32_t sq_tail; /* Written by Producer (JS), read by Consumer (Native) */
    volatile uint32_t sq_head; /* Written by Consumer (Native), read by Producer (JS) */
    volatile uint32_t sq_wake; /* Futex/wake word kicked by Producer */
    uint32_t _pad1[13];

    /* Cache line 2: CQ producer/consumer indices (JS waits via Atomics.waitAsync on cq_tail) */
    volatile uint32_t cq_tail;    /* Written by Native, waited/read by JS */
    volatile uint32_t cq_head;    /* Written by JS, read by Native */
    volatile uint32_t cq_dropped; /* Overflow diagnostic counter */
    uint32_t _pad2[13];
} AbiRingHeader;

ABI_STATIC_ASSERT(sizeof(AbiRingHeader) == 192, "AbiRingHeader must be exactly 192 bytes (3 cache lines)");

/* ============================================================================
 * 3. Dynamic Versioned Dispatch Tables & Type Reflection
 * ============================================================================ */

typedef uint8_t AbiTypeTag;
enum {
    ABI_T_VOID       = 0,
    ABI_T_BOOL       = 1,
    ABI_T_I32        = 2,
    ABI_T_U32        = 3,
    ABI_T_I64        = 4,
    ABI_T_U64        = 5,
    ABI_T_F64        = 6,
    ABI_T_HANDLE     = 7,
    ABI_T_SLAB_SLICE = 8,
    ABI_T_RECT       = 9,
    ABI_T_STR_UTF8   = 10,
    ABI_T_PTR        = 11,
};

enum {
    ABI_FNF_SYNC   = 1u << 0, /* Callable synchronously via fn_ptr */
    ABI_FNF_ASYNC  = 1u << 1, /* Callable asynchronously via SQ ring (op_id) */
    ABI_FNF_STREAM = 1u << 2, /* Produces multi-shot CQ events */
};

/* Describes one callable function in a versioned interface table */
typedef struct AbiFnDesc {
    const char* name;                     /* UTF-8 method name, e.g. "createLayerSurface" */
    uint16_t    op_id;                    /* Opcode for AbiSqEntry.op */
    uint8_t     flags;                    /* ABI_FNF_* */
    uint8_t     argc;                     /* 0..ABI_MAX_FN_ARGS */
    AbiTypeTag  ret_type;                 /* Return type tag */
    AbiTypeTag  arg_types[ABI_MAX_FN_ARGS];
    uint8_t     _pad[3];
    uint64_t    required_cap;             /* OsCap bit required for caller authorization */
    void*       fn_ptr;                   /* Direct C fast-path pointer (or NULL if ring-only) */
} AbiFnDesc;

/* Immutable, append-only versioned interface dispatch table */
typedef struct AbiInterfaceTable {
    const char*      name;         /* Interface name, e.g. "os.display", "gpu.cuda" */
    uint32_t         version;      /* Monotonic version (v2 appends fns, never breaks v1) */
    uint32_t         struct_size;  /* sizeof(AbiInterfaceTable) */
    uint64_t         capabilities; /* Advertised ABI_CAP_* bitmask */
    uint32_t         fn_count;
    uint32_t         _pad;
    const AbiFnDesc* fns;
} AbiInterfaceTable;

/* Host runtime services provided by the V8 fork / native-host-executor to every module */
typedef struct AbiHostTable {
    uint32_t  abi_version;
    uint32_t  struct_size;

    /* Zero-copy SharedArrayBuffer slab resolution */
    void*     (*resolve_slab)(AbiSlabId slab_id, size_t* out_len);

    /* Thread-safe CQ ring push + futex/Atomics.notify wake */
    AbiStatus (*post_cq)(AbiRingHeader* ring, const AbiCqEntry* entry);

    /* Unified opaque handle table */
    AbiHandle (*alloc_handle)(AbiModuleId mod, void* native_ptr, uint32_t kind);
    void*     (*get_handle_ptr)(AbiHandle h, AbiModuleId expected_mod, uint32_t* out_kind);
    void      (*free_handle)(AbiHandle h);

    /* Cross-module discovery: lets Module A query Module B's versioned dispatch table */
    const AbiInterfaceTable* (*query_host_interface)(
        const char* name, uint32_t min_ver, uint32_t max_ver
    );

    /* Platform async reactor handle (Win32 IOCP HANDLE | Linux io_uring fd | macOS kqueue fd) */
    void*     (*get_platform_reactor)(void);
} AbiHostTable;

/* Single entry struct returned by every dynamically loaded module (.dll / .so / .dylib) */
typedef struct AbiModuleEntry {
    uint32_t    abi_version;   /* Must match ABI_VERSION_CURRENT major */
    uint32_t    struct_size;   /* sizeof(AbiModuleEntry) */
    AbiModuleId module_id;
    uint16_t    _pad;
    const char* module_name;   /* e.g. "mod_display_win32", "mod_gpu_cuda" */

    /* Initialize module with host services (host may be NULL in standalone JS FFI mode) */
    AbiStatus (*init)(const AbiHostTable* host);

    /* Query a versioned dispatch table exported by this module */
    const AbiInterfaceTable* (*query_interface)(
        const char* name, uint32_t min_ver, uint32_t max_ver
    );

    /* Bind a SAB SQ/CQ ring channel to this module (supports cross-module point-to-point rings) */
    AbiStatus (*link_ring)(const char* channel_name, AbiRingHeader* ring);

    /* Register a SharedArrayBuffer data slab directly (used in standalone FFI mode or direct links) */
    AbiStatus (*link_slab)(AbiSlabId slab_id, void* base_ptr, size_t byte_len);

    /* Wake the module's ring worker after advancing ring->sq_tail */
    void (*wake)(AbiRingHeader* ring);

    /* Submit one SQ entry directly (used by central dispatcher or ring worker) */
    AbiStatus (*submit_sq)(AbiRingHeader* ring, const AbiSqEntry* sq);

    /* Optional OS reactor completion hook (e.g. Win32 IOCP OVERLAPPED callback) */
    void (*on_reactor_event)(void* native_ctx, uint32_t bytes, uint32_t os_err);

    /* Deterministic cleanup before unload */
    void (*shutdown)(void);
} AbiModuleEntry;

/* Every dynamic module exports this single C symbol */
#define ABI_MODULE_ENTRY_SYMBOL "abi_module_entry"
typedef const AbiModuleEntry* (*AbiModuleEntryFn)(void);

/* Example declaration for module authors:
 *   ABI_EXPORT const AbiModuleEntry* abi_module_entry(void);
 */

#ifdef __cplusplus
}
#endif

#endif /* AWESOME_OS_ABI_H */
