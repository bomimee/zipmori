import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AuthScreen } from '../AuthScreen';
import { AuthProvider } from '../AuthProvider';
import { supabase } from '@/lib/supabase';

jest.setTimeout(30_000);
jest.mock('expo-linking', () => ({ ...jest.requireActual('expo-linking'), createURL: jest.fn(() => 'zipmori://reset-password') }));

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {
  getSession: jest.fn(), onAuthStateChange: jest.fn(),
  signUp: jest.fn(), signInWithPassword: jest.fn(), resetPasswordForEmail: jest.fn(),
} } }));

beforeEach(() => {
  jest.mocked(supabase!.auth.getSession).mockResolvedValue({ data: { session: null }, error: null });
  jest.mocked(supabase!.auth.onAuthStateChange).mockReturnValue({ data: { subscription: { unsubscribe: jest.fn() } } } as never);
  jest.mocked(supabase!.auth.signUp).mockResolvedValue({ data: { user: null, session: null }, error: null });
  jest.mocked(supabase!.auth.signInWithPassword).mockResolvedValue({ data: { user: null, session: null }, error: null } as never);
  jest.mocked(supabase!.auth.resetPasswordForEmail).mockResolvedValue({ data: {}, error: null });
});

async function open() {
  await render(<AuthProvider><AuthScreen /></AuthProvider>);
}

test('passwords start masked, toggle without changing their value, and remask across auth modes', async () => {
  await open();
  const password = 'example-password';
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), password);
  expect(screen.getByLabelText('비밀번호')).toHaveProp('secureTextEntry', true);
  expect(screen.getByLabelText('비밀번호')).toHaveProp('autoComplete', 'current-password');
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 표시' }));
  expect(screen.getByLabelText('비밀번호')).toHaveProp('secureTextEntry', false);
  expect(screen.getByLabelText('비밀번호')).toHaveDisplayValue(password);
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 숨기기' }));
  expect(screen.getByLabelText('비밀번호')).toHaveProp('secureTextEntry', true);
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 표시' }));
  await fireEvent.press(screen.getByRole('button', { name: '처음 오셨나요? 가입하기' }));
  expect(screen.getByLabelText('비밀번호')).toHaveProp('secureTextEntry', true);
  expect(screen.getByLabelText('비밀번호')).toHaveProp('autoComplete', 'new-password');
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 표시' }));
  expect(screen.getByLabelText('비밀번호')).toHaveProp('secureTextEntry', false);
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호를 잊으셨나요?' }));
  expect(screen.queryByLabelText('비밀번호')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '이미 계정이 있나요? 로그인' }));
  expect(screen.getByLabelText('비밀번호')).toHaveProp('secureTextEntry', true);
  expect(screen.getByLabelText('비밀번호')).toHaveDisplayValue(password);
});

test('signup success announces confirmation without an invalid Android accessibilityRole and allows login', async () => {
  await open();
  await fireEvent.press(screen.getByRole('button', { name: '처음 오셨나요? 가입하기' }));
  await fireEvent.changeText(screen.getByLabelText('이름'), '테스트');
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'member@example.com');
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'example-password');
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(screen.getByRole('button', { name: '가입하기' }));
  expect(supabase!.auth.signUp).toHaveBeenCalledWith({
    email: 'member@example.com', password: 'example-password', options: { data: { display_name: '테스트' } },
  });
  const confirmation = await screen.findByRole('status');
  expect(confirmation).toHaveTextContent('가입 확인 메일을 보냈어요. 메일의 링크를 열어 주세요.');
  // accessibilityRole="status" is accepted by TS/Jest but throws in Android's native enum.
  expect(confirmation.props.accessibilityRole).toBeUndefined();
  expect(confirmation).toHaveProp('accessibilityLiveRegion', 'polite');
  await fireEvent.press(screen.getByRole('button', { name: '이미 계정이 있나요? 로그인' }));
  expect(screen.queryByRole('status')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  await waitFor(() => expect(supabase!.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'member@example.com', password: 'example-password' }));
});

test('reset email success uses the same native-safe status announcement', async () => {
  await open();
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호를 잊으셨나요?' }));
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'member@example.com');
  await fireEvent.press(screen.getByRole('button', { name: '재설정 메일 보내기' }));
  const status = await screen.findByRole('status');
  expect(status).toHaveTextContent('비밀번호 재설정 메일을 보냈어요.');
  expect(status.props.accessibilityRole).toBeUndefined();
});
