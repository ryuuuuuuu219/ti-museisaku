import type { BattleEvent, BattleState, Point } from '../sim/battle';
import type { Element } from '../sim/input';
import { range } from '../sim/formulas';
import { au20NodePositions, COMBAT_RULES } from '../sim/catalog';
import { ENEMY_RADIUS } from '../sim/definitions';
import { formatMagnitude, type Magnitude } from '../sim/numeric';
import type { NodeRole } from '../sim/graph';
import {
  aoeScreenRadius, displayRatio, glyphFontPx, localScales, projectToScreen,
  screenToWorld, type Viewport,
} from './projection';

/** Adopted element colors (N51). */
const COLORS: Record<Element, string> = { water: '#4DA6FF', fire: '#FF684D', lightning: '#FFD84D' };
const TEXT_COLOR = '#F2F2F2';
const FONT_FAMILY = 'system-ui,"Yu Gothic",sans-serif';
const BARRIER_COLOR = '#7FD4FF'; // tesseract barrier: light blue (2026-12-26)
export const ROLE_ABBR: Record<NodeRole, string> = { core: 'Core', turret: 'Tret', canister: 'Cnst', actuator: 'Actr' };
/** Node main-symbol size (provisional 16, N52) and abbreviation scale.
 *  Since the square-root display (2026-12-28) this is the nominal screen size at
 *  shot-range distance, softened/clamped by glyphFontPx. */
export const NODE_MAIN_FONT_PX = 16;
export const ROLE_ABBR_SCALE = 0.6;
/** Hover panel side: outside the central 45-55% band the panel goes to the
 *  opposite side; inside the band the previous side is kept (N53). */
export function hoverSideForRatio(ratio: number, previous: 'left' | 'right'): 'left' | 'right' {
  if (ratio < 0.45) return 'right';
  if (ratio > 0.55) return 'left';
  return previous;
}
/** Capacity stacked-bar fractions in fixed water/fire/lightning order,
 *  against the capacity limit H (N54). */
export function capacityBarFractions(
  capacity: Readonly<Record<Element, Magnitude>>,
  limit: Magnitude,
): readonly [number, number, number] {
  return (['water', 'fire', 'lightning'] as const).map(element => {
    const value = capacity[element];
    return value.m === 0 || limit.m === 0 ? 0
      : Math.max(0, Math.min(1, (value.m / limit.m) * 10 ** (value.e - limit.e)));
  }) as [number, number, number];
}
const EFFECT_LIMIT = 120;
const POPUP_LIMIT = 60;
/** Margin between the 3R guide circle and the canvas short edge. */
const DISPLAY_MARGIN_PX = 10;
/** Tower drawing cap in screen pixels, kept as a guard so the tower
 *  disc never grows past this size (reading, 2026-12-28). */
const TOWER_MAX_RADIUS_PX = 32;

interface Effect {
  readonly startedAt: number;
  readonly durationMs: number;
  readonly draw: (progress: number) => void;
}
interface Popup {
  readonly startedAt: number;
  readonly position: Point;
  readonly offsetX: number;
  readonly amount: Magnitude;
  readonly critical: boolean;
}

/**
 * Presentation only: effects and damage popups live here, consume the
 * simulation's per-tick events, and never affect sim results or its RNG.
 * Simultaneous events are shown simultaneously (no time-shifted staging).
 *
 * Display uses the square-root radial mapping of ./projection
 * (2026-12-28): the world radius 3R (R = shot range) fits the canvas
 * short side. Everything is drawn in screen coordinates. Hit circles
 * (enemy / node / Au20) are drawn as undistorted screen circles; the
 * tesseract barrier follows its mapped outline because it is the
 * shield boundary itself; circular AoE areas are drawn as the mapped
 * -coordinate判定 circle (also a screen circle, see aoeScreenRadius),
 * and world straight lines are subdivided before mapping.
 */
