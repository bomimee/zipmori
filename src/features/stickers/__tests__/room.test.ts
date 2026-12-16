import { supabase } from '@/lib/supabase';
import { clampPercent, describePosition, listRoomStickers, roomErrorMessage, roomLoadErrorMessage } from '../room';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));

const row = (id: string) => ({ sticker_id: id, x: 50, y: 50, flipped: false, placed_by: null, placed_at: '2026-12-16T00:00:00Z',
  updated_by: null, updated_at: '2026-12-16T00:00:00Z', version: 1 });

test('positions read in words by thirds of the room and stay on it', () => {
  expect([describePosition(10, 10), describePosition(50, 10), describePosition(90, 10)]).toEqual(['왼쪽 위', '가운데 위', '오른쪽 위']);
  expect([describePosition(10, 50), describePosition(50, 50), describePosition(90, 50)]).toEqual(['왼쪽 가운데', '가운데', '오른쪽 가운데']);
  expect([describePosition(10, 90), describePosition(50, 90), describePosition(90, 90)]).toEqual(['왼쪽 아래', '가운데 아래', '오른쪽 아래']);
  expect([clampPercent(-10), clampPercent(104), clampPercent(33.6)]).toEqual([0, 100, 34]);
});

test('the room lists only stickers this app can draw, in the server order', async () => {
  jest.mocked(supabase!.rpc).mockResolvedValue({ data: [row('plant'), row('spaceship'), row('cat')], error: null } as never);
  expect((await listRoomStickers('home')).map((sticker) => sticker.sticker_id)).toEqual(['plant', 'cat']);
  expect(supabase!.rpc).toHaveBeenCalledWith('list_room_stickers', { p_household_id: 'home' });
  jest.mocked(supabase!.rpc).mockResolvedValue({ data: null, error: { code: '42501', message: 'NOT_MEMBER' } } as never);
  await expect(listRoomStickers('home')).rejects.toEqual({ code: '42501', message: 'NOT_MEMBER' });
});

test('errors say what happened and that the room was read again when it changed', () => {
  expect(roomErrorMessage({ code: 'PT409', message: 'STICKER_CHANGED' })).toBe('다른 가족이 먼저 옮겼어요. 방을 다시 불러왔어요.');
  expect(roomErrorMessage({ code: 'PT409', message: 'ALREADY_PLACED' })).toBe('이미 방에 있는 스티커예요. 방을 다시 불러왔어요.');
  expect(roomErrorMessage({ code: 'PT409', message: 'STICKER_LOCKED' })).toBe('아직 열리지 않은 스티커예요. 하트를 더 모아 주세요.');
  expect(roomErrorMessage({ code: 'PT404', message: 'NOT_FOUND' })).toBe('이미 스티커북에 들어간 스티커예요. 방을 다시 불러왔어요.');
  expect(roomErrorMessage({ code: '42501', message: 'FORBIDDEN' })).toBe('이 가족 공간의 방을 꾸밀 수 없어요. 가족 공간을 다시 선택해 주세요.');
  expect(roomErrorMessage({ code: 'PGRST202' })).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  expect(roomErrorMessage(new Error('boom'))).toBe('방을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(roomLoadErrorMessage({ code: '42501', message: 'NOT_MEMBER' })).toBe('이 가족 공간의 방을 볼 수 없어요. 가족 공간을 다시 선택해 주세요.');
  expect(roomLoadErrorMessage(new Error('boom'))).toBe('방을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
});
