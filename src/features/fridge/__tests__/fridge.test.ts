import { supabase } from '@/lib/supabase';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import {
  addFridgeItem, badgeText, boughtChoices, changeDraft, checkFridgeDraft, countsText, draftOf, draftSuggestion, emptyDraft, finishFridgeItem, foodDays,
  fridgeCounts, fridgeDetail, fridgeErrorMessage, fridgeRowDetail, getFridge, groupOf, isOver, keptSuggestion, lacksDay, notKnown, parseFridge,
  parseFridgeReceipt, putFridgeItems, splitFridgeItem, undatedText, untilText, updateFridgeItem, withEdited, withFinished, withPut, type FridgeItem,
} from '../fridge';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const rpc = () => jest.mocked(supabase!.rpc);
const answer = (data: unknown, error: unknown = null) => ({ data, error }) as never;
const milk: FridgeItem = { id: 'f1', title: '우유', place: 'FRIDGE', use_by: '2027-01-07', days_left: 3, version: 1, suggested: false, days_kept: 0, bought_on: null };
const rice: FridgeItem = { id: 'f2', title: '쌀', place: 'PANTRY', use_by: null, days_left: null, version: 4, suggested: false, days_kept: null, bought_on: null };
beforeEach(() => { jest.resetAllMocks(); });

test('the fridge is asked for by household, and each command carries its request and what it is about', async () => {
  rpc().mockResolvedValueOnce(answer({ items: [milk, rice] }));
  expect(await getFridge('home')).toEqual([milk, rice]);
  expect(rpc()).toHaveBeenLastCalledWith('get_fridge', { p_household_id: 'home' });

  const soon = addDays(householdToday(), 5);
  const receipt = { household_id: 'home', id: 'f3', title: '두부', place: 'FREEZER', use_by: soon, suggested: false, version: 1 };
  rpc().mockResolvedValueOnce(answer(receipt));
  // The days left are counted here: the answer has only the date.
  expect(await addFridgeItem({ householdId: 'home', title: '두부', place: 'FREEZER', useBy: soon, suggested: false, boughtOn: null }, 'request-1'))
    .toEqual({ id: 'f3', title: '두부', place: 'FREEZER', use_by: soon, days_left: 5, version: 1, suggested: false, days_kept: null, bought_on: null });
  expect(rpc()).toHaveBeenLastCalledWith('add_fridge_item', { p_request_id: 'request-1', p_household_id: 'home', p_title: '두부', p_place: 'FREEZER',
    p_use_by: soon, p_shopping_item_id: null });
  rpc().mockResolvedValueOnce(answer({ ...receipt, use_by: null }));
  expect(await addFridgeItem({ householdId: 'home', title: '두부', place: 'FREEZER', useBy: null, suggested: false, boughtOn: null, shoppingItemId: 's1' }, 'request-2'))
    .toEqual({ id: 'f3', title: '두부', place: 'FREEZER', use_by: null, days_left: null, version: 1, suggested: false, days_kept: null, bought_on: null });
  expect(rpc()).toHaveBeenLastCalledWith('add_fridge_item', { p_request_id: 'request-2', p_household_id: 'home', p_title: '두부', p_place: 'FREEZER',
    p_use_by: null, p_shopping_item_id: 's1' });

  rpc().mockResolvedValueOnce(answer({ ...receipt, version: 3 }));
  expect((await updateFridgeItem({ householdId: 'home', itemId: 'f3', version: 2, title: '두부', place: 'FREEZER', useBy: soon, suggested: false, boughtOn: null, recommended: null }, 'request-3'))?.version).toBe(3);
  expect(rpc()).toHaveBeenLastCalledWith('update_fridge_item', { p_request_id: 'request-3', p_household_id: 'home', p_item_id: 'f3', p_expected_version: 2,
    p_title: '두부', p_place: 'FREEZER', p_use_by: soon, p_suggested: false, p_bought_on: null });

  for (const [listed, said] of [['ADDED', 'ADDED'], ['ALREADY', 'ALREADY'], [null, null], ['OTHER', null]]) {
    rpc().mockResolvedValueOnce(answer({ household_id: 'home', id: 'f3', finished: true, shopping: listed }));
    expect(await finishFridgeItem({ householdId: 'home', itemId: 'f3', buyAgain: true, thrownAway: false }, 'request-4')).toBe(said);
  }
  expect(rpc()).toHaveBeenLastCalledWith('finish_fridge_item', { p_request_id: 'request-4', p_household_id: 'home', p_item_id: 'f3', p_buy_again: true });

  const refused = { code: 'PT409', message: 'FRIDGE_FULL' };
  rpc().mockResolvedValue(answer(null, refused));
  const food = { householdId: 'home', title: '두부', place: 'FRIDGE' as const, useBy: null, suggested: false, boughtOn: null };
  await expect(getFridge('home')).rejects.toBe(refused);
  await expect(addFridgeItem(food, 'r')).rejects.toBe(refused);
  await expect(updateFridgeItem({ ...food, itemId: 'f3', version: 1, recommended: null }, 'r')).rejects.toBe(refused);
  await expect(finishFridgeItem({ householdId: 'home', itemId: 'f3', buyAgain: false, thrownAway: false }, 'r')).rejects.toBe(refused);
});

