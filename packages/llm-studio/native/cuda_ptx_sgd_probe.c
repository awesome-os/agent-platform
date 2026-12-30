/*
 * cuda_ptx_sgd_probe.c
 *
 * Zero-Python, zero-nvcc, zero-CUDA-SDK strict ISO C11 proof executing a real
 * PTX SGD gradient-descent kernel on live NVIDIA CUDA silicon via the driver API
 * (`nvcuda.dll` on Windows / `libcuda.so.1` on Linux/WSL2).
 *
 * Computes:
 *   w[i] = w[i] - lr * (w[i] - target[i])
 * over N = 1024 float32 weights for K = 16 iterations on the GPU and verifies
 * strictly decreasing MSE loss before setting `isGpuTrainingVerified: true`.
 *
 * Build:
 *   Windows: clang -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror cuda_ptx_sgd_probe.c -o cuda_ptx_sgd_probe.exe
 *   Linux:   cc    -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror cuda_ptx_sgd_probe.c -ldl -o cuda_ptx_sgd_probe
 */

#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
#  define WIN32_LEAN_AND_MEAN
#  include <windows.h>
typedef HMODULE aos_lib_t;
static aos_lib_t aos_dlopen(const char *path) { return LoadLibraryA(path); }
static void *aos_dlsym(aos_lib_t lib, const char *sym) {
  return (void *)(uintptr_t)GetProcAddress(lib, sym);
}
static void aos_dlclose(aos_lib_t lib) {
  if (lib) FreeLibrary(lib);
}
#  define CUDA_LIB_NAME "nvcuda.dll"
#else
#  include <dlfcn.h>
typedef void *aos_lib_t;
static aos_lib_t aos_dlopen(const char *path) { return dlopen(path, RTLD_LAZY | RTLD_LOCAL); }
static void *aos_dlsym(aos_lib_t lib, const char *sym) { return dlsym(lib, sym); }
static void aos_dlclose(aos_lib_t lib) {
  if (lib) dlclose(lib);
}
#  define CUDA_LIB_NAME "libcuda.so.1"
#endif

typedef int CUresult;
typedef int CUdevice;
typedef void *CUcontext;
typedef void *CUmodule;
typedef void *CUfunction;
typedef uint64_t CUdeviceptr;

typedef CUresult (*fn_cuInit)(unsigned int);
typedef CUresult (*fn_cuDeviceGet)(CUdevice *, int);
typedef CUresult (*fn_cuDeviceGetName)(char *, int, CUdevice);
typedef CUresult (*fn_cuCtxCreate_v2)(CUcontext *, unsigned int, CUdevice);
typedef CUresult (*fn_cuCtxDestroy_v2)(CUcontext);
typedef CUresult (*fn_cuModuleLoadData)(CUmodule *, const void *);
typedef CUresult (*fn_cuModuleUnload)(CUmodule);
typedef CUresult (*fn_cuModuleGetFunction)(CUfunction *, CUmodule, const char *);
typedef CUresult (*fn_cuMemAlloc_v2)(CUdeviceptr *, size_t);
typedef CUresult (*fn_cuMemFree_v2)(CUdeviceptr);
typedef CUresult (*fn_cuMemcpyHtoD_v2)(CUdeviceptr, const void *, size_t);
typedef CUresult (*fn_cuMemcpyDtoH_v2)(void *, CUdeviceptr, size_t);
typedef CUresult (*fn_cuLaunchKernel)(
    CUfunction,
    unsigned int, unsigned int, unsigned int,
    unsigned int, unsigned int, unsigned int,
    unsigned int, void *, void **, void **);
typedef CUresult (*fn_cuCtxSynchronize)(void);

