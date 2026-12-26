import type { PanoramaParams } from "./params.ts";

/** Koschmieder constant, -ln(0.02) rounded as in MODEL.md §1.4. */
const KOSCHMIEDER = 3.912;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

/**
 * Computes the panorama quality Q of one pixel, in square metres (MODEL.md §4).
 *
 * @param heightmap Raw elevations, row-major. Sample (i, j) is at world position
 *                  (i * horizontalScale, j * horizontalScale).
 * @param width     Samples per row, at least 2
 * @param height    Number of rows, at least 2
 * @param px        Observer column
 * @param py        Observer row
 */
export function panoramaQuality(
  heightmap: Float32Array,
  width: number,
  height: number,
  px: number,
  py: number,
  params: PanoramaParams,
): number {
  const { horizontalScale, radialStep, azimuthSamples } = params;
  const maxX = (width - 1) * horizontalScale;
  const maxY = (height - 1) * horizontalScale;

  const sampleAt = (i: number, j: number): number =>
    (heightmap[j * width + i] - params.seaLevelValue) * params.heightScale;

  /** Bilinear elevation in metres. Positions outside the tile are clamped to its edge. */
  const elevationAt = (x: number, y: number): number => {
    const u = clamp(x / horizontalScale, 0, width - 1);
    const v = clamp(y / horizontalScale, 0, height - 1);
    const i = Math.min(Math.floor(u), width - 2);
    const j = Math.min(Math.floor(v), height - 2);
    const fu = u - i;
    const fv = v - j;
    const near = sampleAt(i, j) * (1 - fu) + sampleAt(i + 1, j) * fu;
    const far = sampleAt(i, j + 1) * (1 - fu) + sampleAt(i + 1, j + 1) * fu;
    return near * (1 - fv) + far * fv;
  };

  /** Central differences. The span is shorter where a neighbour is clamped to the edge. */
  const gradientAt = (x: number, y: number): [number, number] => {
    const x0 = Math.max(x - horizontalScale, 0);
    const x1 = Math.min(x + horizontalScale, maxX);
    const y0 = Math.max(y - horizontalScale, 0);
    const y1 = Math.min(y + horizontalScale, maxY);
    return [
      (elevationAt(x1, y) - elevationAt(x0, y)) / (x1 - x0),
      (elevationAt(x, y1) - elevationAt(x, y0)) / (y1 - y0),
    ];
  };

  const observerX = px * horizontalScale;
  const observerY = py * horizontalScale;
  const eyeZ = elevationAt(observerX, observerY) + params.eyeHeight;
  const beta = KOSCHMIEDER / params.visualRange; // 0 when visualRange is Infinity
  const dTheta = (2 * Math.PI) / azimuthSamples;
  let quality = 0;

  for (let a = 0; a < azimuthSamples; a++) {
    const theta = (a + 0.5) * dTheta;
    const cx = Math.cos(theta);
    const cy = Math.sin(theta);
    let maxSlope = -Infinity;

    for (let step = 0; ; step++) {
      const rho = (step + 0.5) * radialStep;
      const x = observerX + cx * rho;
      const y = observerY + cy * rho;
      if (x < 0 || x > maxX || y < 0 || y > maxY) break;

      const drop = params.flatEarth ? 0 : (rho * rho) / (2 * params.planetRadius);
      const dz = elevationAt(x, y) - drop - eyeZ;
      const slope = dz / rho;
      if (slope <= maxSlope) continue; // hidden by nearer terrain
      maxSlope = slope;

      const r = Math.hypot(rho, dz);
      const [hx, hy] = gradientAt(x, y);
      const facing = Math.max(0, (cx * rho * hx + cy * rho * hy - dz) / r);
      quality += facing * Math.exp(-beta * r) * rho * radialStep * dTheta;
    }
  }

  return quality;
}
