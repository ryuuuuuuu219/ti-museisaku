import { describe, expect, it } from 'vitest';
import {
  aoeContains, radialScaleRatio, tangentialScaleRatio,
} from '../src/sim/projection';
import {
  displayRatio, glyphFontPx, localScales, projectToScreen, screenToWorld,
  worldRadiusFromRatio, type Viewport,
} from '../src/render/projection';

const R = 500;
const view: Viewport = { centerX: 400, centerY: 300, displayRadius: 290, shotRange: R };

describe('square-root radial mapping (2026-12-28)', () => {
  it('places 0 / 0.5R / R / 1.2R / 1.8R / 2.8R / 3R at the approved ratios', () => {
    expect(displayRatio(0, R)).toBe(0);
    // Inside shot range the mapping is linear: rho = x / sqrt(3).
    expect(displayRatio(0.5 * R, R)).toBeCloseTo(0.5 / Math.sqrt(3), 12);
    expect(displayRatio(0.5 * R, R)).toBeCloseTo(0.289, 3);
    expect(displayRatio(R, R)).toBeCloseTo(1 / Math.sqrt(3), 12);
    expect(displayRatio(R, R)).toBeCloseTo(0.577, 3);
    // Outside shot range rho = sqrt(x / 3).
    expect(displayRatio(1.2 * R, R)).toBeCloseTo(Math.sqrt(1.2 / 3), 12);
    expect(displayRatio(1.2 * R, R)).toBeCloseTo(0.632, 3);
    expect(displayRatio(1.8 * R, R)).toBeCloseTo(0.775, 3);
    expect(displayRatio(2.8 * R, R)).toBeCloseTo(0.966, 3);
    expect(displayRatio(3 * R, R)).toBe(1);
    // Beyond 3R the formula extends without clamping.
    expect(displayRatio(6 * R, R)).toBeCloseTo(Math.sqrt(2), 12);
  });

  it('inverts the ratio exactly, including across the shot-range kink', () => {
    for (const radius of [0, 1, 50, 0.5 * R, R - 1, R, R + 1, 1.2 * R, 1.8 * R, 2.8 * R, 3 * R, 5000]) {
      expect(worldRadiusFromRatio(displayRatio(radius, R), R)).toBeCloseTo(radius, 6);
    }
  });

  it('round-trips points through screen space and preserves angle', () => {
    for (const point of [
      { x: 0, y: 0 }, { x: 350, y: 100 }, { x: -900, y: -450 },
      { x: 0, y: 1500 }, { x: 1234, y: -987 },
    ]) {
      const screen = projectToScreen(point, view);
      const back = screenToWorld(screen, view);
      expect(back.x).toBeCloseTo(point.x, 6);
      expect(back.y).toBeCloseTo(point.y, 6);
      if (point.x !== 0 || point.y !== 0) {
        // Angle preserved: screen offset is parallel to the world point
        // (with the y flip), i.e. the cross product vanishes.
        const dx = screen.x - view.centerX, dy = view.centerY - screen.y;
        expect(dx * point.y - dy * point.x).toBeCloseTo(0, 6);
        expect(dx * point.x + dy * point.y).toBeGreaterThan(0);
      }
    }
    // 3R lands exactly on the display radius; R at ~57.7% of it.
    const edge = projectToScreen({ x: 3 * R, y: 0 }, view);
    expect(edge.x - view.centerX).toBeCloseTo(view.displayRadius, 9);
    const rangePoint = projectToScreen({ x: 0, y: R }, view);
    expect(view.centerY - rangePoint.y).toBeCloseTo(view.displayRadius / Math.sqrt(3), 9);
  });

  it('halves the radial scale across the shot-range circle (accepted kink)', () => {
    const inside = radialScaleRatio(R - 0.001, R);
    const outside = radialScaleRatio(R + 0.001, R);
    expect(inside / outside).toBeCloseTo(2, 2);
    // Inside shot range radial and tangential scales are equal (linear);
    // outside, radial is exactly half of tangential.
    const atCenter = localScales({ x: 0, y: 0 }, view);
    expect(atCenter.radial).toBeCloseTo(atCenter.tangential, 12);
    const insidePoint = localScales({ x: 0.5 * R, y: 0 }, view);
    expect(insidePoint.radial).toBeCloseTo(insidePoint.tangential, 12);
    expect(insidePoint.tangential).toBeCloseTo(atCenter.tangential, 12);
    const outsidePoint = localScales({ x: 1.2 * R, y: 0 }, view);
    expect(outsidePoint.radial * 2).toBeCloseTo(outsidePoint.tangential, 12);
    expect(outsidePoint.tangential).toBeLessThan(atCenter.tangential);
    // Tangential scale itself is continuous across the kink.
    expect(tangentialScaleRatio({ x: R - 0.001, y: 0 }, R))
      .toBeCloseTo(tangentialScaleRatio({ x: R + 0.001, y: 0 }, R), 6);
  });

  it('keeps glyph sizes nominal inside shot range and clamped outside', () => {
    const far = glyphFontPx(20, { x: 2.8 * R, y: 0 }, view, 13, 26);
    const near = glyphFontPx(20, { x: 10, y: 0 }, view, 13, 26);
    const atRange = glyphFontPx(20, { x: R, y: 0 }, view, 13, 26);
    expect(atRange).toBeCloseTo(20, 9);
    expect(near).toBeCloseTo(20, 9);
    expect(far).toBeGreaterThanOrEqual(13);
    expect(far).toBeLessThan(atRange);
  });
});

