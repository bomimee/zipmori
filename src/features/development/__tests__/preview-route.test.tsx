import { render, screen } from '@testing-library/react-native';
import UIPreview from '../../../../app/ui-preview';

jest.mock('expo-router', () => ({ Redirect: jest.fn(() => null) }));

test('production route redirects and never renders the developer gallery', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, '__DEV__');
  try {
    Object.defineProperty(globalThis, '__DEV__', { configurable: true, writable: true, value: false });
    await render(<UIPreview />);
    expect(screen.queryByRole('header', { name: 'UI 상태 확인' })).toBeNull();
    const { Redirect } = jest.requireMock('expo-router');
    expect(Redirect).toHaveBeenCalledWith(expect.objectContaining({ href: '/' }), undefined);
  } finally {
    if (previous) Object.defineProperty(globalThis, '__DEV__', previous);
    else Reflect.deleteProperty(globalThis, '__DEV__');
  }
});
