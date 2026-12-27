import { describe, expect, it } from 'vitest';
import {
  advanceBattle, countedActiveCount, createBattle,
  type BattleConfig, type BattleState, type Enemy,
} from '../src/sim/battle';
import { ZERO_LEVELS } from '../src/sim/catalog';
import {
  bigBossKind, graphDefinition, helixDisplacement, roleCounts,
} from '../src/sim/graph';
import { magnitude } from '../src/sim/numeric';
import { WAVE_TICKS } from '../src/sim/spawn';

const config: BattleConfig = {
  ...ZERO_LEVELS, healthLevel: 10000, mode: 'test', seed: 42, tier: 1, element: 'water',
};
const scalar = (n: { m: number; e: number }) => n.m * 10 ** n.e;
function stepMany(state: BattleState, ticks: number): BattleState {
  for (let i = 0; i < ticks; i++) state = advanceBattle(state, []);
  return state;
}
/** Jump to just before a wave boundary in normal mode (wave-start logic). */
function beforeWave(wave: number, extra: Partial<BattleState> = {}): BattleState {
  const s = createBattle({ ...config, mode: 'normal' });
  return { ...s, wave: wave - 1, waveTick: WAVE_TICKS - 1, ...extra };
}

describe('DNA / Unknown definitions (K16 検算)', () => {
  it('DNA is 2 chains x L units x 6, Unknown is 4 x L x 3, each part 4L', () => {
    // Group = one unit index across all chains (2026-12-27 owner
    // design); chain length L is screen-derived. Legacy reference
    // length 10 gives the old 120 nodes / 40 per part.
    for (const [kind, chains, perPart] of [['dna', 2, 2], ['unknown', 4, 1]] as const) {
      const legacy = graphDefinition(kind);
      expect(legacy.bodyNodeCount).toBe(120);
      const definition = graphDefinition(kind, 19);
      expect(definition.bodyNodeCount).toBe(228);
      expect(definition.nodes).toHaveLength(228);
      expect(roleCounts(definition)).toEqual({ core: 76, turret: 0, canister: 76, actuator: 76 });
      for (const partKind of ['phosphate', 'ribose', 'base'] as const) {
        expect(definition.nodes.filter(n => n.partKind === partKind)).toHaveLength(76);
      }
      // Fixed IDs: chain -> unit -> part -> part-internal ID (N26);
      // loop group = unit index across chains.
      expect(definition.nodes[0]).toMatchObject({ chainId: 0, unitId: 0, partKind: 'phosphate', groupId: 0 });
      expect(definition.nodes[perPart]).toMatchObject({ chainId: 0, unitId: 0, partKind: 'ribose' });
      expect(definition.nodes[perPart * 2]).toMatchObject({ chainId: 0, unitId: 0, partKind: 'base' });
      expect(definition.nodes[perPart * 3]).toMatchObject({ chainId: 0, unitId: 1, partKind: 'phosphate', groupId: 1 });
      expect(definition.nodes[228 / chains]).toMatchObject({ chainId: 1, unitId: 0, partKind: 'phosphate', groupId: 0 });
      expect(new Set(definition.nodes.map(n => n.chainId)).size).toBe(chains);
      expect(new Set(definition.nodes.map(n => n.groupId)).size).toBe(19);
      // Shared core group is one group of 76 (pool = total HP / 3).
      const cores = definition.nodes.filter(n => n.role === 'core');
      expect(new Set(cores.map(n => n.sharedGroup))).toEqual(new Set(['core']));
    }
  });

  it('helix displacement: R230/135, tangent projection 0.3, 16 deg/s, chain offsets', () => {
    const dna = graphDefinition('dna');
    const phosphate = dna.nodes[0]!;
    const base = dna.nodes.find(n => n.partKind === 'base')!;
    // theta = 0: radial +R, no tangent displacement.
    expect(helixDisplacement('dna', phosphate, 0, 0).radial).toBeCloseTo(230, 9);
    expect(helixDisplacement('dna', phosphate, 0, 0).tangent).toBeCloseTo(0, 9);
    // theta = 90 after 90/16 s: tangent = R * 0.3 (69 for R230, 40.5 for R135).
    const quarter = helixDisplacement('dna', phosphate, 0, 90 / 16);
    expect(quarter.radial).toBeCloseTo(0, 6);
    expect(quarter.tangent).toBeCloseTo(69, 6);
    expect(helixDisplacement('dna', base, 0, 90 / 16).tangent).toBeCloseTo(40.5, 6);
    // 22.5 s is a full turn at 16 deg/s.
    const full = helixDisplacement('dna', phosphate, 30, 22.5);
    const start = helixDisplacement('dna', phosphate, 30, 0);
    expect(full.radial).toBeCloseTo(start.radial, 6);
    expect(full.tangent).toBeCloseTo(start.tangent, 6);
    // DNA second chain is 180 degrees out of phase; Unknown steps by 90.
    const dnaChain1 = dna.nodes[60]!;
    expect(helixDisplacement('dna', dnaChain1, 0, 0).radial).toBeCloseTo(-230, 9);
    const unknown = graphDefinition('unknown');
    const chain1 = unknown.nodes.find(n => n.chainId === 1 && n.unitId === 0 && n.partKind === 'phosphate')!;
    const chain2 = unknown.nodes.find(n => n.chainId === 2 && n.unitId === 0 && n.partKind === 'phosphate')!;
    expect(helixDisplacement('unknown', chain1, 0, 0).tangent).toBeCloseTo(69, 6);
    expect(helixDisplacement('unknown', chain2, 0, 0).radial).toBeCloseTo(-230, 9);
    // Unit phase step is 15 degrees.
    const unit1 = dna.nodes.find(n => n.chainId === 0 && n.unitId === 1 && n.partKind === 'phosphate')!;
    expect(helixDisplacement('dna', unit1, 0, 0).radial)
      .toBeCloseTo(230 * Math.cos(15 * Math.PI / 180), 9);
  });
});

