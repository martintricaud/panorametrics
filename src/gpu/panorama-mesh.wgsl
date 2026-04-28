// panorama-mesh.wgsl
// Compute shader: one thread per output pixel.
// Computes panorama quality Q(P) via ray-triangle intersection (Möller–Trumbore)
// with a grid spatial hash for acceleration.

struct Uniforms {
  width:            u32,
  height:           u32,
  heightScale:      f32,
  horizontalScale:  f32,
  seaLevelValue:    f32,
  planetRadius:     f32,
  azimuthSamples:   u32,
  elevationSamples: u32,
  flatEarth:        u32,   // 0 = false, 1 = true
}

struct GridMeta {
  cellsX:   u32,
  cellsY:   u32,
  cellSize: f32,
  triCount: u32,
}

@group(0) @binding(0) var<uniform>          u           : Uniforms;
@group(0) @binding(1) var                   output      : texture_storage_2d<rgba32float, write>;
@group(0) @binding(2) var<storage, read>    triangles   : array<f32>;
@group(0) @binding(3) var<storage, read>    cellOffsets : array<u32>;
@group(0) @binding(4) var<storage, read>    triIndices  : array<u32>;
@group(0) @binding(5) var<uniform>          grid        : GridMeta;

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

fn smoothstep_f(t: f32) -> f32 {
  let tc = clamp(t, 0.0, 1.0);
  return tc * tc * (3.0 - 2.0 * tc);
}

// ---------------------------------------------------------------------------
// Möller–Trumbore ray–triangle intersection
// ---------------------------------------------------------------------------

struct MTHit {
  hit:    bool,
  t:      f32,
  normal: vec3f,
}

fn moller_trumbore(ro: vec3f, rd: vec3f, v0: vec3f, v1: vec3f, v2: vec3f) -> MTHit {
  let edge1 = v1 - v0;
  let edge2 = v2 - v0;
  let h     = cross(rd, edge2);
  let a     = dot(edge1, h);

  if abs(a) < 1e-7 {
    return MTHit(false, 0.0, vec3f(0.0));
  }

  let f = 1.0 / a;
  let s = ro - v0;
  let uv = f * dot(s, h);

  if uv < 0.0 || uv > 1.0 {
    return MTHit(false, 0.0, vec3f(0.0));
  }

  let q  = cross(s, edge1);
  let vv = f * dot(rd, q);

  if vv < 0.0 || uv + vv > 1.0 {
    return MTHit(false, 0.0, vec3f(0.0));
  }

  let t = f * dot(edge2, q);

  if t < 1e-4 {
    return MTHit(false, 0.0, vec3f(0.0));
  }

  let n      = normalize(cross(edge1, edge2));
  // Ensure normal faces toward ray origin
  let normal = select(n, -n, dot(n, rd) > 0.0);
  return MTHit(true, t, normal);
}

// ---------------------------------------------------------------------------
// Load triangle vertices from flat storage buffer
// ---------------------------------------------------------------------------

fn load_vertex(tri: u32, vert: u32) -> vec3f {
  let base = tri * 9u + vert * 3u;
  return vec3f(triangles[base], triangles[base + 1u], triangles[base + 2u]);
}

// ---------------------------------------------------------------------------
// Vertical downward ray: find elevation at (worldX, worldY)
// Tests triangles in the cell that contains the query point.
// ---------------------------------------------------------------------------

fn vertical_ray_intersect(worldX: f32, worldY: f32) -> f32 {
  let cx = u32(worldX / grid.cellSize);
  let cy = u32(worldY / grid.cellSize);

  if cx >= grid.cellsX || cy >= grid.cellsY {
    return 0.0;
  }

  let cellIdx  = cy * grid.cellsX + cx;
  let startIdx = cellOffsets[cellIdx];
  let endIdx   = cellOffsets[cellIdx + 1u];

  // Vertical downward ray: origin above, dir = (0,0,-1)
  let ro = vec3f(worldX, worldY, 1e7);
  let rd = vec3f(0.0, 0.0, -1.0);

  var bestT  = -1.0;

  for (var i = startIdx; i < endIdx; i++) {
    let ti = triIndices[i];
    let v0 = load_vertex(ti, 0u);
    let v1 = load_vertex(ti, 1u);
    let v2 = load_vertex(ti, 2u);
    let hit = moller_trumbore(ro, rd, v0, v1, v2);
    if hit.hit {
      if bestT < 0.0 || hit.t < bestT {
        bestT = hit.t;
      }
    }
  }

  if bestT >= 0.0 {
    // ro.z + rd.z * t = 1e7 - bestT
    return 1e7 - bestT;
  }

  return 0.0;
}

