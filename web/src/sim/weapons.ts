import type { Element } from './input';
import { points, tier } from './formulas';
import { compare, magnitude, type Magnitude } from './numeric';

/**
 * Superweapon foundation (phase03 / K06-K08; performance redesign
 * 2026-12-29 owner decisions). 8 kinds / 10 entries: unify-accelerate and
 * blackhole were deleted. Only power is determined by performance points P
 * (damage formulas keep their shape with exponent P/40, preserving the old
 * equal-allocation values; duplicator/aegis power is bit count
 * max(1, floor(P/15))). Rotation/scale/count are drawn at drop time,
 * independent of P and tier, and fixed to the individual (see
 * WEAPON_STAT_FIELDS). The four-share allocation was abolished.
 */

export type WeaponKind =
  | 'railgun' | 'missile' | 'missile-linked' | 'branch' | 'vortex'
  | 'duplicator' | 'aegis' | 'zanpa';
export type WeaponEntryId =
  | 'railgun' | 'missile' | 'missile-linked'
  | 'branch-cd' | 'branch-linked' | 'vortex'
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
  /** Whether the effect itself is implemented (all 10 entries). */
  readonly implemented: boolean;
}

/** 8 kinds / 10 entries. Branch and zanpa split their kind weight half/half. */
export const WEAPON_ENTRIES: readonly WeaponEntry[] = Object.freeze([
  { id: 'railgun', kind: 'railgun', name: 'レールガン', activation: 'button', linkEvent: 'fire', weights: [1, 0.6, 0.6, 0.6, 0.6], implemented: true },
  { id: 'missile', kind: 'missile', name: 'ミサイル', activation: 'button', linkEvent: 'fire', weights: [1, 0.6, 0.6, 0.6, 0.6], implemented: true },
  { id: 'missile-linked', kind: 'missile-linked', name: 'ミサイル（連接型）', activation: 'linked', linkEvent: 'fire', weights: [0, 0.05, 0.05, 0.1, 0.3], implemented: true },
  { id: 'branch-cd', kind: 'branch', name: 'ブランチ（CD型）', activation: 'button', linkEvent: 'fire', weights: [0, 0, 0.15, 0.15, 0.15], implemented: true },
  { id: 'branch-linked', kind: 'branch', name: 'ブランチ（連接型）', activation: 'linked', linkEvent: 'fire', weights: [0, 0, 0.15, 0.15, 0.15], implemented: true },
  { id: 'vortex', kind: 'vortex', name: 'ヴォルテックス', activation: 'coordinate', linkEvent: 'effect', weights: [0, 0, 0.3, 0.3, 0.3], implemented: true },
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
 * T6: each of the 8 kinds is 12.5%, split entries get 6.25% each (deleted
 * kinds' weights were simply removed and the rest renormalized). Weights are
 * relative; drawing normalizes by the total and never re-draws from rounded
 * displayed probabilities.
 */
export function entryWeight(entry: WeaponEntry, t: number): number {
  tier(t);
  if (t === 6) {
    const siblings = WEAPON_ENTRIES.filter(e => e.kind === entry.kind).length;
    return 0.125 / siblings;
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
  /** Performance points P at draw time; determines power only. */
  readonly points: number;
  /** Rotation/scale/count values drawn at drop time and fixed to the
   *  individual, keyed by WEAPON_STAT_FIELDS[entryId] field keys. */
  readonly stats: Readonly<Record<string, number>>;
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
 * One drop-time random field (rotation/scale/count). Ranges are the
 * 2026-12-29 owner-approved table; paired fields are drawn independently.
 * Integer fields use integer-uniform, real fields uniform. `strong` says
 * which end is the stronger individual (only CD is stronger when smaller);
 * it is used by the test panel's weak/central/strong presets (reading).
 */
export interface WeaponStatField {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly integer: boolean;
  readonly strong: 'high' | 'low';
}
const CD_FIELD: WeaponStatField = { key: 'cooldown', label: 'CD', unit: '秒', min: 20, max: 45, integer: false, strong: 'low' };
const LINK_FIELD: WeaponStatField = { key: 'linkProbability', label: '連接確率', unit: '%', min: 0.3, max: 1, integer: false, strong: 'high' };
const field = (key: string, label: string, unit: string, min: number, max: number, integer = false): WeaponStatField =>
  ({ key, label, unit, min, max, integer, strong: 'high' });

export const WEAPON_STAT_FIELDS: Readonly<Record<WeaponEntryId, readonly WeaponStatField[]>> = Object.freeze({
  'railgun': [CD_FIELD, field('scale', '半幅', 'U', 20, 80), field('pierce', '貫通', '', 0, 8, true)],
  'missile': [CD_FIELD, field('blastRadius', '爆発半径', 'U', 40, 120), field('count', '発数', '', 4, 24, true)],
  'missile-linked': [LINK_FIELD, field('blastRadius', '爆発半径', 'U', 40, 120), field('count', '発数', '', 4, 24, true)],
  // Branch (2026-12-29 owner revision): reach radius abolished (segment
  // length is fixed at 100U), split angle range narrowed to 10..75 degrees.
  'branch-cd': [CD_FIELD, field('splitAngleDegrees', '分岐角', '度', 10, 75),
    field('generations', '世代', '', 2, 5, true), field('branches', '分岐数', '', 2, 8, true)],
  'branch-linked': [LINK_FIELD, field('splitAngleDegrees', '分岐角', '度', 10, 75),
    field('generations', '世代', '', 2, 5, true), field('branches', '分岐数', '', 2, 8, true)],
  // Reading: ticksPerSecond is a real uniform 1..4 (not integer).
  'vortex': [CD_FIELD, field('radius', '半径', 'U', 80, 200), field('duration', '持続', '秒', 4, 10),
    field('ticksPerSecond', 'tick', '回/秒', 1, 4)],
  'duplicator': [LINK_FIELD, field('orbitRadiusRatio', '軌道半径比', '', 0.1, 0.6),
    field('angularSpeedDegrees', '角速度', '度/秒', 45, 225)],
  'aegis': [field('rangeRatio', '射程比', '', 1.0, 1.6), field('orbitRadiusRatio', '軌道半径比', '', 0.02, 0.15),
    field('angularSpeedDegrees', '角速度', '度/秒', 45, 225)],
  // Zanpa (2026-12-29 owner revision): slashLength is the arc's initial
  // radius; the old range ratio is replaced by lifetime 0.4..1.5 seconds.
  'zanpa-cd': [CD_FIELD, field('slashLength', '初期半径', 'U', 80, 300), field('duration', '存続時間', '秒', 0.4, 1.5),
    field('count', '本数', '', 1, 8, true)],
  'zanpa-linked': [LINK_FIELD, field('slashLength', '初期半径', 'U', 80, 300), field('duration', '存続時間', '秒', 0.4, 1.5),
    field('count', '本数', '', 1, 8, true)],
});

/** Draw every stat field of an entry independently, in field order. */
export function rollWeaponStats(entryId: WeaponEntryId, draw: () => number): Readonly<Record<string, number>> {
  const stats: Record<string, number> = {};
  for (const f of WEAPON_STAT_FIELDS[entryId]) {
    stats[f.key] = f.integer
      ? f.min + Math.min(f.max - f.min, Math.floor(draw() * (f.max - f.min + 1)))
      : f.min + draw() * (f.max - f.min);
  }
  return Object.freeze(stats);
}

/**
 * Draw one weapon at run end. Draw order: entry (tier weights), element
 * (uniform), linked slot 1..5 (linked entries only), then the entry's stat
 * fields in WEAPON_STAT_FIELDS order.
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
  return Object.freeze({
    id, entryId: entry.id, element,
    points: points(t, reachedWave),
    stats: rollWeaponStats(entry.id, draw),
    linkedSlot, decoration: null,
  });
}

/**
 * Random presets for the superweapon test panel (2026-12-29 redesign;
 * reading awaiting confirmation): weak/central/strong set every stat field
 * to its weak end / midpoint / strong end, interpreting strength per field
 * (CD is stronger at its 20s minimum, everything else at its maximum).
 * Integer midpoints round to the nearest integer. 'random' rolls exactly
 * like a drop.
 */
export type WeaponStatPreset = 'weak' | 'central' | 'strong' | 'random';
export function weaponStatPresetStats(
  entryId: WeaponEntryId, preset: WeaponStatPreset, draw: () => number,
): Readonly<Record<string, number>> {
  if (preset === 'random') return rollWeaponStats(entryId, draw);
  const stats: Record<string, number> = {};
  for (const f of WEAPON_STAT_FIELDS[entryId]) {
    const weakEnd = f.strong === 'low' ? f.max : f.min;
    const strongEnd = f.strong === 'low' ? f.min : f.max;
    const value = preset === 'weak' ? weakEnd : preset === 'strong' ? strongEnd : (f.min + f.max) / 2;
    stats[f.key] = f.integer ? Math.floor(value + 0.5) : value;
  }
  return Object.freeze(stats);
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
  readonly preset: WeaponStatPreset;
  /** Origin slot 1..5 for linked entries; ignored (stored null) otherwise. */
  readonly linkedSlot: number;
}

/**
 * Build one test-panel instance. It exists only inside the battle: it is
 * never added to the profile inventory or save data, and its negative id
 * (assigned by the battle) cannot collide with profile instance ids.
 * `draw` is consumed only by the 'random' preset.
 */
export function createTestWeaponInstance(spec: TestWeaponSpec, draw: () => number): WeaponInstance {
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
    stats: weaponStatPresetStats(entry.id, spec.preset, draw),
    linkedSlot, decoration: null,
  });
}

/** Duplicator/aegis power: bit count from P (2026-12-29 owner decision). */
export function weaponBitCount(pointsValue: number): number {
  return Math.max(1, Math.floor(pointsValue / 15));
}

/**
 * Effective performance of one individual: power from P (damage formulas
 * keep their pre-redesign shape with exponent P/40, so the old
 * equal-allocation representative values are preserved; duplicator/aegis
 * power is bit count), plus the individual's fixed rotation/scale/count
 * stats. Copies and aegis shots are equal power (no power ratio).
 */
export function weaponPerformance(instance: WeaponInstance): Readonly<Record<string, number>> {
  const e = instance.points / 40;
  const damage = (base: number, growth: number): Record<string, number> => ({
    damageMultiplier: base * growth ** e,
    damageLog10: e * Math.log10(growth) + Math.log10(base),
  });
  switch (instance.entryId) {
    case 'railgun': return { ...damage(3, 1.3), ...instance.stats };
    case 'missile': case 'missile-linked': return { ...damage(3.4, 1.5), ...instance.stats };
    case 'branch-cd': case 'branch-linked': return { ...damage(4.2, 2), ...instance.stats };
    case 'vortex': return { ...damage(5, 2.1), ...instance.stats };
    case 'duplicator': case 'aegis':
      return { bits: weaponBitCount(instance.points), ...instance.stats };
    case 'zanpa-cd': case 'zanpa-linked': return {
      damageMultiplier: 2.2 ** (e ** 1.2), damageLog10: (e ** 1.2) * Math.log10(2.2),
      ...instance.stats };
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
  /** Zanpa arc判定 (2026-12-29 owner revision): distance from the arc
   *  center line <= thickness/2 + enemy radius, thickness fixed at
   *  0.08 x tower range. Reading: the enemy radius is included the same
   *  way as the old segment判定. */
  zanpaThicknessRangeRatio: 0.08,
  zanpaHitIncludesEnemyRadius: true,
  /** Knockback teleport lands this far (U) beyond the判定 edge along
   *  the arc velocity direction (reading). */
  zanpaKnockbackMargin: 1,
  /** Au20 and enemy projectiles are teleported as whole enemies;
   *  graph boss nodes take damage only (owner-approved). Reading. */
  zanpaKnockbackAu20AndProjectiles: true,
  /** Weapon hits do not roll criticals (not stated in memo). */
  weaponCritical: false,
  /** Link probability above 100% is capped at 100%. */
  linkProbabilityCap: 1,
  /** One-per-kind equip limit applies at the 8-kind level (CD/linked variants share). */
  equipLimitLevel: 'kind',
  /** No target: manual activation does not fire and does not consume CD. */
  noTargetConsumesCooldown: false,
  // --- phase05 readings (all provisional, reported for confirmation) ---
  /** Branch segment length is fixed at 100U (2026-12-29 owner
   *  revision); reach is generations x 100U. */
  branchSegmentLength: 100,
  /** Branch hit half-width around each segment, U (existing reading). */
  branchHalfWidth: 10,
  /** Branch hits are per generation (2026-12-29 owner revision);
   *  within one generation an enemy is hit at most once (reading). */
  branchOncePerEnemyPerGeneration: true,
  /** Safety cap on fractal segments per activation (8 branches ^ 5 levels
   *  would otherwise exceed 30k segments). */
  branchSegmentCap: 512,
  /** Vortex first damage tick is immediate at activation, then every
   *  1/ticksPerSecond. */
  vortexFirstTickImmediate: true,
  /** Duplicator: every bit performs one copy attack per duplicate
   *  activation; the copy keeps the origin weapon's element and target /
   *  coordinate, at equal power. Aegis and duplicator itself
   *  cannot be copied. */
  duplicatorCopyPerBit: true,
  duplicatorCopyElement: 'origin-weapon',
  /** Aegis range ratio is measured from each bit; fire interval equals the
   *  base shot interval; with no priority target each bit aims at the
   *  nearest enemy in its range. Orbit initial phase is fixed at 0deg and
   *  bits are equally angled (no decoration fluctuation, N13). */
  aegisRangeOrigin: 'bit',
  aegisFireInterval: 'base-shot-interval',
  aegisNoPriorityTarget: 'nearest-in-bit-range',
  orbitInitialPhaseDegrees: 0,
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
    for (const f of WEAPON_STAT_FIELDS[entry.id]) {
      const v = instance.stats[f.key];
      if (v === undefined || !Number.isFinite(v) || v < f.min || v > f.max
        || (f.integer && !Number.isInteger(v))) {
        errors.push(`invalid stat ${f.key} for instance ${instance.id}`);
      }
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
