import type { Element } from './input';
import { distribute, performanceValue, points, tier } from './formulas';
import { compare, magnitude, type Magnitude } from './numeric';

/**
 * Superweapon foundation (phase03 / K06-K08).
 * Sources: めも/01_基本構想/05_超兵器とドロップ重み.txt (10 kinds / 12 entries,
 * activation, link rules, drop weights), 07_性能項目と性能コスト.txt and
 * 07a_超兵器の性能翻訳表と重み.txt (P, shares, x/d/r, per-entry formulas).
 * Undecided performance values are not filled with invented constants here;
 * the few provisional readings needed to run T1 weapons live in
 * PROVISIONAL_WEAPON_READINGS below and are reported for confirmation.
 */

export type WeaponKind =
  | 'unify-accelerate' | 'railgun' | 'missile' | 'missile-linked' | 'branch' | 'vortex'
  | 'blackhole' | 'duplicator' | 'aegis' | 'zanpa';
export type WeaponEntryId =
  | 'unify-accelerate' | 'railgun' | 'missile' | 'missile-linked'
  | 'branch-cd' | 'branch-linked' | 'vortex' | 'blackhole'
  | 'duplicator' | 'aegis' | 'zanpa-cd' | 'zanpa-linked';
/** button: manual fire with CD. coordinate: button arms coordinate aiming.
 *  linked: fires only by linking to its origin slot. passive: always on. */
export type Activation = 'button' | 'coordinate' | 'linked' | 'passive';

export interface WeaponEntry {
  readonly id: WeaponEntryId;
  readonly kind: WeaponKind;
  readonly name: string;
  readonly activation: Activation;
  /** Event that triggers one link judgment for this entry (memo common rules). */
  readonly linkEvent: 'fire' | 'effect' | 'duplicate' | null;
  /** Drop weights T1..T5 for this entry; T6 is uniform per kind (see below). */
  readonly weights: readonly [number, number, number, number, number];
  /** Whether the effect itself is implemented (all 12 entries since phase05). */
  readonly implemented: boolean;
}

/** 10 kinds / 12 entries. Branch and zanpa split their kind weight half/half. */
export const WEAPON_ENTRIES: readonly WeaponEntry[] = Object.freeze([
  { id: 'unify-accelerate', kind: 'unify-accelerate', name: '属性置換・統一⇔加速', activation: 'button', linkEvent: 'effect', weights: [0, 0, 0, 0.2, 0.4], implemented: true },
  { id: 'railgun', kind: 'railgun', name: 'レールガン', activation: 'button', linkEvent: 'fire', weights: [1, 0.6, 0.6, 0.6, 0.6], implemented: true },
  { id: 'missile', kind: 'missile', name: 'ミサイル', activation: 'button', linkEvent: 'fire', weights: [1, 0.6, 0.6, 0.6, 0.6], implemented: true },
  { id: 'missile-linked', kind: 'missile-linked', name: 'ミサイル（連接型）', activation: 'linked', linkEvent: 'fire', weights: [0, 0.05, 0.05, 0.1, 0.3], implemented: true },
  { id: 'branch-cd', kind: 'branch', name: 'ブランチ（CD型）', activation: 'button', linkEvent: 'fire', weights: [0, 0, 0.15, 0.15, 0.15], implemented: true },
  { id: 'branch-linked', kind: 'branch', name: 'ブランチ（連接型）', activation: 'linked', linkEvent: 'fire', weights: [0, 0, 0.15, 0.15, 0.15], implemented: true },
  { id: 'vortex', kind: 'vortex', name: 'ヴォルテックス', activation: 'coordinate', linkEvent: 'effect', weights: [0, 0, 0.3, 0.3, 0.3], implemented: true },
  { id: 'blackhole', kind: 'blackhole', name: 'ブラックホール', activation: 'coordinate', linkEvent: 'effect', weights: [0, 0, 0.3, 0.3, 0.3], implemented: true },
  { id: 'duplicator', kind: 'duplicator', name: 'デュプリケーター', activation: 'linked', linkEvent: 'duplicate', weights: [0, 0.05, 0.05, 0.1, 0.3], implemented: true },
  { id: 'aegis', kind: 'aegis', name: 'イージスビット', activation: 'passive', linkEvent: null, weights: [0, 0, 0.1, 0.1, 0.3], implemented: true },
  { id: 'zanpa-cd', kind: 'zanpa', name: '斬波（CD型）', activation: 'button', linkEvent: 'fire', weights: [0.25, 0.1, 0.25, 0.25, 0.25], implemented: true },
  { id: 'zanpa-linked', kind: 'zanpa', name: '斬波（連接型）', activation: 'linked', linkEvent: 'fire', weights: [0.25, 0.1, 0.25, 0.25, 0.25], implemented: true },
]);

