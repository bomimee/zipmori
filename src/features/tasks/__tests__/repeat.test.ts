import { supabase } from '@/lib/supabase';
import {
  describeRepeat, describeRepeatDraft, describeTurns, fillTaskOccurrences, firstRepeatDay, isoWeekday, newRepeatDraft, oncePlan, openPlan, planDraft, planOfRepeat,
  previewTaskRepeat, repeatDraftOf, setTaskRepeat, turnsFrom, validateRepeatDraft, validateRepeatPlan, type RepeatDraft, type TaskRepeat,
} from '../repeat';
import { describeTaskEvent, isStaleTaskError, taskErrorMessage, taskRowDetail, type TaskSummary } from '../tasks';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const rpc = () => jest.mocked(supabase!.rpc);
const rule = (extra: Partial<TaskRepeat> = {}): TaskRepeat => ({
  rule_id: 'rule', frequency: 'WEEKLY', interval: 1, weekdays: [1, 3], day_of_month: null, starts_on: '2027-01-04', end_date: null,
  notify_before: 0, active: true, scheduled_date: '2027-01-04', ...extra,
});
const draft = (extra: Partial<RepeatDraft> = {}): RepeatDraft => ({ ...newRepeatDraft('2027-01-04'), enabled: true, ...extra });

beforeEach(() => jest.resetAllMocks());

test('TSK-005 defaults come from the occurrence date: off, weekly on its weekday, monthly on its day', () => {
  expect([isoWeekday('2027-01-04'), isoWeekday('2027-01-09'), isoWeekday('2027-01-10')]).toEqual([1, 6, 7]);
  expect(newRepeatDraft('2027-01-31')).toEqual({
    enabled: false, frequency: 'WEEKLY', interval: '1', weekdays: [7], dayOfMonth: '31', endType: 'NEVER', endDate: '', notifyBefore: '0',
    assign: 'FIXED', rotation: [],
  });
  expect(repeatDraftOf(rule({ frequency: 'MONTHLY', weekdays: null, day_of_month: 31, end_date: '2027-12-31', notify_before: 3, interval: 2 }), '2027-01-04'))
    .toEqual({
      enabled: true, frequency: 'MONTHLY', interval: '2', weekdays: [1], dayOfMonth: '31', endType: 'ON_DATE', endDate: '2027-12-31', notifyBefore: '3',
      assign: 'FIXED', rotation: [],
    });
  expect(repeatDraftOf(rule({ active: false }), '2027-01-05')).toEqual(newRepeatDraft('2027-01-05'));
  expect(repeatDraftOf(null, '2027-01-05').enabled).toBe(false);
});

test('S23-H a rule that takes turns opens with its order; one without, or from a server without turns, with the same people', () => {
  const turns = (repeat: TaskRepeat | null) => { const { assign, rotation } = repeatDraftOf(repeat, '2027-01-04'); return [assign, rotation]; };
  expect(turns(rule({ rotation: ['b', 'a', 'c'] }))).toEqual(['ROTATE', ['b', 'a', 'c']]);
  // Everyone of the order has left: it still takes turns, with nobody to take one.
  expect(turns(rule({ rotation: [] }))).toEqual(['ROTATE', []]);
  expect(turns(rule({ rotation: null }))).toEqual(['FIXED', []]);
  expect(turns(rule())).toEqual(['FIXED', []]);
  // A stopped rule starts again from the defaults, as its other fields do.
  expect(turns(rule({ active: false, rotation: ['b', 'a'] }))).toEqual(['FIXED', []]);
  expect(turns(null)).toEqual(['FIXED', []]);
});

