import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import {
  addShoppingItem, boughtDetail, boughtListLimit, buyConsumableSupply, buyShoppingItem, checkShoppingTitle, createShoppingRequestId,
  getShoppingList, isStaleShoppingError, itemDetail, parseShoppingList, parseShoppingReceipt, removeShoppingItem, returnShoppingItem,
  shoppingErrorMessage, shoppingListLimit, shoppingRowDetail, shoppingTitleLimit, supplyDetail, supplyLink, supplySearchWords, waitingCount,
  withAdded, withBought, withRemoved, withReturned, withStored, type BoughtItem, type ShoppingItem, type ShoppingList, type ShoppingSupply,
} from '../shopping';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const rpc = () => jest.mocked(supabase!.rpc);
const answer = (data: unknown, error: unknown = null) => ({ data, error }) as never;
const names = new Map([['dad-account', '아빠'], ['mom-account', '엄마']]);
// As the server sends them; the app keeps less (no replacement date, no moment a line was written).
const filter = {
  consumable_id: 'c1', round: 2, title: '정수기 필터', item_name: '거실 정수기', next_replace_on: '2027-01-07', days_left: 3, status: 'DUE_SOON',
  model_number: 'F-123', purchase_url: 'https://shop.example/filter',
};
const brush = {
  consumable_id: 'c2', round: 1, title: '칫솔', item_name: '욕실', next_replace_on: '2027-01-02', days_left: -2, status: 'OVERDUE',
  model_number: null, purchase_url: null,
};
const milk = { id: 's1', title: '우유', created_by: 'dad-account', created_at: '2027-01-03T01:00:00+00:00' };
const eggs = { id: 's2', title: '달걀', created_by: null, created_at: '2027-01-03T02:00:00+00:00' };
const rice = { id: 's3', title: '쌀', consumable_id: null, bought_by: 'mom-account', bought_at: '2027-01-03T09:00:00+00:00' };
const bulb = { id: 's4', title: '전구', consumable_id: 'c9', bought_by: null, bought_at: '2027-01-02T09:00:00+00:00' };
const kept = {
  filter: { consumable_id: 'c1', round: 2, title: '정수기 필터', item_name: '거실 정수기', days_left: 3, status: 'DUE_SOON', model_number: 'F-123', purchase_url: 'https://shop.example/filter' },
  brush: { consumable_id: 'c2', round: 1, title: '칫솔', item_name: '욕실', days_left: -2, status: 'OVERDUE', model_number: null, purchase_url: null },
  milk: { id: 's1', title: '우유', created_by: 'dad-account' },
  eggs: { id: 's2', title: '달걀', created_by: null },
} satisfies Record<string, ShoppingSupply | ShoppingItem>;
const full = (): ShoppingList => ({
  supplies: [{ ...kept.filter }, { ...kept.brush }], items: [{ ...kept.milk }, { ...kept.eggs }], bought: [{ ...rice }, { ...bulb }],
});
beforeEach(() => { jest.resetAllMocks(); });

