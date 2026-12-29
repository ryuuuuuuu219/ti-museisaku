import { describe, expect, it } from 'vitest';
import {
  advanceBattle, createBattle, type BattleConfig, type BattleState, type Command, type Enemy,
} from '../src/sim/battle';
import { normalEnemy, ZERO_LEVELS } from '../src/sim/catalog';
import { points } from '../src/sim/formulas';
import { magnitude } from '../src/sim/numeric';
import { createProfile, grantSettlement, profileEquipment } from '../src/sim/profile';
import { replayBattle } from '../src/sim/replay';
import {
  WEAPON_STAT_FIELDS, weaponStatPresetStats, type WeaponEntryId, type WeaponStatPreset,
} from '../src/sim/weapons';

/**
 * Superweapon test panel (2026-12-29, owner-approved minimal panel):
 * generate-and-equip, CD reset, link-always and base-shot-OFF toggles,
 * all as test-mode-only sim commands recorded in replay v20.
 */
const config: BattleConfig = { ...ZERO_LEVELS, mode: 'test', seed: 42, tier: 1, element: 'water' };
const tough = (id: number, x: number, y: number): Enemy => ({
  ...normalEnemy(id, 'cross', 1, 1, { x, y }), hp: magnitude(1, 50000), maxHp: magnitude(1, 50000), speed: 0,
});
const spawn = (enemy: Enemy): Command => ({ type: 'spawn-test', enemy });
const testEquip = (
  slot: number, entryId: WeaponEntryId, overrides: Partial<{
    element: 'water' | 'fire' | 'lightning'; tier: number; wave: number;
    preset: WeaponStatPreset; linkedSlot: number;
  }> = {},
): Command => ({
  type: 'test-equip-weapon', slot, entryId, element: 'fire', tier: 1, wave: 10,
  preset: 'central', linkedSlot: 1, ...overrides,
});
function stepMany(state: BattleState, ticks: number): BattleState {
  for (let i = 0; i < ticks; i++) state = advanceBattle(state, []);
  return state;
}

describe('random stat presets', () => {
  it('weak/central/strong set every field to its weak end, midpoint, strong end', () => {
    // CD is stronger at its 20s minimum; everything else at its maximum.
    expect(weaponStatPresetStats('railgun', 'weak', () => 0))
      .toEqual({ cooldown: 45, scale: 20, pierce: 0 });
    expect(weaponStatPresetStats('railgun', 'central', () => 0))
      .toEqual({ cooldown: 32.5, scale: 50, pierce: 4 });
    expect(weaponStatPresetStats('railgun', 'strong', () => 0))
      .toEqual({ cooldown: 20, scale: 80, pierce: 8 });
    expect(weaponStatPresetStats('missile-linked', 'weak', () => 0).linkProbability).toBe(0.3);
    expect(weaponStatPresetStats('missile-linked', 'strong', () => 0).linkProbability).toBe(1);
    for (const entryId of Object.keys(WEAPON_STAT_FIELDS) as WeaponEntryId[]) {
      for (const preset of ['weak', 'central', 'strong'] as const) {
        const stats = weaponStatPresetStats(entryId, preset, () => 0);
        for (const f of WEAPON_STAT_FIELDS[entryId]) {
          expect(stats[f.key]).toBeGreaterThanOrEqual(f.min);
          expect(stats[f.key]).toBeLessThanOrEqual(f.max);
        }
      }
    }
  });
  it('random rolls inside the ranges like a drop', () => {
    let seed = 7;
    const draw = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 100; i++) {
      const stats = weaponStatPresetStats('branch-cd', 'random', draw);
      for (const f of WEAPON_STAT_FIELDS['branch-cd']) {
        expect(stats[f.key]).toBeGreaterThanOrEqual(f.min);
        expect(stats[f.key]).toBeLessThanOrEqual(f.max);
        if (f.integer) expect(Number.isInteger(stats[f.key])).toBe(true);
      }
    }
  });
});

