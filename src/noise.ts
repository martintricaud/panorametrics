import { createNoise2D } from "simplex-noise";

/**
 * Generates a heightmap using fractal Brownian motion (fBm) with simplex noise.
 * Output values are normalised to [0, 1].
 *
 * @param width  Width in pixels
 * @param height Height in pixels
 * @param seed   Optional seed value (used as a numeric perturbation to vary noise origin)
 * @returns Float32Array of length width * height, row-major, values in [0, 1]
 */
export function generateHeightmap(
  width: number,
  height: number,
  seed: number = 0,
): Float32Array {
  const noise2D = createNoise2D(() => seed / 1e9);

  const OCTAVES = 5;
  const PERSISTENCE = 0.5; // amplitude halves each octave
  const LACUNARITY = 2.0; // frequency doubles each octave
  const BASE_SCALE = 3.0; // overall zoom — larger = more zoomed-in terrain

  const out = new Float32Array(width * height);
  let globalMin = Infinity;
  let globalMax = -Infinity;

  // First pass: compute raw fBm values
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let value = 0.0;
      let amplitude = 1.0;
      let frequency = 1.0;
      let maxAmplitude = 0.0;

      for (let oct = 0; oct < OCTAVES; oct++) {
        const nx = ((x / width) * BASE_SCALE * frequency) + seed * 0.001 * frequency;
        const ny = ((y / height) * BASE_SCALE * frequency) + seed * 0.001 * frequency;
        value += noise2D(nx, ny) * amplitude;
        maxAmplitude += amplitude;
        amplitude *= PERSISTENCE;
        frequency *= LACUNARITY;
      }

      // Normalise to [-1, 1] range based on max possible amplitude
      const normalised = value / maxAmplitude;
      out[y * width + x] = normalised;

      if (normalised < globalMin) globalMin = normalised;
      if (normalised > globalMax) globalMax = normalised;
    }
  }

  // Second pass: remap from [globalMin, globalMax] to [0, 1]
  const range = globalMax - globalMin;
  const invRange = range > 0 ? 1.0 / range : 1.0;
  for (let i = 0; i < out.length; i++) {
    out[i] = (out[i] - globalMin) * invRange;
  }

  return out;
}