export function weaponEntry(id: WeaponEntryId): WeaponEntry {
  const entry = WEAPON_ENTRIES.find(e => e.id === id);
  if (!entry) throw new Error(`Unknown weapon entry: ${id}`);
  return entry;
}

/**
 * Drop weight of one entry at a tier. T1-T5 use the memo table (branch/zanpa
 * kind weights are already halved per entry above).
 * T6: each of the 10 kinds is 10%, split entries get 5% each. Weights are
 * relative; drawing normalizes by the total and never re-draws from rounded
 * displayed probabilities.
 */
export function entryWeight(entry: WeaponEntry, t: number): number {
  tier(t);
  if (t === 6) {
    const siblings = WEAPON_ENTRIES.filter(e => e.kind === entry.kind).length;
    return 0.1 / siblings;
  }
  return entry.weights[t - 1]!;
}

export function dropTable(t: number): readonly { entry: WeaponEntry; weight: number; probability: number }[] {
  tier(t);
  const rows = WEAPON_ENTRIES.map(entry => ({ entry, weight: entryWeight(entry, t) }));
  const total = rows.reduce((sum, r) => sum + r.weight, 0);
  return rows.map(r => ({ ...r, probability: total === 0 ? 0 : r.weight / total }));
}

/** A dropped individual. Kind/entry and instance are separate data. */
export interface WeaponInstance {
  readonly id: number;
  readonly entryId: WeaponEntryId;
  readonly element: Element;
  /** Allocation points P at draw time (not the post-guarantee share sum). */
  readonly points: number;
  /** Shares s for [power, rotation, scale, count], minimum guarantee applied. */
  readonly shares: readonly [number, number, number, number];
  /** Origin slot 1..5 for linked entries; null for non-linked entries. Kept
   *  as drawn even if it points at an empty slot or at its own slot. */
  readonly linkedSlot: number | null;
  /** Fixed decoration shape data is undecided (N13); null until defined. */
  readonly decoration: string | null;
}

const ELEMENTS: readonly Element[] = ['water', 'fire', 'lightning'];

/**
 * Superweapon drop conditions (2026-12-27 owner decision): a weapon is
 * drawn at settlement only when the reached wave is at least 10 AND the
 * reward multiplier at settlement is at least 1 (both bounds inclusive).
 * When unmet, no draw happens at all (no random consumption); the currency
 * settlement itself still proceeds as usual.
 */
export const WEAPON_DROP_MIN_REACHED_WAVE = 10;
export const WEAPON_DROP_MIN_REWARD_MULTIPLIER = magnitude(1);
export function weaponDropEligible(reachedWave: number, rewardMultiplier: Magnitude): boolean {
  return reachedWave >= WEAPON_DROP_MIN_REACHED_WAVE
    && compare(rewardMultiplier, WEAPON_DROP_MIN_REWARD_MULTIPLIER) >= 0;
}

/**
 * Draw one weapon at run end. Draw order: entry (tier weights), element
 * (uniform), linked slot 1..5 (linked entries only), four independent uniform
 * allocation draws (all-zero redraws, per Q07 boundary reading).
 * P = 10 + 10 * (tier + (reachedWave/50)^(2/3)).
 */
export function drawWeaponInstance(t: number, reachedWave: number, draw: () => number, id: number): WeaponInstance {
  tier(t);
  const table = dropTable(t).filter(r => r.weight > 0);
  const total = table.reduce((sum, r) => sum + r.weight, 0);
  let roll = draw() * total;
  let entry = table[table.length - 1]!.entry;
  for (const row of table) { roll -= row.weight; if (roll < 0) { entry = row.entry; break; } }
  const element = ELEMENTS[Math.min(2, Math.floor(draw() * 3))]!;
  const linkedSlot = entry.activation === 'linked' ? 1 + Math.min(4, Math.floor(draw() * 5)) : null;
  let shares: readonly number[];
  for (;;) {
    const draws = [draw(), draw(), draw(), draw()];
    if (draws.some(v => v > 0)) { shares = distribute(draws); break; }
  }
  return Object.freeze({
    id, entryId: entry.id, element,
    points: points(t, reachedWave),
    shares: [shares[0]!, shares[1]!, shares[2]!, shares[3]!] as const,
    linkedSlot, decoration: null,
  });
}

