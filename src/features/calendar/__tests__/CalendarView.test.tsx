import type { ReactElement } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { listHouseholdMembers, type HouseholdMember } from '@/features/household/household';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import { CalendarView } from '../CalendarView';
import { MarkColorPicker } from '../MarkColorPicker';
import {
  calendarRange, dayCellLabel, eventDetail, listCalendarEvents, monthStart, periodTitle, shiftDay, type CalendarEvent,
} from '../calendar';
import { defaultMarkColors, markHex, type MarkColor } from '../markColors';
import { readStoredMarkColors, writeStoredMarkColors } from '../markColorStorage';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
let mockAccount = 'me-account';
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: mockAccount } }, loading: false }) }));
jest.mock('../markColorStorage', () => ({ readStoredMarkColors: jest.fn(), writeStoredMarkColors: jest.fn() }));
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
const fill = (element: { props: { style?: unknown } }) => (StyleSheet.flatten(element.props.style as never) as { backgroundColor?: string }).backgroundColor;
/** The dots of a day cell, in order, as their colors. */
const dots = (cell: Parameters<typeof within>[0]) => within(cell).getByTestId('day-dots').children.map((dot) => fill(dot as never));
const hexes = (...chosen: MarkColor[]) => chosen.map(markHex);
/** The settings' colors above the home's calendar, as the app keeps the calendar mounted under them (S24-E). */
const settings = () => within(screen.getByTestId('settings'));
const both = () => <><View testID="settings"><MarkColorPicker actorId="me-account" /></View><View testID="home"><CalendarView householdId="home" {...callbacks()} /></View></>;
const homeLegend = () => (['TASK', 'CONSUMABLE', 'DEADLINE', 'BIRTHDAY'] as const).map((mark) => fill(within(screen.getByTestId('home')).getByTestId(`legend-${mark}`)));
const legend = () => (['TASK', 'CONSUMABLE', 'DEADLINE', 'BIRTHDAY'] as const).map((mark) => fill(screen.getByTestId(`legend-${mark}`)));