test('a row the screen could not show or act on is left out', () => {
  for (const nothing of [null, undefined, 'x', {}, { items: null }, { items: 'x' }]) expect(parseFridge(nothing)).toEqual([]);
  const wrong = [{ ...milk, id: '' }, { ...milk, title: null }, { ...milk, place: 'CELLAR' }, { ...milk, version: null }, null, 'x'];
  expect(parseFridge({ items: [...wrong, milk, rice] })).toEqual([milk, rice]);
  // A date without its days, or days without a real date, is no date.
  expect(parseFridge({ items: [{ ...milk, days_left: null }, { ...milk, use_by: '2027-02-30' }] })).toEqual([
    { ...milk, use_by: null, days_left: null }, { ...milk, use_by: null, days_left: null }]);
  expect(parseFridgeReceipt(null)).toBeNull();
  expect(parseFridgeReceipt({ ...milk, days_left: undefined }, '2027-01-10')).toEqual({ ...milk, days_left: -3 });
});

test('what a command did shows at once where the server will list it: by date, and what has none last', () => {
  const tofu: FridgeItem = { ...milk, id: 'f4', title: '두부', use_by: '2027-01-05', days_left: 1 };
  const later: FridgeItem = { ...milk, id: 'f5', title: '치즈' };
  const list = withPut(withPut([milk, rice], tofu), later);
  expect(list.map((item) => item.title)).toEqual(['두부', '우유', '치즈', '쌀']);
  expect(withPut(list, { ...rice, id: 'f6', title: '김' }).map((item) => item.title)).toEqual(['두부', '우유', '치즈', '쌀', '김']);
  // An answer the app cannot read, or one already on the list, changes nothing.
  expect(withPut(list, null)).toBe(list);
  expect(withPut(list, tofu)).toBe(list);
  expect(withEdited(list, null)).toBe(list);
  expect(withEdited(list, { ...tofu, use_by: null, days_left: null, version: 2 }).map((item) => [item.title, item.version])).toEqual([['우유', 1], ['치즈', 1], ['두부', 2], ['쌀', 4]]);
  expect(withFinished(list, 'f1').map((item) => item.title)).toEqual(['두부', '치즈', '쌀']);
});

test('a row says where it is and until when; what the mark beside its name says is not said twice', () => {
  const today = '2027-01-04';
  const until = (use_by: string | null, days_left: number | null) => untilText({ use_by, days_left, suggested: false }, today);
  expect(until('2027-01-04', 0)).toBe('');
  expect(until('2027-01-05', 1)).toBe('내일까지');
  expect(until('2027-01-07', 3)).toBe('1월 7일 (목)까지');
  expect(until('2027-01-08', 4)).toBe('1월 8일 (금)까지 · D-4');
  expect(until('2028-01-05', 366)).toBe('2028년 1월 5일 (수)까지 · D-366');
  expect(until('2027-01-02', -2)).toBe('1월 2일 (토)까지');
  expect(until('2027-01-03', -1)).toBe('어제까지');
  expect(until(null, null)).toBe('');
  expect(fridgeDetail(milk, today)).toBe('냉장 · 1월 7일 (목)까지');
  expect(fridgeDetail({ ...milk, use_by: today, days_left: 0 }, today)).toBe('냉장');
  expect(fridgeDetail(rice, today)).toBe('실온');
  expect(fridgeDetail({ ...rice, place: 'FREEZER' }, today)).toBe('냉동');
  expect(foodDays('2027-01-31').map((preset) => preset.day)).toEqual(['2027-02-01', '2027-02-03', '2027-02-07', '2027-02-28']);
});

test('a form needs a name of one line; its date is a real one or none', () => {
  expect(emptyDraft()).toEqual({ title: '', place: 'FRIDGE', useBy: '', suggested: true, boughtOn: householdToday() });
  expect([draftOf(milk), draftOf({ ...rice, bought_on: '2027-01-02' })]).toEqual([{ title: '우유', place: 'FRIDGE', useBy: '2027-01-07', suggested: false, boughtOn: null },
    { title: '쌀', place: 'PANTRY', useBy: '', suggested: false, boughtOn: '2027-01-02' }]);
  const check = (title: string, useBy = '') => checkFridgeDraft({ title, place: 'FREEZER', useBy, suggested: false, boughtOn: '2027-01-02' });
  expect(check(' 두부 ')).toEqual({ food: { title: '두부', place: 'FREEZER', useBy: null, suggested: false, boughtOn: '2027-01-02' } });
  expect(check('두부', ' 2027-01-07 ')).toEqual({ food: { title: '두부', place: 'FREEZER', useBy: '2027-01-07', suggested: false, boughtOn: '2027-01-02' } });
  for (const useBy of ['2000-01-01', '2100-12-31']) expect(check('두부', useBy).food?.useBy).toBe(useBy);
  const wrongDay = '소비기한은 2026-12-31처럼 적어 주세요.';
  for (const useBy of ['2027-02-30', '내일', '1999-12-31', '2101-01-01', '2027-1-7']) expect(check('두부', useBy)).toEqual({ errors: { useBy: wrongDay } });
  expect(check(' ', '내일')).toEqual({ errors: { title: '이름을 적어 주세요.', useBy: wrongDay } });
  expect(check('두\n부')).toEqual({ errors: { title: '이름은 한 줄로 적어 주세요.' } });
  expect(check('가'.repeat(61))).toEqual({ errors: { title: '이름은 60자까지 적을 수 있어요.' } });
});

