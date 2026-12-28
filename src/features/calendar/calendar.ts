import { consumableStatusLabels, type ConsumableStatus } from '@/features/consumables/consumables';
import { deadlineCategoryLabels, deadlineStatusText, visibilityBadge, type DeadlineCategory, type DeadlineStatus, type Visibility } from '@/features/deadlines/deadlines';
import { memberLabel } from '@/features/household/members';
import { assigneeSummary, statusText, type TaskStatus } from '@/features/tasks/tasks';
import { fillTaskOccurrences } from '@/features/tasks/repeat';
import { commonErrorMessage } from '@/shared/errors';
import { addDays, addMonths, monthStart, weekStart } from '@/shared/dates';
import { supabase } from '@/lib/supabase';

export const calendarKinds = ['TASK', 'CONSUMABLE', 'DEADLINE'] as const;
export type CalendarKind = (typeof calendarKinds)[number];
/** The kinds as the filter offers them: the server reads a birthday as a deadline (S23-F). */
export const calendarKindLabels: Record<CalendarKind, string> = { TASK: '집안일', CONSUMABLE: '교체', DEADLINE: '만료·생일' };
/** What a day shows and counts: a birthday is its own mark, apart from the expiries. */
export const calendarMarks = ['TASK', 'CONSUMABLE', 'DEADLINE', 'BIRTHDAY'] as const;
export type CalendarMark = (typeof calendarMarks)[number];
export const calendarMarkLabels: Record<CalendarMark, string> = { TASK: '집안일', CONSUMABLE: '교체', DEADLINE: '만료', BIRTHDAY: '생일' };
export const markOf = (event: Pick<CalendarEvent, 'kind' | 'category'>): CalendarMark =>
  (event.kind === 'DEADLINE' && event.category === 'BIRTHDAY' ? 'BIRTHDAY' : event.kind);
export const calendarModes = ['MONTH', 'WEEK'] as const;
export type CalendarMode = (typeof calendarModes)[number];
export const calendarModeLabels: Record<CalendarMode, string> = { MONTH: '월', WEEK: '주' };
/** The server reads at most 42 days at once (a month grid); repeat occurrences are filled up to a year ahead (D-06). */
export const maxCalendarSpan = 42;
export const repeatFillDays = 365;

/** CAL001_EventList row: a task occurrence, a consumable's next replacement or a deadline's current expiry. */
export type CalendarEvent = {
  kind: CalendarKind; id: string; title: string; event_date: string; event_time: string | null;
  status: TaskStatus | ConsumableStatus | DeadlineStatus; late: boolean; assignees: string[];
  item_name: string | null; category: DeadlineCategory | null; visibility: Visibility | null; repeating: boolean;
};
export type CalendarFilters = { kinds: CalendarKind[]; assignee: string | null };
export const defaultCalendarFilters: CalendarFilters = { kinds: [...calendarKinds], assignee: null };

// The month grid itself lives with the shared date helpers (S23-A: the date picker draws the same grid).
export { monthStart, monthWeeks, weekdayLabels, weekStart } from '@/shared/dates';

/** The days a view reads: the whole month, or the Monday-to-Sunday week holding `day`. */
export function calendarRange(mode: CalendarMode, day: string) {
  if (mode === 'WEEK') return { from: weekStart(day), to: addDays(weekStart(day), 6) };
  const from = monthStart(day);
  return { from, to: addDays(addMonths(from, 1), -1) };
}

/** CAL001_BTN_Prev/Next: the same weekday a week away, or the same date a month away (clamped to the month's end). */
export const shiftDay = (mode: CalendarMode, day: string, step: -1 | 1) => (mode === 'WEEK' ? addDays(day, 7 * step) : addMonths(day, step));

export const weekDays = (day: string) => Array.from({ length: 7 }, (_, offset) => addDays(weekStart(day), offset));

