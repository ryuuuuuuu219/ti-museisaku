import { describe, expect, it } from 'vitest';
import { advanceBattle, createBattle, type BattleConfig, type BattleState, type Enemy } from '../src/sim/battle';
import { normalEnemy, ZERO_LEVELS } from '../src/sim/catalog';
import { glyphs } from '../src/sim/definitions';
import { enemyBase, interferenceMultiplier, reactionDamageReference } from '../src/sim/formulas';
import { graphDefinition, type GraphKind } from '../src/sim/graph';
import { encodeMagnitude, formatMagnitude, magnitude, ZERO } from '../src/sim/numeric';
import { battleConfigFromProfile, buyUpgrade, createProfile, type Profile } from '../src/sim/profile';
import { replayBattle } from '../src/sim/replay';
import { effectiveTimeScale, qolTimeMultiplier } from '../src/sim/time-control';
import { UPGRADE_FIELDS, validateLevels } from '../src/sim/upgrades';
import { parseProfile, serializeProfile } from '../src/platform/save';
import {
  capacityBarFractions, hoverSideForRatio, NODE_MAIN_FONT_PX, ROLE_ABBR, ROLE_ABBR_SCALE,
} from '../src/render/battle';

const scalar = (n: { m: number; e: number }) => n.m * 10 ** n.e;
const baseConfig: BattleConfig = { ...ZERO_LEVELS, mode: 'test', seed: 42, tier: 1, element: 'water' };
function stepMany(state: BattleState, ticks: number): BattleState {
  for (let i = 0; i < ticks; i++) state = advanceBattle(state, []);
  return state;
}
const richProfile = (): Profile => ({ ...createProfile(), currency: magnitude(100000) });