/**
 * Allocation presets for the superweapon test panel (2026-12-29, owner
 * approved the minimal in-game test panel; the preset values themselves
 * are a reading awaiting confirmation). Share order is
 * [power, rotation, scale, count]. Every preset sums to 1 and its
 * smallest share (0.15) stays above the 0.05 minimum guarantee that
 * distribute() applies to drawn instances.
 */
export type WeaponSharePreset = 'equal' | 'power' | 'rotation' | 'scale' | 'count';
export function weaponSharePresetShares(
  preset: WeaponSharePreset,
): readonly [number, number, number, number] {
  switch (preset) {
    case 'equal': return [0.25, 0.25, 0.25, 0.25];
    case 'power': return [0.55, 0.15, 0.15, 0.15];
    case 'rotation': return [0.15, 0.55, 0.15, 0.15];
    case 'scale': return [0.15, 0.15, 0.55, 0.15];
    case 'count': return [0.15, 0.15, 0.15, 0.55];
    default: throw new RangeError(`Unknown share preset: ${String(preset)}`);
  }
}

/** Upper bound for the test panel's reference wave input. */
export const TEST_WEAPON_MAX_WAVE = 100_000;

export interface TestWeaponSpec {
  readonly id: number;
  readonly entryId: WeaponEntryId;
  readonly element: Element;
  /** Tier 1..6 and reference wave; P = points(tier, wave). */
  readonly tier: number;
  readonly wave: number;
  readonly preset: WeaponSharePreset;
  /** Origin slot 1..5 for linked entries; ignored (stored null) otherwise. */
  readonly linkedSlot: number;
}

/**
 * Build one test-panel instance. It exists only inside the battle: it is
 * never added to the profile inventory or save data, and its negative id
 * (assigned by the battle) cannot collide with profile instance ids.
 */
export function createTestWeaponInstance(spec: TestWeaponSpec): WeaponInstance {
  const entry = weaponEntry(spec.entryId);
  if (!ELEMENTS.includes(spec.element)) throw new RangeError('Invalid element');
  if (!Number.isSafeInteger(spec.wave) || spec.wave < 0 || spec.wave > TEST_WEAPON_MAX_WAVE) {
    throw new RangeError(`Reference wave must be an integer in 0..${TEST_WEAPON_MAX_WAVE}`);
  }
  let linkedSlot: number | null = null;
  if (entry.activation === 'linked') {
    if (!Number.isInteger(spec.linkedSlot) || spec.linkedSlot < 1 || spec.linkedSlot > 5) {
      throw new RangeError('Linked slot must be an integer in 1..5');
    }
    linkedSlot = spec.linkedSlot;
  }
  return Object.freeze({
    id: spec.id, entryId: entry.id, element: spec.element,
    points: points(spec.tier, spec.wave),
    shares: weaponSharePresetShares(spec.preset),
    linkedSlot, decoration: null,
  });
}

export interface PerformanceItem { readonly x: number; readonly d: number; readonly r: number; readonly s: number }
export type PerformanceItems = readonly [PerformanceItem, PerformanceItem, PerformanceItem, PerformanceItem];

export function performanceItems(instance: WeaponInstance): PerformanceItems {
  return instance.shares.map(s => ({ ...performanceValue(instance.points, s), s })) as unknown as PerformanceItems;
}

const log2 = (x: number): number => Math.log10(x) / Math.log10(2);
const log5 = (x: number): number => Math.log10(x) / Math.log10(5);
const cooldownSeconds = (rotation: PerformanceItem): number => 200 * 2 ** (-rotation.d / 10);
const linkProbability = (rotation: PerformanceItem): number => (1 + log2(rotation.x) * 5) / 100;

/**
 * Per-entry translation formulas from 07a (all 12 entries registered).
 * Values whose unit/target is still undecided are returned as raw formula
 * results; battle execution reads them through PROVISIONAL_WEAPON_READINGS.
 */
