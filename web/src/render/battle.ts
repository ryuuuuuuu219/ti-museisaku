import type { BattleEvent, BattleState, Point } from '../sim/battle';
import type { Element } from '../sim/input';
import { range } from '../sim/formulas';
import { au20NodePositions, COMBAT_RULES } from '../sim/catalog';
import { ENEMY_RADIUS } from '../sim/definitions';
import { formatMagnitude, type Magnitude } from '../sim/numeric';

/** Adopted element colors (N51). */
const COLORS: Record<Element, string> = { water: '#4DA6FF', fire: '#FF684D', lightning: '#FFD84D' };
const TEXT_COLOR = '#F2F2F2';
const BARRIER_COLOR = '#7FD4FF'; // tesseract barrier: light blue (2026-12-26)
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
              ctx.font = `${30 * (1 - progress * 0.8)}px sans-serif`;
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
          break;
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
      for (const enemy of state.enemies) {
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
            c.font = '16px sans-serif';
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
        c.font = '30px sans-serif';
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
      c.font = `${popup.critical ? 20 : 16}px sans-serif`;
      c.fillText(formatMagnitude(popup.amount) + (popup.critical ? '！' : ''), x, y);
    }
    c.restore();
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
  }

  return {
    draw,
    project: (x: number, y: number): Point => ({ x: (x - width / 2) / scale, y: (height / 2 - y) / scale }),
  };
}
