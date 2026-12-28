/** Calendar dates are plain "YYYY-MM-DD" strings so that no time zone can shift a due date. */
export type IsoDate = string;

const DAY = 86_400_000;
const ms = (d: IsoDate) => {
  const [y, m, day] = d.split("-").map(Number);
  return Date.UTC(y, m - 1, day);
};
export const fromMs = (t: number): IsoDate => new Date(t).toISOString().slice(0, 10);

/** Nigeria observes UTC+1 all year. */
export const lagosToday = (now: Date = new Date()): IsoDate => fromMs(now.getTime() + 3_600_000);
export const toDbDate = (d: IsoDate): Date => new Date(ms(d));
export const fromDbDate = (d: Date): IsoDate => d.toISOString().slice(0, 10);

export const addDays = (d: IsoDate, n: number): IsoDate => fromMs(ms(d) + n * DAY);
export const daysBetween = (a: IsoDate, b: IsoDate): number => Math.round((ms(b) - ms(a)) / DAY);

/** Adds months, clamping to the month end (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(d: IsoDate, n: number): IsoDate {
  const [y, m, day] = d.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return fromMs(Date.UTC(y, m - 1 + n, Math.min(day, last)));
}

export function monthsBetween(a: IsoDate, b: IsoDate): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return (by - ay) * 12 + (bm - am) - (bd < ad ? 1 : 0);
}

export const ageOn = (dob: IsoDate, on: IsoDate): number => Math.floor(monthsBetween(dob, on) / 12);

export function isValidDate(d: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(ms(d)) && fromMs(ms(d)) === d;
}

export type DueDateConvention = "NEXT_BUSINESS_DAY" | "PREVIOUS_BUSINESS_DAY" | "UNADJUSTED";

/** Moves a due date off weekends and configured public holidays. */
export function adjustDueDate(d: IsoDate, convention: DueDateConvention, holidays: ReadonlySet<IsoDate> = new Set()): IsoDate {
  if (convention === "UNADJUSTED") return d;
  const step = convention === "NEXT_BUSINESS_DAY" ? 1 : -1;
  let out = d;
  for (let i = 0; i < 31; i++) {
    const dow = new Date(ms(out)).getUTCDay();
    if (dow !== 0 && dow !== 6 && !holidays.has(out)) return out;
    out = addDays(out, step);
  }
  return out;
}

/** Next occurrence of a salary day-of-month strictly after `from`. */
export function nextMonthlyDay(from: IsoDate, day: number): IsoDate {
  const [y, m] = from.split("-").map(Number);
  for (let i = 0; i < 3; i++) {
    const last = new Date(Date.UTC(y, m + i, 0)).getUTCDate();
    const candidate = fromMs(Date.UTC(y, m - 1 + i, Math.min(day, last)));
    if (candidate > from) return candidate;
  }
  return addMonths(from, 1);
}
