# Panorametrics: Model Specification

This document defines **panorama quality** $Q(P)$ for every point $P$ of a terrain.
$Q(P)$ is the area of terrain visible from $P$, where each patch of terrain is counted
as if it were seen face-on and is attenuated by the atmosphere between the patch and the
observer. $Q$ is an area. It is expressed in square metres and has no upper bound.

---

## 1. Definition

### 1.1 Terrain and observer

The terrain is a height field $h : D \to \mathbb{R}$. $D \subset \mathbb{R}^2$ is the
extent of the data, and $h(x, y)$ is the elevation in metres above sea level. The terrain
surface is the set $S = \{(x, y, h(x, y)) : (x, y) \in D\}$.

The observer stands at $P = (x_P, y_P)$. The observer's eye is at

$$\mathbf{e} = \bigl(x_P,\; y_P,\; h(P) + h_{\text{eye}}\bigr)$$

where $h_{\text{eye}}$ is the eye height above the ground (default: $1.7\,\text{m}$).

### 1.2 Quantities attached to a surface point

For a point $\mathbf{x} \in S$ with upward unit normal $\hat{\mathbf{n}}(\mathbf{x})$:

- $r = \lVert \mathbf{x} - \mathbf{e} \rVert$ is the distance from the eye to the point.
- $\mathbf{d} = (\mathbf{x} - \mathbf{e}) / r$ is the unit direction of the line of sight.
- $\cos\alpha = \max\bigl(0,\; -\mathbf{d} \cdot \hat{\mathbf{n}}(\mathbf{x})\bigr)$ is the
  incidence weight. It equals 1 when the surface faces the observer, and 0 when the
  surface is seen edge-on or from behind.
- $V(P, \mathbf{x}) \in \{0, 1\}$ is the visibility. It equals 1 when the segment from
  $\mathbf{e}$ to $\mathbf{x}$ does not pass below the terrain, and 0 otherwise.
- $\tau(r) \in [0, 1]$ is the atmospheric transmittance over the distance $r$ (see §1.4).

### 1.3 Panorama quality

$$\boxed{
Q(P) = \int_{S} V(P, \mathbf{x}) \cdot \cos\alpha(P, \mathbf{x}) \cdot \tau(r) \; dA(\mathbf{x})
}$$

$dA$ is the area element of the terrain surface.

| Situation at $P$ | Value of $Q(P)$ |
|---|---|
| The observer is in a pit and sees only nearby walls | Small: the visible area is small |
| The observer is on a flat plain | Small: the ground is seen edge-on, so $\cos\alpha \approx 0$ |
| The observer is on a summit and faces distant slopes in clear air | Large |
| Same summit in haze | Smaller: $\tau$ removes the distant slopes |

### 1.4 Atmospheric transmittance

The model uses Koschmieder's law with a uniform atmosphere:

$$\tau(r) = e^{-\beta r}, \qquad \beta = \frac{3.912}{V_r}$$

$V_r$ is the **visual range** in metres. It is the distance at which a dark object seen
against the sky keeps 2% of its contrast ($3.912 = -\ln 0.02$). $V_r$ is the only
atmospheric parameter.

| Air | Typical $V_r$ |
|---|---|
| Haze | 10 km |
| Clear day | 50 km |
| Very clean air | up to about 300 km |

Setting $V_r = \infty$ gives $\tau = 1$ and disables the damping.

### 1.5 Earth curvature

The terrain data is a flat tile. Curvature is applied as a drop in apparent elevation.
A terrain point at horizontal distance $\rho$ from the observer is treated as if its
elevation were

$$z(\rho) = h - \frac{\rho^2}{2R}$$

with $R$ the planet radius (default: $6{,}371{,}000\,\text{m}$). The approximation is
valid for $\rho \ll R$. The `flatEarth` option sets the drop to 0.

### 1.6 Equivalent distance

