/** Koschmieder export constant, -ln(0.02) rounded as in MODEL.md §1.4. */
export const KOSCHMIEDER = 3.912;

/** Parameters of the panorama quality model (MODEL.md §3). All lengths are in metres. */
export type PanoramaParams = {
  /** Metres per raw elevation unit. */
  heightScale: number;
  /** Metres between neighbouring heightmap samples. */
  horizontalScale: number;
  /** Raw elevation value that corresponds to 0 m above sea level. */
  seaLevelValue: number;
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

/** Defaults of MODEL.md §3, with the scales and azimuth count of the demo terrain. */
export const DEFAULT_PARAMS: Readonly<PanoramaParams> = {
  heightScale: 200,
  horizontalScale: 100,
  seaLevelValue: 0,
  planetRadius: 6_371_000,
  flatEarth: false,
  eyeHeight: 1.7,
  visualRange: 50_000,
  azimuthSamples: 90,
  radialStep: 100,
};
