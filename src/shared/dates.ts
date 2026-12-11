// Calendar helpers shared by features. Household dates are YYYY-MM-DD in Asia/Seoul (D-04), which
// has no daylight saving, so the household day is UTC+9.
const householdOffsetMs = 9 * 60 * 60 * 1000;

/** Today in the household time zone. */
export function householdToday(now = new Date()) {
  return new Date(now.getTime() + householdOffsetMs).toISOString().slice(0, 10);
}

export function addDays(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** A real calendar date written as YYYY-MM-DD. */
export function isCalendarDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1900 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** A wall-clock time written as HH:MM (00:00~23:59). */
export const isClockTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** A moment in the household time zone, such as "12월 11일 09:30". */
export function householdMoment(iso: string) {
  const local = new Date(new Date(iso).getTime() + householdOffsetMs);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${local.getUTCMonth() + 1}월 ${local.getUTCDate()}일 ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}
