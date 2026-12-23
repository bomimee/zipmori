import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { listHouseholdMembers, type HouseholdMember } from '@/features/household/household';
import { addDays, addMonths, dayInWords, formatDay, householdToday, monthStart } from '@/shared/dates';
import { ActivityView } from '../ActivityView';
import { activityDetail, activityPageSize, listFamilyActivity, type Activity, type ActivityFilters } from '../activity';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('../activity', () => ({ ...jest.requireActual('../activity'), listFamilyActivity: jest.fn() }));
jest.mock('@/features/household/household', () => ({ ...jest.requireActual('@/features/household/household'), listHouseholdMembers: jest.fn() }));

const today = householdToday();
const other = 'other-account-id';
const member = (user_id: string, joined_at: string): HouseholdMember => ({ household_id: 'home', user_id, role: 'MEMBER', joined_at });
const activity = (n: number, extra: Partial<Activity> = {}): Activity => ({
  kind: 'ITEM', action: 'CREATED', actor_id: 'me-account', occurred_at: `2026-12-11T00:${String(59 - (n % 60)).padStart(2, '0')}:00.000001+00:00`,
  target_id: `item-${n}`, title: `물건 ${n}`, item_name: null, detail: null, source_deleted: false, cursor_key: `I${String(1000 - n).padStart(4, '0')}`,
  total_count: 25, ...extra,
});
// 25 activities: a full page, then 5 more. One is a deleted item, one a task done by another member.
const all = Array.from({ length: 25 }, (_, n) => activity(n, n === 1 ? { source_deleted: true, title: '버린 의자' }
  : n === 2 ? { kind: 'TASK', action: 'COMPLETED', actor_id: other, title: '빨래', target_id: 'occ-2' } : {}));
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>);
const rowLabel = (row: Activity) => `${row.title}, ${activityDetail(row, 'me-account', today)}`;
const lastFilters = () => jest.mocked(listFamilyActivity).mock.lastCall?.[0].filters;

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  // The other member joined first; the filter still lists me first.
  jest.mocked(listHouseholdMembers).mockResolvedValue([member(other, '2026-01-01T00:00:00Z'), member('me-account', '2026-02-01T00:00:00Z')]);
  // A minimal server: filters by kind and member, newest first, a page after the cursor.
  jest.mocked(listFamilyActivity).mockImplementation(async ({ filters, after }: { filters: ActivityFilters; after?: { at: string; key: string } | null }) => {
    const matched = all.filter((row) => (filters.type === 'ALL' || row.kind === filters.type) && (!filters.member || row.actor_id === filters.member))
      .map((row) => ({ ...row, total_count: 0 }));
    matched.forEach((row) => { row.total_count = matched.length; });
    const start = after ? matched.findIndex((row) => row.cursor_key === after.key) + 1 : 0;
    const rows = matched.slice(start, start + activityPageSize);
    const last = rows.at(-1);
    return { rows, next: rows.length === activityPageSize && last ? { at: last.occurred_at, key: last.cursor_key } : null };
  });
});
afterEach(() => { jest.restoreAllMocks(); });

test('FAM-003 shows the last 30 days newest first with the count, a page at a time; a deleted source cannot be opened', async () => {
  const onOpen = jest.fn();
  await show(<ActivityView householdId="home" onOpen={onOpen} />);
  expect(await screen.findByText(`${formatDay(addDays(today, -30), today)} ~ ${formatDay(today, today)} · 활동 25건`)).toBeTruthy();
  expect(lastFilters()).toEqual({ type: 'ALL', member: null, from: addDays(today, -30), to: today });
  expect(screen.getByLabelText('시작 날짜 (예: 2026-03-01)').props.value).toBe(addDays(today, -30));
  expect(screen.getAllByRole('button', { name: /, (나|구성원 other-ac) · / })).toHaveLength(activityPageSize);

  const gone = screen.getByRole('button', { name: rowLabel(all[1]) });
  expect(gone.props.accessibilityState.disabled).toBe(true);
  expect(rowLabel(all[1])).toContain('삭제된 항목');
  expect(screen.getByText('삭제된 항목의 기록은 남지만 열 수 없어요.')).toBeTruthy();
  await fireEvent.press(gone);
  expect(onOpen).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: rowLabel(all[2]) }));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ target_id: 'occ-2' }), '/tasks/occ-2');

  await fireEvent.press(screen.getByRole('button', { name: '더 보기' }));
  expect(await screen.findByRole('button', { name: rowLabel(all[24]) })).toBeTruthy();
  expect(jest.mocked(listFamilyActivity).mock.lastCall?.[0].after).toEqual({ at: all[19].occurred_at, key: all[19].cursor_key });
  expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();
});

