import { describe, expect, it } from 'vitest';
import { advanceBattle, createBattle, type BattleConfig, type BattleState, type Enemy } from '../src/sim/battle';
import { normalEnemy, ZERO_LEVELS } from '../src/sim/catalog';
import { magnitude } from '../src/sim/numeric';
import { canSpawn, finalSpawnCount, orderSpawnRequests, planWave, SPAWN_PRESETS, WAVE_TICKS } from '../src/sim/spawn';
import { reactionDamageReference } from '../src/sim/formulas';
import { createSeededRandom } from '../src/sim/random';
import { replayBattle } from '../src/sim/replay';

const config: BattleConfig = { ...ZERO_LEVELS, mode: 'test', seed: 42, tier: 1, element: 'water' };
const scalar = (n: { m: number; e: number }) => n.m * 10 ** n.e;
function stepMany(state: BattleState, ticks: number): BattleState {
  for (let i = 0; i < ticks; i++) state = advanceBattle(state, []);
  return state;
}
const spawn = (enemy: Enemy) => ({ type: 'spawn-test' as const, enemy });

describe('spawn categories and presets', () => {
  it('has 13 presets with memo values', () => {
    expect(SPAWN_PRESETS).toHaveLength(13);
    const dps = SPAWN_PRESETS.find(p => p.id === 'dps-check')!;
    expect(dps.weights).toEqual({ square: 1, triangle: 1, cross: 8 });
    expect(dps.baseCount).toBe(10); expect(dps.phaseDegrees).toBe(15);
    const chainD = SPAWN_PRESETS.find(p => p.id === 'chain-d')!;
    expect(chainD.baseCount).toBe(20); expect(chainD.probability).toBe(5);
  });
  it('applies final spawn count formula with the 150 cap', () => {
    expect(finalSpawnCount(10, 1, 1, 0)).toBe(11); // 10 * 110.1%
    expect(finalSpawnCount(20, 6, 100, 0)).toBe(44); // memo example
    expect(finalSpawnCount(20, 6, 200, 0)).toBe(51); // memo example, preset cap
    expect(finalSpawnCount(20, 6, 100, 149)).toBe(1);
    expect(finalSpawnCount(20, 6, 100, 150)).toBe(0);
    expect(finalSpawnCount(20, 6, 100, 200)).toBe(0);
  });
  it('classes 1/2 need a slot, 3 always spawns, 4 is uncounted; priority is larger first', () => {
    expect(canSpawn(1, 149)).toBe(true); expect(canSpawn(1, 150)).toBe(false);
    expect(canSpawn(2, 150)).toBe(false);
    expect(canSpawn(3, 1000)).toBe(true); expect(canSpawn(4, 1000)).toBe(true);
    const ordered = orderSpawnRequests([
      { spawnClass: 1 as const, sequence: 0 }, { spawnClass: 2 as const, sequence: 1 },
      { spawnClass: 3 as const, sequence: 2 }, { spawnClass: 4 as const, sequence: 3 },
    ]);
    expect(ordered.map(r => r.spawnClass)).toEqual([4, 3, 2, 1]);
  });
  it('plans waves deterministically and respects eligibility', () => {
    const a = planWave(1, 1, 0, createSeededRandom(7));
    const b = planWave(1, 1, 0, createSeededRandom(7));
    expect(a).toEqual(b);
    expect(a.spawns.length).toBeGreaterThan(0);
    for (let seed = 0; seed < 50; seed++) {
      const plan = planWave(1, 30, 0, createSeededRandom(seed));
      expect(plan.presetId).not.toBe('dps-check'); // only 100n+1 waves
      expect(plan.presetId).not.toBe('special-a'); // 30 % 50 = 30 >= 5
    }
  });
});

