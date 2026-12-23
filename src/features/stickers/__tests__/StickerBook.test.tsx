import { AppState } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { StickerBookView } from '../StickerBook';
import { getStickerBook, parseStickerBook } from '../stickers';

// Real components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('../stickers', () => ({ ...jest.requireActual('../stickers'), getStickerBook: jest.fn() }));

const recently = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const book = parseStickerBook({ hearts: 12, today: 4, daily_limit: 10, stickers: [
  { id: 'plant', hearts_needed: 0, unlocked: true, unlocked_at: null },
  { id: 'frame', hearts_needed: 5, unlocked: true, unlocked_at: '2026-01-01T00:00:00Z' },
  { id: 'lamp', hearts_needed: 10, unlocked: true, unlocked_at: recently },
  { id: 'sofa', hearts_needed: 20, unlocked: false, unlocked_at: null },
  { id: 'bookshelf', hearts_needed: 30, unlocked: false, unlocked_at: null },
] });

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
});
afterEach(() => { jest.restoreAllMocks(); });

test('the book shows the household hearts, how to earn them, and each sticker by name, kind and status', async () => {
  jest.mocked(getStickerBook).mockResolvedValue(book);
  await render(<StickerBookView householdId="home" />);
  // S22-C: counts are hearts and numbers on screen, each read as one sentence.
  expect(await screen.findByLabelText('우리 가족 하트 12개')).toBeTruthy();
  expect(getStickerBook).toHaveBeenCalledWith('home');
  expect(screen.getByLabelText('오늘 4개 모았어요. 하루에 10개까지 모여요.')).toBeTruthy();
  expect(screen.getByLabelText('소파까지 하트 8개 남았어요.')).toBeTruthy();
  // The bar repeats that sentence for the eye only. On the web only aria-hidden keeps it from screen readers.
  expect(screen.queryByTestId('heart-bar')).toBeNull();
  expect(screen.getByTestId('heart-bar', { includeHiddenElements: true }).props['aria-hidden']).toBe(true);
  expect(screen.getByLabelText('할 일 완료: 하트 1개')).toBeTruthy();
  expect(screen.getByLabelText('소모품 교체: 하트 2개')).toBeTruthy();
  expect(screen.getByLabelText('만료일 갱신: 하트 2개')).toBeTruthy();
  expect(screen.getByRole('header', { name: '모은 스티커 3 / 5' })).toBeTruthy();

  const list = screen.getByLabelText('스티커');
  expect(within(list).getByLabelText('화분, 소품, 열림')).toBeTruthy();
  expect(within(list).getByLabelText('액자, 소품, 열림')).toBeTruthy();
  expect(within(list).getByLabelText('스탠드, 가구, 새로 열림')).toBeTruthy();
  expect(within(list).getByLabelText('소파, 가구, 하트 20개에 열려요')).toBeTruthy();
  expect(within(list).getByLabelText('책장, 보관, 하트 30개에 열려요')).toBeTruthy();
});

test('a book that cannot load says why and loads again on request', async () => {
  jest.mocked(getStickerBook).mockRejectedValueOnce({ code: '42501', message: 'NOT_MEMBER' }).mockResolvedValue(book);
  await render(<StickerBookView householdId="home" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('이 가족 공간의 스티커북을 볼 수 없어요. 가족 공간을 다시 선택해 주세요.');
  await fireEvent.press(screen.getByRole('button', { name: '스티커북 다시 불러오기' }));
  expect(await screen.findByLabelText('우리 가족 하트 12개')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});
