import { describe, expect, it } from 'vitest';
import {
  advanceBattle, countedActiveCount, createBattle,
  type BattleConfig, type BattleState, type Enemy,
} from '../src/sim/battle';
import { normalEnemy, ZERO_LEVELS } from '../src/sim/catalog';
import { compare, magnitude } from '../src/sim/numeric';
import { createSeededRandom } from '../src/sim/random';
import {
  bigBossKind, drawElite, graphDefinition, hemeTeleportIntervalSeconds,
  methylThirdWeightPercent, roleCounts, symbolCounts,
} from '../src/sim/graph';
import { WAVE_TICKS } from '../src/sim/spawn';
import { weaponStatPresetStats, type WeaponInstance } from '../src/sim/weapons';

const config: BattleConfig = { ...ZERO_LEVELS, mode: 'test', seed: 42, tier: 1, element: 'water' };
const scalar = (n: { m: number; e: number }) => n.m * 10 ** n.e;
function stepMany(state: BattleState, ticks: number): BattleState {
  for (let i = 0; i < ticks; i++) state = advanceBattle(state, []);
  return state;
}
const vortex = (element: WeaponInstance['element'], points = 10): WeaponInstance => ({
  id: 1, entryId: 'vortex', element, points,
  stats: weaponStatPresetStats('vortex', 'weak', () => 0), linkedSlot: null, decoration: null,
});
const railgun: WeaponInstance = {
  id: 1, entryId: 'railgun', element: 'fire', points: 100_000,
  stats: weaponStatPresetStats('railgun', 'strong', () => 0), linkedSlot: null, decoration: null,
};
const tough = (id: number, x: number, y: number): Enemy => ({
  ...normalEnemy(id, 'cross', 1, 1, { x, y }),
  hp: magnitude(100000), maxHp: magnitude(100000), speed: 0,
});

describe('graph definitions (K13 検算)', () => {
  it('methyl orange is 36 body atoms C14H14N3NaO3S plus 3 independent H', () => {
    const definition = graphDefinition('methyl-orange');
    expect(definition.bodyNodeCount).toBe(36);
    expect(definition.nodes).toHaveLength(39);
    expect(symbolCounts(definition)).toEqual({ C: 14, H: 14, N: 3, Na: 1, O: 3, S: 1 });
    expect(roleCounts(definition)).toEqual({ core: 12, turret: 18, canister: 4, actuator: 2 });
    expect(definition.nodes.filter(n => n.independent)).toHaveLength(3);
  });
  it('heme is 75 atoms C34H32O4N4Fe with Fe core and 12 actuators', () => {
    const definition = graphDefinition('heme');
    expect(definition.bodyNodeCount).toBe(75);
    expect(symbolCounts(definition)).toEqual({ C: 34, H: 32, O: 4, N: 4, Fe: 1 });
    expect(roleCounts(definition)).toEqual({ core: 1, turret: 40, canister: 22, actuator: 12 });
  });
});

