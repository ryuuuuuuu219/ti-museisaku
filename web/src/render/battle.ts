import type { BattleEvent, BattleState, Point } from '../sim/battle';
import type { Element } from '../sim/input';
import { range } from '../sim/formulas';
import { au20NodePositions, COMBAT_RULES } from '../sim/catalog';
import { ENEMY_RADIUS } from '../sim/definitions';
import { formatMagnitude, type Magnitude } from '../sim/numeric';
import type { NodeRole } from '../sim/graph';

/** Adopted element colors (N51). */
const COLORS: Record<Element, string> = { water: '#4DA6FF', fire: '#FF684D', lightning: '#FFD84D' };
const TEXT_COLOR = '#F2F2F2';
const FONT_FAMILY = 'system-ui,"Yu Gothic",sans-serif';
const BARRIER_COLOR = '#7FD4FF'; // tesseract barrier: light blue (2026-12-26)
export const ROLE_ABBR: Record<NodeRole, string> = { core: 'Core', turret: 'Tret', canister: 'Cnst', actuator: 'Actr' };
/** Node main-symbol size (provisional 16, N52) and abbreviation scale. */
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

interface Effect {
  readonly startedAt: number;
  readonly durationMs: number;
  readonly draw: (c: CanvasRenderingContext2D, progress: number, scale: number) => void;
}
interface Popup {
  readonly startedAt: number;
  readonly position: Point;
  readonly offsetX: number;
  readonly amount: Magnitude;
  readonly critical: boolean;
}

function ring(c: CanvasRenderingContext2D, at: Point, radius: number, color: string, alpha: number, width: number, scale: number): void {
  c.save();
  c.globalAlpha = Math.max(0, alpha);
  c.strokeStyle = color;
  c.lineWidth = width / scale;
  c.beginPath();
  c.arc(at.x, at.y, Math.max(0.1, radius), 0, Math.PI * 2);
  c.stroke();
  c.restore();
}

/**
 * Presentation only: effects and damage popups live here, consume the
 * simulation's per-tick events, and never affect sim results or its RNG.
 * Simultaneous events are shown simultaneously (no time-shifted staging).
 */
