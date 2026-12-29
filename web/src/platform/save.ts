import { decodeMagnitude, encodeMagnitude, type Magnitude } from '../sim/numeric';
import { createProfile, profileEquipment, type Profile } from '../sim/profile';
import { validateLevels } from '../sim/upgrades';
import { SLOT_COUNT, validateEquipment, WEAPON_ENTRIES, WEAPON_STAT_FIELDS, type WeaponInstance } from '../sim/weapons';

/**
 * Save persistence (phase04 / K09, N15, N61).
 * - localStorage main + backup slots. Before overwriting, the previous valid
 *   main is copied to backup. A corrupt main recovers from the backup; when
 *   neither is readable the load reports 'corrupt' and never silently resets.
 * - Magnitudes are stored as mantissa (round-trippable decimal string) +
 *   integer exponent. Display rounding never feeds back into stored values.
 * - A checksum detects tampering/corruption beyond JSON syntax.
 * Export/import use the same serialized form as the main slot.
 * Format v3 (2026-12-29 branch/zanpa revision): branch reach radius was
 * abolished, split angle range narrowed, zanpa range ratio replaced by
 * lifetime. Old saves (v2 and earlier) are not migrated; load()
 * initializes a fresh profile (owner decision).
 */

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const SAVE_MAIN_KEY = 'reaction-td.save.v1';
export const SAVE_BACKUP_KEY = 'reaction-td.save.v1.backup';
export const SAVE_FORMAT = 'reaction-td-save';
export const SAVE_VERSION = 3;