describe('enemy interference and QoL upgrades (K17)', () => {
  it('registers interference 4 items (6 fields, S01 shared) and QoL time a/b', () => {
    expect(UPGRADE_FIELDS.filter(f => f.group === '敵ステータス干渉')).toHaveLength(6);
    expect(UPGRADE_FIELDS.filter(f => f.group === 'QoL')).toHaveLength(2);
    // Every stored level field is purchasable now; old saves missing the
    // new fields load with 0.
    const levels = validateLevels({ enchantA: 3 });
    expect(levels.enchantA).toBe(3);
    expect(levels.interferenceHpA).toBe(0);
    expect(levels.timeA).toBe(0);
  });

  it('buys interference/QoL levels with the common cost and reflects them in config and save', () => {
    let profile = richProfile();
    for (const id of ['interferenceHpA', 'interferenceCapacityB', 'enchantA', 'timeA', 'timeB']) {
      const result = buyUpgrade(profile, id);
      expect(result.ok, id).toBe(true);
      profile = result.profile;
    }
    expect(scalar(profile.currency)).toBeCloseTo(100000 - 500);
    const cfg = battleConfigFromProfile(profile, { mode: 'normal', seed: 1, tier: 1, element: 'fire' });
    expect(cfg.interferenceHpA).toBe(1);
    expect(cfg.interferenceCapacityB).toBe(1);
    expect(cfg.enchantA).toBe(1);
    expect(cfg.timeA).toBe(1);
    expect(cfg.timeB).toBe(1);
    expect(parseProfile(serializeProfile(profile)).levels).toEqual(profile.levels);
  });

  it('keeps purchase refusal reasons: quench, insufficient funds', () => {
    expect(buyUpgrade(richProfile(), 'reaction.fire>water.b').reason).toContain('急冷破砕');
    const poor = { ...createProfile(), currency: magnitude(99) };
    expect(buyUpgrade(poor, 'interferenceHpA').ok).toBe(false);
    expect(buyUpgrade(poor, 'timeA').reason).toContain('通貨');
  });

  it('uses the existing interference formula; ^(2/3) candidate and W4000 penalty stay unadopted', () => {
    // -0.01 * 100^(1+0) % = -1% (not the ^(2/3) candidate's -0.215%).
    expect(interferenceMultiplier(100, 0)).toBeCloseTo(0.99);
    expect(interferenceMultiplier(100, 100)).toBeCloseTo(1 - 0.0001 * 100 ** 1.1);
    expect(interferenceMultiplier(100000, 100000)).toBeCloseTo(0.001); // -99.9% cap
    // No W4000 penalty: base keeps growing by 10^(wave/50).
    expect(scalar(enemyBase(1, 4050)) / scalar(enemyBase(1, 4000))).toBeCloseTo(10);
  });

  it('applies HP and capacity correction at wave spawn', () => {
    const cfg: BattleConfig = {
      ...ZERO_LEVELS, mode: 'normal', seed: 7, tier: 1, element: 'fire',
      interferenceHpA: 100, interferenceCapacityA: 100,
    };
    let state = createBattle(cfg);
    state = stepMany(state, 60);
    const enemy = state.enemies.find(e => e.kind !== 'gold')!;
    expect(enemy).toBeDefined();
    const plain = normalEnemy(99, enemy.kind as never, 1, state.wave, { x: 0, y: 0 });
    expect(scalar(enemy.maxHp!) / scalar(plain.maxHp!)).toBeCloseTo(0.99);
    expect(scalar(enemy.capacityLimit!) / scalar(enemy.maxHp!)).toBeCloseTo(0.99);
  });

  it('applies interference to graph bosses as a whole', () => {
    const cfg: BattleConfig = {
      ...baseConfig, interferenceHpA: 100, interferenceCapacityA: 100,
    };
    const plain = advanceBattle(createBattle(baseConfig),
      [{ type: 'spawn-graph', kind: 'methyl-orange', angle: 0.8, distance: 600 }]);
    const corrected = advanceBattle(createBattle(cfg),
      [{ type: 'spawn-graph', kind: 'methyl-orange', angle: 0.8, distance: 600 }]);
    expect(scalar(corrected.bosses[0]!.totalHp) / scalar(plain.bosses[0]!.totalHp)).toBeCloseTo(0.99);
    const node = corrected.enemies.find(e => e.graphId !== undefined)!;
    expect(scalar(node.capacityLimit!) / scalar(node.maxHp!)).toBeCloseTo(0.99);
  });

  it('capacity correction lowers the reaction threshold; damage bases on wave reference R', () => {
    const source: Enemy = {
      id: 1, kind: 'cross', position: { x: 200, y: 0 }, glyph: '×', speed: 0,
      hp: magnitude(1000), maxHp: magnitude(1000), damage: magnitude(1),
      baseShotMultiplier: 1, spawnClass: 1, rewardCategory: 'shape',
      capacity: { water: magnitude(49.5), fire: ZERO, lightning: ZERO },
      capacityLimit: magnitude(50),
    };
    const neighbor: Enemy = {
      ...source, id: 2, position: { x: 250, y: 0 },
      hp: magnitude(500), maxHp: magnitude(500), capacityLimit: magnitude(1, 50),
    };
    const state = advanceBattle(createBattle({ ...baseConfig, speedLevel: 1000 }), [
      { type: 'spawn-test', enemy: source }, { type: 'spawn-test', enemy: neighbor },
    ]);
    // One water hit (accumulation 1) fills the lowered limit 50 and fires
    // (the AoE re-accumulation stays below 50, so it fires exactly once).
    // Since 2026-12-26 single-water AoE is R/5*m (wave enemy base HP),
    // not maxHp/5*m, so the neighbor survives with only that much loss
    // despite the source max HP of 1000.
    expect(state.reactions).toBe(1);
    const reference = scalar(reactionDamageReference(1, 1));
    const after = state.enemies.find(e => e.id === 2)!;
    expect(scalar(after.hp)).toBeCloseTo(500 - reference / 5 * 101, 6);
  });

  it('initial enchant accumulation is 25-75% of the corrected capacity limit', () => {
    let found: Enemy | undefined;
    for (let seed = 1; seed <= 4000 && !found; seed++) {
      const cfg: BattleConfig = {
        ...ZERO_LEVELS, mode: 'normal', seed, tier: 1, element: 'fire',
        enchantA: 5000, enchantB: 1000, interferenceCapacityA: 100,
      };
      const state = stepMany(createBattle(cfg), 30);
      found = state.enemies.find(e => e.kind !== 'gold' && e.capacity
        && (e.capacity.water.m > 0 || e.capacity.fire.m > 0 || e.capacity.lightning.m > 0));
    }
    expect(found).toBeDefined();
    const capacity = found!.capacity!;
    const total = scalar(capacity.water) + scalar(capacity.fire) + scalar(capacity.lightning);
    const ratio = total / scalar(found!.capacityLimit!);
    expect(ratio).toBeGreaterThanOrEqual(0.25);
    expect(ratio).toBeLessThanOrEqual(0.75);
  });
});

