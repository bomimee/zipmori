import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { Agreement, PrivacyNotice, privacyLabel, privacyNotice, termsLabel } from '../Agreement';

// The app's tsconfig leaves Node's types out (types: react, react-native, jest); Jest still runs in Node.
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync: (file: string, encoding: 'utf8') => string }>('fs');
const { join } = jest.requireActual<{ join: (...parts: string[]) => string }>('path');

// S18-G: a consent to collection states purpose, items, how long, and the right to refuse (개인정보 보호법 제15조제2항).
const line = (name: string, value: string) => `${name}  ${value}`;

test('the email sign-up notice names the password, not what a provider gives', async () => {
  await render(<PrivacyNotice method="email" />);
  expect(screen.getByRole('header', { name: privacyNotice.title })).toBeTruthy();
  expect(screen.getByText(line('목적', privacyNotice.purpose))).toBeTruthy();
  expect(screen.getByText(line('항목', '이메일 주소, 비밀번호, 닉네임'))).toBeTruthy();
  expect(screen.getByText(line('보유 기간', privacyNotice.retention))).toBeTruthy();
  expect(screen.getByText(privacyNotice.refusal)).toBeTruthy();
  expect(screen.queryByText(/회원 식별자/)).toBeNull();
});

test('the social sign-up notice names what the provider gives and no password', async () => {
  await render(<PrivacyNotice method="social" />);
  expect(screen.getByText(line('항목', privacyNotice.items.social))).toBeTruthy();
  expect(screen.getByText(line('보유 기간', privacyNotice.retention))).toBeTruthy();
  expect(screen.getByText(privacyNotice.refusal)).toBeTruthy();
  expect(screen.queryByText(/비밀번호/)).toBeNull();
});

test('the privacy policy draft quotes the same notice the screens show', () => {
  const draft = readFileSync(join(__dirname, '../../../../docs/PRIVACY_POLICY_DRAFT.md'), 'utf8').replace(/\r\n/g, '\n');
  const start = draft.indexOf('\n## 가입 동의 화면 문구\n');
  expect(start).toBeGreaterThan(0);
  const section = draft.slice(start);
  for (const row of [
    `**${privacyNotice.title}**`,
    `| 목적 | ${privacyNotice.purpose} |`,
    `| 항목(이메일 가입) | ${privacyNotice.items.email} |`,
    `| 항목(소셜 가입) | ${privacyNotice.items.social} |`,
    `| 보유 기간 | ${privacyNotice.retention} |`,
    `\n${privacyNotice.refusal}\n`,
    privacyLabel,
  ]) expect(section).toContain(row);
});

// S21-K: on the web the agreement was 20px tall, only its line of text.
test('an agreement is a 48px checkbox that toggles', async () => {
  const onToggle = jest.fn();
  await render(<Agreement checked={false} label={termsLabel} onToggle={onToggle} />);
  const box = screen.getByRole('checkbox', { name: termsLabel });
  expect(box.props.accessibilityState).toMatchObject({ checked: false });
  expect(StyleSheet.flatten(box.props.style)).toEqual(expect.objectContaining({ minHeight: 48 }));
  await fireEvent.press(box);
  expect(onToggle).toHaveBeenCalledTimes(1);
});
