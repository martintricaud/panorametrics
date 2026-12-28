/**
 * Geographic edges of an area, in degrees.
 * `west` and `east` can be outside [-180, 180] when the area crosses the 180° meridian.
 */
export type GeoBounds = { north: number; south: number; west: number; east: number };

/** A heightmap with its scale, and the part of it for which Q is computed and displayed. */
export type Terrain = {
  /** Elevations in metres, row-major. Row 0 is the northern edge. */
  data: Float32Array;
  /** Samples per row. */
  width: number;
  /** Number of rows. */
  height: number;
  /** Metres between neighbouring samples. */
  horizontalScale: number;
  /** Rectangle of samples for which Q is computed and displayed. */
  window: { x: number; y: number; width: number; height: number };
  /** Geographic edges of the window. A terrain without geographic position has none. */
  bounds?: GeoBounds;
};
