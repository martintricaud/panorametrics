# Panorametrics — Model Specification

A mathematical framework for computing **panorama quality** $Q(P) \in [0, 1]$ at every
point of a terrain field. The output is a scalar field that can be rendered as a heatmap
or used to drive further analysis.

---

## 1. Mathematical Model

### 1.1 Setup

Let $T$ be a terrain defined as a scalar field:

$$h : \mathbb{R}^2 \to \mathbb{R}$$

mapping positions $(x, y)$ to **elevation in metres above sea level**.

For a point $P = (x_P,\, y_P)$ on the terrain, the observer is placed at world-space position:

$$\mathbf{p} = \bigl(x_P,\; y_P,\; h(P)\bigr)$$

The observer's gaze direction is parameterised by spherical coordinates:

- **Azimuth** (yaw) $\theta \in [0, 2\pi)$
- **Elevation** (pitch) $\phi \in [-\tfrac{\pi}{2}, \tfrac{\pi}{2}]$

yielding unit direction vector:

$$\mathbf{d}(\theta, \phi) = \bigl(\cos\phi\,\cos\theta,\;\cos\phi\,\sin\theta,\;\sin\phi\bigr)$$

---

### 1.2 Geometric Horizon Constraint

On a spherical body of radius $R$ (default: Earth, $R = 6{,}371{,}000\,\text{m}$), an observer
at height $h$ above sea level cannot see terrain that lies beyond the **geometric horizon**.
The minimum visible elevation angle is:

$$\phi_h(P) = -\arccos\!\left(\frac{R}{R + h(P)}\right) \leq 0$$

- At sea level ($h = 0$): $\phi_h = 0$ (horizon exactly horizontal)
- At $h = 1{,}000\,\text{m}$: $\phi_h \approx -1.0°$
- At $h = 8{,}848\,\text{m}$ (Everest): $\phi_h \approx -3.0°$

Everything below $\phi_h$ is excluded from the integral, regardless of whether local terrain
data extends to those angles. This models the case where terrain data is a **local flat
chunk** of a spherical Earth — the horizon exists even when the heightmap does not curve.

The integration domain is:

$$\mathcal{D}(P) = [0, 2\pi) \times [\phi_h(P),\; \tfrac{\pi}{2}]$$

with total solid angle:

$$\Omega(P) = \int_0^{2\pi}\!\int_{\phi_h(P)}^{\pi/2} \cos\phi\; d\phi\; d\theta
           = 2\pi\bigl(1 - \sin\phi_h(P)\bigr)$$

---

### 1.3 Virtual Terrain Extension

The geometric horizon distance from $P$ (horizontal, in metres) is:

$$d_h(P) = \sqrt{2R\,h(P) + h(P)^2} \approx \sqrt{2R\,h(P)} \quad \text{for } h \ll R$$

For a terrain tile of finite extent, a ray cast from $P$ in direction $\mathbf{d}$ may
exit the data boundary at horizontal distance $d_b < d_h(P)$, leaving a gap
$[d_b, d_h(P)]$ between the data edge and the geometric horizon.

This gap is filled with a **virtual terrain extension**: a synthetic elevation field
that continuously deforms from the boundary elevation $h_b$ to the flat reference
level ($0\,\text{m}$) over the remaining distance to the horizon.

Let $\mathbf{q}_b$ be the point where the ray crosses the data boundary (horizontal
distance $d_b$ from $P$). For any point $\mathbf{q}$ beyond the boundary at
horizontal distance $d$ from $P$, define the normalised extension parameter:

$$t(\mathbf{q}) = \frac{d - d_b}{d_h(P) - d_b} \in [0, 1]$$

The virtual elevation is:

$$h_{\text{ext}}(\mathbf{q}) = h_b \cdot \bigl(1 - \sigma(t(\mathbf{q}))\bigr)$$

where $\sigma$ is a smoothstep:

$$\sigma(t) = 3t^2 - 2t^3$$

**Properties:**
- At $d = d_b$ ($t=0$): $h_{\text{ext}} = h_b$ — continuous join with data boundary
- At $d = d_h$ ($t=1$): $h_{\text{ext}} = 0$ — flat ground at the horizon
- Smooth first derivative at both ends (smoothstep)
- Works for both valleys ($h_b < 0$) and mountains ($h_b > 0$)

