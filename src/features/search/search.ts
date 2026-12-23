import { deadlineCategoryLabels, deadlineStatusText, visibilityBadge, type DeadlineCategory, type DeadlineStatus, type Visibility } from '@/features/deadlines/deadlines';
import { formatItemPlace, itemCategoryLabels, type ItemCategory } from '@/features/items/items';
import { locationKindLabels, type LocationKind, type LocationPathEntry } from '@/features/locations/locations';
import { statusText, type TaskStatus } from '@/features/tasks/tasks';
import { supabase } from '@/lib/supabase';
import { formatDay } from '@/shared/dates';
import { commonErrorMessage, errorCode } from '@/shared/errors';

// S15-A (COM-003): one search over items, locations, tasks and deadlines; only what the caller may read is returned.
export const searchKinds = ['ITEM', 'LOCATION', 'TASK', 'DEADLINE'] as const;
export type SearchKind = (typeof searchKinds)[number];
export type SearchCategory = 'ALL' | SearchKind;
export const searchKindLabels: Record<SearchKind, string> = { ITEM: '물건', LOCATION: '장소', TASK: '할 일', DEADLINE: '만료일' };
export const searchCategoryChoices: readonly { value: SearchCategory; label: string }[] = [
  { value: 'ALL', label: '전체' }, ...searchKinds.map((value) => ({ value, label: searchKindLabels[value] })),
];
/** Rows per kind in the combined view, and in a single kind. */
export const searchPreviewSize = 5;
export const searchKindSize = 50;
export const keywordMaxLength = 100;

/** COM003_Results row. `id` opens ITM-003, LOC-003, TSK-003 (an occurrence) or EXP-003. */
export type SearchResult = {
  kind: SearchKind; id: string; title: string; place_path: LocationPathEntry[] | null; category: string | null;
  event_date: string | null; status: string | null; late: boolean; visibility: Visibility | null;
  /** Every readable match of this kind. */
  kind_count: number;
};
export type SearchGroup = { kind: SearchKind; rows: SearchResult[]; total: number };

export function validateKeyword(input: string) {
  const keyword = input.trim();
  if (!keyword) return { keyword, error: '검색어를 입력해 주세요.' };
  if (keyword.length > keywordMaxLength) return { keyword, error: `검색어는 ${keywordMaxLength}자 이하로 입력해 주세요.` };
  return { keyword, error: '' };
}

/** Results in server order, gathered by kind. */
export function groupResults(rows: readonly SearchResult[]): SearchGroup[] {
  return searchKinds.map((kind) => {
    const of = rows.filter((row) => row.kind === kind);
    return { kind, rows: of, total: of[0]?.kind_count ?? 0 };
  }).filter((group) => group.rows.length > 0);
}

const placeText = (path: LocationPathEntry[] | null) => (path?.length ? formatItemPlace(path) : null);
/** What a row says under its title: where it is, or when and in what state. */
export function resultDetail(row: SearchResult, today: string) {
  if (row.kind === 'ITEM') return [itemCategoryLabels[row.category as ItemCategory], placeText(row.place_path)].filter(Boolean).join(' · ');
  if (row.kind === 'LOCATION') return [locationKindLabels[row.category as LocationKind], placeText(row.place_path) ?? '최상위 장소'].filter(Boolean).join(' · ');
  if (row.kind === 'TASK') {
    return [row.event_date ? formatDay(row.event_date, today) : '기한 없음', statusText({ status: row.status as TaskStatus, overdue: row.late })].join(' · ');
  }
  const category = row.category as DeadlineCategory;
  return [deadlineCategoryLabels[category], row.event_date && formatDay(row.event_date, today),
    deadlineStatusText(category, row.status as DeadlineStatus, row.event_date === today ? 0 : undefined),
    row.visibility && visibilityBadge(row.visibility)].filter(Boolean).join(' · ');
}

const detailRoots: Record<SearchKind, string> = { ITEM: '/items', LOCATION: '/locations', TASK: '/tasks', DEADLINE: '/deadlines' };
/** COM003_EVT_SelectResult: the result's own detail screen. A birthday is opened already called one (S23-F). */
export const resultPath = (result: Pick<SearchResult, 'kind' | 'id'> & Partial<Pick<SearchResult, 'category'>>) =>
  `${detailRoots[result.kind]}/${result.id}${result.kind === 'DEADLINE' && result.category === 'BIRTHDAY' ? '?category=BIRTHDAY' : ''}`;

export function searchErrorMessage(error: unknown) {
  if (errorCode(error) === '22023') return '검색어를 확인해 주세요.';
  return commonErrorMessage(error) ?? '검색하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
export const clearHistoryErrorMessage = (error: unknown) =>
  commonErrorMessage(error) ?? '검색 기록을 지우지 못했어요. 잠시 후 다시 시도해 주세요.';

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/** COM003_EVT_Search: the server also remembers the keyword as the caller's recent search. */
export async function searchHousehold({ householdId, keyword, category }: { householdId: string; keyword: string; category: SearchCategory }) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('search_household', {
    p_household_id: householdId, p_keyword: keyword, p_category: category,
    p_limit: category === 'ALL' ? searchPreviewSize : searchKindSize,
  });
  if (error) throw error;
  return (data ?? []) as SearchResult[];
}

export async function listRecentSearches(householdId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_recent_searches', { p_household_id: householdId });
  if (error) throw error;
  return ((data ?? []) as { keyword: string }[]).map((row) => row.keyword);
}

/** COM003_BTN_DeleteHistory: only the caller's own keywords in this household. */
export async function clearRecentSearches(householdId: string) {
  const client = requireSupabase();
  const { error } = await client.rpc('clear_recent_searches', { p_household_id: householdId });
  if (error) throw error;
}
