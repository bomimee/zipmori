import type { RefObject } from 'react';
import { requestFor as requestWith, type PendingRequest } from '@/shared/commands';
import { useLoaded, usePagedList } from '@/shared/data';
import {
  consumableErrorMessage, createConsumableRequestId, getConsumable, listConsumableReplacements, listConsumables,
  type ConsumableCursor, type ConsumableFilters,
} from './consumables';

type ListParams = { householdId: string; filters: ConsumableFilters; itemId: string | null };
type OneParams = { householdId: string; consumableId: string };
const fetchConsumables = (params: ListParams, after: ConsumableCursor | null) => listConsumables({ ...params, after });
const fetchConsumable = ({ householdId, consumableId }: OneParams) => getConsumable(householdId, consumableId);
const fetchHistory = ({ householdId, consumableId }: OneParams) => listConsumableReplacements(householdId, consumableId);

/** CNS-001 (or one item's consumables): one filtered, paged list; stale responses are never shown. */
export function useConsumableList({ householdId, filters, itemId = null, signal = 0 }: {
  householdId: string; filters: ConsumableFilters; itemId?: string | null; signal?: number;
}) {
  const list = usePagedList(fetchConsumables, { householdId, filters, itemId }, consumableErrorMessage, signal);
  return { ...list, total: list.rows[0]?.total_count ?? 0, dueCount: list.rows[0]?.due_count ?? 0 } as const;
}

/** The latest copy of one consumable; `missing` when it was deleted or is no longer visible. */
export function useConsumableDetail(householdId: string, consumableId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchConsumable, { householdId, consumableId }, consumableErrorMessage, signal);
  return { ...state, consumable: value } as const;
}

/** CNS003_History, newest round first. */
export function useConsumableHistory(householdId: string, consumableId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchHistory, { householdId, consumableId }, consumableErrorMessage, signal);
  return { ...state, history: value ?? [] } as const;
}

/** A consumable command's request UUID: reused while its input is unchanged. */
export const requestFor = (pending: RefObject<PendingRequest>, input: unknown) =>
  requestWith(pending, input, createConsumableRequestId);
