/** All money is integer kobo held in a JS number, which is exact up to about ₦90 trillion. */
export type Kobo = number;

export function assertKobo(value: number, label = "amount"): Kobo {
  if (!Number.isSafeInteger(value)) throw new RangeError(`${label} must be a whole number of kobo`);
  return value;
}

export const naira = (n: number): Kobo => assertKobo(Math.round(n * 100));
export const toNaira = (k: Kobo): number => k / 100;

/** Multiply by basis points, rounding half up to the nearest kobo. */
export const applyBps = (k: Kobo, bps: number): Kobo => assertKobo(Math.round((k * bps) / 10_000));

export const ratioBps = (part: Kobo, whole: Kobo): number =>
  whole <= 0 ? (part > 0 ? 1_000_000 : 0) : Math.round((part / whole) * 10_000);

export const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

const whole = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "₦30,000" for whole naira, "₦30,000.55" otherwise. */
export function formatNaira(k: Kobo, symbol = "₦"): string {
  const sign = k < 0 ? "-" : "";
  const abs = Math.abs(k);
  return sign + symbol + (abs % 100 === 0 ? whole.format(abs / 100) : exact.format(abs / 100));
}

export const formatPercent = (bps: number): string => `${Number((bps / 100).toFixed(2))}%`;