test('the list is asked for by household, and each command carries its request and what it is about', async () => {
  rpc().mockResolvedValueOnce(answer({ supplies: [filter, brush], items: [milk, eggs], bought: [rice, bulb] }));
  expect(await getShoppingList('home')).toEqual(full());
  expect(rpc()).toHaveBeenLastCalledWith('get_shopping_list', { p_household_id: 'home' });
  // What the server answers is read as a list, not handed on as it came.
  rpc().mockResolvedValueOnce(answer({ items: [{ ...milk, id: '' }, eggs] }));
  expect(await getShoppingList('home')).toEqual({ supplies: [], items: [kept.eggs], bought: [] });
  rpc().mockResolvedValueOnce(answer(null));
  expect(await getShoppingList('home')).toEqual({ supplies: [], items: [], bought: [] });

  rpc().mockResolvedValueOnce(answer({ household_id: 'home', id: 's9', title: '건전지', consumable_id: null, bought: false }));
  expect(await addShoppingItem({ householdId: 'home', title: '건전지' }, 'request-1')).toEqual({ id: 's9' });
  expect(rpc()).toHaveBeenLastCalledWith('add_shopping_item', { p_request_id: 'request-1', p_household_id: 'home', p_title: '건전지' });

  rpc().mockResolvedValueOnce(answer({ household_id: 'home', id: 's1', title: '우유', consumable_id: null, bought: true }));
  expect(await buyShoppingItem({ householdId: 'home', itemId: 's1' }, 'request-2')).toBeUndefined();
  expect(rpc()).toHaveBeenLastCalledWith('buy_shopping_item', { p_request_id: 'request-2', p_household_id: 'home', p_item_id: 's1' });

  // The round sent is the one shown, not a first one; the answer's id is the mark that can be put back.
  rpc().mockResolvedValueOnce(answer({ household_id: 'home', id: 's7', title: null, consumable_id: 'c1', bought: true }));
  expect(await buyConsumableSupply({ householdId: 'home', consumableId: 'c1', round: 2 }, 'request-3')).toEqual({ id: 's7' });
  expect(rpc()).toHaveBeenLastCalledWith('buy_consumable_supply', {
    p_request_id: 'request-3', p_household_id: 'home', p_consumable_id: 'c1', p_round: 2,
  });

  rpc().mockResolvedValueOnce(answer({ household_id: 'home', id: 's3', title: '쌀', consumable_id: null, bought: false }));
  expect(await returnShoppingItem({ householdId: 'home', itemId: 's3' }, 'request-4')).toBeUndefined();
  expect(rpc()).toHaveBeenLastCalledWith('return_shopping_item', { p_request_id: 'request-4', p_household_id: 'home', p_item_id: 's3' });

  rpc().mockResolvedValueOnce(answer({ household_id: 'home', id: 's2', removed: true }));
  expect(await removeShoppingItem({ householdId: 'home', itemId: 's2' }, 'request-5')).toBeUndefined();
  expect(rpc()).toHaveBeenLastCalledWith('remove_shopping_item', { p_request_id: 'request-5', p_household_id: 'home', p_item_id: 's2' });
  expect(rpc()).toHaveBeenCalledTimes(8);

  // A refusal is thrown as the server gave it, for the screen to put into words.
  const refused = { code: 'PT409', message: 'ALREADY_BOUGHT' };
  for (const call of [() => getShoppingList('home'), () => addShoppingItem({ householdId: 'home', title: '가' }, 'r'),
    () => buyShoppingItem({ householdId: 'home', itemId: 's1' }, 'r'),
    () => buyConsumableSupply({ householdId: 'home', consumableId: 'c1', round: 1 }, 'r'),
    () => returnShoppingItem({ householdId: 'home', itemId: 's1' }, 'r'),
    () => removeShoppingItem({ householdId: 'home', itemId: 's1' }, 'r')]) {
    rpc().mockResolvedValueOnce(answer(null, refused));
    await expect(call()).rejects.toBe(refused);
  }
  jest.mocked(randomUUID).mockReturnValueOnce('11111111-1111-4111-8111-111111111111');
  expect(createShoppingRequestId()).toBe('11111111-1111-4111-8111-111111111111');
});