export function createBattleRenderer(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  const c = context;
  let scale = 1, width = 1, height = 1;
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
            draw: (ctx, progress) => {
              ctx.save();
              ctx.translate(position.x, position.y);
              ctx.scale(1, -1);
              ctx.globalAlpha = 1 - progress;
              ctx.fillStyle = TEXT_COLOR;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.font = `${30 * (1 - progress * 0.8)}px ${FONT_FAMILY}`;
              ctx.fillText(glyph, 0, 0);
              ctx.restore();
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
              draw: (ctx, progress, s) => {
                ctx.save();
                ctx.globalAlpha = 1 - progress;
                ctx.strokeStyle = '#FFFFFF';
                ctx.lineWidth = 1.5 / s;
                ctx.beginPath();
                for (let i = 0; i < 6; i++) {
                  const angle = i * Math.PI / 3 + 0.4;
                  const length = ENEMY_RADIUS * (0.5 + progress);
                  ctx.moveTo(origin.x, origin.y);
                  ctx.lineTo(origin.x + Math.cos(angle) * length, origin.y + Math.sin(angle) * length);
                }
                ctx.stroke();
                ctx.restore();
              },
            });
          } else if (kind !== 'lightning>water') {
            const primary = kind.split('>')[0] as Element;
            pushEffect({
              startedAt: now, durationMs: 300,
              draw: (ctx, progress, s) => ring(ctx, origin, 100 * progress, COLORS[primary], 1 - progress, 2.5, s),
            });
          }
          break;
        }
        case 'conduction': {
          const { from, targets } = event;
          pushEffect({
            startedAt: now, durationMs: 200,
            draw: (ctx, progress, s) => {
              ctx.save();
              ctx.globalAlpha = 1 - progress;
              ctx.strokeStyle = COLORS.lightning;
              ctx.lineWidth = 2 / s;
              ctx.beginPath();
              let previous = from;
              for (const target of targets) {
                const midX = (previous.x + target.x) / 2;
                const midY = (previous.y + target.y) / 2;
                const dx = target.x - previous.x, dy = target.y - previous.y;
                const length = Math.hypot(dx, dy) || 1;
                const bend = Math.min(30, length * 0.15);
                ctx.moveTo(previous.x, previous.y);
                ctx.lineTo(midX - dy / length * bend, midY + dx / length * bend);
                ctx.lineTo(target.x, target.y);
                previous = target;
              }
              ctx.stroke();
              ctx.restore();
            },
          });
          break;
        }
        case 'explosion': {
          const { position, element, radius } = event;
          pushEffect({
            startedAt: now, durationMs: 350,
            draw: (ctx, progress, s) => ring(ctx, position, radius * progress, COLORS[element], 1 - progress, 3, s),
          });
          break;
        }
        case 'spawn': {
          const { position, spawnClass } = event;
          pushEffect({
            startedAt: now, durationMs: 300,
            draw: (ctx, progress, s) => ring(
              ctx, position, ENEMY_RADIUS * (0.5 + progress), TEXT_COLOR,
              0.5 * (1 - progress), spawnClass === 3 ? 4 : 1.5, s,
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
            draw: (ctx, progress, s) => {
              ctx.save();
              ctx.globalAlpha = 1 - progress;
              ctx.strokeStyle = COLORS[element];
              ctx.lineWidth = 3 / s;
              ctx.beginPath();
              ctx.moveTo(from.x, from.y);
              ctx.lineTo(to.x, to.y);
              ctx.stroke();
              ctx.restore();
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
          // Group loop happens off-screen; no effect. The cumulative
          // count is read from sim state for the dataset below.
          break;
        case 'boss-spawn': {
          const { position } = event;
          pushEffect({
            startedAt: now, durationMs: 500,
            draw: (ctx, progress, sc) => ring(ctx, position, 120 * progress, TEXT_COLOR, 1 - progress, 4, sc),
          });
          break;
        }
        case 'boss-collapse':
        case 'boss-self-destruct': {
          const { position } = event;
          pushEffect({
            startedAt: now, durationMs: 500,
            draw: (ctx, progress, sc) => ring(ctx, position, 200 * progress, '#FF3B30', 1 - progress, 4, sc),
          });
          break;
        }
        case 'boss-charge': {
          const { position } = event;
          pushEffect({
            startedAt: now, durationMs: 500,
            draw: (ctx, progress, sc) => ring(ctx, position, 160 * (1 - progress), '#FF3B30', 1 - progress, 4, sc),
          });
          break;
        }
        case 'methyl-transition': {
          const { position, element } = event;
          pushEffect({
            startedAt: now, durationMs: 1000,
            draw: (ctx, progress, sc) => ring(ctx, position, 300 * progress, COLORS[element], 1 - progress, 3, sc),
          });
          break;
        }
        case 'teleport': {
          const { from, to, actuators } = event;
          pushEffect({
            startedAt: now, durationMs: 600,
            draw: (ctx, progress, sc) => {
              ctx.save();
              ctx.globalAlpha = 1 - progress;
              ctx.strokeStyle = COLORS.lightning;
              ctx.lineWidth = 2 / sc;
              ctx.beginPath();
              for (const actuator of actuators) {
                ctx.moveTo(actuator.x, actuator.y);
                ctx.lineTo(from.x, from.y);
              }
              ctx.moveTo(from.x, from.y);
              ctx.lineTo(to.x, to.y);
              ctx.stroke();
              ctx.restore();
            },
          });
          break;
        }
        case 'turret-fire': {
          const { from } = event;
          pushEffect({
            startedAt: now, durationMs: 150,
            draw: (ctx, progress, sc) => ring(ctx, from, ENEMY_RADIUS * (0.5 + progress), TEXT_COLOR, 0.6 * (1 - progress), 1.5, sc),
          });
          break;
        }
        case 'branch': {
          const { segments, element } = event;
          pushEffect({
            startedAt: now, durationMs: 300,
            draw: (ctx, progress, sc) => {
              ctx.save();
              ctx.globalAlpha = 1 - progress;
              ctx.strokeStyle = COLORS[element];
              ctx.lineWidth = 2 / sc;
              ctx.beginPath();
              for (const segment of segments) {
                ctx.moveTo(segment.from.x, segment.from.y);
                ctx.lineTo(segment.to.x, segment.to.y);
              }
              ctx.stroke();
              ctx.restore();
            },
          });
          break;
        }
        case 'vortex': {
          const { position, radius, element } = event;
          pushEffect({
            startedAt: now, durationMs: 300,
            draw: (ctx, progress, sc) => ring(ctx, position, radius * progress, COLORS[element], 1 - progress, 2.5, sc),
          });
          break;
        }
        case 'blackhole': {
          const { center, element } = event;
          pushEffect({
            startedAt: now, durationMs: 300,
            draw: (ctx, progress, sc) => ring(ctx, center, 60 * progress, COLORS[element], 1 - progress, 2.5, sc),
          });
          break;
        }
        case 'unify': {
          const color = COLORS[event.element];
          pushEffect({
            startedAt: now, durationMs: 400,
            draw: (ctx, progress, sc) => ring(ctx, { x: 0, y: 0 }, COMBAT_RULES.towerRadius * (1 + progress * 2), color, 1 - progress, 3, sc),
          });
          break;
        }
        case 'element-change': {
          const color = COLORS[event.element];
          pushEffect({
            startedAt: now, durationMs: 300,
            draw: (ctx, progress, s) => ring(ctx, { x: 0, y: 0 }, COMBAT_RULES.towerRadius * (1 + progress), color, 1 - progress, 2.5, s),
          });
          break;
        }
      }
    }
  }

  function draw(state: BattleState | null): void {
    const now = performance.now();
    if (state !== lastState) {
      if (state && lastState && state.tick < lastState.tick) {
        effects = []; popups = []; hitFlashUntil.clear(); towerFlashUntil = 0;
      }
      if (state) consume(state.events, now);
      lastState = state;
    }
    const rect = canvas.getBoundingClientRect(), ratio = window.devicePixelRatio || 1;
    width = rect.width; height = rect.height;
    const w = Math.round(width * ratio), h = Math.round(height * ratio);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const shotRange = state ? range(state.config.rangeLevel) : 500;
    scale = Math.min(width, height) / (shotRange * 2.5);
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.fillStyle = '#101a23';
    c.fillRect(0, 0, width, height);
    c.save();
    c.translate(width / 2, height / 2);
    c.scale(scale, -scale);
    c.strokeStyle = '#2a414c';
    c.lineWidth = 1 / scale;
    c.beginPath(); c.arc(0, 0, shotRange, 0, Math.PI * 2); c.stroke();
    c.fillStyle = state ? COLORS[state.element] : '#b5ded8';
    c.beginPath(); c.arc(0, 0, COMBAT_RULES.towerRadius, 0, Math.PI * 2); c.fill();
    if (now < towerFlashUntil) {
      c.strokeStyle = '#FF3B30';
      c.lineWidth = 4 / scale;
      c.beginPath(); c.arc(0, 0, COMBAT_RULES.towerRadius, 0, Math.PI * 2); c.stroke();
    }
    c.fillStyle = '#101a23';
    c.fillRect(-10, -10, 20, 20);
    if (state) {
      // Graph bonds under the nodes.
      const enemyById = new Map(state.enemies.map(e => [e.id, e]));
      for (const boss of state.bosses) {
        c.save();
        c.strokeStyle = '#4b6973';
        c.lineWidth = 1.5 / scale;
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
          c.moveTo(ea.position.x, ea.position.y);
          c.lineTo(eb.position.x, eb.position.y);
        }
        c.stroke();
        c.restore();
      }
      // Draw order follows depth (fullerene z / helix sin(theta), N29):
      // back nodes first, front nodes last. Stable for equal depth.
      for (const enemy of [...state.enemies].sort((a, b) => (a.depthZ ?? 0) - (b.depthZ ?? 0))) {
        if (enemy.au20Nodes) {
          // Au20: 20 shared-HP cores, projected tetrahedron lattice, z<0 alpha 0.4.
          const flashing = now < (hitFlashUntil.get(enemy.id) ?? 0);
          for (const node of au20NodePositions(enemy.position, state.tick / 60)) {
            c.save();
            c.globalAlpha = node.z < 0 ? 0.4 : 1;
            c.translate(node.x, node.y);
            c.scale(1, -1);
            c.strokeStyle = flashing ? '#FFFFFF' : '#FFD84D';
            c.lineWidth = (flashing ? 2.5 : 1.5) / scale;
            c.beginPath(); c.arc(0, 0, ENEMY_RADIUS, 0, Math.PI * 2); c.stroke();
            c.fillStyle = flashing ? '#FFFFFF' : '#FFD84D';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.font = `16px ${FONT_FAMILY}`;
            c.fillText('Au', 0, 0);
            c.restore();
          }
          if (state.priority === enemy.id) {
            const r = ENEMY_RADIUS + 8, arm = 10;
            c.save();
            c.strokeStyle = COLORS.lightning;
            c.lineWidth = 2 / scale;
            c.beginPath();
            for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
              const cx = enemy.position.x + sx * r, cy = enemy.position.y + sy * r;
              c.moveTo(cx - sx * arm, cy);
              c.lineTo(cx, cy);
              c.lineTo(cx, cy - sy * arm);
            }
            c.stroke();
            c.restore();
          }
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
          c.translate(enemy.position.x, enemy.position.y);
          c.scale(1, -1);
          c.strokeStyle = flashing ? '#FFFFFF' : '#4b6973';
          c.lineWidth = (flashing ? 2.5 : 1) / scale;
          c.beginPath(); c.arc(0, 0, ENEMY_RADIUS, 0, Math.PI * 2); c.stroke();
          c.fillStyle = flashing ? '#FFFFFF' : TEXT_COLOR;
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.font = `${NODE_MAIN_FONT_PX}px ${FONT_FAMILY}`;
          c.fillText(enemy.symbol ?? enemy.glyph, 0, 0);
          if (enemy.role && !allSameRole) {
            // Role abbreviation: 60% size, offset 0.6x width/height to the
            // upper right; only Cnst takes the (fixed) element color.
            const abbr = ROLE_ABBR[enemy.role];
            c.font = `${NODE_MAIN_FONT_PX * ROLE_ABBR_SCALE}px ${FONT_FAMILY}`;
            const width = c.measureText(enemy.symbol ?? '').width;
            c.fillStyle = enemy.role === 'canister' && enemy.canisterElement
              ? COLORS[enemy.canisterElement] : TEXT_COLOR;
            c.fillText(abbr, width * ROLE_ABBR_SCALE + 10,
              -NODE_MAIN_FONT_PX * ROLE_ABBR_SCALE - 4);
          }
          c.restore();
          if (state.priority === enemy.id) {
            const r = ENEMY_RADIUS + 8, arm = 10;
            c.save();
            c.strokeStyle = COLORS.lightning;
            c.lineWidth = 2 / scale;
            c.beginPath();
            for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
              const cx = enemy.position.x + sx * r, cy = enemy.position.y + sy * r;
              c.moveTo(cx - sx * arm, cy);
              c.lineTo(cx, cy);
              c.lineTo(cx, cy - sy * arm);
            }
            c.stroke();
            c.restore();
          }
          continue;
        }
        if (enemy.barrierRadius !== undefined && enemy.barrierRadius > ENEMY_RADIUS) {
          c.save();
          c.globalAlpha = 0.18;
          c.fillStyle = BARRIER_COLOR;
          c.beginPath(); c.arc(enemy.position.x, enemy.position.y, enemy.barrierRadius, 0, Math.PI * 2); c.fill();
          c.globalAlpha = 0.8;
          c.strokeStyle = BARRIER_COLOR;
          c.lineWidth = 2 / scale;
          c.beginPath(); c.arc(enemy.position.x, enemy.position.y, enemy.barrierRadius, 0, Math.PI * 2); c.stroke();
          c.restore();
        }
        const flashing = now < (hitFlashUntil.get(enemy.id) ?? 0);
        c.save();
        c.translate(enemy.position.x, enemy.position.y);
        c.scale(1, -1);
        c.strokeStyle = flashing ? '#FFFFFF' : '#4b6973';
        c.lineWidth = (flashing ? 2.5 : 1) / scale;
        c.beginPath(); c.arc(0, 0, ENEMY_RADIUS, 0, Math.PI * 2); c.stroke();
        c.fillStyle = flashing ? '#FFFFFF' : TEXT_COLOR;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = `30px ${FONT_FAMILY}`;
        c.fillText(enemy.glyph, 0, 0);
        c.restore();
        if (state.priority === enemy.id) {
          const r = ENEMY_RADIUS + 8, arm = 10;
          c.save();
          c.strokeStyle = COLORS.lightning;
          c.lineWidth = 2 / scale;
          c.beginPath();
          for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
            const cx = enemy.position.x + sx * r, cy = enemy.position.y + sy * r;
            c.moveTo(cx - sx * arm, cy);
            c.lineTo(cx, cy);
            c.lineTo(cx, cy - sy * arm);
          }
          c.stroke();
          c.restore();
        }
      }
      for (const vortex of state.vortexes) {
        c.save();
        c.globalAlpha = 0.12;
        c.fillStyle = COLORS[vortex.element];
        c.beginPath(); c.arc(vortex.position.x, vortex.position.y, vortex.radius, 0, Math.PI * 2); c.fill();
        c.globalAlpha = 0.7;
        c.strokeStyle = COLORS[vortex.element];
        c.lineWidth = 2 / scale;
        c.beginPath(); c.arc(vortex.position.x, vortex.position.y, vortex.radius, 0, Math.PI * 2); c.stroke();
        c.restore();
      }
      for (const blackhole of state.blackholes) {
        c.save();
        c.strokeStyle = COLORS[blackhole.element];
        c.lineWidth = 1.5 / scale;
        c.beginPath(); c.arc(blackhole.center.x, blackhole.center.y, 12 / scale, 0, Math.PI * 2); c.stroke();
        for (const bit of blackhole.bits) {
          c.globalAlpha = 0.05;
          c.fillStyle = COLORS[blackhole.element];
          c.beginPath(); c.arc(bit.x, bit.y, blackhole.radius, 0, Math.PI * 2); c.fill();
          c.globalAlpha = 0.9;
          c.beginPath(); c.arc(bit.x, bit.y, 8 / scale, 0, Math.PI * 2); c.fill();
        }
        c.restore();
      }
      for (const bit of state.orbitBits) {
        c.save();
        c.fillStyle = COLORS[bit.element];
        c.beginPath(); c.arc(bit.position.x, bit.position.y, 7 / scale, 0, Math.PI * 2); c.fill();
        c.strokeStyle = TEXT_COLOR;
        c.lineWidth = 1 / scale;
        c.beginPath(); c.arc(bit.position.x, bit.position.y, 7 / scale, 0, Math.PI * 2); c.stroke();
        c.restore();
      }
      for (const missile of state.missiles) {
        c.fillStyle = COLORS[missile.element];
        c.beginPath(); c.arc(missile.position.x, missile.position.y, 6 / scale, 0, Math.PI * 2); c.fill();
        c.strokeStyle = COLORS[missile.element];
        c.lineWidth = 1.5 / scale;
        c.beginPath(); c.arc(missile.lastKnown.x, missile.lastKnown.y, missile.blastRadius, 0, Math.PI * 2); c.stroke();
      }
      for (const b of state.bullets) {
        c.fillStyle = COLORS[b.element];
        c.beginPath(); c.arc(b.position.x, b.position.y, 4 / scale, 0, Math.PI * 2); c.fill();
      }
    }
    effects = effects.filter(effect => now - effect.startedAt < effect.durationMs);
    for (const effect of effects) {
      effect.draw(c, (now - effect.startedAt) / effect.durationMs, scale);
    }
    c.restore();
    popups = popups.filter(popup => now - popup.startedAt < 800);
    c.save();
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const popup of popups) {
      const ageMs = now - popup.startedAt;
      const x = width / 2 + (popup.position.x + popup.offsetX) * scale;
      const y = height / 2 - (popup.position.y + 20 + 40 * ageMs / 1000) * scale;
      c.globalAlpha = ageMs <= 500 ? 1 : 1 - (ageMs - 500) / 300;
      c.fillStyle = popup.critical ? '#FF3B30' : '#FFFFFF';
      c.font = `${popup.critical ? 20 : 16}px ${FONT_FAMILY}`;
      c.fillText(formatMagnitude(popup.amount) + (popup.critical ? '！' : ''), x, y);
    }
    c.restore();
    // Node hover panel: role -> additional info -> part -> formula, HP and
    // capacity, actuator CD. Opposite bottom corner, leader line, no
    // reaction prediction. Central 45-55% band keeps the previous side.
    let hoverNodeId = '';
    if (state && mouse) {
      const world = { x: (mouse.x - width / 2) / scale, y: (height / 2 - mouse.y) / scale };
      const node = state.enemies
        .filter(e => e.graphId !== undefined && Math.hypot(e.position.x - world.x, e.position.y - world.y) <= ENEMY_RADIUS)
        .sort((a, b) => Math.hypot(a.position.x - world.x, a.position.y - world.y)
          - Math.hypot(b.position.x - world.x, b.position.y - world.y)
          || (b.depthZ ?? 0) - (a.depthZ ?? 0) || a.id - b.id)[0];
      if (node) {
        hoverNodeId = String(node.id);
        const screenX = width / 2 + node.position.x * scale;
        hoverSide = hoverSideForRatio(screenX / width, hoverSide);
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
        const panelWidth = 300, lineHeight = 20;
        const panelHeight = lines.length * lineHeight + 34;
        const panelX = hoverSide === 'right' ? width - panelWidth - 12 : 12;
        // Clear the bottom battle-bar overlay (2026-12-28 layout).
        const panelY = height - panelHeight - 116;
        c.save();
        c.strokeStyle = TEXT_COLOR;
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(screenX, height / 2 - node.position.y * scale);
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
    canvas.dataset.blackholes = String(state?.blackholes.length ?? 0);
    canvas.dataset.orbitBits = String(state?.orbitBits.length ?? 0);
    canvas.dataset.timeScale = String(state?.timeScale ?? 1);
    canvas.dataset.bosses = String(state?.bosses.length ?? 0);
    canvas.dataset.bossNodes = String(state?.enemies.filter(e => e.graphId !== undefined).length ?? 0);
    canvas.dataset.groupWraps = String(state?.bosses.reduce((sum, b) => sum + b.groupWrapCount, 0) ?? 0);
  }

  return {
    draw,
    project: (x: number, y: number): Point => ({ x: (x - width / 2) / scale, y: (height / 2 - y) / scale }),
  };
}