export const periodTitle = (mode: CalendarMode, day: string) => {
  const [year, month] = day.split('-').map(Number);
  if (mode === 'MONTH') return `${year}년 ${month}월`;
  const { from, to } = calendarRange('WEEK', day);
  const label = (value: string) => `${Number(value.slice(5, 7))}월 ${Number(value.slice(8, 10))}일`;
  return `${label(from)} ~ ${label(to)}`;
};

/** CAL001_MonthSummary: how many of each mark fall on each day. */
export function dayCounts(events: readonly CalendarEvent[]) {
  const counts = new Map<string, Record<CalendarMark, number>>();
  for (const event of events) {
    const entry = counts.get(event.event_date) ?? { TASK: 0, CONSUMABLE: 0, DEADLINE: 0, BIRTHDAY: 0 };
    entry[markOf(event)] += 1;
    counts.set(event.event_date, entry);
  }
  return counts;
}
/** A day cell read aloud: "12월 11일 목요일, 오늘, 집안일 2개, 만료 1개, 생일 1개" or "…, 일정 없음". */
export function dayCellLabel(day: string, today: string, counts: Record<CalendarMark, number> | undefined) {
  const date = new Date(`${day}T00:00:00Z`);
  const weekday = ['일', '월', '화', '수', '목', '금', '토'][date.getUTCDay()];
  const parts = calendarMarks.filter((mark) => counts?.[mark]).map((mark) => `${calendarMarkLabels[mark]} ${counts?.[mark]}개`);
  return [`${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일 ${weekday}요일`, day === today && '오늘', ...(parts.length ? parts : ['일정 없음'])]
    .filter(Boolean).join(', ');
}

/** S24-A: a task more than one person takes on, as the tasks tab's 공동 집안일. */
const isShared = (event: CalendarEvent) => event.kind === 'TASK' && event.assignees.length > 1;
const statusLabel = (event: CalendarEvent, today?: string) => {
  if (event.kind === 'TASK') return statusText({ status: event.status as TaskStatus, overdue: event.late });
  if (event.kind === 'CONSUMABLE') return consumableStatusLabels[event.status as ConsumableStatus];
  return deadlineStatusText(event.category, event.status as DeadlineStatus, event.event_date === today ? 0 : undefined);
};
/** A selected-day row: kind, time, status, who and what it is about. `today` lets a birthday say that it is today. */
export function eventDetail(event: CalendarEvent, actorId: string | undefined, names?: ReadonlyMap<string, string>, today?: string) {
  const who = event.kind === 'TASK' ? assigneeSummary(event.assignees, actorId, names)
    : event.assignees[0] ? `담당 ${memberLabel(event.assignees[0], actorId, names)}` : null;
  const mark = markOf(event);
  return [
    isShared(event) ? '공동 집안일' : calendarMarkLabels[mark], event.event_time?.slice(0, 5), statusLabel(event, today), who,
    event.item_name && `물건 ${event.item_name}`, mark !== 'BIRTHDAY' && event.category && deadlineCategoryLabels[event.category],
    event.visibility && visibilityBadge(event.visibility), event.repeating && '반복',
  ].filter(Boolean).join(' · ');
}

export function calendarErrorMessage(error: unknown) {
  return commonErrorMessage(error) ?? '일정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
}

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/**
 * CAL-001 events from `from` to `to`. Repeat occurrences are filled through the range first (at most a year from
 * today, D-06); a failed fill still shows what exists, and the next read fills again.
 */
export async function listCalendarEvents({ householdId, from, to, filters, today }: {
  householdId: string; from: string; to: string; filters: CalendarFilters; today: string;
}): Promise<CalendarEvent[]> {
  const client = requireSupabase();
  const through = to < addDays(today, repeatFillDays) ? to : addDays(today, repeatFillDays);
  if (filters.kinds.includes('TASK') && through >= today) await fillTaskOccurrences(householdId, through).catch(() => undefined);
  const { data, error } = await client.rpc('list_calendar_events', {
    p_household_id: householdId, p_from: from, p_to: to, p_types: filters.kinds, p_assignee: filters.assignee,
  });
  if (error) throw error;
  return (data ?? []) as CalendarEvent[];
}
