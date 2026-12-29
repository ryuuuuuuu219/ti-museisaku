import { describe, expect, it } from 'vitest';
import { advanceBattle, createBattle, type BattleConfig, type BattleState, type Enemy } from '../src/sim/battle';
import { normalEnemy, ZERO_LEVELS } from '../src/sim/catalog';
import { compare, magnitude } from '../src/sim/numeric';
import { createSeededRandom } from '../src/sim/random';
import {
  drawWeaponInstance, linkWarnings, WEAPON_ENTRIES, weaponPerformance, weaponStatPresetStats,
  type WeaponEntryId, type WeaponInstance,
} from '../src/sim/weapons';

const config: BattleConfig = { ...ZERO_LEVELS, mode: 'test', seed: 42, tier: 1, element: 'water' };
const spawn = (enemy: Enemy) => ({ type: 'spawn-test' as const, enemy });
function stepMany(state: BattleState, ticks: number): BattleState {
  for (let i = 0; i < ticks; i++) state = advanceBattle(state, []);
  return state;
}
function instance(entryId: WeaponEntryId, overrides: Partial<WeaponInstance> = {}): WeaponInstance {
  return {
    id: 1, entryId, element: 'fire', points: 400,
    stats: weaponStatPresetStats(entryId, 'central', () => 0),
    linkedSlot: null, decoration: null, ...overrides,
  };
}
/** Strong individual: link probability 100%. */
const linked = (entryId: WeaponEntryId, overrides: Partial<WeaponInstance> = {}): WeaponInstance =>
  instance(entryId, {
    stats: weaponStatPresetStats(entryId, 'strong', () => 0), linkedSlot: 1, ...overrides,
  });
const tough = (id: number, x: number, y: number): Enemy => ({
  ...normalEnemy(id, 'cross', 1, 1, { x, y }), hp: magnitude(1, 50000), maxHp: magnitude(1, 50000), speed: 0,
});
const damaged = (s: BattleState, id: number): boolean => {
  const enemy = s.enemies.find(e => e.id === id);
  return enemy !== undefined && compare(enemy.hp, enemy.maxHp!) < 0;
};

