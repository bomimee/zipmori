import { supabase } from '@/lib/supabase';
import {
  addShoppingItems, addStaple, getStaples, offeredStaples, parseAdded, parseStaples, partedNotice, removeStaple, splitShoppingItem, splitStaples, stapleErrorMessage,
  withoutStaple, withStaple, writtenNotice, type AddedItem, type Staple,
} from '../staples';
import type { BoughtItem, ShoppingItem } from '../shopping';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const rpc = () => jest.mocked(supabase!.rpc);
const answer = (data: unknown, error: unknown = null) => ({ data, error }) as never;
const milk: Staple = { id: 't1', title: '우유' };
const tissue: Staple = { id: 't2', title: '휴지' };
const cheese: Staple = { id: 't3', title: 'Cheese' };
const item = (title: string): ShoppingItem => ({ id: `s-${title}`, title, created_by: null });
const bought = (title: string, consumableId: string | null = null): BoughtItem => ({ id: `b-${title}`, title, consumable_id: consumableId, bought_by: null, bought_at: '2027-01-03T09:00:00+00:00' });
beforeEach(() => { jest.resetAllMocks(); });

test('the names are read by household, and each command carries its request and what it is about', async () => {
  rpc().mockResolvedValueOnce(answer({ items: [milk, { ...tissue, extra: 1 }, { id: 't9' }, { title: '이름만' }, null] }));
  expect(await getStaples('home')).toEqual([milk, tissue]);
  expect(rpc()).toHaveBeenLastCalledWith('get_shopping_staples', { p_household_id: 'home' });

  rpc().mockResolvedValueOnce(answer({ household_id: 'home', id: 't1', title: '우유' }));
  expect(await addStaple({ householdId: 'home', title: '우유' }, 'request-1')).toEqual(milk);
  expect(rpc()).toHaveBeenLastCalledWith('add_shopping_staple', { p_request_id: 'request-1', p_household_id: 'home', p_title: '우유' });

  rpc().mockResolvedValueOnce(answer({ household_id: 'home', id: 't1', removed: true }));
  expect(await removeStaple({ householdId: 'home', stapleId: 't1' }, 'request-2')).toBeUndefined();
  expect(rpc()).toHaveBeenLastCalledWith('remove_shopping_staple', { p_request_id: 'request-2', p_household_id: 'home', p_staple_id: 't1' });

  const written = [{ id: 's1', title: '우유', outcome: 'ADDED' }, { id: 's2', title: '휴지', outcome: 'LISTED' }];
  rpc().mockResolvedValueOnce(answer({ household_id: 'home', items: written }));
  expect(await addShoppingItems({ householdId: 'home', titles: ['우유', '휴지'] }, 'request-3')).toEqual(written);
  expect(rpc()).toHaveBeenLastCalledWith('add_shopping_items', { p_request_id: 'request-3', p_household_id: 'home', p_titles: ['우유', '휴지'] });
  expect(rpc()).toHaveBeenCalledTimes(4);
});

test('a server that does not keep them yet has none to offer; any other refusal is thrown as given', async () => {
  rpc().mockResolvedValueOnce(answer(null, { code: 'PGRST202', message: 'Could not find the function' }));
  expect(await getStaples('home')).toBeNull();
  const refused = { code: 'PT409', message: 'STAPLES_FULL' };
  for (const call of [() => getStaples('home'), () => addStaple({ householdId: 'home', title: '가' }, 'r'), () => removeStaple({ householdId: 'home', stapleId: 't1' }, 'r'),
    () => addShoppingItems({ householdId: 'home', titles: ['가'] }, 'r')]) {
    rpc().mockResolvedValueOnce(answer(null, refused));
    await expect(call()).rejects.toBe(refused);
  }
});

test('an answer that is not a list of names gives none', () => {
  for (const value of [null, undefined, 'x', {}, { items: null }, { items: 'x' }]) {
    expect(parseStaples(value)).toEqual([]);
    expect(parseAdded(value)).toEqual([]);
  }
  // Anything but "it was there already" is a line written down.
  expect(parseAdded({ items: [{ id: 's1', title: '우유', outcome: 'NEW' }] })).toEqual([{ id: 's1', title: '우유', outcome: 'ADDED' }]);
});

test('a name that waits on the list is not one to choose, whatever its capitals and blanks', () => {
  expect(splitStaples([milk, tissue, cheese], { items: [item('cheese '), item('우유식빵'), item('휴지')] })).toEqual({ toPick: [milk], listed: [tissue, cheese] });
  expect(splitStaples([milk], { items: [] })).toEqual({ toPick: [milk], listed: [] });
});

test('what was on the list lately is offered to be kept: written lines only, each once, a dozen at most', () => {
  const list = { items: [item('두부'), item('CHEESE'), item('휴지')], bought: [bought('두부'), bought('정수기 필터', 'c1'), bought('쌀')] };
  expect(offeredStaples([tissue], list)).toEqual(['두부', 'CHEESE', '쌀']);
  expect(offeredStaples([tissue, cheese], list)).toEqual(['두부', '쌀']);
  expect(offeredStaples([], { items: [], bought: [] })).toEqual([]);
  const many = Array.from({ length: 15 }, (_, index) => item(`물건 ${index}`));
  expect(offeredStaples([], { items: many, bought: [] })).toEqual(many.slice(0, 12).map(({ title }) => title));
});

test('keeping a name and taking it off show at once, and once', () => {
  expect(withStaple([milk], tissue)).toEqual([milk, tissue]);
  const same = [milk, tissue];
  expect(withStaple(same, tissue)).toBe(same);
  expect(withoutStaple(same, 't1')).toEqual([tissue]);
});

