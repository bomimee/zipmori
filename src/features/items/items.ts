import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';
import { isCalendarDate } from '@/shared/dates';
import type { LocationPathEntry } from '@/features/locations/locations';

// S07 development default (DECISIONS): the original spec names only OTHER as the default.
export const itemCategories = ['APPLIANCE', 'KITCHEN', 'CLOTHING', 'LIVING', 'TOOL', 'HEALTH', 'DOCUMENT', 'HOBBY', 'OTHER'] as const;
export type ItemCategory = (typeof itemCategories)[number];
export const itemCategoryLabels: Record<ItemCategory, string> = {
  APPLIANCE: '가전', KITCHEN: '주방', CLOTHING: '의류·잡화', LIVING: '생활용품', TOOL: '공구',
  HEALTH: '건강·위생', DOCUMENT: '서류·문구', HOBBY: '취미·레저', OTHER: '기타',
};
/** S22-I: a picture for each category, beside an item's name. */
export const itemCategoryEmoji: Record<ItemCategory, string> = {
  APPLIANCE: '🔌', KITCHEN: '🍳', CLOTHING: '👕', LIVING: '🧴', TOOL: '🔧', HEALTH: '💊', DOCUMENT: '📄', HOBBY: '🎨', OTHER: '🧺',
};
export const itemCategoryChoices = itemCategories.map((value) => ({ value, label: itemCategoryLabels[value] }));
export const itemSorts = ['UPDATED', 'NAME'] as const;
export type ItemSort = (typeof itemSorts)[number];
export const itemSortLabels: Record<ItemSort, string> = { UPDATED: '최근 수정순', NAME: '이름순' };
export const itemPageSize = 50;
export const maxItemTags = 10;
export const maxItemQuantity = 999999;
/** ITM-004: names stored in one box at once. */
export const maxBatchItems = 50;

export type ItemSummary = {
  id: string;
  location_id: string;
  name: string;
  category: ItemCategory;
  quantity: number;
  tags: string[];
  version: number;
  updated_at: string;
  /** From the top level down to the item's own location. */
  location_path: LocationPathEntry[];
  /** Matches for the current filters, independent of the page. */
  total_count: number;
};
export type Item = Omit<ItemSummary, 'total_count'> & {
  description: string | null;
  brand: string | null;
  model_name: string | null;
  purchase_date: string | null;
  created_at: string;
  last_verified_at: string;
  last_verified_by: string | null;
};
export type ItemCursor = { updatedAt: string | null; name: string | null; id: string };
export type ItemPage = { rows: ItemSummary[]; next: ItemCursor | null };
/** The location an item is stored in, with its trail from the top level (location itself last). */
export type ItemPlace = { id: string; trail: LocationPathEntry[] };
export type ItemFilters = {
  query: string;
  category: ItemCategory | null;
  location: ItemPlace | null;
  includeChildren: boolean;
  sort: ItemSort;
};
export const defaultItemFilters: ItemFilters = { query: '', category: null, location: null, includeChildren: true, sort: 'UPDATED' };
export type ItemDraft = {
  name: string; category: ItemCategory; quantity: string; description: string;
  brand: string; modelName: string; purchaseDate: string; tags: string;
};
export type ItemFieldErrors = Partial<Record<keyof ItemDraft | 'location', string>>;
type Receipt = { household_id: string; item_id: string; version: number };

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

export function createItemRequestId() {
  return randomUUID();
}

export const emptyItemDraft: ItemDraft = {
  name: '', category: 'OTHER', quantity: '1', description: '', brand: '', modelName: '', purchaseDate: '', tags: '',
};
export const draftOfItem = (item: Item): ItemDraft => ({
  name: item.name, category: item.category, quantity: String(item.quantity), description: item.description ?? '',
  brand: item.brand ?? '', modelName: item.model_name ?? '', purchaseDate: item.purchase_date ?? '', tags: item.tags.join(', '),
});

// PostgreSQL char_length counts code points; JavaScript length counts UTF-16 units.
const codePoints = (value: string) => Array.from(value).length;

