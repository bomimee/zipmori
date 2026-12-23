import { supabase } from '@/lib/supabase';
import {
  clearHistoryErrorMessage, clearRecentSearches, groupResults, listRecentSearches, resultDetail, resultPath, searchErrorMessage, searchHousehold, validateKeyword,
  type SearchResult,
} from '../search';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));

const today = '2026-12-11';
const result = (extra: Partial<SearchResult>): SearchResult => ({
  kind: 'ITEM', id: 'i1', title: '공기청정기', place_path: null, category: null, event_date: null, status: null, late: false,
  visibility: null, kind_count: 1, ...extra,
});
const forbidden = { code: '42501', message: 'FORBIDDEN' };
beforeEach(() => { jest.resetAllMocks(); });

test('a keyword is trimmed and must have 1 to 100 characters', () => {
  expect(validateKeyword('  필터 ')).toEqual({ keyword: '필터', error: '' });
  expect(validateKeyword('   ').error).toBe('검색어를 입력해 주세요.');
  expect(validateKeyword('가'.repeat(100)).error).toBe('');
  expect(validateKeyword('가'.repeat(101)).error).toBe('검색어는 100자 이하로 입력해 주세요.');
});

test('results gather by kind in a fixed order with each kind\'s full count; rows say where, when and in what state', () => {
  const rows = [
    result({ kind: 'TASK', id: 'o1', title: '필터 교체', event_date: '2026-12-12', status: 'READY', kind_count: 7 }),
    result({ kind: 'ITEM', id: 'i1', category: 'APPLIANCE', place_path: [{ id: 'a', name: '거실' }, { id: 'b', name: '선반' }], kind_count: 2 }),
    result({ kind: 'ITEM', id: 'i2', title: '여분 필터', category: 'LIVING', place_path: [{ id: 'a', name: '거실' }], kind_count: 2 }),
  ];
  expect(groupResults(rows).map((group) => [group.kind, group.rows.map((row) => row.id), group.total]))
    .toEqual([['ITEM', ['i1', 'i2'], 2], ['TASK', ['o1'], 7]]);
  expect(groupResults([])).toEqual([]);

  expect(resultDetail(rows[1], today)).toBe('가전 · 거실 › 선반');
  expect(resultDetail(result({ kind: 'LOCATION', category: 'SHELF', place_path: [{ id: 'a', name: '거실' }] }), today)).toBe('선반 · 거실');
  expect(resultDetail(result({ kind: 'LOCATION', category: 'ROOM', place_path: [] }), today)).toBe('방 · 최상위 장소');
  expect(resultDetail(rows[0], today)).toBe('내일 · 예정');
  expect(resultDetail(result({ kind: 'TASK', event_date: '2026-12-10', status: 'IN_PROGRESS', late: true }), today)).toBe('어제 · 진행 중 · 기한 지남');
  expect(resultDetail(result({ kind: 'TASK', status: 'DONE' }), today)).toBe('기한 없음 · 완료');
  expect(resultDetail(result({ kind: 'DEADLINE', category: 'CAR', event_date: today, status: 'DUE_SOON', visibility: 'PRIVATE' }), today))
    .toBe('자동차 · 오늘 · 만료 임박 · 나만 보기');
  expect(resultDetail(result({ kind: 'DEADLINE', category: 'DOCUMENT', event_date: '2027-03-01', status: 'NORMAL', visibility: 'HOUSEHOLD' }), today))
    .toBe('문서 · 2027년 3월 1일 (월) · 여유 있음');

  expect(['ITEM', 'LOCATION', 'TASK', 'DEADLINE'].map((kind) => resultPath({ kind: kind as SearchResult['kind'], id: 'x' })))
    .toEqual(['/items/x', '/locations/x', '/tasks/x', '/deadlines/x']);
});

test('the search asks for 5 of each kind, or 50 of one; recent keywords and clearing are the caller\'s own', async () => {
  jest.mocked(supabase!.rpc).mockResolvedValue({ data: [result({})], error: null } as never);
  await expect(searchHousehold({ householdId: 'home', keyword: '필터', category: 'ALL' })).resolves.toEqual([result({})]);
  expect(supabase!.rpc).toHaveBeenLastCalledWith('search_household', { p_household_id: 'home', p_keyword: '필터', p_category: 'ALL', p_limit: 5 });
  await searchHousehold({ householdId: 'home', keyword: '필터', category: 'DEADLINE' });
  expect(supabase!.rpc).toHaveBeenLastCalledWith('search_household', expect.objectContaining({ p_category: 'DEADLINE', p_limit: 50 }));

  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: [{ keyword: '필터', searched_at: 'x' }, { keyword: '보험', searched_at: 'y' }], error: null } as never);
  await expect(listRecentSearches('home')).resolves.toEqual(['필터', '보험']);
  expect(supabase!.rpc).toHaveBeenLastCalledWith('list_recent_searches', { p_household_id: 'home' });
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: 10, error: null } as never);
  await clearRecentSearches('home');
  expect(supabase!.rpc).toHaveBeenLastCalledWith('clear_recent_searches', { p_household_id: 'home' });

  for (const call of [() => searchHousehold({ householdId: 'home', keyword: '필터', category: 'ALL' }), () => listRecentSearches('home'),
    () => clearRecentSearches('home')]) {
    jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: null, error: forbidden } as never);
    await expect(call()).rejects.toEqual(forbidden);
  }
  expect(searchErrorMessage({ code: '22023', message: 'VALIDATION_ERROR' })).toBe('검색어를 확인해 주세요.');
  expect(searchErrorMessage(new Error('offline'))).toBe('검색하지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(clearHistoryErrorMessage(new Error('offline'))).toBe('검색 기록을 지우지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(clearHistoryErrorMessage(new Error('Network request failed'))).toBe('네트워크를 확인하고 다시 시도해 주세요.');
  expect(searchErrorMessage({ code: 'PGRST202', message: 'missing' })).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
});

test('S23-F COM-003 words a birthday as one and opens it already called one', () => {
  const birthday = (extra: Partial<SearchResult> = {}) => result({
    kind: 'DEADLINE', id: 'b1', title: '엄마 생일', category: 'BIRTHDAY', event_date: '2026-12-18', status: 'DUE_SOON', visibility: 'SELECTED', ...extra,
  });
  expect(resultDetail(birthday(), today)).toBe('생일 · 12월 18일 (금) · 곧 생일 · 선택한 가족만');
  expect(resultDetail(birthday({ event_date: today }), today)).toBe('생일 · 오늘 · 오늘 생일 · 선택한 가족만');
  expect(resultDetail(birthday({ event_date: '2026-12-09', status: 'EXPIRED', visibility: 'PRIVATE' }), today)).toBe('생일 · 12월 9일 (수) · 지난 생일 · 나만 보기');
  expect(resultDetail(birthday({ event_date: '2027-05-03', status: 'NORMAL', visibility: 'HOUSEHOLD' }), today)).toBe('생일 · 2027년 5월 3일 (월)');
  // An expiry on its day is still one that is due.
  expect(resultDetail(birthday({ category: 'CAR', event_date: today }), today)).toBe('자동차 · 오늘 · 만료 임박 · 선택한 가족만');

  expect(resultPath(birthday())).toBe('/deadlines/b1?category=BIRTHDAY');
  expect(resultPath(birthday({ category: 'CAR' }))).toBe('/deadlines/b1');
  // The category of another kind is its own (an item's, a place's), never a birthday's.
  expect(resultPath(result({ kind: 'ITEM', id: 'i1', category: 'BIRTHDAY' }))).toBe('/items/i1');
});
