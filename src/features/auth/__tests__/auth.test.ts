import { authErrorMessage } from '../auth';

describe('auth error mapping', () => {
  it('does not expose provider error details', () => {
    expect(authErrorMessage(new Error('Invalid login credentials'))).toBe('이메일 또는 비밀번호를 확인해 주세요.');
    expect(authErrorMessage(new Error('some internal provider detail'))).toBe('요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
  });
});
