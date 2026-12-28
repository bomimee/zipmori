import type { Session } from '@supabase/supabase-js';
import { AppState, StyleSheet } from 'react-native';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { listMemberAvatars } from '@/features/avatar/avatars';
import { useAuth } from '@/features/auth/AuthProvider';
import { listHouseholds } from '@/features/household/household';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { MemberNamesProvider } from '@/features/household/MemberNames';
import { readHouseholdSelection } from '@/features/household/selectionStorage';
import { listMemberProfiles, profilePhotoUrl } from '@/features/profile/profile';
import { Screen } from '@/shared/ui/components';
import { HomeProfile } from '../HomeProfile';

// The real providers: profiles and avatars are read separately, and a photo that cannot be shown leaves the avatar.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/household/household', () => ({ ...jest.requireActual('@/features/household/household'), listHouseholds: jest.fn() }));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn(), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/features/profile/profile', () => ({ ...jest.requireActual('@/features/profile/profile'), listMemberProfiles: jest.fn(), profilePhotoUrl: jest.fn() }));
jest.mock('@/features/avatar/avatars', () => ({ ...jest.requireActual('@/features/avatar/avatars'), listMemberAvatars: jest.fn() }));

const me = '11111111-1111-4111-8111-111111111111';
const dad = '22222222-2222-4222-8222-222222222222';
const home = { id: '33333333-3333-4333-8333-333333333333', name: '우리 가족', version: 1 };
const hidden = { includeHiddenElements: true };
const profiles = (mine: string | null) => [
  { user_id: dad, display_name: '아빠', avatar_path: `${dad}/p.jpg` }, { user_id: me, display_name: '엄마', avatar_path: mine },
];

async function show(name = home.name) {
  const onPress = jest.fn();
  await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
    <HouseholdProvider><MemberNamesProvider><Screen title="집모리" trailing={<HomeProfile householdName={name} me={me} onPress={onPress} />}>{null}</Screen></MemberNamesProvider></HouseholdProvider>
  </SafeAreaProvider>);
  return { onPress, button: screen.getByRole('button', { name: `${name}, 내 프로필` }) };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.mocked(useAuth).mockReturnValue({ configured: true, loading: false, session: { user: { id: me } } as Session, refresh: jest.fn() });
  jest.mocked(listHouseholds).mockResolvedValue([home]);
  jest.mocked(readHouseholdSelection).mockResolvedValue(home.id);
  jest.mocked(listMemberProfiles).mockResolvedValue(profiles(null));
  jest.mocked(listMemberAvatars).mockResolvedValue([]);
  jest.mocked(profilePhotoUrl).mockImplementation(async (path) => (path?.endsWith('/gone.jpg') ? null : `https://signed/${path}`));
});
afterEach(() => { jest.restoreAllMocks(); });

test("S24-A the household's name and my face end the title's line and lead to my profile; a long name keeps to one line", async () => {
  const long = '아주 긴 이름을 가진 우리 가족 공간의 이름은 한 줄에 다 들어가지 않아요';
  const { onPress, button } = await show(long);
  const title = screen.getByRole('header', { name: '집모리' });
  // The app's name comes first on that line, the household and the face after it.
  expect(title.parent!.children.length).toBe(2);
  expect(title.parent!.children[0]).toBe(title);
  expect(within(title.parent!).getByRole('button', { name: `${long}, 내 프로필` })).toBe(button);
  expect(within(button).getByText(long).props.numberOfLines).toBe(1);
  // The name gives way to the app's name, which stays whole.
  expect([title, button].map((node) => StyleSheet.flatten(node.props.style).flexShrink)).toEqual([0, 1]);
  await fireEvent.press(button);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('S18-J the face is the photo I show, not that of another member; one that cannot be loaded leaves my avatar', async () => {
  jest.mocked(listMemberProfiles).mockResolvedValue(profiles(`${me}/p.jpg`));
  const { button } = await show();
  const photo = await waitFor(() => within(button).getByTestId('member-photo', hidden));
  expect(photo.props.source).toEqual({ uri: `https://signed/${me}/p.jpg` });
  // S22-A: shrunk while decoding, or Android leaves a large phone photo undrawn.
  expect(photo.props.resizeMethod).toBe('resize');
  // Decoration beside the button's own words.
  expect(photo.props['aria-hidden']).toBe(true);
  expect(photo.props.accessible).toBe(false);
  expect(screen.getAllByTestId('member-photo', hidden)).toHaveLength(1);
  await fireEvent(photo, 'error');
  expect(screen.queryByTestId('member-photo', hidden)).toBeNull();
  expect(JSON.stringify(screen.toJSON())).toContain('RNSVG');
});

test('S21-B without a photo, with one that cannot be signed, or on a server without avatars the face is an avatar', async () => {
  for (const mine of [null, `${me}/gone.jpg`]) {
    jest.mocked(listMemberProfiles).mockResolvedValue(profiles(mine));
    jest.mocked(listMemberAvatars).mockRejectedValue({ code: 'PGRST202', message: 'Could not find the function' });
    await show();
    await waitFor(() => expect(profilePhotoUrl).toHaveBeenCalledWith(`${dad}/p.jpg`));
    expect(screen.queryByTestId('member-photo', hidden)).toBeNull();
    expect(JSON.stringify(screen.toJSON())).toContain('RNSVG');
    await screen.unmount();
  }
});