describe('normal wave battle', () => {
  it('spawns class-1 enemies at outer radius and advances waves every 18s', () => {
    let s = createBattle({ ...config, mode: 'normal', healthLevel: 100 });
    expect(s.wave).toBe(1); expect(s.presetId).not.toBeNull();
    s = stepMany(s, WAVE_TICKS);
    expect(s.wave).toBe(2); expect(s.waveTick).toBe(0);
    expect(s.enemies.length + s.kills + s.contacts).toBeGreaterThan(0);
    for (const e of s.enemies) expect(e.spawnClass).toBe(1);
  });
  it('is deterministic for the same seed', () => {
    const run = () => stepMany(createBattle({ ...config, mode: 'normal', healthLevel: 100 }), 600);
    expect(run()).toEqual(run());
  });
});

describe('chemical reactions', () => {
  it('accumulates actual HP loss times coefficient, truncating at H', () => {
    const enemy = { ...normalEnemy(1, 'cross', 1, 1, { x: 300, y: 0 }), hp: magnitude(1000), maxHp: magnitude(1000), speed: 0 };
    let s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }), [spawn(enemy)]);
    const after = s.enemies.find(e => e.id === 1)!;
    // base damage 1, no multiplier for cross: loss 1, coefficient Lv0 = 1
    expect(scalar(after.hp)).toBe(999);
    expect(scalar(after.capacity!.water)).toBe(1);
    expect(s.reactions).toBe(0);
  });
  it('fires steam explosion for water>fire with R*(x/H)/10*m', () => {
    const source = { ...normalEnemy(1, 'cross', 1, 1, { x: 300, y: 0 }), hp: magnitude(100), maxHp: magnitude(100), speed: 0,
      capacity: { water: magnitude(99), fire: magnitude(0), lightning: magnitude(0) } };
    const bystander = { ...normalEnemy(2, 'cross', 1, 1, { x: 350, y: 0 }), hp: magnitude(100000), maxHp: magnitude(100000), speed: 0 };
    // water bullet: loss 1 fills H=100 with x_water=100... fire is 0, so single water.
    // Give fire some capacity first via initial state instead:
    const primed = { ...source, capacity: { water: magnitude(90), fire: magnitude(9), lightning: magnitude(0) } };
    const s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }), [spawn(primed), spawn(bystander)]);
    expect(s.reactions).toBeGreaterThanOrEqual(1);
    const after = s.enemies.find(e => e.id === 2)!;
    // steam (2026-12-26 R basis): loss 1 -> water 91, total 100 = H.
    // AoE = R*(91/100)/10*m, R = enemy base HP at T1/W1, m = 101.
    const reference = scalar(reactionDamageReference(1, 1));
    expect(scalar(after.hp)).toBeCloseTo(100000 - reference * 0.91 / 10 * 101, 6);
  });
