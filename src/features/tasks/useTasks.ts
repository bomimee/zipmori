import type { RefObject } from 'react';
import { requestFor as requestWith, type PendingRequest } from '@/shared/commands';
import { useLoaded, usePagedList } from '@/shared/data';
import {
  createTaskRequestId, getTask, itemTaskErrorMessage, listItemTasks, listTaskEvents, listTaskHistory, listTaskSteps, listTasks,
  taskErrorMessage, taskHistoryErrorMessage, type TaskCursor, type TaskFilters, type TaskHistoryCursor, type TaskHistoryKind, type TaskPage,
  type TaskSummary,
} from './tasks';
import { fillTaskOccurrences } from './repeat';

type ListParams = { householdId: string; filters: TaskFilters };
type OccurrenceParams = { householdId: string; occurrenceId: string };
/** D-06, and S24-F: makes the turns that are due and passes over the ones whose next came. A failed fill is not told: what exists is listed anyway, and the next read fills again. */
const fill = async (householdId: string) => {
  try {
    await fillTaskOccurrences(householdId);
  } catch {
    // Listed anyway; nothing is lost.
  }
};
/** Everything somebody started; seldom more than a page. */
const listStarted = async (params: ListParams) => {
  const rows: TaskSummary[] = [];
  let after: TaskCursor | null = null;
  do {
    const page: TaskPage = await listTasks({ householdId: params.householdId, filters: { ...params.filters, status: 'IN_PROGRESS' }, after });
    rows.push(...page.rows);
    after = page.next;
  } while (after);
  return rows;
};
// S24-F: 'ALL' here is all that is still to do. The server has no such filter, so what waits is read page by page and
// what was started comes with the first page.
const fetchOpenTasks = async ({ householdId, filters }: ListParams, after: TaskCursor | null): Promise<TaskPage> => {
  if (!after) await fill(householdId);
  if (filters.status !== 'ALL') return listTasks({ householdId, filters, after });
  const waiting = listTasks({ householdId, filters: { ...filters, status: 'READY' }, after });
  if (after) return waiting;
  const [page, started] = await Promise.all([waiting, listStarted({ householdId, filters })]);
  return { rows: [...started, ...page.rows], next: page.next };
};
type HistoryParams = { householdId: string; kind: TaskHistoryKind };
const fetchHistory = async (params: HistoryParams, after: TaskHistoryCursor | null) => {
  if (!after) await fill(params.householdId);
  return listTaskHistory({ ...params, after });
};
type ItemParams = { householdId: string; itemId: string };
// D-06 as in TSK-001: a repeating task shows its next occurrence, so fill first; a failed fill still lists.
const fetchItemTasks = async ({ householdId, itemId }: ItemParams) => {
  await fill(householdId);
  return listItemTasks(householdId, itemId);
};
const fetchTask = ({ householdId, occurrenceId }: OccurrenceParams) => getTask(householdId, occurrenceId);
const fetchEvents = ({ householdId, occurrenceId }: OccurrenceParams) => listTaskEvents(householdId, occurrenceId);
const fetchSteps = ({ householdId, occurrenceId }: OccurrenceParams) => listTaskSteps(householdId, occurrenceId);

/** TSK-001 '할 것': what is still to do, filtered and paged; stale responses are never shown. */
export function useOpenTasks({ householdId, filters, signal = 0 }: { householdId: string; filters: TaskFilters; signal?: number }) {
  const list = usePagedList(fetchOpenTasks, { householdId, filters }, taskErrorMessage, signal);
  // With every state asked for, each of the two reads counts its own.
  const count = (status?: TaskSummary['status']) => list.rows.find((row) => !status || row.status === status)?.total_count ?? 0;
  return { ...list, total: filters.status === 'ALL' ? count('READY') + count('IN_PROGRESS') : count() } as const;
}

/** TSK-001 '지난 기록' (S24-F). */
export function useTaskHistory({ householdId, kind, signal = 0 }: { householdId: string; kind: TaskHistoryKind; signal?: number }) {
  return usePagedList(fetchHistory, { householdId, kind }, taskHistoryErrorMessage, signal);
}

/** ITM003_LinkedTasks: the item's tasks, read again with the item detail. */
export function useItemTasks(householdId: string, itemId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchItemTasks, { householdId, itemId }, itemTaskErrorMessage, signal);
  return { ...state, tasks: value ?? [], total: value?.[0]?.total_count ?? 0 } as const;
}

/** The latest copy of one task occurrence; `missing` when it was deleted or is no longer visible. */
export function useTaskDetail(householdId: string, occurrenceId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchTask, { householdId, occurrenceId }, taskErrorMessage, signal);
  return { ...state, task: value } as const;
}

/** TSK003_History, newest first. */
export function useTaskEvents(householdId: string, occurrenceId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchEvents, { householdId, occurrenceId }, taskErrorMessage, signal);
  return { ...state, events: value ?? [] } as const;
}

/** TSK-004: the live steps of one occurrence, in order. */
export function useTaskSteps(householdId: string, occurrenceId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchSteps, { householdId, occurrenceId }, taskErrorMessage, signal);
  return { ...state, steps: value ?? [] } as const;
}

/** A task command's request UUID: reused while its input is unchanged. */
export const requestFor = (pending: RefObject<PendingRequest>, input: unknown) =>
  requestWith(pending, input, createTaskRequestId);
