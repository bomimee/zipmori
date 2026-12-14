import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { householdToday } from '@/shared/dates';
import { SearchView } from '../SearchView';
import {
  clearRecentSearches, listRecentSearches, resultDetail, searchHousehold, type SearchCategory, type SearchResult,
} from '../search';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('../search', () => ({
  ...jest.requireActual('../search'), searchHousehold: jest.fn(), listRecentSearches: jest.fn(), clearRecentSearches: jest.fn(),
}));

const today = householdToday();
const result = (kind: SearchResult['kind'], id: string, title: string, kind_count: number, extra: Partial<SearchResult> = {}): SearchResult => ({
  kind, id, title, place_path: null, category: kind === 'ITEM' ? 'APPLIANCE' : kind === 'DEADLINE' ? 'INSURANCE' : kind === 'LOCATION' ? 'ROOM' : null,
  event_date: kind === 'TASK' || kind === 'DEADLINE' ? today : null, status: kind === 'TASK' ? 'READY' : kind === 'DEADLINE' ? 'DUE_SOON' : null,
  late: false, visibility: kind === 'DEADLINE' ? 'HOUSEHOLD' : null, kind_count, ...extra,
});
const items = [1, 2, 3, 4, 5, 6, 7].map((n) => result('ITEM', `i${n}`, `필터 ${n}`, 7, { place_path: [{ id: 'l', name: '거실' }] }));
const deadline = result('DEADLINE', 'd1', '정수기 필터 계약', 1);
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>);
const rowLabel = (row: SearchResult) => `${row.title}, ${resultDetail(row, today)}`;
let recent: string[] = [];

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  recent = ['보험', '필터'];
  jest.mocked(listRecentSearches).mockImplementation(async () => [...recent]);
  jest.mocked(clearRecentSearches).mockImplementation(async () => { recent = []; });
  // A minimal server: matches by title, 5 of each kind in ALL or 50 of one, and remembers the keyword.
  jest.mocked(searchHousehold).mockImplementation(async ({ keyword, category }: { keyword: string; category: SearchCategory }) => {
    recent = [keyword, ...recent.filter((entry) => entry !== keyword)].slice(0, 10);
    const matches = [...items, deadline].filter((row) => row.title.includes(keyword) && (category === 'ALL' || row.kind === category));
    return category === 'ALL' ? ['ITEM', 'LOCATION', 'TASK', 'DEADLINE'].flatMap((kind) => matches.filter((row) => row.kind === kind).slice(0, 5)) : matches;
  });
});
afterEach(() => { jest.restoreAllMocks(); });