/** Comma-separated tags: trimmed, empty ones dropped, the first spelling of a case-insensitive duplicate kept. */
export function parseTags(text: string) {
  const seen = new Set<string>();
  return text.split(',').map((tag) => tag.trim()).filter((tag) => {
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export { isCalendarDate };

/** TC-004: a name and a location are required; everything else is optional. */
export function validateItemDraft(draft: ItemDraft, location: ItemPlace | null): ItemFieldErrors {
  const errors: ItemFieldErrors = {};
  const name = draft.name.trim();
  if (codePoints(name) < 1 || codePoints(name) > 100) errors.name = '물건 이름은 1~100자로 입력해 주세요.';
  if (!location) errors.location = '보관 장소를 선택해 주세요.';
  const quantity = draft.quantity.trim();
  if (!/^\d{1,6}$/.test(quantity)) errors.quantity = `수량은 0~${maxItemQuantity} 사이의 숫자로 입력해 주세요.`;
  if (codePoints(draft.description.trim()) > 1000) errors.description = '메모는 1000자 이하로 입력해 주세요.';
  if (codePoints(draft.brand.trim()) > 100) errors.brand = '브랜드는 100자 이하로 입력해 주세요.';
  if (codePoints(draft.modelName.trim()) > 100) errors.modelName = '모델명은 100자 이하로 입력해 주세요.';
  if (draft.purchaseDate.trim() && !isCalendarDate(draft.purchaseDate.trim())) errors.purchaseDate = '구매일은 2026-03-01처럼 실제 날짜로 입력해 주세요.';
  const tags = parseTags(draft.tags);
  if (tags.length > maxItemTags) errors.tags = `태그는 ${maxItemTags}개까지 입력할 수 있어요.`;
  else if (tags.some((tag) => codePoints(tag) > 30)) errors.tags = '태그는 하나에 30자 이하로 입력해 주세요.';
  return errors;
}

export const formatItemPlace = (trail: LocationPathEntry[]) => trail.map((entry) => entry.name).join(' › ');
export const placeOfItem = (item: Pick<ItemSummary, 'location_id' | 'location_path'>): ItemPlace =>
  ({ id: item.location_id, trail: item.location_path });
/** Same-location duplicate warning (ITM-002): names are compared trimmed and case-insensitively. */
export const sameItemName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function itemErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'LOCATION_REQUIRED') return '보관 장소를 선택해 주세요.';
  if (message === 'BOX_REQUIRED') return '상자 유형의 장소에만 한꺼번에 등록할 수 있어요. 상자를 다시 골라 주세요.';
  if (message === 'BATCH_EMPTY') return '등록할 물건 이름을 한 줄에 하나씩 입력해 주세요.';
  if (message === 'BATCH_TOO_LARGE') return `한 번에 ${maxBatchItems}개까지 등록할 수 있어요.`;
  if (message === 'LOCATION_NOT_FOUND') return '선택한 보관 장소가 삭제됐거나 접근할 수 없어요. 장소를 다시 선택해 주세요.';
  if (message === 'ITEM_HAS_CONSUMABLES') return '이 물건에 연결된 소모품이 있어 삭제할 수 없어요. 소모품 관리를 먼저 삭제해 주세요.';
  if (message === 'ITEM_MOVED') return '다른 가족이 방금 이 물건을 옮겼어요. 바뀐 위치를 확인한 뒤 다시 확인해 주세요.';
  if (code === 'PT409') return '다른 가족이 먼저 이 물건을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.';
  if (code === 'PT404') return '물건을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.';
  if (code === '42501') return '이 가족 공간의 물건에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  if (code === '22023') return '입력값을 다시 확인해 주세요.';
  return '물건 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}

/** The stored copy is outdated or gone: reload before trying again. */
export const isStaleItemError = (error: unknown) => ['PT409', 'PT404'].includes(errorCode(error))
  && errorText(error) !== 'LOCATION_NOT_FOUND';
export const isMissingPlaceError = (error: unknown) => errorText(error) === 'LOCATION_NOT_FOUND';
/** The chosen box can no longer take a batch: it was deleted or is no longer a box. */
export const isUnusableBoxError = (error: unknown) => ['LOCATION_NOT_FOUND', 'BOX_REQUIRED'].includes(errorText(error));

const nullable = (value: string) => value.trim() || null;

export async function listItems({ householdId, filters, after = null }: {
  householdId: string; filters: ItemFilters; after?: ItemCursor | null;
}): Promise<ItemPage> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_items', {
    p_household_id: householdId, p_query: nullable(filters.query), p_category: filters.category,
    p_location_id: filters.location?.id ?? null, p_include_children: filters.includeChildren, p_sort: filters.sort,
    p_after_updated_at: after?.updatedAt ?? null, p_after_name: after?.name ?? null, p_after_id: after?.id ?? null,
    p_limit: itemPageSize,
  });
  if (error) throw error;
  const rows = (data ?? []) as ItemSummary[];
  const last = rows.at(-1);
  const next = rows.length === itemPageSize && last
    ? { updatedAt: filters.sort === 'UPDATED' ? last.updated_at : null, name: filters.sort === 'NAME' ? last.name : null, id: last.id }
    : null;
  return { rows, next };
}

