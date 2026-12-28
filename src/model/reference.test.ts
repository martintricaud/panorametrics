import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type PanoramaParams } from "./params.ts";
import { equivalentDistance, panoramaQuality } from "./reference.ts";

const SIZE = 201;
const CENTRE = 100;

/** Metres between neighbouring samples. */
const HORIZONTAL_SCALE = 100;

/** Curvature and damping are disabled. */
const PARAMS: PanoramaParams = {
  ...DEFAULT_PARAMS,
  flatEarth: true,
  visualRange: Infinity,
  azimuthSamples: 360,
};

const plain = new Float32Array(SIZE * SIZE);

/** Builds a heightmap in metres whose elevation depends only on the column. */
const terrainFromColumns = (elevation: (i: number) => number): Float32Array =>
  Float32Array.from({ length: SIZE * SIZE }, (_, k) => elevation(k % SIZE));

const qualityAtCentre = (
  heightmap: Float32Array,
  overrides: Partial<PanoramaParams> = {},
): number =>
  panoramaQuality(
    { data: heightmap, width: SIZE, height: SIZE, horizontalScale: HORIZONTAL_SCALE },
    CENTRE,
    CENTRE,
    { ...PARAMS, ...overrides },
  );

describe("panoramaQuality", () => {
  it("equals the Cartesian cell sum on a flat plain", () => {
    const { eyeHeight } = PARAMS;
    let expected = 0;
    for (let j = 0; j < SIZE - 1; j++) {
      for (let i = 0; i < SIZE - 1; i++) {
        const dx = (i + 0.5 - CENTRE) * HORIZONTAL_SCALE;
        const dy = (j + 0.5 - CENTRE) * HORIZONTAL_SCALE;
        expected += (eyeHeight / Math.hypot(dx, dy, eyeHeight)) * HORIZONTAL_SCALE ** 2;
      }
    }

    const ratio = qualityAtCentre(plain) / expected;
    expect(ratio).toBeGreaterThan(0.98);
    expect(ratio).toBeLessThan(1.02);
  });

  it("ignores terrain hidden behind a ridge", () => {
    // The ridge is 10 m high. Its flat top covers columns 115 to 120, and the far edge
    // of the top is the crest line. The low height keeps the hidden plain a significant
    // share of the total, so that a missing visibility test changes Q by more than 2%.
    const CREST = 120;
    const ridge = (i: number): number =>
      Math.max(0, Math.min(10, (i - 110) * 2, (CREST + 5 - i) * 2));

    const complete = qualityAtCentre(terrainFromColumns(ridge));
    const lowered = qualityAtCentre(
      terrainFromColumns((i) => (i > CREST ? -10_000 : ridge(i))),
    );

    const ratio = complete / lowered;
    expect(ratio).toBeGreaterThan(0.98);
    expect(ratio).toBeLessThan(1.02);
  });

  it("applies no damping when the visual range is infinite", () => {
    // With the largest finite range, beta * r is about 1e-304 and the transmittance is 1.
    expect(qualityAtCentre(plain, { visualRange: Infinity })).toBe(
      qualityAtCentre(plain, { visualRange: Number.MAX_VALUE }),
    );
  });

  it("decreases when the visual range decreases", () => {
    const undamped = qualityAtCentre(plain);
    const clear = qualityAtCentre(plain, { visualRange: 50_000 });
    const haze = qualityAtCentre(plain, { visualRange: 10_000 });
    expect(clear).toBeLessThan(undamped);
    expect(haze).toBeLessThan(clear);
    expect(haze).toBeGreaterThan(0);
  });

  it("doubles on a flat plain when the eye height doubles", () => {
    const ratio =
      qualityAtCentre(plain, { eyeHeight: 3.4 }) /
      qualityAtCentre(plain, { eyeHeight: 1.7 });
    expect(ratio).toBeGreaterThan(1.9);
    expect(ratio).toBeLessThan(2.1);
  });
});

describe("equivalentDistance", () => {
  it("returns the radius of the sphere that gives the same Q without atmosphere", () => {
    // A sphere of radius 2 km seen from its centre has Q = 4 * pi * r^2.
    expect(equivalentDistance(4 * Math.PI * 2000 ** 2)).toBeCloseTo(2000, 6);
  });

  it("returns 0 when no terrain is visible", () => {
    expect(equivalentDistance(0)).toBe(0);
  });
});
