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
  // S21-I: the text links are full-size touch targets, not just their 20px of text.
  for (const name of ['처음 오셨나요? 가입하기', '비밀번호를 잊으셨나요?']) {
    expect(screen.getByRole('button', { name }).props.style).toEqual(expect.objectContaining({ minHeight: 48 }));
  }
  await fireEvent.press(screen.getByRole('button', { name: '처음 오셨나요? 가입하기' }));
  expect(screen.getByLabelText('비밀번호')).toHaveProp('secureTextEntry', true);
  expect(screen.getByLabelText('비밀번호')).toHaveProp('autoComplete', 'new-password');
  expect(screen.getByLabelText('비밀번호 확인')).toHaveProp('secureTextEntry', true);
  await fireEvent.press(screen.getAllByRole('button', { name: '비밀번호 표시' })[0]);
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
  await fireEvent.changeText(screen.getByLabelText('닉네임'), '테스트');
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'member@example.com');
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'example-password');
  await fireEvent.changeText(screen.getByLabelText('비밀번호 확인'), 'example-password');
  await fireEvent.press(screen.getByRole('checkbox', { name: '서비스 이용약관에 동의해요. (필수)' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: '개인정보 수집·이용에 동의해요. (필수)' }));
  await fireEvent.press(screen.getByRole('button', { name: '가입하기' }));
  expect(supabase!.auth.signUp).toHaveBeenCalledWith({
    email: 'member@example.com', password: 'example-password', options: { data: { display_name: '테스트', zipmori_terms_agreed_at: expect.any(String) } },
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

test('S18-G: only the sign-up form explains the privacy agreement, with the email items', async () => {
  await open();
  expect(screen.queryByText('개인정보 수집·이용 안내')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '처음 오셨나요? 가입하기' }));
  expect(screen.getByRole('header', { name: '개인정보 수집·이용 안내' })).toBeTruthy();
  expect(screen.getByText('항목  이메일 주소, 비밀번호, 닉네임')).toBeTruthy();
  expect(screen.getByText(/^보유 기간\s+회원 탈퇴 때까지/)).toBeTruthy();
  expect(screen.getByText(/^동의하지 않을 수 있어요/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호를 잊으셨나요?' }));
  expect(screen.queryByText('개인정보 수집·이용 안내')).toBeNull();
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

test('COM-001 sign-up checks every original field rule before calling the server; login still takes an older short password', async () => {
  await open();
  await fireEvent.press(screen.getByRole('button', { name: '처음 오셨나요? 가입하기' }));
  const attempt = async (expected: string) => {
    await fireEvent.press(screen.getByRole('button', { name: '가입하기' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(expected);
  };
  await attempt('닉네임을 입력해 주세요.');
  await fireEvent.changeText(screen.getByLabelText('닉네임'), '가'.repeat(31));
  await attempt('닉네임은 30자 이하로 입력해 주세요.');
  await fireEvent.changeText(screen.getByLabelText('닉네임'), ' 하늘 ');
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'member@example');
  await attempt('이메일을 확인해 주세요.');
  expect(screen.getByLabelText('이메일')).toHaveProp('maxLength', 254);
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'member@example.com');
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'nine-char');
  await attempt('비밀번호는 10~128자로 입력해 주세요.');
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'p'.repeat(129));
  await attempt('비밀번호는 10~128자로 입력해 주세요.');
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'ten-chars!');
  await fireEvent.changeText(screen.getByLabelText('비밀번호 확인'), 'ten-chars?');
  await attempt('두 비밀번호가 같지 않아요. 다시 확인해 주세요.');
  await fireEvent.changeText(screen.getByLabelText('비밀번호 확인'), 'ten-chars!');
  await fireEvent.press(screen.getByRole('checkbox', { name: '서비스 이용약관에 동의해요. (필수)' }));
  await attempt('이용약관과 개인정보 수집·이용에 모두 동의해 주세요.');
  expect(screen.getByRole('checkbox', { name: '서비스 이용약관에 동의해요. (필수)' })).toHaveProp('accessibilityState', { checked: true });
  expect(supabase!.auth.signUp).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('checkbox', { name: '개인정보 수집·이용에 동의해요. (필수)' }));
  await fireEvent.press(screen.getByRole('button', { name: '가입하기' }));
  await waitFor(() => expect(supabase!.auth.signUp).toHaveBeenCalledWith({
    email: 'member@example.com', password: 'ten-chars!', options: { data: { display_name: '하늘', zipmori_terms_agreed_at: expect.any(String) } },
  }));
  await fireEvent.press(screen.getByRole('button', { name: '이미 계정이 있나요? 로그인' }));
  expect(screen.queryByLabelText('비밀번호 확인')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), '');
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('비밀번호를 입력해 주세요.');
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'old-6ch');
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  await waitFor(() => expect(supabase!.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'member@example.com', password: 'old-6ch' }));
});

// S18-I: the email sign-up can agree to both at once, and only the sign-up form shows it.
test('sign-up can agree to all at once, and the all check follows the separate ones', async () => {
  await open();
  expect(screen.queryByRole('checkbox', { name: '이용약관과 개인정보 수집·이용에 모두 동의해요.' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '처음 오셨나요? 가입하기' }));
  await fireEvent.changeText(screen.getByLabelText('닉네임'), '테스트');
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'member@example.com');
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'example-password');
  await fireEvent.changeText(screen.getByLabelText('비밀번호 확인'), 'example-password');
  const all = () => screen.getByRole('checkbox', { name: '이용약관과 개인정보 수집·이용에 모두 동의해요.' });
  const terms = () => screen.getByRole('checkbox', { name: '서비스 이용약관에 동의해요. (필수)' });
  const privacy = () => screen.getByRole('checkbox', { name: '개인정보 수집·이용에 동의해요. (필수)' });
  await fireEvent.press(all());
  expect([all(), terms(), privacy()].map((box) => box.props.accessibilityState.checked)).toEqual([true, true, true]);
  await fireEvent.press(terms());
  expect([all(), terms(), privacy()].map((box) => box.props.accessibilityState.checked)).toEqual([false, false, true]);
  await fireEvent.press(screen.getByRole('button', { name: '가입하기' }));
  expect(await screen.findByText('이용약관과 개인정보 수집·이용에 모두 동의해 주세요.')).toBeTruthy();
  expect(supabase!.auth.signUp).not.toHaveBeenCalled();
  await fireEvent.press(all());
  await fireEvent.press(screen.getByRole('button', { name: '가입하기' }));
  await waitFor(() => expect(supabase!.auth.signUp).toHaveBeenCalledWith({
    email: 'member@example.com', password: 'example-password', options: { data: { display_name: '테스트', zipmori_terms_agreed_at: expect.any(String) } },
  }));
});