describe('test-equip-weapon', () => {
  it('equips the specified entry, element, P, stats and linked slot', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [testEquip(2, 'zanpa-linked', {
      element: 'lightning', tier: 6, wave: 50, preset: 'strong', linkedSlot: 1,
    })]);
    const instance = s.weaponSlots[2]!.instance!;
    expect(instance.entryId).toBe('zanpa-linked');
    expect(instance.element).toBe('lightning');
    expect(instance.points).toBe(points(6, 50));
    expect(instance.stats).toEqual(weaponStatPresetStats('zanpa-linked', 'strong', () => 0));
    expect(instance.linkedSlot).toBe(1);
    expect(instance.id).toBeLessThan(0); // never collides with profile ids
    expect(s.weaponSlots[2]!.cooldownRemaining).toBe(0);
    // Non-linked entries ignore the linked slot input.
    s = advanceBattle(s, [testEquip(0, 'railgun', { linkedSlot: 4 })]);
    expect(s.weaponSlots[0]!.instance!.linkedSlot).toBeNull();
    expect(s.weaponSlots[0]!.instance!.id).toBeLessThan(instance.id);
  });

  it('replaces the slot, clears aiming, and orbit bits follow aegis/duplicator', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [testEquip(0, 'vortex')]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(s.aimingSlot).toBe(0);
    s = advanceBattle(s, [testEquip(0, 'aegis', { tier: 6, wave: 100, preset: 'strong' })]);
    expect(s.aimingSlot).toBeNull();
    expect(s.weaponSlots[0]!.instance!.entryId).toBe('aegis');
    expect(s.orbitBits.length).toBeGreaterThan(0);
    expect(s.orbitBits.every(b => b.entryId === 'aegis' && b.slot === 0)).toBe(true);
    s = advanceBattle(s, [testEquip(0, 'railgun')]);
    expect(s.weaponSlots[0]!.instance!.entryId).toBe('railgun');
    expect(s.orbitBits).toEqual([]);
    s = advanceBattle(s, [testEquip(1, 'duplicator', { linkedSlot: 1 })]);
    expect(s.orbitBits.length).toBeGreaterThan(0);
    expect(s.orbitBits.every(b => b.entryId === 'duplicator' && b.slot === 1)).toBe(true);
  });

  it('keeps the one-per-kind rule and warns instead of equipping', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [testEquip(0, 'railgun')]);
    const nextId = s.nextTestWeaponId;
    s = advanceBattle(s, [testEquip(1, 'railgun')]);
    expect(s.weaponSlots[1]!.instance).toBeNull();
    expect(s.events.some(e => e.type === 'weapon-warning' && e.reason.startsWith('equip-rejected'))).toBe(true);
    expect(s.nextTestWeaponId).toBe(nextId); // rejected equip consumes no id
  });

  it('validates tier, wave, linked slot and preset in test mode', () => {
    const s = createBattle(config);
    expect(() => advanceBattle(s, [testEquip(0, 'railgun', { tier: 7 })])).toThrow();
    expect(() => advanceBattle(s, [testEquip(0, 'railgun', { wave: -1 })])).toThrow();
    expect(() => advanceBattle(s, [testEquip(0, 'railgun', { wave: 100_001 })])).toThrow();
    expect(() => advanceBattle(s, [testEquip(0, 'railgun', { wave: 1.5 })])).toThrow();
    expect(() => advanceBattle(s, [testEquip(0, 'zanpa-linked', { linkedSlot: 0 })])).toThrow();
    expect(() => advanceBattle(s, [testEquip(5, 'railgun')])).toThrow();
  });

  it('does not add the test instance to the profile inventory', () => {
    const profile = createProfile();
    let s = createBattle({ ...config, weapons: profileEquipment(profile) });
    s = advanceBattle(s, [testEquip(0, 'railgun', { tier: 6, wave: 500 })]);
    expect(s.weaponSlots[0]!.instance).not.toBeNull();
    s = advanceBattle(s, [{ type: 'withdraw' }]);
    expect(s.settlement).not.toBeNull();
    const granted = grantSettlement(profile, 'test-panel', s.settlement!);
    expect(granted.profile.inventory).toEqual([]);
    expect(profile.inventory).toEqual([]);
  });
});

describe('test panel commands in normal mode', () => {
  it('are all ignored, even with invalid payloads', () => {
    const normal: BattleConfig = { ...config, mode: 'normal' };
    let s = createBattle(normal);
    expect(s.testLinkAlways).toBe(false);
    expect(s.testBaseShotOff).toBe(false);
    s = advanceBattle(s, [
      testEquip(0, 'railgun', { tier: 99, wave: -5 }),
      { type: 'test-reset-cooldowns' },
      { type: 'test-link-always', enabled: true },
      { type: 'test-base-shot-off', enabled: true },
    ]);
    expect(s.weaponSlots.every(w => w.instance === null)).toBe(true);
    expect(s.testLinkAlways).toBe(false);
    expect(s.testBaseShotOff).toBe(false);
  });
});

