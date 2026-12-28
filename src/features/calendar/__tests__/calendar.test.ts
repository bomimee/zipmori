import { fillTaskOccurrences } from '@/features/tasks/repeat';
import { supabase } from '@/lib/supabase';
import { addDays } from '@/shared/dates';
import {
  calendarKindLabels, calendarKinds, calendarMarkLabels, calendarMarks, calendarRange, dayCellLabel, dayCounts, eventDetail, listCalendarEvents, markOf,
  monthWeeks, periodTitle, shiftDay, weekDays, weekStart,
  type CalendarEvent,
} from '../calendar';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('@/features/tasks/repeat', () => ({ fillTaskOccurrences: jest.fn() }));

const event = (extra: Partial<CalendarEvent>): CalendarEvent => ({
  kind: 'TASK', id: 'e1', title: '분리수거', event_date: '2026-12-11', event_time: null, status: 'READY', late: false, assignees: [],
  item_name: null, category: null, visibility: null, repeating: false, ...extra,
});

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(supabase!.rpc).mockResolvedValue({ data: [], error: null } as never);
  jest.mocked(fillTaskOccurrences).mockResolvedValue({ household_id: 'home', through: '2027-03-11', generated: 0 });
});

test('views read a whole month or a Monday-to-Sunday week; prev/next keep the day, clamped to the month', () => {
  expect(calendarRange('MONTH', '2026-12-11')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  expect(calendarRange('MONTH', '2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  expect(calendarRange('WEEK', '2026-12-11')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
  // Sunday ends the week.
  expect(calendarRange('WEEK', '2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
  expect(calendarRange('WEEK', '2026-12-14').from).toBe('2026-12-14');
  expect(weekStart('2027-01-01')).toBe('2026-12-28');
  expect(weekDays('2027-01-01')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  expect(shiftDay('MONTH', '2027-01-31', 1)).toBe('2027-02-28');
  expect(shiftDay('MONTH', '2027-01-15', -1)).toBe('2026-12-15');
  expect(shiftDay('WEEK', '2026-12-11', 1)).toBe('2026-12-18');
  expect(shiftDay('WEEK', '2026-12-11', -1)).toBe('2026-12-04');
  expect(periodTitle('MONTH', '2026-12-11')).toBe('2026년 12월');
  expect(periodTitle('WEEK', '2026-12-31')).toBe('12월 28일 ~ 1월 3일');
});

test('a month grid has Monday-first weeks of seven with blanks outside the month', () => {
  const weeks = monthWeeks('2026-12-11');
  expect(weeks).toHaveLength(5);
  expect(weeks.every((week) => week.length === 7)).toBe(true);
  expect(weeks[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  expect(weeks[4]).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', null, null, null]);
  expect(monthWeeks('2027-02-01')).toHaveLength(4);
  expect(monthWeeks('2027-02-01')[0][0]).toBe('2027-02-01');
  expect(monthWeeks('2026-11-30')).toHaveLength(6);
});

test('day counts and labels name each kind on a day; rows say kind, time, status, who and what', () => {
  const events = [
    event({ id: 't1' }), event({ id: 't2' }), event({ id: 'c1', kind: 'CONSUMABLE', status: 'DUE_SOON' }),
    event({ id: 'd1', kind: 'DEADLINE', status: 'EXPIRED', event_date: '2026-12-10' }),
  ];
  const counts = dayCounts(events);
  expect(counts.get('2026-12-11')).toEqual({ TASK: 2, CONSUMABLE: 1, DEADLINE: 0, BIRTHDAY: 0 });
  expect(dayCellLabel('2026-12-11', '2026-12-11', counts.get('2026-12-11'))).toBe('12월 11일 금요일, 오늘, 할 일 2개, 교체 1개');
  expect(dayCellLabel('2026-12-10', '2026-12-11', counts.get('2026-12-10'))).toBe('12월 10일 목요일, 만료 1개');
  expect(dayCellLabel('2026-12-12', '2026-12-11', undefined)).toBe('12월 12일 토요일, 일정 없음');

  expect(eventDetail(event({ event_time: '08:30:00', assignees: ['me', 'other-account'], repeating: true }), 'me')).toBe('공동 할 일 · 08:30 · 예정 · 나 외 1명 · 반복');
  // S24-A: shared is a task with more than one assignee, mine or not; one person's task stays a plain one.
  expect(eventDetail(event({ assignees: ['a-account', 'b-account'] }), 'me')).toMatch(/^공동 할 일 · /);
  expect(eventDetail(event({ assignees: ['a-account'] }), 'me')).toMatch(/^할 일 · /);
  // Only a task is ever called one.
  expect(eventDetail(event({ kind: 'CONSUMABLE', status: 'DUE_SOON', assignees: ['a-account', 'b-account'] }), 'me')).toMatch(/^교체 · /);
  expect(eventDetail(event({ status: 'IN_PROGRESS', late: true }), 'me')).toBe('할 일 · 진행 중 · 기한 지남 · 담당자 없음');
  expect(eventDetail(event({ kind: 'CONSUMABLE', status: 'OVERDUE', late: true, assignees: ['other-account'], item_name: '공기청정기' }), 'me'))
    .toBe('교체 · 교체 지남 · 담당 구성원 other-ac · 물건 공기청정기');
  expect(eventDetail(event({ kind: 'DEADLINE', status: 'DUE_SOON', category: 'CAR', visibility: 'PRIVATE' }), 'me')).toBe('만료 · 만료 임박 · 자동차 · 나만 보기');
  expect(eventDetail(event({ kind: 'DEADLINE', status: 'NORMAL', category: 'DOCUMENT', visibility: 'HOUSEHOLD' }), 'me')).toBe('만료 · 여유 있음 · 문서');
});

test('events fill repeat occurrences through the range (a year ahead at most) first; a failed fill still lists', async () => {
  const today = '2026-12-11';
  const filters = { kinds: ['TASK', 'CONSUMABLE', 'DEADLINE'] as const, assignee: null };
  await listCalendarEvents({ householdId: 'home', from: '2027-03-01', to: '2027-03-31', filters: { ...filters, kinds: [...filters.kinds] }, today });
  expect(fillTaskOccurrences).toHaveBeenLastCalledWith('home', '2027-03-31');
  expect(supabase!.rpc).toHaveBeenLastCalledWith('list_calendar_events', {
    p_household_id: 'home', p_from: '2027-03-01', p_to: '2027-03-31', p_types: ['TASK', 'CONSUMABLE', 'DEADLINE'], p_assignee: null,
  });

  await listCalendarEvents({ householdId: 'home', from: '2027-12-01', to: '2027-12-31', filters: { kinds: ['TASK'], assignee: 'me' }, today });
  expect(fillTaskOccurrences).toHaveBeenLastCalledWith('home', addDays(today, 365));
  expect(supabase!.rpc).toHaveBeenLastCalledWith('list_calendar_events', expect.objectContaining({ p_types: ['TASK'], p_assignee: 'me' }));

  jest.mocked(fillTaskOccurrences).mockClear();
  await listCalendarEvents({ householdId: 'home', from: '2026-11-01', to: '2026-11-30', filters: { kinds: ['TASK'], assignee: null }, today });
  await listCalendarEvents({ householdId: 'home', from: '2026-12-01', to: '2026-12-31', filters: { kinds: ['DEADLINE'], assignee: null }, today });
  expect(fillTaskOccurrences).not.toHaveBeenCalled();

  jest.mocked(fillTaskOccurrences).mockRejectedValueOnce(new Error('offline'));
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: [event({})], error: null } as never);
  await expect(listCalendarEvents({ householdId: 'home', from: '2026-12-01', to: '2026-12-31', filters: { kinds: ['TASK'], assignee: null }, today }))
    .resolves.toEqual([event({})]);
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'FORBIDDEN' } } as never);
  await expect(listCalendarEvents({ householdId: 'home', from: '2026-12-01', to: '2026-12-31', filters: { kinds: ['TASK'], assignee: null }, today }))
    .rejects.toEqual({ code: '42501', message: 'FORBIDDEN' });
});

test('S23-F a birthday is its own mark on a day and its own words in a row, though the server reads it with the deadlines', () => {
  const birthday = event({ id: 'b1', kind: 'DEADLINE', category: 'BIRTHDAY', status: 'DUE_SOON', visibility: 'SELECTED', title: '엄마 생일' });
  const expiry = event({ id: 'd1', kind: 'DEADLINE', category: 'CAR', status: 'DUE_SOON', visibility: 'HOUSEHOLD' });
  // What the server filters by, and what the filter chips are called.
  expect(calendarKinds).toEqual(['TASK', 'CONSUMABLE', 'DEADLINE']);
  expect(calendarKindLabels).toEqual({ TASK: '할 일', CONSUMABLE: '교체', DEADLINE: '만료·생일' });
  // What a day shows.
  expect(calendarMarks).toEqual(['TASK', 'CONSUMABLE', 'DEADLINE', 'BIRTHDAY']);
  expect(calendarMarkLabels).toEqual({ TASK: '할 일', CONSUMABLE: '교체', DEADLINE: '만료', BIRTHDAY: '생일' });
  expect([markOf(birthday), markOf(expiry), markOf(event({})), markOf(event({ kind: 'CONSUMABLE' }))]).toEqual(['BIRTHDAY', 'DEADLINE', 'TASK', 'CONSUMABLE']);
  // Only a deadline can be a birthday.
  expect(markOf({ kind: 'TASK', category: 'BIRTHDAY' })).toBe('TASK');

  const counts = dayCounts([birthday, expiry, event({ id: 't1' }), event({ id: 'b2', kind: 'DEADLINE', category: 'BIRTHDAY', event_date: '2026-12-12' })]);
  expect(counts.get('2026-12-11')).toEqual({ TASK: 1, CONSUMABLE: 0, DEADLINE: 1, BIRTHDAY: 1 });
  expect(counts.get('2026-12-12')).toEqual({ TASK: 0, CONSUMABLE: 0, DEADLINE: 0, BIRTHDAY: 1 });
  expect(dayCellLabel('2026-12-11', '2026-12-11', counts.get('2026-12-11'))).toBe('12월 11일 금요일, 오늘, 할 일 1개, 만료 1개, 생일 1개');
  expect(dayCellLabel('2026-12-12', '2026-12-11', counts.get('2026-12-12'))).toBe('12월 12일 토요일, 생일 1개');

  // Its row says a birthday, not a category of expiry; it is "today" only when its day is today.
  expect(eventDetail(birthday, 'me', undefined, '2026-12-11')).toBe('생일 · 오늘 생일 · 선택한 가족만');
  expect(eventDetail(birthday, 'me', undefined, '2026-12-01')).toBe('생일 · 곧 생일 · 선택한 가족만');
  expect(eventDetail(birthday, 'me')).toBe('생일 · 곧 생일 · 선택한 가족만');
  expect(eventDetail({ ...birthday, status: 'EXPIRED', visibility: 'HOUSEHOLD' }, 'me', undefined, '2026-12-20')).toBe('생일 · 지난 생일');
  expect(eventDetail({ ...birthday, status: 'NORMAL', visibility: 'PRIVATE' }, 'me', undefined, '2026-10-01')).toBe('생일 · 나만 보기');
  // An expiry on its day is still one that is due, with its category.
  expect(eventDetail(expiry, 'me', undefined, '2026-12-11')).toBe('만료 · 만료 임박 · 자동차');
});
