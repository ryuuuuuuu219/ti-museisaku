/** Exact finite-decimal arithmetic; transcendental formula inputs remain approximations. */
export interface Magnitude {
  /** Approximate normalized projection, for zero checks/legacy display only. */
  readonly m: number;
  readonly e: number;
  /** Value = coefficient * 10^scale. JSON-safe, no hidden binary64 remainder. */
  readonly coefficient: string;
  readonly scale: number;
}
/** Work/memory guard, NOT a gameplay cap. Exceeding it raises an explicit error. */
export const MAX_DECIMAL_DIGITS = 100_000;
export class NumericCapacityError extends RangeError {}
function safeExponent(e: number): number {
  if (!Number.isSafeInteger(e)) throw new NumericCapacityError('Numeric exponent exceeds implementation capacity; value was not clamped');
  return e;
}
function canonical(coefficient: string, scale: number): Magnitude {
  if (!/^\d+$/.test(coefficient)) throw new RangeError('Invalid decimal coefficient');
  if (coefficient.length > MAX_DECIMAL_DIGITS) throw new NumericCapacityError('Exact decimal exceeds work budget; no digits were discarded');
  let digits = coefficient.replace(/^0+/, '');
  if (!digits) return Object.freeze({ m: 0, e: 0, coefficient: '0', scale: 0 });
  const stripped = digits.replace(/0+$/, '');
  scale = safeExponent(scale + digits.length - stripped.length);
  digits = stripped;
  const e = safeExponent(scale + digits.length - 1);
  const m = Number(digits.length === 1 ? digits : `${digits[0]}.${digits.slice(1)}`);
  return Object.freeze({ m, e, coefficient: digits, scale });
}
export function decimal(text: string): Magnitude {
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(text);
  if (!match) throw new RangeError('Invalid nonnegative decimal');
  const fraction = match[2] ?? '';
  return canonical(match[1]! + fraction, safeExponent(Number(match[3] ?? 0) - fraction.length));
}
export function magnitude(m: number, e = 0): Magnitude {
  if (!Number.isFinite(m) || m < 0) throw new RangeError('Invalid magnitude');
  safeExponent(e);
  const n = decimal(m.toString());
  return n.m === 0 ? n : canonical(n.coefficient, safeExponent(n.scale + e));
}
export const ZERO = magnitude(0);
export function power10(x: number): Magnitude {
  if (!Number.isFinite(x)) throw new RangeError('Invalid exponent');
  const e = Math.floor(x);
  return magnitude(10 ** (x - e), e);
}
export function multiply(a: Magnitude, b: Magnitude): Magnitude {
  if (!a.m || !b.m) return ZERO;
  if (a.coefficient.length + b.coefficient.length - 1 > MAX_DECIMAL_DIGITS) throw new NumericCapacityError('Exact product exceeds work budget');
  return canonical((BigInt(a.coefficient) * BigInt(b.coefficient)).toString(), safeExponent(a.scale + b.scale));
}
export function compare(a: Magnitude, b: Magnitude): number {
  if (!a.m || !b.m) return a.m === b.m ? 0 : a.m === 0 ? -1 : 1;
  if (a.e !== b.e) return a.e < b.e ? -1 : 1;
  const length = Math.max(a.coefficient.length, b.coefficient.length);
  const left = a.coefficient.padEnd(length, '0'), right = b.coefficient.padEnd(length, '0');
  return left === right ? 0 : left < right ? -1 : 1;
}
function aligned(a: Magnitude, b: Magnitude): readonly [bigint, bigint, number] {
  const scale = Math.min(a.scale, b.scale);
  const da = a.scale - scale, db = b.scale - scale;
  if (da + a.coefficient.length > MAX_DECIMAL_DIGITS || db + b.coefficient.length > MAX_DECIMAL_DIGITS) throw new NumericCapacityError('Exact alignment exceeds work budget; small value was not discarded');
  return [BigInt(a.coefficient) * 10n ** BigInt(da), BigInt(b.coefficient) * 10n ** BigInt(db), scale];
}
export function add(a: Magnitude, b: Magnitude): Magnitude {
  if (!a.m) return b; if (!b.m) return a;
  const [left, right, scale] = aligned(a, b);
  return canonical((left + right).toString(), scale);
}
/** Nonnegative subtraction, used for HP. Purchases check affordability first. */
export function subtract(a: Magnitude, b: Magnitude): Magnitude {
  if (compare(a, b) <= 0) return ZERO;
  if (!b.m) return a;
  const [left, right, scale] = aligned(a, b);
  return canonical((left - right).toString(), scale);
}
export function minimum(a: Magnitude, b: Magnitude): Magnitude { return compare(a, b) < 0 ? a : b; }
export function purchase(balance: Magnitude, price: Magnitude): { readonly purchased: boolean; readonly balance: Magnitude } {
  return compare(balance, price) < 0 ? { purchased: false, balance } : { purchased: true, balance: subtract(balance, price) };
}
const POSITIVE_PREFIXES = ['', 'k', 'M', 'G', 'T', 'P', 'E', 'Z', 'Y', 'R', 'Q'] as const;
const NEGATIVE_PREFIXES = ['', 'm', 'μ', 'n', 'p', 'f', 'a', 'z', 'y', 'r', 'q'] as const;
/**
 * SI prefix for a display exponent (a multiple of 3), per the owner's
 * 2026-12-28 request. Beyond quetta (10^30) / quecto (10^-30) the Q/q
 * repeats and the remainder takes its own prefix: 10^39 -> QG,
 * 10^84 -> QQY, 10^-39 -> qn. Reading awaiting confirmation.
 */
function exponentPrefix(exponent: bigint): string {
  if (exponent === 0n) return '';
  const table = exponent > 0n ? POSITIVE_PREFIXES : NEGATIVE_PREFIXES;
  const absolute = exponent > 0n ? exponent : -exponent;
  const repeats = absolute / 30n;
  const remainder = Number(absolute % 30n);
  return table[10]!.repeat(Number(repeats)) + table[remainder / 3]!;
}
/** Round decimal digits only for display; exponent increments in threes. */
export function formatMagnitude(a: Magnitude): string {
  if (!a.m) return '000.000';
  const remainder = ((a.e % 3) + 3) % 3;
  let exponent = BigInt(a.e) - BigInt(remainder);
  const retained = remainder + 4;
  const digits = a.coefficient.padEnd(retained + 1, '0');
  let thousandths = BigInt(digits.slice(0, retained));
  if (digits[retained]! >= '5') thousandths++;
  if (thousandths >= 1_000_000n) { thousandths = 1000n; exponent += 3n; }
  return `${(thousandths / 1000n).toString().padStart(3, '0')}.${(thousandths % 1000n).toString().padStart(3, '0')}${exponentPrefix(exponent)}`;
}
export function encodeMagnitude(a: Magnitude): { mantissa: string; exponent: number } {
  const c = a.coefficient;
  return { mantissa: c.length === 1 ? c : `${c[0]}.${c.slice(1)}`, exponent: a.e };
}
export function decodeMagnitude(a: { mantissa: string; exponent: number }): Magnitude {
  if (!/^(?:0|[1-9](?:\.\d+)?)$/.test(a.mantissa) || !Number.isSafeInteger(a.exponent)) throw new Error('Invalid canonical magnitude');
  if (a.mantissa === '0' && a.exponent !== 0) throw new Error('Noncanonical zero');
  const n = decimal(a.mantissa);
  return canonical(n.coefficient, safeExponent(n.scale + a.exponent));
}