describe('test-reset-cooldowns', () => {
  it('returns every slot CD to 0 so the weapon can fire again', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [testEquip(0, 'railgun'), spawn(tough(1, 300, 0))]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(s.weaponSlots[0]!.cooldownRemaining).toBeGreaterThan(0);
    s = advanceBattle(s, [{ type: 'test-reset-cooldowns' }]);
    expect(s.weaponSlots[0]!.cooldownRemaining).toBe(0);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    expect(s.events.some(e => e.type === 'weapon-fire' && e.slot === 0)).toBe(true);
  });
});

describe('test-link-always', () => {
  it('makes the linked weapon fire on every origin activation', () => {
    for (let seed = 0; seed < 20; seed++) {
      let s = createBattle({ ...config, seed });
      s = advanceBattle(s, [
        { type: 'test-link-always', enabled: true },
        testEquip(0, 'railgun'),
        testEquip(1, 'missile-linked', { linkedSlot: 1, preset: 'random' }),
        spawn(tough(1, 300, 0)),
      ]);
      expect(s.testLinkAlways).toBe(true);
      s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
      expect(s.events.some(e => e.type === 'weapon-fire' && e.slot === 1)).toBe(true);
      expect(s.missiles.length).toBeGreaterThan(0);
    }
  });

  it('includes the duplicator copy judgment (same triggerLinked path)', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [
      { type: 'test-link-always', enabled: true },
      testEquip(0, 'railgun'),
      testEquip(1, 'duplicator', { linkedSlot: 1 }),
      spawn(tough(1, 300, 0)),
    ]);
    s = advanceBattle(s, [{ type: 'weapon', slot: 0 }]);
    // Origin fire plus one copy per duplicator orbit bit.
    expect(s.events.filter(e => e.type === 'weapon-fire' && e.slot === 0).length)
      .toBeGreaterThan(1);
  });
});

describe('test-base-shot-off', () => {
  it('stops the base shot without a catch-up burst on re-enable', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [
      { type: 'test-base-shot-off', enabled: true }, spawn(tough(1, 300, 0)),
    ]);
    s = stepMany(s, 120);
    expect(s.shots).toBe(0);
    expect(s.bullets).toEqual([]);
    s = advanceBattle(s, [{ type: 'test-base-shot-off', enabled: false }]);
    s = stepMany(s, 30);
    expect(s.shots).toBeGreaterThanOrEqual(1);
    expect(s.shots).toBeLessThanOrEqual(2); // 3 shots/s, no burst
  });

  it('does not stop aegis bits', () => {
    let s = createBattle(config);
    s = advanceBattle(s, [
      { type: 'test-base-shot-off', enabled: true },
      // Strong preset: aegis range ratio 1.6, so bit range is 800.
      testEquip(0, 'aegis', { tier: 6, wave: 100, preset: 'strong' }),
      // Outside tower range 500, inside the aegis bit range.
      spawn(tough(1, 600, 0)),
    ]);
    s = stepMany(s, 30);
    expect(s.shots).toBeGreaterThan(0);
    expect(s.bullets.length + s.hits).toBeGreaterThan(0);
  });
});

describe('replay v20', () => {
  it('reproduces test panel commands (incl. random preset) and rejects v19', () => {
    const frames: { tick: number; commands: Command[] }[] = [
      { tick: 0, commands: [
        { type: 'test-link-always', enabled: true },
        { type: 'test-base-shot-off', enabled: true },
        testEquip(0, 'railgun'),
        testEquip(1, 'missile-linked', { linkedSlot: 1, preset: 'random' }),
        spawn(tough(1, 300, 0)),
      ] },
      { tick: 1, commands: [{ type: 'weapon', slot: 0 }] },
      { tick: 2, commands: [{ type: 'test-reset-cooldowns' }] },
      { tick: 3, commands: [{ type: 'weapon', slot: 0 }] },
    ];
    let active = createBattle(config);
    for (let tick = 0; tick < 30; tick++) {
      active = advanceBattle(active, frames.find(f => f.tick === tick)?.commands ?? []);
    }
    const replayed = replayBattle({ version: 20, config, frames, finalTick: 30 });
    expect(replayed).toEqual(active);
    expect(() => replayBattle({
      version: 19, config, frames, finalTick: 30,
    } as never)).toThrow(/Unsupported replay/);
  });
});
