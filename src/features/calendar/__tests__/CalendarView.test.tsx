import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { listHouseholdMembers, type HouseholdMember } from '@/features/household/household';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import { CalendarView } from '../CalendarView';
import {
  calendarRange, dayCellLabel, eventDetail, listCalendarEvents, monthStart, periodTitle, shiftDay, type CalendarEvent,
} from '../calendar';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('../calendar', () => ({ ...jest.requireActual('../calendar'), listCalendarEvents: jest.fn() }));
jest.mock('@/features/household/household', () => ({ ...jest.requireActual('@/features/household/household'), listHouseholdMembers: jest.fn() }));

const today = householdToday();
const other = 'other-account-id';
const otherDay = today.endsWith('-01') ? addDays(today, 1) : monthStart(today);
const member = (user_id: string, joined_at: string): HouseholdMember => ({ household_id: 'home', user_id, role: 'MEMBER', joined_at });
const event = (id: string, title: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  kind: 'TASK', id, title, event_date: today, event_time: null, status: 'READY', late: false, assignees: ['me-account'], item_name: null,
  category: null, visibility: null, repeating: false, ...extra,
});
// TC-014: one day with all three kinds.
const sameDay = [
  event('o1', '세탁소', { event_time: '08:30:00' }),
  event('d1', '자동차 보험', { kind: 'DEADLINE', status: 'DUE_SOON', assignees: [], category: 'CAR', visibility: 'HOUSEHOLD' }),
  event('c1', '공기청정기 필터', { kind: 'CONSUMABLE', status: 'DUE_SOON', assignees: [other], item_name: '공기청정기' }),
];
const elsewhere = event('o2', '분리수거', { event_date: otherDay, assignees: ['me-account', other] });
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>);
const callbacks = () => ({
  onOpenEvent: jest.fn(), onAddTask: jest.fn(), onAddDeadline: jest.fn(), onOpenDeadlines: jest.fn(), onOpenConsumables: jest.fn(),
});
const rowLabel = (row: CalendarEvent) => `${row.title}, ${eventDetail(row, 'me-account')}`;
const lastCall = () => jest.mocked(listCalendarEvents).mock.lastCall?.[0];

/** A chosen day as the add buttons name it: "내일" or "12월 30일", without the weekday. */
const dayWord = (day: string) => formatDay(day, today).replace(/ \(.\)$/, '');
beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.mocked(listHouseholdMembers).mockResolvedValue([member('me-account', '2026-01-01T00:00:00Z'), member(other, '2026-02-01T00:00:00Z')]);
  jest.mocked(listCalendarEvents).mockImplementation(async ({ from, to, filters }) => [...sameDay, elsewhere]
    .filter((row) => row.event_date >= from && row.event_date <= to && filters.kinds.includes(row.kind)
      && (!filters.assignee || row.assignees.includes(filters.assignee))));
});
afterEach(() => { jest.restoreAllMocks(); });

