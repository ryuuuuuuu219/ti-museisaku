import { describe, expect, it } from 'vitest';
import { advanceBattle, createBattle, MISSILE_FLIGHT_TICKS, type BattleConfig, type BattleState, type Enemy } from '../src/sim/battle';
import { normalEnemy, ZERO_LEVELS } from '../src/sim/catalog';
import { compare, magnitude } from '../src/sim/numeric';
import { createSeededRandom } from '../src/sim/random';
import {
  drawWeaponInstance, dropTable, linkWarnings, validateEquipment, WEAPON_STAT_FIELDS, weaponBitCount,
  weaponDropEligible, weaponPerformance, weaponStatPresetStats,
  type WeaponEntryId, type WeaponInstance,
} from '../src/sim/weapons';

const config: BattleConfig = { ...ZERO_LEVELS, mode: 'test', seed: 42, tier: 1, element: 'water' };
const scalar = (n: { m: number; e: number }) => n.m * 10 ** n.e;
const spawn = (enemy: Enemy) => ({ type: 'spawn-test' as const, enemy });
function stepMany(state: BattleState, ticks: number): BattleState {
  for (let i = 0; i < ticks; i++) state = advanceBattle(state, []);
  return state;
}
/** Strong-individual stats: CD 20s, link probability 100%. */
function instance(entryId: WeaponEntryId, overrides: Partial<WeaponInstance> = {}): WeaponInstance {
  return {
    id: 1, entryId, element: 'fire', points: 10_000_000,
    stats: weaponStatPresetStats(entryId, 'strong', () => 0),
    linkedSlot: null, decoration: null, ...overrides,
  };
}
const tough = (id: number, x: number, y: number): Enemy => ({
  ...normalEnemy(id, 'cross', 1, 1, { x, y }), hp: magnitude(1, 50000), maxHp: magnitude(1, 50000), speed: 0,
});
const damaged = (s: BattleState, id: number): boolean => {
  const enemy = s.enemies.find(e => e.id === id);
  return enemy !== undefined && compare(enemy.hp, enemy.maxHp!) < 0;
};