$Q$ is an area, and its values are spread over several orders of magnitude: on real terrain,
a few points have a $Q$ thousands of times larger than the others. The measure reported to
the reader is therefore the **equivalent distance**:

$$d(P) = \sqrt{\frac{Q(P)}{4\pi}}$$

$d$ is a length. By the ray form of §2.2, $Q$ is the integral of $r^2 \tau(r)$ over the
directions that hit terrain. $d$ is therefore the root-mean-square distance to the visible
terrain over all directions of the sphere, where a direction that hits no terrain counts as
distance 0, and where the atmosphere reduces each distance by the factor $\sqrt{\tau}$.

| Situation at $P$ | Value of $d(P)$ |
|---|---|
| No terrain is visible | 0 |
| Without atmosphere, the observer is at the centre of a sphere of radius $a$ | $a$ |

With atmospheric damping, $r^2 \tau(r)$ is largest at $r = 2 / \beta$, so $d$ has an upper
bound:

$$d(P) \le \frac{2}{e\,\beta}$$

where $e$ is the base of the natural logarithm. At a visual range of 50 km, the bound is
9.4 km. Without damping, $d$ has no upper bound.

---

## 2. Equivalent Forms

The two forms below compute the same $Q(P)$. Each one suits a different terrain
representation.

### 2.1 Height-field form (bitmap terrain)

Write $h_x, h_y$ for the partial derivatives of $h$. The surface area element is
$dA = \sqrt{1 + h_x^2 + h_y^2}\; dx\, dy$ and the unit normal is
$\hat{\mathbf{n}} = (-h_x, -h_y, 1) / \sqrt{1 + h_x^2 + h_y^2}$. The square roots cancel:

$$\cos\alpha \; dA = \max\bigl(0,\; d_x h_x + d_y h_y - d_z\bigr)\; dx\, dy$$

In polar coordinates $(\rho, \theta)$ centred on $P$, $dx\, dy = \rho\, d\rho\, d\theta$:

$$Q(P) = \int_0^{2\pi}\!\!\int_0^{\rho_{\max}(\theta)}
  V \cdot \max\bigl(0,\; d_x h_x + d_y h_y - d_z\bigr) \cdot \tau(r) \cdot \rho \; d\rho\, d\theta$$

Along one azimuth $\theta$, visibility has a closed form. Define the slope of the line of
sight to the terrain point at horizontal distance $\rho$:

$$s(\rho) = \frac{z(\rho) - e_z}{\rho}$$