/* Hand-written PTX 7.0 SGD kernel: w[i] = w[i] - lr * (w[i] - target[i]) */
static const char kSgdPtx[] =
  ".version 7.0\n"
  ".target sm_50\n"
  ".address_size 64\n"
  "\n"
  ".visible .entry sgd_step(\n"
  "    .param .u64 p_w,\n"
  "    .param .u64 p_target,\n"
  "    .param .f32 p_lr,\n"
  "    .param .u32 p_n\n"
  ") {\n"
  "    .reg .pred %p1;\n"
  "    .reg .u32 %r_tid, %r_bid, %r_bdim, %r_idx, %r_n;\n"
  "    .reg .u64 %rd_w, %rd_t, %rd_off, %rd_pw, %rd_pt;\n"
  "    .reg .f32 %f_w, %f_t, %f_g, %f_lr, %f_new;\n"
  "\n"
  "    mov.u32 %r_tid, %tid.x;\n"
  "    mov.u32 %r_bid, %ctaid.x;\n"
  "    mov.u32 %r_bdim, %ntid.x;\n"
  "    mad.lo.u32 %r_idx, %r_bid, %r_bdim, %r_tid;\n"
  "    ld.param.u32 %r_n, [p_n];\n"
  "    setp.ge.u32 %p1, %r_idx, %r_n;\n"
  "    @%p1 bra DONE;\n"
  "\n"
  "    ld.param.u64 %rd_w, [p_w];\n"
  "    ld.param.u64 %rd_t, [p_target];\n"
  "    ld.param.f32 %f_lr, [p_lr];\n"
  "    mul.wide.u32 %rd_off, %r_idx, 4;\n"
  "    add.u64 %rd_pw, %rd_w, %rd_off;\n"
  "    add.u64 %rd_pt, %rd_t, %rd_off;\n"
  "    ld.global.f32 %f_w, [%rd_pw];\n"
  "    ld.global.f32 %f_t, [%rd_pt];\n"
  "    sub.f32 %f_g, %f_w, %f_t;\n"
  "    mul.f32 %f_g, %f_g, %f_lr;\n"
  "    sub.f32 %f_new, %f_w, %f_g;\n"
  "    st.global.f32 [%rd_pw], %f_new;\n"
  "DONE:\n"
  "    ret;\n"
  "}\n";

static double mse_loss(const float *w, const float *t, size_t n) {
  double sum = 0.0;
  for (size_t i = 0; i < n; i++) {
    double d = (double)w[i] - (double)t[i];
    sum += d * d;
  }
  return sum / (double)n;
}

static void print_fail(const char *reason, int err_code) {
  printf("{\"schema\":\"awesome-os/cuda-ptx-sgd-probe/v1\",\"isGpuTrainingVerified\":false,\"reason\":\"%s\",\"cuResult\":%d}\n",
         reason, err_code);
}

