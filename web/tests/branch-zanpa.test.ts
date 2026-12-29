import { describe, expect, it } from 'vitest';
import {
  advanceBattle, createBattle, ZANPA_REHIT_INTERVAL_TICKS,
  type BattleConfig, type BattleState, type Enemy, type ZanpaArcState,
} from '../src/sim/battle';
import { normalEnemy, ZERO_LEVELS } from '../src/sim/catalog';
import { compare, magnitude, subtract } from '../src/sim/numeric';
import { replayBattle } from '../src/sim/replay';
import {
  WEAPON_STAT_FIELDS, weaponStatPresetStats, type WeaponEntryId, type WeaponInstance,
} from '../src/sim/weapons';

const config: BattleConfig = { ...ZERO_LEVELS, mode: 'test', seed: 42, tier: 1, element: 'water' };
const spawn = (enemy: Enemy) => ({ type: 'spawn-test' as const, enemy });
const baseShotOff = { type: 'test-base-shot-off' as const, enabled: true };
function stepMany(state: BattleState, ticks: number): BattleState {
  for (let i = 0; i < ticks; i++) state = advanceBattle(state, []);
  return state;
}
function instance(entryId: WeaponEntryId, stats: Record<string, number>): WeaponInstance {
  return {
    id: 1, entryId, element: 'fire', points: 400,
    stats: { ...weaponStatPresetStats(entryId, 'central', () => 0), ...stats },
    linkedSlot: null, decoration: null,
  };
}
const tough = (id: number, x: number, y: number): Enemy => ({
  ...normalEnemy(id, 'cross', 1, 1, { x, y }), hp: magnitude(1, 50000), maxHp: magnitude(1, 50000), speed: 0,
});
const hpLost = (s: BattleState, id: number): number => {
  const enemy = s.enemies.find(e => e.id === id)!;
  const lost = subtract(enemy.maxHp!, enemy.hp);
  return lost.m * 10 ** lost.e;
};

describe('stat fields (2026-12-29 branch/zanpa revision)', () => {
  it('branch: split angle 10..75, reach radius abolished', () => {
    for (const entryId of ['branch-cd', 'branch-linked'] as const) {
      const fields = WEAPON_STAT_FIELDS[entryId];
      expect(fields.some(f => f.key === 'reachRadius')).toBe(false);
      const split = fields.find(f => f.key === 'splitAngleDegrees')!;
      expect([split.min, split.max]).toEqual([10, 75]);
    }
  });
  it('zanpa: range ratio replaced by lifetime 0.4..1.5s, initial radius 80..300U', () => {
    for (const entryId of ['zanpa-cd', 'zanpa-linked'] as const) {
      const fields = WEAPON_STAT_FIELDS[entryId];
      expect(fields.some(f => f.key === 'rangeRatio')).toBe(false);
      const duration = fields.find(f => f.key === 'duration')!;
      expect([duration.min, duration.max, duration.unit]).toEqual([0.4, 1.5, '秒']);
      const radius = fields.find(f => f.key === 'slashLength')!;
      expect([radius.min, radius.max]).toEqual([80, 300]);
    }
  });
});

