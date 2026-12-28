import type { GeoBounds, Terrain } from "./terrain.ts";

const TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";

/** Samples per side of one tile. */
const TILE_SIZE = 256;

/** Tiles per side of a block. */
const BLOCK_TILES = 4;

/** Samples per side of a block. */
const BLOCK_SIZE = BLOCK_TILES * TILE_SIZE;

/** Metres per sample at the equator at zoom 0, in Web Mercator with 256-sample tiles. */
const EQUATOR_METRES_PER_SAMPLE = 156543.03392;

const MAX_LATITUDE = 85;
const MAX_LONGITUDE = 180;

/** Smallest zoom at which the world is as large as a block. */
const MIN_ZOOM = 2;

/**
 * A block of 4×4 tiles, identified by its north-western tile.
 * `x` can be outside [0, 2^zoom - 1] when the block crosses the 180° meridian.
 */
export type TileBlock = { x: number; y: number; zoom: number };

/** Returns the RGBA bytes of the tile at a URL, 4 per sample, row-major. */
export type FetchTile = (url: string) => Promise<Uint8ClampedArray>;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

function requireWithin(name: string, value: number, limit: number): void {
  // The negated form also rejects NaN.
  if (!(Math.abs(value) <= limit)) {
    throw new RangeError(`Invalid ${name} ${value}: it must be between -${limit} and ${limit}`);
  }
}

/**
 * Returns the block whose centre is the tile corner nearest to a point given in degrees.
 * Near the northern and southern limits, the block is shifted to stay inside the tile grid.
 */
export function tileBlock(latitude: number, longitude: number, zoom: number): TileBlock {
  requireWithin("latitude", latitude, MAX_LATITUDE);
  requireWithin("longitude", longitude, MAX_LONGITUDE);
  if (!Number.isInteger(zoom) || zoom < MIN_ZOOM) {
    throw new RangeError(`Invalid zoom ${zoom}: it must be an integer of at least ${MIN_ZOOM}`);
  }

  const tiles = 2 ** zoom;
  const tileX = ((longitude + 180) / 360) * tiles;
  const tileY = ((1 - Math.asinh(Math.tan(toRadians(latitude))) / Math.PI) / 2) * tiles;
  const y = Math.round(tileY) - BLOCK_TILES / 2;
  return {
    x: Math.round(tileX) - BLOCK_TILES / 2,
    y: Math.min(Math.max(y, 0), tiles - BLOCK_TILES),
    zoom,
  };
}

/** Ground distance in metres between neighbouring samples at a latitude in degrees. */
export function metresPerSample(latitude: number, zoom: number): number {
  return (EQUATOR_METRES_PER_SAMPLE * Math.cos(toRadians(latitude))) / 2 ** zoom;
}

/** Longitude in degrees of the western edge of a tile column. It is not wrapped. */
function columnLongitude(column: number, zoom: number): number {
  return (column / 2 ** zoom) * 360 - 180;
}

/** Latitude in degrees of the northern edge of a tile row. */
function rowLatitude(row: number, zoom: number): number {
  const mercatorY = Math.PI * (1 - (2 * row) / 2 ** zoom);
  return (Math.atan(Math.sinh(mercatorY)) * 180) / Math.PI;
}

/**
 * Returns the geographic edges in degrees of the central 2×2 tiles of a block.
 * The longitudes are not wrapped. They can be outside [-180, 180] when the block crosses
 * the 180° meridian, and `west` is always smaller than `east`.
 */
export function windowBounds({ x, y, zoom }: TileBlock): GeoBounds {
  return {
    north: rowLatitude(y + 1, zoom),
    south: rowLatitude(y + 3, zoom),
    west: columnLongitude(x + 1, zoom),
    east: columnLongitude(x + 3, zoom),
  };
}

/**
 * Converts Terrarium RGBA bytes to elevations in metres, one per sample.
 * Negative elevations become 0, because the tiles encode the sea floor and the visible
 * surface of the sea is at 0 m.
 */
export function decodeTerrarium(rgba: Uint8ClampedArray): Float32Array {
  const elevations = new Float32Array(rgba.length / 4);
  for (let k = 0; k < elevations.length; k++) {
    const metres = rgba[4 * k] * 256 + rgba[4 * k + 1] + rgba[4 * k + 2] / 256 - 32768;
    elevations[k] = Math.max(0, metres);
  }
  return elevations;
}

/** Downloads a tile and decodes its PNG without colour conversion. Requires a browser. */
async function fetchTileInBrowser(url: string): Promise<Uint8ClampedArray> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP status ${response.status}`);

  const bitmap = await createImageBitmap(await response.blob(), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext("2d");
  if (!context) throw new Error("The browser did not provide a 2D canvas context");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return context.getImageData(0, 0, width, height).data;
}

/**
 * Loads the 4×4 block of tiles around a point given in degrees.
 * The window of the terrain is the central half of the block on each axis.
 * The promise rejects when one tile fails, with a message that names the tile as z/x/y.
 */
export async function loadTerrain(
  latitude: number,
  longitude: number,
  zoom: number,
  fetchTile: FetchTile = fetchTileInBrowser,
): Promise<Terrain> {
  const block = tileBlock(latitude, longitude, zoom);
  const tiles = 2 ** zoom;
  const data = new Float32Array(BLOCK_SIZE * BLOCK_SIZE);

  const placeTile = async (column: number, row: number): Promise<void> => {
    const x = (block.x + column + tiles) % tiles;
    const name = `${zoom}/${x}/${block.y + row}`;
    try {
      const elevations = decodeTerrarium(await fetchTile(`${TILE_URL}/${name}.png`));
      if (elevations.length !== TILE_SIZE * TILE_SIZE) {
        throw new Error(`the tile has ${elevations.length} samples`);
      }
      for (let j = 0; j < TILE_SIZE; j++) {
        const samples = elevations.subarray(j * TILE_SIZE, (j + 1) * TILE_SIZE);
        data.set(samples, (row * TILE_SIZE + j) * BLOCK_SIZE + column * TILE_SIZE);
      }
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`Failed to load tile ${name}: ${reason}`, { cause });
    }
  };

  await Promise.all(
    Array.from({ length: BLOCK_TILES ** 2 }, (_, k) =>
      placeTile(k % BLOCK_TILES, Math.floor(k / BLOCK_TILES)),
    ),
  );

  return {
    data,
    width: BLOCK_SIZE,
    height: BLOCK_SIZE,
    horizontalScale: metresPerSample(rowLatitude(block.y + BLOCK_TILES / 2, zoom), zoom),
    window: {
      x: BLOCK_SIZE / 4,
      y: BLOCK_SIZE / 4,
      width: BLOCK_SIZE / 2,
      height: BLOCK_SIZE / 2,
    },
    bounds: windowBounds(block),
  };
}