describe('DNA / Unknown entities (K16)', () => {
  it('spawns screen-derived groups with shared core pool R x20 and no injection field', () => {
    for (const kind of ['dna', 'unknown'] as const) {
      let s = createBattle(config);
      s = advanceBattle(s, [{ type: 'spawn-graph', kind, angle: 0, distance: 600 }]);
      const boss = s.bosses[0]!;
      expect(boss.kind).toBe(kind);
      expect(boss.baseDeg).not.toBeNull();
      expect(boss.baseDeg!).toBeGreaterThanOrEqual(0);
      expect(boss.baseDeg!).toBeLessThan(360);
      // Aspect 1, angle 0, range 500: chain length 19, 12 nodes/group.
      expect(boss.chainLength).toBe(19);
      const nodes = s.enemies.filter(e => e.graphId === boss.id);
      expect(nodes).toHaveLength(228);
      // Counted as one shared-core group, non-core nodes count 0.
      expect(countedActiveCount(s.enemies, s.bosses)).toBe(1);
      for (const core of nodes.filter(e => e.role === 'core')) {
        expect(scalar(core.maxHp!)).toBeCloseTo(2 * 10 ** (1 / 50) * 20, 6); // core pool R x20
      }
      // Canisters carry a fixed element of the 3 attributes only; the
      // abolished Unknown 4-attribute injection generates nothing.
      for (const canister of nodes.filter(e => e.role === 'canister')) {
        expect(['water', 'fire', 'lightning']).toContain(canister.canisterElement);
      }
      expect(JSON.stringify(s.bosses)).not.toContain('injection');
      expect(nodes.every(e => e.depthZ !== undefined)).toBe(true);
      // Base letters per chain-unit, shared glyph assignment (reading).
      expect(boss.nucleic!.unitBases).toHaveLength(kind === 'dna' ? 38 : 76);
      const assigned = Object.values(boss.nucleic!.glyphKinds).flat();
      expect(new Set(assigned).size).toBe(8);
    }
  });

  it('node position includes the helix displacement', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'dna', angle: 0, distance: 600 }]);
    const boss = s.bosses[0]!;
    const node = graphDefinition('dna', 19).nodes[0]!;
    const enemy = s.enemies.find(e => e.id === boss.nodeEnemyIds[0])!;
    const displacement = helixDisplacement('dna', node, boss.baseDeg!, 0);
    // angle 0: x is radial (distance 600 + bobbing 15 + displacement),
    // y is tangent (local x - one tick of scroll + displacement; the
    // scroll runs toward -tangent since the 2026-12-27 group loop).
    expect(enemy.position.x).toBeCloseTo(615 + displacement.radial, 6);
    expect(enemy.position.y).toBeCloseTo(node.local.x - 100 / 60 + displacement.tangent, 6);
    expect(enemy.depthZ).toBeCloseTo(displacement.depth, 9);
  });

  it('each surviving base summons 2 shapes every 2.3s, class 2', () => {
    let s = createBattle(config);
    // Far spawn: helix nodes would otherwise enter base-shot range and
    // collapse before the first summon tick.
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'unknown', angle: 0, distance: 2000 }]);
    s = stepMany(s, 140);
    const summoned = s.enemies.filter(e => e.spawnClass === 2 && e.graphId === undefined);
    // 76 bases x 2 = 152 requests; the 150 limit (boss counts 1)
    // discards the overflow, so 149 land.
    expect(summoned.length).toBe(149);
    expect(countedActiveCount(s.enemies, s.bosses)).toBe(150);
  });

  it('scrolls and loops per group without losing node IDs', () => {
    let s = createBattle(config);
    // Far spawn so the helix stays out of base-shot range for the whole
    // 15s loop observation (approach is 100U/s with speed correction).
    s = advanceBattle(s, [{ type: 'spawn-graph', kind: 'dna', angle: 0, distance: 6000, spawnWave: -9 }]);
    const bossId = s.bosses[0]!.id;
    expect(s.bosses[0]!.chainLength).toBe(19);
    const idsBefore = s.enemies.filter(e => e.graphId === bossId).map(e => e.id).sort((a, b) => a - b);
    expect(idsBefore).toHaveLength(228);
    // Group loop (2026-12-27 owner design): groups move whole once
    // their local X reaches -diagonal/2 (-883.88 at aspect 1, range
    // 500); logical IDs / HP / damage state stay on the same enemies
    // and chainOffset decreases monotonically. The loop test excludes
    // the helix tangent displacement (max 69U) and the part-internal
    // tangent spread (+/-23.75U), so display tangent coordinates stay
    // within [threshold - 92.75, destination + 92.75].
    let wraps = 0;
    let previousOffset = 0;
    let offsetMonotonic = true;
    let minTangent = Infinity;
    let maxTangent = -Infinity;
    for (let i = 0; i < 60 * 15; i++) {
      s = advanceBattle(s, []);
      wraps += s.events.filter(e => e.type === 'boss-group-wrap' && e.graphId === bossId).length;
      const boss = s.bosses.find(b => b.id === bossId)!;
      if (boss.chainOffset > previousOffset) offsetMonotonic = false;
      previousOffset = boss.chainOffset;
      for (const e of s.enemies) {
        if (e.graphId === bossId && e.position.y < minTangent) minTangent = e.position.y;
        if (e.graphId === bossId && e.position.y > maxTangent) maxTangent = e.position.y;
      }
    }
    expect(wraps).toBeGreaterThan(0);
    expect(offsetMonotonic).toBe(true);
    expect(minTangent).toBeGreaterThanOrEqual(-883.89 - 23.75 - 69);
    expect(maxTangent).toBeLessThanOrEqual(883.89 + 23.75 + 69 + 1e-9);
    const idsAfter = s.enemies.filter(e => e.graphId === bossId).map(e => e.id).sort((a, b) => a - b);
    expect(idsAfter).toEqual(idsBefore);
  }, 30000);
});

