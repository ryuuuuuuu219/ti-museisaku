import { describe, expect, it } from 'vitest';
import {
  advanceBattle, countedActiveCount, createBattle,
  type BattleConfig, type BattleState,
} from '../src/sim/battle';
import { ZERO_LEVELS } from '../src/sim/catalog';
import {
  chainGroupLocalX, chainLayout, drawElite, fullereneProject, graphDefinition, roleCounts,
  symbolCounts, type GraphKind,
} from '../src/sim/graph';
import { createSeededRandom } from '../src/sim/random';
import { weaponStatPresetStats, type WeaponInstance } from '../src/sim/weapons';

const config: BattleConfig = {
  ...ZERO_LEVELS, healthLevel: 10000, mode: 'test', seed: 42, tier: 1, element: 'water',
};
const scalar = (n: { m: number; e: number }) => n.m * 10 ** n.e;
function stepMany(state: BattleState, ticks: number): BattleState {
  for (let i = 0; i < ticks; i++) state = advanceBattle(state, []);
  return state;
}
const vortex: WeaponInstance = {
  id: 1, entryId: 'vortex', element: 'fire', points: 10,
  stats: weaponStatPresetStats('vortex', 'strong', () => 0), linkedSlot: null, decoration: null,
};

describe('chain and fullerene definitions (K14/K15 検算)', () => {
  it('polyethylene group is H-C-H: 3 nodes per group, chain length = groups', () => {
    // Legacy reference length (no length given): 40 groups = 120 nodes.
    const legacy = graphDefinition('polyethylene');
    expect(legacy.bodyNodeCount).toBe(120);
    expect(symbolCounts(legacy)).toEqual({ C: 40, H: 80 });
    const definition = graphDefinition('polyethylene', 19);
    expect(definition.bodyNodeCount).toBe(57);
    expect(symbolCounts(definition)).toEqual({ C: 19, H: 38 });
    expect(roleCounts(definition)).toEqual({ core: 19, turret: 0, canister: 0, actuator: 38 });
    // Every group holds exactly one C core and its two H actuators.
    for (let group = 0; group < 19; group++) {
      const nodes = definition.nodes.filter(n => n.groupId === group);
      expect(nodes.map(n => n.symbol).sort()).toEqual(['C', 'H', 'H']);
    }
  });
  it('RNA group is one unit: 12 nodes per group, each part 4 per group', () => {
    const legacy = graphDefinition('rna');
    expect(legacy.bodyNodeCount).toBe(120);
    expect(roleCounts(legacy)).toEqual({ core: 40, turret: 0, canister: 40, actuator: 40 });
    const definition = graphDefinition('rna', 19);
    expect(definition.bodyNodeCount).toBe(228);
    expect(roleCounts(definition)).toEqual({ core: 76, turret: 0, canister: 76, actuator: 76 });
    // Fixed IDs: unit -> part -> part-internal ID (N26); group = unit.
    expect(definition.nodes[0]!.part).toBe('リン酸');
    expect(definition.nodes[4]!.part).toBe('リボース');
    expect(definition.nodes[8]!.part).toBe('塩基');
    expect(definition.nodes[12]!.part).toBe('リン酸');
    expect(definition.nodes[12]!.groupId).toBe(1);
  });
  it('chain length derives from screen size and tangent angle, rounded up', () => {
    // Range 500, aspect 1: visible 1250x1250U, diagonal 1767.77U.
    // Boss angle 0: tangent vertical, theta 90deg, crossing = diagonal.
    const square = chainLayout(500, 1, 0);
    expect(square.screenWidth).toBe(1250);
    expect(square.screenHeight).toBe(1250);
    expect(square.diagonal).toBeCloseTo(1767.767, 3);
    expect(square.tangentAngle).toBeCloseTo(Math.PI / 2, 12);
    expect(square.crossingLength).toBeCloseTo(square.diagonal, 9);
    expect(square.chainLength).toBe(19); // ceil(1767.77 / 95)
    expect(square.loopThreshold).toBeCloseTo(-square.diagonal / 2, 9);
    expect(square.loopDestination).toBeCloseTo(square.crossingLength / 2, 9);
    expect(square.loopPeriod).toBeCloseTo(square.diagonal, 9);
    // Boss angle 60deg: tangent 30deg from horizontal,
    // diagonal*cos(30) > width, so crossing = width*tan(30) + diagonal.
    const angled = chainLayout(500, 1, Math.PI / 3);
    expect(angled.tangentAngle).toBeCloseTo(Math.PI / 6, 12);
    expect(angled.crossingLength).toBeCloseTo(1250 * Math.tan(Math.PI / 6) + angled.diagonal, 9);
    expect(angled.chainLength).toBe(27);
    expect(angled.loopDestination).toBeCloseTo(angled.crossingLength / 2, 9);
    expect(angled.loopPeriod).toBeCloseTo((angled.diagonal + angled.crossingLength) / 2, 9);
    // Wide canvas, tangent horizontal: visible 2175x1250U.
    const wide = chainLayout(500, 1.74, Math.PI / 2);
    expect(wide.screenWidth).toBeCloseTo(2175, 9);
    expect(wide.screenHeight).toBe(1250);
    expect(wide.tangentAngle).toBeCloseTo(0, 12);
    expect(wide.chainLength).toBe(27);
    // Group centers are 95U apart and centered on the origin.
    expect(chainGroupLocalX(0, 19)).toBe(-855);
    expect(chainGroupLocalX(18, 19)).toBe(855);
  });
  it('fullerene 6 kinds have node counts 60/60/120/70/70/140 and fixed N', () => {
    const expected: readonly (readonly [GraphKind, number, number, number])[] = [
      ['fullerene-c60', 60, 60, 0], ['fullerene-c59n', 60, 1, 59],
      ['fullerene-c59n2', 120, 2, 118], ['fullerene-c70', 70, 70, 0],
      ['fullerene-c69n', 70, 1, 69], ['fullerene-c69n2', 140, 2, 138],
    ];
    for (const [kind, nodes, cores, actuators] of expected) {
      const definition = graphDefinition(kind);
      expect(definition.bodyNodeCount).toBe(nodes);
      expect(roleCounts(definition).core).toBe(cores);
      expect(roleCounts(definition).actuator).toBe(actuators);
      // N is fixed by ID, never redrawn (N28): same definition every time.
      expect(graphDefinition(kind)).toBe(definition);
    }
    const dimer = graphDefinition('fullerene-c59n2');
    expect(dimer.nodes.filter(n => n.symbol === 'N').map(n => n.monomer)).toEqual(['I', 'II']);
    expect(dimer.nodes[0]!.additionalInfo).toContain('初期座標 緯度');
  });
  it('elite draw now spawns polyethylene, RNA and fullerenes', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const drawn = drawElite(1, createSeededRandom(seed * 104729 + 7));
      expect(drawn.implemented).toBe(true);
    }
    // Platinum at T7 remains unimplemented (phase12).
    let platinumSeen = false;
    for (let seed = 1; seed <= 500 && !platinumSeen; seed++) {
      const drawn = drawElite(7, createSeededRandom(seed * 31 + 3));
      if (drawn.kind === 'platinum') {
        platinumSeen = true;
        expect(drawn.implemented).toBe(false);
      }
    }
    expect(platinumSeen).toBe(true);
  });
});

