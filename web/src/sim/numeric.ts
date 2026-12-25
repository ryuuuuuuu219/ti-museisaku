/** Scientific floating point. No display rounding feeds back into state. */
export interface Magnitude { readonly m: number; readonly e: number }
export function magnitude(m: number, e = 0): Magnitude {
  if (!Number.isFinite(m) || m < 0 || !Number.isSafeInteger(e)) throw new RangeError('Unsupported numeric input');
  if (m === 0) return Object.freeze({ m: 0, e: 0 });
  const parts = m.toExponential().split('e');
  const shift = Number(parts[1]);
  let mantissa = Number(parts[0]);
  let exponent = e + shift;
  if (mantissa >= 10) { mantissa /= 10; exponent++; }
  if (!Number.isSafeInteger(exponent)) throw new RangeError('Numeric exponent needs a wider implementation; no gameplay cap applied');
  return Object.freeze({ m: mantissa, e: exponent });
}
export const ZERO = magnitude(0);
export function power10(x: number): Magnitude {
  if (!Number.isFinite(x)) throw new RangeError('Invalid exponent');
  const e = Math.floor(x); return magnitude(10 ** (x - e), e);
}
export function multiply(a: Magnitude, b: Magnitude): Magnitude { return magnitude(a.m * b.m, a.e + b.e); }
export function compare(a: Magnitude, b: Magnitude): number {
  if (a.m === 0 || b.m === 0) return a.m === b.m ? 0 : a.m === 0 ? -1 : 1;
  return a.e === b.e ? Math.sign(a.m - b.m) : Math.sign(a.e - b.e);
}
export function add(a: Magnitude, b: Magnitude): Magnitude {
  if (!a.m) return b; if (!b.m) return a;
  const e = Math.max(a.e, b.e); return magnitude(a.m * 10 ** (a.e - e) + b.m * 10 ** (b.e - e), e);
}
export function subtract(a: Magnitude, b: Magnitude): Magnitude {
  if (compare(a,b) <= 0) return ZERO;
  if (!b.m) return a;
  return magnitude(a.m - b.m * 10 ** (b.e - a.e), a.e);
}
export function minimum(a: Magnitude, b: Magnitude): Magnitude { return compare(a,b) < 0 ? a : b; }
/** Engineering notation: exponent in steps of 3, fixed 000.000 display. */
export function formatMagnitude(a: Magnitude): string {
  if (!a.m) return '000.000×10^0';
  // Use the remainder instead of multiplying a near-limit exponent by 1/3.
  const remainder = ((a.e % 3) + 3) % 3;
  let exponent = BigInt(a.e) - BigInt(remainder);
  let displayed = (a.m * 10 ** remainder).toFixed(3);
  if (Number(displayed) >= 1000) {
    displayed = '1.000';
    exponent += 3n;
  }
  return `${displayed.padStart(7, '0')}×10^${exponent}`;
}
export function encodeMagnitude(a: Magnitude): { mantissa: string; exponent: number } { return { mantissa: a.m.toString(), exponent: a.e }; }
export function decodeMagnitude(a: { mantissa: string; exponent: number }): Magnitude {
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(a.mantissa)) throw new Error('Invalid mantissa');
  const m = Number(a.mantissa);
  if (!Number.isSafeInteger(a.exponent) || !Number.isFinite(m) || (m !== 0 && (m < 1 || m >= 10)) || (m === 0 && a.exponent !== 0)) throw new Error('Noncanonical magnitude');
  return Object.freeze({m,e:a.exponent});
}