test('TC-014: the month shows each kind on a day, the chosen day lists every event, and an event opens its detail', async () => {
  const on = callbacks();
  await show(<CalendarView householdId="home" {...on} />);
  expect(screen.getByRole('header', { name: periodTitle('MONTH', today) })).toBeTruthy();
  const todayCell = await screen.findByRole('button', { name: dayCellLabel(today, today, { TASK: 1, CONSUMABLE: 1, DEADLINE: 1, BIRTHDAY: 0 }) });
  expect(todayCell.props.accessibilityState.selected).toBe(true);
  expect(lastCall()).toEqual({ householdId: 'home', ...calendarRange('MONTH', today), today,
    filters: { kinds: ['TASK', 'CONSUMABLE', 'DEADLINE'], assignee: null } });
  expect(screen.getByRole('header', { name: `${formatDay(today, today)} 일정` })).toBeTruthy();
  const rows = screen.getAllByRole('button', { name: /^(세탁소|자동차 보험|공기청정기 필터), / }).map((row) => row.props.accessibilityLabel);
  expect(rows).toEqual(sameDay.map(rowLabel));
  expect(rows[0]).toBe('세탁소, 집안일 · 08:30 · 예정 · 나');
  await fireEvent.press(screen.getByRole('button', { name: rowLabel(sameDay[2]) }));
  expect(on.onOpenEvent).toHaveBeenCalledWith(sameDay[2]);
  // S21-F: faces beside the events that have an assignee; none beside the unassigned deadline.
  const faces = sameDay.map((row) => within(screen.getByRole('button', { name: rowLabel(row) }))
    .queryByTestId('assignee-faces', { includeHiddenElements: true }) !== null);
  expect(faces).toEqual([true, false, true]);

  await fireEvent.press(screen.getByRole('button', { name: dayCellLabel(otherDay, today, { TASK: 1, CONSUMABLE: 0, DEADLINE: 0, BIRTHDAY: 0 }) }));
  expect(screen.getByRole('header', { name: `${formatDay(otherDay, today)} 일정` })).toBeTruthy();
  expect(screen.getByRole('button', { name: rowLabel(elsewhere) })).toBeTruthy();
  expect(screen.queryByRole('button', { name: rowLabel(sameDay[0]) })).toBeNull();
  expect(listCalendarEvents).toHaveBeenCalledTimes(1);
  // S24-C: another day is named, since the entry is made for that day.
  expect(screen.queryByRole('button', { name: /^(이 날|오늘) / })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: `${dayWord(otherDay)} 집안일 등록` }));
  expect(on.onAddTask).toHaveBeenCalledWith(otherDay);
  await fireEvent.press(screen.getByRole('button', { name: `${dayWord(otherDay)} 만료 등록` }));
  expect(on.onAddDeadline).toHaveBeenCalledWith(otherDay);

  const empty = [1, 2, 3].map((days) => addDays(otherDay, days)).find((day) => day !== today && day.slice(0, 7) === today.slice(0, 7))!;
  await fireEvent.press(screen.getByRole('button', { name: dayCellLabel(empty, today, undefined) }));
  expect(screen.getByText('일정이 없어요.')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '만료일 관리' }));
  await fireEvent.press(screen.getByRole('button', { name: '소모품 교체 관리' }));
  expect([on.onOpenDeadlines, on.onOpenConsumables].map((handler) => handler.mock.calls.length)).toEqual([1, 1]);
});

test('CAL-001 moves by month or week, comes back to today, and reads each period once', async () => {
  await show(<CalendarView householdId="home" {...callbacks()} />);
  await screen.findByRole('button', { name: /, 오늘, / });
  await fireEvent.press(screen.getByRole('button', { name: '다음 달' }));
  const next = shiftDay('MONTH', today, 1);
  expect(screen.getByRole('header', { name: periodTitle('MONTH', next) })).toBeTruthy();
  await waitFor(() => expect(lastCall()).toEqual(expect.objectContaining(calendarRange('MONTH', next))));
  await fireEvent.press(screen.getByRole('button', { name: '이전 달' }));
  await fireEvent.press(screen.getByRole('button', { name: '이전 달' }));
  await waitFor(() => expect(lastCall()).toEqual(expect.objectContaining(calendarRange('MONTH', shiftDay('MONTH', today, -1)))));
  await fireEvent.press(screen.getByRole('button', { name: '오늘' }));
  expect(screen.getByRole('header', { name: `${formatDay(today, today)} 일정` })).toBeTruthy();

  await fireEvent.press(screen.getByRole('radio', { name: '주' }));
  await waitFor(() => expect(lastCall()).toEqual(expect.objectContaining(calendarRange('WEEK', today))));
  expect(screen.getByRole('header', { name: periodTitle('WEEK', today) })).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /요일, / })).toHaveLength(7);
  await fireEvent.press(screen.getByRole('button', { name: '이전 주' }));
  await waitFor(() => expect(lastCall()).toEqual(expect.objectContaining(calendarRange('WEEK', addDays(today, -7)))));
  expect(screen.getByRole('header', { name: `${formatDay(addDays(today, -7), today)} 일정` })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '다음 주' }));
  await fireEvent.press(screen.getByRole('radio', { name: '월' }));
  await waitFor(() => expect(lastCall()).toEqual(expect.objectContaining(calendarRange('MONTH', today))));

  expect(screen.queryByText(/1년 뒤의 반복 집안일/)).toBeNull();
  for (let step = 0; step < 13; step += 1) await fireEvent.press(screen.getByRole('button', { name: '다음 달' }));
  expect(await screen.findByText('1년 뒤의 반복 집안일은 아직 만들어지지 않아 표시하지 않아요.')).toBeTruthy();
});

