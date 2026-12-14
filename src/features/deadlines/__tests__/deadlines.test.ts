import { supabase } from '@/lib/supabase';
import {
  allowedAssignees, createDeadline, deadlineErrorMessage, deadlineRowDetail, defaultDeadlineFilters, deleteDeadline, describeDeadlineReminderTo,
  describeRepeat, draftOfDeadline, getDeadline, isStaleDeadlineError, listDeadlineRenewals, listDeadlineTasks, listDeadlines,
  newDeadlineDraft, renewDeadline, suggestedRenewal, updateDeadline, validateDeadlineDraft, validateRenewal, visibilityBadge,
  type Deadline, type DeadlineDraft, type DeadlineSummary,
} from '../deadlines';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const rpc = () => jest.mocked(supabase!.rpc);
const today = '2026-12-11';
const family = ['me', 'partner', 'kid'];
const draft = (extra: Partial<DeadlineDraft> = {}): DeadlineDraft => ({
  ...newDeadlineDraft('me'), category: 'INSURANCE', title: '자동차 보험', expiresOn: '2027-03-01', ...extra,
});
const stored = (extra: Partial<Deadline> = {}): Deadline => ({
  deadline_id: 'car', category: 'INSURANCE', title: '자동차 보험', expires_on: '2027-03-01', status: 'NORMAL', days_left: 80,
  target_member_id: null, assignee_id: 'me', repeat_value: 1, repeat_unit: 'YEAR', reminders: [0, 7, 30], description: null,
  visibility: 'HOUSEHOLD', members: [], owner_id: 'me', can_edit: true, can_share: true, reminder_to: 'me', allowed_assignees: family,
  round: 1, version: 1, created_at: '2026-12-11T00:00:00Z', updated_at: '2026-12-11T00:00:00Z', ...extra,
});
const row = (id: string, extra: Partial<DeadlineSummary> = {}): DeadlineSummary => ({
  deadline_id: id, category: 'INSURANCE', title: id, expires_on: '2027-03-01', status: 'NORMAL', days_left: 80, target_member_id: null,
  assignee_id: null, visibility: 'HOUSEHOLD', owner_id: 'me', can_edit: true, reminder_to: 'me', round: 1, version: 1,
  updated_at: '2026-12-11T00:00:00Z', sort_key: '2027-03-01', total_count: 51, due_count: 0, ...extra,
});

beforeEach(() => jest.resetAllMocks());

test('EXP-002 defaults and edit copies: the registrant assigned, no repeat, D-07 reminders, shared with the family', () => {
  expect(newDeadlineDraft('me')).toEqual({
    category: null, title: '', expiresOn: '', target: null, assignee: 'me', repeatEnabled: false, repeatValue: '1', repeatUnit: 'YEAR',
    reminders: [0, 7, 30], description: '', visibility: 'HOUSEHOLD', members: [],
  });
  expect(draftOfDeadline(stored({ visibility: 'SELECTED', members: ['kid'], repeat_value: 6, repeat_unit: 'MONTH', description: '메모' })))
    .toMatchObject({ repeatEnabled: true, repeatValue: '6', repeatUnit: 'MONTH', visibility: 'SELECTED', members: ['kid'], description: '메모' });
  expect(draftOfDeadline(stored({ repeat_value: null, repeat_unit: null }))).toMatchObject({ repeatEnabled: false, repeatValue: '1', repeatUnit: 'YEAR' });
});

test('D-10 assignees: everyone for the family, the owner alone for PRIVATE, the owner and the chosen for SELECTED', () => {
  expect(allowedAssignees({ visibility: 'HOUSEHOLD', members: [] }, 'me', family)).toEqual(family);
  expect(allowedAssignees({ visibility: 'PRIVATE', members: ['kid'] }, 'me', family)).toEqual(['me']);
  expect(allowedAssignees({ visibility: 'SELECTED', members: ['kid'] }, 'me', family)).toEqual(['me', 'kid']);
  expect(allowedAssignees({ visibility: 'SELECTED', members: ['kid', 'gone'] }, 'gone-owner', family)).toEqual(['kid']);
});

