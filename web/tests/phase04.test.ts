import { describe, expect, it } from 'vitest';
import { advanceBattle, createBattle, type BattleConfig, type BattleState, type Enemy } from '../src/sim/battle';
import { AU20_NODES, goldEnemy, normalEnemy, ZERO_LEVELS } from '../src/sim/catalog';
import { encodeMagnitude, magnitude } from '../src/sim/numeric';
import {
  battleConfigFromProfile, buyUpgrade, createProfile, equipWeapon, grantSettlement,
  profileEquipment, sellPrice, sellWeapon, type Profile,
} from '../src/sim/profile';
import { barrierResistancePercent } from '../src/sim/formulas';
import { NORMAL_ENEMY_KINDS, SPAWN_PRESETS } from '../src/sim/spawn';
import { UPGRADE_FIELDS } from '../src/sim/upgrades';
import { weaponStatPresetStats, type WeaponInstance } from '../src/sim/weapons';
import { parseProfile, SaveStore, serializeProfile, type StorageLike } from '../src/platform/save';

const config: BattleConfig = { ...ZERO_LEVELS, mode: 'test', seed: 42, tier: 1, element: 'water' };
const scalar = (n: { m: number; e: number }) => n.m * 10 ** n.e;
const spawn = (enemy: Enemy) => ({ type: 'spawn-test' as const, enemy });
function stepMany(state: BattleState, ticks: number): BattleState {
  for (let i = 0; i < ticks; i++) state = advanceBattle(state, []);
  return state;
}
const weapon = (overrides: Partial<WeaponInstance> = {}): WeaponInstance => ({
  id: 1, entryId: 'railgun', element: 'fire', points: 100,
  stats: weaponStatPresetStats(overrides.entryId ?? 'railgun', 'central', () => 0),
  linkedSlot: null, decoration: null, ...overrides,
});
const richProfile = (): Profile => ({
  ...createProfile(),
  currency: magnitude(100000),
  inventory: [weapon(), weapon({ id: 2, entryId: 'missile', points: 10 })],
  nextInstanceId: 3,
});

class FakeStorage implements StorageLike {
  readonly map = new Map<string, string>();
  failWrites = false;
  getItem(key: string): string | null { return this.map.get(key) ?? null; }
  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('quota exceeded');
    this.map.set(key, value);
  }
  removeItem(key: string): void { this.map.delete(key); }
}

describe('persistent upgrades and sale (K09)', () => {
  it('registers tower 3 + base shot 8 items (12 fields) + coefficient + 9x2 reaction fields', () => {
    expect(UPGRADE_FIELDS.filter(f => f.group === 'タワー')).toHaveLength(3);
    expect(UPGRADE_FIELDS.filter(f => f.group === 'ベースショット')).toHaveLength(12);
    expect(UPGRADE_FIELDS.filter(f => f.group === '属性')).toHaveLength(19);
    const quench = UPGRADE_FIELDS.filter(f => f.id.startsWith('reaction.fire>water'));
    expect(quench).toHaveLength(2);
    expect(quench.every(f => f.disabledReason !== null)).toBe(true);
  });

  it('buys with the common cost and reflects levels in the next run config', () => {
    let profile = richProfile();
    const bought = buyUpgrade(profile, 'damageLevel');
    expect(bought.ok).toBe(true);
    profile = bought.profile;
    expect(profile.levels.damageLevel).toBe(1);
    expect(scalar(profile.currency)).toBeCloseTo(100000 - 100); // cost 100*10^(0/100)
    profile = buyUpgrade(profile, 'reactionCoefficientLevel').profile;
    profile = buyUpgrade(profile, 'reaction.water>fire.a').profile;
    const cfg = battleConfigFromProfile(profile, { mode: 'normal', seed: 1, tier: 1, element: 'fire' });
    expect(cfg.damageLevel).toBe(1);
    expect(cfg.reactionCoefficientLevel).toBe(1);
    expect(cfg.reactionLevels?.['water>fire']).toEqual([1, 0]);
    const battle = createBattle(cfg);
    expect(battle.config.damageLevel).toBe(1);
  });

  it('refuses quench multiplier, insufficient funds and capped fields', () => {
    const profile = richProfile();
    const quench = buyUpgrade(profile, 'reaction.fire>water.a');
    expect(quench.ok).toBe(false);
    expect(quench.reason).toContain('急冷破砕');
    expect(quench.profile.levels['reaction.fire>water.a']).toBe(0);
    const poor = { ...createProfile(), currency: magnitude(99) };
    expect(buyUpgrade(poor, 'healthLevel').ok).toBe(false);
    const capped = { ...richProfile(), levels: { ...richProfile().levels, chanceA: 500 } };
    expect(buyUpgrade(capped, 'chanceA').ok).toBe(false);
  });

  it('sells at 1*2^(P/10)*sell multiplier, separate from kill rewards', () => {
    const profile = richProfile();
    // P=100 -> 2^10 = 1024, initial sell multiplier reading = 1.
    expect(scalar(sellPrice(profile.inventory[0]!, profile.sellMultiplier))).toBeCloseTo(1024);
    const sold = sellWeapon(profile, 1);
    expect(sold.ok).toBe(true);
    expect(scalar(sold.profile.currency)).toBeCloseTo(101024);
    expect(sold.profile.inventory.map(w => w.id)).toEqual([2]);
    const equipped = equipWeapon(profile, 2, 0).profile;
    expect(profileEquipment(equipped)[0]?.id).toBe(2);
    expect(sellWeapon(equipped, 2).ok).toBe(false); // equipped: unequip first (reading)
  });
});

