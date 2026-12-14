import type { RefObject } from 'react';
import { requestFor as requestWith, type PendingRequest } from '@/shared/commands';
import { useLoaded, usePagedList } from '@/shared/data';
import { createItemRequestId, getItem, itemErrorMessage, listItems, type ItemCursor, type ItemFilters } from './items';

type ListParams = { householdId: string; filters: ItemFilters };
const fetchItems = (params: ListParams, after: ItemCursor | null) =>
  (after ? listItems({ ...params, after }) : listItems(params));
const fetchItem = ({ householdId, itemId }: { householdId: string; itemId: string }) => getItem(householdId, itemId);

/** ITM-001 and LOC-003 contents: one filtered, paged list; stale responses are never shown. */
export function useItemList({ householdId, filters, signal = 0 }: { householdId: string; filters: ItemFilters; signal?: number }) {
  const list = usePagedList(fetchItems, { householdId, filters }, itemErrorMessage, signal);
  return { ...list, total: list.rows[0]?.total_count ?? 0 } as const;
}

/** The latest copy of one item; `missing` when it was deleted or is no longer visible. */
export function useItemDetail(householdId: string, itemId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchItem, { householdId, itemId }, itemErrorMessage, signal);
  return { ...state, item: value } as const;
}

/** An item command's request UUID: reused while its input is unchanged. */
export const requestFor = (pending: RefObject<PendingRequest>, input: unknown) =>
  requestWith(pending, input, createItemRequestId);
