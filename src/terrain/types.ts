// ---------------------------------------------------------------------------
// Shared constants
// ---------------------------------------------------------------------------

/** Mean radius of the Earth in metres. */
export const EARTH_RADIUS = 6_371_000;

/** Default vertical scale factor applied to raw heightmap values (metres per unit). */
export const DEFAULT_HEIGHT_SCALE = 1.0;

/** Default horizontal scale factor (metres per pixel / sample). */
export const DEFAULT_HORIZONTAL_SCALE = 1.0;

/** Default sea-level cutoff value in normalised [0, 1] heightmap space. */
export const DEFAULT_SEA_LEVEL_VALUE = 0;

// ---------------------------------------------------------------------------
// Terrain descriptor types
// ---------------------------------------------------------------------------

/**
 * Bitmap terrain descriptor.
 * The terrain is represented as a raster heightmap (Float32Array, row-major,
 * values normalised to [0, 1]).
 */
export interface BitmapTerrainDescriptor {
  readonly type: "bitmap";
  /** Width of the heightmap in pixels. */
  readonly width: number;
  /** Height of the heightmap in pixels. */
  readonly height: number;
  /** Raw heightmap data, length === width * height, values in [0, 1]. */
  readonly data: Float32Array;
  /** Vertical scale: multiply by this to get elevation in metres. */
  readonly heightScale: number;
  /** Horizontal scale: metres per pixel. */
  readonly horizontalScale: number;
  /** Sea-level cutoff (normalised, 0–1). */
  readonly seaLevelValue: number;
  /** GPU-ready heightmap texture (set after uploadHeightmap is called). */
  readonly heightmapTexture: GPUTexture;
}

/**
 * Mesh terrain descriptor.
 * The terrain is represented as an explicit triangle mesh (ray-triangle
 * intersection via Möller–Trumbore).
 */
export interface MeshTerrainDescriptor {
  readonly type: "mesh";
  /** Flat array of triangle vertex positions: [x0,y0,z0, x1,y1,z1, x2,y2,z2, ...] */
  readonly vertices: Float32Array;
  /** Number of triangles. */
  readonly triangleCount: number;
  /** World-space bounding box: [minX, minY, maxX, maxY] */
  readonly bounds: readonly [number, number, number, number];
  /** Vertical scale: multiply by this to get elevation in metres. */
  readonly heightScale: number;
  /** Horizontal scale: metres per unit. */
  readonly horizontalScale: number;
  /** Sea-level cutoff (normalised, 0–1). */
  readonly seaLevelValue: number;
  /** GPU-ready mesh buffers (set after uploadMesh is called). */
  readonly meshBuffers: import("./mesh.ts").MeshGPUBuffers;
}

/**
 * Tagged union of all supported terrain descriptor types.
 */
export type TerrainDescriptor = BitmapTerrainDescriptor | MeshTerrainDescriptor;