The **surface normal** in the virtual zone is approximated as flat: $\hat{\mathbf{n}} = (0, 0, 1)$.
This is consistent with the terrain easing toward a horizontal plane.

The `TerrainSampler` interface is therefore extended to be **always defined** — never
returning null — by composing any backend with a `VirtualExtensionSampler` wrapper
(see §2.2 and §3).

---

### 1.4 Visibility and Incidence

For each direction $\mathbf{d} \in \mathcal{D}(P)$, cast a ray from $\mathbf{p}$:

$$\mathbf{r}(t) = \mathbf{p} + t\,\mathbf{d}, \quad t > 0$$

Define:

- $I(P, \mathbf{d}) \in \{0, 1\}$ — **visibility indicator**:
  $1$ if the ray hits terrain (real or virtual) before being occluded by a closer
  feature, $0$ if it reaches the geometric horizon without hitting anything.

- $\hat{\mathbf{n}}(P, \mathbf{d})$ — outward **surface normal** at the first visible terrain point.

- $\cos\alpha(P, \mathbf{d})$ — **Lambert incidence weight** (angle between incoming ray and
  surface normal at the hit point, clamped to exclude backfaces):

$$\cos\alpha(P, \mathbf{d}) = \max\!\bigl(0,\; -\mathbf{d} \cdot \hat{\mathbf{n}}(P, \mathbf{d})\bigr)$$

A surface perpendicular to the ray ($\alpha = 0$) contributes maximally.
A grazing or backfacing surface contributes $0$.

---

### 1.5 Panorama Quality

$$\boxed{
Q(P) = \frac{1}{\Omega(P)}
       \iint_{\mathcal{D}(P)}
         I(P,\,\mathbf{d}(\theta,\phi))\cdot
         \cos\alpha(P,\,\mathbf{d}(\theta,\phi))\cdot
         \cos\phi\;
       d\phi\; d\theta
}$$

**Interpretation:**

| $Q(P)$ | Meaning |
|--------|---------|
| $0$ | No terrain visible in any direction (open plain, observer floating above everything) |
| $\to 1$ | Terrain visible in every direction, all surfaces near-perpendicular to the view ray |

The $\cos\phi$ factor is the standard solid-angle measure on the sphere (not an additional
weight — it is the Jacobian of the spherical parameterisation).

---

## 2. Terrain Model Abstraction

The computation is **terrain-backend-agnostic**. Any terrain representation must be
adapted to expose the following interface, with all values in **world-space metres**.

### 2.1 Parameters and Defaults

Terrain types that do not natively carry real-world scale metadata require explicit
configuration. All parameters have overrideable defaults.

| Parameter | Applies to | Default | Description |
|---|---|---|---|
| `planetRadius` | all | `6_371_000` m | Radius from planetary core to sea level |
| `heightScale` | bitmap, mesh | `1.0` m/unit | Metres per elevation unit |
| `horizontalScale` | bitmap | `1.0` m/px | Metres per pixel (bitmap) or mesh unit (mesh) |
| `seaLevelValue` | bitmap | `0` | Raw pixel value corresponding to $0\,\text{m}$ a.s.l. |
| `seaLevelElevation` | mesh | `0` | Mesh-space $z$ value of sea level |
| `flatEarth` | all | `false` | Skip horizon calculation (valid for tiles $\lesssim 50\,\text{km}$) |

---

### 2.2 Core Interface (pseudo-TypeScript)

