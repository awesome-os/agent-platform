/*
 * jspace_llama_probe.c
 *
 * Strict ISO C11 zero-SDK dynamic symbol verifier for Awesome-OS's zero-Python
 * intermediate-layer J-space tap over libllama + ggml-base.
 *
 * Zero Python. Zero PyTorch. Zero NumPy. Zero llama.h SDK headers required.
 *
 * Build:
 *   Windows: clang -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror jspace_llama_probe.c -o jspace_llama_probe.exe
 *   Linux:   cc    -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror jspace_llama_probe.c -ldl -o jspace_llama_probe
 *
 * Usage:
 *   jspace_llama_probe [path-to-libllama] [path-to-ggml-base]
 */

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
#else
#  include <dlfcn.h>
typedef void *aos_lib_t;
static aos_lib_t aos_dlopen(const char *path) { return dlopen(path, RTLD_LAZY | RTLD_LOCAL); }
static void *aos_dlsym(aos_lib_t lib, const char *sym) { return dlsym(lib, sym); }
static void aos_dlclose(aos_lib_t lib) {
  if (lib) dlclose(lib);
}
#endif

static const char *const kLlamaSymbols[] = {
  "llama_backend_init",
  "llama_backend_free",
  "llama_model_default_params",
  "llama_model_load_from_file",
  "llama_model_free",
  "llama_context_default_params",
  "llama_init_from_model",
  "llama_free",
  "llama_model_n_layer",
  "llama_model_n_embd",
  "llama_model_get_vocab",
  "llama_tokenize",
  "llama_batch_get_one",
  "llama_decode",
  "llama_set_embeddings",
  "llama_get_embeddings",
  "llama_get_embeddings_ith",
  "llama_set_embeddings_layer_inp",
  "llama_get_embeddings_layer_inp",
  "llama_get_logits_ith",
};

static const char *const kGgmlSymbols[] = {
  "ggml_backend_tensor_get",
  "ggml_get_name",
  "ggml_nelements",
  "ggml_nbytes",
};

int main(int argc, char **argv) {
#if defined(_WIN32)
  const char *llama_path = (argc > 1) ? argv[1] : "D:\\Ollama\\lib\\ollama\\libllama.dll";
  const char *ggml_path  = (argc > 2) ? argv[2] : "D:\\Ollama\\lib\\ollama\\ggml-base.dll";
  /* Ensure sibling DLL dependencies (ggml.dll, libc++.dll, etc.) resolve cleanly. */
  const char *last_sep = strrchr(llama_path, '\\');
  if (!last_sep) last_sep = strrchr(llama_path, '/');
  if (last_sep) {
    char dir[1024];
    size_t len = (size_t)(last_sep - llama_path);
    if (len < sizeof(dir)) {
      memcpy(dir, llama_path, len);
      dir[len] = '\0';
      SetDllDirectoryA(dir);
    }
  }
#else
  const char *llama_path = (argc > 1) ? argv[1] : "libllama.so";
  const char *ggml_path  = (argc > 2) ? argv[2] : "libggml-base.so";
#endif

  const size_t llama_total = sizeof(kLlamaSymbols) / sizeof(kLlamaSymbols[0]);
  const size_t ggml_total  = sizeof(kGgmlSymbols) / sizeof(kGgmlSymbols[0]);
  size_t llama_found = 0;
  size_t ggml_found  = 0;
  int has_layer_inp_set = 0;
  int has_layer_inp_get = 0;
  int has_tensor_get = 0;

  aos_lib_t llama = aos_dlopen(llama_path);
  if (llama) {
    for (size_t i = 0; i < llama_total; i++) {
      if (aos_dlsym(llama, kLlamaSymbols[i]) != NULL) {
        llama_found++;
        if (strcmp(kLlamaSymbols[i], "llama_set_embeddings_layer_inp") == 0) has_layer_inp_set = 1;
        if (strcmp(kLlamaSymbols[i], "llama_get_embeddings_layer_inp") == 0) has_layer_inp_get = 1;
      }
    }
  }

  aos_lib_t ggml = aos_dlopen(ggml_path);
  if (ggml) {
    for (size_t i = 0; i < ggml_total; i++) {
      if (aos_dlsym(ggml, kGgmlSymbols[i]) != NULL) {
        ggml_found++;
        if (strcmp(kGgmlSymbols[i], "ggml_backend_tensor_get") == 0) has_tensor_get = 1;
      }
    }
  }

  int has_layer_inp_hook = (has_layer_inp_set && has_layer_inp_get) ? 1 : 0;
  int ok = (llama != NULL && ggml != NULL && llama_found == llama_total && ggml_found == ggml_total);

  printf("{\n");
  printf("  \"schema\": \"awesome-os/jspace-llama-c-probe/v1\",\n");
  printf("  \"isNativeLibllamaLoaded\": %s,\n", llama ? "true" : "false");
  printf("  \"isNativeGgmlLoaded\": %s,\n", ggml ? "true" : "false");
  printf("  \"llamaSymbolsFound\": %zu,\n", llama_found);
  printf("  \"llamaSymbolsTotal\": %zu,\n", llama_total);
  printf("  \"ggmlSymbolsFound\": %zu,\n", ggml_found);
  printf("  \"ggmlSymbolsTotal\": %zu,\n", ggml_total);
  printf("  \"hasLayerInpHook\": %s,\n", has_layer_inp_hook ? "true" : "false");
  printf("  \"hasTensorGet\": %s,\n", has_tensor_get ? "true" : "false");
  printf("  \"zeroPython\": true,\n");
  printf("  \"ok\": %s\n", ok ? "true" : "false");
  printf("}\n");

  aos_dlclose(ggml);
  aos_dlclose(llama);
  return ok ? 0 : 1;
}