test('CAL001_BTN_Filter narrows by kind (one at least) and by person; a failed read can be retried', async () => {
  await show(<CalendarView householdId="home" {...callbacks()} />);
  await screen.findByRole('button', { name: rowLabel(sameDay[1]) });
  // S24-A: folded until asked for; folded again while something is left out, the button says so.
  expect(screen.queryByLabelText('일정 유형')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '필터' }));
  const kinds = () => within(screen.getByLabelText('일정 유형'));
  await fireEvent.press(kinds().getByRole('checkbox', { name: '만료·생일' }));
  await waitFor(() => expect(lastCall()?.filters).toEqual({ kinds: ['TASK', 'CONSUMABLE'], assignee: null }));
  expect(screen.queryByRole('button', { name: rowLabel(sameDay[1]) })).toBeNull();
  expect(await screen.findByRole('button', { name: dayCellLabel(today, today, { TASK: 1, CONSUMABLE: 1, DEADLINE: 0, BIRTHDAY: 0 }) })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '필터 닫기' }));
  expect(screen.queryByLabelText('일정 유형')).toBeNull();
  expect(screen.queryByRole('button', { name: rowLabel(sameDay[1]) })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '필터 (일부만 보는 중)' }));
  await fireEvent.press(kinds().getByRole('checkbox', { name: '교체' }));
  await fireEvent.press(kinds().getByRole('checkbox', { name: '집안일' }));
  expect(screen.getByText('일정 유형을 하나 이상 골라 주세요.')).toBeTruthy();
  expect(kinds().getByRole('checkbox', { name: '집안일', checked: true })).toBeTruthy();
  await fireEvent.press(kinds().getByRole('checkbox', { name: '만료·생일' }));
  expect(screen.queryByText('일정 유형을 하나 이상 골라 주세요.')).toBeNull();
  await waitFor(() => expect(lastCall()?.filters.kinds).toEqual(['TASK', 'DEADLINE']));

  const people = within(await screen.findByLabelText('담당자'));
  await fireEvent.press(people.getByRole('radio', { name: '구성원 other-ac' }));
  await waitFor(() => expect(lastCall()?.filters).toEqual({ kinds: ['TASK', 'DEADLINE'], assignee: other }));
  await fireEvent.press(people.getByRole('radio', { name: '전체' }));
  await waitFor(() => expect(lastCall()?.filters.assignee).toBeNull());
  // Every kind but one person's is narrowed as well; everything again is not.
  await fireEvent.press(kinds().getByRole('checkbox', { name: '교체' }));
  await fireEvent.press(people.getByRole('radio', { name: '나' }));
  await fireEvent.press(screen.getByRole('button', { name: '필터 닫기' }));
  await fireEvent.press(screen.getByRole('button', { name: '필터 (일부만 보는 중)' }));
  await fireEvent.press(within(screen.getByLabelText('담당자')).getByRole('radio', { name: '전체' }));
  await fireEvent.press(screen.getByRole('button', { name: '필터 닫기' }));
  expect(screen.getByRole('button', { name: '필터' })).toBeTruthy();

  jest.mocked(listCalendarEvents).mockRejectedValueOnce(new Error('offline'));
  await fireEvent.press(screen.getByRole('button', { name: '다음 달' }));
  expect(await screen.findByText('일정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  await waitFor(() => expect(screen.queryByText('일정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeNull());
});

