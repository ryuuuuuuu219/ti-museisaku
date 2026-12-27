import type { BattleConfig, Settlement } from './battle';
import type { Element } from './input';
import { add, magnitude, multiply, power10, purchase, ZERO, type Magnitude } from './numeric';
import { upgradeCost } from './formulas';
import { SLOT_COUNT, validateEquipment, type WeaponInstance } from './weapons';
import {
  combatLevelsFrom, defaultLevels, reactionLevelsFrom, upgradeField, type LevelMap,
} from './upgrades';

/**
 * Persistent profile (phase04 / K09): currency, weapon instances, 5-slot
 * equipment (instance ids), upgrade levels. Pure data + pure transitions;
 * storage itself lives in platform/save.ts.
 *
 * Provisional readings kept in one place (reported for confirmation):
 * - Starting currency 0 and no initial weapon (undecided in memo).
 * - Sell multiplier: the reward multiplier at the most recent settlement is
 *   retained; before any settlement (or a zero-multiplier settlement) it is
 *   read as 1, so a weapon never sells for exactly 0 by default.
 * - An equipped weapon cannot be sold until unequipped.
 */
export const PROVISIONAL_PROFILE_READINGS = Object.freeze({
  startingCurrency: 0,
  initialWeapon: null,
  sellMultiplierRetention: 'last-settlement-reward-multiplier-initial-1',
  equippedWeaponSellable: false,
});

export interface Profile {
  readonly version: 1;
  readonly currency: Magnitude;
  readonly sellMultiplier: Magnitude;
  readonly inventory: readonly WeaponInstance[];
  /** Equipped instance ids per slot (null = empty); ids reference inventory. */
  readonly equipment: readonly (number | null)[];
  readonly levels: LevelMap;
  readonly nextInstanceId: number;
  readonly nextRunSerial: number;
  /** Transaction keys already granted; guards against double grants. */
  readonly settledTransactions: readonly string[];
}

export function createProfile(): Profile {
  return Object.freeze({
    version: 1,
    currency: ZERO,
    sellMultiplier: magnitude(1),
    inventory: [],
    equipment: Array.from({ length: SLOT_COUNT }, () => null),
    levels: defaultLevels(),
    nextInstanceId: 1,
    nextRunSerial: 1,
    settledTransactions: [],
  });
}

export function profileEquipment(profile: Profile): readonly (WeaponInstance | null)[] {
  return profile.equipment.map(id => profile.inventory.find(w => w.id === id) ?? null);
}

export interface ProfileResult {
  readonly profile: Profile;
  readonly ok: boolean;
  readonly reason: string;
}

const fail = (profile: Profile, reason: string): ProfileResult => ({ profile, ok: false, reason });
const succeed = (profile: Profile): ProfileResult => ({ profile: Object.freeze(profile), ok: true, reason: '' });

/** Buy one level. Cost and balance check are the common path for every field. */
export function buyUpgrade(profile: Profile, fieldId: string): ProfileResult {
  const field = upgradeField(fieldId);
  if (!field) return fail(profile, `unknown upgrade ${fieldId}`);
  if (field.disabledReason) return fail(profile, field.disabledReason);
  const current = profile.levels[fieldId] ?? 0;
  if (field.cap !== null && current >= field.cap) return fail(profile, `${field.name} は上限レベルです`);
  const result = purchase(profile.currency, upgradeCost(current));
  if (!result.purchased) return fail(profile, '通貨が不足しています');
  return succeed({
    ...profile,
    currency: result.balance,
    levels: { ...profile.levels, [fieldId]: current + 1 },
  });
}

/** Sell price = 1 * 2^(P/10) * sell multiplier (U09; separate from kill rewards). */
export function sellPrice(instance: WeaponInstance, sellMultiplier: Magnitude): Magnitude {
  return multiply(power10((instance.points / 10) * Math.log10(2)), sellMultiplier);
}

export function sellWeapon(profile: Profile, instanceId: number): ProfileResult {
  const instance = profile.inventory.find(w => w.id === instanceId);
  if (!instance) return fail(profile, '所持していない超兵器です');
  if (profile.equipment.includes(instanceId)) return fail(profile, '装備中の超兵器は売却できません。先に外してください');
  return succeed({
    ...profile,
    currency: add(profile.currency, sellPrice(instance, profile.sellMultiplier)),
    inventory: profile.inventory.filter(w => w.id !== instanceId),
  });
}

export function equipWeapon(profile: Profile, instanceId: number, slot: number): ProfileResult {
  if (!Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) return fail(profile, 'invalid slot');
  if (!profile.inventory.some(w => w.id === instanceId)) return fail(profile, '所持していない超兵器です');
  const equipment = profile.equipment.map((id, i) => (i === slot ? instanceId : id === instanceId ? null : id));
  const errors = validateEquipment(equipment.map(id => profile.inventory.find(w => w.id === id) ?? null));
  if (errors.length) return fail(profile, errors.join('; '));
  return succeed({ ...profile, equipment });
}

export function unequipWeapon(profile: Profile, slot: number): ProfileResult {
  if (!Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) return fail(profile, 'invalid slot');
  return succeed({ ...profile, equipment: profile.equipment.map((id, i) => (i === slot ? null : id)) });
}

/**
 * Grant a run settlement exactly once per transaction key. The caller keeps
 * the settlement pending until the resulting profile is saved; retrying the
 * save never re-grants, and a restored profile that already contains the key
 * refuses a second grant (N15 double-grant prevention).
 */
export function grantSettlement(
  profile: Profile,
  transactionKey: string,
  settlement: Settlement,
): ProfileResult & { readonly granted: boolean } {
  if (profile.settledTransactions.includes(transactionKey)) {
    return { profile, ok: true, reason: 'already-settled', granted: false };
  }
  // No weapon was drawn when the drop conditions were unmet
  // (2026-12-27 owner decision); currency still settles exactly once.
  const weapon = settlement.weapon ? { ...settlement.weapon, id: profile.nextInstanceId } : null;
  return {
    ...succeed({
      ...profile,
      currency: add(profile.currency, settlement.currency),
      sellMultiplier: settlement.rewardMultiplier.m > 0 ? settlement.rewardMultiplier : magnitude(1),
      inventory: weapon ? [...profile.inventory, weapon] : profile.inventory,
      nextInstanceId: weapon ? profile.nextInstanceId + 1 : profile.nextInstanceId,
      settledTransactions: [...profile.settledTransactions, transactionKey],
    }),
    granted: true,
  };
}

/** Battle config for the next run from stored levels and equipment. */
export function battleConfigFromProfile(
  profile: Profile,
  base: { readonly mode: 'test' | 'normal'; readonly seed: number; readonly tier: number; readonly element: Element },
): BattleConfig {
  return {
    ...combatLevelsFrom(profile.levels),
    ...base,
    reactionCoefficientLevel: profile.levels.reactionCoefficientLevel ?? 0,
    reactionLevels: reactionLevelsFrom(profile.levels),
    enchantA: profile.levels.enchantA ?? 0,
    enchantB: profile.levels.enchantB ?? 0,
    interferenceHpA: profile.levels.interferenceHpA ?? 0,
    interferenceHpB: profile.levels.interferenceHpB ?? 0,
    interferenceCapacityA: profile.levels.interferenceCapacityA ?? 0,
    interferenceCapacityB: profile.levels.interferenceCapacityB ?? 0,
    timeA: profile.levels.timeA ?? 0,
    timeB: profile.levels.timeB ?? 0,
    weapons: profileEquipment(profile),
  };
}
