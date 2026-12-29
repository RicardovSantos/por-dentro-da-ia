#!/bin/sh
# Gera nucleo.js com o núcleo em WebAssembly dentro dele. Precisa do clang e do wasm-ld.
cd "$(dirname "$0")" || exit 1
clang --target=wasm32 -O3 -msimd128 -ffast-math -fno-builtin -nostdlib -Wl,--no-entry,--strip-all,--import-memory \
  -Wl,--export=inicio,--export=arredondar,--export=multiplicar -Wl,--allow-undefined -o /tmp/nucleo.wasm nucleo.c || exit 1
{
  echo "// Gerado por ferramentas/compilar.sh a partir de nucleo.c."
  printf "export const NUCLEO =\n  '%s';\n" "$(base64 -w0 /tmp/nucleo.wasm)"
} > ../nucleo.js
wc -c /tmp/nucleo.wasm
