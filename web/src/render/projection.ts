import type { Point } from '../sim/battle';

/**
 * Logarithmic radial display mapping (2026-12-28 owner-approved reading).
 *
 * Simulation coordinates and hit判定 are unchanged; only the display is
 * mapped. With R = tower shot range, a world radius r is shown at the
 * display-radius ratio
 *
 *   rho = ln(1 + r / (R / 2)) / ln(7)
 *
 * so r = R sits at ~56% of the display radius, 1.2R at ~63%, 1.8R at
 * ~78%, 2.8R at ~97% and 3R exactly at 100%. Beyond 3R the same formula
 * extends without clamping. The angle around the tower is preserved.
 */
export interface Viewport {
  readonly centerX: number;
  readonly centerY: number;
  /** Screen pixels corresponding to the world radius 3R. */
  readonly displayRadius: number;
  /** Tower shot range R in world units. */
  readonly shotRange: number;
}

const LN7 = Math.log(7);

/** Display-radius ratio for a world radius (3R -> 1). */
export function displayRatio(radius: number, shotRange: number): number {
  return Math.log1p(Math.abs(radius) / (shotRange / 2)) / LN7;
}

/** Inverse of displayRatio: world radius for a display-radius ratio. */
export function worldRadiusFromRatio(ratio: number, shotRange: number): number {
  return (shotRange / 2) * (7 ** ratio - 1);
}

/** World point -> screen point (y flipped, angle preserved). */
export function projectToScreen(point: Point, view: Viewport): Point {
  const radius = Math.hypot(point.x, point.y);
  if (radius === 0) return { x: view.centerX, y: view.centerY };
  const shown = displayRatio(radius, view.shotRange) * view.displayRadius;
  return {
    x: view.centerX + (point.x / radius) * shown,
    y: view.centerY - (point.y / radius) * shown,
  };
}

/** Screen point -> world point; exact inverse of projectToScreen. */
export function screenToWorld(point: Point, view: Viewport): Point {
  const dx = point.x - view.centerX;
  const dy = view.centerY - point.y;
  const shown = Math.hypot(dx, dy);
  if (shown === 0) return { x: 0, y: 0 };
  const radius = worldRadiusFromRatio(shown / view.displayRadius, view.shotRange);
  return { x: (dx / shown) * radius, y: (dy / shown) * radius };
}

/**
 * Local display scale in screen pixels per world unit at a world point:
 * `radial` along the tower direction, `tangential` across it. Their
 * difference is the ellipse distortion of off-center circles.
 */
export function localScales(point: Point, view: Viewport): { radial: number; tangential: number } {
  const radius = Math.hypot(point.x, point.y);
  const radial = view.displayRadius / ((view.shotRange / 2 + radius) * LN7);
  const tangential = radius === 0
    ? radial
    : (displayRatio(radius, view.shotRange) * view.displayRadius) / radius;
  return { radial, tangential };
}

/**
 * Screen font size for a glyph whose nominal size is `basePx` screen
 * pixels at shot-range distance. The size follows the square root of the
 * local tangential scale relative to that reference (softened so far
 * glyphs stay readable), clamped to [minPx, maxPx] so near glyphs do
 * not balloon either (reading, 2026-12-28).
 */
export function glyphFontPx(
  basePx: number,
  point: Point,
  view: Viewport,
  minPx: number,
  maxPx: number,
): number {
  const reference = localScales({ x: view.shotRange, y: 0 }, view).tangential;
  const scaled = basePx * Math.sqrt(localScales(point, view).tangential / reference);
  return Math.max(minPx, Math.min(maxPx, scaled));
}