```typescript
type Vector3 = [x: number, y: number, z: number]

interface Intersection {
  point:    Vector3  // world-space hit position (metres)
  normal:   Vector3  // outward unit surface normal
  distance: number   // metres from ray origin
}

interface WorldBounds {
  minX: number; maxX: number  // metres
  minY: number; maxY: number
}

/**
 * Raw terrain backend — covers only actual data extent.
 * elevationAt returns null outside bounds; raycast returns null on miss.
 * Wrap with VirtualExtensionSampler before passing to panoramaQuality.
 */
interface TerrainSampler {
  /** Elevation in metres above sea level. Returns null outside data bounds. */
  elevationAt(worldX: number, worldY: number): number | null

  /** Outward unit surface normal at (worldX, worldY). */
  normalAt(worldX: number, worldY: number): Vector3

  /**
   * Cast a ray from `origin` in unit direction `dir`.
   * Returns first terrain intersection within data bounds, or null on miss/exit.
   * Must NOT self-intersect at the origin point.
   */
  raycast(origin: Vector3, dir: Vector3): Intersection | null

  /** Data extent in world-space metres. */
  bounds: WorldBounds
}

/**
 * Extended sampler — always defined up to the geometric horizon.
 * Wraps any TerrainSampler and fills beyond-bounds gaps with virtual terrain.
 * This is what panoramaQuality operates on.
 */
interface ExtendedTerrainSampler {
  /** Always returns a value — virtual extension beyond data bounds. */
  elevationAt(worldX: number, worldY: number): number

  /** Normal: real within bounds, (0,0,1) in virtual extension zone. */
  normalAt(worldX: number, worldY: number): Vector3

  /**
   * Raycast through real terrain then virtual extension.
   * Returns null only if the ray reaches the geometric horizon with no hit.
   * Horizon distance is computed from the observer height passed at construction.
   */
  raycast(origin: Vector3, dir: Vector3): Intersection | null

  bounds: WorldBounds
}
```

---

### 2.3 Backend Implementations (pseudo-TypeScript)

```typescript
// ── GIS / SIG data (GeoTIFF, SRTM, Shapefile-derived rasters) ───────────────
// Coordinates and elevations already in real-world units. No scaling needed.
class GISSampler implements TerrainSampler {
  constructor(data: GISData) { /* project CRS → metric world space */ }
}


// ── Bitmap heightmap ─────────────────────────────────────────────────────────
// Raw pixel values (8-bit, 16-bit, float) must be mapped to metres.
interface BitmapConfig {
  heightScale:     number  // metres per height unit   (default: 1.0)
  horizontalScale: number  // metres per pixel          (default: 1.0)
  seaLevelValue:   number  // pixel value = sea level   (default: 0)
  planetRadius:    number  // metres                    (default: 6_371_000)
  flatEarth:       boolean //                           (default: false)
}
const BITMAP_DEFAULTS: BitmapConfig = {
  heightScale: 1.0, horizontalScale: 1.0,
  seaLevelValue: 0, planetRadius: 6_371_000, flatEarth: false,
}
class BitmapSampler implements TerrainSampler {
  constructor(
    pixels: Float32Array,
    width: number, height: number,
    config: Partial<BitmapConfig> = {}
  ) {
    const cfg = { ...BITMAP_DEFAULTS, ...config }
    // elevationAt: (pixel - cfg.seaLevelValue) * cfg.heightScale
    // worldX/Y:    pixelCol/Row * cfg.horizontalScale
  }
}


// ── Triangle mesh ────────────────────────────────────────────────────────────
// Mesh-space units may differ from metres in both axes.
interface MeshConfig {
  verticalScale:      number  // mesh units per metre   (default: 1.0)
  horizontalScale:    number  // mesh units per metre   (default: 1.0)
  seaLevelElevation:  number  // mesh-space sea level   (default: 0)
  planetRadius:       number  // metres                  (default: 6_371_000)
  flatEarth:          boolean //                         (default: false)
}
const MESH_DEFAULTS: MeshConfig = {
  verticalScale: 1.0, horizontalScale: 1.0,
  seaLevelElevation: 0, planetRadius: 6_371_000, flatEarth: false,
}
class MeshSampler implements TerrainSampler {
  constructor(mesh: TriangleMesh, config: Partial<MeshConfig> = {}) {
    const cfg = { ...MESH_DEFAULTS, ...config }
    // elevationAt: (meshZ - cfg.seaLevelElevation) / cfg.verticalScale  → metres
  }
}
```

---

## 3. Numerical Integration (pseudo-TypeScript)

The integral is approximated by uniform sampling over the domain $\mathcal{D}(P)$
using the midpoint rule. In shader implementations this becomes a loop over
direction samples per fragment.