test('COM-003 searches every kind, groups the readable results with their counts, and opens one', async () => {
  const onOpen = jest.fn();
  await show(<SearchView householdId="home" onOpen={onOpen} />);
  expect(await screen.findByRole('button', { name: '보험, 다시 검색' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  expect(screen.getByText('검색어를 입력해 주세요.')).toBeTruthy();
  expect(searchHousehold).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByLabelText('검색어'), '  필터 ');
  expect(screen.queryByText('검색어를 입력해 주세요.')).toBeNull();
  await fireEvent(screen.getByLabelText('검색어'), 'submitEditing');
  expect(searchHousehold).toHaveBeenLastCalledWith({ householdId: 'home', keyword: '필터', category: 'ALL' });
  expect(screen.getByLabelText('검색어').props.value).toBe('필터');
  expect(await screen.findByRole('header', { name: '물건 7개' })).toBeTruthy();
  expect(screen.getByRole('header', { name: '만료일 1개' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '만료일 1개 모두 보기' })).toBeNull();
  expect(screen.getAllByRole('button', { name: /^필터 \d, / })).toHaveLength(5);
  expect(screen.getByRole('button', { name: rowLabel(items[0]) }).props.accessibilityLabel).toBe('필터 1, 가전 · 거실');
  expect(screen.queryByRole('header', { name: '최근 검색어' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: rowLabel(deadline) }));
  expect(onOpen).toHaveBeenCalledWith(deadline);

  // COM003_BTN_Filter: a kind's full list, and back to all.
  await fireEvent.press(screen.getByRole('button', { name: '물건 7개 모두 보기' }));
  await waitFor(() => expect(searchHousehold).toHaveBeenLastCalledWith({ householdId: 'home', keyword: '필터', category: 'ITEM' }));
  expect(await screen.findByRole('button', { name: rowLabel(items[6]) })).toBeTruthy();
  expect(screen.getByRole('radio', { name: '물건', checked: true })).toBeTruthy();
  expect(screen.queryByRole('header', { name: '만료일 1개' })).toBeNull();
  expect(screen.queryByRole('button', { name: /모두 보기$/ })).toBeNull();
  await fireEvent.press(within(screen.getByLabelText('검색 범위')).getByRole('radio', { name: '전체' }));
  await waitFor(() => expect(searchHousehold).toHaveBeenLastCalledWith({ householdId: 'home', keyword: '필터', category: 'ALL' }));

  await fireEvent.changeText(screen.getByLabelText('검색어'), '없는 물건');
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  expect(await screen.findByText('"없는 물건"에 맞는 결과가 없어요. 다른 검색어나 범위로 찾아보세요.')).toBeTruthy();
});

test('COM003_RecentKeywords: a recent keyword searches again, clearing input shows the updated list, and only my history is cleared', async () => {
  await show(<SearchView householdId="home" onOpen={jest.fn()} />);
  await fireEvent.press(within(await screen.findByLabelText('검색 범위')).getByRole('radio', { name: '만료일' }));
  expect(searchHousehold).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByRole('button', { name: '필터, 다시 검색' }));
  expect(searchHousehold).toHaveBeenLastCalledWith({ householdId: 'home', keyword: '필터', category: 'DEADLINE' });
  expect(await screen.findByRole('header', { name: '만료일 1개' })).toBeTruthy();
  expect(screen.queryByRole('header', { name: '물건 7개' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '지우기' }));
  expect(screen.getByLabelText('검색어').props.value).toBe('');
  await waitFor(() => expect(screen.getAllByRole('button', { name: /, 다시 검색$/ }).map((row) => row.props.accessibilityLabel))
    .toEqual(['필터, 다시 검색', '보험, 다시 검색']));
  expect(screen.queryByRole('button', { name: '지우기' })).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: '검색 기록 삭제' }));
  expect(screen.getByText('내 최근 검색어를 모두 지울까요? 다른 가족의 기록은 그대로예요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(clearRecentSearches).not.toHaveBeenCalled();
  jest.mocked(clearRecentSearches).mockRejectedValueOnce(new Error('offline'));
  await fireEvent.press(screen.getByRole('button', { name: '검색 기록 삭제' }));
  await fireEvent.press(screen.getByRole('button', { name: '검색 기록 지우기' }));
  expect(await screen.findByText('검색 기록을 지우지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '필터, 다시 검색' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '검색 기록 지우기' }));
  expect(await screen.findByText('최근 검색어가 없어요. 찾은 검색어는 나에게만 10개까지 보여요.')).toBeTruthy();
  expect(clearRecentSearches).toHaveBeenLastCalledWith('home');
  expect(screen.queryByRole('button', { name: '검색 기록 삭제' })).toBeNull();
});

test('a failed search or recent list can be retried; a search runs afresh each time', async () => {
  jest.mocked(listRecentSearches).mockRejectedValueOnce(new Error('offline'));
  await show(<SearchView householdId="home" onOpen={jest.fn()} />);
  expect(await screen.findByText('최근 검색어를 불러오지 못했어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '최근 검색어 다시 불러오기' }));
  expect(await screen.findByRole('button', { name: '보험, 다시 검색' })).toBeTruthy();

  jest.mocked(searchHousehold).mockRejectedValueOnce(new Error('offline'));
  await fireEvent.changeText(screen.getByLabelText('검색어'), '계약');
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  expect(await screen.findByText('검색하지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(await screen.findByRole('button', { name: rowLabel(deadline) })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  await waitFor(() => expect(searchHousehold).toHaveBeenCalledTimes(3));
});

test('one kind shows its first 50 with the full count and no further link', async () => {
  const many = Array.from({ length: 50 }, (_, n) => result('ITEM', `m${n}`, `수건 ${String(n + 1).padStart(2, '0')}`, 60));
  jest.mocked(searchHousehold).mockResolvedValue(many);
  await show(<SearchView householdId="home" onOpen={jest.fn()} />);
  await fireEvent.press(within(await screen.findByLabelText('검색 범위')).getByRole('radio', { name: '물건' }));
  await fireEvent.changeText(screen.getByLabelText('검색어'), '수건');
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  expect(await screen.findByRole('header', { name: '물건 60개' })).toBeTruthy();
  expect(searchHousehold).toHaveBeenLastCalledWith({ householdId: 'home', keyword: '수건', category: 'ITEM' });
  expect(screen.getAllByRole('button', { name: /^수건 \d+, / })).toHaveLength(50);
  expect(screen.queryByRole('button', { name: /모두 보기$/ })).toBeNull();
});