test('a refusal is put into words', () => {
  const said = (code: string, message = '') => fridgeErrorMessage({ code, message });
  expect(said('PT409', 'ALREADY_STORED')).toBe('다른 가족이 먼저 냉장고에 넣었어요.');
  expect(said('PT409', 'NOT_BOUGHT')).toBe('다시 살 것으로 돌아가 있어요. 목록을 새로 확인해 주세요.');
  expect(said('PT409', 'FRIDGE_FULL')).toBe('냉장고에는 200개까지 적을 수 있어요. 다 먹은 것을 뺀 뒤에 다시 시도해 주세요.');
  expect(said('PT409', 'FRIDGE_ITEM_CHANGED')).toBe('다른 가족이 먼저 고쳤어요. 바뀐 내용을 확인하고 다시 저장해 주세요.');
  expect(said('PT409', 'LIST_FULL')).toBe("살 것이 100개라 더 적을 수 없어요. '적지 않기'로 빼거나 장보기를 먼저 정리해 주세요.");
  expect(said('PT404', 'NOT_FOUND')).toBe('이미 없어진 것이에요. 다른 가족이 먼저 뺐을 수 있어요.');
  expect(said('22023', 'VALIDATION_ERROR')).toBe('이름과 칸, 소비기한을 확인해 주세요.');
  expect(said('42501', 'NOT_MEMBER')).toBe('이 가족 공간의 냉장고를 볼 권한이 없어요. 가족 정보를 새로 확인해 주세요.');
  expect(said('PGRST202')).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  expect(said('XX000')).toBe('냉장고를 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
});

test('S24-J-A a recommended date says so, and what has no date says how long it has been there', () => {
  const today = '2027-01-04';
  const spinach: FridgeItem = { ...milk, title: '시금치', suggested: true, days_kept: 2 };
  // Near its date the mark beside the name says that it is a recommended one (below); further off the line does.
  expect(fridgeDetail(spinach, today)).toBe('냉장 · 1월 7일 (목)까지');
  expect(fridgeDetail({ ...spinach, use_by: '2027-01-08', days_left: 4 }, today)).toBe('냉장 · 권장 1월 8일 (금)까지 · D-4');
  expect(fridgeDetail({ ...spinach, use_by: '2027-01-02', days_left: -2 }, today)).toBe('냉장 · 상태를 확인하세요');
  // Counted only for what has no date, from the first day on.
  expect(fridgeDetail({ ...milk, days_kept: 9 }, today)).toBe('냉장 · 1월 7일 (목)까지');
  expect([null, 0, 1, 12].map((days_kept) => fridgeDetail({ ...rice, days_kept }, today))).toEqual(['실온', '실온', '실온 · 넣은 지 1일', '실온 · 넣은 지 12일']);
  // As read: a server before migration 48 says neither, and without a date there is nothing recommended.
  const read = (row: object) => parseFridge({ items: [{ ...milk, suggested: undefined, days_kept: undefined, ...row }] })[0];
  expect([read({}).suggested, read({}).days_kept]).toEqual([false, null]);
  expect([read({ suggested: true, days_kept: 3 }).suggested, read({ suggested: true, days_kept: 3 }).days_kept]).toEqual([true, 3]);
  expect([read({ suggested: true, use_by: null, days_left: null }).suggested, read({ suggested: 'true' }).suggested]).toEqual([false, false]);
  expect(read({ days_kept: -1 }).days_kept).toBe(0);
});

test('S24-J-A the recommended date follows the name and the place until the person gives or takes out a date', () => {
  const days: Record<string, string> = { '시금치 FRIDGE': '2027-01-07', '감자 PANTRY': '2027-01-18', '감자 FRIDGE': '2027-01-14' };
  const suggest = ({ title, place }: { title: string; place: string }) => (days[`${title} ${place}`] ? { days: 3, day: days[`${title} ${place}`] } : null);
  const change = (draft: Parameters<typeof changeDraft>[0], part: Parameters<typeof changeDraft>[1]) => changeDraft(draft, part, suggest);
  const boughtOn = '2027-01-04';
  const spinach = change(emptyDraft('FRIDGE', boughtOn), { title: '시금치' });
  expect(spinach).toEqual({ title: '시금치', place: 'FRIDGE', useBy: '2027-01-07', suggested: true, boughtOn });
  expect(change(spinach, { title: '시금치국' })).toEqual({ title: '시금치국', place: 'FRIDGE', useBy: '', suggested: true, boughtOn });
  expect(change(change(spinach, { title: '감자' }), { place: 'PANTRY' }).useBy).toBe('2027-01-18');
  expect(change(spinach, { place: 'FREEZER' }).useBy).toBe('');
  expect(checkFridgeDraft(spinach).food).toEqual({ title: '시금치', place: 'FRIDGE', useBy: '2027-01-07', suggested: true, boughtOn });
  expect(checkFridgeDraft(change(spinach, { place: 'FREEZER' })).food).toMatchObject({ useBy: null, suggested: false });
  // A date of the person's own, or none, stays whatever else is changed.
  const own = change(spinach, { useBy: '2027-01-09' });
  expect(own.suggested).toBe(false);
  expect(change(own, { title: '감자' })).toEqual({ title: '감자', place: 'FRIDGE', useBy: '2027-01-09', suggested: false, boughtOn });
  const none = change(spinach, { useBy: '' });
  expect(change(none, { title: '감자' })).toEqual({ title: '감자', place: 'FRIDGE', useBy: '', suggested: false, boughtOn });
  // The recommended one given again is followed again.
  expect(change(change(none, { useBy: '2027-01-07' }), { title: '감자' }).useBy).toBe('2027-01-14');
  // What is kept already, and nobody knows since when, has its own date recommended, where it is, and nothing else.
  const kept: FridgeItem = { ...milk, title: '시금치', suggested: true };
  expect(keptSuggestion(kept)(draftOf(kept))).toEqual({ days: null, day: '2027-01-07' });
  expect(keptSuggestion(kept)({ ...draftOf(kept), title: '감자' })).toEqual({ days: null, day: '2027-01-07' });
  expect([keptSuggestion(kept)({ ...draftOf(kept), place: 'FREEZER' }), keptSuggestion(milk)(draftOf(milk)), keptSuggestion(rice)(draftOf(rice))]).toEqual([null, null, null]);
  const moved = changeDraft(draftOf(kept), { place: 'FREEZER' }, keptSuggestion(kept));
  expect([moved.useBy, changeDraft(moved, { place: 'FRIDGE' }, keptSuggestion(kept)).useBy]).toEqual(['', '2027-01-07']);
});

const request = '00000000-0000-4000-8000-00000000000a';
const bought = (title: string, shoppingItemId: string, rest: object = {}) => ({ title, shoppingItemId, place: 'FRIDGE' as const, useBy: null, suggested: false, boughtOn: null, ...rest });

test('S24-J-A everything is sent in one request, and the answer says what became of each', async () => {
  const soon = addDays(householdToday(), 3);
  const foods = [bought('시금치', 's1', { useBy: soon, suggested: true }), bought('우유', 's2'), bought('두부', 's3'), bought('김치', 's4')];
  rpc().mockResolvedValueOnce(answer({ household_id: 'home', items: [
    { household_id: 'home', id: 'f1', title: '시금치', place: 'FRIDGE', use_by: soon, suggested: true, version: 1, shopping_item_id: 's1', outcome: 'PUT' },
    { shopping_item_id: 's2', outcome: 'ALREADY' }, { shopping_item_id: 's3', outcome: 'GONE' }] }));
  expect(await putFridgeItems({ householdId: 'home', foods }, request)).toEqual([
    { shoppingItemId: 's1', outcome: 'PUT', item: { id: 'f1', title: '시금치', place: 'FRIDGE', use_by: soon, days_left: 3, version: 1, suggested: true, days_kept: null, bought_on: null } },
    { shoppingItemId: 's2', outcome: 'ALREADY', item: null }, { shoppingItemId: 's3', outcome: 'GONE', item: null },
    // Not in the answer: the list read next says what became of it.
    { shoppingItemId: 's4', outcome: 'PUT', item: null }]);
  expect(rpc().mock.calls).toEqual([['add_fridge_items', { p_request_id: request, p_household_id: 'home', p_items: [
    { shopping_item_id: 's1', title: '시금치', place: 'FRIDGE', use_by: soon, suggested: true, bought_on: null }, { shopping_item_id: 's2', title: '우유', place: 'FRIDGE', use_by: null, suggested: false, bought_on: null },
    { shopping_item_id: 's3', title: '두부', place: 'FRIDGE', use_by: null, suggested: false, bought_on: null },
    { shopping_item_id: 's4', title: '김치', place: 'FRIDGE', use_by: null, suggested: false, bought_on: null }] }]]);
  const refused = { code: 'PT409', message: 'FRIDGE_FULL' };
  rpc().mockResolvedValueOnce(answer(null, refused));
  await expect(putFridgeItems({ householdId: 'home', foods }, request)).rejects.toBe(refused);

  // One thing with a recommended date goes the same way: only that command can say that it is one.
  const item = { id: 'f1', title: '시금치', place: 'FRIDGE', use_by: soon, suggested: true, version: 1, outcome: 'PUT' };
  rpc().mockClear().mockResolvedValueOnce(answer({ items: [item] }));
  expect(await addFridgeItem({ householdId: 'home', ...foods[0] }, request)).toMatchObject({ id: 'f1', use_by: soon, suggested: true });
  expect(rpc().mock.calls.map(([name]) => name)).toEqual(['add_fridge_items']);
  for (const [outcome, message] of [['ALREADY', 'ALREADY_STORED'], ['GONE', 'NOT_BOUGHT']]) {
    rpc().mockResolvedValueOnce(answer({ items: [{ shopping_item_id: 's1', outcome }] }));
    await expect(addFridgeItem({ householdId: 'home', ...foods[0] }, request)).rejects.toMatchObject({ code: 'PT409', message });
  }
});

test('S24-J-A a server before migration 48 gets them one by one, without a recommended date it could not tell apart', async () => {
  const soon = addDays(householdToday(), 3);
  const missing = answer(null, { code: 'PGRST202', message: 'no function' });
  const put = (id: string, title: string, useBy: string | null = null) => answer({ household_id: 'home', id, title, place: 'FRIDGE', use_by: useBy, version: 1 });
  const foods = [bought('시금치', 's1', { useBy: soon, suggested: true }), bought('우유', 's2', { useBy: soon }), bought('두부', 's3'), bought('김치', 's4'), bought('달걀', 's5')];
  const answers = () => rpc().mockResolvedValueOnce(missing).mockResolvedValueOnce(put('f1', '시금치')).mockResolvedValueOnce(put('f2', '우유', soon))
    .mockResolvedValueOnce(answer(null, { code: 'PT409', message: 'ALREADY_STORED' })).mockResolvedValueOnce(answer(null, { code: 'PT409', message: 'NOT_BOUGHT' }))
    .mockResolvedValueOnce(answer(null, { code: 'PT404', message: 'NOT_FOUND' }));
  answers();
  const done = await putFridgeItems({ householdId: 'home', foods }, request);
  expect(done.map(({ shoppingItemId, outcome, item }) => [shoppingItemId, outcome, item?.use_by])).toEqual(
    [['s1', 'PUT', null], ['s2', 'PUT', soon], ['s3', 'ALREADY', undefined], ['s4', 'GONE', undefined], ['s5', 'GONE', undefined]]);
  const one = rpc().mock.calls.slice(1) as [string, Record<string, unknown>][];
  expect(one.map(([name, sent]) => [name, sent.p_title, sent.p_use_by, sent.p_shopping_item_id])).toEqual([['add_fridge_item', '시금치', null, 's1'], ['add_fridge_item', '우유', soon, 's2'],
    ['add_fridge_item', '두부', null, 's3'], ['add_fridge_item', '김치', null, 's4'], ['add_fridge_item', '달걀', null, 's5']]);
  // Each is a request of its own, and the same one when all of it is sent again.
  const ids = one.map(([, sent]) => sent.p_request_id);
  expect(ids).toEqual(['b', 'c', 'd', 'e', 'f'].map((last) => `00000000-0000-4000-8000-00000000000${last}`));
  rpc().mockClear();
  answers();
  await putFridgeItems({ householdId: 'home', foods }, request);
  expect((rpc().mock.calls.slice(1) as [string, Record<string, unknown>][]).map(([, sent]) => sent.p_request_id)).toEqual(ids);
  // Something else going wrong stops there and is said.
  const full = { code: 'PT409', message: 'FRIDGE_FULL' };
  rpc().mockReset().mockResolvedValueOnce(missing).mockResolvedValueOnce(put('f1', '시금치')).mockResolvedValueOnce(answer(null, full));
  await expect(putFridgeItems({ householdId: 'home', foods }, request)).rejects.toBe(full);
  expect(rpc()).toHaveBeenCalledTimes(3);
});

test('S24-K-A food is apart by how soon it should be eaten; a recommended date that has passed is no expiry', () => {
  const days = [-2, -1, 0, 1, 3, 4, null];
  const groups = (suggested: boolean) => days.map((days_left) => groupOf({ days_left, suggested }));
  expect(groups(false)).toEqual(['PAST', 'PAST', 'SOON', 'SOON', 'SOON', 'LATER', 'NONE']);
  expect(groups(true)).toEqual(['SOON', 'SOON', 'SOON', 'SOON', 'SOON', 'LATER', 'NONE']);
  const badges = (suggested: boolean) => days.map((days_left) => badgeText({ days_left, suggested }));
  expect(badges(false)).toEqual(['2일 지남', '1일 지남', '오늘까지', 'D-1', 'D-3', '', '']);
  expect(badges(true)).toEqual(['권장 날짜 2일 지남', '권장 날짜 1일 지남', '권장 오늘까지', '권장 D-1', '권장 D-3', '', '']);
  expect(days.map((days_left) => isOver({ days_left }))).toEqual([true, true, false, false, false, false, false]);
});

test('S24-K-A outside the fridge its counts are said in words, with the first two by name', () => {
  const food = (title: string, days_left: number | null, suggested = false): FridgeItem => ({ ...milk, id: title, title, days_left, suggested });
  // The passed recommended date comes first by date, and after what is past a printed one all the same.
  const items = [food('시금치', -5, true), food('요구르트', -2), food('두부', 0), food('아주 긴 이름의 반찬 세트', 2), food('쌀', 40), food('김', null)];
  expect(fridgeCounts(items)).toEqual({ past: 1, soon: 3 });
  expect(fridgeCounts([])).toEqual({ past: 0, soon: 0 });
  expect(fridgeRowDetail(items)).toBe('날짜 지난 것 1개 · 먼저 먹을 것 3개 · 요구르트, 시금치 외 2개');
  expect(fridgeRowDetail(items.slice(3))).toBe('먼저 먹을 것 1개 · 아주 긴 이름의 반…');
  expect(fridgeRowDetail([items[1], food('우유', -1)])).toBe('날짜 지난 것 2개 · 요구르트, 우유');
  expect([fridgeRowDetail(items.slice(4)), fridgeRowDetail([]), countsText({ past: 0, soon: 0 })]).toEqual(['', '', '']);
});

test('S24-K-B a recommended date is counted from the day it was bought, and saying that day later gives one', () => {
  const change = (draft: Parameters<typeof changeDraft>[0], part: Parameters<typeof changeDraft>[1]) => changeDraft(draft, part, draftSuggestion);
  const spinach = change(emptyDraft('FRIDGE', '2027-01-04'), { title: '시금치' });
  expect(spinach.useBy).toBe('2027-01-07');
  // Also when that has passed; nobody knows the day: none, until it is said.
  expect(change(spinach, { boughtOn: '2026-12-28' })).toMatchObject({ useBy: '2026-12-31', suggested: true });
  const unknown = change(spinach, { boughtOn: null });
  expect(unknown).toEqual({ title: '시금치', place: 'FRIDGE', useBy: '', suggested: true, boughtOn: null });
  expect(checkFridgeDraft(unknown).food).toMatchObject({ useBy: null, suggested: false, boughtOn: null });
  expect(change(unknown, { boughtOn: '2027-01-03' }).useBy).toBe('2027-01-06');
  // The person's own date stays whatever day is said; one they took out comes back with a day.
  const own = change(spinach, { useBy: '2027-01-09' });
  expect(change(own, { boughtOn: '2027-01-01' })).toMatchObject({ useBy: '2027-01-09', suggested: false, boughtOn: '2027-01-01' });
  expect(change(change(spinach, { useBy: '' }), { boughtOn: '2027-01-03' })).toMatchObject({ useBy: '2027-01-06', suggested: true });

  // Food that is kept: without a date it gets one with the day.
  const undated: FridgeItem = { ...milk, title: '시금치', use_by: null, days_left: null };
  const edit = (item: FridgeItem, part: Parameters<typeof changeDraft>[1]) => changeDraft(draftOf(item), part, keptSuggestion(item));
  expect(edit(undated, { boughtOn: '2027-01-03' })).toMatchObject({ useBy: '2027-01-06', suggested: true });
  // With a recommended date it keeps its own while nothing is changed, and otherwise has the one for what it is now.
  const known: FridgeItem = { ...milk, title: '시금치', suggested: true, use_by: '2027-01-05', bought_on: '2027-01-01' };
  expect(keptSuggestion(known)(draftOf(known))).toEqual({ days: null, day: '2027-01-05' });
  expect(edit(known, { boughtOn: '2027-01-03' }).useBy).toBe('2027-01-06');
  expect(changeDraft(edit(known, { boughtOn: '2027-01-03' }), { boughtOn: '2027-01-01' }, keptSuggestion(known)).useBy).toBe('2027-01-05');
  expect([edit(known, { title: '당근' }).useBy, edit(known, { title: '포항 채소' }).useBy, edit(known, { place: 'FREEZER' }).useBy, edit(known, { boughtOn: null }).useBy])
    .toEqual(['2027-01-15', '2027-01-05', '', '']);
  // A printed date is not one; its recommended one can still be taken.
  const printed: FridgeItem = { ...known, suggested: false };
  expect(edit(printed, { boughtOn: '2027-01-03' })).toMatchObject({ useBy: '2027-01-05', suggested: false });
  expect(keptSuggestion(printed)(draftOf(printed))).toEqual({ days: 3, day: '2027-01-04' });
});

test('S24-K-B few answers say when it was bought, and a day known before is one of them', () => {
  const today = '2027-01-04';
  const answers = (...said: (string | null)[]) => boughtChoices(today, said).map(({ label, value }) => `${label}=${value}`);
  const usual = ['오늘=2027-01-04', '어제=2027-01-03', '2~3일 전=2027-01-01', '일주일 전=2026-12-28', `모르겠어요=${notKnown}`];
  // Two or three days ago is counted as three: better looked at a day early.
  expect(answers()).toEqual(usual);
  expect(answers(null, null, '2027-01-03', '2027-01-01', '2026-12-28')).toEqual(usual);
  expect(answers('2027-01-02')).toEqual(usual.map((entry) => entry.replace('2027-01-01', '2027-01-02')));
  expect(answers('2026-12-30', '2026-12-30')).toEqual([...usual.slice(0, 4), `${formatDay('2026-12-30', today)}=2026-12-30`, usual[4]]);
  // Said as three days ago after it was recorded as two: both are there.
  expect(answers('2027-01-02', '2027-01-01')).toEqual([usual[0], usual[1], '2~3일 전=2027-01-02', usual[3], `${formatDay('2027-01-01', today)}=2027-01-01`, usual[4]]);
});

test('S24-K-B what has no date says since when it was bought, and that nobody knows where it matters', () => {
  const today = '2027-01-04';
  const spinach: FridgeItem = { ...milk, title: '시금치', use_by: null, days_left: null, days_kept: 4 };
  const detail = (part: Partial<FridgeItem>) => fridgeDetail({ ...spinach, ...part }, today);
  expect([detail({}), detail({ days_kept: 0 }), detail({ days_kept: null })]).toEqual(['냉장 · 넣은 지 4일 · 산 날 모름', '냉장 · 산 날 모름', '냉장 · 산 날 모름']);
  expect([detail({ bought_on: '2026-12-29' }), detail({ bought_on: today }), detail({ bought_on: '2027-01-05' })]).toEqual(['냉장 · 산 지 6일', '냉장', '냉장']);
  // Frozen, or not a vegetable, the day would change nothing; nor does it where there is a date.
  expect([detail({ place: 'FREEZER' }), detail({ title: '김치' }), detail({ title: '김치', bought_on: '2027-01-02' })]).toEqual(['냉동 · 넣은 지 4일', '냉장 · 넣은 지 4일', '냉장 · 산 지 2일']);
  expect(detail({ use_by: '2027-01-07', days_left: 3 })).toBe('냉장 · 1월 7일 (목)까지');
  expect([spinach, { ...spinach, bought_on: today }, { ...spinach, use_by: today }, { ...spinach, title: '김치' }].map(lacksDay)).toEqual([true, false, false, false]);
  // As read: a day that is none, or a server that says nothing of it, is no day.
  expect(['2027-01-02', '2027-02-30', 7, undefined].map((bought_on) => parseFridge({ items: [{ ...milk, bought_on }] })[0].bought_on)).toEqual(['2027-01-02', null, null, null]);
});

test('S24-K-B the day is sent with what goes in and with a correction; a server before it keeps no guess as a printed date', async () => {
  const soon = addDays(householdToday(), 1);
  const boughtOn = addDays(householdToday(), -2);
  const item = { id: 'f1', title: '시금치', place: 'FRIDGE', use_by: soon, suggested: true, bought_on: boughtOn, version: 1 };
  rpc().mockResolvedValue(answer({ items: [{ ...item, outcome: 'PUT' }] }));
  const spinach = { householdId: 'home', title: '시금치', place: 'FRIDGE' as const, useBy: soon, suggested: true, boughtOn };
  expect(await addFridgeItem(spinach, request)).toMatchObject({ use_by: soon, suggested: true, bought_on: boughtOn });
  // A printed date, or none, goes the same way when the day is known: only that command can keep it.
  await addFridgeItem({ ...spinach, suggested: false }, request);
  await addFridgeItem({ ...spinach, useBy: null, suggested: false }, request);
  expect(rpc().mock.calls.map(([name, sent]) => [name, (sent as { p_items: object[] }).p_items])).toEqual([[soon, true], [soon, false], [null, false]].map(([use_by, suggested]) =>
    ['add_fridge_items', [{ shopping_item_id: null, title: '시금치', place: 'FRIDGE', use_by, suggested, bought_on: boughtOn }]]));

  const command = { p_request_id: request, p_household_id: 'home', p_item_id: 'f1', p_expected_version: 2, p_title: '시금치', p_place: 'FRIDGE' };
  const correct = (part: object = {}) => updateFridgeItem({ ...spinach, itemId: 'f1', version: 2, recommended: null, ...part }, request);
  rpc().mockReset().mockResolvedValue(answer({ ...item, version: 3 }));
  expect(await correct()).toMatchObject({ version: 3, suggested: true, bought_on: boughtOn });
  expect(rpc().mock.calls).toEqual([['update_fridge_item', { ...command, p_use_by: soon, p_suggested: true, p_bought_on: boughtOn }]]);

  // Before migration 50: the command as it was. A new recommended date is left out; its own one, and a printed one, are sent.
  for (const [part, use_by] of [[{}, null], [{ recommended: addDays(soon, 1) }, null], [{ recommended: soon }, soon], [{ suggested: false }, soon]] as const) {
    rpc().mockReset().mockResolvedValueOnce(answer(null, { code: 'PGRST202', message: 'no function' })).mockResolvedValueOnce(answer({ ...item, use_by, suggested: undefined, bought_on: undefined }));
    expect((await correct(part))?.use_by).toBe(use_by);
    expect(rpc()).toHaveBeenCalledTimes(2);
    expect(rpc()).toHaveBeenLastCalledWith('update_fridge_item', { ...command, p_use_by: use_by });
  }
  const refused = { code: 'PT409', message: 'FRIDGE_ITEM_CHANGED' };
  rpc().mockReset().mockResolvedValue(answer(null, refused));
  await expect(correct()).rejects.toBe(refused);
  expect(rpc()).toHaveBeenCalledTimes(1);
  // What was left out is said, and only then.
  const kept = parseFridgeReceipt(item)!;
  const said = '. 권장 날짜는 서버를 업데이트한 뒤부터 저장돼요.';
  expect([undatedText({ suggested: true }, { ...kept, use_by: null }), undatedText({ suggested: true }, kept), undatedText({ suggested: false }, { ...kept, use_by: null }), undatedText({ suggested: true }, null)])
    .toEqual([said, '', '', '']);
});

test('S24-N what was thrown away is said to the server; one before migration 52 takes it out all the same', async () => {
  const thrown = { householdId: 'home', itemId: 'f3', buyAgain: true, thrownAway: true };
  const command = { p_request_id: 'request-1', p_household_id: 'home', p_item_id: 'f3', p_buy_again: true };
  const gone = answer({ household_id: 'home', id: 'f3', finished: true, shopping: 'ADDED' });
  const missing = { code: 'PGRST202', message: 'no function' };
  rpc().mockReset().mockResolvedValueOnce(gone);
  expect(await finishFridgeItem(thrown, 'request-1')).toBe('ADDED');
  expect(rpc().mock.calls).toEqual([['finish_fridge_item', { ...command, p_thrown_away: true }]]);
  rpc().mockReset().mockResolvedValueOnce(answer(null, missing)).mockResolvedValueOnce(gone);
  expect(await finishFridgeItem(thrown, 'request-1')).toBe('ADDED');
  expect(rpc().mock.calls).toEqual([['finish_fridge_item', { ...command, p_thrown_away: true }], ['finish_fridge_item', command]]);
  // Any other refusal stands, and one that was eaten is asked for once.
  rpc().mockReset().mockResolvedValue(answer(null, { code: 'PT404', message: 'NOT_FOUND' }));
  await expect(finishFridgeItem(thrown, 'request-1')).rejects.toMatchObject({ code: 'PT404' });
  expect(rpc()).toHaveBeenCalledTimes(1);
  rpc().mockReset().mockResolvedValue(answer(null, missing));
  await expect(finishFridgeItem({ ...thrown, thrownAway: false }, 'request-1')).rejects.toBe(missing);
  expect(rpc()).toHaveBeenCalledTimes(1);
});

test('S24-S what went in as one is parted: the others go in first, then it is the first of them; both under the one request', async () => {
  const foods = ['우유', '치즈', '간장'].map((title) => ({ title, place: 'FRIDGE' as const, useBy: null, suggested: false, boughtOn: null }));
  const input = { householdId: 'home', item: { id: 'f3', version: 2, use_by: '2027-01-05', suggested: true }, foods };
  const put = (id: string, title: string) => ({ outcome: 'PUT', id, title, place: 'FRIDGE', use_by: null, version: 1 });
  const both = answer({ items: [put('f8', '치즈'), put('f9', '간장')] });
  rpc().mockReset().mockResolvedValueOnce(both).mockResolvedValueOnce(answer({ ...put('f3', '우유'), version: 3 }));
  await expect(splitFridgeItem(input, 'request-1')).resolves.toMatchObject({ parted: true, first: { id: 'f3', title: '우유', version: 3 }, others: [{ id: 'f8', title: '치즈' }, { id: 'f9', title: '간장' }] });
  const sent = (title: string) => ({ shopping_item_id: null, title, place: 'FRIDGE', use_by: null, suggested: false, bought_on: null });
  const calls = [
    ['add_fridge_items', { p_request_id: 'request-1', p_household_id: 'home', p_items: [sent('치즈'), sent('간장')] }],
    ['update_fridge_item', { p_request_id: 'request-1', p_household_id: 'home', p_item_id: 'f3', p_expected_version: 2, p_title: '우유', p_place: 'FRIDGE', p_use_by: null, p_suggested: false, p_bought_on: null }],
  ];
  expect(rpc().mock.calls).toEqual(calls);

  // Cut off between the two: sent again it is the same, so the server puts nothing in twice.
  rpc().mockReset().mockResolvedValueOnce(both).mockResolvedValueOnce(answer(null, new TypeError('Network request failed')));
  await expect(splitFridgeItem(input, 'request-1')).rejects.toThrow('Network');
  expect(rpc().mock.calls).toEqual(calls);

  // Changed or taken out by someone else meanwhile: it is left as they have it.
  for (const code of ['PT409', 'PT404']) {
    rpc().mockReset().mockResolvedValueOnce(both).mockResolvedValueOnce(answer(null, { code, message: 'FRIDGE_ITEM_CHANGED' }));
    await expect(splitFridgeItem(input, 'request-1')).resolves.toMatchObject({ parted: false, first: null, others: [{ id: 'f8' }, { id: 'f9' }] });
  }
  // No room for the others: it stays one.
  const full = { code: 'PT409', message: 'FRIDGE_FULL' };
  rpc().mockReset().mockResolvedValueOnce(answer(null, full));
  await expect(splitFridgeItem(input, 'request-1')).rejects.toBe(full);
  expect(rpc()).toHaveBeenCalledTimes(1);
});
