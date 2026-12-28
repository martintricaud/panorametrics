/** Koschmieder export constant, -ln(0.02) rounded as in MODEL.md §1.4. */
export const KOSCHMIEDER = 3.912;

/**
 * Parameters of the panorama quality model (MODEL.md §3). All lengths are in metres.
 * The elevations and the horizontal scale belong to the `Terrain`.
 */
export type PanoramaParams = {
  /** Planet radius used for the curvature drop. */
  planetRadius: number;
  /** When true, the curvature drop is 0. */
  flatEarth: boolean;
  /** Height of the eye above the ground. */
  eyeHeight: number;
  /** Distance at which contrast falls to 2%. Infinity disables atmospheric damping. */
  visualRange: number;
  /** Number of azimuths swept around the observer. */
  azimuthSamples: number;
  /** Distance between samples along one azimuth. */
  radialStep: number;
};

/** Defaults of MODEL.md §3, with the radial step and azimuth count of the generated terrain. */
export const DEFAULT_PARAMS: Readonly<PanoramaParams> = {
  planetRadius: 6_371_000,
  flatEarth: false,
  eyeHeight: 1.7,
  visualRange: 50_000,
  azimuthSamples: 90,
  radialStep: 100,
};
