import { supabase } from '@/lib/supabase';
import { addMonths } from '@/shared/dates';
import { itemErrorMessage } from '@/features/items/items';
import {
  consumableErrorMessage, consumableRowDetail, coupangSearchUrl, createConsumable, dDay, defaultConsumableFilters, deleteConsumable, describeCycle, describeReminders, describeReminderTo,
  draftNextDate, draftOfConsumable, getConsumable, isPlainHttp, isStaleConsumableError, listConsumableReplacements, listConsumables,
  newConsumableDraft, nextReplaceDate, replaceConsumable, shopSearchWords, updateConsumable, validateConsumableDraft, type Consumable, type ConsumableDraft,
  type ConsumableSummary,
} from '../consumables';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const rpc = () => jest.mocked(supabase!.rpc);
const today = '2026-12-11';
const draft = (extra: Partial<ConsumableDraft> = {}): ConsumableDraft => ({
  ...newConsumableDraft(today, { id: 'purifier', name: '공기청정기' }), name: '공기청정기 필터', ...extra,
});
const stored = (extra: Partial<Consumable> = {}): Consumable => ({
  consumable_id: 'filter', item_id: 'purifier', item_name: '공기청정기', location_id: 'living', location_path: [{ id: 'living', name: '거실' }],
  name: '공기청정기 필터', last_replaced_on: '2026-11-30', next_replace_on: '2027-02-28', cycle_value: 3, cycle_unit: 'MONTH', status: 'NORMAL',
  days_left: 79, assignee_id: null, reminder_to: 'me', reminders: [0, 3], model_number: null, purchase_url: null, description: null, round: 1,
  created_by: 'me', created_at: '2026-12-11T00:00:00Z', updated_at: '2026-12-11T00:00:00Z', version: 1, ...extra,
});
const row = (id: string, next: string): ConsumableSummary => ({
  consumable_id: id, item_id: 'purifier', item_name: '공기청정기', name: id, last_replaced_on: '2026-11-30', next_replace_on: next,
  cycle_value: 3, cycle_unit: 'MONTH', status: 'NORMAL', days_left: 30, assignee_id: null, reminder_to: 'me', round: 1, version: 1,
  updated_at: '2026-12-11T00:00:00Z', total_count: 51, due_count: 0,
});

beforeEach(() => jest.resetAllMocks());

test('TC-008 next dates match the server rule: days, weeks and calendar months that fall back to the month end', () => {
  expect(nextReplaceDate('2026-11-30', 3, 'MONTH')).toBe('2027-02-28');
  expect(nextReplaceDate('2026-01-31', 1, 'MONTH')).toBe('2026-02-28');
  expect(nextReplaceDate('2024-01-31', 1, 'MONTH')).toBe('2024-02-29');
  expect(nextReplaceDate('2024-02-29', 12, 'MONTH')).toBe('2025-02-28');
  expect(nextReplaceDate('2025-12-31', 2, 'MONTH')).toBe('2026-02-28');
  expect(nextReplaceDate('2026-03-15', 2, 'WEEK')).toBe('2026-03-29');
  expect(nextReplaceDate('2025-12-25', 10, 'DAY')).toBe('2026-01-04');
  expect(addMonths('2026-12-31', -1)).toBe('2026-11-30');
  expect(draftNextDate(draft({ lastReplacedOn: '2026-11-30' }))).toBe('2027-02-28');
  expect(draftNextDate(draft({ nextReplaceOn: ' 2027-01-15 ' }))).toBe('2027-01-15');
  expect(draftNextDate(draft({ cycleValue: '0' }))).toBeNull();
  expect(draftNextDate(draft({ lastReplacedOn: '2026-02-30' }))).toBeNull();
});

