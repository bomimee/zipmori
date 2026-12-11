import { authErrorMessage, validateEmail, validateNewPassword } from '../auth';

describe('auth error mapping', () => {
  it('does not expose provider error details', () => {
    expect(authErrorMessage(new Error('Invalid login credentials'))).toBe('이메일 또는 비밀번호를 확인해 주세요.');
    expect(authErrorMessage(new Error('some internal provider detail'))).toBe('요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
  });

  it('answers a refused password with the sign-up rule', () => {
    expect(authErrorMessage(new Error('Password should be at least 6 characters'))).toBe('사용할 수 없는 비밀번호예요. 비밀번호는 10~128자로 입력해 주세요.');
  });
});

describe('COM-001 field rules', () => {
  it('accepts a trimmed name@domain.tld email up to 254 characters', () => {
    expect(validateEmail(' member@example.com ')).toBeUndefined();
    const longest = `${'a'.repeat(64)}@${'b'.repeat(185)}.com`;
    expect(longest).toHaveLength(254);
    expect(validateEmail(longest)).toBeUndefined();
    expect(validateEmail(`a${longest}`)).toBe('이메일을 확인해 주세요.');
    for (const bad of ['', 'member', 'member@', '@example.com', 'member@example', 'mem ber@example.com', 'a@b@c.com']) {
      expect(validateEmail(bad)).toBe('이메일을 확인해 주세요.');
    }
  });

  it('takes a new password of 10~128 characters, counted as characters', () => {
    expect(validateNewPassword('123456789')).toBe('비밀번호는 10~128자로 입력해 주세요.');
    expect(validateNewPassword('1234567890')).toBeUndefined();
    expect(validateNewPassword('p'.repeat(128))).toBeUndefined();
    expect(validateNewPassword('p'.repeat(129))).toBe('비밀번호는 10~128자로 입력해 주세요.');
    expect(validateNewPassword('🔒'.repeat(10))).toBeUndefined();
    expect(validateNewPassword('🔒'.repeat(9))).toBe('비밀번호는 10~128자로 입력해 주세요.');
  });
});