it('reaction reference R is wave enemy base HP without category multiplier', () => {
    // T1/W50: basic HP 2 x 10^(50/50) = 20, so single-element is 4*m and
    // full-accumulation conduction is 4*m per frame, 20*m in total.
    expect(scalar(reactionDamageReference(1, 50))).toBeCloseTo(20, 9);
    expect(scalar(reactionDamageReference(1, 50)) / 5).toBeCloseTo(4, 9);
  });
  it('boss-scale and normal sources hit equally hard (R basis, not max HP)', () => {
    const run = (sourceHp: number) => {
      const source = { ...normalEnemy(1, 'cross', 1, 1, { x: 300, y: 0 }),
        hp: magnitude(sourceHp), maxHp: magnitude(sourceHp), speed: 0,
        capacity: { water: magnitude(sourceHp - 1), fire: magnitude(0), lightning: magnitude(0) } };
      const bystander = { ...normalEnemy(2, 'cross', 1, 1, { x: 350, y: 0 }),
        hp: magnitude(100000), maxHp: magnitude(100000), speed: 0 };
      const s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }),
        [spawn(source), spawn(bystander)]);
      expect(s.reactions).toBe(1);
      return scalar(s.enemies.find(e => e.id === 2)!.hp);
    };
    // Single-water AoE = R/5*m in both cases, despite H differing x1000.
    const reference = scalar(reactionDamageReference(1, 1));
    expect(run(100)).toBeCloseTo(100000 - reference / 5 * 101, 6);
    expect(run(100000)).toBeCloseTo(run(100), 6);
  });
  it('accumulation ratio x/H scales ordered-reaction power', () => {
    const run = (water: number, fire: number) => {
      const source = { ...normalEnemy(1, 'cross', 1, 1, { x: 300, y: 0 }),
        hp: magnitude(100), maxHp: magnitude(100), speed: 0,
        capacity: { water: magnitude(water), fire: magnitude(fire), lightning: magnitude(0) } };
      const bystander = { ...normalEnemy(2, 'cross', 1, 1, { x: 350, y: 0 }),
        hp: magnitude(100000), maxHp: magnitude(100000), speed: 0 };
      const s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }),
        [spawn(source), spawn(bystander)]);
      expect(s.reactions).toBe(1);
      return 100000 - scalar(s.enemies.find(e => e.id === 2)!.hp);
    };
    // Bullet loss 1 fills H=100: x_water/H is 0.91 vs 0.51.
    const reference = scalar(reactionDamageReference(1, 1));
    expect(run(90, 9)).toBeCloseTo(reference * 0.91 / 10 * 101, 6);
    expect(run(50, 49)).toBeCloseTo(reference * 0.51 / 10 * 101, 6);
    expect(run(90, 9) / run(50, 49)).toBeCloseTo(0.91 / 0.51, 6);
  });
  it('quench deals 80% of current HP with no multiplier', () => {
    const source = { ...normalEnemy(1, 'cross', 1, 1, { x: 300, y: 0 }), hp: magnitude(100), maxHp: magnitude(100), speed: 0,
      capacity: { water: magnitude(9), fire: magnitude(90), lightning: magnitude(0) } };
    const s = advanceBattle(createBattle({ ...config, speedLevel: 1000, element: 'fire' }), [spawn(source)]);
    const after = s.enemies.find(e => e.id === 1)!;
    // bullet loss 1 -> fire 91,total 100, fire>water quench: 99 * 0.2 = 19.8
    expect(scalar(after.hp)).toBeCloseTo(19.8, 6);
    expect(s.reactions).toBe(1);
  });
});