test('the list is read as the app uses it: a row the screen could not show or act on is left out', () => {
  expect(parseShoppingList({ supplies: [filter, brush], items: [milk, eggs], bought: [rice, bulb] })).toEqual(full());
  for (const nothing of [null, undefined, 'list', 7, [], {}, { supplies: 'x', items: 3, bought: null }]) {
    expect(parseShoppingList(nothing)).toEqual({ supplies: [], items: [], bought: [] });
  }
  // A part needs its id, name, round, days and a due status; what it is for, its size and its link may be missing.
  const supplies = (rows: unknown[]) => parseShoppingList({ supplies: rows }).supplies;
  expect(supplies([{ ...filter, consumable_id: '' }, { ...filter, consumable_id: 7 }, { ...filter, title: '' }, { ...filter, title: null },
    { ...filter, round: 0 }, { ...filter, round: -1 }, { ...filter, round: '2' }, { ...filter, round: Number.NaN }, { ...filter, round: undefined },
    { ...filter, days_left: '3' }, { ...filter, days_left: null }, { ...filter, days_left: Number.POSITIVE_INFINITY },
    { ...filter, status: 'NORMAL' }, { ...filter, status: 'due_soon' }, { ...filter, status: undefined }, null, 'row', 3])).toEqual([]);
  expect(supplies([{ consumable_id: 'c5', round: 1, title: '필터', days_left: 0, status: 'DUE_SOON' }])).toEqual([
    { consumable_id: 'c5', round: 1, title: '필터', item_name: '', days_left: 0, status: 'DUE_SOON', model_number: null, purchase_url: null },
  ]);
  expect(supplies([{ ...filter, model_number: '', purchase_url: '', item_name: 5 }])).toEqual([
    { ...kept.filter, item_name: '', model_number: null, purchase_url: null },
  ]);
  // Whole days and rounds, whatever the server sends; the days may be past.
  expect(supplies([{ ...filter, round: 2.9, days_left: 2.9 }, { ...brush, days_left: -2.9 }]).map((row) => [row.round, row.days_left]))
    .toEqual([[2, 2], [1, -2]]);
  expect(supplies([{ ...brush, round: 0.5 }])).toEqual([]);
  // The order is the server's.
  expect(supplies([brush, filter]).map((row) => row.consumable_id)).toEqual(['c2', 'c1']);

  // A written line needs its id and name; its writer is known only while they are in the household.
  const items = (rows: unknown[]) => parseShoppingList({ items: rows }).items;
  expect(items([{ ...milk, id: '' }, { ...milk, id: 1 }, { ...milk, title: '' }, { ...milk, title: undefined }, null, 'row'])).toEqual([]);
  expect(items([{ id: 's1', title: '우유' }, { ...milk, id: 's5', created_by: '' }, { ...milk, id: 's6', created_by: 9 }, eggs, milk])).toEqual([
    { id: 's1', title: '우유', created_by: null }, { id: 's5', title: '우유', created_by: null }, { id: 's6', title: '우유', created_by: null },
    kept.eggs, kept.milk,
  ]);

  // A bought line also needs the moment it was bought, which the screen turns into a day.
  const bought = (rows: unknown[]) => parseShoppingList({ bought: rows }).bought;
  expect(bought([{ ...rice, id: '' }, { ...rice, title: '' }, { ...rice, bought_at: '' }, { ...rice, bought_at: 'soon' }, { ...rice, bought_at: 5 },
    { ...rice, bought_at: undefined }, null])).toEqual([]);
  expect(bought([{ id: 's3', title: '쌀', bought_at: '2027-01-03T09:00:00+00:00' }, { ...bulb, consumable_id: '', bought_by: '' }, bulb, rice])).toEqual([
    { id: 's3', title: '쌀', consumable_id: null, bought_by: null, bought_at: '2027-01-03T09:00:00+00:00' },
    { ...bulb, consumable_id: null }, bulb, rice,
  ]);

  // S24-B: whether it was put in the fridge is known only when the server says so; a part's mark never says.
  expect(bought([{ ...rice, stored: false }, { ...rice, stored: true }, { ...bulb, stored: null }, { ...rice, stored: 'yes' }, rice]).map((line) => line.stored))
    .toEqual([false, true, undefined, undefined, undefined]);

  // A command's answer: the stored line's id, or none.
  expect(parseShoppingReceipt({ household_id: 'home', id: 's7', title: null, consumable_id: 'c1', bought: true })).toEqual({ id: 's7' });
  for (const nothing of [null, undefined, 's7', {}, { id: 7 }, { id: null }]) expect(parseShoppingReceipt(nothing)).toEqual({ id: '' });
});

