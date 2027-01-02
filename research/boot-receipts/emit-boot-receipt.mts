import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { arch, cpus, platform, release, totalmem, version } from "node:os";

type BootEnvironment = "bare-metal" | "wsl2" | "kvm-virtio" | "qemu" | "unknown";

interface BootReceipt {
  schemaVersion: 1;
  kind: "awesome-os/boot-receipt";
  environment: BootEnvironment;
  arch: string;
  platform: string;
  osRelease: string;
  kernelVersion: string;
  cpuModel: string;
  cpuCount: number;
  totalMemoryBytes: number;
  gpuSummary: string[];
  virtioModules: string[];
  isBootVerified: true;
  isBareMetalMultiArchVerified: false;
  timestampUtc: string;
}

const RECEIPT_FILENAME = "boot-receipt.json";
const CHECKSUM_FILENAME = "SHA512SUMS.txt";

function joinPath(dir: string, file: string): string {
  const trimmed = dir.replace(/[\\/]+$/, "");
  if (trimmed === "") {
    return file;
  }
  return `${trimmed}/${file}`;
}

function readTextSafe(filePath: string): string {
  try {
    if (!existsSync(filePath)) {
      return "";
    }
    return readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function runCommandSafe(cmd: string, args: string[], timeoutMs = 5000): string {
  try {
    const out = execFileSync(cmd, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: timeoutMs,
      windowsHide: true,
    });
    return typeof out === "string" ? out : "";
  } catch {
    return "";
  }
}

function parseOutDir(argv: string[]): string {
  let outDir = ".";
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out" && i + 1 < argv.length) {
      outDir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--out=")) {
      outDir = arg.slice("--out=".length);
    } else if (arg === "--help" || arg === "-h") {
      process.stdout.write(
        "Usage: node emit-boot-receipt.mts --out <directory>\n"
      );
      process.exit(0);
    } else {
      process.stderr.write(`Unknown argument: ${arg}\n`);
      process.exit(1);
    }
  }
  if (outDir.trim() === "") {
    process.stderr.write("Error: --out directory must not be empty\n");
    process.exit(1);
  }
  return outDir;
}

function sanitizeLine(input: string): string {
  return input
    .replace(/\r/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function collectVirtioModules(plat: string): string[] {
  if (plat !== "linux") {
    return [];
  }
  const raw =
    readTextSafe("/proc/modules") || runCommandSafe("lsmod", []);
  if (raw === "") {
    return [];
  }
  const found = new Set<string>();
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("Module ")) {
      continue;
    }
    const modName = trimmed.split(/\s+/)[0] ?? "";
    const lower = modName.toLowerCase();
    if (lower.includes("virtio") || lower.startsWith("hv_")) {
      found.add(modName);
    }
  }
  return Array.from(found).sort();
}