test('EXP-002 validation: category, name, date (past allowed), repeat 1~999, reminders, memo, members and assignee', () => {
  expect(validateDeadlineDraft(draft({ expiresOn: '2020-01-01' }), 'me', family)).toEqual({});
  expect(validateDeadlineDraft(draft({ category: null, title: ' ', expiresOn: '2027-02-30' }), 'me', family)).toEqual({
    category: '카테고리를 골라 주세요.', title: '기한 이름은 1~100자로 입력해 주세요.', expiresOn: '만료일을 2027-03-01 형식으로 입력해 주세요.',
  });
  expect(validateDeadlineDraft(draft({ title: 'ㄱ'.repeat(101) }), 'me', family).title).toBeDefined();
  expect(validateDeadlineDraft(draft({ repeatEnabled: true, repeatValue: '0' }), 'me', family).repeatValue).toBe('반복 주기는 1~999 사이의 숫자로 입력해 주세요.');
  expect(validateDeadlineDraft(draft({ repeatEnabled: true, repeatValue: '1000' }), 'me', family).repeatValue).toBeDefined();
  expect(validateDeadlineDraft(draft({ repeatEnabled: false, repeatValue: '0' }), 'me', family)).toEqual({});
  expect(validateDeadlineDraft(draft({ reminders: [0, 1, 3, 7, 14, 30] }), 'me', family).reminders).toBe('알림 시점은 5개까지 고를 수 있어요.');
  expect(validateDeadlineDraft(draft({ reminders: [0, 0, 1, 3, 7, 14] }), 'me', family)).toEqual({});
  expect(validateDeadlineDraft(draft({ description: 'x'.repeat(1001) }), 'me', family).description).toBeDefined();
  expect(validateDeadlineDraft(draft({ visibility: 'SELECTED', members: ['me'] }), 'me', family).members).toBe('함께 볼 가족을 한 명 이상 골라 주세요.');
  expect(validateDeadlineDraft(draft({ visibility: 'SELECTED', members: Array.from({ length: 21 }, (_, i) => `m${i}`) }), 'me', family).members)
    .toBe('함께 볼 가족은 20명까지 고를 수 있어요.');
  expect(validateDeadlineDraft(draft({ visibility: 'PRIVATE', assignee: 'kid' }), 'me', family).assignee)
    .toBe('담당자는 이 만료일을 볼 수 있는 사람 중에서 골라 주세요.');
  expect(validateDeadlineDraft(draft({ visibility: 'SELECTED', members: ['kid'], assignee: 'kid' }), 'me', family)).toEqual({});
  expect(validateDeadlineDraft(draft({ assignee: null }), 'me', family)).toEqual({});
});

test('EXP003_BTN_Renew: the usual period is suggested by the calendar, the date must move later', () => {
  expect(suggestedRenewal(stored())).toBe('2028-03-01');
  expect(suggestedRenewal(stored({ expires_on: '2027-01-31', repeat_value: 1, repeat_unit: 'MONTH' }))).toBe('2027-02-28');
  expect(suggestedRenewal(stored({ expires_on: '2024-02-29', repeat_value: 1, repeat_unit: 'YEAR' }))).toBe('2025-02-28');
  expect(suggestedRenewal(stored({ repeat_value: null, repeat_unit: null }))).toBeNull();
  expect(validateRenewal('2028-03-01', '2027-03-01')).toBeUndefined();
  expect(validateRenewal('2027-03-01', '2027-03-01')).toBe('새 만료일은 지금 만료일보다 뒤 날짜로 입력해 주세요.');
  expect(validateRenewal('2027-02-28', '2027-03-01')).toBeDefined();
  expect(validateRenewal('2028-13-01', '2027-03-01')).toBe('새 만료일을 2027-03-01 형식으로 입력해 주세요.');
});

