import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';

export const locationKinds = ['ROOM', 'FURNITURE', 'SHELF', 'BOX', 'OTHER'] as const;
export type LocationKind = (typeof locationKinds)[number];
export const locationKindLabels: Record<LocationKind, string> = {
  ROOM: '방', FURNITURE: '가구', SHELF: '선반', BOX: '상자', OTHER: '기타',
};
/** S22-I: a picture for each kind, beside its name. A trail's upper places have no kind, so they show 📍. */
export const locationKindEmoji: Record<LocationKind, string> = {
  ROOM: '🚪', FURNITURE: '🗄️', SHELF: '📚', BOX: '📦', OTHER: '📍',
};
export const locationKindChoices = locationKinds.map((value) => ({ value, label: locationKindLabels[value] }));
// P-06 development default, enforced by the server: levels including the top level.
export const maxLocationDepth = 6;
export const locationPageSize = 50;

export type LocationPathEntry = { id: string; name: string };
export type Location = {
  id: string;
  parent_id: string | null;
  name: string;
  kind: LocationKind;
  description: string | null;
  version: number;
  child_count: number;
  /** Live items stored directly here, and including everything inside (S07). */
  item_count: number;
  total_item_count: number;
  /** Ancestors from the top level down to the direct parent. */
  path: LocationPathEntry[];
};
export type LocationCursor = { name: string; id: string };
export type LocationPage = { rows: Location[]; next: LocationCursor | null };
/** A chosen parent and its own trail (top level → parent itself); null is the top level. */
export type LocationTarget = { id: string; trail: LocationPathEntry[] } | null;
export type LocationDraft = { name: string; kind: LocationKind | ''; description: string };
export type LocationFieldErrors = Partial<Record<keyof LocationDraft, string>>;
type Receipt = { household_id: string; location_id: string; version: number };

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

export function createLocationRequestId() {
  return randomUUID();
}

// PostgreSQL char_length counts code points; JavaScript length counts UTF-16 units.
const codePoints = (value: string) => Array.from(value).length;

export function validateLocationDraft(draft: LocationDraft): LocationFieldErrors {
  const errors: LocationFieldErrors = {};
  const name = draft.name.trim();
  if (codePoints(name) < 1 || codePoints(name) > 100) errors.name = '장소 이름은 1~100자로 입력해 주세요.';
  if (!locationKinds.includes(draft.kind as LocationKind)) errors.kind = '장소 유형을 선택해 주세요.';
  if (codePoints(draft.description.trim()) > 1000) errors.description = '설명은 1000자 이하로 입력해 주세요.';
  return errors;
}

export const locationDepth = (location: Pick<Location, 'path'>) => location.path.length + 1;
export const trailOf = (location: Pick<Location, 'id' | 'name' | 'path'>): LocationPathEntry[] =>
  [...location.path, { id: location.id, name: location.name }];
export const formatLocationTrail = (trail: LocationPathEntry[]) =>
  trail.length ? trail.map((entry) => entry.name).join(' › ') : '최상위';

/** A location cannot move under itself or anything inside it. */
export function isInsideLocation(candidate: Pick<Location, 'id' | 'path'>, movingId: string | undefined) {
  return !!movingId && (candidate.id === movingId || candidate.path.some((entry) => entry.id === movingId));
}

export function locationErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'LOCATION_CYCLE') return '옮길 장소 안에 있는 곳으로는 옮길 수 없어요. 다른 상위 장소를 선택해 주세요.';
  if (message === 'LOCATION_TOO_DEEP') return `장소는 최상위를 포함해 ${maxLocationDepth}단계까지 둘 수 있어요. 더 위쪽 장소를 선택해 주세요.`;
  if (message === 'LOCATION_NOT_EMPTY') return '하위 장소나 물건이 있어 삭제할 수 없어요. 먼저 다른 곳으로 옮기거나 삭제해 주세요.';
  if (message === 'PARENT_NOT_FOUND') return '선택한 상위 장소가 삭제됐거나 접근할 수 없어요. 상위 장소를 다시 선택해 주세요.';
  if (code === 'PT409') return '다른 가족이 먼저 이 장소를 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.';
  if (code === 'PT404') return '장소를 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.';
  if (code === '42501') return '이 가족 공간의 장소에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  if (code === '22023') return '입력값을 다시 확인해 주세요.';
  return '장소 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}

/** The stored copy is outdated or gone: reload before trying again. */
export const isStaleLocationError = (error: unknown) => ['PT409', 'PT404'].includes(errorCode(error))
  && errorText(error) !== 'PARENT_NOT_FOUND';

const nullable = (value: string) => value.trim() || null;

export async function listLocations({ householdId, parentId = null, query = '', after = null }: {
  householdId: string; parentId?: string | null; query?: string; after?: LocationCursor | null;
}): Promise<LocationPage> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_locations', {
    p_household_id: householdId, p_parent_id: parentId, p_query: nullable(query),
    p_after_name: after?.name ?? null, p_after_id: after?.id ?? null, p_limit: locationPageSize,
  });
  if (error) throw error;
  const rows = (data ?? []) as Location[];
  const last = rows.at(-1);
  return { rows, next: rows.length === locationPageSize && last ? { name: last.name, id: last.id } : null };
}

export async function getLocation(householdId: string, locationId: string): Promise<Location> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_location', { p_household_id: householdId, p_location_id: locationId });
  if (error) throw error;
  const [row] = (data ?? []) as Location[];
  if (!row) throw { code: 'PT404', message: 'NOT_FOUND' };
  return row;
}

export async function createLocation(input: { householdId: string; parentId: string | null } & LocationDraft, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('create_location', {
    p_request_id: requestId, p_household_id: input.householdId, p_parent_id: input.parentId,
    p_name: input.name.trim(), p_kind: input.kind, p_description: nullable(input.description),
  });
  if (error) throw error;
  return data as Receipt;
}

export async function updateLocation(input: {
  householdId: string; locationId: string; expectedVersion: number; parentId: string | null;
} & LocationDraft, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('update_location', {
    p_request_id: requestId, p_household_id: input.householdId, p_location_id: input.locationId,
    p_expected_version: input.expectedVersion, p_parent_id: input.parentId,
    p_name: input.name.trim(), p_kind: input.kind, p_description: nullable(input.description),
  });
  if (error) throw error;
  return data as Receipt;
}

export async function deleteLocation(input: { householdId: string; locationId: string; expectedVersion: number }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('delete_location', {
    p_request_id: requestId, p_household_id: input.householdId,
    p_location_id: input.locationId, p_expected_version: input.expectedVersion,
  });
  if (error) throw error;
  return data as Receipt & { deleted: true };
}