test('CNS-002 defaults and edit copies: today, every 3 months, D-07 reminders; a hand-set next date is kept', () => {
  expect(newConsumableDraft(today)).toEqual({
    item: null, name: '', lastReplacedOn: today, cycleValue: '3', cycleUnit: 'MONTH', nextReplaceOn: '', assignee: null, reminders: [0, 3],
    modelNumber: '', purchaseUrl: '', description: '',
  });
  expect(draftOfConsumable(stored({ model_number: 'HEPA', assignee_id: 'me', reminders: [7] }))).toEqual({
    item: { id: 'purifier', name: '공기청정기' }, name: '공기청정기 필터', lastReplacedOn: '2026-11-30', cycleValue: '3', cycleUnit: 'MONTH',
    nextReplaceOn: '', assignee: 'me', reminders: [7], modelNumber: 'HEPA', purchaseUrl: '', description: '',
  });
  expect(draftOfConsumable(stored({ next_replace_on: '2027-03-15' })).nextReplaceOn).toBe('2027-03-15');
});

test('CNS-002 validation: item, name, past replacement, cycle 1~999, next after last, reminders, URL and lengths', () => {
  expect(validateConsumableDraft(draft(), today)).toEqual({});
  expect(validateConsumableDraft(draft({ item: null, name: ' ', lastReplacedOn: '2026-12-12', cycleValue: '0' }), today)).toEqual({
    item: '관련 물건을 골라 주세요.', name: '소모품 이름은 1~100자로 입력해 주세요.',
    lastReplacedOn: '최근 교체일은 오늘이나 지난 날짜로 입력해 주세요.', cycleValue: '교체 주기는 1~999 사이의 숫자로 입력해 주세요.',
  });
  expect(validateConsumableDraft(draft({ lastReplacedOn: '2026-13-01', cycleValue: '1000' }), today)).toEqual({
    lastReplacedOn: '최근 교체일을 2026-12-01 형식으로 입력해 주세요.', cycleValue: '교체 주기는 1~999 사이의 숫자로 입력해 주세요.',
  });
  expect(validateConsumableDraft(draft({ nextReplaceOn: today }), today).nextReplaceOn).toBe('다음 교체일은 최근 교체일 이후로 골라 주세요.');
  expect(validateConsumableDraft(draft({ nextReplaceOn: '2027-02-30' }), today).nextReplaceOn).toBe('다음 교체일을 2027-03-01 형식으로 입력해 주세요.');
  expect(validateConsumableDraft(draft({ reminders: [0, 1, 3, 7, 14, 30] }), today).reminders).toBe('알림 시점은 5개까지 고를 수 있어요.');
  for (const url of ['shop.example.com', 'ftp://shop.example.com', 'https://', 'https://shop example.com']) {
    expect(validateConsumableDraft(draft({ purchaseUrl: url }), today).purchaseUrl).toBe('구매 링크는 https://로 시작하는 주소로 입력해 주세요.');
  }
  expect(validateConsumableDraft(draft({ purchaseUrl: ' https://shop.example.com/filter?id=1 ' }), today)).toEqual({});
  expect([isPlainHttp('http://shop.example.com'), isPlainHttp('https://shop.example.com')]).toEqual([true, false]);
  expect(validateConsumableDraft(draft({ name: 'ㄱ'.repeat(101), modelNumber: 'x'.repeat(101), description: 'x'.repeat(1001) }), today)).toEqual({
    name: '소모품 이름은 1~100자로 입력해 주세요.', modelNumber: '규격은 100자까지 입력할 수 있어요.', description: '메모는 1000자까지 입력할 수 있어요.',
  });
});

test('S22-K shop search: the name with its size once, spaces folded, on Coupang with the lowest price first', () => {
  expect(shopSearchWords({ name: ' 공기청정기   필터 ', model_number: ' HF-200 ' })).toBe('공기청정기 필터 HF-200');
  expect(shopSearchWords({ name: '필터 hf-200', model_number: 'HF-200' })).toBe('필터 hf-200');
  expect(shopSearchWords({ name: '건전지', model_number: null })).toBe('건전지');
  expect(shopSearchWords({ name: '건전지', model_number: '  ' })).toBe('건전지');
  // Words that mean something in an address stay inside the search.
  expect(coupangSearchUrl(' 정수기  필터 & 세트#1 ')).toBe(
    'https://www.coupang.com/np/search?q=%EC%A0%95%EC%88%98%EA%B8%B0%20%ED%95%84%ED%84%B0%20%26%20%EC%84%B8%ED%8A%B8%231&sorter=salePriceAsc');
});