describe('graph common mechanism (K12)', () => {
  it('part HP is role-based on reference R, shared core pool R x20, counts 1 active', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'test-graph', angle: 0, distance: 1400 }]);
    const boss = s.bosses[0]!;
    expect(boss.phase).toBe('approach');
    // Tier1 wave1 reference R = enemyBase (1+1) x10^(1/50). Part HP
    // (2026-12-27): core pool R x20 for the whole shared group,
    // canister R x1.5, actuator R x15, turret R x1. totalHp is only
    // the sum of part maxima with the shared pool counted once.
    const reference = 2 * 10 ** (1 / 50);
    expect(scalar(boss.totalHp)).toBeCloseTo(reference * (20 + 1 + 1.5 + 15), 6);
    const nodes = s.enemies.filter(e => e.graphId === boss.id);
    expect(nodes).toHaveLength(5);
    const expected: Record<string, number> = {
      core: 20, canister: 1.5, actuator: 15, turret: 1,
    };
    for (const node of nodes) {
      expect(scalar(node.maxHp!)).toBeCloseTo(reference * expected[node.role!]!, 6);
      expect(scalar(node.capacityLimit!)).toBeCloseTo(scalar(node.maxHp!), 6);
    }
    expect(countedActiveCount(s.enemies, s.bosses)).toBe(1);
    // Approach at 100 U/s x speed correction, then stationary at range x1.2
    // with the long axis tangent (cores share x = center distance).
    s = stepMany(s, 60 * 20);
    const settled = s.bosses[0]!;
    expect(settled.phase).toBe('stationary');
    expect(settled.distance).toBeCloseTo(600, 6);
    const cores = s.enemies.filter(e => e.graphId === boss.id && e.role === 'core');
    for (const core of cores) expect(core.position.x).toBeCloseTo(600, 6);
  });

  it('methyl core pool is R x20 and independent H follows the actuator value', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'methyl-orange', angle: 0, distance: 600 }]);
    const boss = s.bosses[0]!;
    const cores = s.enemies.filter(e => e.graphId === boss.id && e.role === 'core');
    expect(cores).toHaveLength(12);
    const reference = 2 * 10 ** (1 / 50);
    expect(scalar(cores[0]!.maxHp!)).toBeCloseTo(reference * 20, 6);
    const orbitH = s.enemies.filter(e => e.graphId === boss.id && e.independentNode);
    expect(orbitH).toHaveLength(3);
    for (const h of orbitH) {
      // Reading: independent H is role actuator, so R x15 (the old
      // total/36 allocation is abolished; awaiting confirmation).
      expect(scalar(h.maxHp!)).toBeCloseTo(reference * 15, 6);
      expect(Math.hypot(h.position.x - boss.center.x, h.position.y - boss.center.y)).toBeCloseTo(500, 4);
    }
    expect(countedActiveCount(s.enemies, s.bosses)).toBe(1);
    // Basic/changed/third are three distinct elements; starts basic.
    const methyl = boss.methyl!;
    expect(new Set([methyl.basic, methyl.changed, methyl.third]).size).toBe(3);
    expect(methyl.state).toBe('basic');
    expect(methyl.attachedSulfonic).toBeNull();
  });

  it('canister explosion uses the fixed element while the capacity reaction follows accumulation', () => {
    let s = createBattle({ ...config, weapons: [vortex('water'), null, null, null, null] });
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'methyl-orange', angle: 0, distance: 600 }]);
    const canister = s.enemies.find(e => e.role === 'canister' && e.symbol === 'Na')!;
    const fixed = canister.canisterElement!;
    // Re-equip the vortex with a different element than the fixed one.
    const other = (['water', 'fire', 'lightning'] as const).find(e => e !== fixed)!;
    s = advanceBattle(s, [
      { type: 'equip', slot: 0, instance: vortex(other) },
      { type: 'spawn-test', enemy: tough(900, canister.position.x + 90, canister.position.y) },
    ]);
    const currencyBefore = scalar(s.currency);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    const at = s.enemies.find(e => e.id === canister.id)!.position;
    s = advanceBattle(s, [{ type: 'select', point: at }]);
    const explosions = s.events.filter(e => e.type === 'explosion');
    const reactions = s.events.filter(e => e.type === 'reaction');
    // Both paths fire: death explosion (fixed element, radius 100) and the
    // capacity reaction (accumulated element).
    expect(explosions.some(e => e.type === 'explosion' && e.element === fixed && e.radius === 100)).toBe(true);
    expect(reactions.some(e => e.type === 'reaction' && e.kind === other)).toBe(true);
    // Death notification once, no reward for the canister node.
    expect(s.events.filter(e => e.type === 'enemy-death' && e.glyph === 'Na')).toHaveLength(1);
    expect(scalar(s.currency)).toBe(currencyBefore);
    expect(s.enemies.some(e => e.id === canister.id)).toBe(false);
    // The neighbor inside 100U is a non-graph enemy, so the canister
    // explosion (canister/turret parts only since 2026-12-27) does
    // not hit it; the capacity reaction AoE still does.
    const neighbor = s.enemies.find(e => e.id === 900)!;
    expect(scalar(neighbor.hp)).toBeLessThan(100000 - 1);
  });

  it('core death collapses the graph with one core reward and one death notice', () => {
    let s = createBattle({ ...config, weapons: [railgun, null, null, null, null] });
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'test-graph', angle: 0, distance: 600 }]);
    const core = s.enemies.find(e => e.role === 'core')!;
    s = advanceBattle(s, [{ type: 'select', point: core.position }]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(s.bosses).toHaveLength(0);
    expect(s.enemies.filter(e => e.graphId !== undefined)).toHaveLength(0);
    expect(s.events.some(e => e.type === 'boss-collapse')).toBe(true);
    // Core reward once: increment 0.5 x10^tier = 5, reward 150 x 5 = 750.
    expect(scalar(s.currency)).toBeCloseTo(750, 6);
    expect(s.events.filter(e => e.type === 'enemy-death' && e.glyph === 'C')).toHaveLength(1);
  });

  it('canister explosion is R x1 and damages only canister/turret parts', () => {
    const part = (id: number, role: NonNullable<Enemy['role']>, x: number): Enemy => ({
      ...normalEnemy(id, 'cross', 1, 1, { x, y: 0 }),
      hp: magnitude(100), maxHp: magnitude(100), speed: 0, role,
      capacity: { water: magnitude(0), fire: magnitude(0), lightning: magnitude(0) },
      capacityLimit: magnitude(100),
    });
    const source: Enemy = {
      ...part(1, 'canister', 300), hp: magnitude(0.5), canisterElement: 'fire',
    };
    let s = createBattle({ ...config, speedLevel: 1000 });
    s = advanceBattle(s, [
      { type: 'spawn-test', enemy: source },
      { type: 'spawn-test', enemy: part(2, 'turret', 350) },
      { type: 'spawn-test', enemy: { ...part(3, 'canister', 360), canisterElement: 'water' } },
      { type: 'spawn-test', enemy: part(4, 'core', 370) },
      { type: 'spawn-test', enemy: part(5, 'actuator', 380) },
      { type: 'spawn-test', enemy: { ...normalEnemy(6, 'cross', 1, 1, { x: 390, y: 0 }),
        hp: magnitude(100), maxHp: magnitude(100), speed: 0 } },
    ]);
    // Base shot kills the source canister; its explosion (reference
    // R = 2 x10^(1/50) at T1/W1, no m) hits only canister/turret.
    const reference = 2 * 10 ** (1 / 50);
    expect(s.enemies.some(e => e.id === 1)).toBe(false);
    expect(scalar(s.enemies.find(e => e.id === 2)!.hp)).toBeCloseTo(100 - reference, 6);
    expect(scalar(s.enemies.find(e => e.id === 3)!.hp)).toBeCloseTo(100 - reference, 6);
    for (const id of [4, 5, 6]) {
      expect(scalar(s.enemies.find(e => e.id === id)!.hp)).toBeCloseTo(100, 6);
    }
    expect(s.events.some(e => e.type === 'explosion' && e.element === 'fire' && e.radius === 100)).toBe(true);
  });

  it('turrets fire uncounted enemy projectiles', () => {
    let s = createBattle({ ...config, healthLevel: 100 });
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'test-graph', angle: 0, distance: 600 }]);
    let sawProjectile = false;
    for (let i = 0; i < 60 * 8 && !sawProjectile; i++) {
      s = advanceBattle(s, []);
      sawProjectile = s.enemies.some(e => e.kind === 'enemy-projectile');
    }
    expect(sawProjectile).toBe(true);
    const projectile = s.enemies.find(e => e.kind === 'enemy-projectile')!;
    expect(projectile.spawnClass).toBe(4);
    expect(projectile.noCapacity).toBe(true);
    expect(countedActiveCount(s.enemies, s.bosses)).toBe(1);
  });
});