describe('polyethylene (K14)', () => {
  it('spawns screen-derived groups with a shared core pool and counts 1 active', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'polyethylene', angle: 0, distance: 1400 }]);
    const boss = s.bosses[0]!;
    expect(boss.phase).toBe('approach');
    // Aspect 1, angle 0, range 500: chain length 19 groups x 3 nodes.
    expect(boss.chainLength).toBe(19);
    const nodes = s.enemies.filter(e => e.graphId === boss.id);
    expect(nodes).toHaveLength(57);
    for (const core of nodes.filter(e => e.role === 'core')) {
      expect(scalar(core.maxHp!)).toBeCloseTo(2 * 10 ** (1 / 50) * 20, 6); // core pool R x20
    }
    expect(countedActiveCount(s.enemies, s.bosses)).toBe(1);
  });
  it('H fires diamond projectiles every 0.8s and summons 1 enemy per 3s', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'polyethylene', angle: 0, distance: 600 }]);
    let summons = 0;
    for (let i = 0; i < 200; i++) {
      s = advanceBattle(s, []);
      summons += s.events.filter(e => e.type === 'summon').length;
    }
    const projectiles = s.enemies.filter(e => e.kind === 'enemy-projectile');
    expect(projectiles.length).toBeGreaterThan(0);
    expect(projectiles.every(e => e.glyph === '◆' && e.spawnClass === 4)).toBe(true);
    // First shared summon at 3s (tick 180), class 2.
    expect(summons).toBe(1);
    expect(s.enemies.some(e => e.spawnClass === 2 && e.graphId === undefined)).toBe(true);
  });
  it('groups loop whole at the threshold, keeping IDs and count', () => {
    // Group loop (2026-12-27 owner design): scroll toward -tangent;
    // a group whose local X reaches -diagonal/2 moves as a whole by
    // one period to +crossingLength/2. Aspect 1.74, angle pi/2:
    // chain length 27, threshold -1254.31, destination +1254.31.
    let s = createBattle({ ...config, viewAspect: 1.74 });
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'polyethylene', angle: Math.PI / 2, distance: 600 }]);
    const bossId = s.bosses[0]!.id;
    expect(s.bosses[0]!.chainLength).toBe(27);
    const idsBefore = s.enemies.filter(e => e.graphId === bossId).map(e => e.id).sort((a, b) => a - b);
    expect(idsBefore).toHaveLength(81);
    const layout = chainLayout(500, 1.74, Math.PI / 2);
    let wraps = 0;
    let previousOffset = 0;
    let offsetMonotonic = true;
    let minTangent = Infinity;
    let maxTangent = -Infinity;
    for (let i = 0; i < 2400; i++) {
      s = advanceBattle(s, []);
      wraps += s.events.filter(e => e.type === 'boss-group-wrap').length;
      const boss = s.bosses.find(b => b.id === bossId)!;
      if (boss.chainOffset > previousOffset) offsetMonotonic = false;
      previousOffset = boss.chainOffset;
      // Tangent is horizontal at angle pi/2 (tangent = (-1, 0)), so the
      // group local X is -position.x for the carbon cores. No group is
      // ever at or below the threshold after the loop check, and none
      // passes the destination by more than the group spacing.
      for (const e of s.enemies) {
        if (e.graphId === bossId && e.role === 'core') {
          if (-e.position.x < minTangent) minTangent = -e.position.x;
          if (-e.position.x > maxTangent) maxTangent = -e.position.x;
        }
      }
    }
    expect(wraps).toBeGreaterThanOrEqual(27);
    expect(offsetMonotonic).toBe(true);
    expect(minTangent).toBeGreaterThan(layout.loopThreshold);
    expect(maxTangent).toBeLessThanOrEqual(layout.loopDestination + 95);
    const idsAfter = s.enemies.filter(e => e.graphId === bossId).map(e => e.id).sort((a, b) => a - b);
    expect(idsAfter).toEqual(idsBefore);
  }, 30000);
  it('resize updates the loop threshold without regenerating nodes', () => {
    // Chain length is fixed at spawn; a view-aspect command only moves
    // the threshold/destination/period for later loop checks.
    let s = createBattle({ ...config, viewAspect: 1 });
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'polyethylene', angle: Math.PI / 2, distance: 600 }]);
    const bossId = s.bosses[0]!.id;
    expect(s.bosses[0]!.chainLength).toBe(19);
    const idsBefore = s.enemies.filter(e => e.graphId === bossId).map(e => e.id);
    s = advanceBattle(s, [{ type: 'view-aspect', aspect: 1.74 }]);
    s = stepMany(s, 600);
    const boss = s.bosses.find(b => b.id === bossId)!;
    expect(boss.chainLength).toBe(19);
    expect(s.enemies.filter(e => e.graphId === bossId).map(e => e.id)).toEqual(idsBefore);
    expect(boss.groupWrapCount).toBeGreaterThan(0);
  }, 30000);
  it('missing nodes never revive across wrap and summons do not duplicate', () => {
    let s = createBattle({ ...config, viewAspect: 1.74 });
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'polyethylene', angle: 0, distance: 600 }]);
    const bossId = s.bosses[0]!.id;
    const nodeEnemyIds = [...s.bosses[0]!.nodeEnemyIds];
    // Simulate a destroyed actuator node: remove its enemy, keep the
    // boss state (nodeEnemyIds, wrap shifts, summon timers) as is.
    const missingId = s.enemies.find(e => e.graphId === bossId && e.role === 'actuator')!.id;
    s = { ...s, enemies: s.enemies.filter(e => e.id !== missingId) };
    let summons = 0;
    let wraps = 0;
    // 60 seconds: shared summon every 3s = 20; loop period 2508.61U at
    // 100U/s so every group loops at least once.
    for (let i = 0; i < 3600; i++) {
      s = advanceBattle(s, []);
      summons += s.events.filter(e => e.type === 'summon' && e.graphId === bossId).length;
      wraps += s.events.filter(e => e.type === 'boss-group-wrap').length;
    }
    expect(wraps).toBeGreaterThanOrEqual(27);
    expect(summons).toBe(20);
    const boss = s.bosses.find(b => b.id === bossId)!;
    expect([...boss.nodeEnemyIds]).toEqual(nodeEnemyIds);
    const aliveIds = s.enemies.filter(e => e.graphId === bossId).map(e => e.id);
    expect(aliveIds).toHaveLength(80);
    expect(aliveIds).not.toContain(missingId);
    expect(new Set(aliveIds).size).toBe(aliveIds.length);
  }, 30000);
});

