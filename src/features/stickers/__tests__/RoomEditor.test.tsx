import { AppState } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { RoomEditor } from '../RoomEditor';
import { createRoomRequestId, listRoomStickers, moveSticker, placeSticker, removeSticker, type RoomSticker } from '../room';
import { getStickerBook, parseStickerBook } from '../stickers';

// Real components and drawings; only the API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('../room', () => ({
  ...jest.requireActual('../room'), listRoomStickers: jest.fn(), placeSticker: jest.fn(), moveSticker: jest.fn(), removeSticker: jest.fn(),
  createRoomRequestId: jest.fn(),
}));
jest.mock('../stickers', () => ({ ...jest.requireActual('../stickers'), getStickerBook: jest.fn() }));

const book = parseStickerBook({ hearts: 12, today: 2, daily_limit: 10, stickers: [
  { id: 'plant', hearts_needed: 0, unlocked: true, unlocked_at: null },
  { id: 'frame', hearts_needed: 5, unlocked: true, unlocked_at: null },
  { id: 'lamp', hearts_needed: 10, unlocked: true, unlocked_at: null },
  { id: 'sofa', hearts_needed: 20, unlocked: false, unlocked_at: null },
] });
const plant: RoomSticker = { sticker_id: 'plant', x: 20, y: 70, flipped: false, placed_by: 'other-account-id', placed_at: '2026-12-16T00:00:00Z',
  updated_by: 'other-account-id', updated_at: '2026-12-16T00:00:00Z', version: 3 };
const receipt = (sticker: RoomSticker) => ({ household_id: 'home', sticker_id: sticker.sticker_id, x: sticker.x, y: sticker.y,
  flipped: sticker.flipped, version: sticker.version });

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let request = 0;
  jest.mocked(createRoomRequestId).mockImplementation(() => `request-${++request}`);
  jest.mocked(getStickerBook).mockResolvedValue(book);
  jest.mocked(listRoomStickers).mockResolvedValue([plant]);
});
afterEach(() => { jest.restoreAllMocks(); });

// S22-D: a screen reader's actions on a sticker, and a finger's drag (the responder events a touch sends).
type Element = Parameters<typeof fireEvent>[0];
const action = (element: Element, actionName: string) => fireEvent(element, 'accessibilityAction', { nativeEvent: { actionName } });
const touch = (pageX: number, pageY: number, timestamp: number) => ({
  nativeEvent: { pageX, pageY, locationX: pageX, locationY: pageY, timestamp, identifier: 0, touches: [], changedTouches: [] },
  touchHistory: { numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: timestamp, touchBank: [{
    touchActive: true, startPageX: 100, startPageY: 100, startTimeStamp: 1, currentPageX: pageX, currentPageY: pageY,
    currentTimeStamp: timestamp, previousPageX: 100, previousPageY: 100, previousTimeStamp: 1,
  }] },
});
async function dragBy(element: Element, dx: number, dy: number) {
  await fireEvent(element, 'responderGrant', touch(100, 100, 1));
  await fireEvent(element, 'responderMove', touch(100 + dx, 100 + dy, 2));
  await fireEvent(element, 'responderRelease', touch(100 + dx, 100 + dy, 3));
}