describe('drop table and individual stats (K08, redesign 2026-12-29)', () => {
  it('registers T1-T5 weights and T6 uniform kinds', () => {
    const t1 = dropTable(1);
    const prob = (id: WeaponEntryId) => t1.find(r => r.entry.id === id)!.probability;
    expect(prob('railgun')).toBeCloseTo(0.4);
    expect(prob('missile')).toBeCloseTo(0.4);
    expect(prob('zanpa-cd')).toBeCloseTo(0.1);
    expect(prob('zanpa-linked')).toBeCloseTo(0.1);
    expect(prob('vortex')).toBe(0);
    for (let t = 1; t <= 6; t++) {
      const table = dropTable(t);
      expect(table).toHaveLength(10);
      expect(table.reduce((sum, r) => sum + r.probability, 0)).toBeCloseTo(1);
    }
    const t6 = dropTable(6);
    const p6 = (id: WeaponEntryId) => t6.find(r => r.entry.id === id)!.probability;
    // T6: 8 kinds uniform 12.5%, split entries 6.25% each.
    expect(p6('railgun')).toBeCloseTo(0.125);
    expect(p6('missile-linked')).toBeCloseTo(0.125);
    expect(p6('branch-cd')).toBeCloseTo(0.0625);
    expect(p6('zanpa-linked')).toBeCloseTo(0.0625);
    // Deleted kinds' weights removed, rest renormalized:
    // totals T2 1.5, T3 2.5, T4 2.6, T5 3.2.
    const total = (t: number) => dropTable(t).reduce((sum, r) => sum + r.weight, 0);
    expect(total(2)).toBeCloseTo(1.5); expect(total(3)).toBeCloseTo(2.5);
    expect(total(4)).toBeCloseTo(2.6); expect(total(5)).toBeCloseTo(3.2);
  });
  it('draws deterministically with P formula and stats inside their ranges', () => {
    const a = drawWeaponInstance(1, 50, createSeededRandom(7), 1);
    const b = drawWeaponInstance(1, 50, createSeededRandom(7), 1);
    expect(a).toEqual(b);
    expect(a.points).toBe(30); // T1W50
    expect(drawWeaponInstance(6, 50, createSeededRandom(7), 1).points).toBe(80); // T6W50
    for (let seed = 0; seed < 200; seed++) {
      const drawn = drawWeaponInstance(6, 100, createSeededRandom(seed), seed);
      for (const f of WEAPON_STAT_FIELDS[drawn.entryId]) {
        const v = drawn.stats[f.key]!;
        expect(v).toBeGreaterThanOrEqual(f.min);
        expect(v).toBeLessThanOrEqual(f.max);
        if (f.integer) expect(Number.isInteger(v)).toBe(true);
      }
      if (drawn.stats.cooldown !== undefined) {
        expect(drawn.stats.cooldown).toBeGreaterThanOrEqual(20);
        expect(drawn.stats.cooldown).toBeLessThanOrEqual(45);
      }
      if (drawn.stats.linkProbability !== undefined) {
        expect(drawn.stats.linkProbability).toBeGreaterThanOrEqual(0.3);
        expect(drawn.stats.linkProbability).toBeLessThanOrEqual(1);
      }
    }
  });
  it('power comes from P alone (exponent P/40), stats from the individual', () => {
    const perf = weaponPerformance(instance('railgun', { points: 40 }));
    expect(perf.damageMultiplier).toBeCloseTo(1.3 * 3); // 3 x 1.3^(40/40)
    expect(perf.pierce).toBe(8); // strong-individual stat, independent of P
    expect(perf.cooldown).toBe(20);
    const weak = weaponPerformance(instance('railgun', {
      points: 40, stats: weaponStatPresetStats('railgun', 'weak', () => 0),
    }));
    expect(weak.damageMultiplier).toBeCloseTo(perf.damageMultiplier!);
    expect(weak.cooldown).toBe(45);
    expect(weak.pierce).toBe(0);
    // Representative values preserved from the old equal allocation.
    expect(weaponPerformance(instance('branch-cd', { points: 80 })).damageMultiplier)
      .toBeCloseTo(16.8);
    expect(weaponPerformance(instance('zanpa-cd', { points: 80 })).damageMultiplier)
      .toBeCloseTo(2.2 ** (2 ** 1.2));
  });
  it('duplicator/aegis power is bit count max(1, floor(P/15))', () => {
    expect(weaponBitCount(23.42)).toBe(1);
    expect(weaponBitCount(80)).toBe(5);
    expect(weaponBitCount(255.66)).toBe(17);
    expect(weaponPerformance(instance('aegis', { points: 80 })).bits).toBe(5);
    expect(weaponPerformance(instance('duplicator', { points: 14 })).bits).toBe(1);
  });
});

describe('equipment and link warnings (K06)', () => {
  it('enforces one per kind and keeps drawn linkedSlot untouched', () => {
    const slots = [instance('zanpa-cd', { id: 1 }), instance('zanpa-linked', { id: 2, linkedSlot: 1 }), null, null, null];
    expect(validateEquipment(slots).join()).toContain('duplicate kind');
    const ok = [instance('missile', { id: 1 }), instance('missile-linked', { id: 2, linkedSlot: 1 }), null, null, null];
    expect(validateEquipment(ok)).toEqual([]);
    expect(() => createBattle({ ...config, weapons: slots })).toThrow(/duplicate kind/);
  });
  it('warns on empty origin, self reference and origin-less cycle only', () => {
    const empty = [instance('zanpa-linked', { linkedSlot: 3 }), null, null, null, null];
    expect(linkWarnings(empty)).toEqual([{ slot: 0, reason: 'empty-origin' }]);
    const self = [instance('zanpa-linked', { linkedSlot: 1 }), null, null, null, null];
    expect(linkWarnings(self)).toEqual([{ slot: 0, reason: 'self-reference' }]);
    const cycle = [
      instance('zanpa-linked', { id: 1, linkedSlot: 2 }),
      instance('missile-linked', { id: 2, linkedSlot: 1 }), null, null, null];
    expect(linkWarnings(cycle).map(w => w.reason)).toEqual(['cycle-no-origin', 'cycle-no-origin']);
    const finite = [
      instance('railgun', { id: 1 }),
      instance('zanpa-linked', { id: 2, linkedSlot: 1 }),
      instance('missile-linked', { id: 3, linkedSlot: 2 }), null, null];
    expect(linkWarnings(finite)).toEqual([]);
  });
});

