import { addHeartNotice, heartNotice } from '../heartNotice';
import { getStickerBook, parseStickerBook } from '../stickers';

jest.mock('../stickers', () => ({ ...jest.requireActual('../stickers'), getStickerBook: jest.fn() }));

// S21-C: the sentence after finishing work, read from the book right after it. Synthetic hearts, not family data.
const now = Date.parse('2026-12-16T12:00:00Z');
const justNow = '2026-12-16T11:59:30Z';
const book = (hearts: number, today: number, opened: Record<string, string | null> = {}) => parseStickerBook({
  hearts, today, daily_limit: 10,
  stickers: [['plant', 0], ['frame', 5], ['lamp', 10], ['sofa', 20], ['bookshelf', 30]].map(([id, needed]) => ({
    id, hearts_needed: needed, unlocked: (needed as number) <= hearts, unlocked_at: opened[id as string] ?? null,
  })),
});

test('below the daily limit the hearts surely came; at the limit it says only that today is full', () => {
  expect(heartNotice(book(7, 3), 'TASK', now)).toBe('가족 하트 +1 (오늘 3/10).');
  expect(heartNotice(book(8, 9), 'CONSUMABLE', now)).toBe('가족 하트 +2 (오늘 9/10).');
  expect(heartNotice(book(8, 8), 'DEADLINE', now)).toBe('가족 하트 +2 (오늘 8/10).');
  // At the limit this work may have been the last heart or none: the sentence is true either way.
  expect(heartNotice(book(12, 10), 'TASK', now)).toBe('오늘 모을 수 있는 하트 10개를 다 모았어요.');
  expect(heartNotice(book(12, 10), 'CONSUMABLE', now)).toBe('오늘 모을 수 있는 하트 10개를 다 모았어요.');
  // A book without a limit (unreadable values) says nothing.
  expect(heartNotice(parseStickerBook(null), 'TASK', now)).toBe('');
});

test('a sticker whose mark these hearts crossed a moment ago is named, with the right particle', () => {
  expect(heartNotice(book(10, 4, { lamp: justNow }), 'TASK', now)).toBe('가족 하트 +1 (오늘 4/10). 새 스티커 \'스탠드\'가 열렸어요!');
  // Two hearts can cross a mark from one below it.
  expect(heartNotice(book(31, 5, { bookshelf: justNow }), 'CONSUMABLE', now)).toBe('가족 하트 +2 (오늘 5/10). 새 스티커 \'책장\'이 열렸어요!');
  // Opened long ago (hearts given back and earned again), with no recorded time, or not crossed now: not named.
  expect(heartNotice(book(10, 4, { lamp: '2026-12-15T09:00:00Z' }), 'TASK', now)).toBe('가족 하트 +1 (오늘 4/10).');
  expect(heartNotice(book(10, 4), 'TASK', now)).toBe('가족 하트 +1 (오늘 4/10).');
  expect(heartNotice(book(11, 4, { lamp: justNow }), 'TASK', now)).toBe('가족 하트 +1 (오늘 4/10).');
  // A device clock a little ahead of the server still counts.
  expect(heartNotice(book(20, 4, { sofa: '2026-12-16T12:01:00Z' }), 'TASK', now)).toContain('\'소파\'가 열렸어요!');
});

test('the notice joins the message the screen still shows; a changed message or an unreadable book is left alone', async () => {
  let message = '할 일을 완료했어요.';
  const setMessage = (update: (current: string) => string) => { message = update(message); };
  jest.mocked(getStickerBook).mockResolvedValue(book(7, 3));
  addHeartNotice('home', '할 일을 완료했어요.', 'TASK', setMessage);
  await new Promise(process.nextTick);
  expect(getStickerBook).toHaveBeenCalledWith('home');
  expect(message).toBe('할 일을 완료했어요. 가족 하트 +1 (오늘 3/10).');

  message = '다른 안내';
  addHeartNotice('home', '할 일을 완료했어요.', 'TASK', setMessage);
  await new Promise(process.nextTick);
  expect(message).toBe('다른 안내');

  message = '할 일을 완료했어요.';
  jest.mocked(getStickerBook).mockRejectedValue(new Error('offline'));
  addHeartNotice('home', '할 일을 완료했어요.', 'TASK', setMessage);
  await new Promise(process.nextTick);
  expect(message).toBe('할 일을 완료했어요.');
});