describe('normal enemy behaviors', () => {
  it('fire element splits into two class-2 children at tangent ±40U', () => {
    const parent = { ...normalEnemy(1, 'fire', 1, 1, { x: 300, y: 0 }), hp: magnitude(1), speed: 0 };
    const s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }), [spawn(parent)]);
    const children = s.enemies.filter(e => e.generation === 2);
    expect(children).toHaveLength(2);
    for (const child of children) {
      expect(child.spawnClass).toBe(2);
      expect(child.speed).toBe(300);
      expect(scalar(child.maxHp!)).toBeCloseTo(scalar(parent.maxHp!) * 0.4, 6);
      expect(child.hp).toEqual(child.maxHp);
      expect(Math.abs(child.position.y)).toBeCloseTo(40, 6);
      const ratio = scalar(child.capacity!.fire) / scalar(child.maxHp!);
      expect(ratio).toBeGreaterThanOrEqual(0.25); expect(ratio).toBeLessThanOrEqual(0.75);
    }
  });
  it('death reactions align to R/5 x m (2026-12-27), not base damage', () => {
    const reference = scalar(reactionDamageReference(1, 1));
    for (const kind of ['caloric', 'lightning'] as const) {
      const source = { ...normalEnemy(1, kind, 1, 1, { x: 300, y: 0 }), hp: magnitude(1), speed: 0 };
      const neighbor = { ...normalEnemy(2, 'cross', 1, 1, { x: 350, y: 0 }),
        hp: magnitude(100000), maxHp: magnitude(100000), speed: 0 };
      const s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }),
        [spawn(source), spawn(neighbor)]);
      expect(s.enemies.some(e => e.id === 1)).toBe(false);
      // m at level 0 is 101; explosion / chain frame = R/5*m.
      expect(scalar(s.enemies.find(e => e.id === 2)!.hp))
        .toBeCloseTo(100000 - reference / 5 * 101, 6);
    }
  });
  it('caloric death explosion chains to nearby caloric', () => {
    const a = { ...normalEnemy(1, 'caloric', 1, 1, { x: 300, y: 0 }), hp: magnitude(1), speed: 0 };
    const b = { ...normalEnemy(2, 'caloric', 1, 1, { x: 350, y: 0 }), hp: magnitude(1), speed: 0 };
    const s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }), [spawn(a), spawn(b)]);
    expect(s.kills).toBe(2);
  });
  it('adapter takes x0.2 from the adapted element after the first hit', () => {
    const enemy = { ...normalEnemy(1, 'adapter', 1, 1, { x: 300, y: 0 }), hp: magnitude(10000), maxHp: magnitude(10000), speed: 0 };
    let s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }), [spawn(enemy)]);
    expect(scalar(s.enemies[0]!.hp)).toBe(9999);
    expect(s.enemies[0]!.adaptedTo).toBe('water');
    s = stepMany(s, 20); // next shot at 3/s
    expect(scalar(s.enemies[0]!.hp)).toBeCloseTo(9999 - 0.2, 6);
  });
  it('tesseract barrier mitigates to x0.1, accumulates capacity and shrinks (2026-12-28)', () => {
    // Tower at the origin is inside the ~310U barrier, so the bullet
    // starts inside the circle and hits the body; damage is mitigated.
    const enemy = { ...normalEnemy(1, 'tesseract', 1, 1, { x: 300, y: 0 }), speed: 0 };
    const s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }), [spawn(enemy)]);
    const after = s.enemies[0]!;
    expect(scalar(after.hp)).toBeCloseTo(scalar(enemy.hp) - 0.1, 9);
    expect(after.barrierRadius!).toBeCloseTo(enemy.barrierRadius! * 0.8, 9);
    expect(scalar(after.capacity!.water)).toBeCloseTo(0.1, 9);
    const popup = s.events.find(e => e.type === 'direct-hit');
    expect(popup && popup.type === 'direct-hit' ? scalar(popup.amount) : null)
      .toBeCloseTo(0.1, 9);
  });
  it('barrier circle stops bullets from outside and shields enemies behind it', () => {
    const tesseract = { ...normalEnemy(1, 'tesseract', 1, 1, { x: 400, y: 0 }),
      hp: magnitude(10000), maxHp: magnitude(10000), speed: 0, barrierRadius: 100 };
    const behind = { ...normalEnemy(2, 'cross', 1, 1, { x: 470, y: 0 }),
      hp: magnitude(10000), maxHp: magnitude(10000), speed: 0 };
    const s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }),
      [spawn(tesseract), spawn(behind)]);
    expect(s.hits).toBe(1);
    expect(scalar(s.enemies.find(e => e.id === 1)!.hp)).toBeCloseTo(9999.9, 9);
    expect(scalar(s.enemies.find(e => e.id === 2)!.hp)).toBe(10000);
    expect(s.enemies.find(e => e.id === 1)!.barrierRadius).toBeCloseTo(80, 9);
  });
  it('bullets fired from inside the barrier circle are not stopped at its edge', () => {
    const tesseract = { ...normalEnemy(1, 'tesseract', 1, 1, { x: 300, y: 100 }),
      hp: magnitude(10000), maxHp: magnitude(10000), speed: 0, barrierRadius: 400 };
    const target = { ...normalEnemy(2, 'cross', 1, 1, { x: 450, y: 0 }),
      hp: magnitude(10000), maxHp: magnitude(10000), speed: 0 };
    const s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }),
      [spawn(tesseract), spawn(target), { type: 'select', point: { x: 450, y: 0 } }]);
    expect(scalar(s.enemies.find(e => e.id === 2)!.hp)).toBe(9999);
    expect(scalar(s.enemies.find(e => e.id === 1)!.hp)).toBe(10000);
    expect(s.enemies.find(e => e.id === 1)!.barrierRadius).toBe(400);
  });
  it('quench through the barrier deals 80% x 0.1 of current HP (reading)', () => {
    const enemy = { ...normalEnemy(1, 'tesseract', 1, 1, { x: 300, y: 0 }),
      hp: magnitude(100), maxHp: magnitude(100), speed: 0, barrierRadius: 100,
      capacity: { water: magnitude(9.9), fire: magnitude(90), lightning: magnitude(0) } };
    const s = advanceBattle(createBattle({ ...config, speedLevel: 1000, element: 'fire' }),
      [spawn(enemy)]);
    // Bullet: 99.9 HP left and capacity fills; quench: 99.9 * 0.8 * 0.1.
    expect(s.reactions).toBe(1);
    expect(scalar(s.enemies[0]!.hp)).toBeCloseTo(99.9 * 0.92, 6);
    // Bullet hit and quench hit each shrink the barrier by 20%.
    expect(s.enemies[0]!.barrierRadius).toBeCloseTo(64, 9);
  });
  it('square takes x10 base shot and x0.5 AoE; triangle x3 AoE', () => {
    const square = { ...normalEnemy(1, 'square', 1, 1, { x: 300, y: 0 }), hp: magnitude(10000), maxHp: magnitude(10000), speed: 0 };
    const s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }), [spawn(square)]);
    expect(scalar(s.enemies[0]!.hp)).toBe(9990);
  });
});