export function weaponPerformance(instance: WeaponInstance): Readonly<Record<string, number>> {
  const [power, rotation, scale, count] = performanceItems(instance);
  switch (instance.entryId) {
    case 'unify-accelerate': return {
      acceleration: 1 + Math.log10(power.x) * 4 / 10, cooldown: cooldownSeconds(rotation),
      duration: 10 + scale.r ** 1.3 * 5, overwriteChancePercent: 10 + log5(count.x) * 8 };
    case 'railgun': return {
      damageMultiplier: 1.3 ** (power.x / 10) * 3, damageLog10: (power.x / 10) * Math.log10(1.3) + Math.log10(3), cooldown: cooldownSeconds(rotation),
      scale: 30 + scale.r * 3, pierce: Math.floor(Math.log10(count.x) * 3) };
    case 'missile': return {
      damageMultiplier: 1.5 ** (power.x / 10) * 3.4, damageLog10: (power.x / 10) * Math.log10(1.5) + Math.log10(3.4), cooldown: cooldownSeconds(rotation),
      blastRadius: 50 + scale.r * 3, count: Math.min(32, 1 + Math.floor(log2(count.x) * 3.7)) };
    case 'missile-linked': return {
      damageMultiplier: 1.5 ** (power.x / 10) * 3.4, damageLog10: (power.x / 10) * Math.log10(1.5) + Math.log10(3.4), linkProbability: linkProbability(rotation),
      blastRadius: 50 + scale.r * 3, count: Math.min(32, 1 + Math.floor(log2(count.x) * 3.7)) };
    case 'branch-cd': return {
      damageMultiplier: 2 ** (power.x / 10) * 4.2, damageLog10: (power.x / 10) * Math.log10(2) + Math.log10(4.2), cooldown: cooldownSeconds(rotation),
      reachRadius: 60 + scale.r * 4, splitAngleDegrees: 360 * scale.s,
      generations: Math.min(6, 1 + Math.floor(Math.log10(count.x) * 2)),
      branches: Math.min(8, 2 + Math.floor(Math.log10(count.x) * 2.4)) };
    case 'branch-linked': return {
      damageMultiplier: 2 ** (power.x / 10) * 4.2, damageLog10: (power.x / 10) * Math.log10(2) + Math.log10(4.2), linkProbability: linkProbability(rotation),
      reachRadius: 60 + scale.r * 4, splitAngleDegrees: 360 * scale.s,
      generations: Math.min(6, 1 + Math.floor(Math.log10(count.x) * 2)),
      // Provisional: the linked entry has no branch-count field in the memo;
      // the CD formula is applied until the definition table decides it.
      branches: Math.min(8, 2 + Math.floor(Math.log10(count.x) * 2.4)) };
    case 'vortex': return {
      damageMultiplier: 2.1 ** (power.x / 10) * 5, damageLog10: (power.x / 10) * Math.log10(2.1) + Math.log10(5), cooldown: cooldownSeconds(rotation),
      radius: 80 + scale.r * 4, duration: 5 + 1.5 ** (scale.d / 10), ticksPerSecond: 8 * count.s };
    case 'blackhole': return {
      attraction: 4 * 2 ** (power.d / 10), cooldown: cooldownSeconds(rotation),
      radius: 80 + scale.r * 5, duration: 5 + 1.5 ** (scale.d / 10),
      bits: 1 + Math.floor(Math.log10(count.x) * 6) };
    case 'duplicator': return {
      powerRatio: 1 + power.s, linkProbability: linkProbability(rotation),
      orbitRadiusRatio: scale.s * 1.2, angularSpeedDegrees: 45 + 180 * scale.s,
      bits: 1 + Math.floor(Math.log10(count.x) * 5) };
    case 'aegis': return {
      powerRatio: 1 + power.s, rangeRatio: 1 + rotation.s,
      orbitRadiusRatio: scale.s * 0.2, angularSpeedDegrees: 45 + 180 * scale.s,
      bits: 1 + Math.floor(Math.log10(count.x) * 3.5) };
    case 'zanpa-cd': return {
      damageMultiplier: 2.2 ** ((power.x / 10) ** 1.2), damageLog10: ((power.x / 10) ** 1.2) * Math.log10(2.2), cooldown: cooldownSeconds(rotation),
      slashLength: 80 + scale.r * 20, rangeRatio: scale.s * 1.2,
      count: 1 + Math.floor(Math.log10(count.x) * 3) };
    case 'zanpa-linked': return {
      damageMultiplier: 2.2 ** ((power.x / 10) ** 1.2), damageLog10: ((power.x / 10) ** 1.2) * Math.log10(2.2), linkProbability: linkProbability(rotation),
      slashLength: 80 + scale.r * 20, rangeRatio: scale.s * 1.2,
      count: 1 + Math.floor(Math.log10(count.x) * 3) };
  }
}