test('CAL-001 reads the period again when the tab is shown, so a change elsewhere shows', async () => {
  const on = callbacks();
  const view = await show(<CalendarView householdId="home" {...on} />);
  await screen.findByRole('button', { name: rowLabel(sameDay[0]) });
  jest.mocked(listCalendarEvents).mockResolvedValue([sameDay[1]]);
  await view.rerender(<SafeAreaProvider initialMetrics={{
    frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
  }}><CalendarView householdId="home" refreshSignal={1} {...on} /></SafeAreaProvider>);
  await waitFor(() => expect(screen.queryByRole('button', { name: rowLabel(sameDay[0]) })).toBeNull());
  expect(screen.getByRole('button', { name: rowLabel(sameDay[1]) })).toBeTruthy();
  expect(listCalendarEvents).toHaveBeenCalledTimes(2);
  expect(jest.mocked(listCalendarEvents).mock.calls[1][0]).toEqual(jest.mocked(listCalendarEvents).mock.calls[0][0]);
});

test('S23-F a birthday has its own mark in the cell and its own row; the chosen day can start a birthday', async () => {
  const birthday = event('b1', '엄마 생일', { kind: 'DEADLINE', status: 'DUE_SOON', assignees: [], category: 'BIRTHDAY', visibility: 'SELECTED' });
  const later = event('b2', '하준 생일', { kind: 'DEADLINE', status: 'DUE_SOON', assignees: [], category: 'BIRTHDAY', visibility: 'SELECTED', event_date: otherDay });
  jest.mocked(listCalendarEvents).mockImplementation(async ({ filters }) => [...sameDay, birthday, later].filter((row) => filters.kinds.includes(row.kind)));
  const onAddBirthday = jest.fn();
  const on = { ...callbacks(), onAddBirthday };
  await show(<CalendarView householdId="home" {...on} />);
  const cell = await screen.findByRole('button', { name: dayCellLabel(today, today, { TASK: 1, CONSUMABLE: 1, DEADLINE: 1, BIRTHDAY: 1 }) });
  expect(within(cell).getByText('집1 교1 만1 생1')).toBeTruthy();
  expect(screen.getByText('집: 집안일 · 교: 소모품 교체 · 만: 만료일 · 생: 생일')).toBeTruthy();
  // Today's birthday says so; the expiry beside it keeps its category.
  const row = screen.getByRole('button', { name: '엄마 생일, 생일 · 오늘 생일 · 선택한 가족만' });
  expect(screen.getByRole('button', { name: '자동차 보험, 만료 · 만료 임박 · 자동차' })).toBeTruthy();
  await fireEvent.press(row);
  expect(on.onOpenEvent).toHaveBeenCalledWith(birthday);

  const otherCell = screen.getByRole('button', { name: dayCellLabel(otherDay, today, { TASK: 0, CONSUMABLE: 0, DEADLINE: 0, BIRTHDAY: 1 }) });
  expect(within(otherCell).getByText('생1')).toBeTruthy();
  await fireEvent.press(otherCell);
  expect(screen.getByRole('button', { name: '하준 생일, 생일 · 곧 생일 · 선택한 가족만' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: `${dayWord(otherDay)} 생일 등록` }));
  expect(onAddBirthday).toHaveBeenCalledWith(otherDay);
  expect(on.onAddDeadline).not.toHaveBeenCalled();
  expect(on.onAddTask).not.toHaveBeenCalled();

  // The server reads a birthday with the deadlines, so one chip hides both.
  await fireEvent.press(screen.getByRole('button', { name: '필터' }));
  await fireEvent.press(within(screen.getByLabelText('일정 유형')).getByRole('checkbox', { name: '만료·생일' }));
  await waitFor(() => expect(lastCall()?.filters.kinds).toEqual(['TASK', 'CONSUMABLE']));
  await waitFor(() => expect(screen.queryByRole('button', { name: /^하준 생일, / })).toBeNull());
  await screen.unmount();

  // A caller without the birthday form does not offer it.
  await show(<CalendarView householdId="home" {...callbacks()} />);
  await screen.findByRole('button', { name: /^엄마 생일, / });
  expect(screen.queryByRole('button', { name: /생일 등록$/ })).toBeNull();
  expect(screen.getByRole('button', { name: '오늘 만료 등록' })).toBeTruthy();
});
