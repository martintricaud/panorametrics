// Panorama quality Q of each heightmap pixel, in square metres (MODEL.md §4).
// Computes the same sum as src/model/reference.ts, in f32.

struct Uniforms {
  width:           u32,
  height:          u32,
  heightScale:     f32,
  horizontalScale: f32,
  seaLevelValue:   f32,
  planetRadius:    f32,
  eyeHeight:       f32,
  beta:            f32,   // extinction coefficient in 1/m, 0 disables damping
  radialStep:      f32,
  azimuthSamples:  u32,
  flatEarth:       u32,   // 0 = false, 1 = true
}

@group(0) @binding(0) var heightmap : texture_2d<f32>;
@group(0) @binding(1) var output    : texture_storage_2d<rgba32float, write>;
@group(0) @binding(2) var<uniform>  u : Uniforms;

const PI = 3.14159265358979323846;

// Lower than any slope the terrain can produce.
const LOWEST_SLOPE = -3.4e38;

// Elevation of one heightmap sample in metres.
fn sample_at(i: i32, j: i32) -> f32 {
  return (textureLoad(heightmap, vec2i(i, j), 0).r - u.seaLevelValue) * u.heightScale;
}

// World position of the last heightmap sample on each axis, in metres.
fn tile_max() -> vec2f {
  return vec2f(f32(u.width - 1u), f32(u.height - 1u)) * u.horizontalScale;
}

// Bilinear elevation in metres. Positions outside the tile are clamped to its edge.
fn elevation_at(p: vec2f) -> f32 {
  let last = vec2f(f32(u.width - 1u), f32(u.height - 1u));
  let uv = clamp(p / u.horizontalScale, vec2f(0.0), last);
  let i = min(i32(floor(uv.x)), i32(u.width) - 2);
  let j = min(i32(floor(uv.y)), i32(u.height) - 2);
  let fu = uv.x - f32(i);
  let fv = uv.y - f32(j);
  let row0 = sample_at(i, j) * (1.0 - fu) + sample_at(i + 1, j) * fu;
  let row1 = sample_at(i, j + 1) * (1.0 - fu) + sample_at(i + 1, j + 1) * fu;
  return row0 * (1.0 - fv) + row1 * fv;
}

// Central differences. The span is shorter where a neighbour is clamped to the edge.
fn gradient_at(p: vec2f) -> vec2f {
  let lo = max(p - vec2f(u.horizontalScale), vec2f(0.0));
  let hi = min(p + vec2f(u.horizontalScale), tile_max());
  return vec2f(
    elevation_at(vec2f(hi.x, p.y)) - elevation_at(vec2f(lo.x, p.y)),
    elevation_at(vec2f(p.x, hi.y)) - elevation_at(vec2f(p.x, lo.y)),
  ) / (hi - lo);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if gid.x >= u.width || gid.y >= u.height {
    return;
  }

  let observer = vec2f(gid.xy) * u.horizontalScale;
  let tileMax = tile_max();
  let eyeZ = elevation_at(observer) + u.eyeHeight;
  let dTheta = 2.0 * PI / f32(u.azimuthSamples);
  // No line of sight inside the tile is longer than its diagonal.
  let maxSteps = u32(ceil(length(tileMax) / u.radialStep)) + 1u;
  var quality = 0.0;

  for (var a = 0u; a < u.azimuthSamples; a++) {
    var theta = (f32(a) + 0.5) * dTheta;
    // WGSL specifies the accuracy of cos and sin only on [-PI, PI].
    if theta > PI {
      theta -= 2.0 * PI;
    }
    let dir = vec2f(cos(theta), sin(theta));
    var maxSlope = LOWEST_SLOPE;

    for (var s = 0u; s < maxSteps; s++) {
      let rho = (f32(s) + 0.5) * u.radialStep;
      let p = observer + dir * rho;
      if any(p < vec2f(0.0)) || any(p > tileMax) {
        break;
      }

      var drop = 0.0;
      if u.flatEarth == 0u {
        drop = rho * rho / (2.0 * u.planetRadius);
      }
      let dz = elevation_at(p) - drop - eyeZ;
      let slope = dz / rho;
      if slope <= maxSlope {
        continue; // hidden by nearer terrain
      }
      maxSlope = slope;

      let r = length(vec2f(rho, dz));
      let facing = max(0.0, (rho * dot(dir, gradient_at(p)) - dz) / r);
      quality += facing * exp(-u.beta * r) * rho * u.radialStep * dTheta;
    }
  }

  textureStore(output, vec2i(gid.xy), vec4f(quality, quality, quality, 1.0));
}
