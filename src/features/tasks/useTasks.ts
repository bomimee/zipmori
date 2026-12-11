import type { RefObject } from 'react';
import { requestFor as requestWith, type PendingRequest } from '@/shared/commands';
import { useLoaded, usePagedList } from '@/shared/data';
import {
  createTaskRequestId, getTask, itemTaskErrorMessage, listItemTasks, listTaskEvents, listTaskSteps, listTasks, taskErrorMessage,
  type TaskCursor, type TaskFilters,
} from './tasks';
import { fillTaskOccurrences } from './repeat';

type ListParams = { householdId: string; filters: TaskFilters };
type OccurrenceParams = { householdId: string; occurrenceId: string };
// D-06: the first page fills due repeat occurrences first. A failed fill still lists what exists; the next read fills again.
const fetchTasks = async (params: ListParams, after: TaskCursor | null) => {
  if (!after) {
    try {
      await fillTaskOccurrences(params.householdId);
    } catch {
      // Listed anyway; nothing is lost.
    }
  }
  return listTasks({ ...params, after });
};
type ItemParams = { householdId: string; itemId: string };
// D-06 as in TSK-001: a repeating task shows its next occurrence, so fill first; a failed fill still lists.
const fetchItemTasks = async ({ householdId, itemId }: ItemParams) => {
  try {
    await fillTaskOccurrences(householdId);
  } catch {
    // Listed anyway; nothing is lost.
  }
  return listItemTasks(householdId, itemId);
};
const fetchTask = ({ householdId, occurrenceId }: OccurrenceParams) => getTask(householdId, occurrenceId);
const fetchEvents = ({ householdId, occurrenceId }: OccurrenceParams) => listTaskEvents(householdId, occurrenceId);
const fetchSteps = ({ householdId, occurrenceId }: OccurrenceParams) => listTaskSteps(householdId, occurrenceId);

/** TSK-001: one filtered, paged list; stale responses are never shown. */
export function useTaskList({ householdId, filters, signal = 0 }: { householdId: string; filters: TaskFilters; signal?: number }) {
  const list = usePagedList(fetchTasks, { householdId, filters }, taskErrorMessage, signal);
  return { ...list, total: list.rows[0]?.total_count ?? 0 } as const;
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
