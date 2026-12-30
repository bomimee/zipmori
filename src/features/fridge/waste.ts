import { supabase } from '@/lib/supabase';
import { addDays, addMonths, formatDay, isCalendarDate, monthStart } from '@/shared/dates';
import { errorCode } from '@/shared/errors';
import { foodName } from './foodGuide';
import { fridgeErrorMessage } from './fridge';

/*
 * S24-N: what the household threw away, to look back on by the month and to buy less of (docs/FRIDGE_DB.md). The server
 * keeps the name and the day, and nobody's id.
 */
export type Waste = { id: string; title: string; thrown_on: string };
/** One food with each time it was thrown away, the latest first. */
export type WasteGroup = { name: string; entries: Waste[] };
/** How many months can be looked at. The server keeps one more, to compare the first of them with. */
export const reviewMonths = 12;
/** From this many times a food is one to buy less of. */
export const oftenTimes = 2;
/** How far back the shopping list looks. */
export const lateDays = 30;

const record = (value: unknown) => (value ?? {}) as Record<string, unknown>;
const text = (value: unknown) => (typeof value === 'string' ? value : '');
export function parseWaste(value: unknown): Waste[] {
  const rows = record(value).items;
  return (Array.isArray(rows) ? rows.map(record) : []).flatMap((row) => (text(row.id) && text(row.title) && isCalendarDate(text(row.thrown_on))
    ? [{ id: text(row.id), title: text(row.title), thrown_on: text(row.thrown_on) }] : []));
}

/** By food, "시금치 한 단" and "국내산 시금치 200g" being one, the one thrown away most first; of as many, the one thrown away last. */
export function groupWaste(waste: readonly Waste[]): WasteGroup[] {
  const groups = new Map<string, Waste[]>();
  for (const entry of waste) groups.set(foodName(entry.title), [...(groups.get(foodName(entry.title)) ?? []), entry]);
  return [...groups.values()].map((entries) => ({
    entries, name: entries.every(({ title }) => title === entries[0].title) ? entries[0].title : foodName(entries[0].title),
  })).sort((one, other) => other.entries.length - one.entries.length || other.entries[0].thrown_on.localeCompare(one.entries[0].thrown_on));
}
/** The month `back` months ago, 0 for this one: its first and last day, and the first day of the one before it. */
export function reviewMonth(today: string, back: number) {
  const first = addMonths(monthStart(today), -back);
  return { before: addMonths(first, -1), first, last: addDays(addMonths(first, 1), -1) };
}
/** "12월", or "2026년 12월" when it is not of this year. */
export const monthName = (day: string, today: string) => `${day.slice(0, 4) === today.slice(0, 4) ? '' : `${Number(day.slice(0, 4))}년 `}${Number(day.slice(5, 7))}월`;
/**
 * How the month stands beside the one before it. A month that is not over is not compared: only what the last one was is
 * said. Nothing is said when nothing was written down then, as nobody may have looked after it yet.
 */
export function compareText(count: number, before: number, name: string, over: boolean) {
  if (!before) return '';
  if (!over) return `${name}에는 ${before}개였어요.`;
  return count === before ? `${name}과 같아요.` : `${name}보다 ${Math.abs(count - before)}개 ${count < before ? '줄었어요' : '늘었어요'}.`;
}
const shownDays = 3;
/** The days of a food in words, the latest first: "어제, 12월 3일 (목) 외 2번". */
export function daysText(entries: readonly Waste[], today: string) {
  const more = entries.length - shownDays;
  return `${entries.slice(0, shownDays).map((entry) => formatDay(entry.thrown_on, today)).join(', ')}${more > 0 ? ` 외 ${more}번` : ''}`;
}

/** How many times each food was thrown away, for `wasteHint`. */
export const timesThrown = (waste: readonly Waste[]): ReadonlyMap<string, number> =>
  new Map(groupWaste(waste).map(({ entries }) => [foodName(entries[0].title), entries.length]));
/** Said beside a name on the shopping list of what was thrown away again and again lately; '' for the rest. */
export function wasteHint(title: string, times: ReadonlyMap<string, number>) {
  const count = times.get(foodName(title)) ?? 0;
  return count >= oftenTimes ? `최근 ${lateDays}일에 ${count}번 버렸어요` : '';
}

export const wasteErrorMessage = (error: unknown) => (errorCode(error) === 'PT404' ? '이미 지운 기록이에요.' : fridgeErrorMessage(error));
function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}
/** From one day to another, both included; at most two months. */
export async function getWaste({ householdId, from, to }: { householdId: string; from: string; to: string }): Promise<Waste[]> {
  const { data, error } = await requireSupabase().rpc('get_fridge_waste', { p_household_id: householdId, p_from: from, p_to: to });
  if (error) throw error;
  return parseWaste(data);
}
export async function removeWaste(input: { householdId: string; wasteId: string }, requestId: string): Promise<void> {
  const { error } = await requireSupabase().rpc('remove_fridge_waste', { p_request_id: requestId, p_household_id: input.householdId, p_waste_id: input.wasteId });
  if (error) throw error;
}
