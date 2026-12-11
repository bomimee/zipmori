import type { RefObject } from 'react';
import { requestFor as requestWith, type PendingRequest } from '@/shared/commands';
import { useLoaded, usePagedList } from '@/shared/data';
import {
  createLocationRequestId, getLocation, listLocations, locationErrorMessage, type LocationCursor,
} from './locations';

export { useCommand, type PendingRequest } from '@/shared/commands';

type ListParams = { householdId: string; parentId: string | null; query: string };
const fetchLevel = (params: ListParams, after: LocationCursor | null) =>
  (after ? listLocations({ ...params, after }) : listLocations(params));
const fetchLocation = ({ householdId, locationId }: { householdId: string; locationId: string }) =>
  getLocation(householdId, locationId);

/** One level (or one search) of locations; stale responses are never shown. */
export function useLocationList({ householdId, parentId, query = '', signal = 0 }: {
  householdId: string; parentId: string | null; query?: string; signal?: number;
}) {
  return usePagedList(fetchLevel, { householdId, parentId, query }, locationErrorMessage, signal);
}

/** The latest copy of one location; `missing` when it was deleted or is no longer visible. */
export function useLocationDetail(householdId: string, locationId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchLocation, { householdId, locationId }, locationErrorMessage, signal);
  return { ...state, location: value } as const;
}

/** A location command's request UUID: reused while its input is unchanged. */
export const requestFor = (pending: RefObject<PendingRequest>, input: unknown) =>
  requestWith(pending, input, createLocationRequestId);
