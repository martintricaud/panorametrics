// panorama-bitmap.wgsl
// Compute shader: one thread per output pixel.
// Computes panorama quality Q(P) ∈ [0,1] via hemispherical raymarch integration.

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

@group(0) @binding(0) var heightmap : texture_2d<f32>;
@group(0) @binding(1) var output    : texture_storage_2d<rgba32float, write>;
@group(0) @binding(2) var<uniform>  u : Uniforms;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn smoothstep_f(t: f32) -> f32 {
  let tc = clamp(t, 0.0, 1.0);
  return tc * tc * (3.0 - 2.0 * tc);
}

/// Central-difference surface normal for bitmap terrain.
/// Clamped reads keep us within texture bounds.
fn terrain_normal(px: i32, py: i32, hScale: f32, hxScale: f32) -> vec3f {
  let w  = i32(textureDimensions(heightmap).x);
  let h  = i32(textureDimensions(heightmap).y);
  let l  = textureLoad(heightmap, vec2i(max(px - 1, 0),     py),          0).r * hScale;
  let r  = textureLoad(heightmap, vec2i(min(px + 1, w - 1), py),          0).r * hScale;
  let dn = textureLoad(heightmap, vec2i(px, max(py - 1, 0)),              0).r * hScale;
  let up = textureLoad(heightmap, vec2i(px, min(py + 1, h - 1)),          0).r * hScale;
  return normalize(vec3f(l - r, dn - up, 2.0 * hxScale));
}

// ---------------------------------------------------------------------------
// Raymarch
// ---------------------------------------------------------------------------

struct RaymarchResult {
  hit:      bool,
  cosAlpha: f32,
}

fn raymarch(
  origin_px: u32, origin_py: u32,
  h_observer: f32,
  dir: vec3f,
) -> RaymarchResult {
  let hScale  = u.heightScale;
  let hxScale = u.horizontalScale;

  // Horizon distance for this observer elevation
  let planetR   = u.planetRadius;
  let hMax      = max(h_observer, 0.0);
  let horizDist = sqrt(2.0 * planetR * hMax + hMax * hMax);

  let stepSize = hxScale * 0.5;
  let maxSteps = 256;

  var world_x = f32(origin_px) * hxScale;
  var world_y = f32(origin_py) * hxScale;
  var world_z = h_observer + 1e-2;  // small epsilon above surface

  for (var s = 0; s < maxSteps; s++) {
    world_x += dir.x * stepSize;
    world_y += dir.y * stepSize;
    world_z += dir.z * stepSize;

    // Horizontal distance from observer
    let dx   = world_x - f32(origin_px) * hxScale;
    let dy   = world_y - f32(origin_py) * hxScale;
    let dist = sqrt(dx * dx + dy * dy);

    if dist >= horizDist {
      // Reached the geometric horizon — no hit
      break;
    }

    let sx = world_x / hxScale;
    let sy = world_y / hxScale;

    let iw = i32(u.width);
    let ih = i32(u.height);

    if sx >= 0.0 && sx < f32(iw) && sy >= 0.0 && sy < f32(ih) {
      // Inside data bounds: compare ray z to terrain z
      let ipx     = i32(sx);
      let ipy     = i32(sy);
      let terrain_z = textureLoad(heightmap, vec2i(ipx, ipy), 0).r * hScale;

      if world_z <= terrain_z {
        // Hit! Compute surface normal via central differences
        let n        = terrain_normal(ipx, ipy, hScale, hxScale);
        let cosAlpha = max(0.0, -dot(dir, n));
        return RaymarchResult(true, cosAlpha);
      }
    } else {
      // Outside data bounds: virtual terrain extension
      // Clamp sample to boundary, read boundary elevation
      let bx   = clamp(sx, 0.0, f32(iw) - 1.0);
      let by   = clamp(sy, 0.0, f32(ih) - 1.0);
      let ibx  = i32(bx);
      let iby  = i32(by);
      let h_b  = textureLoad(heightmap, vec2i(ibx, iby), 0).r * hScale;

      // Distance from observer to boundary crossing (approximation: boundary at edge of terrain)
      let bdx    = bx * hxScale - f32(origin_px) * hxScale;
      let bdy    = by * hxScale - f32(origin_py) * hxScale;
      let d_boundary = sqrt(bdx * bdx + bdy * bdy);

      let t      = (dist - d_boundary) / max(horizDist - d_boundary, 1e-6);
      let h_ext  = h_b * (1.0 - smoothstep_f(t));

      if world_z <= h_ext {
        // Hit virtual terrain: flat normal
        let flat_normal  = vec3f(0.0, 0.0, 1.0);
        let cosAlpha     = max(0.0, -dot(dir, flat_normal));
        return RaymarchResult(true, cosAlpha);
      }
    }
  }

  return RaymarchResult(false, 0.0);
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

  let h_raw = textureLoad(heightmap, vec2i(i32(px), i32(py)), 0).r;
  let h     = (h_raw - u.seaLevelValue) * u.heightScale;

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

  let pi        = 3.14159265358979323846;
  let dTheta    = 2.0 * pi / f32(u.azimuthSamples);
  let dPhi      = (pi / 2.0 - phi_h) / f32(u.elevationSamples);

  var numerator = 0.0;

  for (var i = 0u; i < u.azimuthSamples; i++) {
    let theta = (f32(i) + 0.5) * dTheta;

    for (var j = 0u; j < u.elevationSamples; j++) {
      let phi   = phi_h + (f32(j) + 0.5) * dPhi;
      let cosPhi = cos(phi);
      let dir   = vec3f(cosPhi * cos(theta), cosPhi * sin(theta), sin(phi));

      let result = raymarch(px, py, h, dir);
      if result.hit {
        numerator += result.cosAlpha * cosPhi * dTheta * dPhi;
      }
    }
  }

  let Q = numerator / max(omega, 1e-6);
  textureStore(output, vec2i(i32(px), i32(py)), vec4f(Q, Q, Q, 1.0));
}
