/* 卷積運算的核心（AssemblyScript）。編譯後以 base64 放在 gas.js 的 CONV，網頁不會讀取這個檔案。
   重新編譯：npx asc conv.ts -o conv.wasm -O3 --runtime stub --enable simd,bulk-memory --initialMemory 80
   e：輸入 [ci][h][w + 左右補 0]；K：權重 [co][kh][ci][kw]；B：偏移 [co]；o：輸出 [co][H][w]；py：上下補 0 的列數 */
export function conv(e: usize, K: usize, B: usize, o: usize, h: i32, w: i32, kh: i32, kw: i32, ci: i32, co: i32, py: i32, relu: i32): void {
  const pw = w + ((kw >> 1) << 1), H = h + 2 * py - kh + 1, zero = f32x4.splat(0);
  for (let c = 0; c < co; c++) {
    const b = f32x4.splat(load<f32>(B + (c << 2))), kc = K + (((c * kh * ci * kw) as usize) << 2);
    for (let y = 0; y < H; y++) {
      const out = o + (((c * H + y) * w) as usize << 2);
      const y0 = max(0, py - y), y1 = min(kh, h + py - y);
      for (let X = 0; X < w; X += 16) {
        let a0 = b, a1 = b, a2 = b, a3 = b;
        for (let ky = y0; ky < y1; ky++) {
          let k = kc + (((ky * ci * kw) as usize) << 2), p = e + ((((y + ky - py) * pw + X) as usize) << 2);
          for (let i = 0; i < ci; i++) {
            for (let q: usize = 0; q < (kw as usize) << 2; q += 4) {
              const v = v128.load32_splat(k); k += 4; const s = p + q;
              a0 = f32x4.add(a0, f32x4.mul(v, v128.load(s))); a1 = f32x4.add(a1, f32x4.mul(v, v128.load(s, 16)));
              a2 = f32x4.add(a2, f32x4.mul(v, v128.load(s, 32))); a3 = f32x4.add(a3, f32x4.mul(v, v128.load(s, 48)));
            }
            p += ((h * pw) as usize) << 2;
          }
        }
        if (relu) { a0 = f32x4.max(a0, zero); a1 = f32x4.max(a1, zero); a2 = f32x4.max(a2, zero); a3 = f32x4.max(a3, zero); }
        const t = out + ((X as usize) << 2);
        if (X + 16 <= w) { v128.store(t, a0); v128.store(t, a1, 16); v128.store(t, a2, 32); v128.store(t, a3, 48); }
        else { v128.store(0, a0); v128.store(16, a1); v128.store(32, a2); v128.store(48, a3); memory.copy(t, 0, ((w - X) as usize) << 2); }
      }
    }
  }
}