describe('big boss schedule (K16)', () => {
  it('alternates DNA / Unknown below T7', () => {
    expect(bigBossKind(50)).toBe('dna');
    expect(bigBossKind(100)).toBe('unknown');
    expect(bigBossKind(150)).toBe('dna');
    expect(bigBossKind(200)).toBe('unknown');
  });

  it('W50 spawns DNA with a simultaneous elite; W100 spawns Unknown', () => {
    let s = advanceBattle(beforeWave(50), []);
    expect(s.wave).toBe(50);
    const big = s.bossSchedule.find(e => e.kind === 'bigboss' && e.wave === 50)!;
    expect(big).toMatchObject({ name: 'DNA', implemented: true, spawned: true });
    const elite = s.bossSchedule.find(e => e.kind === 'elite' && e.wave === 50)!;
    expect(elite.spawned).toBe(true);
    expect(s.bosses.some(b => b.kind === 'dna' && b.spawnWave === 50)).toBe(true);
    expect(s.bosses.length).toBeGreaterThanOrEqual(2);
    const dnaBoss = s.bosses.find(b => b.kind === 'dna')!;
    expect(s.enemies.filter(e => e.graphId === dnaBoss.id))
      .toHaveLength(12 * dnaBoss.chainLength!);

    s = advanceBattle(beforeWave(100), []);
    expect(s.wave).toBe(100);
    expect(s.bossSchedule.find(e => e.kind === 'bigboss' && e.wave === 100))
      .toMatchObject({ name: 'Unknown', implemented: true, spawned: true });
    expect(s.bosses.some(b => b.kind === 'unknown' && b.spawnWave === 100)).toBe(true);
    expect(s.bossSchedule.some(e => e.kind === 'elite' && e.wave === 100 && e.spawned)).toBe(true);
  });

  it('protected spawn exceeds the 150 limit and counts as one group', () => {
    const fillers: Enemy[] = Array.from({ length: 150 }, (_, i) => ({
      id: 1000 + i, kind: 'square', glyph: '□',
      position: { x: 3000 + i, y: 3000 }, hp: magnitude(1e30), maxHp: magnitude(1e30),
      damage: magnitude(0), speed: 0, baseShotMultiplier: 1, spawnClass: 1 as const,
      capacity: { water: magnitude(0), fire: magnitude(0), lightning: magnitude(0) },
    }));
    const s = advanceBattle(beforeWave(50, { enemies: fillers, nextEnemyId: 2000 }), []);
    const dna = s.bosses.find(b => b.kind === 'dna')!;
    expect(dna).toBeDefined();
    expect(s.enemies.filter(e => e.graphId === dna.id)).toHaveLength(12 * dna.chainLength!);
    // 150 fillers + elite group + DNA group; graph nodes add only the groups.
    expect(countedActiveCount(s.enemies, s.bosses)).toBe(150 + s.bosses.length);
  });

  it('penalty charge starts at spawn wave +10 in normal mode', () => {
    let s = advanceBattle(beforeWave(50), []);
    const dnaId = s.bosses.find(b => b.kind === 'dna')!.id;
    expect(s.bosses.find(b => b.id === dnaId)!.phase).not.toBe('charge');
    s = advanceBattle({ ...s, wave: 59, waveTick: WAVE_TICKS - 1 }, []);
    expect(s.wave).toBe(60);
    expect(s.bosses.find(b => b.id === dnaId)!.phase).toBe('charge');
    expect(s.events.some(e => e.type === 'boss-charge' && e.graphId === dnaId)).toBe(true);
  });
});