test('what a command did shows on the list at once: written down, bought, put back, taken off', () => {
  const list = full();
  const before = JSON.stringify(list);
  const nuts: ShoppingItem = { id: 's9', title: '호두', created_by: 'me-account' };

  // Written down: at the end. Already there (the list was read meanwhile): the list as it is.
  expect(withAdded(list, nuts)).toEqual({ ...full(), items: [kept.milk, kept.eggs, nuts] });
  expect(withAdded(list, { ...nuts, id: 's1' })).toBe(list);
  expect(withAdded(withAdded(list, nuts), nuts).items).toEqual([kept.milk, kept.eggs, nuts]);

  // A written line bought: it no longer waits and heads what was bought; the parts stay.
  const milkBought: BoughtItem = { id: 's1', title: '우유', consumable_id: null, bought_by: 'me-account', bought_at: '2027-01-04T01:00:00.000Z' };
  expect(withBought(list, milkBought)).toEqual({ supplies: full().supplies, items: [kept.eggs], bought: [milkBought, rice, bulb] });
  // A part bought: that consumable no longer asks; the other one and the written lines stay.
  const filterBought: BoughtItem = { id: 's7', title: '정수기 필터', consumable_id: 'c1', bought_by: 'me-account', bought_at: '2027-01-04T01:00:00.000Z' };
  expect(withBought(list, filterBought)).toEqual({ supplies: [kept.brush], items: full().items, bought: [filterBought, rice, bulb] });
  // Already listed as bought (the list was read meanwhile): once, at the head.
  expect(withBought(list, { ...bulb, bought_by: 'me-account' }).bought).toEqual([{ ...bulb, bought_by: 'me-account' }, rice]);
  expect(withBought(withBought(list, milkBought), milkBought)).toEqual(withBought(list, milkBought));

  // Put back: a written line waits again at the end, its writer not known yet; a part only leaves what was bought.
  expect(withReturned(list, 's3')).toEqual({ ...full(), items: [kept.milk, kept.eggs, { id: 's3', title: '쌀', created_by: null }], bought: [bulb] });
  expect(withReturned(list, 's4')).toEqual({ ...full(), bought: [rice] });
  expect(withReturned(list, 's9')).toBe(list);
  // Waiting already (the list was read meanwhile): not twice.
  const both = { ...full(), items: [...full().items, { id: 's3', title: '쌀', created_by: 'mom-account' }] };
  expect(withReturned(both, 's3')).toEqual({ ...both, bought: [bulb] });
  expect(withReturned(withReturned(list, 's3'), 's3')).toEqual(withReturned(list, 's3'));

  // Taken off: only a line that waits; what was bought under that id is not touched.
  expect(withRemoved(list, 's1')).toEqual({ ...full(), items: [kept.eggs] });
  expect(withRemoved(list, 's3')).toBe(list);
  expect(withRemoved(list, 'c1')).toBe(list);

  // Put in the fridge (S24-B): that line alone is marked, and it stays where it is.
  const food: ShoppingList = { ...full(), bought: [{ ...rice, stored: false }, { ...bulb }] };
  expect(withStored(food, 's3')).toEqual({ ...food, bought: [{ ...rice, stored: true }, bulb] });
  expect(withStored(food, 's9')).toEqual(food);

  // None of them changes the list it is given.
  expect(JSON.stringify(list)).toBe(before);
  expect(waitingCount(list)).toBe(4);
  expect(waitingCount({ supplies: [kept.filter], items: [] })).toBe(1);
  expect(waitingCount({ supplies: [], items: [kept.milk, kept.eggs] })).toBe(2);
  expect(waitingCount({ supplies: [], items: [] })).toBe(0);
});

