import type { Session } from '@supabase/supabase-js';
import { AppState } from 'react-native';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useAuth } from '@/features/auth/AuthProvider';
import { listHouseholds } from '@/features/household/household';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { MemberNamesProvider } from '@/features/household/MemberNames';
import { readHouseholdSelection } from '@/features/household/selectionStorage';
import { listMemberProfiles, profilePhotoUrl } from '@/features/profile/profile';
import { FamilyFaces } from '../FamilyFaces';
import { listMemberAvatars } from '../avatars';

// The real providers: names and avatars are read separately, and a failed avatar read leaves the names on screen.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/household/household', () => ({ ...jest.requireActual('@/features/household/household'), listHouseholds: jest.fn() }));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn(), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/features/profile/profile', () => ({ ...jest.requireActual('@/features/profile/profile'), listMemberProfiles: jest.fn(), profilePhotoUrl: jest.fn() }));
jest.mock('../avatars', () => ({ ...jest.requireActual('../avatars'), listMemberAvatars: jest.fn() }));

const me = '11111111-1111-4111-8111-111111111111';
const dad = '22222222-2222-4222-8222-222222222222';
const kid = '44444444-4444-4444-8444-444444444444';
const home = { id: '33333333-3333-4333-8333-333333333333', name: '우리 가족', version: 1 };

async function show() {
  await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
    <HouseholdProvider><MemberNamesProvider><FamilyFaces me={me} /></MemberNamesProvider></HouseholdProvider>
  </SafeAreaProvider>);
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.mocked(useAuth).mockReturnValue({ configured: true, loading: false, session: { user: { id: me } } as Session, refresh: jest.fn() });
  jest.mocked(listHouseholds).mockResolvedValue([home]);
  jest.mocked(readHouseholdSelection).mockResolvedValue(home.id);
  jest.mocked(listMemberProfiles).mockResolvedValue([
    { user_id: me, display_name: '엄마', avatar_path: null }, { user_id: dad, display_name: '아빠', avatar_path: null },
    { user_id: kid, display_name: null, avatar_path: null },
  ]);
});
afterEach(() => { jest.restoreAllMocks(); });

test('every active member shows in joining order, you as 나 and someone without a nickname by account', async () => {
  jest.mocked(listMemberAvatars).mockResolvedValue([
    { user_id: me, avatar_style: { hair: 'bun', hair_color: 'chestnut', skin: 'fair', outfit: 'sage', accessory: 'ribbon' } },
    { user_id: dad, avatar_style: null }, { user_id: kid, avatar_style: null },
  ]);
  await show();
  const list = await screen.findByLabelText('우리 가족');
  expect(within(list).getAllByText(/./).map((node) => node.props.children)).toEqual(['나', '아빠', '구성원 44444444']);
  expect(listMemberAvatars).toHaveBeenCalledWith(home.id);
});

test('a server without avatars still shows the family by name', async () => {
  jest.mocked(listMemberAvatars).mockRejectedValue({ code: 'PGRST202', message: 'Could not find the function' });
  await show();
  const list = await screen.findByLabelText('우리 가족');
  expect(within(list).getByText('아빠')).toBeTruthy();
});

test('S18-J a member who shows a photo appears with it; a photo that cannot be signed or loaded leaves the avatar', async () => {
  jest.mocked(listMemberAvatars).mockResolvedValue([]);
  jest.mocked(listMemberProfiles).mockResolvedValue([
    { user_id: me, display_name: '엄마', avatar_path: `${me}/gone.jpg` }, { user_id: dad, display_name: '아빠', avatar_path: `${dad}/p.jpg` },
    { user_id: kid, display_name: null, avatar_path: null },
  ]);
  jest.mocked(profilePhotoUrl).mockImplementation(async (path) => (path === `${dad}/p.jpg` ? `https://signed/${path}` : null));
  await show();
  expect(await screen.findByLabelText('우리 가족')).toBeTruthy();
  const hidden = { includeHiddenElements: true };
  const photo = await waitFor(() => screen.getByTestId('member-photo', hidden));
  expect(photo.props.source).toEqual({ uri: `https://signed/${dad}/p.jpg` });
  // S22-A: shrunk while decoding, or Android leaves a large phone photo undrawn.
  expect(photo.props.resizeMethod).toBe('resize');
  expect(photo.props['aria-hidden']).toBe(true);
  expect(photo.props.accessible).toBe(false);
  expect(jest.mocked(profilePhotoUrl).mock.calls).toEqual([[`${me}/gone.jpg`], [`${dad}/p.jpg`]]);
  await fireEvent(photo, 'error');
  expect(screen.queryByTestId('member-photo', hidden)).toBeNull();
});