test('S23-H turns need two or more people; the same people every time need no order', () => {
  const message = '돌아가며 맡을 가족을 2명 이상 골라 주세요.';
  expect(validateRepeatDraft(draft({ assign: 'ROTATE' }), '2027-01-04')).toEqual({ rotation: message });
  expect(validateRepeatDraft(draft({ assign: 'ROTATE', rotation: ['a'] }), '2027-01-04')).toEqual({ rotation: message });
  expect(validateRepeatDraft(draft({ assign: 'ROTATE', rotation: ['a', 'b'] }), '2027-01-04')).toEqual({});
  expect(validateRepeatDraft(draft({ assign: 'ROTATE', rotation: ['a', 'b', 'c'] }), '2027-01-04')).toEqual({});
  expect(validateRepeatDraft(draft({ assign: 'FIXED', rotation: ['a'] }), '2027-01-04')).toEqual({});
  expect(validateRepeatDraft(draft({ assign: 'ROTATE', enabled: false }), '2027-01-04')).toEqual({});
  // Beside the other fields, not in place of them.
  expect(validateRepeatDraft(draft({ assign: 'ROTATE', interval: '0', notifyBefore: '31' }), '2027-01-04')).toEqual({
    interval: '반복 간격은 1~365 사이의 숫자로 입력해 주세요.', rotation: message, notifyBefore: '미리 알림은 0~30일 사이로 입력해 주세요.',
  });
});

test('S23-H the turns go on after the one member of the order who has the occurrence, else from the first', () => {
  const order = ['a', 'b', 'c'];
  expect(turnsFrom(order, ['a'])).toEqual(['b', 'c', 'a']);
  expect(turnsFrom(order, ['b'])).toEqual(['c', 'a', 'b']);
  // The last of the order has it: round to the first.
  expect(turnsFrom(order, ['c'])).toEqual(['a', 'b', 'c']);
  // Someone outside the order, nobody, or two of the order: nobody's turn is told by it.
  expect(turnsFrom(order, ['x'])).toEqual(['a', 'b', 'c']);
  expect(turnsFrom(order, [])).toEqual(['a', 'b', 'c']);
  expect(turnsFrom(order, ['b', 'c'])).toEqual(['a', 'b', 'c']);
  expect(turnsFrom(order, ['a', 'b', 'c'])).toEqual(['a', 'b', 'c']);
  // One of the order together with someone outside it: after the one of the order.
  expect(turnsFrom(order, ['x', 'b'])).toEqual(['c', 'a', 'b']);
  expect(turnsFrom(['c', 'a'], ['a', 'x'])).toEqual(['c', 'a']);
  expect(turnsFrom(['c', 'a'], ['x', 'c'])).toEqual(['a', 'c']);
  expect(turnsFrom([], ['a'])).toEqual([]);
  // The order given is left as it was.
  expect(order).toEqual(['a', 'b', 'c']);
});

test('S23-H an order reads as names with arrows, me as 나', () => {
  const names = new Map([['dad-account', '아빠'], ['kid-account', '하준']]);
  expect(describeTurns(['kid-account', 'me', 'dad-account'], 'me', names)).toBe('돌아가며 하준 → 나 → 아빠');
  expect(describeTurns(['me', 'guest-account-id'], 'me', names)).toBe('돌아가며 나 → 구성원 guest-ac');
  expect(describeTurns(['dad-account'], 'me', names)).toBe('돌아가며 아빠');
  expect(describeTurns([], 'me', names)).toBe('돌아가며 맡을 가족 없음');
  expect(describeTurns(['dad-account', 'me'], undefined)).toBe('돌아가며 구성원 dad-acco → 구성원 me');
});