test('each row says what matters for buying: what a part is for and how soon, who wrote a line, who bought it and when', () => {
  expect(supplyDetail(kept.filter)).toBe('거실 정수기 · 교체 임박 · D-3 · 규격 F-123');
  expect(supplyDetail(kept.brush)).toBe('욕실 · 교체 지남 · D+2');
  expect(supplyDetail({ item_name: '', status: 'DUE_SOON', days_left: 0, model_number: null })).toBe('교체 임박 · D-day');

  expect(itemDetail(kept.milk, 'me-account', names)).toBe('적은 사람: 아빠');
  expect(itemDetail(kept.milk, 'dad-account', names)).toBe('적은 사람: 나');
  expect(itemDetail({ created_by: 'kid-account-1234' }, 'me-account', names)).toBe('적은 사람: 구성원 kid-acco');
  expect(itemDetail(kept.eggs, 'me-account', names)).toBe('');

  // The household's day, not the phone's: 15:00 UTC is already the next day in Seoul.
  expect(boughtDetail({ bought_by: 'mom-account', bought_at: '2027-01-03T15:00:00Z' }, 'me-account', '2027-01-04', names)).toBe('산 사람: 엄마 · 오늘');
  expect(boughtDetail({ bought_by: 'mom-account', bought_at: '2027-01-03T14:59:59Z' }, 'me-account', '2027-01-04', names)).toBe('산 사람: 엄마 · 어제');
  expect(boughtDetail({ bought_by: 'me-account', bought_at: '2026-12-29T03:00:00Z' }, 'me-account', '2027-01-04', names)).toBe('산 사람: 나 · 2026년 12월 29일 (화)');
  expect(boughtDetail({ bought_by: null, bought_at: '2027-01-03T03:00:00Z' }, 'me-account', '2027-01-04', names)).toBe('어제');
  expect(boughtDetail({ bought_by: null, bought_at: '2027-01-03T03:00:00Z', stored: true }, 'me-account', '2027-01-04', names)).toBe('어제 · 냉장고에 넣음');
  expect(boughtDetail({ bought_by: null, bought_at: '2027-01-03T03:00:00Z', stored: false }, 'me-account', '2027-01-04', names)).toBe('어제');
  const today = householdToday();
  expect(boughtDetail({ bought_by: 'dad-account', bought_at: new Date().toISOString() }, undefined, today)).toBe('산 사람: 구성원 dad-acco · 오늘');
  expect(formatDay(addDays(today, -1), today)).toBe('어제');

  // S22-K's search words: the name with its size or model, once.
  expect(supplySearchWords(kept.filter)).toBe('정수기 필터 F-123');
  expect(supplySearchWords({ title: '정수기 필터 F-123', model_number: 'f-123' })).toBe('정수기 필터 F-123');
  expect(supplySearchWords(kept.brush)).toBe('칫솔');

  // The saved link is offered from the list only as an https address, without the blanks around it.
  expect(supplyLink(kept.filter)).toBe('https://shop.example/filter');
  expect(supplyLink({ purchase_url: '  HTTPS://Shop.example/a b ' })).toBe('HTTPS://Shop.example/a b');
  for (const url of ['http://shop.example/filter', 'ftp://shop.example', 'shop.example', 'nothttps://shop.example', ' ', '', null]) {
    expect(supplyLink({ purchase_url: url })).toBeNull();
  }
});

test('the home row counts what waits and names the first two, long names cut short', () => {
  expect(shoppingRowDetail({ supplies: [], items: [] })).toBe('살 것이 없어요. 필요한 것을 적어 두세요');
  expect(shoppingRowDetail({ supplies: [], items: [kept.milk] })).toBe('살 것 1개 · 우유');
  expect(shoppingRowDetail({ supplies: [kept.filter], items: [] })).toBe('살 것 1개 · 정수기 필터');
  // The parts come first, as on the list.
  expect(shoppingRowDetail({ supplies: [kept.brush], items: [kept.milk] })).toBe('살 것 2개 · 칫솔, 우유');
  expect(shoppingRowDetail({ supplies: [kept.filter, kept.brush], items: [kept.milk] })).toBe('살 것 3개 · 정수기 필터, 칫솔 외 1개');
  expect(shoppingRowDetail(full())).toBe('살 것 4개 · 정수기 필터, 칫솔 외 2개');
  // Ten letters are kept whole, an eleventh is cut; a picture counts as one letter.
  const line = (title: string): ShoppingItem => ({ id: title, title, created_by: null });
  expect(shoppingRowDetail({ supplies: [], items: [line('가나다라마바사아자차'), line('가나다라마바사아자차카')] }))
    .toBe('살 것 2개 · 가나다라마바사아자차, 가나다라마바사아자차…');
  expect(shoppingRowDetail({ supplies: [], items: [line(`${'🥛'.repeat(10)}`), line(`${'🥛'.repeat(11)}`)] }))
    .toBe(`살 것 2개 · ${'🥛'.repeat(10)}, ${'🥛'.repeat(10)}…`);
});