describe('T1 weapons in battle (K07)', () => {
  it('railgun raycasts with pierce and starts CD', () => {
    const weapons = [instance('railgun', { points: 40 }), null, null, null, null];
    let s = createBattle({ ...config, weapons });
    s = advanceBattle(s, [spawn(tough(1, 300, 0)), spawn(tough(2, 400, 0)), spawn(tough(3, 300, 200))]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(damaged(s, 1)).toBe(true);
    expect(damaged(s, 2)).toBe(true); // pierced
    expect(damaged(s, 3)).toBe(false); // off the ray
    expect(s.weaponSlots[0]!.cooldownRemaining).toBeGreaterThan(0);
    expect(s.events.some(e => e.type === 'weapon-fire')).toBe(true);
    expect(s.events.some(e => e.type === 'direct-hit')).toBe(true);
    const again = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(again.events.some(e => e.type === 'weapon-warning' && e.reason === 'cooldown')).toBe(true);
  });
  it('railgun counts the tesseract barrier as one pierce (2026-12-28)', () => {
    const run = (points: number, preset: 'weak' | 'strong') => {
      const weapons = [instance('railgun', {
        points, stats: weaponStatPresetStats('railgun', preset, () => 0),
      }), null, null, null, null];
      let s = createBattle({ ...config, weapons });
      const tesseract = { ...normalEnemy(1, 'tesseract', 1, 1, { x: 600, y: 0 }),
        hp: magnitude(10000), maxHp: magnitude(10000), speed: 0, barrierRadius: 100 };
      const behind = { ...normalEnemy(2, 'cross', 1, 1, { x: 800, y: 0 }),
        hp: magnitude(10000), maxHp: magnitude(10000), speed: 0 };
      s = advanceBattle(s, [spawn(tesseract), spawn(behind)]);
      s = advanceBattle(s, [{ type: 'select', point: { x: 600, y: 0 } },
        { type: 'weapon', slot: 0 }]);
      return s;
    };
    // Weak individual: pierce 0, so the barrier is the only hit (x0.1 damage).
    const stopped = run(4, 'weak');
    expect(scalar(stopped.enemies.find(e => e.id === 1)!.hp))
      .toBeCloseTo(10000 - 1.3 ** 0.1 * 3 * 0.1, 6);
    expect(scalar(stopped.enemies.find(e => e.id === 2)!.hp)).toBe(10000);
    expect(stopped.enemies.find(e => e.id === 1)!.barrierRadius).toBeCloseTo(80, 9);
    // Strong individual: pierce 8, so the shot continues to the enemy behind.
    const pierced = run(40, 'strong');
    expect(scalar(pierced.enemies.find(e => e.id === 1)!.hp))
      .toBeCloseTo(10000 - 1.3 * 3 * 0.1, 6);
    expect(scalar(pierced.enemies.find(e => e.id === 2)!.hp))
      .toBeCloseTo(10000 - 1.3 * 3, 6);
  });
  it('missile bezier flight hits a moving target after 0.8s', () => {
    const weapons = [instance('missile'), null, null, null, null];
    let s = createBattle({ ...config, weapons });
    const moving = { ...tough(1, 600, 200), speed: 150 };
    s = advanceBattle(s, [spawn(moving)]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(s.missiles.length).toBeGreaterThan(0);
    s = stepMany(s, MISSILE_FLIGHT_TICKS);
    expect(s.missiles).toHaveLength(0);
    expect(damaged(s, 1)).toBe(true);
  });
  it('zanpa CD fires toward priority and linked zanpa chains from railgun', () => {
    const weapons = [
      instance('railgun', { id: 1 }),
      instance('zanpa-linked', { id: 2, linkedSlot: 1 }), null, null, null];
    let s = createBattle({ ...config, weapons });
    s = advanceBattle(s, [spawn(tough(1, 120, 0))]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    const fired = s.events.filter(e => e.type === 'weapon-fire').map(e => e.type === 'weapon-fire' ? e.slot : -1);
    expect(fired).toContain(0);
    expect(fired).toContain(1); // one link judgment, probability capped at 100%
    expect(damaged(s, 1) || s.kills >= 1).toBe(true);
  });
  it('origin-less cycle never fires and manual linked activation warns', () => {
    const weapons = [
      instance('zanpa-linked', { id: 1, linkedSlot: 2 }),
      instance('missile-linked', { id: 2, linkedSlot: 1 }), null, null, null];
    let s = createBattle({ ...config, weapons });
    s = advanceBattle(s, [spawn(tough(1, 120, 0))]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(s.events.some(e => e.type === 'weapon-warning' && e.reason === 'linked-only')).toBe(true);
    expect(s.events.some(e => e.type === 'weapon-fire')).toBe(false);
    expect(s.missiles).toHaveLength(0);
  });
  it('coordinate aiming path arms, cancels and dispatches on click', () => {
    const weapons = [instance('vortex', { points: 400 }), null, null, null, null];
    let s = createBattle({ ...config, weapons });
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(s.aimingSlot).toBe(0);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(s.aimingSlot).toBeNull(); // second press cancels
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    s = advanceBattle(s, [{ type: 'select', point: { x: 100, y: 50 } }]);
    expect(s.aimingSlot).toBeNull();
    // Phase05: vortex is implemented; the click places it and starts CD.
    expect(s.events.some(e => e.type === 'vortex')).toBe(true);
    expect(s.vortexes).toHaveLength(1);
    expect(s.weaponSlots[0]!.cooldownRemaining).toBeGreaterThan(0); // CD starts on fire click
  });
  it('equip command changes slots and rejects duplicate kinds', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [{ type: 'equip', slot: 0, instance: instance('railgun', { id: 1 }) }]);
    expect(s.weaponSlots[0]!.instance?.entryId).toBe('railgun');
    s = advanceBattle(s, [{ type: 'equip', slot: 1, instance: instance('railgun', { id: 2 }) }]);
    expect(s.weaponSlots[1]!.instance).toBeNull();
    expect(s.events.some(e => e.type === 'weapon-warning')).toBe(true);
  });
});

describe('rewards and settlement (K08)', () => {
  it('pays category reward with post-increment multiplier', () => {
    let s = createBattle({ ...config, speedLevel: 1000 });
    const first = { ...normalEnemy(1, 'cross', 1, 1, { x: 300, y: 0 }), hp: magnitude(1), speed: 0 };
    s = advanceBattle(s, [spawn(first)]);
    // shape: increment 0.01 x 10^1 = 0.1, reward 1 x 0.1
    expect(scalar(s.rewardMultiplier)).toBeCloseTo(0.1);
    expect(scalar(s.currency)).toBeCloseTo(0.1);
    const second = { ...normalEnemy(2, 'cross', 1, 1, { x: 300, y: 0 }), hp: magnitude(1), speed: 0 };
    s = stepMany(advanceBattle(s, [spawn(second)]), 30); // wait for next shot
    expect(scalar(s.rewardMultiplier)).toBeCloseTo(0.2);
    expect(scalar(s.currency)).toBeCloseTo(0.3);
  });
  it('withdrawal settles once; no weapon below the drop conditions', () => {
    let s = createBattle({ ...config, mode: 'normal' });
    s = advanceBattle(s, [{ type: 'withdraw' }, { type: 'withdraw' }]);
    expect(s.status).toBe('withdrawn');
    expect(s.settlement).not.toBeNull();
    expect(s.settlement!.reason).toBe('withdrawn');
    expect(s.settlement!.reachedWave).toBe(1);
    // Drop conditions (2026-12-27): reached wave >= 10 and reward
    // multiplier >= 1. W1 / multiplier 0 draws nothing.
    expect(s.settlement!.weapon).toBeNull();
    const again = advanceBattle(s, [{ type: 'withdraw' }]);
    expect(again).toBe(s); // terminal state: no second settlement or draw
  });
  it('weapon drop conditions: both bounds inclusive, currency still settles', () => {
    expect(weaponDropEligible(10, magnitude(1))).toBe(true);
    expect(weaponDropEligible(9, magnitude(1))).toBe(false);
    expect(weaponDropEligible(10, magnitude(0.999))).toBe(false);
    expect(weaponDropEligible(11, magnitude(2))).toBe(true);
    const settleAt = (wave: number, multiplier: number) => {
      const base = createBattle({ ...config, mode: 'normal' });
      return advanceBattle(
        { ...base, wave, rewardMultiplier: magnitude(multiplier), currency: magnitude(123) },
        [{ type: 'withdraw' }],
      );
    };
    // Boundary exactly W10 / multiplier 1: draws one weapon.
    const boundary = settleAt(10, 1);
    expect(boundary.settlement!.weapon).not.toBeNull();
    expect(boundary.settlement!.weapon!.points)
      .toBeCloseTo(10 + 10 * (1 + (10 / 50) ** (2 / 3)));
    // Wave short: no draw, currency settlement unchanged.
    const shortWave = settleAt(9, 5);
    expect(shortWave.settlement!.weapon).toBeNull();
    expect(scalar(shortWave.settlement!.currency)).toBeCloseTo(123);
    // Multiplier short: no draw, currency settlement unchanged.
    const shortMultiplier = settleAt(20, 0.5);
    expect(shortMultiplier.settlement!.weapon).toBeNull();
    expect(scalar(shortMultiplier.settlement!.currency)).toBeCloseTo(123);
    // No draw means no random consumption: rng stays at the pre-settle value.
    const base = createBattle(config); // test mode: no other rng use this tick
    const noDraw = advanceBattle(
      { ...base, wave: 9, rewardMultiplier: magnitude(5) }, [{ type: 'withdraw' }]);
    expect(noDraw.rng).toBe(base.rng);
  });
  it('failure and withdrawal in the same tick settle once as failure', () => {
    let s = createBattle(config);
    const lethal = { ...tough(1, 60, 0), damage: magnitude(100) };
    s = advanceBattle(s, [spawn(lethal), { type: 'withdraw' }]);
    expect(s.status).toBe('failed');
    expect(s.settlement!.reason).toBe('failed');
    expect(advanceBattle(s, [])).toBe(s);
  });
  it('counts kills determined in the ending tick', () => {
    const weapons = [instance('railgun'), null, null, null, null];
    let s = createBattle({ ...config, weapons });
    const weak = { ...normalEnemy(1, 'cross', 1, 1, { x: 300, y: 0 }), hp: magnitude(1), speed: 0 };
    s = advanceBattle(s, [spawn(weak)]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }, { type: 'withdraw' }]);
    expect(s.status).toBe('withdrawn');
    expect(scalar(s.settlement!.currency)).toBeGreaterThan(0);
  });
  it('acquired weapon can be equipped and used in the next run', () => {
    const base = createBattle({ ...config, mode: 'normal' });
    let s = advanceBattle(
      { ...base, wave: 10, rewardMultiplier: magnitude(1) }, [{ type: 'withdraw' }]);
    const acquired = s.settlement!.weapon!;
    const next = createBattle({ ...config, weapons: [acquired, null, null, null, null] });
    expect(next.weaponSlots[0]!.instance).toEqual(acquired);
  });
});