test('TSK-005 refuses a zero interval, a weekly rule without a weekday, a bad day and an end before the start', () => {
  expect(validateRepeatDraft({ ...draft(), interval: '0', enabled: false }, '2027-01-04')).toEqual({});
  for (const interval of ['0', '366', '1.5', '', '-1']) {
    expect(validateRepeatDraft(draft({ interval }), '2027-01-04').interval).toBe('반복 간격은 1~365 사이의 숫자로 입력해 주세요.');
  }
  expect(validateRepeatDraft(draft({ interval: ' 365 ' }), '2027-01-04')).toEqual({});
  expect(validateRepeatDraft(draft({ weekdays: [] }), '2027-01-04')).toEqual({ weekdays: '매주 반복은 요일을 1개 이상 골라 주세요.' });
  expect(validateRepeatDraft(draft({ frequency: 'DAILY', weekdays: [] }), '2027-01-04')).toEqual({});
  for (const dayOfMonth of ['0', '32', '']) {
    expect(validateRepeatDraft(draft({ frequency: 'MONTHLY', dayOfMonth }), '2027-01-04')).toEqual({ dayOfMonth: '반복할 날짜는 1~31일 사이로 입력해 주세요.' });
  }
  expect(validateRepeatDraft(draft({ endType: 'ON_DATE', endDate: '2027-02-30' }), '2027-01-04')).toEqual({ endDate: '종료일을 2026-12-31 형식으로 입력해 주세요.' });
  expect(validateRepeatDraft(draft({ endType: 'ON_DATE', endDate: '2027-01-03' }), '2027-01-04')).toEqual({ endDate: '종료일은 시작일(2027-01-04) 이후로 골라 주세요.' });
  expect(validateRepeatDraft(draft({ endType: 'ON_DATE', endDate: '2027-01-04' }), '2027-01-04')).toEqual({});
  expect(validateRepeatDraft(draft({ endType: 'NEVER', endDate: 'x' }), '2027-01-04')).toEqual({});
  expect(validateRepeatDraft(draft({ notifyBefore: '31' }), '2027-01-04')).toEqual({ notifyBefore: '미리 알림은 0~30일 사이로 입력해 주세요.' });
});

test('repeat rules read as sentences, month ends included', () => {
  expect(describeRepeat({ frequency: 'DAILY', interval: 1 })).toBe('매일');
  expect(describeRepeat({ frequency: 'DAILY', interval: 3 })).toBe('3일마다');
  expect(describeRepeat({ frequency: 'WEEKLY', interval: 1, weekdays: [3, 1] })).toBe('매주 월·수');
  expect(describeRepeat({ frequency: 'WEEKLY', interval: 2, weekdays: [7] })).toBe('2주마다 일');
  expect(describeRepeat({ frequency: 'MONTHLY', interval: 1, day_of_month: 15 })).toBe('매월 15일');
  expect(describeRepeat({ frequency: 'MONTHLY', interval: 2, day_of_month: 31, end_date: '2027-12-31' }))
    .toBe('2개월마다 31일 (없는 날은 그달 말일) · 2027년 12월 31일까지');
  expect(describeRepeatDraft(draft({ frequency: 'MONTHLY', dayOfMonth: '29' }))).toBe('매월 29일 (없는 날은 그달 말일)');
  expect(describeRepeatDraft(draft({ weekdays: [5, 1], endType: 'ON_DATE', endDate: '2027-03-01' }))).toBe('매주 월·금 · 2027년 3월 1일까지');
});