// ---------------------------------------------------------------------------
// DDA grid traversal for a ray
// ---------------------------------------------------------------------------

struct RayHit {
  hit:      bool,
  cosAlpha: f32,
}

fn ray_scene_intersect(
  origin:    vec3f,
  dir:       vec3f,
  horizDist: f32,
) -> RayHit {
  let cs = grid.cellSize;
  let worldWidth  = f32(grid.cellsX) * cs;
  let worldHeight = f32(grid.cellsY) * cs;

  // Initialise DDA
  var cx = i32(origin.x / cs);
  var cy = i32(origin.y / cs);

  // Direction in grid cells per unit horizontal distance
  let hLen = max(sqrt(dir.x * dir.x + dir.y * dir.y), 1e-10);

  let stepX  = select(-1, 1, dir.x > 0.0);
  let stepY  = select(-1, 1, dir.y > 0.0);

  // tMax: distance along ray until first cell boundary crossing
  var tMaxX: f32;
  var tMaxY: f32;
  var tDeltaX: f32;
  var tDeltaY: f32;

  if abs(dir.x) < 1e-10 {
    tMaxX   = 1e30;
    tDeltaX = 1e30;
  } else {
    let cellEdgeX = select(f32(cx) * cs, f32(cx + 1) * cs, dir.x > 0.0);
    tMaxX   = (cellEdgeX - origin.x) / dir.x;
    tDeltaX = cs / abs(dir.x);
  }

  if abs(dir.y) < 1e-10 {
    tMaxY   = 1e30;
    tDeltaY = 1e30;
  } else {
    let cellEdgeY = select(f32(cy) * cs, f32(cy + 1) * cs, dir.y > 0.0);
    tMaxY   = (cellEdgeY - origin.y) / dir.y;
    tDeltaY = cs / abs(dir.y);
  }

  var bestT      = -1.0;
  var bestNormal = vec3f(0.0, 0.0, 1.0);

  let maxCells = i32(grid.cellsX) + i32(grid.cellsY) + 4;

  var tEntry = 0.0;   // horizontal distance at entry of current cell

  for (var step = 0; step < maxCells; step++) {
    // Check if the cell entry has already exceeded the horizon distance
    // (use entry t so we don't skip the last cell that straddles the horizon)
    if tEntry * hLen > horizDist {
      break;
    }

    let tExit = min(tMaxX, tMaxY);

    if cx >= 0 && cy >= 0 && u32(cx) < grid.cellsX && u32(cy) < grid.cellsY {
      let cellIdx  = u32(cy) * grid.cellsX + u32(cx);
      let startIdx = cellOffsets[cellIdx];
      let endIdx   = cellOffsets[cellIdx + 1u];

      for (var i = startIdx; i < endIdx; i++) {
        let ti  = triIndices[i];
        let v0  = load_vertex(ti, 0u);
        let v1  = load_vertex(ti, 1u);
        let v2  = load_vertex(ti, 2u);
        let hit = moller_trumbore(origin, dir, v0, v1, v2);
        if hit.hit && hit.t * hLen < horizDist {
          if bestT < 0.0 || hit.t < bestT {
            bestT      = hit.t;
            bestNormal = hit.normal;
          }
        }
      }
    }

    // Step to next cell
    tEntry = tExit;   // update entry t for next iteration
    if tMaxX < tMaxY {
      tMaxX += tDeltaX;
      cx    += stepX;
    } else {
      tMaxY += tDeltaY;
      cy    += stepY;
    }

    // Early exit if we've passed the best hit (and left the cell it's in)
    if bestT >= 0.0 && min(tMaxX, tMaxY) > bestT + cs * 2.0 {
      break;
    }

    // Exit if out of world bounds with no pending hit
    if cx < 0 || cy < 0 || u32(cx) >= grid.cellsX || u32(cy) >= grid.cellsY {
      // Handle virtual terrain extension beyond the grid
      if bestT < 0.0 {
        // Try virtual extension: ease boundary elevation to 0
        let t = min(tMaxX, tMaxY);
        let sampleX = origin.x + dir.x * t;
        let sampleY = origin.y + dir.y * t;

        let bx    = clamp(sampleX, 0.0, worldWidth  - 1.0);
        let by    = clamp(sampleY, 0.0, worldHeight - 1.0);
        let bcx   = u32(bx / cs);
        let bcy   = u32(by / cs);
        let bcxC  = clamp(bcx, 0u, grid.cellsX - 1u);
        let bcyC  = clamp(bcy, 0u, grid.cellsY - 1u);

        let bCellIdx  = bcyC * grid.cellsX + bcxC;
        let bStart    = cellOffsets[bCellIdx];
        let bEnd      = cellOffsets[bCellIdx + 1u];
        var h_boundary = 0.0;
        var hitCount   = 0u;
        for (var bi = bStart; bi < bEnd; bi++) {
          let bti  = triIndices[bi];
          let bv0  = load_vertex(bti, 0u);
          let bv1  = load_vertex(bti, 1u);
          let bv2  = load_vertex(bti, 2u);
          // Average z of the 3 vertices as boundary height
          h_boundary += (bv0.z + bv1.z + bv2.z) / 3.0;
          hitCount++;
        }
        if hitCount > 0u {
          h_boundary /= f32(hitCount);
        }

        // d_boundary: horizontal distance to where ray exits grid
        let ox = origin.x;
        let oy = origin.y;
        let bdx = bx - ox;
        let bdy = by - oy;
        let d_boundary = sqrt(bdx * bdx + bdy * bdy);

        // Virtual terrain march in the extension zone
        let EXT_STEPS = 32;
        for (var es = 0; es < EXT_STEPS; es++) {
          let frac = f32(es + 1) / f32(EXT_STEPS);
          let d    = d_boundary + frac * (horizDist - d_boundary);
          let pv   = origin + dir * (d / hLen);

          let extT = (d - d_boundary) / max(horizDist - d_boundary, 1e-6);
          let h_ext = h_boundary * (1.0 - smoothstep_f(extT));

          if pv.z <= h_ext {
            let flat_normal = vec3f(0.0, 0.0, 1.0);
            let cosAlpha = max(0.0, -dot(dir, flat_normal));
            return RayHit(true, cosAlpha);
          }
        }
      }
      break;
    }
  }

  if bestT >= 0.0 {
    let cosAlpha = max(0.0, -dot(dir, bestNormal));
    return RayHit(true, cosAlpha);
  }

  return RayHit(false, 0.0);
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let px = gid.x;
  let py = gid.y;

  if px >= u.width || py >= u.height {
    return;
  }

  let worldX = f32(px) * u.horizontalScale;
  let worldY = f32(py) * u.horizontalScale;

  // Step 1: find surface elevation at this pixel via vertical ray
  let h = vertical_ray_intersect(worldX, worldY);

  // Geometric horizon angle φ_h
  var phi_h: f32;
  if u.flatEarth == 1u {
    phi_h = 0.0;
  } else {
    let R     = u.planetRadius;
    let hSafe = max(h, 0.0);
    phi_h = -acos(R / (R + hSafe));
  }

  // Total solid angle Ω(P)
  let omega = 2.0 * 3.14159265358979323846 * (1.0 - sin(phi_h));

  let pi     = 3.14159265358979323846;
  let dTheta = 2.0 * pi / f32(u.azimuthSamples);
  let dPhi   = (pi / 2.0 - phi_h) / f32(u.elevationSamples);

  // Horizon distance for this observer elevation
  let hSafe     = max(h, 0.0);
  let horizDist = sqrt(2.0 * u.planetRadius * hSafe + hSafe * hSafe);

  // Observer origin: slightly above surface
  let EPS    = 1.0;  // 1 metre above surface
  let origin = vec3f(worldX, worldY, h + EPS);

  var numerator = 0.0;

  // Step 2: hemispherical integral
  for (var i = 0u; i < u.azimuthSamples; i++) {
    let theta  = (f32(i) + 0.5) * dTheta;

    for (var j = 0u; j < u.elevationSamples; j++) {
      let phi    = phi_h + (f32(j) + 0.5) * dPhi;
      let cosPhi = cos(phi);
      let dir    = vec3f(cosPhi * cos(theta), cosPhi * sin(theta), sin(phi));

      let result = ray_scene_intersect(origin, dir, horizDist);
      if result.hit {
        numerator += result.cosAlpha * cosPhi * dTheta * dPhi;
      }
    }
  }

  let Q = numerator / max(omega, 1e-6);
  textureStore(output, vec2i(i32(px), i32(py)), vec4f(Q, Q, Q, 1.0));
}