describe('methyl orange transitions (K13)', () => {
  it('wave-start judgment moves basic -> changed with an attached H, one transition only', () => {
    let changed: BattleState | null = null;
    for (let seed = 0; seed < 40 && !changed; seed++) {
      let s = createBattle({ ...config, mode: 'normal', seed, healthLevel: 1000 });
      s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'methyl-orange', angle: 0, distance: 600 }]);
      // Jump straight to a wave start (shared wave-start processing):
      // a full wave of combat at 1.2R now kills the attached-H candidates
      // through the out-of-range AoE bonus (2026-12-28) before the
      // natural wave transition, which is not what this test is about.
      s = advanceBattle(s, [{ type: 'debug-wave-skip' }]);
      if (s.bosses[0]?.methyl?.state === 'changed') changed = s;
    }
    expect(changed).not.toBeNull();
    const methyl = changed!.bosses[0]!.methyl!;
    expect(methyl.attachedSulfonic).not.toBeNull();
    expect(methyl.attachedDimethyl).toBeNull();
    // Attached H settles at the azo mount after the 1s interpolation.
    const settled = stepMany(changed!, 70);
    const boss = settled.bosses[0]!;
    const attached = settled.enemies.find(e => e.id === boss.methyl!.attachedSulfonic)!;
    expect(Math.hypot(attached.position.x - boss.center.x, attached.position.y - boss.center.y))
      .toBeLessThan(120);
  });

  it('third-attribute weight follows min(60, wave/50 x3)%', () => {
    expect(methylThirdWeightPercent(50)).toBeCloseTo(3, 9);
    expect(methylThirdWeightPercent(500)).toBeCloseTo(30, 9);
    expect(methylThirdWeightPercent(1000)).toBe(60);
    expect(methylThirdWeightPercent(5000)).toBe(60);
  });
});