describe('circular AoE判定 in mapped coordinates (2026-12-28)', () => {
  it('matches the old world circle inside shot range, boundary included', () => {
    // Center at the tower: radius exactly a is contained, beyond is not.
    expect(aoeContains({ x: 0, y: 0 }, { x: 100, y: 0 }, 100, R)).toBe(true);
    expect(aoeContains({ x: 0, y: 0 }, { x: 100.001, y: 0 }, 100, R)).toBe(false);
    expect(aoeContains({ x: 0, y: 0 }, { x: 60, y: 80 }, 100, R)).toBe(true);
    // Center inside shot range, tangential and radial reach both a.
    expect(aoeContains({ x: 250, y: 0 }, { x: 250, y: 100 }, 100, R)).toBe(true);
    expect(aoeContains({ x: 250, y: 0 }, { x: 250, y: 101 }, 100, R)).toBe(false);
    expect(aoeContains({ x: 250, y: 0 }, { x: 350, y: 0 }, 100, R)).toBe(true);
    expect(aoeContains({ x: 250, y: 0 }, { x: 351, y: 0 }, 100, R)).toBe(false);
  });

  it('stretches about 2x radially outside shot range, tangential stays about a', () => {
    // Center at 2R, a = 100: outward reach ~210, inward reach ~190
    // (nonlinear), tangential reach ~100.
    const center = { x: 2 * R, y: 0 };
    expect(aoeContains(center, { x: 2 * R + 200, y: 0 }, 100, R)).toBe(true);
    expect(aoeContains(center, { x: 2 * R + 215, y: 0 }, 100, R)).toBe(false);
    expect(aoeContains(center, { x: 2 * R - 185, y: 0 }, 100, R)).toBe(true);
    expect(aoeContains(center, { x: 2 * R - 195, y: 0 }, 100, R)).toBe(false);
    expect(aoeContains(center, { x: 2 * R, y: 100 }, 100, R)).toBe(true);
    expect(aoeContains(center, { x: 2 * R, y: 102 }, 100, R)).toBe(false);
  });

  it('applies the bonus at boss stationary distance 1.2R', () => {
    const center = { x: 1.2 * R, y: 0 };
    // Outward radial reach is over 2a; inward reach crosses the kink
    // into the linear region, so it is shorter (~1.44a here).
    expect(aoeContains(center, { x: 1.2 * R + 200, y: 0 }, 100, R)).toBe(true);
    expect(aoeContains(center, { x: 1.2 * R + 220, y: 0 }, 100, R)).toBe(false);
    expect(aoeContains(center, { x: 1.2 * R - 140, y: 0 }, 100, R)).toBe(true);
    expect(aoeContains(center, { x: 1.2 * R - 150, y: 0 }, 100, R)).toBe(false);
    expect(aoeContains(center, { x: 1.2 * R, y: 100 }, 100, R)).toBe(true);
    expect(aoeContains(center, { x: 1.2 * R, y: 101 }, 100, R)).toBe(false);
  });
});
