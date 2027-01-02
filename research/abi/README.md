# Standalone ISO C11 ABI Contract Pack

Zero-dependency strict ISO C11 verification pack for the Universal OS, Display Manager & GPU Dynamic Module ABI (`abi.h` v1.0).

## Contents

- `abi.h` — Copied verbatim from `e:\awesome-os-display-kit\compositor\include\abi.h`
- `abi_selftest.c` — Strict ISO C11 self-test (`-std=c11 -O2 -Wall -Wextra -Wpedantic -Werror`) covering:
  - `ABI_VERSION_CURRENT`, `ABI_VERSION_MAJOR`, `ABI_VERSION_MINOR`, `ABI_MAKE_VERSION`, `ABI_MAX_FN_ARGS`, `ABI_MODULE_ENTRY_SYMBOL`
  - `ABI_MOD_*` uniqueness and non-zero checks
  - `ABI_ERR_*` negativity/uniqueness and `ABI_OK == 0`
  - `AbiSlabSlice` and `AbiRect` sizes, alignments, offsets, and round-trips
  - `AbiSqEntry` (64 B / align 64), `AbiCqEntry` (32 B / align 32), `AbiRingHeader` (192 B / align 64) layout and cache-line separation (`version` @ 0, `sq_tail` @ 64, `cq_tail` @ 128)
  - Monotonic capability `meet` narrowing (`cap_a & cap_b`) and single-bit/disjoint `ABI_CAP_*` masks
  - `W^X` exclusivity invariant (`(flags & (W|X)) != (W|X)`) across all R/W/X flag combinations
- `SHA512SUMS.txt` — SHA-512 digests of `abi.h` and `abi_selftest.c`

No compiled binaries are stored in this directory.

## Compile & Run (WSL Linux)

GCC with ASan/UBSan:

```bash
gcc -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror -fsanitize=address,undefined -I. abi_selftest.c -o /tmp/abi_selftest_gcc && /tmp/abi_selftest_gcc && rm -f /tmp/abi_selftest_gcc
```

Clang (strict ISO C11; `libclang_rt.asan` is not installed in this WSL environment):

```bash
clang -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror -I. abi_selftest.c -o /tmp/abi_selftest_clang && /tmp/abi_selftest_clang && rm -f /tmp/abi_selftest_clang
```

Verify checksums:

```bash
sha512sum -c SHA512SUMS.txt
```

## Measured Output

### WSL Clang — `Ubuntu clang version 20.1.8 (++20250708082409+6fb913d3e2ec-1~exp1~20250708202428.132)`

```json
{"passed":true,"checks":35,"abiVersion":"1.0","pointerBits":64,"arch":"x86_64"}
```

*(Note: linking with `-fsanitize=address,undefined` failed due to missing `/usr/lib/llvm-20/lib/clang/20/lib/x86_64-pc-linux-gnu/libclang_rt.asan.a`; compilation itself succeeded cleanly with zero warnings under `-Werror`.)*

### WSL GCC — `gcc (Ubuntu 11.4.0-1ubuntu1~22.04.5) 11.4.0` (with `-fsanitize=address,undefined`)

```json
{"passed":true,"checks":35,"abiVersion":"1.0","pointerBits":64,"arch":"x86_64"}
```

### Windows Clang Check

`E:\awesome-os\bin\clang.ps1 --version` reported:

```text
b8g-clang (Awesome OS B8G CXX Accelerator, LLVM Clang 22.1.3 compatible)
```
