import { describe, expect, it } from "vitest";
import { colorBounds, colorPosition } from "./compositor.ts";

describe("colorPosition", () => {
  const bounds = { low: 1, high: 10_000 };

  it("maps the bounds to 0 and 1 on both scales", () => {
    for (const scale of ["linear", "logarithmic"] as const) {
      expect(colorPosition(bounds.low, bounds, scale)).toBe(0);
      expect(colorPosition(bounds.high, bounds, scale)).toBe(1);
    }
  });

  it("gives values outside the bounds the colour of the nearest bound", () => {
    for (const scale of ["linear", "logarithmic"] as const) {
      expect(colorPosition(0, bounds, scale)).toBe(0);
      expect(colorPosition(1e9, bounds, scale)).toBe(1);
    }
  });

  it("places equal ratios at equal distances on the logarithmic scale", () => {
    expect(colorPosition(10, bounds, "logarithmic")).toBeCloseTo(0.25, 10);
    expect(colorPosition(100, bounds, "logarithmic")).toBeCloseTo(0.5, 10);
    expect(colorPosition(1000, bounds, "logarithmic")).toBeCloseTo(0.75, 10);
  });

  it("places equal differences at equal distances on the linear scale", () => {
    expect(colorPosition(5000.5, bounds, "linear")).toBeCloseTo(0.5, 10);
  });

  it("returns 0 when the bounds have no span", () => {
    expect(colorPosition(3, { low: 3, high: 3 }, "linear")).toBe(0);
    expect(colorPosition(3, { low: 3, high: 3 }, "logarithmic")).toBe(0);
    expect(colorPosition(0, { low: 0, high: 0 }, "logarithmic")).toBe(0);
  });
});

describe("colorBounds", () => {
  it("returns the 1st and the 99th percentile", () => {
    // The values 0 to 1000: one very low and one very high value do not move the bounds.
    const values = Float32Array.from({ length: 1001 }, (_, i) => i);
    values[0] = -1e6;
    values[1000] = 1e6;
    expect(colorBounds(values, "linear")).toEqual({ low: 10, high: 990 });
  });

  it("keeps the logarithmic scale within four decades", () => {
    const values = Float32Array.from({ length: 1001 }, (_, i) => (i < 500 ? 0 : 50));
    const bounds = colorBounds(values, "logarithmic");
    expect(bounds.high).toBe(50);
    expect(bounds.low).toBeCloseTo(0.005, 9);
    expect(colorBounds(values, "linear").low).toBe(0);
  });

  it("does not change the values it receives", () => {
    const values = Float32Array.from([3, 1, 2]);
    colorBounds(values, "linear");
    expect(Array.from(values)).toEqual([3, 1, 2]);
  });
});