describe('RNA (K14)', () => {
  it('draws base letters per unit and 2 shapes per letter without duplication', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'rna', angle: 0, distance: 600 }]);
    const boss = s.bosses[0]!;
    expect(boss.chainLength).toBe(19);
    expect(boss.nucleic!.unitBases).toHaveLength(19);
    const assigned = Object.values(boss.nucleic!.glyphKinds).flat();
    expect(assigned).toHaveLength(8);
    expect(new Set(assigned).size).toBe(8);
    const bases = s.enemies.filter(e => e.graphId === boss.id && e.role === 'actuator');
    expect(bases).toHaveLength(76);
    for (const base of bases) {
      expect(['A', 'U', 'G', 'C']).toContain(base.baseKind);
      expect(base.symbol).toBe(base.baseKind);
    }
    const canisters = s.enemies.filter(e => e.graphId === boss.id && e.role === 'canister');
    expect(canisters.every(e => e.canisterElement !== null && e.canisterElement !== undefined)).toBe(true);
    for (const core of s.enemies.filter(e => e.graphId === boss.id && e.role === 'core')) {
      expect(scalar(core.maxHp!)).toBeCloseTo(2 * 10 ** (1 / 50) * 20, 6); // core pool R x20
    }
  });
  it('each surviving base summons 2 shapes at tangent +/-40 every 2.3s', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'rna', angle: 0, distance: 600 }]);
    s = stepMany(s, 140);
    const summoned = s.enemies.filter(e => e.spawnClass === 2 && e.graphId === undefined);
    // 76 bases x 2 = 152 requests; the 150 limit (boss counts 1)
    // discards the overflow, so 149 land.
    expect(summoned.length).toBe(149);
    expect(countedActiveCount(s.enemies, s.bosses)).toBe(150);
  });
});

