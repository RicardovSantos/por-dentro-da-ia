// A conta que a IA mais faz: multiplicar uma tabela de pesos por uma lista de números.
// Compilar: ferramentas/compilar.sh
#include <wasm_simd128.h>

#define GRUPO 32
extern unsigned char __heap_base;
unsigned char *inicio(void) { return &__heap_base; }

// Arredonda a entrada para inteiros de 16 bits, com uma escala por grupo de 32.
void arredondar(const float *x, short *q, float *escalas, int n) {
  for (int g = 0; g < n / GRUPO; g++, x += GRUPO, q += GRUPO) {
    v128_t m = wasm_f32x4_splat(0);
    for (int i = 0; i < GRUPO; i += 4) m = wasm_f32x4_pmax(m, wasm_f32x4_abs(wasm_v128_load(x + i)));
    float maior = 0;
    float v[4];
    wasm_v128_store(v, m);
    for (int i = 0; i < 4; i++) if (v[i] > maior) maior = v[i];
    float e = maior / 32767.0f;
    escalas[g] = e;
    v128_t inv = wasm_f32x4_splat(e ? 1.0f / e : 0);
    for (int i = 0; i < GRUPO; i += 8) {
      v128_t a = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_nearest(wasm_f32x4_mul(wasm_v128_load(x + i), inv)));
      v128_t b = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_nearest(wasm_f32x4_mul(wasm_v128_load(x + i + 4), inv)));
      wasm_v128_store(q + i, wasm_i16x8_narrow_i32x4(a, b));
    }
  }
}

// y = pesos × x
void multiplicar(const unsigned char *w, const float *ew, const short *x, const float *ex, float *y, int linhas,
                 int colunas) {
  const v128_t baixo = wasm_i8x16_splat(15), oito = wasm_i8x16_splat(8);
  const int grupos = colunas / GRUPO;
  for (int l = 0; l < linhas; l++) {
    v128_t soma = wasm_f32x4_splat(0);
    for (int g = 0; g < grupos; g++, w += 16) {
      v128_t p = wasm_v128_load(w);
      v128_t a = wasm_i8x16_sub(wasm_v128_and(p, baixo), oito);
      v128_t b = wasm_i8x16_sub(wasm_u8x16_shr(p, 4), oito);
      const short *e = x + g * GRUPO;
      v128_t s = wasm_i32x4_add(
          wasm_i32x4_add(wasm_i32x4_dot_i16x8(wasm_i16x8_extend_low_i8x16(a), wasm_v128_load(e)),
                         wasm_i32x4_dot_i16x8(wasm_i16x8_extend_high_i8x16(a), wasm_v128_load(e + 8))),
          wasm_i32x4_add(wasm_i32x4_dot_i16x8(wasm_i16x8_extend_low_i8x16(b), wasm_v128_load(e + 16)),
                         wasm_i32x4_dot_i16x8(wasm_i16x8_extend_high_i8x16(b), wasm_v128_load(e + 24))));
      v128_t t = wasm_f32x4_convert_i32x4(s);
      soma = wasm_f32x4_add(soma, wasm_f32x4_mul(t, wasm_f32x4_splat(ew[g] * ex[g])));
    }
    ew += grupos;
    y[l] = wasm_f32x4_extract_lane(soma, 0) + wasm_f32x4_extract_lane(soma, 1) + wasm_f32x4_extract_lane(soma, 2) +
           wasm_f32x4_extract_lane(soma, 3);
  }
}