describe('all 8 kinds implemented (K11, redesign 2026-12-29)', () => {
  it('registers every entry as implemented with finite performance', () => {
    expect(WEAPON_ENTRIES).toHaveLength(10);
    for (const entry of WEAPON_ENTRIES) {
      expect(entry.implemented).toBe(true);
      const perf = weaponPerformance(instance(entry.id));
      for (const value of Object.values(perf)) expect(Number.isFinite(value)).toBe(true);
    }
    // No unimplemented weapon can drop at any tier: every entry is implemented.
    for (let seed = 0; seed < 100; seed++) {
      const drawn = drawWeaponInstance(6, 100, createSeededRandom(seed), seed);
      expect(WEAPON_ENTRIES.find(e => e.id === drawn.entryId)!.implemented).toBe(true);
      expect(drawn.decoration).toBeNull(); // fixed decoration, no fluctuation (N13)
    }
  });
  it('missile bezier decoration offset is fixed, not drawn', () => {
    const weapons = [instance('missile', { points: 10_000_000 }), null, null, null, null];
    let s = createBattle({ ...config, weapons });
    s = advanceBattle(s, [spawn(tough(1, 400, 0))]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(s.missiles.length).toBeGreaterThan(1);
    const offsets = s.missiles.map(m => m.control1.y);
    expect(new Set(offsets).size).toBe(1); // same fixed offset for every missile
    expect(offsets[0]).toBeGreaterThan(0);
  });
});

describe('branch (K11)', () => {
  it('fractal segments damage enemies on the branches once', () => {
    const weapons = [instance('branch-cd', { stats: { cooldown: 20, reachRadius: 180, splitAngleDegrees: 30, generations: 4, branches: 5 } }), null, null, null, null];
    let s = createBattle({ ...config, weapons });
    s = advanceBattle(s, [spawn(tough(1, 195, 0)), spawn(tough(2, 0, 450))]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    const branch = s.events.find(e => e.type === 'branch');
    expect(branch?.type).toBe('branch');
    if (branch?.type === 'branch') {
      // generations 4, branches 5: 1 + 5 + 25 + 125 segments
      expect(branch.segments).toHaveLength(156);
    }
    expect(damaged(s, 1)).toBe(true);
    expect(damaged(s, 2)).toBe(false);
    expect(s.weaponSlots[0]!.cooldownRemaining).toBeGreaterThan(0);
  });
  it('segment判定 is unchanged by the AoE out-of-range bonus (2026-12-28)', () => {
    // Branch is outside the circular-AoE bonus scope: damage must match
    // the plain world segment distance (half width 10 + enemy radius 20)
    // even for probes outside shot range.
    const weapons = [instance('branch-cd', { stats: { cooldown: 20, reachRadius: 180, splitAngleDegrees: 90, generations: 4, branches: 5 } }), null, null, null, null];
    let s = createBattle({ ...config, weapons });
    const probes = [
      tough(1, 1000, 0), tough(2, 600, 0), tough(3, 600, 40),
      tough(4, 800, 0), tough(5, 800, -40), tough(6, 550, 90),
    ];
    s = advanceBattle(s, probes.map(spawn));
    s = advanceBattle(s, [{ type: 'select', point: { x: 1000, y: 0 } }]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    const branch = s.events.find(e => e.type === 'branch');
    expect(branch?.type).toBe('branch');
    if (branch?.type !== 'branch') return;
    const segmentDistance = (px: number, py: number, seg: { from: { x: number; y: number }; to: { x: number; y: number } }): number => {
      const dx = seg.to.x - seg.from.x, dy = seg.to.y - seg.from.y;
      const length2 = dx * dx + dy * dy;
      const t = length2 === 0 ? 0
        : Math.max(0, Math.min(1, ((px - seg.from.x) * dx + (py - seg.from.y) * dy) / length2));
      return Math.hypot(px - (seg.from.x + dx * t), py - (seg.from.y + dy * t));
    };
    for (const probe of probes) {
      const nearest = Math.min(...branch.segments.map(
        seg => segmentDistance(probe.position.x, probe.position.y, seg)));
      expect(damaged(s, probe.id)).toBe(nearest <= 30);
    }
  });
  it('linked branch chains from railgun', () => {
    const weapons = [
      instance('railgun', { id: 1 }),
      linked('branch-linked', { id: 2 }), null, null, null];
    let s = createBattle({ ...config, weapons });
    s = advanceBattle(s, [spawn(tough(1, 120, 0))]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(s.events.some(e => e.type === 'branch')).toBe(true);
  });
});

describe('vortex (K11)', () => {
  it('vortex判定 gets the out-of-range AoE bonus radially (2026-12-28)', () => {
    // Center at 2R: an enemy 1.8 radius away in the radial direction is
    // inside the mapped-coordinate判定, the same offset tangentially is not.
    const vortex = instance('vortex');
    const radius = weaponPerformance(vortex).radius!;
    let s = createBattle({ ...config, weapons: [vortex, null, null, null, null] });
    s = advanceBattle(s, [
      spawn(tough(1, 1000 + radius * 1.8, 0)),
      spawn(tough(2, 1000, radius * 1.8)),
    ]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    s = advanceBattle(s, [{ type: 'select', point: { x: 1000, y: 0 } }]);
    expect(s.vortexes).toHaveLength(1);
    expect(damaged(s, 1)).toBe(true);
    expect(damaged(s, 2)).toBe(false);
  });
  it('vortex ticks damage inside its radius for its duration', () => {
    const weapons = [instance('vortex'), null, null, null, null];
    let s = createBattle({ ...config, weapons });
    s = advanceBattle(s, [spawn(tough(1, 300, 0)), spawn(tough(2, -450, 0))]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    s = advanceBattle(s, [{ type: 'select', point: { x: 300, y: 0 } }]);
    expect(s.vortexes).toHaveLength(1);
    expect(damaged(s, 1)).toBe(true); // first tick immediate
    expect(damaged(s, 2)).toBe(false);
    const hpAfterFirst = s.enemies.find(e => e.id === 1)!.hp;
    s = stepMany(s, 40); // ticksPerSecond 2 -> next tick within 30 ticks
    const hpLater = s.enemies.find(e => e.id === 1)!.hp;
    expect(compare(hpLater, hpAfterFirst)).toBeLessThan(0);
    s = stepMany(s, 60 * 10);
    expect(s.vortexes).toHaveLength(0); // duration expired
  });
});

describe('duplicator (K11)', () => {
  it('copies the origin weapon attack from its orbit bits', () => {
    const withDup = [
      instance('railgun', { id: 1 }),
      linked('duplicator', { id: 2 }), null, null, null];
    let a = createBattle({ ...config, weapons: withDup });
    a = advanceBattle(a, [spawn(tough(1, 300, 0))]);
    a = advanceBattle(a, [{ type: 'weapon', slot: 0 }]);
    const fires = a.events.filter(e => e.type === 'weapon-fire' && e.slot === 0);
    expect(fires.length).toBeGreaterThan(1); // origin + bit copies
    expect(a.orbitBits.filter(b => b.entryId === 'duplicator').length).toBeGreaterThan(0);

    let b = createBattle({ ...config, weapons: [instance('railgun', { id: 1 }), null, null, null, null] });
    b = advanceBattle(b, [spawn(tough(1, 300, 0))]);
    b = advanceBattle(b, [{ type: 'weapon', slot: 0 }]);
    const hpA = a.enemies.find(e => e.id === 1)!.hp;
    const hpB = b.enemies.find(e => e.id === 1)!.hp;
    expect(compare(hpA, hpB)).toBeLessThan(0); // copies add damage
  });
  it('copies coordinate weapons at the same coordinate', () => {
    const weapons = [
      instance('vortex', { id: 1 }),
      linked('duplicator', { id: 2 }), null, null, null];
    let s = createBattle({ ...config, weapons });
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    s = advanceBattle(s, [{ type: 'select', point: { x: 200, y: 100 } }]);
    expect(s.vortexes.length).toBeGreaterThan(1);
    for (const vortex of s.vortexes) expect(vortex.position).toEqual({ x: 200, y: 100 });
  });
});

describe('aegis bit (K11)', () => {
  it('orbits with fixed initial phase and shoots base-shot bullets beyond tower range', () => {
    const weapons = [instance('aegis'), null, null, null, null];
    let s = createBattle({ ...config, element: 'fire', weapons });
    expect(s.orbitBits.length).toBe(26); // bits = floor(P/15) = floor(400/15)
    // Orbit radius = range x central orbit ratio 0.085 = 42.5; first bit at angle 0.
    expect(s.orbitBits[0]!.position.x).toBeCloseTo(42.5, 6);
    expect(s.orbitBits[0]!.position.y).toBeCloseTo(0, 6);
    // Enemy at 600 is outside tower range 500 but inside bit range 650.
    s = advanceBattle(s, [spawn(tough(1, 600, 0))]);
    s = stepMany(s, 5);
    expect(s.shots).toBeGreaterThan(0);
    expect(s.bullets.length + s.hits).toBeGreaterThan(0);
    for (const bullet of s.bullets) expect(bullet.element).toBe('fire'); // follows base element
  });
  it('never starts a link chain', () => {
    const weapons = [
      instance('aegis', { id: 1 }),
      instance('zanpa-linked', { id: 2, linkedSlot: 1 }), null, null, null];
    expect(linkWarnings(weapons)).toEqual([{ slot: 1, reason: 'passive-origin' }]);
    let s = createBattle({ ...config, weapons });
    s = advanceBattle(s, [spawn(tough(1, 120, 0))]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(s.events.some(e => e.type === 'weapon-warning' && e.reason === 'passive')).toBe(true);
    expect(s.events.some(e => e.type === 'weapon-fire')).toBe(false);
  });
});