/**
 * Provisional readings (仮置き) required to execute T1 weapons where the memo
 * leaves the individual definition table undecided. Kept in one place and
 * reported for confirmation; none of these are decided values.
 */
export const PROVISIONAL_WEAPON_READINGS = Object.freeze({
  /** Railgun range: memo says infinite (about 10000U). */
  railgunRange: 10000,
  /** Railgun scale formula (30+r*3) read as ray half-width in U. */
  railgunScaleAsHalfWidth: true,
  /** Pierce count read as additional targets beyond the first (0 = one hit). */
  railgunPierceAsAdditional: true,
  /** Missile target assignment: priority first, then nearest, round-robin. */
  missileTargetAssignment: 'priority-then-nearest-round-robin',
  /** Missile whose target dies in flight explodes at the last known position. */
  missileLostTarget: 'explode-at-last-known-position',
  /** Bezier control point offset as a fraction of start-target distance.
   *  Fixed sign/magnitude: decoration has no fluctuation (N13), so the
   *  offset is not drawn from the RNG. */
  missileBezierOffsetRatio: 0.35,
  /** Zanpa slash fan angle between adjacent slashes, degrees. */
  zanpaFanDegrees: 15,
  /** Zanpa hit half-width around each slash segment, U. */
  zanpaHalfWidth: 10,
  /** Zanpa effective length = min(slashLength, rangeRatio * current range). */
  zanpaLengthReading: 'min-of-slash-length-and-range-ratio-times-range',
  /** One enemy is hit at most once per zanpa activation. */
  zanpaOncePerEnemy: true,
  /** Weapon hits do not roll criticals (not stated in memo). */
  weaponCritical: false,
  /** Link probability above 100% is capped at 100%. */
  linkProbabilityCap: 1,
  /** One-per-kind equip limit applies at the 10-kind level (CD/linked variants share). */
  equipLimitLevel: 'kind',
  /** No target: manual activation does not fire and does not consume CD. */
  noTargetConsumesCooldown: false,
  // --- phase05 readings (all provisional, reported for confirmation) ---
  /** Branch segment length = reachRadius / generations, so the fractal's
   *  maximum reach is about the reach radius. */
  branchSegmentLength: 'reach-radius-divided-by-generations',
  /** Branch hit half-width around each segment, U (same reading as zanpa). */
  branchHalfWidth: 10,
  /** One enemy is hit at most once per branch activation (overlap of
   *  branch IDs 3+ at the same +/- split angle does not stack damage). */
  branchOncePerEnemy: true,
  /** Safety cap on fractal segments per activation (8 branches ^ 5 levels
   *  would otherwise exceed 30k segments). */
  branchSegmentCap: 512,
  /** Branch-linked branch count uses the CD formula (field missing, U05). */
  branchLinkedBranches: 'cd-formula',
  /** Vortex first damage tick is immediate at activation, then every
   *  1/ticksPerSecond. */
  vortexFirstTickImmediate: true,
  /** Blackhole bit orbit radius = current tower range x 1.0 (2026-12-24
   *  user note); phase is redrawn uniform 0..360deg per activation and the
   *  bits do not rotate. Attraction radius/force formulas are per bit. */
  blackholeOrbitRadiusRatio: 1.0,
  /** Blackhole pull speed = attraction value x this, U/s (unit undecided). */
  blackholePullSpeedPerAttraction: 10,
  /** Blackhole does not pull Au20 shared-core individuals (special-action
   *  correspondence table is still open, N42). */
  blackholePullsAu20: false,
  /** Duplicator: every bit performs one copy attack per duplicate
   *  activation; the copy keeps the origin weapon's element and target /
   *  coordinate, scaled by the power ratio. Aegis and duplicator itself
   *  cannot be copied. */
  duplicatorCopyPerBit: true,
  duplicatorCopyElement: 'origin-weapon',
  /** Copying unify-accelerate replaces the shared acceleration frame with
   *  acceleration x power ratio (never stacks, N09). */
  duplicatorUnifyAcceleration: 'origin-acceleration-times-power-ratio',
  /** Aegis range ratio is measured from each bit; fire interval equals the
   *  base shot interval; with no priority target each bit aims at the
   *  nearest enemy in its range. Orbit initial phase is fixed at 0deg and
   *  bits are equally angled (no decoration fluctuation, N13). */
  aegisRangeOrigin: 'bit',
  aegisFireInterval: 'base-shot-interval',
  aegisNoPriorityTarget: 'nearest-in-bit-range',
  orbitInitialPhaseDegrees: 0,
  /** Unify element is the base-shot element at activation (snapshot);
   *  overwrite is rolled per projectile, existing and newly fired, capped
   *  at 100%. Duration in game seconds is duration / acceleration. */
  unifyElementSnapshot: true,
  unifyOverwriteUnit: 'per-projectile',
  overwriteChanceCapPercent: 100,
});

