import { GPUBufferUsage } from "../gpu/constants.ts";

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export interface MeshConfig {
  /** Metres per elevation unit (raw pixel → metres). Default: 200.0 */
  heightScale: number;
  /** Metres per pixel (horizontal). Default: 100.0 */
  horizontalScale: number;
  /** Raw pixel value corresponding to sea level. Default: 0 */
  seaLevelValue: number;
  /** Mean planetary radius in metres. Default: 6_371_000 */
  planetRadius: number;
  /** When true, skip horizon calculation (φ_h = 0). Default: false */
  flatEarth: boolean;
  /** Spatial hash cell size in world units. Default: 800.0 (8px × 100m/px) */
  gridCellSize: number;
}

export const MESH_CONFIG_DEFAULTS: MeshConfig = {
  heightScale:     200.0,
  horizontalScale: 100.0,
  seaLevelValue:   0,
  planetRadius:    6_371_000,
  flatEarth:       false,
  gridCellSize:    800.0,
};

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export interface MeshTerrain {
  /** Packed vec3f triplets: tri i → floats [i*9 .. i*9+8] = v0.xyz v1.xyz v2.xyz */
  triangles:   Float32Array;
  triCount:    number;
  /** (w-1) * horizontalScale */
  worldWidth:  number;
  /** (h-1) * horizontalScale */
  worldHeight: number;
  cfg:         MeshConfig;
}

export interface GridHash {
  cellsX:      number;
  cellsY:      number;
  /** CSR offsets: length = cellsX * cellsY + 1. cellOffsets[i] = start in triIndices. */
  cellOffsets: Uint32Array;
  /** Concatenated triangle index lists for all cells. */
  triIndices:  Uint32Array;
}

export interface MeshGPUBuffers {
  /** STORAGE | COPY_DST — packed f32 triangle data */
  triangleBuffer: GPUBuffer;
  /** STORAGE | COPY_DST — u32 CSR offsets */
  cellOffsets:    GPUBuffer;
  /** STORAGE | COPY_DST — u32 triangle indices per cell */
  triIndices:     GPUBuffer;
  /** UNIFORM | COPY_DST — { cellsX: u32, cellsY: u32, cellSize: f32, triCount: u32 } */
  gridMeta:       GPUBuffer;
}

// ---------------------------------------------------------------------------
// Triangulation
// ---------------------------------------------------------------------------

/**
 * Convert a Float32Array heightmap into a flat triangle list (two triangles per
 * quad cell). Each triangle is stored as 9 floats: v0.xyz v1.xyz v2.xyz in
 * world-space metres.
 *
 *  worldX = col * cfg.horizontalScale
 *  worldY = row * cfg.horizontalScale
 *  elevZ  = (pixel - cfg.seaLevelValue) * cfg.heightScale
 */
export function triangulateHeightmap(
  data: Float32Array,
  w: number,
  h: number,
  cfg: MeshConfig = MESH_CONFIG_DEFAULTS,
): MeshTerrain {
  const cols = w - 1;
  const rows = h - 1;
  const triCount = cols * rows * 2;

  // 9 floats per triangle (3 vertices × vec3f)
  const triangles = new Float32Array(triCount * 9);

  const hScale  = cfg.heightScale;
  const hxScale = cfg.horizontalScale;
  const slv     = cfg.seaLevelValue;

  let out = 0;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      // Pixel indices for the four corners of this quad
      const i00 = row       * w + col;
      const i10 = row       * w + (col + 1);
      const i01 = (row + 1) * w + col;
      const i11 = (row + 1) * w + (col + 1);

      // World-space positions
      const x0 = col       * hxScale;
      const x1 = (col + 1) * hxScale;
      const y0 = row       * hxScale;
      const y1 = (row + 1) * hxScale;

      const z00 = (data[i00] - slv) * hScale;
      const z10 = (data[i10] - slv) * hScale;
      const z01 = (data[i01] - slv) * hScale;
      const z11 = (data[i11] - slv) * hScale;

      // Triangle 0: (col,row) → (col+1,row) → (col,row+1)
      triangles[out++] = x0; triangles[out++] = y0; triangles[out++] = z00;
      triangles[out++] = x1; triangles[out++] = y0; triangles[out++] = z10;
      triangles[out++] = x0; triangles[out++] = y1; triangles[out++] = z01;

      // Triangle 1: (col+1,row) → (col+1,row+1) → (col,row+1)
      triangles[out++] = x1; triangles[out++] = y0; triangles[out++] = z10;
      triangles[out++] = x1; triangles[out++] = y1; triangles[out++] = z11;
      triangles[out++] = x0; triangles[out++] = y1; triangles[out++] = z01;
    }
  }

  return {
    triangles,
    triCount,
    worldWidth:  cols * hxScale,
    worldHeight: rows * hxScale,
    cfg,
  };
}

// ---------------------------------------------------------------------------
// Grid spatial hash (CSR layout)
// ---------------------------------------------------------------------------

/**
 * Partition the triangle AABB list into a flat grid hash.
 * Each cell stores the list of triangle indices whose AABB overlaps the cell.
 */
