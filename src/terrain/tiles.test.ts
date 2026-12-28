import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeTerrarium,
  loadTerrain,
  metresPerSample,
  tileBlock,
  windowBounds,
  type FetchTile,
} from "./tiles.ts";

const SAMPLES = 256 * 256;

/** Reads the z, x and y numbers of a tile URL. */
const tileOf = (url: string): number[] =>
  url.replace(".png", "").split("/").slice(-3).map(Number);

/** Builds a tile whose samples all have the same elevation, a whole number of metres. */
function constantTile(metres: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(SAMPLES * 4);
  for (let k = 0; k < SAMPLES; k++) {
    rgba.set([128 + Math.floor(metres / 256), metres % 256, 0, 255], 4 * k);
  }
  return rgba;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("tileBlock", () => {
  it("contains the tile of the point", () => {
    const { x, y, zoom } = tileBlock(45.7, 6.85, 10);
    expect(zoom).toBe(10);
    expect([x, x + 1, x + 2, x + 3]).toContain(531);
    expect([y, y + 1, y + 2, y + 3]).toContain(365);
  });

  it("is centred on the nearest tile corner", () => {
    // Latitude 0, longitude 0 is the corner (512, 512) at zoom 10.
    // One tile spans 360 / 1024 = 0.352 degrees of longitude.
    expect(tileBlock(0, 0, 10)).toEqual({ x: 510, y: 510, zoom: 10 });
    expect(tileBlock(0, 0.17, 10).x).toBe(510);
    expect(tileBlock(0, 0.18, 10).x).toBe(511);
  });

  it("stays inside the tile grid near the poles", () => {
    expect(tileBlock(85, 0, 3).y).toBe(0);
    expect(tileBlock(-85, 0, 3).y).toBe(4);
  });

  it("rejects invalid values and names them", () => {
    expect(() => tileBlock(95, 0, 10)).toThrow(/latitude 95/);
    expect(() => tileBlock(-85.1, 0, 10)).toThrow(/latitude -85.1/);
    expect(() => tileBlock(NaN, 0, 10)).toThrow(/latitude NaN/);
    expect(() => tileBlock(0, 181, 10)).toThrow(/longitude 181/);
    expect(() => tileBlock(0, -Infinity, 10)).toThrow(/longitude -Infinity/);
    expect(() => tileBlock(0, 0, NaN)).toThrow(/zoom NaN/);
    expect(() => tileBlock(0, 0, 1)).toThrow(/zoom 1/);
  });
});

describe("windowBounds", () => {
  it("returns the edges of the central tiles", () => {
    // The central tiles are x 531 to 532 and y 364 to 365.
    const bounds = windowBounds(tileBlock(45.8326, 6.8652, 10));
    const northOfRow = (row: number): number =>
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / 1024))) * 180) / Math.PI;
    expect(Math.abs(bounds.west - 6.68)).toBeLessThan(0.001);
    expect(Math.abs(bounds.east - 7.383)).toBeLessThan(0.001);
    expect(Math.abs(bounds.north - northOfRow(364))).toBeLessThan(0.001);
    expect(Math.abs(bounds.south - northOfRow(366))).toBeLessThan(0.001);
    expect(bounds.north).toBeGreaterThan(45.8326);
    expect(bounds.south).toBeLessThan(45.8326);
  });

  it("does not wrap the longitudes at the 180° meridian", () => {
    const span = 360 / 1024;
    const east = windowBounds(tileBlock(0, 180, 10));
    expect(east.west).toBeCloseTo(180 - span, 10);
    expect(east.east).toBeCloseTo(180 + span, 10);
    const west = windowBounds(tileBlock(0, -180, 10));
    expect(west.west).toBeCloseTo(-180 - span, 10);
    expect(west.east).toBeCloseTo(-180 + span, 10);
  });
});

describe("metresPerSample", () => {
  it("follows the cosine of the latitude", () => {
    expect(metresPerSample(45.706, 10)).toBeGreaterThan(106.5);
    expect(metresPerSample(45.706, 10)).toBeLessThan(107.1);
  });
});

describe("decodeTerrarium", () => {
  it("returns metres, with negative elevations set to 0", () => {
    const elevations = decodeTerrarium(
      new Uint8ClampedArray([128, 0, 0, 255, 146, 80, 77, 255, 127, 0, 0, 255]),
    );
    expect(elevations).toHaveLength(3);
    expect(elevations[0]).toBe(0);
    expect(Math.abs(elevations[1] - 4688.3)).toBeLessThan(0.01);
    expect(elevations[2]).toBe(0);
  });
});

