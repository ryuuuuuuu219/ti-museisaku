import { armyMultiplier, level, spawnLimit, tier } from './formulas';

/**
 * Spawn categories (2026-12-25 decision, スポーン区分.txt).
 * 1: normal wave summon. 2: actuator spawn (clone/split/summon/generated/alcohol).
 * 3: protected spawn (boss/elite/independent fat) - always spawns, even past 150.
 * 4: projectiles - never counted toward the active spawn count.
 */
export type SpawnClass = 1 | 2 | 3 | 4;
export const ACTIVE_SPAWN_LIMIT = 150;
export const WAVE_SECONDS = 18;
export const WAVE_TICKS = WAVE_SECONDS * 60;

export interface SpawnRequest { readonly spawnClass: SpawnClass; readonly sequence: number }

/** Simultaneous requests resolve larger class number first. Requests are not held. */
export function orderSpawnRequests<T extends SpawnRequest>(requests: readonly T[]): readonly T[] {
  return [...requests].sort((a, b) => b.spawnClass - a.spawnClass || a.sequence - b.sequence);
}

/** Classes 1 and 2 need a free slot; 3 always spawns; 4 is not counted. */
export function canSpawn(spawnClass: SpawnClass, activeCount: number): boolean {
  if (spawnClass === 3 || spawnClass === 4) return true;
  return activeCount < ACTIVE_SPAWN_LIMIT;
}

export type NormalEnemyKind = 'square' | 'triangle' | 'cross' | 'tesseract' | 'adapter'
  | 'caloric' | 'fire' | 'water' | 'lightning';
export const NORMAL_ENEMY_KINDS: readonly NormalEnemyKind[] = [
  'square', 'triangle', 'cross', 'tesseract', 'adapter', 'caloric', 'fire', 'water', 'lightning',
];

export interface SpawnPreset {
  readonly id: string;
  readonly name: string;
  /** Wave condition from the memo table; all normal kinds are unlocked from the start. */
  readonly eligible: (wave: number) => boolean;
  readonly probability: number;
  readonly weights: Readonly<Partial<Record<NormalEnemyKind, number>>>;
  readonly baseCount: number;
  readonly phaseDegrees: number;
  readonly timing: 'burst' | 'even';
  readonly assistantCompleted: boolean;
}

const always = (): boolean => true;
const mod50 = (limit: number) => (wave: number): boolean => wave % 50 < limit;