test('choose a sticker in the room, drag and flip it as last seen, and put it back', async () => {
  await render(<RoomEditor householdId="home" />);
  const sticker = await screen.findByRole('button', { name: '화분, 왼쪽 아래, 놓은 사람 구성원 other-ac' });
  const room = screen.getByLabelText('우리집 꾸민 모습');
  expect(within(room).getAllByRole('button')).toHaveLength(1);
  // A tap (a touch that does not move) chooses it; there are no move buttons.
  await dragBy(sticker, 2, 1);
  expect(screen.getByRole('header', { name: '고른 스티커: 화분' })).toBeTruthy();
  expect(screen.getByText('왼쪽 아래 · 놓은 사람 구성원 other-ac')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /옮기기$/ })).toBeNull();
  expect(moveSticker).not.toHaveBeenCalled();

  // The room is 300×240 here: 30px right and 30px up are 10% and 12.5% of it.
  await fireEvent(room, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 240 } } });
  jest.mocked(moveSticker).mockImplementation(async (input) => receipt({ ...plant, x: input.x, y: input.y, flipped: input.flipped,
    version: input.expectedVersion + 1 }));
  await dragBy(screen.getByRole('button', { name: /^화분, / }), 30, -30);
  expect(moveSticker).toHaveBeenLastCalledWith({ householdId: 'home', stickerId: 'plant', expectedVersion: 3, x: 30, y: 58, flipped: false },
    'request-1');
  expect(await screen.findByText('화분 스티커를 옮겼어요. 지금 자리: 왼쪽 가운데.')).toBeTruthy();
  expect(screen.getByText('마지막으로 옮긴 사람 나')).toBeTruthy();
  expect(screen.getByRole('button', { name: '화분, 왼쪽 가운데, 놓은 사람 구성원 other-ac' })).toBeTruthy();

  // A screen reader moves it a step with the sticker's actions.
  await action(screen.getByRole('button', { name: /^화분, / }), 'up');
  expect(moveSticker).toHaveBeenLastCalledWith({ householdId: 'home', stickerId: 'plant', expectedVersion: 4, x: 30, y: 48, flipped: false },
    'request-2');
  expect(await screen.findByText('화분 스티커를 옮겼어요. 지금 자리: 왼쪽 가운데.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '화분 좌우 뒤집기' }));
  expect(moveSticker).toHaveBeenLastCalledWith({ householdId: 'home', stickerId: 'plant', expectedVersion: 5, x: 30, y: 48, flipped: true },
    'request-3');
  expect(await screen.findByText('화분 스티커를 뒤집었어요.')).toBeTruthy();

  jest.mocked(removeSticker).mockResolvedValue({ household_id: 'home', sticker_id: 'plant', removed: true });
  await fireEvent.press(screen.getByRole('button', { name: '화분 스티커북에 다시 넣기' }));
  expect(removeSticker).toHaveBeenCalledWith({ householdId: 'home', stickerId: 'plant', expectedVersion: 6 }, 'request-4');
  expect(await screen.findByText('화분 스티커를 스티커북에 넣었어요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^화분, / })).toBeNull();
  expect(screen.getByRole('button', { name: '화분 놓기' })).toBeTruthy();
});

test('unlocked stickers not in the room can be placed; locked ones wait for hearts', async () => {
  jest.mocked(listRoomStickers).mockResolvedValue([]);
  await render(<RoomEditor householdId="home" />);
  expect(await screen.findByText('아직 놓은 스티커가 없어요. 아래 모은 스티커를 눌러 놓아 보세요.')).toBeTruthy();
  expect(await screen.findByRole('button', { name: '액자 놓기' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '화분 놓기' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '스탠드 놓기' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '소파 놓기' })).toBeNull();
  expect(screen.getByText('아직 열리지 않은 스티커 1개는 하트를 모으면 열려요.')).toBeTruthy();

  jest.mocked(placeSticker).mockResolvedValue({ household_id: 'home', sticker_id: 'frame', x: 50, y: 70, flipped: false, version: 1 });
  await fireEvent.press(screen.getByRole('button', { name: '액자 놓기' }));
  expect(placeSticker).toHaveBeenCalledWith({ householdId: 'home', stickerId: 'frame', x: 50, y: 70 }, 'request-1');
  expect(await screen.findByText('액자 스티커를 놓았어요. 방에서 골라 자리를 옮길 수 있어요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '액자, 가운데 아래, 놓은 사람 나' })).toBeTruthy();
  expect(screen.getByRole('header', { name: '고른 스티커: 액자' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '액자 놓기' })).toBeNull();
});

test('a sticker at the edge of the room cannot move past it, by a step or a drag', async () => {
  jest.mocked(listRoomStickers).mockResolvedValue([{ ...plant, x: 0, y: 100 }]);
  await render(<RoomEditor householdId="home" />);
  const sticker = await screen.findByRole('button', { name: /^화분, 왼쪽 아래/ });
  await fireEvent(screen.getByLabelText('우리집 꾸민 모습'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 240 } } });
  await action(sticker, 'left');
  await action(sticker, 'down');
  await dragBy(sticker, -60, 80);
  expect(moveSticker).not.toHaveBeenCalled();
  expect(screen.getByRole('header', { name: '고른 스티커: 화분' })).toBeTruthy();

  jest.mocked(moveSticker).mockResolvedValue({ household_id: 'home', sticker_id: 'plant', x: 10, y: 100, flipped: false, version: 4 });
  await action(sticker, 'right');
  expect(moveSticker).toHaveBeenCalledWith({ householdId: 'home', stickerId: 'plant', expectedVersion: 3, x: 10, y: 100, flipped: false },
    'request-1');
});

test('a change from an older view is refused, the room is read again, and the same request is not reused', async () => {
  await render(<RoomEditor householdId="home" />);
  await action(await screen.findByRole('button', { name: /^화분, / }), 'activate');
  jest.mocked(moveSticker).mockRejectedValueOnce({ code: 'PT409', message: 'STICKER_CHANGED' });
  jest.mocked(listRoomStickers).mockResolvedValue([{ ...plant, x: 80, y: 20, version: 4 }]);
  await action(screen.getByRole('button', { name: /^화분, / }), 'right');
  expect(await screen.findByRole('alert')).toHaveTextContent('다른 가족이 먼저 옮겼어요. 방을 다시 불러왔어요.');
  expect(await screen.findByText('오른쪽 위 · 놓은 사람 구성원 other-ac')).toBeTruthy();
  expect(listRoomStickers).toHaveBeenCalledTimes(2);

  // The next try starts from what is saved now.
  jest.mocked(moveSticker).mockResolvedValueOnce({ household_id: 'home', sticker_id: 'plant', x: 90, y: 20, flipped: false, version: 5 });
  await action(screen.getByRole('button', { name: /^화분, / }), 'right');
  expect(moveSticker).toHaveBeenLastCalledWith({ householdId: 'home', stickerId: 'plant', expectedVersion: 4, x: 90, y: 20, flipped: false },
    'request-2');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a room that cannot load says why and loads again on request', async () => {
  jest.mocked(listRoomStickers).mockRejectedValueOnce({ code: '42501', message: 'NOT_MEMBER' });
  await render(<RoomEditor householdId="home" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('이 가족 공간의 방을 볼 수 없어요. 가족 공간을 다시 선택해 주세요.');
  await fireEvent.press(screen.getByRole('button', { name: '방 다시 불러오기' }));
  expect(await screen.findByRole('button', { name: /^화분, / })).toBeTruthy();
});