function checksum(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function serializeWeapon(instance: WeaponInstance): unknown {
  return {
    id: instance.id,
    entryId: instance.entryId,
    element: instance.element,
    points: instance.points,
    stats: { ...instance.stats },
    linkedSlot: instance.linkedSlot,
    decoration: instance.decoration,
  };
}

export function serializeProfile(profile: Profile): string {
  const body = {
    version: profile.version,
    currency: encodeMagnitude(profile.currency),
    sellMultiplier: encodeMagnitude(profile.sellMultiplier),
    inventory: profile.inventory.map(serializeWeapon),
    equipment: [...profile.equipment],
    levels: { ...profile.levels },
    nextInstanceId: profile.nextInstanceId,
    nextRunSerial: profile.nextRunSerial,
    settledTransactions: [...profile.settledTransactions],
  };
  const bodyText = JSON.stringify(body);
  return JSON.stringify({
    format: SAVE_FORMAT,
    version: SAVE_VERSION,
    checksum: checksum(bodyText),
    profile: body,
  }, null, 2);
}

function parseMagnitude(raw: unknown, field: string): Magnitude {
  if (!raw || typeof raw !== 'object') throw new Error(`invalid ${field}`);
  const { mantissa, exponent } = raw as { mantissa?: unknown; exponent?: unknown };
  if (typeof mantissa !== 'string' || typeof exponent !== 'number') throw new Error(`invalid ${field}`);
  return decodeMagnitude({ mantissa, exponent });
}

function parseWeapon(raw: unknown): WeaponInstance {
  if (!raw || typeof raw !== 'object') throw new Error('invalid weapon instance');
  const w = raw as Record<string, unknown>;
  const entry = WEAPON_ENTRIES.find(e => e.id === w.entryId);
  if (!entry) throw new Error(`unknown weapon entry ${String(w.entryId)}`);
  if (!Number.isSafeInteger(w.id) || (w.id as number) < 1) throw new Error('invalid weapon id');
  if (w.element !== 'water' && w.element !== 'fire' && w.element !== 'lightning') throw new Error('invalid weapon element');
  if (typeof w.points !== 'number' || !Number.isFinite(w.points) || w.points < 0) throw new Error('invalid weapon points');
  if (!w.stats || typeof w.stats !== 'object' || Array.isArray(w.stats)) throw new Error('invalid weapon stats');
  const rawStats = w.stats as Record<string, unknown>;
  const stats: Record<string, number> = {};
  for (const f of WEAPON_STAT_FIELDS[entry.id]) {
    const v = rawStats[f.key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < f.min || v > f.max
      || (f.integer && !Number.isInteger(v))) throw new Error(`invalid weapon stat ${f.key}`);
    stats[f.key] = v;
  }
  if (w.linkedSlot !== null && (!Number.isInteger(w.linkedSlot) || (w.linkedSlot as number) < 1 || (w.linkedSlot as number) > SLOT_COUNT)) {
    throw new Error('invalid linked slot');
  }
  if (w.decoration !== null && typeof w.decoration !== 'string') throw new Error('invalid decoration');
  return Object.freeze({
    id: w.id as number,
    entryId: entry.id,
    element: w.element,
    points: w.points,
    stats: Object.freeze(stats),
    linkedSlot: w.linkedSlot as number | null,
    decoration: w.decoration as string | null,
  });
}

/** Parse and fully validate a serialized save. Throws on any inconsistency. */
export function parseProfile(text: string): Profile {
  const data = JSON.parse(text) as Record<string, unknown>;
  if (!data || typeof data !== 'object') throw new Error('save is not an object');
  if (data.format !== SAVE_FORMAT) throw new Error('unknown save format');
  if (data.version !== SAVE_VERSION) throw new Error(`unsupported save version ${String(data.version)}`);
  const body = data.profile as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object') throw new Error('save profile missing');
  if (data.checksum !== checksum(JSON.stringify(body))) throw new Error('save checksum mismatch');
  if (body.version !== 1) throw new Error('unsupported profile version');
  if (!Array.isArray(body.inventory)) throw new Error('invalid inventory');
  const inventory = body.inventory.map(parseWeapon);
  const ids = new Set(inventory.map(w => w.id));
  if (ids.size !== inventory.length) throw new Error('duplicate weapon instance id');
  if (!Array.isArray(body.equipment) || body.equipment.length !== SLOT_COUNT
    || body.equipment.some(id => id !== null && !ids.has(id as number))) throw new Error('invalid equipment');
  if (!Number.isSafeInteger(body.nextInstanceId) || (body.nextInstanceId as number) < 1) throw new Error('invalid nextInstanceId');
  if (!Number.isSafeInteger(body.nextRunSerial) || (body.nextRunSerial as number) < 1) throw new Error('invalid nextRunSerial');
  if (!Array.isArray(body.settledTransactions)
    || body.settledTransactions.some(t => typeof t !== 'string')) throw new Error('invalid settledTransactions');
  const profile: Profile = Object.freeze({
    version: 1,
    currency: parseMagnitude(body.currency, 'currency'),
    sellMultiplier: parseMagnitude(body.sellMultiplier, 'sellMultiplier'),
    inventory,
    equipment: body.equipment as (number | null)[],
    levels: validateLevels(body.levels),
    nextInstanceId: Math.max(body.nextInstanceId as number, ...inventory.map(w => w.id + 1), 1),
    nextRunSerial: body.nextRunSerial as number,
    settledTransactions: body.settledTransactions as string[],
  });
  const errors = validateEquipment(profileEquipment(profile));
  if (errors.length) throw new Error(`invalid equipment: ${errors.join('; ')}`);
  return profile;
}

export type LoadStatus = 'new' | 'loaded' | 'recovered' | 'corrupt';
export interface LoadResult {
  readonly profile: Profile | null;
  readonly status: LoadStatus;
  readonly message: string;
}

export interface SaveResult {
  readonly ok: boolean;
  readonly message: string;
}

export class SaveStore {
  constructor(private readonly storage: StorageLike) {}

  load(): LoadResult {
    let main: string | null = null;
    let backup: string | null = null;
    try {
      main = this.storage.getItem(SAVE_MAIN_KEY);
      backup = this.storage.getItem(SAVE_BACKUP_KEY);
    } catch (error) {
      return { profile: null, status: 'corrupt', message: `保存データを読めません: ${String(error)}` };
    }
    if (main === null && backup === null) {
      return { profile: createProfile(), status: 'new', message: '新しい保存データを作成しました' };
    }
    // Pre-v3 saves are initialized, not migrated
    // (2026-12-29 owner decision). Only a recognizable old-format save
    // takes this path; corruption still reports 'corrupt' below.
    const isOldFormat = (text: string | null): boolean => {
      if (text === null) return false;
      try {
        const data = JSON.parse(text) as Record<string, unknown>;
        return data?.format === SAVE_FORMAT && typeof data.version === 'number' && data.version < SAVE_VERSION;
      } catch { return false; }
    };
    if ((main === null || isOldFormat(main)) && (backup === null || isOldFormat(backup))) {
      return { profile: createProfile(), status: 'new', message: '旧形式の保存データを初期化しました' };
    }
    if (main !== null) {
      try {
        return { profile: parseProfile(main), status: 'loaded', message: '保存データを読み込みました' };
      } catch {
        // fall through to backup recovery
      }
    }
    if (backup !== null) {
      try {
        const profile = parseProfile(backup);
        // Restore main from the last known-good backup (N15).
        try { this.storage.setItem(SAVE_MAIN_KEY, backup); } catch { /* reported via message */ }
        return { profile, status: 'recovered', message: '保存データが破損していたため、直前の正常バックアップから復旧しました' };
      } catch {
        // fall through to corrupt
      }
    }
    return {
      profile: null,
      status: 'corrupt',
      message: '保存データとバックアップの両方が破損しています。黙って初期化はしません。エクスポート済みデータのインポートか、明示的な初期化を選んでください',
    };
  }

  save(profile: Profile): SaveResult {
    const text = serializeProfile(profile);
    try {
      const current = this.storage.getItem(SAVE_MAIN_KEY);
      if (current !== null && current !== text) {
        try {
          parseProfile(current);
          this.storage.setItem(SAVE_BACKUP_KEY, current);
        } catch {
          // Current main is already corrupt; keep the older backup intact.
        }
      }
      this.storage.setItem(SAVE_MAIN_KEY, text);
      const written = this.storage.getItem(SAVE_MAIN_KEY);
      if (written !== text) throw new Error('write verification failed');
      parseProfile(written);
      return { ok: true, message: '保存しました' };
    } catch (error) {
      return { ok: false, message: `保存に失敗しました（再試行できます）: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  exportText(profile: Profile): string {
    return serializeProfile(profile);
  }

  importText(text: string): Profile {
    return parseProfile(text);
  }
}

/** localStorage adapter; access itself can throw in some browser settings. */
export function localStorageLike(): StorageLike {
  return {
    getItem: key => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
    removeItem: key => window.localStorage.removeItem(key),
  };
}