function collectGpuSummary(plat: string): string[] {
  if (plat === "linux") {
    const out = runCommandSafe("lspci", []);
    if (out === "") {
      return [];
    }
    const gpus: string[] = [];
    for (const line of out.split(/\r?\n/)) {
      if (/(vga compatible controller|3d controller|display controller)/i.test(line)) {
        const cleaned = sanitizeLine(line.replace(/^[0-9a-fA-F:.]+\s+/, ""));
        if (cleaned !== "") {
          gpus.push(cleaned);
        }
      }
    }
    return gpus;
  }

  if (plat === "win32") {
    const psCmd =
      "Get-CimInstance -ClassName Win32_VideoController | Select-Object -ExpandProperty Name";
    const out =
      runCommandSafe("pwsh", ["-NoProfile", "-NonInteractive", "-Command", psCmd]) ||
      runCommandSafe("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psCmd]);
    if (out === "") {
      return [];
    }
    const gpus: string[] = [];
    for (const line of out.split(/\r?\n/)) {
      const cleaned = sanitizeLine(line);
      if (cleaned !== "") {
        gpus.push(cleaned);
      }
    }
    return gpus;
  }

  return [];
}

function detectLinuxEnvironment(
  osRel: string,
  kernVer: string,
  virtioMods: string[]
): BootEnvironment {
  const procVersion = readTextSafe("/proc/version");
  const combinedRelease = `${osRel} ${kernVer} ${procVersion}`.toLowerCase();

  if (
    combinedRelease.includes("microsoft-standard-wsl2") ||
    combinedRelease.includes("wsl2") ||
    (combinedRelease.includes("microsoft") && existsSync("/run/WSL")) ||
    (Boolean(process.env.WSL_DISTRO_NAME) && Boolean(process.env.WSL_INTEROP))
  ) {
    return "wsl2";
  }

  const sysVendor = readTextSafe("/sys/class/dmi/id/sys_vendor").toLowerCase();
  const productName = readTextSafe("/sys/class/dmi/id/product_name").toLowerCase();
  const dmiText = `${sysVendor} ${productName}`.trim();
  const detectVirt = runCommandSafe("systemd-detect-virt", []).trim().toLowerCase();
  const cpuInfo = readTextSafe("/proc/cpuinfo").toLowerCase();
  const hasHypervisorFlag = /\bhypervisor\b/.test(cpuInfo);
  const hasVirtio = virtioMods.some((m) => m.toLowerCase().includes("virtio"));

  if (detectVirt === "wsl") {
    return "wsl2";
  }
  if (detectVirt === "kvm" || (hasVirtio && dmiText.includes("qemu"))) {
    return "kvm-virtio";
  }
  if (detectVirt === "qemu" || dmiText.includes("qemu") || dmiText.includes("bochs")) {
    return "qemu";
  }
  if (detectVirt !== "" && detectVirt !== "none") {
    return "unknown";
  }

  const vmMarkers = [
    "vmware",
    "virtualbox",
    "virtual machine",
    "xen",
    "hyper-v",
    "parallels",
    "kvm",
    "qemu",
    "bochs",
    "amazon ec2",
    "google compute engine",
    "openstack",
  ];
  if (vmMarkers.some((marker) => dmiText.includes(marker))) {
    if (dmiText.includes("kvm") || (hasVirtio && dmiText.includes("openstack"))) {
      return "kvm-virtio";
    }
    if (dmiText.includes("qemu") || dmiText.includes("bochs")) {
      return "qemu";
    }
    return "unknown";
  }

  if (detectVirt === "none") {
    return "bare-metal";
  }
  if (dmiText !== "" && !hasHypervisorFlag) {
    return "bare-metal";
  }

  return "unknown";
}

function detectWindowsEnvironment(): BootEnvironment {
  const psCmd =
    "$cs = Get-CimInstance -ClassName Win32_ComputerSystem; " +
    "\"$($cs.Manufacturer)|$($cs.Model)\"";
  const out =
    runCommandSafe("pwsh", ["-NoProfile", "-NonInteractive", "-Command", psCmd]) ||
    runCommandSafe("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psCmd]);
  const info = sanitizeLine(out).toLowerCase();
  if (info === "" || info === "|") {
    return "unknown";
  }

  if (info.includes("kvm")) {
    return "kvm-virtio";
  }
  if (info.includes("qemu") || info.includes("bochs")) {
    return "qemu";
  }
  const vmMarkers = [
    "virtual machine",
    "vmware",
    "virtualbox",
    "xen",
    "parallels",
    "innotek",
    "bhyve",
    "amazon ec2",
    "google compute engine",
    "openstack",
  ];
  if (vmMarkers.some((marker) => info.includes(marker))) {
    return "unknown";
  }

  return "bare-metal";
}

function detectEnvironment(
  plat: string,
  osRel: string,
  kernVer: string,
  virtioMods: string[]
): BootEnvironment {
  if (plat === "linux") {
    return detectLinuxEnvironment(osRel, kernVer, virtioMods);
  }
  if (plat === "win32") {
    return detectWindowsEnvironment();
  }
  return "unknown";
}

function main(): void {
  const outDir = parseOutDir(process.argv.slice(2));
  const plat = platform();
  const osRel = release();
  const kernVer = version();
  const cpuList = cpus();
  const cpuModel = sanitizeLine(cpuList[0]?.model ?? "unknown") || "unknown";
  const virtioModules = collectVirtioModules(plat);
  const gpuSummary = collectGpuSummary(plat);
  const environment = detectEnvironment(plat, osRel, kernVer, virtioModules);

  const receipt: BootReceipt = {
    schemaVersion: 1,
    kind: "awesome-os/boot-receipt",
    environment,
    arch: arch(),
    platform: plat,
    osRelease: osRel,
    kernelVersion: kernVer,
    cpuModel,
    cpuCount: cpuList.length,
    totalMemoryBytes: totalmem(),
    gpuSummary,
    virtioModules,
    isBootVerified: true,
    isBareMetalMultiArchVerified: false,
    timestampUtc: new Date().toISOString(),
  };

  mkdirSync(outDir, { recursive: true });
  const receiptPath = joinPath(outDir, RECEIPT_FILENAME);
  const receiptJson = `${JSON.stringify(receipt, null, 2)}\n`;
  writeFileSync(receiptPath, receiptJson, "utf8");

  const digest = createHash("sha512").update(receiptJson, "utf8").digest("hex");
  const checksumPath = joinPath(outDir, CHECKSUM_FILENAME);
  writeFileSync(checksumPath, `${digest}  ${RECEIPT_FILENAME}\n`, "utf8");

  process.stdout.write(
    `Wrote ${receiptPath} (environment=${receipt.environment}, arch=${receipt.arch}, sha512=${digest.slice(0, 16)}...)\n`
  );
}

main();