export function createBattleRenderer(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  const c = context;
  let width = 1, height = 1;
  let view: Viewport = { centerX: 0.5, centerY: 0.5, displayRadius: 1, shotRange: 500 };
  let effects: Effect[] = [];
  let popups: Popup[] = [];
  const hitFlashUntil = new Map<number, number>();
  let towerFlashUntil = 0;
  let lastState: BattleState | null = null;
  let mouse: Point | null = null;
  let hoverSide: 'left' | 'right' = 'right';
  canvas.addEventListener('mousemove', (event) => {
    const rect = canvas.getBoundingClientRect();
    mouse = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  });
  canvas.addEventListener('mouseleave', () => { mouse = null; });

  const P = (point: Point): Point => projectToScreen(point, view);
  const flashingColor = (nowMs: number, enemyId: number, until: Map<number, number>): string =>
    nowMs < (until.get(enemyId) ?? 0) ? '#FFFFFF' : TEXT_COLOR;

  /** Path of a world circle under the mapping (ellipse-like off-center).
   *  Small circles use the local radial/tangential scales as an ellipse;
   *  larger areas (tesseract barrier) use the
   *  mapped polygon outline so the shown area matches the判定 area. */
  function pathWorldCircle(center: Point, radius: number): void {
    if (radius <= 60) {
      const p = P(center);
      const scales = localScales(center, view);
      const rotation = Math.atan2(p.y - view.centerY, p.x - view.centerX);
      c.beginPath();
      c.ellipse(p.x, p.y, Math.max(0.5, scales.radial * radius),
        Math.max(0.5, scales.tangential * radius), rotation, 0, Math.PI * 2);
      return;
    }
    const segments = radius <= 100 ? 24 : radius <= 250 ? 36 : 48;
    c.beginPath();
    for (let i = 0; i <= segments; i++) {
      const angle = (i / segments) * Math.PI * 2;
      const p = P({ x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius });
      if (i === 0) c.moveTo(p.x, p.y); else c.lineTo(p.x, p.y);
    }
    c.closePath();
  }

  /** Subdivided world straight line, mapped segment by segment. */
  function pathWorldLine(from: Point, to: Point, step = 40): void {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const segments = Math.max(1, Math.min(64, Math.ceil(length / step)));
    const start = P(from);
    c.moveTo(start.x, start.y);
    for (let i = 1; i <= segments; i++) {
      const p = P({
        x: from.x + ((to.x - from.x) * i) / segments,
        y: from.y + ((to.y - from.y) * i) / segments,
      });
      c.lineTo(p.x, p.y);
    }
  }

  function ring(at: Point, radius: number, color: string, alpha: number, lineWidthPx: number): void {
    c.save();
    c.globalAlpha = Math.max(0, alpha);
    c.strokeStyle = color;
    c.lineWidth = lineWidthPx;
    pathWorldCircle(at, Math.max(0.1, radius));
    c.stroke();
    c.restore();
  }

  /** Enemy / node / Au20 hit circle: an undistorted screen circle
   *  (2026-12-28 owner instruction), sized by the tangential scale. */
  function pathHitCircle(center: Point): void {
    const p = P(center);
    const radiusPx = Math.max(0.5, localScales(center, view).tangential * ENEMY_RADIUS);
    c.beginPath();
    c.arc(p.x, p.y, radiusPx, 0, Math.PI * 2);
  }

  /** Circular AoE判定 area: a circle in mapped coordinates, hence
   *  also a screen circle (see aoeScreenRadius). Matches the判定. */
  function pathAoeCircle(center: Point, radius: number): void {
    const p = P(center);
    c.beginPath();
    c.arc(p.x, p.y, Math.max(0.1, aoeScreenRadius(center, radius, view)), 0, Math.PI * 2);
  }

  function ringAoe(at: Point, radius: number, color: string, alpha: number, lineWidthPx: number): void {
    c.save();
    c.globalAlpha = Math.max(0, alpha);
    c.strokeStyle = color;
    c.lineWidth = lineWidthPx;
    pathAoeCircle(at, Math.max(0.1, radius));
    c.stroke();
    c.restore();
  }

  function pushEffect(effect: Effect): void {
    effects.push(effect);
    if (effects.length > EFFECT_LIMIT) effects = effects.slice(effects.length - EFFECT_LIMIT);
  }

  function consume(events: readonly BattleEvent[], now: number): void {
    for (const event of events) {
      switch (event.type) {
        case 'direct-hit': {
          popups.push({
            startedAt: now, position: event.position,
            offsetX: (Math.random() * 2 - 1) * 10,
            amount: event.amount, critical: event.critical,
          });
          if (popups.length > POPUP_LIMIT) popups = popups.slice(popups.length - POPUP_LIMIT);
          break;
        }
        case 'enemy-hit':
          hitFlashUntil.set(event.enemyId, now + 80);
          break;
        case 'enemy-death': {
          const { position, glyph } = event;
          pushEffect({
            startedAt: now, durationMs: 200,
            draw: (progress) => {
              const p = P(position);
              c.save();
              c.globalAlpha = 1 - progress;
              c.fillStyle = TEXT_COLOR;
              c.textAlign = 'center';
              c.textBaseline = 'middle';
              const font = glyphFontPx(20, position, view, 13, 26) * (1 - progress * 0.8);
              c.font = `${font}px ${FONT_FAMILY}`;
              c.fillText(glyph, p.x, p.y);
              c.restore();
            },
          });
          break;
        }
        case 'reaction': {
          const { kind, origin } = event;
          if (kind === 'fire>water') {
            // Quench: white cracks on the single target, no ring.
            pushEffect({
              startedAt: now, durationMs: 300,
              draw: (progress) => {
                c.save();
                c.globalAlpha = 1 - progress;
                c.strokeStyle = '#FFFFFF';
                c.lineWidth = 1.5;
                c.beginPath();
                for (let i = 0; i < 6; i++) {
                  const angle = i * Math.PI / 3 + 0.4;
                  const length = ENEMY_RADIUS * (0.5 + progress);
                  pathWorldLine(origin, {
                    x: origin.x + Math.cos(angle) * length,
                    y: origin.y + Math.sin(angle) * length,
                  });
                }
                c.stroke();
                c.restore();
              },
            });
          } else if (kind !== 'lightning>water') {
            const primary = kind.split('>')[0] as Element;
            pushEffect({
              startedAt: now, durationMs: 300,
              draw: (progress) => ringAoe(origin, 100 * progress, COLORS[primary], 1 - progress, 2.5),
            });
          }
          break;
        }
        case 'conduction': {
          const { from, targets } = event;
          pushEffect({
            startedAt: now, durationMs: 200,
            draw: (progress) => {
              c.save();
              c.globalAlpha = 1 - progress;
              c.strokeStyle = COLORS.lightning;
              c.lineWidth = 2;
              c.beginPath();
              let previous = from;
              for (const target of targets) {
                const midX = (previous.x + target.x) / 2;
                const midY = (previous.y + target.y) / 2;
                const dx = target.x - previous.x, dy = target.y - previous.y;
                const length = Math.hypot(dx, dy) || 1;
                const bend = Math.min(30, length * 0.15);
                const mid = { x: midX - (dy / length) * bend, y: midY + (dx / length) * bend };
                pathWorldLine(previous, mid);
                pathWorldLine(mid, target);
                previous = target;
              }
              c.stroke();
              c.restore();
            },
          });
          break;
        }
        case 'explosion': {
          const { position, element, radius } = event;
          pushEffect({
            startedAt: now, durationMs: 350,
            draw: (progress) => ringAoe(position, radius * progress, COLORS[element], 1 - progress, 3),
          });
          break;
        }
        case 'spawn': {
          const { position, spawnClass } = event;
          pushEffect({
            startedAt: now, durationMs: 300,
            draw: (progress) => ring(
              position, ENEMY_RADIUS * (0.5 + progress), TEXT_COLOR,
              0.5 * (1 - progress), spawnClass === 3 ? 4 : 1.5,
            ),
          });
          break;
        }
        case 'tower-hit':
          towerFlashUntil = now + 200;
          break;
        case 'weapon-fire': {
          const { from, to, element } = event;
          pushEffect({
            startedAt: now, durationMs: 250,
            draw: (progress) => {
              c.save();
              c.globalAlpha = 1 - progress;
              c.strokeStyle = COLORS[element];
              c.lineWidth = 3;
              c.beginPath();
              pathWorldLine(from, to);
              c.stroke();
              c.restore();
            },
          });
          break;
        }
        case 'weapon-warning':
        case 'settlement':
        case 'enemy-escape':
        case 'elite-unimplemented':
          break;
        case 'boss-group-wrap':
          // Group loop happens at the display edge; no effect. The
          // cumulative count is read from sim state for the dataset below.
          break;
        case 'boss-spawn': {
          const { position } = event;
          pushEffect({
            startedAt: now, durationMs: 500,
            draw: (progress) => ring(position, 120 * progress, TEXT_COLOR, 1 - progress, 4),
          });
          break;
        }
        case 'boss-collapse':
        case 'boss-self-destruct': {
          const { position } = event;
          pushEffect({
            startedAt: now, durationMs: 500,
            draw: (progress) => ring(position, 200 * progress, '#FF3B30', 1 - progress, 4),
          });
          break;
        }
        case 'boss-charge': {
          const { position } = event;
          pushEffect({
            startedAt: now, durationMs: 500,
            draw: (progress) => ring(position, 160 * (1 - progress), '#FF3B30', 1 - progress, 4),
          });
          break;
        }
        case 'methyl-transition': {
          const { position, element } = event;
          pushEffect({
            startedAt: now, durationMs: 1000,
            draw: (progress) => ring(position, 300 * progress, COLORS[element], 1 - progress, 3),
          });
          break;
        }
        case 'teleport': {
          const { from, to, actuators } = event;
          pushEffect({
            startedAt: now, durationMs: 600,
            draw: (progress) => {
              c.save();
              c.globalAlpha = 1 - progress;
              c.strokeStyle = COLORS.lightning;
              c.lineWidth = 2;
              c.beginPath();
              for (const actuator of actuators) pathWorldLine(actuator, from);
              pathWorldLine(from, to);
              c.stroke();
              c.restore();
            },
          });
          break;
        }
        case 'turret-fire': {
          const { from } = event;
          pushEffect({
            startedAt: now, durationMs: 150,
            draw: (progress) => ring(from, ENEMY_RADIUS * (0.5 + progress), TEXT_COLOR, 0.6 * (1 - progress), 1.5),
          });
          break;
        }
        case 'branch': {
          const { segments, element } = event;
          pushEffect({
            startedAt: now, durationMs: 300,
            draw: (progress) => {
              c.save();
              c.globalAlpha = 1 - progress;
              c.strokeStyle = COLORS[element];
              c.lineWidth = 2;
              c.beginPath();
              for (const segment of segments) pathWorldLine(segment.from, segment.to);
              c.stroke();
              c.restore();
            },
          });
          break;
        }
        case 'vortex': {
          const { position, radius, element } = event;
          pushEffect({
            startedAt: now, durationMs: 300,
            draw: (progress) => ringAoe(position, radius * progress, COLORS[element], 1 - progress, 2.5),
          });
          break;
        }
        case 'element-change': {
          const color = COLORS[event.element];
          pushEffect({
            startedAt: now, durationMs: 300,
            draw: (progress) => ring({ x: 0, y: 0 }, COMBAT_RULES.towerRadius * (1 + progress), color, 1 - progress, 2.5),
          });
          break;
        }
      }
    }
  }

  /** Priority-target corner marker in screen space around a world point. */
  function priorityMarker(position: Point, worldHalfSize: number): void {
    const p = P(position);
    const half = Math.max(14, Math.min(44, localScales(position, view).tangential * worldHalfSize));
    const arm = 10;
    c.save();
    c.strokeStyle = COLORS.lightning;
    c.lineWidth = 2;
    c.beginPath();
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const cx = p.x + sx * half, cy = p.y + sy * half;
      c.moveTo(cx - sx * arm, cy);
      c.lineTo(cx, cy);
      c.lineTo(cx, cy - sy * arm);
    }
    c.stroke();
    c.restore();
  }

  function draw(state: BattleState | null): void {
    const now = performance.now();
    const rect = canvas.getBoundingClientRect(), ratio = window.devicePixelRatio || 1;
    width = rect.width; height = rect.height;
    const w = Math.round(width * ratio), h = Math.round(height * ratio);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const shotRange = state ? range(state.config.rangeLevel) : 500;
    view = {
      centerX: width / 2,
      centerY: height / 2,
      displayRadius: Math.max(1, Math.min(width, height) / 2 - DISPLAY_MARGIN_PX),
      shotRange,
    };
    if (state !== lastState) {
      if (state && lastState && state.tick < lastState.tick) {
        effects = []; popups = []; hitFlashUntil.clear(); towerFlashUntil = 0;
      }
      if (state) consume(state.events, now);
      lastState = state;
    }
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.fillStyle = '#101a23';
    c.fillRect(0, 0, width, height);
    // Guide circles at 1R / 2R / 3R (square-root display, 2026-12-28): the 3R
    // circle fits the canvas short side; labels sit at each top point.
    const guides = [
      { multiple: 1, label: '射程', color: '#33505e' },
      { multiple: 2, label: '×2', color: '#243a45' },
      { multiple: 3, label: '×3', color: '#2c4653' },
    ] as const;
    c.save();
    c.lineWidth = 1;
    c.font = `11px ${FONT_FAMILY}`;
    c.textAlign = 'left';
    c.textBaseline = 'top';
    for (const guide of guides) {
      const r = displayRatio(shotRange * guide.multiple, shotRange) * view.displayRadius;
      c.strokeStyle = guide.color;
      c.beginPath();
      c.arc(view.centerX, view.centerY, r, 0, Math.PI * 2);
      c.stroke();
      c.fillStyle = '#7f929d';
      c.fillText(guide.label, view.centerX + 6, view.centerY - r + 4);
    }
    c.restore();
    // Tower: mapped disc, capped in screen pixels (see TOWER_MAX_RADIUS_PX).
    const towerRadiusPx = Math.min(
      TOWER_MAX_RADIUS_PX,
      displayRatio(COMBAT_RULES.towerRadius, shotRange) * view.displayRadius,
    );
    c.fillStyle = state ? COLORS[state.element] : '#b5ded8';
    c.beginPath(); c.arc(view.centerX, view.centerY, towerRadiusPx, 0, Math.PI * 2); c.fill();
    if (now < towerFlashUntil) {
      c.strokeStyle = '#FF3B30';
      c.lineWidth = 4;
      c.beginPath(); c.arc(view.centerX, view.centerY, towerRadiusPx, 0, Math.PI * 2); c.stroke();
    }
    c.fillStyle = '#101a23';
    const coreHalf = towerRadiusPx * 0.32;
    c.fillRect(view.centerX - coreHalf, view.centerY - coreHalf, coreHalf * 2, coreHalf * 2);
    if (state) {
      // Graph bonds under the nodes.
      const enemyById = new Map(state.enemies.map(e => [e.id, e]));
      for (const boss of state.bosses) {
        c.save();
        c.strokeStyle = '#4b6973';
        c.lineWidth = 1.5;
        c.beginPath();
        for (const [a, b] of boss.edges) {
          const ea = enemyById.get(boss.nodeEnemyIds[a]!);
          const eb = enemyById.get(boss.nodeEnemyIds[b]!);
          if (!ea || !eb) continue;
          // Group loop (2026-12-27): a bond whose endpoint groups are
          // on different loop shifts crosses the seam; skip it instead
          // of drawing a line across the screen. It reappears once both
          // groups have looped.
          if ((boss.groupWrapShifts[ea.groupId ?? -1] ?? 0)
            !== (boss.groupWrapShifts[eb.groupId ?? -1] ?? 0)) continue;
          const pa = P(ea.position), pb = P(eb.position);
          const outside = (q: Point) => q.x < -90 || q.x > width + 90 || q.y < -90 || q.y > height + 90;
          if (outside(pa) && outside(pb)) continue;
          pathWorldLine(ea.position, eb.position, 120);
        }
        c.stroke();
        c.restore();
      }
      // Draw order follows depth (fullerene z / helix sin(theta), N29):
      // back nodes first, front nodes last. Stable for equal depth.
      for (const enemy of [...state.enemies].sort((a, b) => (a.depthZ ?? 0) - (b.depthZ ?? 0))) {
        // Cull far off-canvas enemies (chain ends beyond 3R, fleeing
        // Au20); a barrier may still reach in, so allow for its extent.
        const centerScreen = P(enemy.position);
        const reach = enemy.barrierRadius !== undefined && enemy.barrierRadius > ENEMY_RADIUS
          ? localScales(enemy.position, view).tangential * enemy.barrierRadius : 0;
        if (centerScreen.x < -90 - reach || centerScreen.x > width + 90 + reach
          || centerScreen.y < -90 - reach || centerScreen.y > height + 90 + reach) continue;
        if (enemy.kind === 'enemy-projectile') {
          // Enemy projectiles are numerous; a small filled diamond keeps
          // them readable without a hit circle or glyph text.
          c.save();
          c.fillStyle = flashingColor(now, enemy.id, hitFlashUntil);
          c.beginPath();
          c.moveTo(centerScreen.x, centerScreen.y - 5);
          c.lineTo(centerScreen.x + 5, centerScreen.y);
          c.lineTo(centerScreen.x, centerScreen.y + 5);
          c.lineTo(centerScreen.x - 5, centerScreen.y);
          c.closePath();
          c.fill();
          c.restore();
          if (state.priority === enemy.id) priorityMarker(enemy.position, ENEMY_RADIUS + 8);
          continue;
        }
        if (enemy.au20Nodes) {
          // Au20: 20 shared-HP cores, projected tetrahedron lattice, z<0 alpha 0.4.
          const flashing = now < (hitFlashUntil.get(enemy.id) ?? 0);
          for (const node of au20NodePositions(enemy.position, state.tick / 60)) {
            c.save();
            c.globalAlpha = node.z < 0 ? 0.4 : 1;
            c.strokeStyle = flashing ? '#FFFFFF' : '#FFD84D';
            c.lineWidth = flashing ? 2.5 : 1.5;
            pathHitCircle(node);
            c.stroke();
            const p = P(node);
            c.fillStyle = flashing ? '#FFFFFF' : '#FFD84D';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.font = `${glyphFontPx(13, node, view, 10, 16)}px ${FONT_FAMILY}`;
            c.fillText('Au', p.x, p.y);
            c.restore();
          }
          if (state.priority === enemy.id) priorityMarker(enemy.position, ENEMY_RADIUS + 50);
          continue;
        }
        if (enemy.graphId !== undefined) {
          const flashing = now < (hitFlashUntil.get(enemy.id) ?? 0);
          const boss = state.bosses.find(b => b.id === enemy.graphId);
          const allSameRole = boss !== undefined && state.enemies
            .filter(e => e.graphId === boss.id).every(e => e.role === enemy.role);
          c.save();
          // Fullerene back nodes (rotated z<0) render at alpha 0.4,
          // abbreviation included (U18; abbreviation link is a reading).
          // Helix depth changes draw order only; opacity is constant (N29).
          if (boss?.kind.startsWith('fullerene') && enemy.depthZ !== undefined && enemy.depthZ < 0) c.globalAlpha = 0.4;
          c.strokeStyle = flashing ? '#FFFFFF' : '#4b6973';
          c.lineWidth = flashing ? 2.5 : 1;
          pathHitCircle(enemy.position);
          c.stroke();
          const p = P(enemy.position);
          const fontPx = glyphFontPx(14, enemy.position, view, 11, 17);
          c.fillStyle = flashing ? '#FFFFFF' : TEXT_COLOR;
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.font = `${fontPx}px ${FONT_FAMILY}`;
          c.fillText(enemy.symbol ?? enemy.glyph, p.x, p.y);
          if (enemy.role && !allSameRole) {
            // Role abbreviation: 60% size, offset 0.6x width/height to the
            // upper right; only Cnst takes the (fixed) element color.
            const abbr = ROLE_ABBR[enemy.role];
            c.font = `${fontPx * ROLE_ABBR_SCALE}px ${FONT_FAMILY}`;
            const symbolWidth = c.measureText(enemy.symbol ?? '').width;
            c.fillStyle = enemy.role === 'canister' && enemy.canisterElement
              ? COLORS[enemy.canisterElement] : TEXT_COLOR;
            c.fillText(abbr, p.x + symbolWidth * ROLE_ABBR_SCALE + fontPx * 0.6,
              p.y - fontPx * ROLE_ABBR_SCALE - 4);
          }
          c.restore();
          if (state.priority === enemy.id) priorityMarker(enemy.position, ENEMY_RADIUS + 8);
          continue;
        }
        if (enemy.barrierRadius !== undefined && enemy.barrierRadius > ENEMY_RADIUS) {
          c.save();
          c.globalAlpha = 0.07;
          c.fillStyle = BARRIER_COLOR;
          pathWorldCircle(enemy.position, enemy.barrierRadius);
          c.fill();
          c.globalAlpha = 0.8;
          c.strokeStyle = BARRIER_COLOR;
          c.lineWidth = 2;
          pathWorldCircle(enemy.position, enemy.barrierRadius);
          c.stroke();
          c.restore();
        }
        const flashing = now < (hitFlashUntil.get(enemy.id) ?? 0);
        c.save();
        c.strokeStyle = flashing ? '#FFFFFF' : '#4b6973';
        c.lineWidth = flashing ? 2.5 : 1;
        pathHitCircle(enemy.position);
        c.stroke();
        const p = P(enemy.position);
        c.fillStyle = flashing ? '#FFFFFF' : TEXT_COLOR;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = `${glyphFontPx(18, enemy.position, view, 12, 24)}px ${FONT_FAMILY}`;
        c.fillText(enemy.glyph, p.x, p.y);
        c.restore();
        if (state.priority === enemy.id) priorityMarker(enemy.position, ENEMY_RADIUS + 8);
      }
      for (const vortex of state.vortexes) {
        c.save();
        c.globalAlpha = 0.12;
        c.fillStyle = COLORS[vortex.element];
        pathAoeCircle(vortex.position, vortex.radius);
        c.fill();
        c.globalAlpha = 0.7;
        c.strokeStyle = COLORS[vortex.element];
        c.lineWidth = 2;
        pathAoeCircle(vortex.position, vortex.radius);
        c.stroke();
        c.restore();
      }
      // Zanpa arcs (2026-12-29): thick band between radius +/- thickness/2,
      // subdivided along the arc before the square-root mapping so the
      // shown band tracks the判定 band. A brighter center line marks the
      // arc itself.
      for (const arc of state.zanpaArcs) {
        const steps = Math.max(4, Math.min(48,
          Math.ceil(((arc.endAngle - arc.startAngle) * arc.radius) / 25)));
        const pointAt = (angle: number, radius: number): Point => P({
          x: arc.center.x + Math.cos(angle) * radius,
          y: arc.center.y + Math.sin(angle) * radius,
        });
        c.save();
        c.globalAlpha = 0.35;
        c.fillStyle = COLORS[arc.element];
        c.beginPath();
        for (let i = 0; i <= steps; i++) {
          const angle = arc.startAngle + ((arc.endAngle - arc.startAngle) * i) / steps;
          const q = pointAt(angle, arc.radius + arc.thickness / 2);
          if (i === 0) c.moveTo(q.x, q.y); else c.lineTo(q.x, q.y);
        }
        for (let i = steps; i >= 0; i--) {
          const angle = arc.startAngle + ((arc.endAngle - arc.startAngle) * i) / steps;
          const q = pointAt(angle, Math.max(0, arc.radius - arc.thickness / 2));
          c.lineTo(q.x, q.y);
        }
        c.closePath();
        c.fill();
        c.globalAlpha = 0.9;
        c.strokeStyle = COLORS[arc.element];
        c.lineWidth = 2.5;
        c.beginPath();
        for (let i = 0; i <= steps; i++) {
          const angle = arc.startAngle + ((arc.endAngle - arc.startAngle) * i) / steps;
          const q = pointAt(angle, arc.radius);
          if (i === 0) c.moveTo(q.x, q.y); else c.lineTo(q.x, q.y);
        }
        c.stroke();
        c.restore();
      }
      for (const bit of state.orbitBits) {
        c.save();
        c.fillStyle = COLORS[bit.element];
        const p = P(bit.position);
        c.beginPath(); c.arc(p.x, p.y, 6, 0, Math.PI * 2); c.fill();
        c.strokeStyle = TEXT_COLOR;
        c.lineWidth = 1;
        c.beginPath(); c.arc(p.x, p.y, 6, 0, Math.PI * 2); c.stroke();
        c.restore();
      }
      for (const missile of state.missiles) {
        c.fillStyle = COLORS[missile.element];
        const p = P(missile.position);
        c.beginPath(); c.arc(p.x, p.y, 5, 0, Math.PI * 2); c.fill();
        c.strokeStyle = COLORS[missile.element];
        c.lineWidth = 1.5;
        pathAoeCircle(missile.lastKnown, missile.blastRadius);
        c.stroke();
      }
      for (const b of state.bullets) {
        c.fillStyle = COLORS[b.element];
        const p = P(b.position);
        c.beginPath(); c.arc(p.x, p.y, 3.5, 0, Math.PI * 2); c.fill();
      }
    }
    effects = effects.filter(effect => now - effect.startedAt < effect.durationMs);
    for (const effect of effects) {
      effect.draw((now - effect.startedAt) / effect.durationMs);
    }
    popups = popups.filter(popup => now - popup.startedAt < 800);
    c.save();
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const popup of popups) {
      const ageMs = now - popup.startedAt;
      const p = P(popup.position);
      const x = p.x + popup.offsetX;
      const y = p.y - 18 - 40 * ageMs / 1000;
      c.globalAlpha = ageMs <= 500 ? 1 : 1 - (ageMs - 500) / 300;
      c.fillStyle = popup.critical ? '#FF3B30' : '#FFFFFF';
      c.font = `${popup.critical ? 20 : 16}px ${FONT_FAMILY}`;
      c.fillText(formatMagnitude(popup.amount) + (popup.critical ? '！' : ''), x, y);
    }
    c.restore();
    // Node hover panel: role -> additional info -> part -> formula, HP and
    // capacity, actuator CD. Opposite bottom corner of the canvas (the
    // left/right UI columns are outside the canvas), leader line, no
    // reaction prediction. Central 45-55% band keeps the previous side.
    let hoverNodeId = '';
    if (state && mouse) {
      const world = screenToWorld(mouse, view);
      const node = state.enemies
        .filter(e => e.graphId !== undefined && Math.hypot(e.position.x - world.x, e.position.y - world.y) <= ENEMY_RADIUS)
        .sort((a, b) => Math.hypot(a.position.x - world.x, a.position.y - world.y)
          - Math.hypot(b.position.x - world.x, b.position.y - world.y)
          || (b.depthZ ?? 0) - (a.depthZ ?? 0) || a.id - b.id)[0];
      if (node) {
        hoverNodeId = String(node.id);
        const nodeScreen = P(node.position);
        hoverSide = hoverSideForRatio(nodeScreen.x / width, hoverSide);
        const boss = state.bosses.find(b => b.id === node.graphId);
        const roleName = { core: 'コア', turret: 'タレット', canister: 'キャニスター', actuator: 'アクチュエーター' }[node.role ?? 'core'];
        const additional = [
          node.sharedGroupId ? 'HP共有' : '',
          node.role === 'canister' && node.canisterElement
            ? `固定属性 ${{ water: '水', fire: '火', lightning: '雷' }[node.canisterElement]}` : '',
          node.independentNode ? '独立ノード' : '',
          // Fullerene initial lat/lon; front/back is not shown (decided).
          node.additionalInfo ?? '',
          node.monomer ? `球${node.monomer}` : '',
        ].filter(Boolean).join('・');
        const hpRatio = node.maxHp && node.maxHp.m > 0
          ? Math.max(0, Math.min(1, (node.hp.m / node.maxHp.m) * 10 ** (node.hp.e - node.maxHp.e))) : 0;
        const lines = [
          roleName,
          ...(additional ? [additional] : []),
          node.part ?? '',
          node.formula ?? '',
          `HP ${formatMagnitude(node.hp)} / ${formatMagnitude(node.maxHp ?? node.hp)} (${Math.floor(hpRatio * 100)}%)`,
          ...(boss?.kind === 'heme' && node.role === 'actuator' && boss.hemeNextTeleportTick !== null
            ? [`テレポートCD ${Math.max(0, (boss.hemeNextTeleportTick - state.tick) / 60).toFixed(1)}s`] : []),
          ...(boss && node.role === 'actuator' && boss.actuatorNextTicks[node.id] !== undefined
            ? [`${boss.nucleic ? '召喚' : '発射'}CD ${Math.max(0, (boss.actuatorNextTicks[node.id]! - state.tick) / 60).toFixed(1)}s`] : []),
          ...(boss?.methyl ? [`属性状態 ${{ basic: '基本', changed: '変化後', third: '第3' }[boss.methyl.state]}`] : []),
        ];
        const panelWidth = Math.min(300, width - 24), lineHeight = 20;
        const panelHeight = lines.length * lineHeight + 34;
        const panelX = hoverSide === 'right' ? width - panelWidth - 12 : 12;
        const panelY = height - panelHeight - 12;
        c.save();
        c.strokeStyle = TEXT_COLOR;
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(nodeScreen.x, nodeScreen.y);
        c.lineTo(panelX + panelWidth / 2, panelY);
        c.stroke();
        c.fillStyle = 'rgba(16,26,35,0.92)';
        c.fillRect(panelX, panelY, panelWidth, panelHeight);
        c.strokeRect(panelX, panelY, panelWidth, panelHeight);
        c.fillStyle = TEXT_COLOR;
        c.textAlign = 'left';
        c.textBaseline = 'top';
        c.font = `14px ${FONT_FAMILY}`;
        lines.forEach((line, i) => c.fillText(line, panelX + 10, panelY + 8 + i * lineHeight));
        // Capacity stacked bar in fixed water/fire/lightning order.
        const capacityLimit = node.capacityLimit ?? node.maxHp;
        if (node.capacity && capacityLimit) {
          const barY = panelY + 8 + lines.length * lineHeight;
          const barWidth = panelWidth - 20;
          let offset = 0;
          const fractions = capacityBarFractions(node.capacity, capacityLimit);
          (['water', 'fire', 'lightning'] as const).forEach((element, i) => {
            const fraction = fractions[i]!;
            c.fillStyle = COLORS[element];
            c.fillRect(panelX + 10 + offset * barWidth, barY, fraction * barWidth, 10);
            offset += fraction;
          });
          c.strokeStyle = TEXT_COLOR;
          c.strokeRect(panelX + 10, barY, barWidth, 10);
        }
        c.restore();
      }
    }
    canvas.dataset.hoverNode = hoverNodeId;
    canvas.dataset.rendered = 'true';
    canvas.dataset.tick = String(state?.tick ?? 0);
    canvas.dataset.status = state?.status ?? 'prepare';
    canvas.dataset.effects = String(effects.length);
    canvas.dataset.popups = String(popups.length);
    canvas.dataset.missiles = String(state?.missiles.length ?? 0);
    canvas.dataset.enemies = String(state?.enemies.length ?? 0);
    canvas.dataset.gold = String(state?.enemies.filter(e => e.kind === 'gold').length ?? 0);
    canvas.dataset.aiming = state?.aimingSlot === null || state?.aimingSlot === undefined ? '' : String(state.aimingSlot);
    canvas.dataset.vortexes = String(state?.vortexes.length ?? 0);
    canvas.dataset.zanpaArcs = String(state?.zanpaArcs.length ?? 0);
    canvas.dataset.orbitBits = String(state?.orbitBits.length ?? 0);
    canvas.dataset.bosses = String(state?.bosses.length ?? 0);
    canvas.dataset.bossNodes = String(state?.enemies.filter(e => e.graphId !== undefined).length ?? 0);
    canvas.dataset.groupWraps = String(state?.bosses.reduce((sum, b) => sum + b.groupWrapCount, 0) ?? 0);
    // Square-root-display geometry for E2E click math (2026-12-28).
    canvas.dataset.displayRadius = String(view.displayRadius);
    canvas.dataset.shotRange = String(view.shotRange);
  }

  return {
    draw,
    project: (x: number, y: number): Point => screenToWorld({ x, y }, view),
  };
}