test('EXP-001/003 wording: repeat, the visibility badge, the row and who is reminded', () => {
  expect([describeRepeat(1, 'YEAR'), describeRepeat(6, 'MONTH'), describeRepeat(null, null)]).toEqual(['1년마다', '6개월마다', '반복 안 함']);
  expect([visibilityBadge('HOUSEHOLD'), visibilityBadge('PRIVATE'), visibilityBadge('SELECTED')]).toEqual([null, '나만 보기', '선택한 가족만']);
  expect(deadlineRowDetail(row('passport', { category: 'DOCUMENT', expires_on: '2026-12-09', status: 'EXPIRED', days_left: -2,
    target_member_id: 'kid-0000-0000', visibility: 'PRIVATE' }), 'me', today))
    .toBe('문서 · 만료 12월 9일 (수) · D+2 · 만료됨 · 대상 구성원 kid-0000 · 나만 보기');
  expect(deadlineRowDetail(row('car', { expires_on: today, status: 'DUE_SOON', days_left: 0, reminder_to: null }), 'me', today))
    .toBe('보험 · 만료 오늘 · D-day · 만료 임박 · 알림 받을 사람 없음');
  expect(describeDeadlineReminderTo({ assignee_id: 'me', reminder_to: 'me' }, 'me')).toBe('나');
  expect(describeDeadlineReminderTo({ assignee_id: null, reminder_to: 'partner-0000' }, 'me')).toBe('구성원 partner- (등록한 사람)');
  expect(describeDeadlineReminderTo({ assignee_id: null, reminder_to: null }, 'me')).toBe('없음 · 담당자를 정해 주세요');
});

test('deadline commands send normalized fields, an empty member list unless SELECTED, and the round or version read', async () => {
  rpc().mockResolvedValue({ data: { deadline_id: 'car', version: 2 }, error: null } as never);
  await createDeadline({ householdId: 'home', ...draft({ title: ' 자동차 보험 ', reminders: [30, 0, 7, 0], members: ['kid'],
    description: '  ', target: 'kid' }) }, 'req-1');
  expect(rpc()).toHaveBeenLastCalledWith('create_deadline', {
    p_request_id: 'req-1', p_household_id: 'home', p_category: 'INSURANCE', p_title: '자동차 보험', p_expires_on: '2027-03-01',
    p_target_id: 'kid', p_assignee_id: 'me', p_repeat_value: null, p_repeat_unit: null, p_reminders: [0, 7, 30], p_description: null,
    p_visibility: 'HOUSEHOLD', p_members: [],
  });
  await updateDeadline({ householdId: 'home', deadlineId: 'car', expectedVersion: 3,
    ...draft({ repeatEnabled: true, repeatValue: '2', repeatUnit: 'MONTH', visibility: 'SELECTED', members: ['partner', 'kid', 'kid'] }) }, 'req-2');
  expect(rpc()).toHaveBeenLastCalledWith('update_deadline', expect.objectContaining({
    p_request_id: 'req-2', p_deadline_id: 'car', p_expected_version: 3, p_repeat_value: 2, p_repeat_unit: 'MONTH',
    p_visibility: 'SELECTED', p_members: ['kid', 'partner'],
  }));
  await renewDeadline({ householdId: 'home', deadlineId: 'car', expectedRound: 2, expiresOn: ' 2028-03-01 ' }, 'req-3');
  expect(rpc()).toHaveBeenLastCalledWith('renew_deadline', {
    p_request_id: 'req-3', p_household_id: 'home', p_deadline_id: 'car', p_expected_round: 2, p_expires_on: '2028-03-01',
  });
  await deleteDeadline({ householdId: 'home', deadlineId: 'car', expectedVersion: 4 }, 'req-4');
  expect(rpc()).toHaveBeenLastCalledWith('delete_deadline', { p_request_id: 'req-4', p_household_id: 'home', p_deadline_id: 'car', p_expected_version: 4 });

  rpc().mockResolvedValueOnce({ data: null, error: { code: 'PT409', message: 'ALREADY_RENEWED' } } as never);
  await expect(renewDeadline({ householdId: 'home', deadlineId: 'car', expectedRound: 1, expiresOn: '2028-03-01' }, 'req-5'))
    .rejects.toEqual({ code: 'PT409', message: 'ALREADY_RENEWED' });
});