test('what was written is said by its names, long ones cut short, with how many were there already', () => {
  const written = (added: string[], listed = 0): AddedItem[] => [...added.map((title, index): AddedItem => ({ id: `a${index}`, title, outcome: 'ADDED' })),
    ...Array.from({ length: listed }, (_, index): AddedItem => ({ id: `l${index}`, title: `있던 것 ${index}`, outcome: 'LISTED' }))];
  expect(writtenNotice(written(['아주 긴 이름의 저지방 우유 두 팩']))).toBe('살 것에 적었어요: 아주 긴 이름의 저지방 우유 두 팩');
  expect(writtenNotice(written(['우유', '휴지']))).toBe('살 것에 2개를 적었어요: 우유, 휴지');
  expect(writtenNotice(written(['우유', '아주 긴 이름의 두루마리 휴지', '쌀', '두부']))).toBe('살 것에 4개를 적었어요: 우유, 아주 긴 이름의 두… 외 2개');
  expect(writtenNotice(written(['우유'], 2))).toBe('살 것에 적었어요: 우유. 이미 있던 2개는 그대로예요.');
  expect(writtenNotice(written([], 2))).toBe('모두 이미 살 것에 있어요.');
});

test('S24-T a line is parted by writing its names first and taking it off after, as one request', async () => {
  const input = { householdId: 'home', itemId: 's1', titles: ['우유', '치즈'] };
  const items = [{ id: 's8', title: '우유', outcome: 'ADDED' }, { id: 's9', title: '치즈', outcome: 'LISTED' }];
  const written = answer({ household_id: 'home', items });
  rpc().mockResolvedValueOnce(written).mockResolvedValueOnce(answer({ household_id: 'home', id: 's1', removed: true }));
  await expect(splitShoppingItem(input, 'request-1')).resolves.toEqual({ parted: true, items });
  const calls = [
    ['add_shopping_items', { p_request_id: 'request-1', p_household_id: 'home', p_titles: ['우유', '치즈'] }],
    ['remove_shopping_item', { p_request_id: 'request-1', p_household_id: 'home', p_item_id: 's1' }],
  ];
  expect(rpc().mock.calls).toEqual(calls);

  // Cut off between the two: sent again it is the same, so the server writes nothing twice.
  rpc().mockReset().mockResolvedValueOnce(written).mockResolvedValueOnce(answer(null, new TypeError('Network request failed')));
  await expect(splitShoppingItem(input, 'request-1')).rejects.toThrow('Network');
  expect(rpc().mock.calls).toEqual(calls);

  // Bought or taken off by someone else meanwhile: that stays as they have it.
  for (const refused of [{ code: 'PT409', message: 'ALREADY_BOUGHT' }, { code: 'PT404', message: 'NOT_FOUND' }]) {
    rpc().mockReset().mockResolvedValueOnce(written).mockResolvedValueOnce(answer(null, refused));
    await expect(splitShoppingItem(input, 'request-1')).resolves.toEqual({ parted: false, items });
  }
  // No room for the names: the line stays.
  const full = { code: 'PT409', message: 'LIST_FULL' };
  rpc().mockReset().mockResolvedValueOnce(answer(null, full));
  await expect(splitShoppingItem(input, 'request-1')).rejects.toBe(full);
  expect(rpc()).toHaveBeenCalledTimes(1);
});

test('S24-T what parting did is said by the names, and that someone was first', () => {
  const items: AddedItem[] = [{ id: 'a', title: '우유', outcome: 'ADDED' }, { id: 'b', title: '치즈', outcome: 'ADDED' }, { id: 'c', title: '간장', outcome: 'ADDED' }];
  const listed = items.map((line): AddedItem => ({ ...line, outcome: 'LISTED' }));
  expect(partedNotice('우유 치즈 간장', { parted: true, items })).toBe('3개로 나눴어요: 우유, 치즈 외 1개');
  expect(partedNotice('우유 치즈 간장', { parted: true, items: [listed[0], items[1], items[2]] })).toBe('3개로 나눴어요: 우유, 치즈 외 1개. 이미 있던 1개는 그대로예요.');
  expect(partedNotice('우유 치즈 간장', { parted: false, items }))
    .toBe('원래 줄은 그사이 다른 가족이 샀거나 지웠으니 목록을 확인해 주세요: 우유 치즈 간장. 살 것에 3개를 적었어요: 우유, 치즈 외 1개');
  // Both parted it.
  expect(partedNotice('우유 치즈 간장', { parted: false, items: listed }))
    .toBe('원래 줄은 그사이 다른 가족이 샀거나 지웠으니 목록을 확인해 주세요: 우유 치즈 간장. 모두 이미 살 것에 있어요.');
});

test('a refusal is put into words', () => {
  expect(stapleErrorMessage({ code: 'PT409', message: 'ALREADY_SAVED' })).toBe('이미 자주 사는 것에 있어요.');
  expect(stapleErrorMessage({ code: 'PT409', message: 'STAPLES_FULL' })).toBe('자주 사는 것은 100개까지 둘 수 있어요. 안 쓰는 것을 지운 뒤에 다시 시도해 주세요.');
  // The shopping list's own words for the rest.
  expect(stapleErrorMessage({ code: 'PT404', message: 'NOT_FOUND' })).toBe('목록에 없는 항목이에요. 이미 지워졌어요.');
  expect(stapleErrorMessage(new TypeError('Network request failed'))).toBe('네트워크를 확인하고 다시 시도해 주세요.');
});