describe('branch opening angle and segment length', () => {
  const fireBranch = (branches: number): BattleState => {
    const weapons = [instance('branch-cd', {
      cooldown: 20, splitAngleDegrees: 40, generations: 2, branches,
    }), null, null, null, null];
    let s = createBattle({ ...config, weapons });
    s = advanceBattle(s, [spawn(tough(1, 400, 0)), baseShotOff]);
    return advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
  };
  it.each([
    [2, [-40, 40]],
    [4, [-40, -20, 20, 40]],
    [8, [-40, -30, -20, -10, 10, 20, 30, 40]],
  ])('branches %i open at ceil(id/2)*split/branches*2 degrees', (branches, expected) => {
    const s = fireBranch(branches);
    const branch = s.events.find(e => e.type === 'branch');
    expect(branch?.type).toBe('branch');
    if (branch?.type !== 'branch') return;
    // Every segment is exactly 100U (reach = generations x 100U).
    for (const segment of branch.segments) {
      expect(Math.hypot(segment.to.x - segment.from.x, segment.to.y - segment.from.y))
        .toBeCloseTo(100, 9);
    }
    const childAngles = branch.segments.slice(1)
      .map(seg => Math.atan2(seg.to.y - seg.from.y, seg.to.x - seg.from.x) * 180 / Math.PI)
      .sort((a, b) => a - b);
    expect(childAngles).toHaveLength(expected.length);
    childAngles.forEach((angle, i) => expect(angle).toBeCloseTo(expected[i]!, 9));
  });

  it('generation multiplier is the generation number, hits are per generation', () => {
    const weapons = [instance('branch-cd', {
      cooldown: 20, splitAngleDegrees: 10, generations: 3, branches: 2,
    }), null, null, null, null];
    let s = createBattle({ ...config, weapons });
    // Enemy 1 is touched by generation 2 only (x2). Enemy 2 sits on the
    // generation 2/3 boundary and is hit by generation 2 (x2, once
    // despite two branches) and generation 3 (x3) for x5 total.
    s = advanceBattle(s, [spawn(tough(1, 150, 0)), spawn(tough(2, 200, 0)), baseShotOff]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(hpLost(s, 1)).toBeGreaterThan(0);
    expect(hpLost(s, 2) / hpLost(s, 1)).toBeCloseTo(2.5, 6);
  });
});

describe('zanpa arcs', () => {
  const fireZanpa = (stats: Record<string, number>, enemies: Enemy[], seed = 42): BattleState => {
    const weapons = [instance('zanpa-cd', { cooldown: 20, ...stats }), null, null, null, null];
    let s = createBattle({ ...config, seed, weapons });
    s = advanceBattle(s, [...enemies.map(spawn), baseShotOff]);
    return advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
  };

  it('spawns count copies of the full -45..+45 degree arc, overlapped', () => {
    const s = fireZanpa({ slashLength: 200, duration: 1.5, count: 4 }, [tough(1, 400, 0)]);
    expect(s.zanpaArcs).toHaveLength(4);
    const deg = 180 / Math.PI;
    for (const arc of s.zanpaArcs) {
      expect(arc.radius).toBe(200);
      expect(arc.thickness).toBeCloseTo(40, 9); // 0.08 x range 500
      // Every copy keeps the full 90 degree span and spawns overlapped
      // at the same place; they separate by velocity differences.
      expect(arc.startAngle * deg).toBeCloseTo(-45, 9);
      expect(arc.endAngle * deg).toBeCloseTo(45, 9);
      expect(arc.center).toEqual({ x: 0, y: 0 });
    }
    const velocities = new Set(s.zanpaArcs.map(a => `${a.velocity.x},${a.velocity.y}`));
    expect(velocities.size).toBeGreaterThan(1);
  });

  it('draws radial speed 100..500 and tangential ratio -1..1 per arc, unnormalized', () => {
    for (let seed = 0; seed < 20; seed++) {
      const s = fireZanpa({ slashLength: 200, duration: 1.5, count: 8 }, [tough(1, 400, 0)], seed);
      expect(s.zanpaArcs).toHaveLength(8);
      for (const arc of s.zanpaArcs) {
        // Target direction is +x, so velocity.x is the radial component.
        expect(arc.velocity.x).toBeGreaterThanOrEqual(100);
        expect(arc.velocity.x).toBeLessThanOrEqual(500);
        expect(Math.abs(arc.velocity.y / arc.velocity.x)).toBeLessThanOrEqual(1);
        expect(Math.hypot(arc.velocity.x, arc.velocity.y)).toBeLessThanOrEqual(500 * Math.SQRT2 + 1e-9);
      }
    }
  });

  it('arcs translate with their velocity and expire after the lifetime', () => {
    let s = fireZanpa({ slashLength: 200, duration: 0.4, count: 1 }, [tough(1, 400, 0)]);
    const velocity = s.zanpaArcs[0]!.velocity;
    s = stepMany(s, 10);
    expect(s.zanpaArcs).toHaveLength(1);
    expect(s.zanpaArcs[0]!.center.x).toBeCloseTo(velocity.x * 10 / 60, 9);
    expect(s.zanpaArcs[0]!.center.y).toBeCloseTo(velocity.y * 10 / 60, 9);
    // 0.4s = 24 ticks including the spawn tick.
    s = stepMany(s, 12);
    expect(s.zanpaArcs).toHaveLength(1);
    s = stepMany(s, 1);
    expect(s.zanpaArcs).toHaveLength(0);
  });

  it('hit teleports the enemy beyond the判定 edge and re-hits on re-contact', () => {
    let s = fireZanpa({ slashLength: 200, duration: 1.5, count: 1 }, [tough(1, 200, 0)]);
    const afterFire = s.enemies.find(e => e.id === 1)!;
    expect(compare(afterFire.hp, afterFire.maxHp!)).toBeLessThan(0);
    // Teleported out of the band (center-line distance > 40 + margin).
    const arc = s.zanpaArcs[0]!;
    const radialGap = Math.abs(Math.hypot(
      afterFire.position.x - arc.center.x, afterFire.position.y - arc.center.y) - arc.radius);
    const endpointGap = Math.min(
      ...[arc.startAngle, arc.endAngle].map(angle => Math.hypot(
        afterFire.position.x - (arc.center.x + Math.cos(angle) * arc.radius),
        afterFire.position.y - (arc.center.y + Math.sin(angle) * arc.radius))));
    expect(Math.min(radialGap, endpointGap)).toBeGreaterThan(40);
    const lostAfterFire = hpLost(s, 1);
    const positionAfterFire = { ...afterFire.position };
    s = stepMany(s, 30);
    // The arc catches up, hits again and keeps pushing.
    expect(hpLost(s, 1)).toBeGreaterThan(lostAfterFire);
    const later = s.enemies.find(e => e.id === 1)!;
    expect(Math.hypot(later.position.x - positionAfterFire.x,
      later.position.y - positionAfterFire.y)).toBeGreaterThan(10);
  });

  it('graph boss nodes take damage without teleporting', () => {
    const node: Enemy = { ...tough(1, 200, 0), graphId: 999, nodeId: 0, role: 'core' };
    const s = fireZanpa({ slashLength: 200, duration: 1.5, count: 1 }, [node]);
    const after = s.enemies.find(e => e.id === 1)!;
    expect(compare(after.hp, after.maxHp!)).toBeLessThan(0);
    expect(after.position).toEqual({ x: 200, y: 0 });
  });

  // A slow arc that stays in contact with an enemy at (200, 0), used
  // to observe the per-enemy re-hit interval deterministically.
  const contactArc = (id: number, slot: number): ZanpaArcState => ({
    id, slot, element: 'fire', center: { x: 0, y: 0 }, radius: 200,
    startAngle: -Math.PI / 4, endAngle: Math.PI / 4,
    velocity: { x: 10, y: 0 }, thickness: 40, damage: magnitude(1, 6),
    remainingTicks: 600, ageTicks: 1,
  });

  it('per-enemy re-hit interval is 0.5s: no hit inside, re-hit after', () => {
    expect(ZANPA_REHIT_INTERVAL_TICKS).toBe(30);
    const node: Enemy = { ...tough(1, 200, 0), graphId: 999, nodeId: 0, role: 'core' };
    let s = fireZanpa({ slashLength: 200, duration: 1.5, count: 1 }, [node]);
    const lostAfterFire = hpLost(s, 1);
    expect(lostAfterFire).toBeGreaterThan(0);
    // Replace the fired arc with one that stays in contact. The hit
    // landed on tick 1, so ticks 2..30 are inside the interval.
    s = { ...s, zanpaArcs: [contactArc(100, 0)] };
    s = stepMany(s, 29);
    expect(hpLost(s, 1)).toBeCloseTo(lostAfterFire, 6);
    // Tick 31 is exactly 0.5s after the hit: contact re-hits.
    s = stepMany(s, 1);
    expect(hpLost(s, 1)).toBeGreaterThan(lostAfterFire);
  });

  it('the interval applies across arcs and activations', () => {
    const node: Enemy = { ...tough(1, 200, 0), graphId: 999, nodeId: 0, role: 'core' };
    const weapons = [instance('zanpa-cd', { cooldown: 20 }), null, null, null, null];
    let s = createBattle({ ...config, weapons });
    s = advanceBattle(s, [spawn(node), baseShotOff]);
    // Two arcs from different slots touch the enemy on the same tick:
    // only the first hits, the second is inside the interval.
    s = { ...s, zanpaArcs: [contactArc(100, 0), contactArc(101, 1)] };
    s = advanceBattle(s, []);
    const lostOnce = hpLost(s, 1);
    expect(lostOnce).toBeGreaterThan(0);
    s = stepMany(s, 29);
    expect(hpLost(s, 1)).toBeCloseTo(lostOnce, 6);
    s = stepMany(s, 1);
    // Exactly one more hit lands after the interval, not two.
    expect(hpLost(s, 1) / lostOnce).toBeCloseTo(2, 6);
  });

  it('shared-core group is one interval unit', () => {
    const core = (id: number, y: number): Enemy => ({
      ...tough(id, 200, y), graphId: 999, nodeId: id, role: 'core',
      sharedGroupId: '999:core',
    });
    const weapons = [instance('zanpa-cd', { cooldown: 20 }), null, null, null, null];
    let s = createBattle({ ...config, weapons });
    s = advanceBattle(s, [spawn(core(1, 0)), spawn(core(2, 10)), baseShotOff]);
    s = { ...s, zanpaArcs: [contactArc(100, 0), contactArc(101, 1)] };
    s = advanceBattle(s, []);
    const lostOnce = hpLost(s, 1);
    expect(lostOnce).toBeGreaterThan(0);
    expect(hpLost(s, 2)).toBeCloseTo(lostOnce, 6);
    s = stepMany(s, 30);
    // One more application to the group after the interval.
    expect(hpLost(s, 1) / lostOnce).toBeCloseTo(2, 6);
  });

  it('no teleport during the interval for normal enemies', () => {
    let s = fireZanpa({ slashLength: 200, duration: 1.5, count: 1 }, [tough(1, 200, 0)]);
    const lostAfterFire = hpLost(s, 1);
    // Put the enemy back inside a contact arc during the interval.
    s = {
      ...s, zanpaArcs: [contactArc(100, 0)],
      enemies: s.enemies.map(e => ({ ...e, position: { x: 200, y: 0 } })),
    };
    s = stepMany(s, 29);
    expect(hpLost(s, 1)).toBeCloseTo(lostAfterFire, 6);
    expect(s.enemies.find(e => e.id === 1)!.position).toEqual({ x: 200, y: 0 });
    s = stepMany(s, 1);
    expect(hpLost(s, 1)).toBeGreaterThan(lostAfterFire);
    expect(s.enemies.find(e => e.id === 1)!.position.x).toBeGreaterThan(200);
  });

  it('replay v22 reproduces zanpa draws; v21 is rejected', () => {
    const weapons = [instance('zanpa-cd', {
      cooldown: 20, slashLength: 200, duration: 1.5, count: 4,
    }), null, null, null, null];
    const cfg = { ...config, weapons };
    const frames = [
      { tick: 0, commands: [spawn(tough(1, 200, 0)), baseShotOff] },
      { tick: 1, commands: [{ type: 'weapon' as const, slot: 0 }] },
    ];
    let s = createBattle(cfg);
    s = advanceBattle(s, frames[0]!.commands);
    s = advanceBattle(s, frames[1]!.commands);
    s = stepMany(s, 28);
    const replayed = replayBattle({ version: 22, config: cfg, frames, finalTick: 30 });
    expect(replayed.zanpaArcs).toEqual(s.zanpaArcs);
    expect(replayed.enemies.map(e => e.position)).toEqual(s.enemies.map(e => e.position));
    expect(() => replayBattle({
      version: 21 as never, config: cfg, frames, finalTick: 30,
    })).toThrow(/Unsupported replay/);
  });
});