beforeEach(() => {
  jest.resetAllMocks();
  mockAccount = 'me-account';
  jest.mocked(readStoredMarkColors).mockResolvedValue(null);
  jest.mocked(writeStoredMarkColors).mockResolvedValue(undefined);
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
  // S24-D: a dot for each kind; white on the chosen day's fill.
  expect(dots(cell)).toEqual(['#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF']);
  // Today's birthday says so; the expiry beside it keeps its category.
  const row = screen.getByRole('button', { name: '엄마 생일, 생일 · 오늘 생일 · 선택한 가족만' });
  expect(screen.getByRole('button', { name: '자동차 보험, 만료 · 만료 임박 · 자동차' })).toBeTruthy();
  await fireEvent.press(row);
  expect(on.onOpenEvent).toHaveBeenCalledWith(birthday);

  const otherCell = screen.getByRole('button', { name: dayCellLabel(otherDay, today, { TASK: 0, CONSUMABLE: 0, DEADLINE: 0, BIRTHDAY: 1 }) });
  expect(dots(otherCell)).toEqual(hexes('BROWN'));
  await fireEvent.press(otherCell);
  expect(dots(cell)).toEqual(hexes('BRICK', 'GREEN', 'MUSTARD', 'BROWN'));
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

test('S24-D a day has one dot for each kind whatever the count, the legend names the colors, and an empty day has none', async () => {
  jest.mocked(listCalendarEvents).mockResolvedValue([elsewhere, { ...elsewhere, id: 'o3' }, { ...sameDay[1], event_date: otherDay }]);
  await show(<CalendarView householdId="home" {...callbacks()} />);
  // How many there are is still read aloud.
  expect(dots(await screen.findByRole('button', { name: dayCellLabel(otherDay, today, { TASK: 2, CONSUMABLE: 0, DEADLINE: 1, BIRTHDAY: 0 }) }))).toEqual(hexes('BRICK', 'MUSTARD'));
  expect(dots(screen.getByRole('button', { name: dayCellLabel(today, today, undefined) }))).toEqual([]);
  expect(legend()).toEqual(hexes('BRICK', 'GREEN', 'MUSTARD', 'BROWN'));
  for (const word of ['집안일', '교체', '만료', '생일']) expect(screen.getByText(word)).toBeTruthy();
});

test('S24-E the colors are chosen in the settings: the calendar has no such button and follows at once, it is kept for me, and a color in use is swapped', async () => {
  jest.mocked(listCalendarEvents).mockResolvedValue([elsewhere, { ...sameDay[2], event_date: otherDay }]);
  await show(both());
  const cell = await screen.findByRole('button', { name: dayCellLabel(otherDay, today, { TASK: 1, CONSUMABLE: 1, DEADLINE: 0, BIRTHDAY: 0 }) });
  expect(readStoredMarkColors).toHaveBeenCalledWith('me-account');
  expect(screen.queryByRole('button', { name: /점 색/ })).toBeNull();
  expect(screen.getByText('홈 달력의 점 색이에요. 고르면 바로 바뀌고, 이 기기의 내 달력에만 적용돼요.')).toBeTruthy();
  // Nothing to go back to yet.
  expect(screen.queryByRole('button', { name: '기본 색으로' })).toBeNull();
  const swatches = (kind: string) => within(screen.getByLabelText(`${kind} 색`));
  expect(swatches('집안일').getByRole('radio', { name: '벽돌색', checked: true })).toBeTruthy();
  await fireEvent.press(swatches('집안일').getByRole('radio', { name: '파랑' }));
  expect(swatches('집안일').getByRole('radio', { name: '파랑', checked: true })).toBeTruthy();
  expect(dots(cell)).toEqual(hexes('BLUE', 'GREEN'));
  expect(homeLegend()).toEqual(hexes('BLUE', 'GREEN', 'MUSTARD', 'BROWN'));
  expect(fill(settings().getByTestId('legend-TASK'))).toBe(markHex('BLUE'));
  await waitFor(() => expect(writeStoredMarkColors).toHaveBeenLastCalledWith('me-account', JSON.stringify({ ...defaultMarkColors, TASK: 'BLUE' })));
  expect(screen.queryByText(/서로 바꿨어요/)).toBeNull();

  await fireEvent.press(within(screen.getByLabelText('바꿀 일정')).getByRole('radio', { name: '교체' }));
  expect(swatches('교체').getByRole('radio', { name: '초록', checked: true })).toBeTruthy();
  await fireEvent.press(swatches('교체').getByRole('radio', { name: '파랑' }));
  expect(screen.getByText('두 색을 서로 바꿨어요. 교체 파랑, 집안일 초록')).toBeTruthy();
  expect(dots(cell)).toEqual(hexes('GREEN', 'BLUE'));

  // Back to the app's own colors: nothing is left stored.
  await fireEvent.press(screen.getByRole('button', { name: '기본 색으로' }));
  expect(dots(cell)).toEqual(hexes('BRICK', 'GREEN'));
  await waitFor(() => expect(writeStoredMarkColors).toHaveBeenLastCalledWith('me-account', null));
  expect(screen.queryByRole('button', { name: '기본 색으로' })).toBeNull();
  // The colors do not touch what is read.
  expect(listCalendarEvents).toHaveBeenCalledTimes(1);
});

test('S24-D my stored colors show when the calendar opens; another account starts from its own', async () => {
  jest.mocked(readStoredMarkColors).mockImplementation(async (actor) => (actor === 'me-account' ? JSON.stringify({ ...defaultMarkColors, TASK: 'PINK' }) : null));
  const on = callbacks();
  const view = await show(<CalendarView householdId="home" {...on} />);
  await waitFor(() => expect(legend()).toEqual(hexes('PINK', 'GREEN', 'MUSTARD', 'BROWN')));
  mockAccount = other;
  await view.rerender(<SafeAreaProvider initialMetrics={{
    frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
  }}><CalendarView householdId="home" refreshSignal={1} {...on} /></SafeAreaProvider>);
  await waitFor(() => expect(readStoredMarkColors).toHaveBeenLastCalledWith(other));
  expect(legend()).toEqual(hexes('BRICK', 'GREEN', 'MUSTARD', 'BROWN'));
});

test('S24-D a stored choice read late does not undo what I just chose; colors that cannot be read or kept still work', async () => {
  const arrive: ((stored: string | null) => void)[] = [];
  jest.mocked(readStoredMarkColors).mockImplementation(() => new Promise((resolve) => { arrive.push(resolve); }));
  const view = await show(both());
  // The settings and the calendar each read, and neither read comes back before the choice.
  await waitFor(() => expect(arrive).toHaveLength(2));
  await fireEvent.press(within(screen.getByLabelText('집안일 색')).getByRole('radio', { name: '청록' }));
  await act(async () => { for (const answer of arrive) answer(JSON.stringify({ ...defaultMarkColors, TASK: 'PINK' })); });
  expect(fill(settings().getByTestId('legend-TASK'))).toBe(markHex('TEAL'));
  expect(homeLegend()[0]).toBe(markHex('TEAL'));
  await view.unmount();

  jest.mocked(readStoredMarkColors).mockRejectedValue(new Error('locked'));
  jest.mocked(writeStoredMarkColors).mockRejectedValueOnce(new Error('full'));
  await show(both());
  expect(homeLegend()[0]).toBe(markHex('BRICK'));
  await fireEvent.press(within(screen.getByLabelText('집안일 색')).getByRole('radio', { name: '파랑' }));
  expect(homeLegend()[0]).toBe(markHex('BLUE'));
  const unsaved = '색을 이 기기에 저장하지 못했어요. 앱을 다시 열면 전 색으로 보일 수 있어요.';
  expect(await screen.findByText(unsaved)).toBeTruthy();
  // The next one is kept, and the warning goes.
  await fireEvent.press(within(screen.getByLabelText('집안일 색')).getByRole('radio', { name: '회색' }));
  await waitFor(() => expect(writeStoredMarkColors).toHaveBeenLastCalledWith('me-account', JSON.stringify({ ...defaultMarkColors, TASK: 'GRAY' })));
  expect(screen.queryByText(unsaved)).toBeNull();
});

test('S24-E a calendar opened while a choice is still being written waits for it and shows that choice', async () => {
  let stored: string | null = null;
  let finish: () => void = () => undefined;
  jest.mocked(readStoredMarkColors).mockImplementation(async () => stored);
  jest.mocked(writeStoredMarkColors).mockImplementationOnce((_actor, value) => new Promise((resolve) => { finish = () => { stored = value; resolve(); }; }));
  const view = await show(<MarkColorPicker actorId="me-account" />);
  await fireEvent.press(within(screen.getByLabelText('집안일 색')).getByRole('radio', { name: '빨강' }));
  await waitFor(() => expect(writeStoredMarkColors).toHaveBeenCalledTimes(1));
  await view.unmount();
  await show(<CalendarView householdId="home" {...callbacks()} />);
  expect(legend()[0]).toBe(markHex('BRICK'));
  await act(async () => { finish(); });
  await waitFor(() => expect(legend()[0]).toBe(markHex('RED')));
});