test('deadline reads page by the sort key, report a hidden or missing deadline, and list history and prep tasks', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => row(`d${i}`, { sort_key: `key-${i}` }));
  rpc().mockResolvedValueOnce({ data: rows, error: null } as never);
  const page = await listDeadlines({ householdId: 'home', filters: { ...defaultDeadlineFilters, query: '  보험 ', target: 'kid', sort: 'NAME' } });
  expect(rpc()).toHaveBeenLastCalledWith('list_deadlines', {
    p_household_id: 'home', p_category: 'ALL', p_status: 'ALL', p_target_id: 'kid', p_query: '보험', p_sort: 'NAME',
    p_after_key: null, p_after_id: null, p_limit: 50,
  });
  expect(page.next).toEqual({ key: 'key-49', id: 'd49' });
  rpc().mockResolvedValueOnce({ data: [row('last')], error: null } as never);
  const end = await listDeadlines({ householdId: 'home', filters: defaultDeadlineFilters, after: page.next });
  expect(rpc()).toHaveBeenLastCalledWith('list_deadlines', expect.objectContaining({ p_query: null, p_after_key: 'key-49', p_after_id: 'd49' }));
  expect(end.next).toBeNull();

  rpc().mockResolvedValueOnce({ data: [], error: null } as never);
  await expect(getDeadline('home', 'secret')).rejects.toEqual({ code: 'PT404', message: 'NOT_FOUND' });
  rpc().mockResolvedValueOnce({ data: [stored()], error: null } as never);
  expect((await getDeadline('home', 'car')).title).toBe('자동차 보험');
  rpc().mockResolvedValueOnce({ data: [{ renewal_id: 'r1', round: 1 }], error: null } as never);
  expect(await listDeadlineRenewals('home', 'car')).toEqual([{ renewal_id: 'r1', round: 1 }]);
  expect(rpc()).toHaveBeenLastCalledWith('list_deadline_renewals', { p_household_id: 'home', p_deadline_id: 'car', p_limit: 50 });
  rpc().mockResolvedValueOnce({ data: null, error: null } as never);
  expect(await listDeadlineTasks('home', 'car')).toEqual([]);
  expect(rpc()).toHaveBeenLastCalledWith('list_deadline_tasks', { p_household_id: 'home', p_deadline_id: 'car' });
});

test('deadline error messages and stale errors', () => {
  const message = (code: string, text = '') => deadlineErrorMessage({ code, message: text });
  expect(message('22023', 'ASSIGNEE_NOT_ALLOWED')).toBe('담당자는 이 만료일을 볼 수 있는 사람 중에서 골라 주세요.');
  expect(message('22023', 'TARGET_NOT_MEMBER')).toBe('대상 구성원이 지금 가족 구성원이 아니에요. 다시 골라 주세요.');
  expect(message('22023', 'SELECTED_NOT_MEMBER')).toBe('함께 볼 가족 중 지금 구성원이 아닌 사람이 있어요. 다시 골라 주세요.');
  expect(message('22023', 'ASSIGNEE_NOT_MEMBER')).toBe('선택한 담당자가 지금 가족 구성원이 아니에요. 담당자를 다시 골라 주세요.');
  expect(message('22023', 'NOT_AFTER_CURRENT')).toBe('새 만료일은 지금 만료일보다 뒤 날짜로 입력해 주세요.');
  expect(message('42501', 'NOT_OWNER')).toBe('이 만료일의 내용과 공개 범위는 등록한 사람만 바꿀 수 있어요.');
  expect(message('42501', 'FORBIDDEN')).toBe('이 가족 공간의 만료일에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.');
  expect(message('PT409', 'ALREADY_RENEWED')).toBe('다른 가족이 이미 이번 갱신을 완료했어요. 최신 만료일을 확인해 주세요.');
  expect(message('PT409', 'DEADLINE_CHANGED')).toBe('다른 가족이 먼저 이 만료일을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.');
  expect(message('PT404', 'NOT_FOUND')).toBe('만료일을 찾을 수 없어요. 삭제됐거나 볼 수 있는 범위가 바뀌었어요.');
  expect(message('22023', 'VALIDATION_ERROR')).toBe('입력값을 다시 확인해 주세요.');
  expect(message('28000')).toBe('로그인이 만료됐어요. 다시 로그인해 주세요.');
  expect(message('XX000')).toBe('만료일 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect([isStaleDeadlineError({ code: 'PT409' }), isStaleDeadlineError({ code: 'PT404' }), isStaleDeadlineError({ code: '42501' })])
    .toEqual([true, true, false]);
});