describe('heme teleport (K13)', () => {
  it('interval is max(6, 10 - wave/500) seconds', () => {
    expect(hemeTeleportIntervalSeconds(100)).toBeCloseTo(9.8, 9);
    expect(hemeTeleportIntervalSeconds(500)).toBeCloseTo(9, 9);
    expect(hemeTeleportIntervalSeconds(2000)).toBe(6);
    expect(hemeTeleportIntervalSeconds(9999)).toBe(6);
  });

  it('moves a far enemy 150 inward with collider disabled during shrink/grow', () => {
    let s = createBattle({ ...config, healthLevel: 1000 });
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'heme', angle: 0, distance: 600 }]);
    s = advanceBattle(s, [{ type: 'spawn-test', enemy: tough(900, 300, 0) }]);
    let teleported = false;
    for (let i = 0; i < 60 * 12 && !teleported; i++) {
      s = advanceBattle(s, []);
      const event = s.events.find(e => e.type === 'teleport');
      if (event && event.type === 'teleport') {
        teleported = true;
        expect(event.actuators).toHaveLength(12);
        expect(Math.hypot(event.from.x, event.from.y)).toBeCloseTo(300, 4);
        expect(Math.hypot(event.to.x, event.to.y)).toBeCloseTo(150, 4);
        const target = s.enemies.find(e => e.id === 900)!;
        expect(target.colliderDisabled).toBe(true);
      }
    }
    expect(teleported).toBe(true);
    s = stepMany(s, 40);
    const target = s.enemies.find(e => e.id === 900)!;
    expect(target.colliderDisabled).toBe(false);
    expect(Math.hypot(target.position.x, target.position.y)).toBeCloseTo(150, 4);
  });
});

