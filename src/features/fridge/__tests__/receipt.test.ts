import { File } from 'expo-file-system';
import { FunctionsClient } from '@supabase/functions-js';
import { fileReads, imageBytes, notFoundBytes } from '@/features/photos/__tests__/imageBytes';
import type { BoughtItem, ShoppingItem, ShoppingList, ShoppingSupply } from '@/features/shopping/shopping';
import { supabase } from '@/lib/supabase';
import { addDays } from '@/shared/dates';
import { lineId, matchReceipt, noReceipt, parseReceiptRead, readReceipt, receiptErrorMessage, withDone, withRead, type ReceiptLine, type ReceiptRead } from '../receipt';

// The real functions client; only the network and the device's files are replaced.
jest.mock('expo-file-system', () => ({ File: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const network = jest.fn();
const photo = { uri: 'file:///receipt.jpg', mimeType: 'image/jpeg', fileSize: 1024, width: 3060, height: 4080 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const words = (part: Partial<typeof photo> = {}) => readReceipt('home', { ...photo, ...part }).then(() => 'read', receiptErrorMessage);

beforeEach(() => {
  network.mockReset().mockImplementation(async () => json({ items: [], bought_on: null, unread: 0 }));
  jest.mocked(File).mockReset();
  fileReads(async () => imageBytes('image/jpeg', 1024));
  Object.assign(supabase!, { functions: new FunctionsClient('https://example.test/functions/v1', { headers: { Authorization: 'Bearer person' }, customFetch: network }) });
});

test('S24-J-B the photo itself goes to the function, for the household, as the person', async () => {
  network.mockResolvedValueOnce(json({ items: [{ name: '우유', count: 2, place: 'FRIDGE' }], bought_on: '2026-12-29', unread: 1 }));
  await expect(readReceipt('home', photo)).resolves.toEqual({ items: [{ title: '우유 2개', hint: 'FRIDGE' }], boughtOn: '2026-12-29', unread: 1 });
  expect(network).toHaveBeenCalledTimes(1);
  const [url, sent] = network.mock.calls[0] as [string, { method: string; headers: Record<string, string>; body: ArrayBuffer; signal?: AbortSignal }];
  expect(url).toBe('https://example.test/functions/v1/receipt-reader');
  expect(sent.method).toBe('POST');
  expect(sent.headers).toMatchObject({ Authorization: 'Bearer person', 'x-household-id': 'home', 'Content-Type': 'application/octet-stream' });
  expect(sent.body.byteLength).toBe(1024);
  // A phone that lost its connection does not wait for ever.
  expect(sent.signal).toBeDefined();
});

test('S24-J-B a photo that cannot be read is refused before it is sent', async () => {
  const large = '사진이 너무 크거나 길어요. 잘라서 나누어 골라 주세요.';
  await expect(words({ height: 8001 })).resolves.toBe(large);
  await expect(words({ width: 8001 })).resolves.toBe(large);
  await expect(words({ fileSize: 11 * 1024 * 1024 })).resolves.toBe(large);
  fileReads(async () => imageBytes('image/jpeg', 7_500_001));
  await expect(words()).resolves.toBe(large);
  await expect(words({ mimeType: 'image/heic' })).resolves.toBe('JPG·PNG·WEBP 사진만 올릴 수 있어요.');
  fileReads(async () => notFoundBytes());
  await expect(words()).resolves.toBe('고른 사진을 읽지 못했어요. 다른 사진을 골라 주세요.');
  expect(network).not.toHaveBeenCalled();
  // At the limits, and when the picker does not say how large it is, it goes.
  fileReads(async () => imageBytes('image/jpeg', 7_500_000));
  await expect(words({ width: 8000, height: 8000 })).resolves.toBe('read');
  await expect(words({ width: undefined, height: undefined, fileSize: undefined })).resolves.toBe('read');
});

test('S24-J-B what the function refuses is said in words', async () => {
  const later = '지금은 영수증을 읽을 수 없어요. 잠시 후 다시 시도해 주세요.';
  const notReady = '서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.';
  const cases: [Response, string][] = [
    [json({ error: 'RECEIPT_LIMIT' }, 429), '영수증은 하루에 10장까지 읽을 수 있어요. 내일 다시 쓸 수 있어요.'],
    [json({ error: 'RECEIPT_BUSY' }, 429), '오늘은 영수증 읽기를 많이 써서 더 읽을 수 없어요. 내일 다시 시도해 주세요.'],
    [json({ error: 'RECEIPT_AGE' }, 403), '영수증 읽기는 만 14세 이상만 쓸 수 있어요.'],
    [json({ error: 'NOT_MEMBER' }, 403), '이 가족 공간의 구성원만 쓸 수 있어요. 가족 정보를 새로 확인해 주세요.'],
    [json({ error: 'UNAUTHENTICATED' }, 401), '로그인이 만료됐어요. 다시 로그인해 주세요.'],
    // The server in front of the function: its own words, or none.
    [json({ code: 'UNAUTHORIZED_INVALID_JWT_FORMAT', message: 'Invalid JWT' }, 401), '로그인이 만료됐어요. 다시 로그인해 주세요.'],
    [json({ code: 'NOT_FOUND', message: 'Requested function was not found' }, 404), notReady],
    [json({ error: 'NOT_READY' }, 503), notReady], [new Response('<html>not found</html>', { status: 404 }), notReady],
    [json({ error: 'PHOTO_TOO_LARGE' }, 413), '사진이 너무 크거나 길어요. 잘라서 나누어 골라 주세요.'],
    [json({ error: 'PHOTO_UNREADABLE' }, 422), '고른 사진을 읽지 못했어요. 다른 사진을 골라 주세요.'],
    [json({ error: 'RECEIPT_UNREADABLE' }, 422), '영수증을 읽지 못했어요. 글자가 크고 또렷하게 나오게 다시 찍어 주세요.'],
    [json({ error: 'RECEIPT_UNAVAILABLE' }, 502), later],
    [new Response('<html>gateway</html>', { status: 504 }), later],
    [new Response('', { status: 502, headers: { 'x-relay-error': 'true' } }), later],
  ];
  for (const [answer, message] of cases) {
    network.mockResolvedValueOnce(answer);
    await expect(words()).resolves.toBe(message);
  }
  network.mockRejectedValueOnce(new TypeError('Network request failed'));
  await expect(words()).resolves.toBe('네트워크를 확인하고 다시 시도해 주세요.');
  expect(network).toHaveBeenCalledTimes(cases.length + 1);
});

test('S24-J-B an answer the app does not know is left out', () => {
  expect(parseReceiptRead({ items: [{ name: ' 두부 ', count: 1, place: 'FRIDGE' }, { name: '키친타월', count: 1, place: 'NONE' }, { name: '무언가', count: 1.5, place: 'UNKNOWN' },
    { name: '', count: 1, place: 'FRIDGE' }, { name: 3 }, null, { name: '쌀', count: -2, place: 'SHELF' }], bought_on: '2026-02-30', unread: -1 }))
    .toEqual({ items: [{ title: '두부', hint: 'FRIDGE' }, { title: '키친타월', hint: 'NONE' }, { title: '무언가', hint: null }, { title: '쌀', hint: null }], boughtOn: null, unread: 0 });
  for (const value of [null, undefined, 'text', {}, { items: 'none' }]) expect(parseReceiptRead(value)).toEqual({ items: [], boughtOn: null, unread: 0 });
});

const today = '2026-12-30';
const read = (titles: string[], part: Partial<ReceiptRead> = {}): ReceiptRead => ({ items: titles.map((title) => ({ title, hint: null })), boughtOn: null, unread: 0, ...part });

test('S24-J-B several photos make one list: what overlaps is left out, and each line has a day that can be right', () => {
  const first = withRead(noReceipt, read(['우유 2개', '두부', '두부'], { boughtOn: '2026-12-28', unread: 1 }), today);
  // Twice on one photo is bought twice.
  expect(first).toEqual({ photos: 1, unread: 1, repeated: 0, empty: false, lines: [
    { id: 'receipt-0', title: '우유 2개', hint: null, boughtOn: '2026-12-28', done: false }, { id: 'receipt-1', title: '두부', hint: null, boughtOn: '2026-12-28', done: false },
    { id: 'receipt-2', title: '두부', hint: null, boughtOn: '2026-12-28', done: false }] });
  // What was put in meanwhile is still known, and an id is never used again.
  const put = withDone(first, new Set(['receipt-0', 'other']));
  expect(put.lines.map((line) => line.done)).toEqual([true, false, false]);
  const second = withRead(put, read(['우유', '시금치'], { unread: 2 }), today);
  expect(second).toMatchObject({ photos: 2, unread: 3, repeated: 1, empty: false });
  expect(second.lines.slice(3)).toEqual([{ id: 'receipt-3', title: '시금치', hint: null, boughtOn: today, done: false }]);
  // A photo of what was read already did say something.
  expect(withRead(second, read(['두부']), today)).toMatchObject({ photos: 3, repeated: 1, empty: false, lines: second.lines });
  expect(withRead(second, read([]), today)).toMatchObject({ photos: 3, repeated: 0, empty: true, lines: second.lines });
  const dayOf = (boughtOn: string | null) => withRead(noReceipt, read(['우유'], { boughtOn }), today).lines[0].boughtOn;
  expect([today, addDays(today, -30), addDays(today, -31), addDays(today, 1), null].map(dayOf)).toEqual([today, addDays(today, -30), today, today, today]);
});

const lineOf = (id: string, title: string, part: Partial<ReceiptLine> = {}): ReceiptLine => ({ id, title, hint: null, boughtOn: '2026-12-29', done: false, ...part });
const bought = (id: string, title: string, part: Partial<BoughtItem> = {}): BoughtItem =>
  ({ id, title, consumable_id: null, bought_by: null, bought_at: '2026-12-29T03:00:00Z', stored: false, ...part });
const listOf = (part: Partial<ShoppingList>): ShoppingList => ({ supplies: [], items: [], bought: [], ...part });
const matched = (lines: ReceiptLine[], list: Partial<ShoppingList>) =>
  Object.fromEntries([...matchReceipt(lines, listOf(list))].map(([id, match]) => [id, `${match.kind} ${lineId(match)}${match.sure ? '' : '?'}`]));

test('S24-J-B a receipt line that the shopping list has is that line, each once', () => {
  // The same name whatever the amount; the exact one is preferred to a near one, wherever each stands.
  expect(matched([lineOf('a', '딸기우유'), lineOf('b', '우유 2개'), lineOf('c', '대파')], { bought: [bought('1', '우유 1L'), bought('2', '파')] })).toEqual({ b: 'BOUGHT 1' });
  expect(matched([lineOf('a', '딸기우유')], { bought: [bought('1', '우유')] })).toEqual({ a: 'BOUGHT 1' });
  expect(matched([lineOf('a', '우유')], { bought: [bought('1', '서울우유')] })).toEqual({ a: 'BOUGHT 1' });
  expect(matched([lineOf('a', '방울 토마토')], { bought: [bought('1', '방울토마토')] })).toEqual({ a: 'BOUGHT 1' });
  expect(matched([lineOf('a', '두부'), lineOf('b', '두부')], { bought: [bought('1', '두부')] })).toEqual({ a: 'BOUGHT 1' });
  // One letter alone says too little to be near.
  expect(matched([lineOf('a', '쪽파')], { bought: [bought('1', '파')] })).toEqual({});
  // Put away since the day of the receipt: it is that one. Before it, it is another; so is one that is only near.
  const stored = { stored: true };
  expect(matched([lineOf('a', '우유')], { bought: [bought('1', '우유', stored)] })).toEqual({ a: 'BOUGHT 1' });
  expect(matched([lineOf('a', '우유')], { bought: [bought('1', '우유', { ...stored, bought_at: '2026-12-28T14:59:00Z' })] })).toEqual({});
  expect(matched([lineOf('a', '우유')], { bought: [bought('1', '우유', { ...stored, bought_at: '2026-12-28T15:01:00Z' })] })).toEqual({ a: 'BOUGHT 1' });
  expect(matched([lineOf('a', '우유')], { bought: [bought('1', '서울우유', stored)] })).toEqual({});
  // Not put away yet, it is that one whenever it was bought, and before one that is.
  expect(matched([lineOf('a', '우유')], { bought: [bought('1', '우유', stored), bought('2', '우유', { bought_at: '2026-12-25T03:00:00Z' })] })).toEqual({ a: 'BOUGHT 2' });
  // A part of a consumable is not food: the server does not say whether it was put in.
  expect(matched([lineOf('a', '필터')], { bought: [bought('1', '필터', { consumable_id: 'c', stored: undefined })] })).toEqual({});
});

const item = (id: string, title: string): ShoppingItem => ({ id, title, created_by: null });
const part = (id: string, title: string): ShoppingSupply =>
  ({ consumable_id: id, round: 1, title, item_name: '거실 정수기', days_left: 3, status: 'DUE_SOON', model_number: null, purchase_url: null });

test('S24-J-B a line still to be bought is matched by the same name first', () => {
  const items = [item('1', '우유'), item('2', '우유'), item('3', '두부')];
  // Each line once: the second milk is the other one, whatever it is called, and what is dealt with is not looked for.
  expect(matched([lineOf('a', '딸기우유'), lineOf('b', '우유 2개'), lineOf('c', '두부', { done: true })], { items })).toEqual({ a: 'WAITING 2', b: 'WAITING 1' });
  expect(matched([lineOf('a', '방울 토마토')], { items: [item('1', '방울토마토')] })).toEqual({ a: 'WAITING 1' });
  // Bought already is preferred to waiting; waiting by the same name to a bought one that is only near, and that to one waiting.
  expect(matched([lineOf('a', '우유')], { items, bought: [bought('9', '우유')] })).toEqual({ a: 'BOUGHT 9' });
  expect(matched([lineOf('a', '우유')], { items, bought: [bought('9', '서울우유')] })).toEqual({ a: 'WAITING 1' });
  expect(matched([lineOf('a', '딸기우유')], { items, bought: [bought('9', '서울 딸기우유')] })).toEqual({ a: 'BOUGHT 9' });
});

test('S24-L a line to buy that the receipt names more closely is that one; one that is only alike is for the person to say', () => {
  const one = (read: string, written: string) => matched([lineOf('a', read)], { items: [item('1', written)] }).a;
  for (const [read, written] of [['서울우유 1L', '우유'], ['주방세제', '세제'], ['이천 쌀 10kg', '쌀'], ['호빵', '빵'], ['오뚜기 참깨라면', '참깨 라면'], ['크리넥스 화장지', '휴지'], ['유정란 달걀', '계란'],
    ['키친타올', '키친타월'], ['쇠고기 국거리', '소고기 국거리'], ['생수 2L', '물']]) expect([read, written, one(read, written)]).toEqual([read, written, 'WAITING 1']);
  // The list says more than the receipt, or something else of the same kind.
  for (const [read, written] of [['우유', '서울우유'], ['공기청정기 필터', '정수기 필터'], ['화장지', '두루마리 휴지']]) expect([read, written, one(read, written)]).toEqual([read, written, 'WAITING 1?']);
  // The last word says what a thing is, and one letter alone says too little.
  for (const [read, written] of [['김치만두', '김치'], ['우유식빵', '우유'], ['양파', '파'], ['파', '양파'], ['물티슈', '물'], ['콩나물', '물']]) expect([read, written, one(read, written)]).toEqual([read, written, undefined]);
  // The closest first, wherever each stands: the same name, then one said more closely, then one that is only alike.
  expect(matched([lineOf('a', '저지방 딸기우유'), lineOf('b', '우유')], { items: [item('1', '우유'), item('2', '초코 우유')] })).toEqual({ a: 'WAITING 2?', b: 'WAITING 1' });
  expect(matched([lineOf('a', '우유'), lineOf('b', '매일 초코우유')], { items: [item('1', '초코우유')] })).toEqual({ b: 'WAITING 1' });
});

test('S24-L a part that a consumable asks for is found on the receipt too', () => {
  const supplies = [part('p', '정수기 필터')];
  expect(matched([lineOf('a', '정수기필터')], { supplies })).toEqual({ a: 'SUPPLY p' });
  expect(matched([lineOf('a', '코웨이 정수기 필터')], { supplies })).toEqual({ a: 'SUPPLY p' });
  expect(matched([lineOf('a', '샤워기 필터')], { supplies })).toEqual({ a: 'SUPPLY p?' });
  // What someone wrote down goes before what comes up by itself; each is one.
  expect(matched([lineOf('a', '정수기 필터'), lineOf('b', '정수기 필터')], { supplies, items: [item('1', '정수기 필터')] })).toEqual({ a: 'WAITING 1', b: 'SUPPLY p' });
});