describe("loadTerrain", () => {
  it("places each tile at its offset in the heightmap", async () => {
    // The block at latitude 0, longitude 0, zoom 10 starts at tile (510, 510).
    // Tile (column, row) of the block has the constant elevation 1 + column + 4 * row.
    const fetchTile = vi.fn<FetchTile>(async (url) => {
      const [, x, y] = tileOf(url);
      return constantTile(1 + (x - 510) + 4 * (y - 510));
    });
    const terrain = await loadTerrain(0, 0, 10, fetchTile);
    const at = (i: number, j: number): number => terrain.data[j * terrain.width + i];

    expect(fetchTile).toHaveBeenCalledTimes(16);
    expect(fetchTile).toHaveBeenCalledWith(
      "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/10/510/510.png",
    );
    expect([terrain.width, terrain.height, terrain.data.length]).toEqual([1024, 1024, 1024 ** 2]);

    // Corners of the heightmap
    expect([at(0, 0), at(1023, 0), at(0, 1023), at(1023, 1023)]).toEqual([1, 4, 13, 16]);
    // Both sides of the first tile boundary on each axis
    expect([at(255, 0), at(256, 0), at(0, 255), at(0, 256)]).toEqual([1, 2, 1, 5]);

    // Corners of the window
    expect(terrain.window).toEqual({ x: 256, y: 256, width: 512, height: 512 });
    expect([at(256, 256), at(767, 256), at(256, 767), at(767, 767)]).toEqual([6, 7, 10, 11]);
  });

  it("keeps the order of the samples inside a tile", async () => {
    const tile = constantTile(0);
    tile[4 * (3 * 256 + 5) + 1] = 9; // column 5, row 3
    const { data } = await loadTerrain(0, 0, 10, async () => tile);
    expect(data[3 * 1024 + 5]).toBe(9);
    expect(data[(256 + 3) * 1024 + 512 + 5]).toBe(9);
    expect(data[5 * 1024 + 3]).toBe(0);
  });

  it("sets the geographic bounds of the window", async () => {
    const tile = constantTile(0);
    const { bounds } = await loadTerrain(45.8326, 6.8652, 10, async () => tile);
    expect(bounds).toEqual(windowBounds(tileBlock(45.8326, 6.8652, 10)));
    expect(bounds?.west).toBeCloseTo(6.68, 3);
    expect(bounds?.east).toBeCloseTo(7.383, 3);
  });

  it("uses the scale at the latitude of the block centre", async () => {
    const tile = constantTile(0);
    const equator = await loadTerrain(0.1, 0, 10, async () => tile);
    expect(equator.horizontalScale).toBeCloseTo(156543.03392 / 1024, 6);

    // At zoom 2 the block is the whole world, so its centre is the equator.
    const world = await loadTerrain(60, 0, 2, async () => tile);
    expect(world.horizontalScale).toBeCloseTo(156543.03392 / 4, 6);

    // The centre is at most half a tile, about 0.13 degrees, from the point.
    const alps = await loadTerrain(45.7, 6.85, 10, async () => tile);
    expect(Math.abs(alps.horizontalScale - metresPerSample(45.7, 10))).toBeLessThan(0.3);
  });

  it("wraps tile columns across the 180° meridian", async () => {
    const columns = new Set<number>();
    await loadTerrain(0, 180, 10, async (url) => {
      columns.add(tileOf(url)[1]);
      return constantTile(0);
    });
    expect([...columns].sort((a, b) => a - b)).toEqual([0, 1, 1022, 1023]);

    columns.clear();
    await loadTerrain(0, -180, 10, async (url) => {
      columns.add(tileOf(url)[1]);
      return constantTile(0);
    });
    expect([...columns].sort((a, b) => a - b)).toEqual([0, 1, 1022, 1023]);
  });

  it("names the failing tile when the tile fetcher rejects", async () => {
    const tile = constantTile(0);
    const fetchTile: FetchTile = async (url) => {
      if (url.endsWith("/10/511/512.png")) throw new Error("connection lost");
      return tile;
    };
    await expect(loadTerrain(0, 0, 10, fetchTile)).rejects.toThrow(
      /10\/511\/512: connection lost/,
    );
  });

  it("names the failing tile when the server answers with an error", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
    await expect(loadTerrain(0, 0, 10)).rejects.toThrow(/10\/510\/510: HTTP status 404/);
  });

  it("names the failing tile when it has the wrong size", async () => {
    await expect(
      loadTerrain(0, 0, 10, async () => new Uint8ClampedArray(4)),
    ).rejects.toThrow(/10\/510\/510: the tile has 1 samples/);
  });

  it("does not fetch anything when the latitude is invalid", async () => {
    const fetchTile = vi.fn<FetchTile>();
    await expect(loadTerrain(95, 0, 10, fetchTile)).rejects.toThrow(/latitude 95/);
    expect(fetchTile).not.toHaveBeenCalled();
  });
});
