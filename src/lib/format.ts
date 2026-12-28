import { fromDbDate, type IsoDate } from "@/domain/dates";

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const time = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });
/** Calendar dates (due dates, birthdays). */
export const showDate = (d: Date | IsoDate | null | undefined): string => (d ? day.format(new Date(`${typeof d === "string" ? d.slice(0, 10) : fromDbDate(d)}T00:00:00Z`)) : "");
/** Moments, shown in Lagos time. */
export const showTime = (d: Date | string | null | undefined): string => (d ? time.format(new Date(d)) : "");
