/**
 * Square-root radial mapping (2026-12-28 owner proposal, approved).
 *
 * With R = tower shot range and x = r / R for a world radius r, the
 * display-radius ratio is
 *
 *   rho = x / sqrt(3)   (x <= 1, inside shot range: linear)
 *   rho = sqrt(x / 3)   (x >= 1, outside shot range: square root)
 *
 * so r = R sits at ~57.7% of the display radius, 1.2R at ~63.2%, 1.8R
 * at ~77.5%, 2.8R at ~96.6% and 3R exactly at 100%. Beyond 3R the same
 * formula extends without clamping. The angle around the tower is
 * preserved. At the shot-range circle the radial scale halves (a kink,
 * accepted as specification; no smoothing).
 *
 * The mapping lives in sim because circular AoE判定 is defined in
 * mapped coordinates (owner-approved out-of-range bonus, 2026-12-28):
 * an AoE of radius a around center c contains point p when
 * |map(p) - map(c)| <= a * tangentialScale(c). Inside shot range this
 * is exactly the old world circle of radius a; outside, the判定 is an
 * ellipse stretched about 2x in the radial direction (about 2x area).
 */
export interface ProjectionPoint {
  readonly x: number;
  readonly y: number;
}

const SQRT3 = Math.sqrt(3);

/** Display-radius ratio for a world radius (3R -> 1). */
export function displayRatio(radius: number, shotRange: number): number {
  const x = (radius < 0 ? -radius : radius) / shotRange;
  return x <= 1 ? x / SQRT3 : Math.sqrt(x / 3);
}

/** Inverse of displayRatio: world radius for a display-radius ratio. */
export function worldRadiusFromRatio(ratio: number, shotRange: number): number {
  return ratio <= 1 / SQRT3 ? ratio * SQRT3 * shotRange : 3 * shotRange * ratio * ratio;
}

/** World point -> mapped point in display-radius-ratio units (angle
 *  preserved, y not flipped; the renderer flips for screen space). */
export function projectRatio(point: ProjectionPoint, shotRange: number): ProjectionPoint {
  const radius = Math.hypot(point.x, point.y);
  if (radius === 0) return { x: 0, y: 0 };
  const shown = displayRatio(radius, shotRange);
  return { x: (point.x / radius) * shown, y: (point.y / radius) * shown };
}

/**
 * Tangential scale in display-ratio units per world unit at a world
 * point: rho / r across the tower direction. Constant inside shot
 * range (and at the origin), falling as 1 / sqrt(3 * R * r) outside.
 */
export function tangentialScaleRatio(point: ProjectionPoint, shotRange: number): number {
  const radius = Math.hypot(point.x, point.y);
  return radius <= shotRange
    ? 1 / (SQRT3 * shotRange)
    : 1 / Math.sqrt(3 * shotRange * radius);
}

/**
 * Radial scale in display-ratio units per world unit at a world
 * radius: d(rho) / dr along the tower direction. Equal to the
 * tangential scale inside shot range and exactly half of it outside,
 * so it halves across the shot-range circle (the accepted kink).
 */
export function radialScaleRatio(radius: number, shotRange: number): number {
  const r = radius < 0 ? -radius : radius;
  return r <= shotRange
    ? 1 / (SQRT3 * shotRange)
    : 1 / (2 * Math.sqrt(3 * shotRange * r));
}

/**
 * Circular AoE判定 in mapped coordinates (2026-12-28): center c and
 * point p are mapped, and p is contained when the mapped distance is
 * at most radius * tangentialScale(c). Inside shot range this matches
 * the old world circle exactly; outside it stretches about 2x in the
 * radial direction (out-of-range attack bonus).
 */
export function aoeContains(
  center: ProjectionPoint,
  point: ProjectionPoint,
  radius: number,
  shotRange: number,
): boolean {
  const c = projectRatio(center, shotRange);
  const p = projectRatio(point, shotRange);
  // Boundary inclusive; the tiny relative epsilon keeps exact-boundary
  // cases (e.g. a 60-80-100 triangle inside shot range) contained
  // despite floating-point rounding in the mapped coordinates.
  return Math.hypot(p.x - c.x, p.y - c.y)
    <= radius * tangentialScaleRatio(center, shotRange) * (1 + 1e-12);
}
