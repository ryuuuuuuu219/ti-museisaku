import { describe, expect, it } from 'vitest';
import {
  displayRatio, glyphFontPx, localScales, projectToScreen, screenToWorld,
  worldRadiusFromRatio, type Viewport,
} from '../src/render/projection';

const R = 500;
const view: Viewport = { centerX: 400, centerY: 300, displayRadius: 290, shotRange: R };

describe('logarithmic radial display mapping (2026-12-28)', () => {
  it('places 0 / R / 1.2R / 1.8R / 2.8R / 3R at the approved ratios', () => {
    expect(displayRatio(0, R)).toBe(0);
    expect(displayRatio(R, R)).toBeCloseTo(Math.log(3) / Math.log(7), 12);
    expect(displayRatio(R, R)).toBeCloseTo(0.565, 3);
    expect(displayRatio(1.2 * R, R)).toBeCloseTo(0.629, 3);
    expect(displayRatio(1.8 * R, R)).toBeCloseTo(0.784, 3);
    expect(displayRatio(2.8 * R, R)).toBeCloseTo(0.970, 3);
    expect(displayRatio(3 * R, R)).toBe(1);
    // Beyond 3R the formula extends without clamping.
    expect(displayRatio(6 * R, R)).toBeGreaterThan(1);
  });

  it('inverts the ratio exactly', () => {
    for (const radius of [0, 1, 50, R, 1.2 * R, 1.8 * R, 2.8 * R, 3 * R, 5000]) {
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
    // 3R lands exactly on the display radius; R at ~56% of it.
    const edge = projectToScreen({ x: 3 * R, y: 0 }, view);
    expect(edge.x - view.centerX).toBeCloseTo(view.displayRadius, 9);
    const rangePoint = projectToScreen({ x: 0, y: R }, view);
    expect(view.centerY - rangePoint.y).toBeCloseTo(0.565 * view.displayRadius, 0);
  });

  it('compresses radially more than tangentially away from the center', () => {
    const atRange = localScales({ x: R, y: 0 }, view);
    expect(atRange.radial).toBeLessThan(atRange.tangential);
    const atCenter = localScales({ x: 0, y: 0 }, view);
    expect(atCenter.radial).toBeCloseTo(atCenter.tangential, 12);
    expect(atCenter.radial).toBeGreaterThan(atRange.tangential);
  });

  it('keeps glyph sizes clamped between far and near', () => {
    const far = glyphFontPx(20, { x: 2.8 * R, y: 0 }, view, 13, 26);
    const near = glyphFontPx(20, { x: 10, y: 0 }, view, 13, 26);
    const atRange = glyphFontPx(20, { x: R, y: 0 }, view, 13, 26);
    expect(atRange).toBeCloseTo(20, 9);
    expect(far).toBeGreaterThanOrEqual(13);
    expect(far).toBeLessThan(atRange);
    expect(near).toBeLessThanOrEqual(26);
    expect(near).toBeGreaterThan(atRange);
  });
});