export const SLOT_COUNT = 5;

/** Validate a 5-slot equipment array. Returns error messages (empty = valid). */
export function validateEquipment(slots: readonly (WeaponInstance | null)[]): readonly string[] {
  const errors: string[] = [];
  if (slots.length !== SLOT_COUNT) errors.push(`equipment must have ${SLOT_COUNT} slots`);
  const kinds = new Set<WeaponKind>();
  const ids = new Set<number>();
  for (const instance of slots) {
    if (!instance) continue;
    const entry = WEAPON_ENTRIES.find(e => e.id === instance.entryId);
    if (!entry) { errors.push(`unknown entry ${instance.entryId}`); continue; }
    if (kinds.has(entry.kind)) errors.push(`duplicate kind ${entry.kind} (one per kind, S02/N09)`);
    kinds.add(entry.kind);
    if (ids.has(instance.id)) errors.push(`duplicate instance id ${instance.id}`);
    ids.add(instance.id);
    if (instance.shares.length !== 4 || instance.shares.some(s => !Number.isFinite(s) || s < 0)) {
      errors.push(`invalid shares for instance ${instance.id}`);
    }
    if (entry.activation === 'linked') {
      if (instance.linkedSlot === null || instance.linkedSlot < 1 || instance.linkedSlot > SLOT_COUNT) {
        errors.push(`linked instance ${instance.id} needs linkedSlot 1..${SLOT_COUNT}`);
      }
    }
  }
  return errors;
}

export type LinkWarningReason = 'empty-origin' | 'self-reference' | 'cycle-no-origin' | 'passive-origin';
export interface LinkWarning { readonly slot: number; readonly reason: LinkWarningReason }

/**
 * A linked weapon warns when following its origin chain never reaches a
 * weapon that can start a chain (button/coordinate/passive): the origin slot
 * is empty, it references itself, or linked weapons form a cycle with no
 * origin. Such weapons simply never fire (起点なしで不発); placement itself
 * is allowed and the drawn linkedSlot is never rewritten.
 */
export function linkWarnings(slots: readonly (WeaponInstance | null)[]): readonly LinkWarning[] {
  const warnings: LinkWarning[] = [];
  slots.forEach((instance, index) => {
    if (!instance) return;
    const entry = weaponEntry(instance.entryId);
    if (entry.activation !== 'linked' || instance.linkedSlot === null) return;
    if (instance.linkedSlot === index + 1) { warnings.push({ slot: index, reason: 'self-reference' }); return; }
    const visited = new Set<number>([index]);
    let cursor: number | null = instance.linkedSlot - 1;
    for (;;) {
      if (cursor === null || cursor < 0 || cursor >= slots.length || !slots[cursor]) {
        warnings.push({ slot: index, reason: 'empty-origin' }); return;
      }
      if (visited.has(cursor)) { warnings.push({ slot: index, reason: 'cycle-no-origin' }); return; }
      visited.add(cursor);
      const origin: WeaponInstance = slots[cursor]!;
      const originEntry = weaponEntry(origin.entryId);
      // Aegis never starts a chain (連接起点にならない), so a chain ending
      // there has no origin either.
      if (originEntry.activation === 'passive') { warnings.push({ slot: index, reason: 'passive-origin' }); return; }
      if (originEntry.activation !== 'linked') return; // reaches an origin: fine
      cursor = origin.linkedSlot === null ? null : origin.linkedSlot - 1;
    }
  });
  return warnings;
}