The point at $\rho$ is visible exactly when $s(\rho) > s(\rho')$ for every $\rho' < \rho$.
An implementation walks outward along the azimuth and keeps the largest slope seen so far.

### 2.2 Ray form (mesh terrain)

A surface patch $dA$ seen at incidence $\alpha$ from distance $r$ subtends the solid angle
$d\Omega = \cos\alpha\, dA / r^2$. Therefore:

$$Q(P) = \int_{\Omega_T(P)} r(\boldsymbol{\omega})^2 \cdot \tau\bigl(r(\boldsymbol{\omega})\bigr)\; d\Omega$$

$\Omega_T(P)$ is the set of directions whose ray from $\mathbf{e}$ hits the terrain, and
$r(\boldsymbol{\omega})$ is the distance to the first hit. In this form, visibility and
incidence need no separate term: the first hit handles occlusion, and a patch seen
edge-on receives few rays.

Terrain relief usually occupies a band of a few degrees around the horizon. Direction
samples must be dense in that band, or the estimate misses most of the terrain.

---

## 3. Parameters

All lengths are in metres.

| Parameter | Default | Description |
|---|---|---|
| `eyeHeight` | `1.7` | Height of the eye above the ground, $h_{\text{eye}}$ |
| `visualRange` | `50_000` | Visual range $V_r$; `Infinity` disables atmospheric damping |
| `planetRadius` | `6_371_000` | Radius $R$ used for the curvature drop |
| `flatEarth` | `false` | When `true`, the curvature drop is 0 |
| `azimuthSamples` | `90` | Number of azimuths $N_\theta$ (height-field form) |
| `radialStep` | `100` | Step $\Delta\rho$ along each azimuth (height-field form). The page sets it to the horizontal scale of the terrain. |

The horizontal scale is the distance in metres between neighbouring samples of the
heightmap. It is a property of the terrain, and it is not a parameter of the model:

- Generated terrain has a horizontal scale of 100 m.
- Terrain loaded from elevation tiles has the scale of the Web Mercator projection at the
  centre of the loaded block: $156543.03392 \cdot \cos(\text{latitude}) / 2^{\text{zoom}}$.

The heightmap holds elevations in metres above sea level, so the model needs no parameter
for the unit or the origin of the elevations.

---

## 4. Numerical Integration (height-field form)

The integral of §2.1 is approximated with the midpoint rule on a polar grid.

```typescript
function panoramaQuality(P, terrain, opt): number {
  const eyeZ   = terrain.elevationAt(P.x, P.y) + opt.eyeHeight
  const beta   = 3.912 / opt.visualRange          // 0 when visualRange is Infinity
  const dTheta = (2 * Math.PI) / opt.azimuthSamples
  let Q = 0

  for (let i = 0; i < opt.azimuthSamples; i++) {
    const theta = (i + 0.5) * dTheta
    const cx = Math.cos(theta), cy = Math.sin(theta)
    let maxSlope = -Infinity

    for (let rho = opt.radialStep / 2; ; rho += opt.radialStep) {
      const x = P.x + cx * rho, y = P.y + cy * rho
      if (!terrain.contains(x, y)) break

      const drop = opt.flatEarth ? 0 : (rho * rho) / (2 * opt.planetRadius)
      const dz   = terrain.elevationAt(x, y) - drop - eyeZ
      const slope = dz / rho
      if (slope <= maxSlope) continue             // hidden by nearer terrain
      maxSlope = slope

      const r = Math.hypot(rho, dz)
      const [hx, hy] = terrain.gradientAt(x, y)   // partial derivatives of h
      const facing = Math.max(0, (cx * rho * hx + cy * rho * hy - dz) / r)

      Q += facing * Math.exp(-beta * r) * rho * opt.radialStep * dTheta
    }
  }
  return Q                                        // square metres
}
```

`elevationAt` and `gradientAt` should interpolate between data samples (bilinear
interpolation and central differences are sufficient).

At horizontal distance $\rho$, neighbouring azimuths are $\rho\,\Delta\theta$ apart.
$N_\theta$ should be large enough that this spacing stays below the size of the terrain
features at the far edge of the tile.

---

## 5. Display

A heatmap must display the equivalent distance $d$ of §1.6. $d$ has no fixed range, so the
heatmap must show the minimum and maximum of $d$ over the displayed field, and the two
values of $d$ at the ends of its colour scale.

A few points have a $d$ much larger or much smaller than the rest. The colour scale should
run between two percentiles of $d$ (the 1st and the 99th), so that these points do not
decide the colours of all the others. The scale should be linear in $d$ by default. A scale
that is linear in $\log d$ is a useful option; $d$ can be exactly 0, so that scale needs a
positive lower bound.

---

## 6. Known Limitations

- **Terrain outside the tile contributes nothing.** $Q$ is therefore underestimated near
  the edges of the tile, where part of the real landscape is missing from the data.
- **The atmosphere is uniform.** Real haze thins out with altitude. A refinement would
  make $\beta$ decrease exponentially with height (scale height of about 1.2 to 2 km for
  aerosols).
- **Atmospheric refraction is ignored.** Refraction bends lines of sight downward and
  extends the visible distance by a few percent. The usual correction replaces $R$ with
  $R / (1 - k)$, with $k \approx 0.13$.
- **Land cover is ignored.** Forests and buildings near the observer hide terrain that
  the model counts as visible.