describe('save, backup recovery and double-grant prevention (K09/N15/N61)', () => {
  it('round-trips currency, weapons, equipment and levels exactly', () => {
    const storage = new FakeStorage();
    const store = new SaveStore(storage);
    let profile = equipWeapon(richProfile(), 1, 2).profile;
    profile = buyUpgrade(profile, 'healthLevel').profile;
    profile = { ...profile, currency: magnitude(1.23456789012345, 40) };
    expect(store.save(profile).ok).toBe(true);
    const loaded = store.load();
    expect(loaded.status).toBe('loaded');
    expect(encodeMagnitude(loaded.profile!.currency)).toEqual(encodeMagnitude(profile.currency));
    expect(loaded.profile!.inventory).toEqual(profile.inventory);
    expect(loaded.profile!.equipment).toEqual(profile.equipment);
    expect(loaded.profile!.levels).toEqual(profile.levels);
    // Export/import uses the same form.
    expect(parseProfile(store.exportText(profile)).levels).toEqual(profile.levels);
    expect(() => store.importText('{"format":"nope"}')).toThrow();
  });

  it('recovers from the last good backup and never grants a settlement twice', () => {
    const storage = new FakeStorage();
    const store = new SaveStore(storage);
    const settlement = {
      transactionId: 'run-1-1-10', reason: 'withdrawn' as const, reachedWave: 3,
      rewardMultiplier: magnitude(2), currency: magnitude(500), weapon: weapon({ id: 99 }),
    };
    let profile = richProfile();
    expect(store.save(profile).ok).toBe(true);
    const granted = grantSettlement(profile, '1:run-1-1-10', settlement);
    expect(granted.granted).toBe(true);
    profile = granted.profile;
    expect(store.save(profile).ok).toBe(true); // backup now holds pre-grant profile
    expect(scalar(profile.currency)).toBeCloseTo(100500);
    expect(profile.inventory).toHaveLength(3);
    // Corrupt main: recovery restores the backup (pre-grant), and the same
    // transaction can be granted once against the recovered profile.
    const mainKey = [...storage.map.keys()].find(k => !k.endsWith('.backup'))!;
    storage.map.set(mainKey, '{"broken":true}');
    const recovered = store.load();
    expect(recovered.status).toBe('recovered');
    expect(scalar(recovered.profile!.currency)).toBeCloseTo(100000);
    const regranted = grantSettlement(recovered.profile!, '1:run-1-1-10', settlement);
    expect(regranted.granted).toBe(true);
    const again = grantSettlement(regranted.profile, '1:run-1-1-10', settlement);
    expect(again.granted).toBe(false);
    expect(scalar(again.profile.currency)).toBeCloseTo(100500);
    expect(again.profile.inventory).toHaveLength(3);
  });

  it('grants currency without a weapon when drop conditions were unmet', () => {
    const profile = richProfile();
    const settlement = {
      transactionId: 'run-1-1-20', reason: 'withdrawn' as const, reachedWave: 9,
      rewardMultiplier: magnitude(5), currency: magnitude(700), weapon: null,
    };
    const granted = grantSettlement(profile, '1:run-1-1-20', settlement);
    expect(granted.granted).toBe(true);
    expect(scalar(granted.profile.currency)).toBeCloseTo(100700);
    expect(granted.profile.inventory).toHaveLength(profile.inventory.length);
    expect(granted.profile.nextInstanceId).toBe(profile.nextInstanceId);
    const again = grantSettlement(granted.profile, '1:run-1-1-20', settlement);
    expect(again.granted).toBe(false);
    expect(scalar(again.profile.currency)).toBeCloseTo(100700);
  });

  it('reports corrupt when both slots are broken instead of silently resetting', () => {
    const storage = new FakeStorage();
    storage.map.set('reaction-td.save.v1', 'garbage');
    storage.map.set('reaction-td.save.v1.backup', 'also garbage');
    const loaded = new SaveStore(storage).load();
    expect(loaded.status).toBe('corrupt');
    expect(loaded.profile).toBeNull();
    const fresh = new SaveStore(new FakeStorage()).load();
    expect(fresh.status).toBe('new');
    expect(fresh.profile!.currency.m).toBe(0);
  });

  it('initializes a pre-v3 save instead of migrating it (branch/zanpa revision)', () => {
    const storage = new FakeStorage();
    const oldSave = JSON.stringify({
      format: 'reaction-td-save', version: 2, checksum: 'whatever',
      profile: { version: 1, inventory: [{ id: 1, entryId: 'branch-cd',
        stats: { cooldown: 20, reachRadius: 120, splitAngleDegrees: 90, generations: 3, branches: 4 } }] },
    });
    storage.map.set('reaction-td.save.v1', oldSave);
    storage.map.set('reaction-td.save.v1.backup', oldSave);
    const loaded = new SaveStore(storage).load();
    expect(loaded.status).toBe('new');
    expect(loaded.profile!.inventory).toEqual([]);
    expect(loaded.message).toContain('初期化');
    // A v3 save still round-trips, and importing a v2 export is rejected.
    expect(() => parseProfile(oldSave)).toThrow(/unsupported save version/);
  });

  it('keeps a failed save retryable without losing the profile', () => {
    const storage = new FakeStorage();
    const store = new SaveStore(storage);
    const profile = richProfile();
    storage.failWrites = true;
    expect(store.save(profile).ok).toBe(false);
    storage.failWrites = false;
    expect(store.save(profile).ok).toBe(true);
    expect(store.load().profile!.inventory).toHaveLength(2);
    // Tampering is detected by checksum.
    const text = serializeProfile(profile).replace('"points": 100', '"points": 999');
    expect(() => parseProfile(text)).toThrow(/checksum/);
  });
});

