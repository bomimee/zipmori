import { AppState } from 'react-native';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AvatarEditor } from '../AvatarEditor';
import { defaultAvatarStyle, describeAvatar, getMyAvatar, setMyAvatar } from '../avatars';

// Real Reusables components and drawing; only the avatar API is replaced.
jest.setTimeout(30_000);
jest.mock('../avatars', () => ({ ...jest.requireActual('../avatars'), getMyAvatar: jest.fn(), setMyAvatar: jest.fn() }));

const me = '11111111-1111-4111-8111-111111111111';
const chosen = { hair: 'bun', hair_color: 'chestnut', skin: 'fair', outfit: 'sage', accessory: 'ribbon' } as const;
const preview = (style: Parameters<typeof describeAvatar>[0]) => screen.findByRole('image', { name: `내 아바타 미리보기: ${describeAvatar(style)}` });
const button = (name: string) => screen.getByRole('button', { name });

async function show(onSaved = jest.fn()) {
  await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
    <AvatarEditor userId={me} onSaved={onSaved} />
  </SafeAreaProvider>);
  return onSaved;
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
});
afterEach(() => { jest.restoreAllMocks(); });

test('without a saved avatar the default shows, and a choice is saved only on 저장', async () => {
  jest.mocked(getMyAvatar).mockResolvedValue(null);
  jest.mocked(setMyAvatar).mockImplementation(async (style) => style);
  const onSaved = await show();
  const start = defaultAvatarStyle(me);
  await preview(start);
  expect(screen.getByText('아직 기본 모습이에요. 골라서 저장해 보세요.')).toBeTruthy();
  // S22-A: the preview and 저장 stay above the choices, which scroll under them.
  const scroll = screen.getByTestId('pinned-screen-scroll');
  expect(within(scroll).queryByRole('image', { name: `내 아바타 미리보기: ${describeAvatar(start)}` })).toBeNull();
  expect(within(scroll).queryByRole('button', { name: '저장' })).toBeNull();
  expect(within(scroll).getByRole('radio', { name: '단발' })).toBeTruthy();
  expect(within(scroll).getAllByRole('radio')).toHaveLength(25);
  // Saving the default as it is makes it your choice, so 저장 is open before any change.
  expect(button('저장')).toBeEnabled();
  expect(screen.queryByRole('button', { name: '기본 모습으로 되돌리기' })).toBeNull();

  // Each part is a radio group; the current choice is checked and the preview follows a new one.
  const hair = start.hair === 'bob' ? 'long' : 'bob';
  const label = hair === 'bob' ? '단발' : '긴 머리';
  await fireEvent.press(screen.getByRole('radio', { name: label }));
  await fireEvent.press(screen.getByRole('radio', { name: '안경' }));
  const next = { ...start, hair, accessory: 'glasses' } as const;
  await preview(next);
  expect(screen.getByRole('radio', { name: label })).toBeChecked();
  expect(setMyAvatar).not.toHaveBeenCalled();

  jest.mocked(getMyAvatar).mockResolvedValue(next);
  await fireEvent.press(button('저장'));
  await waitFor(() => expect(setMyAvatar).toHaveBeenCalledWith(next));
  expect(await screen.findByText('저장했어요. 모든 가족 공간에서 이 모습으로 보여요.')).toBeTruthy();
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(await screen.findByText('가족에게 이 모습으로 보여요.')).toBeTruthy();
  await waitFor(() => expect(button('저장')).toBeDisabled());
});

test('a saved avatar can go back to the default; a refused save keeps the choice and says why', async () => {
  jest.mocked(getMyAvatar).mockResolvedValue(chosen);
  await show();
  await preview(chosen);
  expect(screen.getByRole('radio', { name: '올림머리' })).toBeChecked();

  await fireEvent.press(screen.getByRole('radio', { name: '하늘' }));
  jest.mocked(setMyAvatar).mockRejectedValueOnce({ code: '22023', message: 'VALIDATION_ERROR' });
  await fireEvent.press(button('저장'));
  expect(await screen.findByRole('alert')).toHaveTextContent('고른 모양을 다시 확인해 주세요.');
  await preview({ ...chosen, outfit: 'sky' });

  jest.mocked(setMyAvatar).mockResolvedValueOnce(null);
  jest.mocked(getMyAvatar).mockResolvedValue(null);
  await fireEvent.press(button('기본 모습으로 되돌리기'));
  await waitFor(() => expect(setMyAvatar).toHaveBeenLastCalledWith(null));
  expect(await screen.findByText('기본 모습으로 되돌렸어요.')).toBeTruthy();
  await preview(defaultAvatarStyle(me));
});

test('if the avatar cannot be read, the screen says so and retries', async () => {
  jest.mocked(getMyAvatar).mockRejectedValueOnce({ code: '42703', message: 'column profiles.avatar_style does not exist' }).mockResolvedValue(chosen);
  await show();
  expect(await screen.findByRole('alert')).toHaveTextContent('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  expect(screen.queryByRole('button', { name: '저장' })).toBeNull();
  await fireEvent.press(button('다시 시도'));
  await preview(chosen);
});
