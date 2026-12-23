import type { RefObject } from 'react';
import { requestFor as requestWith, type PendingRequest } from '@/shared/commands';
import { useLoaded, usePagedList } from '@/shared/data';
import {
  createDeadlineRequestId, deadlineErrorMessage, deadlineListErrorMessage, getDeadline, listDeadlineRenewals, listDeadlineTasks, listDeadlines,
  type DeadlineCursor, type DeadlineFilters,
} from './deadlines';

type ListParams = { householdId: string; filters: DeadlineFilters };
type OneParams = { householdId: string; deadlineId: string };
const fetchDeadlines = (params: ListParams, after: DeadlineCursor | null) => listDeadlines({ ...params, after });
const fetchDeadline = ({ householdId, deadlineId }: OneParams) => getDeadline(householdId, deadlineId);
const fetchRenewals = ({ householdId, deadlineId }: OneParams) => listDeadlineRenewals(householdId, deadlineId);
const fetchTasks = ({ householdId, deadlineId }: OneParams) => listDeadlineTasks(householdId, deadlineId);

/** EXP-001: one filtered, sorted, paged list of what the caller may read; stale responses are never shown. */
export function useDeadlineList({ householdId, filters, signal = 0 }: { householdId: string; filters: DeadlineFilters; signal?: number }) {
  const list = usePagedList(fetchDeadlines, { householdId, filters }, deadlineListErrorMessage, signal);
  return { ...list, total: list.rows[0]?.total_count ?? 0, dueCount: list.rows[0]?.due_count ?? 0 } as const;
}

/** The latest copy of one deadline; `missing` when it was deleted or is no longer visible to the caller. */
export function useDeadlineDetail(householdId: string, deadlineId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchDeadline, { householdId, deadlineId }, deadlineErrorMessage, signal);
  return { ...state, deadline: value } as const;
}

/** EXP003_History, newest round first. */
export function useDeadlineRenewals(householdId: string, deadlineId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchRenewals, { householdId, deadlineId }, deadlineErrorMessage, signal);
  return { ...state, renewals: value ?? [] } as const;
}

/** EXP003_LinkedTasks, open ones first. */
export function useDeadlineTasks(householdId: string, deadlineId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchTasks, { householdId, deadlineId }, deadlineErrorMessage, signal);
  return { ...state, tasks: value ?? [] } as const;
}

/** A deadline command's request UUID: reused while its input is unchanged. */
export const requestFor = (pending: RefObject<PendingRequest>, input: unknown) =>
  requestWith(pending, input, createDeadlineRequestId);
