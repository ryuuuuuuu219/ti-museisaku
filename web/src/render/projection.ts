import type { Point } from '../sim/battle';
import {
  displayRatio, radialScaleRatio, tangentialScaleRatio, worldRadiusFromRatio,
} from '../sim/projection';

export { displayRatio, worldRadiusFromRatio };

/**
 * Screen-space side of the square-root radial mapping
 * (2026-12-28 owner proposal, approved). The pure mapping and the
 * AoE判定 in mapped coordinates live in ../sim/projection; this module
 * only converts between world points and screen pixels. The world
 * radius 3R (R = shot range) fits the canvas short side.
 */
export interface Viewport {
  readonly centerX: number;
  readonly centerY: number;
  /** Screen pixels corresponding to the world radius 3R. */
  readonly displayRadius: number;
  /** Tower shot range R in world units. */
  readonly shotRange: number;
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
 * `radial` along the tower direction, `tangential` across it. They are
 * equal inside shot range; outside, radial is exactly half of
 * tangential, and radial halves across the shot-range circle.
 */
export function localScales(point: Point, view: Viewport): { radial: number; tangential: number } {
  const radius = Math.hypot(point.x, point.y);
  return {
    radial: radialScaleRatio(radius, view.shotRange) * view.displayRadius,
    tangential: tangentialScaleRatio(point, view.shotRange) * view.displayRadius,
  };
}

/**
 * Screen radius in pixels of a circular AoE判定 of world radius
 * `radius` around `center`: the判定 is a circle in mapped coordinates
 * (see ../sim/projection), so on screen it is also a circle, with
 * radius scaled by the tangential scale at the center.
 */
export function aoeScreenRadius(center: Point, radius: number, view: Viewport): number {
  return radius * tangentialScaleRatio(center, view.shotRange) * view.displayRadius;
}

/**
 * Screen font size for a glyph whose nominal size is `basePx` screen
 * pixels at shot-range distance. The size follows the square root of
 * the local tangential scale relative to that reference (softened so
 * far glyphs stay readable), clamped to [minPx, maxPx] (reading,
 * 2026-12-28). Inside shot range the tangential scale is constant, so
 * glyphs keep their nominal size there.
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
