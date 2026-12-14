import { supabase } from '@/lib/supabase';
import { releaseDevicePush } from '@/features/notifications/devicePush';
import { signOutEverywhere, signOutOfDevice } from '../auth';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: { signOut: jest.fn(), getSession: jest.fn() } } }));
jest.mock('@/features/notifications/devicePush', () => ({ releaseDevicePush: jest.fn() }));

const session = (present: boolean) => ({ data: { session: present ? { user: { id: 'user-1' } } : null }, error: null }) as never;

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(releaseDevicePush).mockResolvedValue(true);
  jest.mocked(supabase!.auth.signOut).mockResolvedValue({ error: null });
  jest.mocked(supabase!.auth.getSession).mockResolvedValue(session(false));
});

test('S17-C sign-out: the push token is turned off first, while the session can still tell the server', async () => {
  expect(await signOutOfDevice()).toEqual({ pushReleased: true });
  expect(jest.mocked(releaseDevicePush).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(supabase!.auth.signOut).mock.invocationCallOrder[0]);
  expect(supabase!.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
});

test('an unreachable server never blocks sign-out; the screen learns pushes may still arrive', async () => {
  jest.mocked(releaseDevicePush).mockResolvedValueOnce(false);
  expect(await signOutOfDevice()).toEqual({ pushReleased: false });
  jest.mocked(releaseDevicePush).mockRejectedValueOnce(new Error('secure store unavailable'));
  expect(await signOutOfDevice()).toEqual({ pushReleased: false });
  // The session removal error matters only when the session is still here.
  jest.mocked(supabase!.auth.signOut).mockResolvedValueOnce({ error: new Error('Network request failed') } as never);
  expect(await signOutOfDevice()).toEqual({ pushReleased: true });
  jest.mocked(supabase!.auth.signOut).mockResolvedValueOnce({ error: new Error('storage unavailable') } as never);
  jest.mocked(supabase!.auth.getSession).mockResolvedValueOnce(session(true));
  await expect(signOutOfDevice()).rejects.toThrow('storage unavailable');
});

test('S18-D withdrawal: every device is signed out, the kept push token goes first, and only a session left here fails', async () => {
  await expect(signOutEverywhere()).resolves.toBeUndefined();
  expect(supabase!.auth.signOut).toHaveBeenCalledWith({ scope: 'global' });
  expect(jest.mocked(releaseDevicePush).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(supabase!.auth.signOut).mock.invocationCallOrder[0]);
  // The server already forgot the account's devices, so a failed release does not matter.
  jest.mocked(releaseDevicePush).mockRejectedValueOnce(new Error('Network request failed'));
  await expect(signOutEverywhere()).resolves.toBeUndefined();
  jest.mocked(supabase!.auth.signOut).mockResolvedValueOnce({ error: new Error('Network request failed') } as never);
  jest.mocked(supabase!.auth.getSession).mockResolvedValueOnce(session(true));
  await expect(signOutEverywhere()).rejects.toThrow('Network request failed');
  jest.mocked(supabase!.auth.signOut).mockRejectedValueOnce(new Error('offline'));
  jest.mocked(supabase!.auth.getSession).mockResolvedValueOnce(session(true));
  await expect(signOutEverywhere()).rejects.toThrow('offline');
});
