import { describe, expect, it } from "vitest";
import { generateHeightmap } from "./noise.ts";

/** Pearson correlation between two fields of the same length. */
function correlation(a: Float32Array, b: Float32Array): number {
  const mean = (v: Float32Array): number => v.reduce((sum, x) => sum + x, 0) / v.length;
  const ma = mean(a);
  const mb = mean(b);
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < a.length; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return sab / Math.sqrt(saa * sbb);
}

describe("generateHeightmap", () => {
  it("returns the same terrain for the same seed", () => {
    expect(generateHeightmap(64, 64, 42)).toEqual(generateHeightmap(64, 64, 42));
  });

  it("returns unrelated terrains for different seeds", () => {
    const a = generateHeightmap(64, 64, 1);
    const b = generateHeightmap(64, 64, 2);
    expect(Math.abs(correlation(a, b))).toBeLessThan(0.5);
  });

  it("returns values that cover [0, 1]", () => {
    const field = generateHeightmap(64, 64, 7);
    expect(Math.min(...field)).toBeCloseTo(0, 6);
    expect(Math.max(...field)).toBeCloseTo(1, 6);
  });
});
