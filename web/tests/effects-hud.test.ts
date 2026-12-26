import { describe, expect, it } from 'vitest';
import { advanceBattle, createBattle, type BattleConfig, type Enemy } from '../src/sim/battle';
import { normalEnemy, ZERO_LEVELS } from '../src/sim/catalog';
import { au20ReplacementChance, enchantChance } from '../src/sim/formulas';
import { magnitude } from '../src/sim/numeric';

const config: BattleConfig = { ...ZERO_LEVELS, mode: 'test', seed: 42, tier: 1, element: 'water' };
const spawn = (enemy: Enemy) => ({ type: 'spawn-test' as const, enemy });

describe('presentation events (effects / popups)', () => {
  it('emits a direct-hit event with corrected damage for base shots only', () => {
    const square = { ...normalEnemy(1, 'square', 1, 1, { x: 300, y: 0 }), hp: magnitude(10000), maxHp: magnitude(10000), speed: 0 };
    const s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }), [spawn(square)]);
    const hits = s.events.filter(e => e.type === 'direct-hit');
    expect(hits).toHaveLength(1);
    // square takes base shot x10: corrected damage is 10, not the raw 1.
    expect(hits[0]).toMatchObject({ type: 'direct-hit', critical: false, element: 'water' });
    if (hits[0]?.type === 'direct-hit') expect(hits[0].amount.m * 10 ** hits[0].amount.e).toBe(10);
    expect(s.events.some(e => e.type === 'spawn')).toBe(true);
  });

  it('marks critical direct hits', () => {
    const enemy = { ...normalEnemy(1, 'cross', 1, 1, { x: 300, y: 0 }), hp: magnitude(100000), maxHp: magnitude(100000), speed: 0 };
    const s = advanceBattle(createBattle({ ...config, speedLevel: 1000, criticalLevel: 5000 }), [spawn(enemy)]);
    const hit = s.events.find(e => e.type === 'direct-hit');
    expect(hit).toMatchObject({ critical: true });
  });

  it('reaction damage produces no direct-hit popup event', () => {
    const primed = { ...normalEnemy(1, 'cross', 1, 1, { x: 300, y: 0 }), hp: magnitude(100), maxHp: magnitude(100), speed: 0,
      capacity: { water: magnitude(90), fire: magnitude(9), lightning: magnitude(0) } };
    const bystander = { ...normalEnemy(2, 'cross', 1, 1, { x: 350, y: 0 }), hp: magnitude(100000), maxHp: magnitude(100000), speed: 0 };
    const s = advanceBattle(createBattle({ ...config, speedLevel: 1000 }), [spawn(primed), spawn(bystander)]);
    expect(s.reactions).toBeGreaterThanOrEqual(1);
    expect(s.events.some(e => e.type === 'reaction')).toBe(true);
    // Only the opening base shot may popup; the steam AoE must not.
    expect(s.events.filter(e => e.type === 'direct-hit')).toHaveLength(1);
  });

  it('emits explosion, death and conduction events for death reactions', () => {
    const a = { ...normalEnemy(1, 'caloric', 1, 1, { x: 300, y: 0 }), hp: magnitude(1), speed: 0 };
    const s = advanceBattle(createBattle({ ...config, speedLevel: 1000, element: 'fire' }), [spawn(a)]);
    expect(s.events.some(e => e.type === 'enemy-death')).toBe(true);
    expect(s.events.some(e => e.type === 'explosion' && e.radius === 120 && e.element === 'fire')).toBe(true);
  });

  it('emits tower-hit and element-change events', () => {
    let s = advanceBattle(createBattle(config), [spawn({ id: 1, position: { x: 60, y: 0 }, hp: magnitude(1, 100), damage: magnitude(0.25), speed: 0, glyph: '×', baseShotMultiplier: 1 })]);
    expect(s.events.some(e => e.type === 'tower-hit')).toBe(true);
    s = advanceBattle(s, [{ type: 'element', element: 'fire' }]);
    expect(s.events).toContainEqual({ type: 'element-change', element: 'fire' });
    s = advanceBattle(s, [{ type: 'element', element: 'fire' }]);
    expect(s.events.some(e => e.type === 'element-change')).toBe(false);
  });

  it('events are per-tick and do not disturb determinism', () => {
    const run = () => {
      let s = createBattle({ ...config, mode: 'normal', healthLevel: 100 });
      for (let i = 0; i < 300; i++) s = advanceBattle(s, []);
      return s;
    };
    expect(run()).toEqual(run());
    expect(createBattle(config).events).toEqual([]);
  });
});

describe('Au20 replacement probability (U10)', () => {
  it('is 1-(1-rate)^finalSpawnCount with the S01 rate capped at 2%', () => {
    expect(au20ReplacementChance(0, 0, 0)).toBe(0);
    expect(au20ReplacementChance(0, 0, 11)).toBeCloseTo(1 - (1 - enchantChance(0, 0)) ** 11, 15);
    expect(enchantChance(100000, 100000)).toBe(0.02);
    expect(au20ReplacementChance(100000, 100000, 100)).toBeCloseTo(1 - 0.98 ** 100, 15);
  });

  it('normal mode records the planned final spawn count per wave', () => {
    const s = createBattle({ ...config, mode: 'normal' });
    expect(s.waveSpawnCount).toBe(s.pendingSpawns.length);
    expect(s.waveSpawnCount).toBeGreaterThan(0);
  });
});
