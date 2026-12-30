import { supabase } from '@/lib/supabase';
import {
  compareText, daysText, getWaste, groupWaste, monthName, parseWaste, removeWaste, reviewMonth, timesThrown, wasteErrorMessage, wasteHint, type Waste,
} from '../waste';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const rpc = () => jest.mocked(supabase!.rpc);
const answer = (data: unknown, error: unknown = null) => ({ data, error }) as never;
const thrown = (id: string, title: string, day: string): Waste => ({ id, title, thrown_on: day });
beforeEach(() => { jest.resetAllMocks(); });

test('it is asked for from one day to another, and one is taken off with its own request', async () => {
  const milk = thrown('w1', '우유', '2027-01-04');
  rpc().mockResolvedValueOnce(answer({ items: [{ ...milk, extra: 1 }, { id: 'w2', title: '두부' }, { ...milk, id: '' }, { ...milk, title: '' }, { ...milk, thrown_on: '2027-02-30' }, null] }));
  expect(await getWaste({ householdId: 'home', from: '2026-12-01', to: '2027-01-31' })).toEqual([milk]);
  expect(rpc()).toHaveBeenLastCalledWith('get_fridge_waste', { p_household_id: 'home', p_from: '2026-12-01', p_to: '2027-01-31' });
  rpc().mockResolvedValueOnce(answer({ household_id: 'home', id: 'w1', removed: true }));
  expect(await removeWaste({ householdId: 'home', wasteId: 'w1' }, 'request-1')).toBeUndefined();
  expect(rpc()).toHaveBeenLastCalledWith('remove_fridge_waste', { p_request_id: 'request-1', p_household_id: 'home', p_waste_id: 'w1' });
  const refused = { code: '42501', message: 'NOT_MEMBER' };
  for (const call of [() => getWaste({ householdId: 'home', from: '2026-12-01', to: '2026-12-31' }), () => removeWaste({ householdId: 'home', wasteId: 'w1' }, 'r')]) {
    rpc().mockResolvedValueOnce(answer(null, refused));
    await expect(call()).rejects.toBe(refused);
  }
  for (const value of [null, 'x', {}, { items: 'x' }]) expect(parseWaste(value)).toEqual([]);
});

test('one food is one group, however much of it and from where; the most often first, then the last', () => {
  const waste = [thrown('w1', '두부', '2027-01-20'), thrown('w2', '국내산 시금치 200g', '2027-01-19'), thrown('w3', '우유', '2027-01-18'), thrown('w4', '시금치 한 단', '2027-01-10'),
    thrown('w5', 'Cheese', '2027-01-05'), thrown('w6', 'cheese', '2027-01-04'), thrown('w7', '우유', '2027-01-03'), thrown('w8', '시금치', '2027-01-02')];
  expect(groupWaste(waste).map(({ name, entries }) => [name, entries.map(({ id }) => id)])).toEqual([
    ['시금치', ['w2', 'w4', 'w8']], ['우유', ['w3', 'w7']], ['cheese', ['w5', 'w6']], ['두부', ['w1']],
  ]);
  // Written the same way each time, it is said as it was written.
  expect(groupWaste([thrown('w1', '서울우유 1L', '2027-01-20'), thrown('w2', '서울우유 1L', '2027-01-19')])[0].name).toBe('서울우유 1L');
  expect(groupWaste([])).toEqual([]);
});

test('a month is told by its days and its name, also across a year', () => {
  expect(reviewMonth('2027-01-31', 0)).toEqual({ before: '2026-12-01', first: '2027-01-01', last: '2027-01-31' });
  expect(reviewMonth('2027-01-31', 1)).toEqual({ before: '2026-11-01', first: '2026-12-01', last: '2026-12-31' });
  expect(reviewMonth('2027-01-31', 11)).toEqual({ before: '2026-01-01', first: '2026-02-01', last: '2026-02-28' });
  expect([monthName('2027-01-01', '2027-03-31'), monthName('2026-12-01', '2027-03-31')]).toEqual(['1월', '2026년 12월']);
});

test('a month that is over is compared with the one before it; one that is not only says what that was', () => {
  expect(compareText(3, 5, '11월', true)).toBe('11월보다 2개 줄었어요.');
  expect(compareText(6, 5, '11월', true)).toBe('11월보다 1개 늘었어요.');
  expect(compareText(5, 5, '11월', true)).toBe('11월과 같아요.');
  expect(compareText(0, 5, '11월', true)).toBe('11월보다 5개 줄었어요.');
  expect(compareText(3, 5, '11월', false)).toBe('11월에는 5개였어요.');
  for (const over of [true, false]) expect(compareText(3, 0, '11월', over)).toBe('');
});

test('the days are said, the first three of them', () => {
  const days = ['2027-01-04', '2027-01-03', '2027-01-01', '2026-12-28'].map((day, index) => thrown(`w${index}`, '우유', day));
  expect(daysText(days.slice(0, 1), '2027-01-04')).toBe('오늘');
  expect(daysText(days.slice(0, 3), '2027-01-04')).toBe('오늘, 어제, 1월 1일 (금)');
  expect(daysText(days, '2027-01-04')).toBe('오늘, 어제, 1월 1일 (금) 외 1번');
});

test('what was thrown away twice or more lately is said beside its name', () => {
  const times = timesThrown([thrown('w1', '시금치 한 단', '2027-01-04'), thrown('w2', '시금치', '2027-01-02'), thrown('w3', '우유', '2027-01-01'), thrown('w4', 'CHEESE', '2027-01-01'), thrown('w5', 'cheese', '2027-01-01'), thrown('w6', 'cheese', '2027-01-01')]);
  expect(wasteHint('시금치 두 단', times)).toBe('최근 30일에 2번 버렸어요');
  expect(wasteHint('Cheese', times)).toBe('최근 30일에 3번 버렸어요');
  expect([wasteHint('우유', times), wasteHint('두부', times), wasteHint('시금치', new Map())]).toEqual(['', '', '']);
});

test('a refusal is put into words', () => {
  expect(wasteErrorMessage({ code: 'PT404', message: 'NOT_FOUND' })).toBe('이미 지운 기록이에요.');
  expect(wasteErrorMessage({ code: 'PGRST202', message: 'x' })).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
});