test('FAM003_BTN_Filter applies kind, member and dates together; reversed or unreal dates are refused; reset brings the defaults back', async () => {
  await show(<ActivityView householdId="home" onOpen={jest.fn()} />);
  await screen.findByText(/활동 25건/);
  await fireEvent.press(within(screen.getByLabelText('유형')).getByRole('radio', { name: '할 일' }));
  expect(within(await screen.findByLabelText('구성원')).getAllByRole('radio').map((radio) => radio.props.accessibilityLabel))
    .toEqual(['전체', '나', '구성원 other-ac']);
  await fireEvent.press(within(screen.getByLabelText('구성원')).getByRole('radio', { name: '구성원 other-ac' }));
  expect(listFamilyActivity).toHaveBeenCalledTimes(1);
  // S23-A: quick days are named after their field; text typed afterwards still replaces them.
  await fireEvent.press(screen.getByRole('button', { name: '종료 날짜 달력 열기' }));
  await fireEvent.press(screen.getByRole('button', { name: '종료 날짜 달력: 다음 달' }));
  expect(screen.getByRole('button', { name: dayInWords(addMonths(monthStart(today), 1), today) }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByRole('button', { name: '종료 날짜 달력 닫기' }));
  await fireEvent.press(screen.getByRole('button', { name: '시작 날짜: 어제' }));
  expect(screen.getByLabelText('시작 날짜 (예: 2026-03-01)').props.value).toBe(addDays(today, -1));
  expect(screen.queryByRole('button', { name: '종료 날짜: 일주일 전' })).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('시작 날짜 (예: 2026-03-01)'), ` ${addDays(today, -7)} `);
  await fireEvent.press(screen.getByRole('button', { name: '조건 적용' }));
  await waitFor(() => expect(lastFilters()).toEqual({ type: 'TASK', member: other, from: addDays(today, -7), to: today }));
  expect(await screen.findByText(`${formatDay(addDays(today, -7), today)} ~ ${formatDay(today, today)} · 활동 1건`)).toBeTruthy();

  await fireEvent.changeText(screen.getByLabelText('종료 날짜 (예: 2026-03-31)'), addDays(today, -8));
  await fireEvent.press(screen.getByRole('button', { name: '조건 적용' }));
  expect(screen.getByText('종료 날짜는 시작 날짜와 같거나 뒤여야 해요.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('시작 날짜 (예: 2026-03-01)'), '2026-02-30');
  await fireEvent.press(screen.getByRole('button', { name: '조건 적용' }));
  expect(screen.getByText('시작 날짜를 2026-03-01처럼 입력해 주세요.')).toBeTruthy();
  expect(listFamilyActivity).toHaveBeenCalledTimes(2);

  await fireEvent.press(screen.getByRole('button', { name: '초기화' }));
  await waitFor(() => expect(lastFilters()).toEqual({ type: 'ALL', member: null, from: addDays(today, -30), to: today }));
  expect(screen.queryByText('시작 날짜를 2026-03-01처럼 입력해 주세요.')).toBeNull();
  expect(screen.getByLabelText('종료 날짜 (예: 2026-03-31)').props.value).toBe(today);
  expect(within(screen.getByLabelText('유형')).getByRole('radio', { name: '전체', checked: true })).toBeTruthy();

  jest.mocked(listFamilyActivity).mockImplementation(async () => ({ rows: [], next: null }));
  await fireEvent.press(within(screen.getByLabelText('유형')).getByRole('radio', { name: '갱신' }));
  await fireEvent.press(screen.getByRole('button', { name: '조건 적용' }));
  expect(await screen.findByText('이 조건에 맞는 활동이 없어요.')).toBeTruthy();
});

test('FAM001_EVT_SelectMember opens FAM-003 already filtered to that member; reset shows everyone again', async () => {
  await show(<ActivityView householdId="home" member={other} onOpen={jest.fn()} />);
  expect(await screen.findByText(/활동 1건/)).toBeTruthy();
  expect(listFamilyActivity).toHaveBeenCalledTimes(1);
  expect(lastFilters()).toEqual({ type: 'ALL', member: other, from: addDays(today, -30), to: today });
  expect(within(await screen.findByLabelText('구성원')).getByRole('radio', { name: '구성원 other-ac', checked: true })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '초기화' }));
  await waitFor(() => expect(lastFilters()).toEqual({ type: 'ALL', member: null, from: addDays(today, -30), to: today }));
  expect(await screen.findByText(/활동 25건/)).toBeTruthy();
});

test('a failed read or page can be retried, and the list reads again when shown', async () => {
  const onOpen = jest.fn();
  jest.mocked(listFamilyActivity).mockRejectedValueOnce(new Error('offline'));
  const view = await show(<ActivityView householdId="home" onOpen={onOpen} />);
  expect(await screen.findByText('가족 활동을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(await screen.findByText(/활동 25건/)).toBeTruthy();

  const pages = jest.mocked(listFamilyActivity).getMockImplementation()!;
  jest.mocked(listFamilyActivity).mockRejectedValueOnce(new Error('offline'));
  await fireEvent.press(screen.getByRole('button', { name: '더 보기' }));
  expect(await screen.findByText('가족 활동을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeTruthy();
  jest.mocked(listFamilyActivity).mockImplementation(pages);
  await fireEvent.press(screen.getByRole('button', { name: '더 보기' }));
  expect(await screen.findByRole('button', { name: rowLabel(all[24]) })).toBeTruthy();

  const calls = jest.mocked(listFamilyActivity).mock.calls.length;
  await view.rerender(<SafeAreaProvider initialMetrics={{
    frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
  }}><ActivityView householdId="home" refreshSignal={1} onOpen={onOpen} /></SafeAreaProvider>);
  await waitFor(() => expect(jest.mocked(listFamilyActivity).mock.calls.length).toBe(calls + 1));
  expect(jest.mocked(listFamilyActivity).mock.lastCall?.[0].after).toBeNull();
});