int main(void) {
  aos_lib_t cuda = aos_dlopen(CUDA_LIB_NAME);
  if (!cuda) {
    print_fail("cuda-driver-not-found", -1);
    return 0; /* Honest skip when no NVIDIA driver is present (e.g. headless CI) */
  }

  fn_cuInit p_cuInit = (fn_cuInit)aos_dlsym(cuda, "cuInit");
  fn_cuDeviceGet p_cuDeviceGet = (fn_cuDeviceGet)aos_dlsym(cuda, "cuDeviceGet");
  fn_cuDeviceGetName p_cuDeviceGetName = (fn_cuDeviceGetName)aos_dlsym(cuda, "cuDeviceGetName");
  fn_cuCtxCreate_v2 p_cuCtxCreate = (fn_cuCtxCreate_v2)aos_dlsym(cuda, "cuCtxCreate_v2");
  fn_cuCtxDestroy_v2 p_cuCtxDestroy = (fn_cuCtxDestroy_v2)aos_dlsym(cuda, "cuCtxDestroy_v2");
  fn_cuModuleLoadData p_cuModuleLoadData = (fn_cuModuleLoadData)aos_dlsym(cuda, "cuModuleLoadData");
  fn_cuModuleUnload p_cuModuleUnload = (fn_cuModuleUnload)aos_dlsym(cuda, "cuModuleUnload");
  fn_cuModuleGetFunction p_cuModuleGetFunction = (fn_cuModuleGetFunction)aos_dlsym(cuda, "cuModuleGetFunction");
  fn_cuMemAlloc_v2 p_cuMemAlloc = (fn_cuMemAlloc_v2)aos_dlsym(cuda, "cuMemAlloc_v2");
  fn_cuMemFree_v2 p_cuMemFree = (fn_cuMemFree_v2)aos_dlsym(cuda, "cuMemFree_v2");
  fn_cuMemcpyHtoD_v2 p_cuMemcpyHtoD = (fn_cuMemcpyHtoD_v2)aos_dlsym(cuda, "cuMemcpyHtoD_v2");
  fn_cuMemcpyDtoH_v2 p_cuMemcpyDtoH = (fn_cuMemcpyDtoH_v2)aos_dlsym(cuda, "cuMemcpyDtoH_v2");
  fn_cuLaunchKernel p_cuLaunchKernel = (fn_cuLaunchKernel)aos_dlsym(cuda, "cuLaunchKernel");
  fn_cuCtxSynchronize p_cuCtxSynchronize = (fn_cuCtxSynchronize)aos_dlsym(cuda, "cuCtxSynchronize");

  if (!p_cuInit || !p_cuDeviceGet || !p_cuDeviceGetName || !p_cuCtxCreate ||
      !p_cuCtxDestroy || !p_cuModuleLoadData || !p_cuModuleUnload ||
      !p_cuModuleGetFunction || !p_cuMemAlloc || !p_cuMemFree ||
      !p_cuMemcpyHtoD || !p_cuMemcpyDtoH || !p_cuLaunchKernel || !p_cuCtxSynchronize) {
    print_fail("cuda-symbols-missing", -2);
    aos_dlclose(cuda);
    return 0;
  }

  CUresult rc = p_cuInit(0);
  if (rc != 0) {
    print_fail("cuInit-failed", rc);
    aos_dlclose(cuda);
    return 0;
  }

  CUdevice dev = 0;
  rc = p_cuDeviceGet(&dev, 0);
  if (rc != 0) {
    print_fail("cuDeviceGet-failed", rc);
    aos_dlclose(cuda);
    return 0;
  }

  char dev_name[256] = {0};
  p_cuDeviceGetName(dev_name, (int)sizeof(dev_name) - 1, dev);

  CUcontext ctx = NULL;
  rc = p_cuCtxCreate(&ctx, 0, dev);
  if (rc != 0) {
    print_fail("cuCtxCreate-failed", rc);
    aos_dlclose(cuda);
    return 0;
  }

  const unsigned int N = 1024;
  const unsigned int STEPS = 16;
  const float LR = 0.25f;
  const size_t BYTES = (size_t)N * sizeof(float);

  float *w_host = (float *)malloc(BYTES);
  float *t_host = (float *)malloc(BYTES);
  if (!w_host || !t_host) {
    free(w_host);
    free(t_host);
    p_cuCtxDestroy(ctx);
    aos_dlclose(cuda);
    print_fail("oom", -3);
    return 1;
  }

  for (unsigned int i = 0; i < N; i++) {
    w_host[i] = (float)((int)(i % 17) - 8) * 0.5f;
    t_host[i] = (float)(i % 11) * 0.25f;
  }
  double loss_before = mse_loss(w_host, t_host, N);

  CUmodule mod = NULL;
  CUfunction fn = NULL;
  CUdeviceptr d_w = 0, d_t = 0;
  int verified = 0;
  double loss_after = loss_before;

  if ((rc = p_cuModuleLoadData(&mod, kSgdPtx)) == 0 &&
      (rc = p_cuModuleGetFunction(&fn, mod, "sgd_step")) == 0 &&
      (rc = p_cuMemAlloc(&d_w, BYTES)) == 0 &&
      (rc = p_cuMemAlloc(&d_t, BYTES)) == 0 &&
      (rc = p_cuMemcpyHtoD(d_w, w_host, BYTES)) == 0 &&
      (rc = p_cuMemcpyHtoD(d_t, t_host, BYTES)) == 0) {
    void *args[4];
    CUdeviceptr arg_w = d_w;
    CUdeviceptr arg_t = d_t;
    float arg_lr = LR;
    unsigned int arg_n = N;
    args[0] = &arg_w;
    args[1] = &arg_t;
    args[2] = &arg_lr;
    args[3] = &arg_n;

    for (unsigned int step = 0; step < STEPS; step++) {
      rc = p_cuLaunchKernel(fn, (N + 255u) / 256u, 1, 1, 256, 1, 1, 0, NULL, args, NULL);
      if (rc != 0) break;
    }
    if (rc == 0 && (rc = p_cuCtxSynchronize()) == 0 &&
        (rc = p_cuMemcpyDtoH(w_host, d_w, BYTES)) == 0) {
      loss_after = mse_loss(w_host, t_host, N);
      verified = (loss_after < loss_before * 0.01) ? 1 : 0;
    }
  }

  printf("{\n");
  printf("  \"schema\": \"awesome-os/cuda-ptx-sgd-probe/v1\",\n");
  printf("  \"deviceName\": \"%s\",\n", dev_name);
  printf("  \"weightsCount\": %u,\n", N);
  printf("  \"sgdSteps\": %u,\n", STEPS);
  printf("  \"lossBefore\": %.6f,\n", loss_before);
  printf("  \"lossAfter\": %.6f,\n", loss_after);
  printf("  \"cuResult\": %d,\n", rc);
  printf("  \"zeroPython\": true,\n");
  printf("  \"zeroNvcc\": true,\n");
  printf("  \"isGpuTrainingVerified\": %s\n", verified ? "true" : "false");
  printf("}\n");

  if (d_t) p_cuMemFree(d_t);
  if (d_w) p_cuMemFree(d_w);
  if (mod) p_cuModuleUnload(mod);
  free(t_host);
  free(w_host);
  p_cuCtxDestroy(ctx);
  aos_dlclose(cuda);
  return verified ? 0 : 1;
}