test('repeat commands send only the fields of the chosen frequency, and a disabled draft stops the repeat', async () => {
  rpc().mockResolvedValue({ data: { rule_id: 'rule' }, error: null } as never);
  await setTaskRepeat({ householdId: 'home', occurrenceId: 'occ', expectedVersion: 3, draft: draft({ weekdays: [3, 1, 3], notifyBefore: '2' }) }, 'r1');
  expect(rpc()).toHaveBeenLastCalledWith('set_task_repeat', {
    p_request_id: 'r1', p_household_id: 'home', p_occurrence_id: 'occ', p_expected_version: 3,
    p_frequency: 'WEEKLY', p_interval: 1, p_weekdays: [1, 3], p_day_of_month: null, p_end_date: null, p_notify_before: 2,
  });
  await setTaskRepeat({
    householdId: 'home', occurrenceId: 'occ', expectedVersion: 3,
    draft: draft({ frequency: 'MONTHLY', dayOfMonth: '31', interval: '2', endType: 'ON_DATE', endDate: '2027-12-31' }),
  }, 'r2');
  expect(rpc()).toHaveBeenLastCalledWith('set_task_repeat', expect.objectContaining({
    p_frequency: 'MONTHLY', p_interval: 2, p_weekdays: null, p_day_of_month: 31, p_end_date: '2027-12-31', p_notify_before: 0,
  }));
  await setTaskRepeat({ householdId: 'home', occurrenceId: 'occ', expectedVersion: 4, draft: { ...draft(), enabled: false } }, 'r3');
  expect(rpc()).toHaveBeenLastCalledWith('set_task_repeat', {
    p_request_id: 'r3', p_household_id: 'home', p_occurrence_id: 'occ', p_expected_version: 4,
    p_frequency: null, p_interval: null, p_weekdays: null, p_day_of_month: null, p_end_date: null, p_notify_before: null,
  });

  // S23-H: the order goes with a rule that takes turns, as it was chosen. Any other save is the command as it was,
  // so it still works on a server without turns: an order left in the form is not sent, and neither is one with a stop.
  await setTaskRepeat({ householdId: 'home', occurrenceId: 'occ', expectedVersion: 5, draft: draft({ assign: 'ROTATE', rotation: ['c', 'a', 'b'] }) }, 'r4');
  expect(rpc()).toHaveBeenLastCalledWith('set_task_repeat', {
    p_request_id: 'r4', p_household_id: 'home', p_occurrence_id: 'occ', p_expected_version: 5,
    p_frequency: 'WEEKLY', p_interval: 1, p_weekdays: [1], p_day_of_month: null, p_end_date: null, p_notify_before: 0, p_rotation: ['c', 'a', 'b'],
  });
  await setTaskRepeat({ householdId: 'home', occurrenceId: 'occ', expectedVersion: 5, draft: draft({ assign: 'FIXED', rotation: ['c', 'a'] }) }, 'r5');
  expect(rpc()).toHaveBeenLastCalledWith('set_task_repeat', {
    p_request_id: 'r5', p_household_id: 'home', p_occurrence_id: 'occ', p_expected_version: 5,
    p_frequency: 'WEEKLY', p_interval: 1, p_weekdays: [1], p_day_of_month: null, p_end_date: null, p_notify_before: 0,
  });
  await setTaskRepeat({ householdId: 'home', occurrenceId: 'occ', expectedVersion: 5, draft: draft({ enabled: false, assign: 'ROTATE', rotation: ['c', 'a'] }) }, 'r6');
  expect(rpc()).toHaveBeenLastCalledWith('set_task_repeat', {
    p_request_id: 'r6', p_household_id: 'home', p_occurrence_id: 'occ', p_expected_version: 5,
    p_frequency: null, p_interval: null, p_weekdays: null, p_day_of_month: null, p_end_date: null, p_notify_before: null,
  });

  rpc().mockResolvedValueOnce({ data: ['2027-01-04', '2027-01-06'], error: null } as never);
  await expect(previewTaskRepeat({ householdId: 'home', start: '2027-01-04', draft: draft({ frequency: 'DAILY', interval: '2' }) }))
    .resolves.toEqual(['2027-01-04', '2027-01-06']);
  expect(rpc()).toHaveBeenLastCalledWith('preview_task_repeat', {
    p_household_id: 'home', p_frequency: 'DAILY', p_interval: 2, p_weekdays: null, p_day_of_month: null, p_end_date: null,
    p_starts_on: '2027-01-04', p_count: 5,
  });
  rpc().mockResolvedValueOnce({ data: null, error: null } as never);
  await expect(previewTaskRepeat({ householdId: 'home', start: '2027-01-04', draft: draft() })).resolves.toEqual([]);
  await fillTaskOccurrences('home');
  expect(rpc()).toHaveBeenLastCalledWith('fill_task_occurrences', { p_household_id: 'home', p_through: null });
  rpc().mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'WEEKDAYS_REQUIRED' } } as never);
  await expect(previewTaskRepeat({ householdId: 'home', start: '2027-01-04', draft: draft({ weekdays: [] }) })).rejects.toEqual({ code: '22023', message: 'WEEKDAYS_REQUIRED' });
});