export async function getItem(householdId: string, itemId: string): Promise<Item> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_item', { p_household_id: householdId, p_item_id: itemId });
  if (error) throw error;
  const [row] = (data ?? []) as Item[];
  if (!row) throw { code: 'PT404', message: 'NOT_FOUND' };
  return row;
}

type ItemValues = { householdId: string; locationId: string } & ItemDraft;
const fields = (input: ItemValues) => ({
  p_location_id: input.locationId, p_name: input.name.trim(), p_category: input.category,
  p_quantity: Number(input.quantity.trim()), p_description: nullable(input.description), p_brand: nullable(input.brand),
  p_model_name: nullable(input.modelName), p_purchase_date: nullable(input.purchaseDate), p_tags: parseTags(input.tags),
});

export async function createItem(input: ItemValues, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('create_item', { p_request_id: requestId, p_household_id: input.householdId, ...fields(input) });
  if (error) throw error;
  return data as Receipt;
}

export async function updateItem(input: ItemValues & { itemId: string; expectedVersion: number }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('update_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_item_id: input.itemId,
    p_expected_version: input.expectedVersion, ...fields(input),
  });
  if (error) throw error;
  return data as Receipt;
}

export async function moveItem(input: { householdId: string; itemId: string; expectedVersion: number; locationId: string }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('move_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_item_id: input.itemId,
    p_expected_version: input.expectedVersion, p_location_id: input.locationId,
  });
  if (error) throw error;
  return data as Receipt;
}

export async function verifyItemLocation(input: { householdId: string; itemId: string; locationId: string }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('verify_item_location', {
    p_request_id: requestId, p_household_id: input.householdId, p_item_id: input.itemId, p_expected_location_id: input.locationId,
  });
  if (error) throw error;
  return data as Receipt & { verified_at: string };
}

export async function deleteItem(input: { householdId: string; itemId: string; expectedVersion: number }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('delete_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_item_id: input.itemId, p_expected_version: input.expectedVersion,
  });
  if (error) throw error;
  return data as Receipt & { deleted: true };
}

/** ITM004_ItemsPreview: one name per line; surrounding spaces and empty lines are dropped. */
export const parseItemNames = (text: string) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

export type BatchErrors = { box?: string; names?: string; rows: Record<number, string> };

/** ITM-004 exceptions: no box, an empty list, more than 50 names, or a name outside 1~100 characters. */
export function validateBatch(names: string[], box: ItemPlace | null): BatchErrors {
  const errors: BatchErrors = { rows: {} };
  if (!box) errors.box = '물건을 담을 상자를 선택해 주세요.';
  if (!names.length) errors.names = '등록할 물건 이름을 한 줄에 하나씩 입력해 주세요.';
  else if (names.length > maxBatchItems) errors.names = `한 번에 ${maxBatchItems}개까지 등록할 수 있어요. 지금 ${names.length}개예요.`;
  names.forEach((name, index) => {
    const length = codePoints(name.trim());
    if (length < 1 || length > 100) errors.rows[index] = '물건 이름은 1~100자로 입력해 주세요.';
  });
  return errors;
}
export const hasBatchErrors = (errors: BatchErrors) => !!errors.box || !!errors.names || Object.keys(errors.rows).length > 0;

/** Names that appear more than once in the list, ignoring case and surrounding spaces. */
export function repeatedNames(names: string[]) {
  const seen = new Map<string, number>();
  for (const name of names) seen.set(name.trim().toLowerCase(), (seen.get(name.trim().toLowerCase()) ?? 0) + 1);
  return [...new Set(names.map((name) => name.trim()).filter((name) => (seen.get(name.toLowerCase()) ?? 0) > 1))];
}

/** ITM004_BTN_SaveAll: every name is stored in the box, or none is. */
export async function createItemsInBox(input: { householdId: string; locationId: string; names: string[]; category: ItemCategory }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('create_items_in_box', {
    p_request_id: requestId, p_household_id: input.householdId, p_location_id: input.locationId,
    p_names: input.names.map((name) => name.trim()), p_category: input.category,
  });
  if (error) throw error;
  return data as { household_id: string; location_id: string; count: number; item_ids: string[] };
}