test('CNS-001/003 wording: cycle, reminders in arrival order and D-day', () => {
  expect([describeCycle(3, 'MONTH'), describeCycle(2, 'WEEK'), describeCycle(10, 'DAY')]).toEqual(['3개월마다', '2주마다', '10일마다']);
  expect(describeReminders([0, 3, 7])).toBe('7일 전, 3일 전, 당일');
  expect(describeReminders([])).toBe('알림 없음');
  expect([dDay(3), dDay(0), dDay(-2)]).toEqual(['D-3', 'D-day', 'D+2']);
  // P-04: the assignee, the creator standing in, or nobody to remind.
  expect(describeReminderTo({ assignee_id: 'other-account-id', reminder_to: 'other-account-id' }, 'me')).toBe('구성원 other-ac');
  expect(describeReminderTo({ assignee_id: null, reminder_to: 'me' }, 'me')).toBe('나 (등록한 사람)');
  expect(describeReminderTo({ assignee_id: null, reminder_to: null }, 'me')).toBe('없음 · 담당 재지정 필요');
  expect(consumableRowDetail(row('filter', '2027-01-10'), 'me', today)).toBe('공기청정기 · 다음 교체 2027년 1월 10일 (일) · D-30 · 여유 있음');
  expect(consumableRowDetail({ ...row('filter', '2026-12-12'), reminder_to: null, assignee_id: null }, 'me', today))
    .toBe('공기청정기 · 다음 교체 내일 · D-30 · 여유 있음 · 담당 재지정 필요');
});

test('consumable commands send normalized fields with the request id and the round or version read', async () => {
  rpc().mockResolvedValue({ data: { household_id: 'home', consumable_id: 'filter', version: 1 }, error: null } as never);
  const values = {
    householdId: 'home', ...draft({ name: ' 필터 ', reminders: [3, 0, 3], modelNumber: ' ', purchaseUrl: ' https://shop.example.com ', assignee: 'me' }),
  };
  await createConsumable(values, 'request-1');
  const sent = {
    p_item_id: 'purifier', p_name: '필터', p_last_replaced_on: today, p_cycle_value: 3, p_cycle_unit: 'MONTH', p_next_replace_on: null,
    p_assignee_id: 'me', p_reminders: [0, 3], p_model_number: null, p_purchase_url: 'https://shop.example.com', p_description: null,
  };
  expect(rpc()).toHaveBeenLastCalledWith('create_consumable', { p_request_id: 'request-1', p_household_id: 'home', ...sent });
  await updateConsumable({ ...values, consumableId: 'filter', expectedVersion: 4 }, 'request-2');
  expect(rpc()).toHaveBeenLastCalledWith('update_consumable', {
    p_request_id: 'request-2', p_household_id: 'home', p_consumable_id: 'filter', p_expected_version: 4, ...sent,
  });
  await replaceConsumable({ householdId: 'home', consumableId: 'filter', expectedRound: 2, replacedOn: today }, 'request-3');
  expect(rpc()).toHaveBeenLastCalledWith('replace_consumable', {
    p_request_id: 'request-3', p_household_id: 'home', p_consumable_id: 'filter', p_expected_round: 2, p_replaced_on: today,
  });
  await deleteConsumable({ householdId: 'home', consumableId: 'filter', expectedVersion: 5 }, 'request-4');
  expect(rpc()).toHaveBeenLastCalledWith('delete_consumable', {
    p_request_id: 'request-4', p_household_id: 'home', p_consumable_id: 'filter', p_expected_version: 5,
  });
  rpc().mockResolvedValueOnce({ data: null, error: { code: 'PT409', message: 'ALREADY_REPLACED' } } as never);
  await expect(replaceConsumable({ householdId: 'home', consumableId: 'filter', expectedRound: 1, replacedOn: today }, 'request-5'))
    .rejects.toEqual({ code: 'PT409', message: 'ALREADY_REPLACED' });
});