test('repeating rows, repeat history and repeat errors read as next steps', () => {
  const row: TaskSummary = {
    occurrence_id: 'o', task_id: 't', title: '분리수거', priority: 'NORMAL', due_date: '2026-12-11', due_time: null, status: 'READY', overdue: false,
    assignees: ['me'], item_id: null, version: 1, updated_at: '2026-12-11T00:00:00Z', total_count: 1, step_count: 0, done_step_count: 0, repeating: true,
  };
  expect(taskRowDetail(row, 'me', '2026-12-11')).toBe('오늘 · 반복 · 담당 나');
  const at = '2026-12-11T00:30:00Z';
  expect(describeTaskEvent({
    id: 1, actor_id: 'me', kind: 'REPEAT_SET', created_at: at,
    detail: { frequency: 'WEEKLY', interval: 2, weekdays: [1, 4], day_of_month: null, end_date: null, starts_on: '2026-12-14', generated: 7, removed: 0 },
  }, 'me')).toBe('반복 설정 (2주마다 월·목) · 나 · 12월 11일 09:30');
  // S23-H: the record says how many take turns; anything else there is not read as a count.
  const set = (rotation: unknown) => describeTaskEvent({
    id: 3, actor_id: 'me', kind: 'REPEAT_SET', created_at: at, detail: { frequency: 'DAILY', interval: 1, weekdays: null, day_of_month: null, end_date: null, rotation },
  }, 'me');
  expect(set(3)).toBe('반복 설정 (매일 · 3명이 돌아가며) · 나 · 12월 11일 09:30');
  expect(set(['a', 'b'])).toBe('반복 설정 (매일) · 나 · 12월 11일 09:30');
  expect(set(undefined)).toBe('반복 설정 (매일) · 나 · 12월 11일 09:30');
  expect(describeTaskEvent({ id: 2, actor_id: 'me', kind: 'REPEAT_STOPPED', detail: { after: '2026-12-14', removed: 3 }, created_at: at }, 'me'))
    .toBe('반복 중지 (12월 14일 회차까지) · 나 · 12월 11일 09:30');
  const messages = ['WEEKDAYS_REQUIRED', 'END_BEFORE_START', 'DUE_DATE_REQUIRED'].map((message) => taskErrorMessage({ code: '22023', message }));
  expect(messages).toEqual([
    '매주 반복은 요일을 1개 이상 골라 주세요.',
    '종료일은 이 회차 날짜 이후로 골라 주세요.',
    '반복하려면 기한 날짜가 있어야 해요. 집안일 수정에서 기한을 먼저 정해 주세요.',
  ]);
  const stopped = { code: 'PT409', message: 'NOT_REPEATING' };
  expect(taskErrorMessage(stopped)).toBe('이미 반복하지 않는 집안일이에요. 최신 상태를 확인해 주세요.');
  expect(isStaleTaskError(stopped)).toBe(true);
});

// S24-C: how often is chosen where a task is added.
const wednesday = '2026-12-23';
const weeklyOn = (weekdays: number[], interval = '1') => planDraft({ ...openPlan, every: 'WEEKLY', weekdays, interval }, wednesday);
const monthlyOn = (dayOfMonth: string, start = wednesday) => planDraft({ ...openPlan, every: 'MONTHLY', dayOfMonth }, start);