test('a line to buy is one line of 1 to 60 letters, kept without the blanks around it', () => {
  expect(shoppingTitleLimit).toBe(60);
  expect(shoppingListLimit).toBe(100);
  expect(boughtListLimit).toBe(30);
  expect(checkShoppingTitle('  우유 2팩 \n')).toEqual({ title: '우유 2팩' });
  expect(checkShoppingTitle('가')).toEqual({ title: '가' });
  for (const blank of ['', ' ', '\n\t ', '\u3000']) expect(checkShoppingTitle(blank)).toEqual({ error: '살 것을 적어 주세요.' });
  // Inside the line: a break, a tab, the first and last control characters of both ranges.
  for (const broken of ['우유\n달걀', '우유\t달걀', '우유\u0000', '우유\u001f달걀', '우유\u007f달걀', '우유\u0085달걀', '우유\u009f달걀']) {
    expect(checkShoppingTitle(broken)).toEqual({ error: '살 것은 한 줄로 적어 주세요.' });
  }
  // The letters next to those ranges are ordinary ones.
  for (const fine of ['우유 달걀', '우유~달걀', '우유\u00a0달걀']) expect(checkShoppingTitle(fine)).toEqual({ title: fine });
  expect(checkShoppingTitle('가'.repeat(60))).toEqual({ title: '가'.repeat(60) });
  expect(checkShoppingTitle(` ${'가'.repeat(60)} `)).toEqual({ title: '가'.repeat(60) });
  expect(checkShoppingTitle('가'.repeat(61))).toEqual({ error: '살 것은 60자까지 적을 수 있어요.' });
  // Letters as the server counts them: a picture is one, though it takes two places in a string.
  expect(checkShoppingTitle('🥛'.repeat(60))).toEqual({ title: '🥛'.repeat(60) });
  expect(checkShoppingTitle('🥛'.repeat(61))).toEqual({ error: '살 것은 60자까지 적을 수 있어요.' });
  // A broken line is said before its length.
  expect(checkShoppingTitle(`${'가'.repeat(61)}\n가`)).toEqual({ error: '살 것은 한 줄로 적어 주세요.' });
});

test('a refusal is put into words, and the ones after which the list is read again are told apart', () => {
  const failed = '장보기 목록을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
  const messages: [unknown, string, boolean][] = [
    [{ code: 'PT409', message: 'ALREADY_LISTED' }, '이미 살 것에 있어요.', true],
    [{ code: 'PT409', message: 'LIST_FULL' }, '살 것은 100개까지 둘 수 있어요. 산 것을 표시하거나 지운 뒤에 다시 시도해 주세요.', true],
    [{ code: 'PT409', message: 'ALREADY_BOUGHT' }, '다른 가족이 먼저 샀다고 표시했어요. 목록을 새로 확인해 주세요.', true],
    [{ code: 'PT409', message: 'NOT_BOUGHT' }, '이미 살 것으로 돌아가 있어요. 목록을 새로 확인해 주세요.', true],
    [{ code: 'PT409', message: 'ROUND_CHANGED' }, '그사이 소모품을 교체했어요. 목록을 새로 확인해 주세요.', true],
    [{ code: 'PT404', message: 'NOT_FOUND' }, '목록에 없는 항목이에요. 이미 지워졌어요.', true],
    // A request id met again with another command's content: the next press is a new request.
    [{ code: 'PT409', message: 'CONFLICT' }, failed, true],
    [{ code: '22023', message: 'VALIDATION_ERROR' }, '살 것 이름을 확인해 주세요.', false],
    [{ code: '42501', message: 'FORBIDDEN' }, '이 가족 공간의 장보기 목록을 볼 권한이 없어요. 가족 정보를 새로 확인해 주세요.', false],
    [{ code: '42501', message: 'NOT_MEMBER' }, '이 가족 공간의 장보기 목록을 볼 권한이 없어요. 가족 정보를 새로 확인해 주세요.', false],
    [{ code: 'XX000', message: 'boom' }, failed, false],
    // The names alone are not the refusal: the code says it is one.
    [{ code: 'XX000', message: 'PT409' }, failed, false],
    [new Error('boom'), failed, false],
    [null, failed, false],
    // Shared by every feature: the session, a server without the feature yet, the network, a missing server setting.
    [{ code: '28000', message: 'UNAUTHENTICATED' }, '로그인이 만료됐어요. 다시 로그인해 주세요.', false],
    [{ code: 'PGRST202', message: 'Could not find the function' }, '서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.', false],
    [new TypeError('Network request failed'), '네트워크를 확인하고 다시 시도해 주세요.', false],
    [new Error('Supabase is not configured'), '가족 공간 서버 설정이 아직 준비되지 않았어요.', false],
  ];
  for (const [error, message, stale] of messages) {
    expect(shoppingErrorMessage(error)).toBe(message);
    expect(isStaleShoppingError(error)).toBe(stale);
  }
});