describe('elite and big-boss schedule frame (K12)', () => {
  it('draws basic 80% / fullerene 20%, uniform inside the group', () => {
    const counts = new Map<string, number>();
    for (let seed = 0; seed < 4000; seed++) {
      const drawn = drawElite(1, createSeededRandom(seed * 7919 + 13));
      counts.set(drawn.kind, (counts.get(drawn.kind) ?? 0) + 1);
    }
    const basicTotal = ['methyl-orange', 'polyethylene', 'heme', 'rna']
      .reduce((sum, kind) => sum + (counts.get(kind) ?? 0), 0);
    expect(basicTotal / 4000).toBeGreaterThan(0.75);
    expect(basicTotal / 4000).toBeLessThan(0.85);
    for (const kind of ['methyl-orange', 'polyethylene', 'heme', 'rna']) {
      expect(counts.get(kind)! / 4000).toBeGreaterThan(0.15);
      expect(counts.get(kind)! / 4000).toBeLessThan(0.25);
    }
    expect(drawElite(1, () => 0.1).implemented).toBe(true); // methyl-orange
    expect(drawElite(1, () => 0.9).group).toBe('fullerene');
    expect(drawElite(1, () => 0.9).implemented).toBe(true); // fullerene entity since phase07
  });

  it('big boss alternates DNA / Unknown every 50 waves', () => {
    expect(bigBossKind(50)).toBe('dna');
    expect(bigBossKind(100)).toBe('unknown');
    expect(bigBossKind(150)).toBe('dna');
    expect(bigBossKind(200)).toBe('unknown');
  });

  it('records the elite draw at wave 5 and spawns only implemented kinds', () => {
    let s = createBattle({ ...config, mode: 'normal', healthLevel: 1000 });
    s = stepMany(s, WAVE_TICKS * 4);
    expect(s.wave).toBe(5);
    const entry = s.bossSchedule.find(e => e.kind === 'elite' && e.wave === 5)!;
    expect(entry).toBeDefined();
    expect(entry.spawned).toBe(entry.implemented);
    if (entry.spawned) {
      expect(s.bosses.some(b => b.spawnWave === 5)).toBe(true);
    } else {
      expect(s.bosses).toHaveLength(0);
    }
  });

  it('penalty charge starts at spawn wave +10', () => {
    let s = createBattle({ ...config, mode: 'normal', healthLevel: 1000, damageLevel: 1000 });
    // Spawn wave -8: the +10 penalty boundary is the wave 2 start.
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'test-graph', angle: 0, distance: 600, spawnWave: -8 }]);
    const graphId = s.bosses[0]!.id;
    let chargeSeen = false;
    for (let i = 0; i < WAVE_TICKS && s.status === 'battle'; i++) {
      s = advanceBattle(s, []);
      if (s.events.some(e => e.type === 'boss-charge' && e.graphId === graphId)) chargeSeen = true;
      if (s.wave >= 2 && chargeSeen) break;
    }
    expect(s.wave).toBeGreaterThanOrEqual(2);
    expect(chargeSeen).toBe(true);
    const boss = s.bosses.find(b => b.id === graphId);
    if (boss) expect(boss.phase).toBe('charge');
  });
});

describe('shared core AoE single application', () => {
  it('one vortex application damages the methyl pool once, not per core node', () => {
    const wide: WeaponInstance = {
      id: 1, entryId: 'vortex', element: 'water', points: 400,
      stats: weaponStatPresetStats('vortex', 'strong', () => 0), linkedSlot: null, decoration: null,
    };
    let s = createBattle({ ...config, tier: 6, weapons: [wide, null, null, null, null] });
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'methyl-orange', angle: 0, distance: 1200 }]);
    const boss = s.bosses[0]!;
    const poolBefore = scalar(s.enemies.find(e => e.graphId === boss.id && e.role === 'core')!.hp);
    // Vortex element differs from the methyl basic state (no vulnerability).
    const other = (['water', 'fire', 'lightning'] as const).find(e => e !== boss.methyl!.basic)!;
    s = advanceBattle(s, [{ type: 'equip', slot: 0, instance: { ...wide, element: other } }]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    s = advanceBattle(s, [{ type: 'select', point: { ...boss.center } }]);
    const poolAfter = scalar(s.enemies.find(e => e.graphId === boss.id && e.role === 'core')!.hp);
    // Damage = base 1 x 5 x 2.1^(400/40) = 5 x 2.1^10, applied once to the pool.
    expect(poolBefore - poolAfter).toBeCloseTo(5 * 2.1 ** 10, 0);
    expect(compare(s.enemies.find(e => e.graphId === boss.id && e.role === 'core')!.hp, magnitude(0))).toBe(1);
  });
});
