import { describe, expect, it } from 'vitest';
import {
  advanceBattle, countedActiveCount, createBattle,
  type BattleConfig, type BattleState,
} from '../src/sim/battle';
import { ZERO_LEVELS } from '../src/sim/catalog';
import {
  drawElite, fullereneProject, graphDefinition, roleCounts, symbolCounts,
  type GraphKind,
} from '../src/sim/graph';
import { createSeededRandom } from '../src/sim/random';
import type { WeaponInstance } from '../src/sim/weapons';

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
  shares: [0.85, 0.05, 0.05, 0.05], linkedSlot: null, decoration: null,
};

describe('chain and fullerene definitions (K14/K15 検算)', () => {
  it('polyethylene is chain length 20: C40 cores + H80 actuators = 120', () => {
    const definition = graphDefinition('polyethylene');
    expect(definition.bodyNodeCount).toBe(120);
    expect(symbolCounts(definition)).toEqual({ C: 40, H: 80 });
    expect(roleCounts(definition)).toEqual({ core: 40, turret: 0, canister: 0, actuator: 80 });
  });
  it('RNA is 1 chain x 10 units x 12, each part 40, total 120', () => {
    const definition = graphDefinition('rna');
    expect(definition.bodyNodeCount).toBe(120);
    expect(roleCounts(definition)).toEqual({ core: 40, turret: 0, canister: 40, actuator: 40 });
    // Fixed IDs: unit -> part -> part-internal ID (N26).
    expect(definition.nodes[0]!.part).toBe('リン酸');
    expect(definition.nodes[4]!.part).toBe('リボース');
    expect(definition.nodes[8]!.part).toBe('塩基');
    expect(definition.nodes[12]!.part).toBe('リン酸');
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
  it('spawns 120 nodes with a shared core pool and counts 1 active', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'polyethylene', angle: 0, distance: 1400 }]);
    const boss = s.bosses[0]!;
    expect(boss.phase).toBe('approach');
    const nodes = s.enemies.filter(e => e.graphId === boss.id);
    expect(nodes).toHaveLength(120);
    for (const core of nodes.filter(e => e.role === 'core')) {
      expect(scalar(core.maxHp!)).toBeCloseTo(scalar(boss.totalHp) / 3, 6);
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
  it('chain loops only after all nodes leave, keeping IDs and node count', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'polyethylene', angle: 0, distance: 600 }]);
    const bossId = s.bosses[0]!.id;
    const idsBefore = s.enemies.filter(e => e.graphId === bossId).map(e => e.id).sort((a, b) => a - b);
    let looped = false;
    let offsetBeforeLoop = 0;
    for (let i = 0; i < 2400 && !looped; i++) {
      offsetBeforeLoop = s.bosses[0]!.chainOffset;
      s = advanceBattle(s, []);
      looped = s.events.some(e => e.type === 'boss-loop');
    }
    expect(looped).toBe(true);
    const boss = s.bosses.find(b => b.id === bossId)!;
    expect(boss.chainOffset).toBeLessThan(offsetBeforeLoop);
    const idsAfter = s.enemies.filter(e => e.graphId === bossId).map(e => e.id).sort((a, b) => a - b);
    expect(idsAfter).toEqual(idsBefore);
    expect(idsAfter).toHaveLength(120);
  }, 30000);
});

describe('RNA (K14)', () => {
  it('draws base letters per unit and 2 shapes per letter without duplication', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'rna', angle: 0, distance: 600 }]);
    const boss = s.bosses[0]!;
    expect(boss.nucleic!.unitBases).toHaveLength(10);
    const assigned = Object.values(boss.nucleic!.glyphKinds).flat();
    expect(assigned).toHaveLength(8);
    expect(new Set(assigned).size).toBe(8);
    const bases = s.enemies.filter(e => e.graphId === boss.id && e.role === 'actuator');
    expect(bases).toHaveLength(40);
    for (const base of bases) {
      expect(['A', 'U', 'G', 'C']).toContain(base.baseKind);
      expect(base.symbol).toBe(base.baseKind);
    }
    const canisters = s.enemies.filter(e => e.graphId === boss.id && e.role === 'canister');
    expect(canisters.every(e => e.canisterElement !== null && e.canisterElement !== undefined)).toBe(true);
    for (const core of s.enemies.filter(e => e.graphId === boss.id && e.role === 'core')) {
      expect(scalar(core.maxHp!)).toBeCloseTo(scalar(boss.totalHp) / 3, 6);
    }
  });
  it('each surviving base summons 2 shapes at tangent +/-40 every 2.3s', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'rna', angle: 0, distance: 600 }]);
    s = stepMany(s, 140);
    const summoned = s.enemies.filter(e => e.spawnClass === 2 && e.graphId === undefined);
    // 40 bases x 2 = 80, under the 150 limit (boss counts 1).
    expect(summoned.length).toBe(80);
    expect(countedActiveCount(s.enemies, s.bosses)).toBeLessThanOrEqual(150);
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
    let s = createBattle({ ...config, weapons: [vortex] });
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'fullerene-c59n2', angle: 0, distance: 2000 }]);
    const bossId = s.bosses[0]!.id;
    expect(s.enemies.filter(e => e.graphId === bossId)).toHaveLength(120);
    const coreI = s.enemies.find(e => e.graphId === bossId && e.role === 'core' && e.monomer === 'I')!;
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    s = advanceBattle(s, [{ type: 'select', point: { ...coreI.position } }]);
    // Vortex ticks for ~6s; monomer I wall then core fall, II remains.
    s = stepMany(s, 60 * 8);
    const remaining = s.enemies.filter(e => e.graphId === bossId);
    expect(remaining.length).toBeGreaterThan(0);
    expect(remaining.every(e => e.monomer === 'II')).toBe(true);
    expect(s.bosses.some(b => b.id === bossId)).toBe(true);
    expect(scalar(s.currency)).toBeGreaterThan(0);
  });
});
