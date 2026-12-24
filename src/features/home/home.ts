import { consumableStatusLabels, defaultConsumableFilters, listConsumables, type ConsumableSummary } from '@/features/consumables/consumables';
import {
  defaultDeadlineFilters, deadlineCategoryLabels, deadlineStatusLabels, deadlineStatusText, listDeadlines, visibilityBadge, type DeadlineSummary,
} from '@/features/deadlines/deadlines';
import { memberLabel } from '@/features/household/members';
import { fillTaskOccurrences } from '@/features/tasks/repeat';
import { assigneeSummary, formatDue, progressText, statusText, type TaskPriority, type TaskStatus } from '@/features/tasks/tasks';
import { supabase } from '@/lib/supabase';
import { dDay, formatDay } from '@/shared/dates';
import { commonErrorMessage } from '@/shared/errors';

// S14 (HOM-001): today's work and what comes next, each card read on its own so one failure leaves the rest.
export const homeTaskLimit = 5;
export const upcomingLimit = 5;

/** HOM001_TodayTaskCount (open, due today), overdue open tasks, HOM001_ReplaceCount and HOM001_ExpiryCount. */
export type HomeSummary = { today_task_count: number; overdue_task_count: number; replace_count: number; expiry_count: number };
export type HomeTaskView = 'MY' | 'SHARED';
/** HOM001_MyTasks / HOM001_FamilyTasks row: a task's next open occurrence. */
export type HomeTask = {
  occurrence_id: string; task_id: string; title: string; priority: TaskPriority; due_date: string | null; due_time: string | null;
  status: TaskStatus; overdue: boolean; assignees: string[]; step_count: number; done_step_count: number; repeating: boolean;
  /** Tasks with open work in this view, beyond the rows returned. */
  total_count: number;
  /** S23-K: the task's picture (null: none); absent from a server before migration 42. */
  picture?: string | null;
};
/** HOM001_Upcoming entry: a replacement or a deadline, by date. */
export type UpcomingEntry =
  | { kind: 'CONSUMABLE'; date: string; consumable: ConsumableSummary }
  | { kind: 'DEADLINE'; date: string; deadline: DeadlineSummary };
export type Upcoming = { entries: UpcomingEntry[]; failed: UpcomingEntry['kind'][] };

export const homeTaskRowDetail = (task: HomeTask, actorId: string | undefined, today: string, names?: ReadonlyMap<string, string>) => [
  formatDue(task.due_date, task.due_time, today), statusText(task), assigneeSummary(task.assignees, actorId, names), progressText(task),
  task.repeating && '반복',
].filter(Boolean).join(' · ');

export const upcomingTitle = (entry: UpcomingEntry) => (entry.kind === 'CONSUMABLE' ? entry.consumable.name : entry.deadline.title);
export function upcomingDetail(entry: UpcomingEntry, actorId: string | undefined, today: string, names?: ReadonlyMap<string, string>) {
  if (entry.kind === 'CONSUMABLE') {
    const row = entry.consumable;
    return ['교체', formatDay(row.next_replace_on, today), dDay(row.days_left), consumableStatusLabels[row.status], `물건 ${row.item_name}`,
      row.assignee_id && `담당 ${memberLabel(row.assignee_id, actorId, names)}`].filter(Boolean).join(' · ');
  }
  const row = entry.deadline;
  // S23-F: a birthday is not an expiry.
  if (row.category === 'BIRTHDAY') {
    return ['생일', formatDay(row.expires_on, today), dDay(row.days_left), deadlineStatusText(row.category, row.status, row.days_left),
      visibilityBadge(row.visibility)].filter(Boolean).join(' · ');
  }
  return ['만료', deadlineCategoryLabels[row.category], formatDay(row.expires_on, today), dDay(row.days_left), deadlineStatusLabels[row.status],
    visibilityBadge(row.visibility)].filter(Boolean).join(' · ');
}

/** Soonest first (late ones lead); on the same day a deadline before a replacement, then by name. */
export function mergeUpcoming(consumables: readonly ConsumableSummary[], deadlines: readonly DeadlineSummary[], limit = upcomingLimit) {
  const entries: UpcomingEntry[] = [
    ...consumables.map((consumable) => ({ kind: 'CONSUMABLE' as const, date: consumable.next_replace_on, consumable })),
    ...deadlines.map((deadline) => ({ kind: 'DEADLINE' as const, date: deadline.expires_on, deadline })),
  ];
  const rank = (entry: UpcomingEntry) => (entry.kind === 'DEADLINE' ? 0 : 1);
  return entries.sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b) || upcomingTitle(a).localeCompare(upcomingTitle(b)))
    .slice(0, limit);
}

export const homeErrorMessage = (error: unknown) => commonErrorMessage(error) ?? '불러오지 못했어요. 잠시 후 다시 시도해 주세요.';

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

export async function getHomeSummary(householdId: string): Promise<HomeSummary> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_home_summary', { p_household_id: householdId });
  if (error) throw error;
  const [row] = (data ?? []) as HomeSummary[];
  return row ?? { today_task_count: 0, overdue_task_count: 0, replace_count: 0, expiry_count: 0 };
}

/** D-06: repeat occurrences are filled first so a repeating task's next one exists; a failed fill still lists what exists. */
export async function listHomeTasks(householdId: string, view: HomeTaskView): Promise<HomeTask[]> {
  const client = requireSupabase();
  await fillTaskOccurrences(householdId).catch(() => undefined);
  const { data, error } = await client.rpc('list_home_tasks', { p_household_id: householdId, p_view: view, p_limit: homeTaskLimit });
  if (error) throw error;
  return (data ?? []) as HomeTask[];
}

/** HOM001_Upcoming from the first pages of CNS-001 and EXP-001 (both soonest first); one failing leaves the other. */
export async function listUpcoming(householdId: string): Promise<Upcoming> {
  const [consumables, deadlines] = await Promise.allSettled([
    listConsumables({ householdId, filters: defaultConsumableFilters }),
    listDeadlines({ householdId, filters: defaultDeadlineFilters }),
  ]);
  if (consumables.status === 'rejected' && deadlines.status === 'rejected') throw consumables.reason;
  return {
    entries: mergeUpcoming(consumables.status === 'fulfilled' ? consumables.value.rows : [], deadlines.status === 'fulfilled' ? deadlines.value.rows : []),
    failed: [...(consumables.status === 'rejected' ? ['CONSUMABLE' as const] : []), ...(deadlines.status === 'rejected' ? ['DEADLINE' as const] : [])],
  };
}