describe('fullerene projection, wall and dimer (K15)', () => {
  it('projects with Euler rotation: depth sign splits front and back', () => {
    const definition = graphDefinition('fullerene-c60');
    const depths = definition.nodes.map(n => fullereneProject(n.local3d!, 1.7).z);
    expect(depths.some(z => z < 0)).toBe(true);
    expect(depths.some(z => z >= 0)).toBe(true);
    let s = createBattle(config);
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'fullerene-c60', angle: 0, distance: 600 }]);
    const boss = s.bosses[0]!;
    const nodes = s.enemies.filter(e => e.graphId === boss.id);
    expect(nodes).toHaveLength(60);
    expect(nodes.every(e => e.role === 'core')).toBe(true);
    for (const node of nodes) {
      // All-core cage: one shared pool of R x20; totalHp (sum of part
      // maxima, shared group once) equals the pool.
      expect(scalar(node.maxHp!)).toBeCloseTo(2 * 10 ** (1 / 50) * 20, 6);
      expect(scalar(node.maxHp!)).toBeCloseTo(scalar(boss.totalHp), 6);
      expect(node.depthZ).toBeDefined();
    }
    const before = nodes.map(e => ({ ...e.position }));
    s = stepMany(s, 60);
    const after = s.enemies.filter(e => e.graphId === boss.id);
    expect(after.some((e, i) => Math.hypot(e.position.x - before[i]!.x, e.position.y - before[i]!.y) > 1)).toBe(true);
  });
  it('wall: a direct attack on a back N core is taken by the front C wall', () => {
    let s = createBattle({ ...config, weapons: [vortex] });
    // Spawn far out so base shots cannot reach the cage while it rotates
    // during the approach; the wall test itself uses the vortex.
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'fullerene-c59n', angle: 0, distance: 2000 }]);
    // Rotate until the N core is on the back side.
    for (let i = 0; i < 720; i++) {
      const core = s.enemies.find(e => e.role === 'core' && e.graphId !== undefined)!;
      if ((core.depthZ ?? 0) < 0) break;
      s = advanceBattle(s, []);
    }
    const core = s.enemies.find(e => e.role === 'core' && e.graphId !== undefined)!;
    expect(core.depthZ!).toBeLessThan(0);
    const coreHpBefore = scalar(core.hp);
    const wallBefore = scalar(s.enemies.find(e => e.role === 'actuator')!.hp);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    s = advanceBattle(s, [{ type: 'select', point: { ...core.position } }]);
    const coreAfter = s.enemies.find(e => e.id === core.id)!;
    const wallAfter = scalar(s.enemies.find(e => e.role === 'actuator')!.hp);
    expect(scalar(coreAfter.hp)).toBeCloseTo(coreHpBefore, 6);
    expect(wallAfter).toBeLessThan(wallBefore);
  });
  it('dimer: one monomer collapses independently and pays its own reward', () => {
    let s = createBattle({ ...config, weapons: [{ ...vortex, points: 100 }] });
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'fullerene-c59n2', angle: 0, distance: 2000 }]);
    const bossId = s.bosses[0]!.id;
    expect(s.enemies.filter(e => e.graphId === bossId)).toHaveLength(120);
    const coreI = s.enemies.find(e => e.graphId === bossId && e.role === 'core' && e.monomer === 'I')!;
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    s = advanceBattle(s, [{ type: 'select', point: { ...coreI.position } }]);
    // Vortex ticks for ~6s; monomer I wall (R x15 pool) then core
    // (R x20) fall under part HP (2026-12-27), II remains. Stop as
    // soon as I collapses so base shots cannot also finish II.
    for (let i = 0; i < 60 * 20; i++) {
      s = advanceBattle(s, []);
      if (!s.enemies.some(e => e.graphId === bossId && e.monomer === 'I')) break;
    }
    const remaining = s.enemies.filter(e => e.graphId === bossId);
    expect(remaining.length).toBeGreaterThan(0);
    expect(remaining.every(e => e.monomer === 'II')).toBe(true);
    expect(s.bosses.some(b => b.id === bossId)).toBe(true);
    expect(scalar(s.currency)).toBeGreaterThan(0);
  });
});