describe('time control (K17 / S02 / U08)', () => {
  it('pause is 0, normal is unify alone, fast multiplies QoL by unify', () => {
    expect(qolTimeMultiplier(0, 0)).toBe(1);
    expect(qolTimeMultiplier(100, 100)).toBeCloseTo(1.1);
    expect(qolTimeMultiplier(1000, 1000)).toBe(10); // cap
    expect(effectiveTimeScale('pause', 10, 2)).toBe(0);
    expect(effectiveTimeScale('normal', 10, 2)).toBe(2);
    expect(effectiveTimeScale('fast', 10, 2)).toBe(20);
    expect(effectiveTimeScale('fast', 1.1, 1)).toBeCloseTo(1.1);
  });

  it('time levels do not change the tick sequence; replay v11 reproduces it', () => {
    const cfg: BattleConfig = {
      ...ZERO_LEVELS, mode: 'normal', seed: 11, tier: 1, element: 'fire',
      timeA: 1000, timeB: 1000,
    };
    const direct = stepMany(createBattle(cfg), 240);
    const replayed = replayBattle({
      version: 11, config: cfg,
      frames: [{ tick: 10, commands: [{ type: 'element', element: 'water' }] }],
      finalTick: 240,
    });
    const withCommand = (() => {
      let state = createBattle(cfg);
      for (let tick = 0; tick < 240; tick++) {
        state = advanceBattle(state, tick === 10 ? [{ type: 'element', element: 'water' }] : []);
      }
      return state;
    })();
    expect(replayed.tick).toBe(240);
    expect(replayed.enemies).toEqual(withCommand.enemies);
    expect(replayed.hp).toEqual(withCommand.hp);
    expect(direct.tick).toBe(240);
    expect(() => replayBattle({ version: 10 as never, config: cfg, frames: [], finalTick: 0 })).toThrow();
  });
});

describe('formal UI data checks (K18)', () => {
  it('catalog glyphs and graph node symbols are present and distinct where required', () => {
    const values = Object.values(glyphs);
    expect(values.every(g => g.length > 0)).toBe(true);
    expect(new Set(values).size).toBe(values.length);
    const kinds: GraphKind[] = [
      'methyl-orange', 'heme', 'polyethylene', 'rna',
      'fullerene-c60', 'fullerene-c59n', 'fullerene-c59n2',
      'fullerene-c70', 'fullerene-c69n', 'fullerene-c69n2', 'dna', 'unknown',
    ];
    for (const kind of kinds) {
      const definition = graphDefinition(kind);
      expect(definition.nodes.length, kind).toBeGreaterThan(0);
      expect(definition.nodes.every(n => n.symbol.length > 0), kind).toBe(true);
    }
    expect(ROLE_ABBR).toEqual({ core: 'Core', turret: 'Tret', canister: 'Cnst', actuator: 'Actr' });
    expect(ROLE_ABBR_SCALE).toBe(0.6);
    expect(NODE_MAIN_FONT_PX).toBe(16); // provisional value, not fixed (N52)
  });

  it('hover panel keeps its side inside the central 45-55% band', () => {
    expect(hoverSideForRatio(0.44, 'left')).toBe('right');
    expect(hoverSideForRatio(0.45, 'left')).toBe('left');
    expect(hoverSideForRatio(0.5, 'right')).toBe('right');
    expect(hoverSideForRatio(0.55, 'right')).toBe('right');
    expect(hoverSideForRatio(0.56, 'right')).toBe('left');
  });

  it('capacity bar fractions follow fixed water/fire/lightning order against the limit', () => {
    const fractions = capacityBarFractions(
      { water: magnitude(25), fire: magnitude(50), lightning: magnitude(10) },
      magnitude(100),
    );
    expect(fractions[0]).toBeCloseTo(0.25);
    expect(fractions[1]).toBeCloseTo(0.5);
    expect(fractions[2]).toBeCloseTo(0.1);
  });

  it('display rounding never contaminates saved magnitudes or levels', () => {
    const profile: Profile = {
      ...richProfile(),
      currency: magnitude(1.23456789012345, 40),
      levels: { ...richProfile().levels, interferenceHpA: 7, timeB: 9 },
    };
    expect(formatMagnitude(profile.currency)).toBe('012.346×10^39');
    const restored = parseProfile(serializeProfile(profile));
    expect(encodeMagnitude(restored.currency)).toEqual(encodeMagnitude(profile.currency));
    expect(restored.levels.interferenceHpA).toBe(7);
    expect(restored.levels.timeB).toBe(9);
  });
});