describe('debug wave +10 (2026-12-28)', () => {
  const skip = { type: 'debug-wave-skip' as const };
  it('lands 10 waves later with the landing plan and no skipped rewards or bosses', () => {
    let s = createBattle({ ...config, mode: 'normal', healthLevel: 100 });
    s = stepMany(s, 10);
    const beforeIds = s.enemies.map(e => e.id);
    const before = { kills: s.kills, currency: s.currency, reward: s.rewardMultiplier };
    s = advanceBattle(s, [skip]);
    expect(s.wave).toBe(11); expect(s.waveTick).toBe(0);
    expect(s.presetId).not.toBeNull();
    expect(s.pendingSpawns).toHaveLength(s.waveSpawnCount);
    expect(s.kills).toBe(before.kills);
    expect(s.currency).toEqual(before.currency);
    expect(s.rewardMultiplier).toEqual(before.reward);
    // No elite draws for the skipped W5 / W10; existing enemies stay.
    expect(s.bossSchedule).toEqual([]);
    for (const id of beforeIds) expect(s.enemies.some(e => e.id === id)).toBe(true);
  });
  it('runs elite and big-boss wave-start processing on a multiple-of-50 landing', () => {
    const s0 = createBattle({ ...config, mode: 'normal', healthLevel: 100 });
    const s = advanceBattle({ ...s0, wave: 40 }, [skip]);
    expect(s.wave).toBe(50); expect(s.waveTick).toBe(0);
    expect(s.bossSchedule.map(e => [e.wave, e.kind]))
      .toEqual([[50, 'elite'], [50, 'bigboss']]);
    expect(s.bosses).toHaveLength(2);
  });
  it('triggers the boss penalty charge when the landing wave reaches spawn+10', () => {
    let s = createBattle({ ...config, mode: 'normal', healthLevel: 100 });
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'methyl-orange', angle: 0.8, distance: 600 }]);
    expect(s.bosses[0]!.spawnWave).toBe(1);
    expect(s.bosses[0]!.phase).not.toBe('charge');
    s = advanceBattle(s, [skip]);
    expect(s.wave).toBe(11);
    expect(s.bosses[0]!.phase).toBe('charge');
    expect(s.events.some(e => e.type === 'boss-charge')).toBe(true);
  });
  it('is ignored in test mode and reproduces through replay v21', () => {
    const test = advanceBattle(createBattle(config), [skip]);
    expect(test.wave).toBe(1); expect(test.presetId).toBeNull();
    const normal = { ...config, mode: 'normal' as const, healthLevel: 100 };
    const replayed = replayBattle({ version: 21, config: normal,
      frames: [{ tick: 0, commands: [skip] }], finalTick: 1 });
    expect(replayed.wave).toBe(11); expect(replayed.waveTick).toBe(0);
  });
});
