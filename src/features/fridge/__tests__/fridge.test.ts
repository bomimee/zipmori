import { supabase } from '@/lib/supabase';
import { addDays, householdToday } from '@/shared/dates';
import {
  addFridgeItem, checkFridgeDraft, draftOf, emptyDraft, finishFridgeItem, foodDays, fridgeDetail, fridgeErrorMessage, getFridge, isUrgent, parseFridge,
  parseFridgeReceipt, untilText, updateFridgeItem, withEdited, withFinished, withPut, type FridgeItem,
} from '../fridge';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const rpc = () => jest.mocked(supabase!.rpc);
const answer = (data: unknown, error: unknown = null) => ({ data, error }) as never;
const milk: FridgeItem = { id: 'f1', title: '우유', place: 'FRIDGE', use_by: '2027-01-07', days_left: 3, version: 1 };
const rice: FridgeItem = { id: 'f2', title: '쌀', place: 'PANTRY', use_by: null, days_left: null, version: 4 };
beforeEach(() => { jest.resetAllMocks(); });

test('the fridge is asked for by household, and each command carries its request and what it is about', async () => {
  rpc().mockResolvedValueOnce(answer({ items: [milk, rice] }));
  expect(await getFridge('home')).toEqual([milk, rice]);
  expect(rpc()).toHaveBeenLastCalledWith('get_fridge', { p_household_id: 'home' });

  const soon = addDays(householdToday(), 5);
  const receipt = { household_id: 'home', id: 'f3', title: '두부', place: 'FREEZER', use_by: soon, version: 1 };
  rpc().mockResolvedValueOnce(answer(receipt));
  // The days left are counted here: the answer has only the date.
  expect(await addFridgeItem({ householdId: 'home', title: '두부', place: 'FREEZER', useBy: soon }, 'request-1'))
    .toEqual({ id: 'f3', title: '두부', place: 'FREEZER', use_by: soon, days_left: 5, version: 1 });
  expect(rpc()).toHaveBeenLastCalledWith('add_fridge_item', { p_request_id: 'request-1', p_household_id: 'home', p_title: '두부', p_place: 'FREEZER',
    p_use_by: soon, p_shopping_item_id: null });
  rpc().mockResolvedValueOnce(answer({ ...receipt, use_by: null }));
  expect(await addFridgeItem({ householdId: 'home', title: '두부', place: 'FREEZER', useBy: null, shoppingItemId: 's1' }, 'request-2'))
    .toEqual({ id: 'f3', title: '두부', place: 'FREEZER', use_by: null, days_left: null, version: 1 });
  expect(rpc()).toHaveBeenLastCalledWith('add_fridge_item', { p_request_id: 'request-2', p_household_id: 'home', p_title: '두부', p_place: 'FREEZER',
    p_use_by: null, p_shopping_item_id: 's1' });

  rpc().mockResolvedValueOnce(answer({ ...receipt, version: 3 }));
  expect((await updateFridgeItem({ householdId: 'home', itemId: 'f3', version: 2, title: '두부', place: 'FREEZER', useBy: soon }, 'request-3'))?.version).toBe(3);
  expect(rpc()).toHaveBeenLastCalledWith('update_fridge_item', { p_request_id: 'request-3', p_household_id: 'home', p_item_id: 'f3', p_expected_version: 2,
    p_title: '두부', p_place: 'FREEZER', p_use_by: soon });

  for (const [listed, said] of [['ADDED', 'ADDED'], ['ALREADY', 'ALREADY'], [null, null], ['OTHER', null]]) {
    rpc().mockResolvedValueOnce(answer({ household_id: 'home', id: 'f3', finished: true, shopping: listed }));
    expect(await finishFridgeItem({ householdId: 'home', itemId: 'f3', buyAgain: true }, 'request-4')).toBe(said);
  }
  expect(rpc()).toHaveBeenLastCalledWith('finish_fridge_item', { p_request_id: 'request-4', p_household_id: 'home', p_item_id: 'f3', p_buy_again: true });

  const refused = { code: 'PT409', message: 'FRIDGE_FULL' };
  rpc().mockResolvedValue(answer(null, refused));
  const food = { householdId: 'home', title: '두부', place: 'FRIDGE' as const, useBy: null };
  await expect(getFridge('home')).rejects.toBe(refused);
  await expect(addFridgeItem(food, 'r')).rejects.toBe(refused);
  await expect(updateFridgeItem({ ...food, itemId: 'f3', version: 1 }, 'r')).rejects.toBe(refused);
  await expect(finishFridgeItem({ householdId: 'home', itemId: 'f3', buyAgain: false }, 'r')).rejects.toBe(refused);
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

test('a row says where it is and until when; from three days before it is marked', () => {
  const today = '2027-01-04';
  const until = (use_by: string | null, days_left: number | null) => untilText({ use_by, days_left }, today);
  expect(until('2027-01-04', 0)).toBe('오늘까지');
  expect(until('2027-01-05', 1)).toBe('내일까지 · D-1');
  expect(until('2027-01-07', 3)).toBe('1월 7일 (목)까지 · D-3');
  expect(until('2028-01-05', 366)).toBe('2028년 1월 5일 (수)까지 · D-366');
  expect(until('2027-01-02', -2)).toBe('2일 지남');
  expect(until('2027-01-03', -1)).toBe('1일 지남');
  expect(until(null, null)).toBe('');
  expect(fridgeDetail(milk, today)).toBe('냉장 · 1월 7일 (목)까지 · D-3');
  expect(fridgeDetail(rice, today)).toBe('실온');
  expect(fridgeDetail({ ...rice, place: 'FREEZER' }, today)).toBe('냉동');
  expect([-1, 0, 3, 4, null].map((days_left) => isUrgent({ days_left }))).toEqual([true, true, true, false, false]);
  expect(foodDays('2027-01-31').map((preset) => preset.day)).toEqual(['2027-02-01', '2027-02-03', '2027-02-07', '2027-02-28']);
});

test('a form needs a name of one line; its date is a real one or none', () => {
  expect(emptyDraft()).toEqual({ title: '', place: 'FRIDGE', useBy: '' });
  expect([draftOf(milk), draftOf(rice)]).toEqual([{ title: '우유', place: 'FRIDGE', useBy: '2027-01-07' }, { title: '쌀', place: 'PANTRY', useBy: '' }]);
  const check = (title: string, useBy = '') => checkFridgeDraft({ title, place: 'FREEZER', useBy });
  expect(check(' 두부 ')).toEqual({ food: { title: '두부', place: 'FREEZER', useBy: null } });
  expect(check('두부', ' 2027-01-07 ')).toEqual({ food: { title: '두부', place: 'FREEZER', useBy: '2027-01-07' } });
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
