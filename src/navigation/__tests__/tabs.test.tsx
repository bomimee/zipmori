import type { PropsWithChildren } from 'react';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabLayout from '../../../app/(tabs)/_layout';
import Home from '../../../app/(tabs)';
import Items from '../../../app/(tabs)/items';
import Tasks from '../../../app/(tabs)/tasks';
import Shopping from '../../../app/(tabs)/shopping';
import Family from '../../../app/(tabs)/family';
import { AuthProvider } from '../../features/auth/AuthProvider';
import { HouseholdProvider } from '../../features/household/HouseholdProvider';

jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ getInitialSession: jest.fn().mockResolvedValue({ user: { id: 'synthetic-account' } }) }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })) } } }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  listHouseholds: jest.fn().mockResolvedValue([{ id: 'synthetic-home', name: '우리 가족', version: 1 }]),
  listHouseholdMembers: jest.fn().mockResolvedValue([]),
}));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));

function TestViewport({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{
    frame: { x: 0, y: 0, width: 390, height: 844 },
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
  }}><AuthProvider><HouseholdProvider>{children}</HouseholdProvider></AuthProvider></SafeAreaProvider>;
}

test('the actual five-tab layout opens each screen and returns home', async () => {
  await renderRouter({
    '(tabs)/_layout': TabLayout,
    '(tabs)/index': Home,
    '(tabs)/items': Items,
    '(tabs)/tasks': Tasks,
    '(tabs)/shopping': Shopping,
    '(tabs)/family': Family,
  }, { initialUrl: '/', wrapper: TestViewport });

  expect(screen).toHavePathname('/');
  await screen.findByRole('header', { name: '집모리' });
  const destinations = [
    ['물건', '/items', '물건'],
    ['할 일', '/tasks', '할 일'],
    ['장보기', '/shopping', '장보기'],
    ['가족', '/family', '가족'],
    ['홈', '/', '집모리'],
  ] as const;
  for (const [label, pathname, heading] of destinations) {
    await fireEvent.press(screen.getByText(label));
    await waitFor(() => {
      expect(screen).toHavePathname(pathname);
      expect(screen.getByRole('header', { name: heading })).toBeTruthy();
    });
  }
});
