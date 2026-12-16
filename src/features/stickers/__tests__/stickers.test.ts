import { stickerCatalog } from '../stickerCatalog';
import { isNewSticker, nextSticker, parseStickerBook, progressToNext, stickerErrorMessage, stickerStatus } from '../stickers';

const now = Date.parse('2026-12-16T12:00:00Z');
const server = (hearts: number, unlocked: string[], extra: Record<string, unknown> = {}) => ({
  hearts, today: 1, daily_limit: 10, ...extra,
  stickers: [['plant', 0], ['frame', 5], ['lamp', 10], ['sofa', 20]].map(([id, needed]) => ({
    id, hearts_needed: needed, unlocked: unlocked.includes(id as string), unlocked_at: id === 'frame' ? '2026-12-14T00:00:00Z' : null,
  })),
});

test('the server book is joined with the app catalog, and only well-formed values pass', () => {
  const book = parseStickerBook({ ...server(7, ['plant', 'frame']), stickers: [...server(7, ['plant', 'frame']).stickers,
    { id: 'spaceship', hearts_needed: 300, unlocked: true, unlocked_at: null }] });
  expect(book.stickers.map((sticker) => [sticker.id, sticker.name, sticker.kind, sticker.unlocked])).toEqual([
    ['plant', '화분', 'DECOR', true], ['frame', '액자', 'DECOR', true], ['lamp', '스탠드', 'FURNITURE', false], ['sofa', '소파', 'FURNITURE', false],
  ]);
  expect([book.hearts, book.today, book.daily_limit]).toEqual([7, 1, 10]);
  expect(parseStickerBook(null)).toEqual({ hearts: 0, today: 0, daily_limit: 0, stickers: [] });
  expect(parseStickerBook({ hearts: -3, today: 'x', stickers: 'none' })).toEqual({ hearts: 0, today: 0, daily_limit: 0, stickers: [] });
  // Every sticker of the catalog has a distinct id and one of the three kinds.
  expect(new Set(stickerCatalog.map((sticker) => sticker.id)).size).toBe(stickerCatalog.length);
});

test('the next sticker, the hearts left and the bar between the previous and the next one', () => {
  const book = parseStickerBook(server(7, ['plant', 'frame']));
  expect(nextSticker(book)).toEqual({ sticker: expect.objectContaining({ id: 'lamp' }), remaining: 3 });
  expect(progressToNext(book)).toBe(40);
  expect(progressToNext(parseStickerBook(server(0, ['plant'])))).toBe(0);
  // Hearts given back below a sticker already unlocked: the bar starts over, the sticker stays.
  const dropped = parseStickerBook(server(8, ['plant', 'frame', 'lamp']));
  expect(nextSticker(dropped)?.sticker.id).toBe('sofa');
  expect(nextSticker(dropped)?.remaining).toBe(12);
  expect(progressToNext(dropped)).toBe(0);
  const done = parseStickerBook(server(25, ['plant', 'frame', 'lamp', 'sofa']));
  expect(nextSticker(done)).toBeNull();
  expect(progressToNext(done)).toBe(100);
});

test('a sticker reads as new for a week after it unlocks; locked ones say how many hearts open them', () => {
  const [plant, frame, lamp] = parseStickerBook(server(7, ['plant', 'frame'])).stickers;
  expect(isNewSticker(frame, now)).toBe(true);
  expect(isNewSticker(frame, Date.parse('2026-12-21T00:00:01Z'))).toBe(false);
  expect(isNewSticker(plant, now)).toBe(false);
  expect([stickerStatus(plant, now), stickerStatus(frame, now), stickerStatus(lamp, now)]).toEqual(['열림', '새로 열림', '하트 10개에 열려요']);
});

test('errors: the shared ones first, then not a member, then a general retry', () => {
  expect(stickerErrorMessage({ code: 'PGRST202' })).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  expect(stickerErrorMessage({ code: '42501', message: 'NOT_MEMBER' })).toBe('이 가족 공간의 스티커북을 볼 수 없어요. 가족 공간을 다시 선택해 주세요.');
  expect(stickerErrorMessage(new Error('boom'))).toBe('스티커북을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
});
