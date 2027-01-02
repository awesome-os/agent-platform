# Boot & Environment Receipts

Honest, zero-dependency boot/environment receipt collector for recording real measured host, VM, WSL2, KVM, and QEMU environments without leaking private identifiers (no hostnames, usernames, IP addresses, MAC addresses, or serial numbers).

## Requirements

- Node.js with native TypeScript type-stripping support (uses `erasableSyntaxOnly: true` and only `node:os`, `node:child_process`, `node:crypto`, and `node:fs`).
- No `npm install` or external packages required.

## Usage

Run on any physical `x86_64` / `aarch64`, KVM/virtio, QEMU, or WSL2 machine:

```sh
node emit-boot-receipt.mts --out <target-dir>
```

Example directories:

```sh
# Physical x86_64 or aarch64 host
node emit-boot-receipt.mts --out ./linux-x64-bare-metal
node emit-boot-receipt.mts --out ./linux-arm64-bare-metal

# KVM / QEMU guests
node emit-boot-receipt.mts --out ./kvm-virtio-x64
node emit-boot-receipt.mts --out ./qemu-arm64

# Windows host / WSL2
node emit-boot-receipt.mts --out ./windows-x64
node emit-boot-receipt.mts --out ./wsl2-linux-x64
```

Each run writes:

- `<target-dir>/boot-receipt.json` — measured environment metadata (`schemaVersion: 1`, `kind: "awesome-os/boot-receipt"`).
- `<target-dir>/SHA512SUMS.txt` — SHA-512 digest in `sha512sum` format.

Verify a receipt digest:

```sh
cd <target-dir> && sha512sum -c SHA512SUMS.txt
```

## Honesty Rules

- `environment` reports the actually detected runtime: `"bare-metal" | "wsl2" | "kvm-virtio" | "qemu" | "unknown"`.
- `isBootVerified` is `true` because the OS executed the collector.
- `isBareMetalMultiArchVerified` remains `false` — a single host or VM receipt never claims multi-architecture bare-metal verification.
- Private host metadata (`hostname`, username, IPs, serials) is intentionally omitted so receipts are safe to commit.