test('consumable reads page by the next date and report a missing consumable', async () => {
  const rows = Array.from({ length: 50 }, (_, index) => row(`c${index}`, '2027-01-01'));
  rpc().mockResolvedValueOnce({ data: rows, error: null } as never);
  const page = await listConsumables({ householdId: 'home', filters: { status: 'DUE_SOON', query: ' 필터 ' }, itemId: 'purifier' });
  expect(rpc()).toHaveBeenLastCalledWith('list_consumables', {
    p_household_id: 'home', p_status: 'DUE_SOON', p_query: '필터', p_item_id: 'purifier', p_after_next_date: null, p_after_id: null, p_limit: 50,
  });
  expect(page.next).toEqual({ nextDate: '2027-01-01', id: 'c49' });
  rpc().mockResolvedValueOnce({ data: [row('last', '2027-02-01')], error: null } as never);
  expect((await listConsumables({ householdId: 'home', filters: defaultConsumableFilters, after: page.next })).next).toBeNull();
  expect(rpc()).toHaveBeenLastCalledWith('list_consumables', expect.objectContaining({ p_status: 'ALL', p_query: null, p_item_id: null,
    p_after_next_date: '2027-01-01', p_after_id: 'c49' }));
  rpc().mockResolvedValueOnce({ data: [], error: null } as never);
  await expect(getConsumable('home', 'gone')).rejects.toEqual({ code: 'PT404', message: 'NOT_FOUND' });
  rpc().mockResolvedValueOnce({ data: [], error: null } as never);
  await listConsumableReplacements('home', 'filter');
  expect(rpc()).toHaveBeenLastCalledWith('list_consumable_replacements', { p_household_id: 'home', p_consumable_id: 'filter', p_limit: 50 });
});

test('consumable error messages, stale errors and the item delete refusal', () => {
  const cases: [unknown, string][] = [
    [{ code: 'PT409', message: 'ALREADY_REPLACED' }, '다른 가족이 이미 이번 교체를 완료했어요. 최신 일정을 확인해 주세요.'],
    [{ code: 'PT409', message: 'CONSUMABLE_CHANGED' }, '다른 가족이 먼저 이 소모품을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.'],
    [{ code: '22023', message: 'FUTURE_DATE' }, '교체일은 오늘이나 지난 날짜로 입력해 주세요.'],
    [{ code: '22023', message: 'BEFORE_LAST_REPLACEMENT' }, '실제 교체일은 최근 교체일보다 앞설 수 없어요. 날짜를 다시 확인해 주세요.'],
    [{ code: '22023', message: 'NEXT_BEFORE_LAST' }, '다음 교체일은 최근 교체일 이후로 골라 주세요.'],
    [{ code: '22023', message: 'INVALID_URL' }, '구매 링크는 https://로 시작하는 주소로 입력해 주세요.'],
    [{ code: 'PT404', message: 'ITEM_NOT_FOUND' }, '관련 물건이 삭제됐거나 접근할 수 없어요. 물건을 다시 골라 주세요.'],
    [{ code: '22023', message: 'ASSIGNEE_NOT_MEMBER' }, '선택한 담당자가 지금 가족 구성원이 아니에요. 담당자를 다시 골라 주세요.'],
    [{ code: 'PT404', message: 'NOT_FOUND' }, '소모품을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.'],
    [{ code: '42501', message: 'FORBIDDEN' }, '이 가족 공간의 소모품에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.'],
    [{ code: '22023', message: 'VALIDATION_ERROR' }, '입력값을 다시 확인해 주세요.'],
    [new Error('Network request failed'), '네트워크를 확인하고 다시 시도해 주세요.'],
    [new Error('boom'), '소모품 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.'],
  ];
  for (const [error, message] of cases) expect(consumableErrorMessage(error)).toBe(message);
  expect([
    isStaleConsumableError({ code: 'PT409', message: 'ALREADY_REPLACED' }), isStaleConsumableError({ code: 'PT404', message: 'NOT_FOUND' }),
    isStaleConsumableError({ code: 'PT404', message: 'ITEM_NOT_FOUND' }), isStaleConsumableError({ code: '22023', message: 'FUTURE_DATE' }),
  ]).toEqual([true, true, false, false]);
  expect(itemErrorMessage({ code: '22023', message: 'ITEM_HAS_CONSUMABLES' })).toBe('이 물건에 연결된 소모품이 있어 삭제할 수 없어요. 소모품 관리를 먼저 삭제해 주세요.');
});