describe('special enemies and Au20 (K10)', () => {
  it('generates all 10 normal kinds; presets cover the 9 wave kinds', () => {
    const kinds = new Set<string>(NORMAL_ENEMY_KINDS.map(kind =>
      normalEnemy(1, kind, 1, 1, { x: 900, y: 0 }).kind!));
    kinds.add(goldEnemy(2, 1, 1, { x: 450, y: 0 }).kind!);
    expect(kinds.size).toBe(10);
    const presetKinds = new Set(SPAWN_PRESETS.flatMap(p => Object.keys(p.weights)));
    expect(presetKinds).toEqual(new Set(NORMAL_ENEMY_KINDS));
    expect(SPAWN_PRESETS).toHaveLength(13);
  });

  it('tesseract barrier mitigates the finishing hit, then body takes full damage', () => {
    const enemy = { ...normalEnemy(1, 'tesseract', 1, 1, { x: 300, y: 0 }),
      hp: magnitude(10000), maxHp: magnitude(10000), speed: 0, barrierRadius: 20.1 };
    let state = advanceBattle(createBattle(config), [spawn(enemy)]);
    // Shrink rate (2026-12-26): 200/10^(1+(t-1)/5) % — T1 20%, T6 2%.
    expect(barrierResistancePercent(1)).toBeCloseTo(20);
    expect(barrierResistancePercent(6)).toBeCloseTo(2);
    // First hit: barrier 20.1 * (1 - 20%) <= 20; that hit is still
    // mitigated to x0.1 (2026-12-28, replacing full absorption).
    for (let i = 0; i < 600 && state.hits < 1; i++) state = advanceBattle(state, []);
    expect(state.hits).toBeGreaterThanOrEqual(1);
    const afterFirst = state.enemies.find(e => e.id === 1)!;
    expect(afterFirst.barrierRadius!).toBeLessThanOrEqual(20);
    expect(scalar(afterFirst.hp)).toBeCloseTo(9999.9, 9);
    // The next hit is unmitigated base damage 1.
    for (let i = 0; i < 600 && state.hits < 2; i++) state = advanceBattle(state, []);
    expect(state.hits).toBeGreaterThanOrEqual(2);
    expect(scalar(state.enemies.find(e => e.id === 1)!.hp)).toBeCloseTo(9998.9, 9);
  });

  it('adapter adapts to the last hit element at x0.2 without retroactive application', () => {
    const enemy = { ...normalEnemy(1, 'adapter', 1, 1, { x: 300, y: 0 }), speed: 0, hp: magnitude(1, 50), maxHp: magnitude(1, 50) };
    let state = advanceBattle(createBattle(config), [spawn(enemy)]);
    state = stepMany(state, 300);
    expect(state.enemies.find(e => e.id === 1)!.adaptedTo).toBe('water');
  });

  it('Au20 has 20 shared cores, HP x10, damage x0, flees at -120 U/s', () => {
    expect(AU20_NODES).toHaveLength(20);
    const gold = goldEnemy(1, 1, 1, { x: 450, y: 0 });
    const shape = normalEnemy(2, 'cross', 1, 1, { x: 900, y: 0 });
    expect(scalar(gold.maxHp!) / scalar(shape.maxHp!)).toBeCloseTo(10);
    expect(gold.damage.m).toBe(0);
    expect(gold.speed).toBeCloseTo(-120 * 1.101);
    expect(gold.au20Nodes).toHaveLength(20);
  });

  it('replaces a determined spawn with Au20 at the inner radius (U10)', () => {
    // S01 rate caps at 2%; search seeds deterministically for a replacement.
    let found: Enemy | undefined;
    for (let seed = 1; seed <= 4000 && !found; seed++) {
      const cfg: BattleConfig = { ...ZERO_LEVELS, mode: 'normal', seed, tier: 1, element: 'fire', enchantA: 5000, enchantB: 1000 };
      let state = createBattle(cfg);
      state = stepMany(state, 30);
      found = state.enemies.find(e => e.kind === 'gold');
    }
    expect(found).toBeDefined();
    expect(found!.au20Nodes).toHaveLength(20);
  });

  it('Au20 escape completes only after every node circle leaves the 3R display area', () => {
    const gold = { ...goldEnemy(1, 1, 1, { x: 600, y: 0 }), hp: magnitude(1, 50), maxHp: magnitude(1, 50) };
    let state = advanceBattle(createBattle(config), [spawn(gold)]);
    // Square-root display (2026-12-28): the display radius is 3R = 1500, so Au20
    // is still present well past the old 1.25R = 625 boundary.
    for (let i = 0; i < 300; i++) state = advanceBattle(state, []);
    expect(state.enemies.find(e => e.id === 1)!.position.x).toBeGreaterThan(625);
    expect(state.enemies.some(e => e.id === 1)).toBe(true);
    let escapedAt = -1;
    for (let i = 0; i < 900; i++) {
      state = advanceBattle(state, []);
      if (state.events.some(e => e.type === 'enemy-escape')) { escapedAt = i; break; }
      // Still present while any node circle remains inside the display area.
      expect(state.enemies.some(e => e.id === 1)).toBe(true);
    }
    expect(escapedAt).toBeGreaterThan(0);
    expect(state.enemies.some(e => e.id === 1)).toBe(false);
    expect(state.kills).toBe(0);
    expect(state.currency.m).toBe(0);
    expect(state.contacts).toBe(0);
  });

  it('Au20 kill pays reward 200 at the current multiplier with +0 increment', () => {
    const shape = { ...normalEnemy(1, 'cross', 1, 1, { x: 200, y: 0 }), speed: 0, hp: magnitude(0.001), maxHp: magnitude(0.001) };
    const gold = { ...goldEnemy(2, 1, 1, { x: 300, y: 0 }), speed: 0, hp: magnitude(0.001), maxHp: magnitude(0.001) };
    let state = advanceBattle(createBattle(config), [spawn(shape), spawn(gold)]);
    state = stepMany(state, 600);
    expect(state.kills).toBe(2);
    // Shape: increment 0.01*10 = 0.1, pays 1*0.1. Au20: +0, pays 200*0.1 = 20.
    expect(scalar(state.rewardMultiplier)).toBeCloseTo(0.1);
    expect(scalar(state.currency)).toBeCloseTo(20.1);
  });

  it('attribute enchantment grants 25-75% initial capacity without HP change', () => {
    let found: Enemy | undefined;
    for (let seed = 1; seed <= 4000 && !found; seed++) {
      const cfg: BattleConfig = { ...ZERO_LEVELS, mode: 'normal', seed, tier: 1, element: 'fire', enchantA: 5000, enchantB: 1000 };
      let state = createBattle(cfg);
      state = stepMany(state, 30);
      found = state.enemies.find(e => e.kind !== 'gold' && e.capacity
        && (e.capacity.water.m > 0 || e.capacity.fire.m > 0 || e.capacity.lightning.m > 0));
    }
    expect(found).toBeDefined();
    const capacity = found!.capacity!;
    const total = scalar(capacity.water) + scalar(capacity.fire) + scalar(capacity.lightning);
    const ratio = total / scalar(found!.maxHp!);
    expect(ratio).toBeGreaterThanOrEqual(0.25);
    expect(ratio).toBeLessThanOrEqual(0.75);
    const plain = normalEnemy(9, found!.kind as never, 1, 1, { x: 0, y: 0 });
    expect(encodeMagnitude(found!.maxHp!)).toEqual(encodeMagnitude(plain.maxHp!));
  });
});