```typescript
const EARTH_RADIUS = 6_371_000  // metres

/** Geometric horizon pitch angle (radians). Always ≤ 0. */
function horizonAngle(
  elevationMetres: number,
  planetRadius = EARTH_RADIUS,
  flatEarth = false
): number {
  if (flatEarth) return 0
  return -Math.acos(planetRadius / (planetRadius + Math.max(0, elevationMetres)))
}

/** Total solid angle of integration domain D(P). */
function domainSolidAngle(phiHorizon: number): number {
  return 2 * Math.PI * (1 - Math.sin(phiHorizon))
}

/** Dot product of two Vector3. */
function dot(a: Vector3, b: Vector3): number {
  return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]
}

/** Smoothstep: smooth Hermite interpolation on [0, 1]. */
function smoothstep(t: number): number {
  t = Math.max(0, Math.min(1, t))
  return t * t * (3 - 2 * t)
}

/**
 * Wraps a raw TerrainSampler and extends it with virtual terrain beyond data bounds.
 * observerElevation: h(P) in metres, used to compute horizon distance.
 */
class VirtualExtensionSampler implements ExtendedTerrainSampler {
  private horizonDist: number  // d_h = sqrt(2*R*h + h²)

  constructor(
    private inner: TerrainSampler,
    observerElevation: number,
    private planetRadius = EARTH_RADIUS,
  ) {
    const h = observerElevation
    this.horizonDist = Math.sqrt(2 * planetRadius * h + h * h)
  }

  get bounds() { return this.inner.bounds }

  elevationAt(worldX: number, worldY: number): number {
    const real = this.inner.elevationAt(worldX, worldY)
    if (real !== null) return real
    // In virtual zone: find nearest boundary point and ease toward 0
    const [bx, by] = this.clampToBounds(worldX, worldY)
    const hb = this.inner.elevationAt(bx, by) ?? 0
    const db = this.horizontalDistFromOriginToBoundary(worldX, worldY, bx, by)
    const d  = Math.sqrt((worldX - this.originX)**2 + (worldY - this.originY)**2)
    const t  = (d - db) / Math.max(this.horizonDist - db, 1e-6)
    return hb * (1 - smoothstep(t))
  }

  normalAt(worldX: number, worldY: number): Vector3 {
    // Real normal within bounds; flat normal in virtual extension zone
    if (this.inner.elevationAt(worldX, worldY) !== null)
      return this.inner.normalAt(worldX, worldY)
    return [0, 0, 1]
  }

  raycast(origin: Vector3, dir: Vector3): Intersection | null {
    // 1. Try real terrain first
    const hit = this.inner.raycast(origin, dir)
    if (hit !== null) return hit

    // 2. Ray missed — march through virtual extension zone until horizon
    // (Implementation: raymarch with step size proportional to horizontal resolution)
    const [ox, oy, oz] = origin
    const stepCount = 64  // tunable; shader variant uses fixed loop count
    const dHoriz = this.horizonDist

    for (let s = 1; s <= stepCount; s++) {
      const t = s / stepCount
      const d = dHoriz * t                          // distance along ray (approx)
      const qx = ox + dir[0] * d
      const qy = oy + dir[1] * d
      const qz = oz + dir[2] * d

      // Outside data bounds only (inner handled above)
      if (this.inner.elevationAt(qx, qy) !== null) continue

      const hExt = this.elevationAt(qx, qy)
      if (qz <= hExt) {
        // Ray hit virtual terrain at approximately this step
        return {
          point:    [qx, qy, hExt],
          normal:   [0, 0, 1],
          distance: d,
        }
      }
    }

    return null  // reached geometric horizon with no hit
  }

  // -- helpers (origin stored when observer position is set) --
  private originX = 0
  private originY = 0
  setObserverXY(x: number, y: number) { this.originX = x; this.originY = y }

  private clampToBounds(x: number, y: number): [number, number] {
    const { minX, maxX, minY, maxY } = this.inner.bounds
    return [Math.max(minX, Math.min(maxX, x)), Math.max(minY, Math.min(maxY, y))]
  }

  private horizontalDistFromOriginToBoundary(
    qx: number, qy: number, bx: number, by: number
  ): number {
    // Approximate: distance from observer origin to boundary crossing point
    const dx = bx - this.originX, dy = by - this.originY
    return Math.sqrt(dx*dx + dy*dy)
  }
}

interface SamplingOptions {
  azimuthSamples:   number   // θ steps  (default: 360)
  elevationSamples: number   // φ steps  (default: 90)
  planetRadius:     number   // metres   (default: EARTH_RADIUS)
  flatEarth:        boolean  //          (default: false)
}
const SAMPLING_DEFAULTS: SamplingOptions = {
  azimuthSamples: 360, elevationSamples: 90,
  planetRadius: EARTH_RADIUS, flatEarth: false,
}

/**
 * Compute panorama quality Q(P) ∈ [0, 1] at world position (worldX, worldY).
 * Pass a raw TerrainSampler — virtual extension is applied automatically.
 */
function panoramaQuality(
  worldX: number,
  worldY: number,
  terrain: TerrainSampler,
  options: Partial<SamplingOptions> = {}
): number {
  const opt = { ...SAMPLING_DEFAULTS, ...options }

  const h      = terrain.elevationAt(worldX, worldY) ?? 0
  const origin = [worldX, worldY, h + 1e-3] as Vector3  // epsilon above surface

  const phiH   = horizonAngle(h, opt.planetRadius, opt.flatEarth)
  const omega  = domainSolidAngle(phiH)

  // Wrap terrain with virtual extension for the observer at this elevation
  const extended = new VirtualExtensionSampler(terrain, h, opt.planetRadius)
  extended.setObserverXY(worldX, worldY)

  const dTheta = (2 * Math.PI) / opt.azimuthSamples
  const dPhi   = (Math.PI / 2 - phiH) / opt.elevationSamples

  let numerator = 0

  for (let i = 0; i < opt.azimuthSamples; i++) {
    const theta = i * dTheta

    for (let j = 0; j < opt.elevationSamples; j++) {
      const phi    = phiH + (j + 0.5) * dPhi   // midpoint rule
      const cosPhi = Math.cos(phi)
      const dOmega = cosPhi * dTheta * dPhi

      const dir = [
        cosPhi * Math.cos(theta),
        cosPhi * Math.sin(theta),
        Math.sin(phi),
      ] as Vector3

      // null only if ray clears the geometric horizon entirely
      const hit = extended.raycast(origin, dir)
      if (hit === null) continue

      const cosAlpha = Math.max(0, -dot(dir, hit.normal))
      numerator += cosAlpha * dOmega
    }
  }

  return omega > 0 ? numerator / omega : 0
}

/**
 * Compute Q for every point in a terrain, returning a full scalar field.
 * In a GPU implementation this outer loop runs per-fragment in parallel.
 */
function computeScalarField(
  terrain: TerrainSampler,
  resolution: number,
  options?: Partial<SamplingOptions>
): Float32Array {
  const { minX, maxX, minY, maxY } = terrain.bounds
  const result = new Float32Array(resolution * resolution)

  for (let row = 0; row < resolution; row++) {
    for (let col = 0; col < resolution; col++) {
      const worldX = minX + (col / (resolution - 1)) * (maxX - minX)
      const worldY = minY + (row / (resolution - 1)) * (maxY - minY)
      result[row * resolution + col] = panoramaQuality(worldX, worldY, terrain, options)
    }
  }
  return result
}
```

---

## 4. Known Limitations / Open Questions

### 4.1 Flat-Earth approximation

For tiles smaller than ~50 km, the curvature correction is negligible ($\phi_h < 0.5°$
even at 1,000 m elevation). The `flatEarth: true` flag skips the `arccos` calculation
and sets $\phi_h = 0$, giving a clean upper-hemisphere integration and eliminating the
need for virtual terrain extension (the data tile is assumed to cover the full relevant
radius). Auto-detection from tile extents could be added later.

---

## 5. Implementation Roadmap (informational)

| Backend | Terrain type | Planned approach |
|---|---|---|
| GLSL fragment shader | Bitmap heightmap | Per-fragment raymarching in UV space |
| Tessellation shader | Triangle mesh | Per-vertex or per-patch integration |
| Rust → WASM | GIS / SIG data | CPU-side, full precision, offline bake |
| Svelte wrapper | All | Single abstraction dispatching by terrain type |