/** 13 presets from めも/01_基本構想/02_システムとウェーブとスポーン.txt. Blank weight = 0. */
export const SPAWN_PRESETS: readonly SpawnPreset[] = Object.freeze([
  { id: 'dps-check', name: 'DPSチェック', eligible: w => w % 100 === 1, probability: 50, weights: { square: 1, triangle: 1, cross: 8 }, baseCount: 10, phaseDegrees: 15, timing: 'burst', assistantCompleted: false },
  { id: 'normal-a', name: 'ノーマルA', eligible: always, probability: 10, weights: { square: 3, triangle: 3, cross: 1 }, baseCount: 10, phaseDegrees: 90, timing: 'even', assistantCompleted: false },
  { id: 'normal-b', name: 'ノーマルB', eligible: always, probability: 10, weights: { square: 4, triangle: 3, cross: 1, tesseract: 1 }, baseCount: 10, phaseDegrees: 75, timing: 'even', assistantCompleted: false },
  { id: 'normal-c', name: 'ノーマルC', eligible: always, probability: 10, weights: { square: 3, triangle: 2, cross: 1, fire: 1 }, baseCount: 10, phaseDegrees: 90, timing: 'even', assistantCompleted: true },
  { id: 'normal-d', name: 'ノーマルD', eligible: always, probability: 10, weights: { square: 2, triangle: 3, cross: 1, water: 1 }, baseCount: 10, phaseDegrees: 75, timing: 'even', assistantCompleted: true },
  { id: 'special-a', name: '特殊A', eligible: mod50(5), probability: 15, weights: { square: 2, triangle: 2, cross: 2, tesseract: 1 }, baseCount: 8, phaseDegrees: 60, timing: 'burst', assistantCompleted: true },
  { id: 'special-b', name: '特殊B', eligible: mod50(10), probability: 15, weights: { square: 3, triangle: 2, cross: 1, tesseract: 1, adapter: 1 }, baseCount: 10, phaseDegrees: 90, timing: 'even', assistantCompleted: true },
  { id: 'special-c', name: '特殊C', eligible: mod50(15), probability: 15, weights: { square: 2, triangle: 1, cross: 2, adapter: 1, lightning: 1 }, baseCount: 9, phaseDegrees: 60, timing: 'burst', assistantCompleted: true },
  { id: 'special-d', name: '特殊D', eligible: mod50(20), probability: 15, weights: { square: 1, triangle: 2, cross: 2, tesseract: 1, adapter: 1 }, baseCount: 8, phaseDegrees: 45, timing: 'burst', assistantCompleted: true },
  { id: 'chain-a', name: '連鎖A', eligible: always, probability: 10, weights: { triangle: 3, cross: 1, caloric: 3 }, baseCount: 18, phaseDegrees: 110, timing: 'burst', assistantCompleted: true },
  { id: 'chain-b', name: '連鎖B', eligible: always, probability: 10, weights: { triangle: 2, cross: 1, water: 3 }, baseCount: 18, phaseDegrees: 110, timing: 'burst', assistantCompleted: true },
  { id: 'chain-c', name: '連鎖C', eligible: always, probability: 10, weights: { square: 1, triangle: 3, lightning: 3 }, baseCount: 18, phaseDegrees: 90, timing: 'even', assistantCompleted: true },
  { id: 'chain-d', name: '連鎖D', eligible: always, probability: 5, weights: { triangle: 2, cross: 2, caloric: 2, fire: 2, water: 2, lightning: 2 }, baseCount: 20, phaseDegrees: 130, timing: 'burst', assistantCompleted: true },
]);

/** FloorToInt(min(base * army/100, maxSpawn, 150 - active)), never negative. */
export function finalSpawnCount(baseCount: number, t: number, wave: number, activeCount: number): number {
  tier(t); level(wave);
  const value = Math.min(baseCount * armyMultiplier(t, wave), spawnLimit(t, wave), ACTIVE_SPAWN_LIMIT - activeCount);
  return Math.max(0, Math.floor(value));
}

export interface PlannedSpawn { readonly tickOffset: number; readonly kind: NormalEnemyKind; readonly angle: number }
export interface WavePlan { readonly presetId: string; readonly phaseCenter: number; readonly spawns: readonly PlannedSpawn[] }

function pickWeighted<T>(entries: readonly (readonly [T, number])[], draw: () => number): T {
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  if (total <= 0) throw new Error('No positive weight to pick from');
  let roll = draw() * total;
  for (const [value, weight] of entries) { roll -= weight; if (roll < 0) return value; }
  return entries[entries.length - 1]![0];
}

/**
 * Plan one wave. Preset choice is normalized over eligible presets.
 * Phase center is random per wave; each spawn angle is uniform inside the phase width.
 * Draw order: preset, phase center, then per spawn (kind, angle). Deterministic per seed.
 */
export function planWave(t: number, wave: number, activeCount: number, draw: () => number): WavePlan {
  tier(t); level(wave);
  const eligible = SPAWN_PRESETS.filter(p => p.eligible(wave));
  const preset = pickWeighted(eligible.map(p => [p, p.probability] as const), draw);
  const phaseCenter = draw() * Math.PI * 2;
  const count = finalSpawnCount(preset.baseCount, t, wave, activeCount);
  const kindEntries = NORMAL_ENEMY_KINDS
    .map(kind => [kind, preset.weights[kind] ?? 0] as const)
    .filter(([, w]) => w > 0);
  const spawns: PlannedSpawn[] = [];
  for (let i = 0; i < count; i++) {
    const kind = pickWeighted(kindEntries, draw);
    const angle = phaseCenter + (draw() - 0.5) * preset.phaseDegrees * Math.PI / 180;
    const tickOffset = preset.timing === 'burst' ? 0 : Math.floor(i * WAVE_TICKS / count);
    spawns.push({ tickOffset, kind, angle });
  }
  return { presetId: preset.id, phaseCenter, spawns };
}