test('S24-C a plan fills in the starting day only until something is chosen, and a common chore fills in nothing', () => {
  expect(planDraft(oncePlan, wednesday).enabled).toBe(false);
  expect(planDraft({ ...oncePlan, every: 'WEEKLY' }, wednesday)).toEqual({ ...newRepeatDraft(wednesday), enabled: true });
  expect(planDraft({ ...oncePlan, every: 'MONTHLY', interval: '2' }, wednesday)).toMatchObject({ enabled: true, frequency: 'MONTHLY', interval: '2', dayOfMonth: '23' });
  expect(planDraft({ ...oncePlan, every: 'WEEKLY', weekdays: [1] }, wednesday).weekdays).toEqual([1]);
  expect(planDraft(openPlan, wednesday)).toMatchObject({ enabled: false, weekdays: [], dayOfMonth: '' });

  expect(validateRepeatPlan(openPlan, wednesday)).toEqual({ every: '얼마나 자주 할지 골라 주세요.' });
  expect(validateRepeatPlan({ ...openPlan, every: 'ONCE' }, wednesday)).toEqual({});
  expect(validateRepeatPlan({ ...openPlan, every: 'WEEKLY' }, wednesday)).toEqual({ weekdays: '매주 반복은 요일을 1개 이상 골라 주세요.' });
  expect(validateRepeatPlan({ ...openPlan, every: 'MONTHLY' }, wednesday)).toEqual({ dayOfMonth: '반복할 날짜는 1~31일 사이로 입력해 주세요.' });
  expect(validateRepeatPlan({ ...openPlan, every: 'DAILY', interval: '' }, wednesday)).toEqual({ interval: '반복 간격은 1~365 사이의 숫자로 입력해 주세요.' });
  expect(validateRepeatPlan({ ...oncePlan, every: 'MONTHLY' }, wednesday)).toEqual({});
});

test('S24-H a rule that is there reads as the choices that made it; a stopped one, or none, as nothing', () => {
  const rule = { rule_id: 'rule', frequency: 'WEEKLY' as const, interval: 2, weekdays: [3, 6], day_of_month: null, starts_on: '2026-12-01', end_date: null, notify_before: 0, active: true, scheduled_date: null };
  const plan = planOfRepeat(rule)!;
  expect(plan).toEqual({ every: 'WEEKLY', interval: '2', weekdays: [3, 6], dayOfMonth: '' });
  expect(planDraft(plan, wednesday)).toMatchObject({ enabled: true, frequency: 'WEEKLY', interval: '2', weekdays: [3, 6] });
  expect(planOfRepeat({ ...rule, frequency: 'MONTHLY', interval: 1, weekdays: null, day_of_month: 31 })).toEqual({ every: 'MONTHLY', interval: '1', weekdays: [], dayOfMonth: '31' });
  expect(planOfRepeat({ ...rule, frequency: 'DAILY', interval: 3, weekdays: null })).toEqual({ every: 'DAILY', interval: '3', weekdays: [], dayOfMonth: '' });
  expect(planOfRepeat({ ...rule, active: false })).toBeNull();
  expect(planOfRepeat(null)).toBeNull();
});

test('S24-C the first day is the start or the nearest day after it that the rule names; a day the month lacks is its last day', () => {
  expect(firstRepeatDay(planDraft(oncePlan, wednesday), wednesday)).toBe(wednesday);
  expect(firstRepeatDay(planDraft({ ...openPlan, every: 'DAILY', interval: '2' }, wednesday), wednesday)).toBe(wednesday);
  // Weekly: the start when it is one of the days, else the next one, into next week if need be.
  expect([[3], [3, 6], [6], [1], [1, 5]].map((days) => firstRepeatDay(weeklyOn(days), wednesday)))
    .toEqual(['2026-12-23', '2026-12-23', '2026-12-26', '2026-12-28', '2026-12-25']);
  expect(firstRepeatDay(weeklyOn([2], '2'), wednesday)).toBe('2026-12-29');
  // Monthly: this month while the day is still ahead, else next month.
  expect(['23', '25', '31', '1', '22'].map((day) => firstRepeatDay(monthlyOn(day), wednesday)))
    .toEqual(['2026-12-23', '2026-12-25', '2026-12-31', '2027-01-01', '2027-01-22']);
  // D-05: the 31st of a short month is its last day, and that day counts as "still ahead" when it is the start.
  expect([['31', '2027-02-10'], ['31', '2027-02-28'], ['31', '2026-04-30'], ['30', '2027-01-31'], ['29', '2028-02-01']]
    .map(([day, start]) => firstRepeatDay(monthlyOn(day, start), start)))
    .toEqual(['2027-02-28', '2027-02-28', '2026-04-30', '2027-02-28', '2028-02-29']);
});