export function buildGridHash(mesh: MeshTerrain): GridHash {
  const { triangles, triCount, worldWidth, worldHeight, cfg } = mesh;
  const cs = cfg.gridCellSize;

  const cellsX = Math.ceil(worldWidth  / cs);
  const cellsY = Math.ceil(worldHeight / cs);
  const numCells = cellsX * cellsY;

  // First pass: count how many triangles touch each cell
  const counts = new Uint32Array(numCells);

  for (let ti = 0; ti < triCount; ti++) {
    const base = ti * 9;
    // AABB over the triangle's x/y
    let minX = triangles[base];
    let maxX = minX;
    let minY = triangles[base + 1];
    let maxY = minY;

    for (let v = 1; v < 3; v++) {
      const vx = triangles[base + v * 3];
      const vy = triangles[base + v * 3 + 1];
      if (vx < minX) minX = vx;
      if (vx > maxX) maxX = vx;
      if (vy < minY) minY = vy;
      if (vy > maxY) maxY = vy;
    }

    const cxMin = Math.max(0, Math.floor(minX / cs));
    const cxMax = Math.min(cellsX - 1, Math.floor(maxX / cs));
    const cyMin = Math.max(0, Math.floor(minY / cs));
    const cyMax = Math.min(cellsY - 1, Math.floor(maxY / cs));

    for (let cy = cyMin; cy <= cyMax; cy++) {
      for (let cx = cxMin; cx <= cxMax; cx++) {
        counts[cy * cellsX + cx]++;
      }
    }
  }

  // Compute CSR offsets (prefix sum)
  const cellOffsets = new Uint32Array(numCells + 1);
  for (let i = 0; i < numCells; i++) {
    cellOffsets[i + 1] = cellOffsets[i] + counts[i];
  }

  const totalRefs = cellOffsets[numCells];
  const triIndices = new Uint32Array(totalRefs);

  // Second pass: fill in triangle indices
  const writeHead = new Uint32Array(numCells); // tracks fill position per cell
  for (let ti = 0; ti < triCount; ti++) {
    const base = ti * 9;
    let minX = triangles[base];
    let maxX = minX;
    let minY = triangles[base + 1];
    let maxY = minY;

    for (let v = 1; v < 3; v++) {
      const vx = triangles[base + v * 3];
      const vy = triangles[base + v * 3 + 1];
      if (vx < minX) minX = vx;
      if (vx > maxX) maxX = vx;
      if (vy < minY) minY = vy;
      if (vy > maxY) maxY = vy;
    }

    const cxMin = Math.max(0, Math.floor(minX / cs));
    const cxMax = Math.min(cellsX - 1, Math.floor(maxX / cs));
    const cyMin = Math.max(0, Math.floor(minY / cs));
    const cyMax = Math.min(cellsY - 1, Math.floor(maxY / cs));

    for (let cy = cyMin; cy <= cyMax; cy++) {
      for (let cx = cxMin; cx <= cxMax; cx++) {
        const cellIdx = cy * cellsX + cx;
        triIndices[cellOffsets[cellIdx] + writeHead[cellIdx]] = ti;
        writeHead[cellIdx]++;
      }
    }
  }

  return { cellsX, cellsY, cellOffsets, triIndices };
}

// ---------------------------------------------------------------------------
// GPU upload
// ---------------------------------------------------------------------------

/**
 * Upload mesh and grid hash to GPU buffers.
 */
export function uploadMesh(
  device: GPUDevice,
  mesh:   MeshTerrain,
  grid:   GridHash,
): MeshGPUBuffers {
  const STOR = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
  const UNI  = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;

  // Triangle buffer (f32 array)
  const triangleBuffer = device.createBuffer({
    size:  mesh.triangles.byteLength,
    usage: STOR,
  });
  device.queue.writeBuffer(triangleBuffer, 0, mesh.triangles);

  // Cell offsets (u32 CSR)
  const cellOffsetsBuffer = device.createBuffer({
    size:  grid.cellOffsets.byteLength,
    usage: STOR,
  });
  device.queue.writeBuffer(cellOffsetsBuffer, 0, grid.cellOffsets);

  // Triangle index list (u32)
  // Guard against empty triIndices (no triangles)
  const triIdxSize = Math.max(grid.triIndices.byteLength, 4);
  const triIndicesBuffer = device.createBuffer({
    size:  triIdxSize,
    usage: STOR,
  });
  if (grid.triIndices.byteLength > 0) {
    device.queue.writeBuffer(triIndicesBuffer, 0, grid.triIndices);
  }

  // Grid metadata uniform: cellsX, cellsY, cellSize, triCount (all u32 except cellSize=f32)
  const metaBuf = new ArrayBuffer(16);
  const metaU32 = new Uint32Array(metaBuf);
  const metaF32 = new Float32Array(metaBuf);
  metaU32[0] = grid.cellsX;
  metaU32[1] = grid.cellsY;
  metaF32[2] = mesh.cfg.gridCellSize;
  metaU32[3] = mesh.triCount;

  const gridMetaBuffer = device.createBuffer({
    size:  16,
    usage: UNI,
  });
  device.queue.writeBuffer(gridMetaBuffer, 0, metaBuf);

  return {
    triangleBuffer,
    cellOffsets: cellOffsetsBuffer,
    triIndices:  triIndicesBuffer,
    gridMeta:    gridMetaBuffer,
  };
}
