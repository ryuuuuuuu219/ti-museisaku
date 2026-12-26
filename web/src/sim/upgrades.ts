import { upgradeCatalog, type CombatLevels, type UpgradeKey } from './catalog';
import type { ReactionKind } from './battle';

/**
 * Purchasable upgrade fields (phase04 / K09, phase09 / K17).
 * Sources: めも/03_強化要素/01_強化共通ルールと試算条件.txt (tower 3,
 * base shot 8, attribute = reaction coefficient + 9 reaction multipliers,
 * all bought outside runs), 02_タワー.txt, 03_ベースショット.txt (A01 a/b
 * caps), 04_属性と反応係数.txt (U22 independent a/b, N07 quench),
 * 05_敵ステータス干渉.txt (HP / capacity correction, S01 integrated rate),
 * 06_QoL.txt (S02 time multiplier), 07_強化コスト.txt (common cost
 * 100*10^(level/100)).
 * Provisional readings (phase09, reported for confirmation):
 * - The S01 enchant rate and the Au20 cargo overspawn rate share one a/b
 *   pair (enchantA/enchantB, stored since phase04); whether the two items
 *   share levels or are independent is undecided (Q16), so one purchase
 *   item drives both judgments, as before.
 * - Interference and QoL levels have no stated cap in the memo; the
 *   formulas cap themselves (-99.9% correction, time multiplier max 10).
 * - The ^(2/3) interference candidate (N62) is not adopted; the existing
 *   formula is used as-is.
 */

export const REACTION_KINDS: readonly ReactionKind[] = [
  'water', 'fire', 'lightning',
  'water>fire', 'fire>water', 'fire>lightning',
  'lightning>fire', 'lightning>water', 'water>lightning',
];

export const REACTION_LABELS: Readonly<Record<ReactionKind, string>> = {
  water: '水単属性',
  fire: '火単属性',
  lightning: '雷単属性',
  'water>fire': '水＞火（水蒸気爆発）',
  'fire>water': '火＞水（急冷破砕）',
  'fire>lightning': '火＞雷（プラズマ化）',
  'lightning>fire': '雷＞火（引火）',
  'lightning>water': '雷＞水（感電伝導）',
  'water>lightning': '水＞雷（電気分解）',
};

/** N07: quench takes no multiplier m, so its multiplier upgrade has no effect. */
export const QUENCH_DISABLED_REASON = '急冷破砕には反応時ダメージ倍率が掛からないため、効果がなく購入できません';

export type UpgradeGroup = 'タワー' | 'ベースショット' | '属性' | '敵ステータス干渉' | 'QoL';

export interface UpgradeField {
  readonly id: string;
  readonly name: string;
  readonly group: UpgradeGroup;
  /** Level cap where the memo states one (A01 a/b); null = no stated cap. */
  readonly cap: number | null;
  readonly disabledReason: string | null;
}

const TOWER_KEYS: readonly UpgradeKey[] = ['healthLevel', 'recoveryLevel', 'rangeLevel'];

export const UPGRADE_FIELDS: readonly UpgradeField[] = Object.freeze([
  ...upgradeCatalog.map(([key, name, cap]): UpgradeField => ({
    id: key,
    name,
    group: TOWER_KEYS.includes(key) ? 'タワー' : 'ベースショット',
    cap,
    disabledReason: null,
  })),
  { id: 'reactionCoefficientLevel', name: '反応係数', group: '属性', cap: null, disabledReason: null },
  ...REACTION_KINDS.flatMap((kind): UpgradeField[] => ([
    {
      id: `reaction.${kind}.a`,
      name: `反応時倍率 ${REACTION_LABELS[kind]} a`,
      group: '属性',
      cap: null,
      disabledReason: kind === 'fire>water' ? QUENCH_DISABLED_REASON : null,
    },
    {
      id: `reaction.${kind}.b`,
      name: `反応時倍率 ${REACTION_LABELS[kind]} b`,
      group: '属性',
      cap: null,
      disabledReason: kind === 'fire>water' ? QUENCH_DISABLED_REASON : null,
    },
  ])),
  { id: 'interferenceHpA', name: 'HP補正 a', group: '敵ステータス干渉', cap: null, disabledReason: null },
  { id: 'interferenceHpB', name: 'HP補正 b', group: '敵ステータス干渉', cap: null, disabledReason: null },
  { id: 'interferenceCapacityA', name: '属性キャパシティ補正 a', group: '敵ステータス干渉', cap: null, disabledReason: null },
  { id: 'interferenceCapacityB', name: '属性キャパシティ補正 b', group: '敵ステータス干渉', cap: null, disabledReason: null },
  { id: 'enchantA', name: '属性エンチャント／貨物船オーバースポーン率 a', group: '敵ステータス干渉', cap: null, disabledReason: null },
  { id: 'enchantB', name: '属性エンチャント／貨物船オーバースポーン率 b', group: '敵ステータス干渉', cap: null, disabledReason: null },
  { id: 'timeA', name: 'タイムスケール a', group: 'QoL', cap: null, disabledReason: null },
  { id: 'timeB', name: 'タイムスケール b', group: 'QoL', cap: null, disabledReason: null },
]);

export function upgradeField(id: string): UpgradeField | undefined {
  return UPGRADE_FIELDS.find(f => f.id === id);
}

/** All stored level fields; every field is purchasable since phase09. */
export const LEVEL_FIELD_IDS: readonly string[] = Object.freeze(
  UPGRADE_FIELDS.map(f => f.id),
);

export type LevelMap = Readonly<Record<string, number>>;

export function defaultLevels(): Record<string, number> {
  return Object.fromEntries(LEVEL_FIELD_IDS.map(id => [id, 0]));
}

/** Validate a stored level map; missing fields default to 0, invalid values throw. */
export function validateLevels(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('levels must be an object');
  const source = raw as Record<string, unknown>;
  const levels = defaultLevels();
  for (const id of LEVEL_FIELD_IDS) {
    const value = source[id];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error(`invalid level ${id}`);
    const cap = upgradeField(id)?.cap ?? null;
    if (cap !== null && (value as number) > cap) throw new Error(`level ${id} exceeds cap ${cap}`);
    levels[id] = value as number;
  }
  return levels;
}

export function combatLevelsFrom(levels: LevelMap): CombatLevels {
  return Object.fromEntries(
    upgradeCatalog.map(([key]) => [key, levels[key] ?? 0]),
  ) as Record<UpgradeKey, number>;
}

export function reactionLevelsFrom(
  levels: LevelMap,
): Readonly<Partial<Record<ReactionKind, readonly [number, number]>>> {
  return Object.fromEntries(
    REACTION_KINDS.map(kind => [kind, [levels[`reaction.${kind}.a`] ?? 0, levels[`reaction.${kind}.b`] ?? 0]]),
  );
}
