import { getRandomBytesAsync, randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { privacyNotice } from '@/features/auth/Agreement';
import { householdErrorMessage, joinHousehold } from '@/features/household/household';
import { inviteJoinErrorMessage, isFinalInviteError } from '@/features/household/inviteLinks';
import {
  ageStep, getMyAgeGroup, guardianConsentNotice, guardianConsentVersion, guardianConsentWaitDays, guardianErrorMessage, issueChildInvite,
  setMyAgeGroup,
} from '../guardian';

// S18-L: the age answer, the 아이 초대 and the messages for the server's refusals (migration 31).
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync: (file: string, encoding: 'utf8') => string }>('fs');
const { join } = jest.requireActual<{ join: (...parts: string[]) => string }>('path');
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(), getRandomBytesAsync: jest.fn() }));

const rpc = () => jest.mocked(supabase!.rpc);
beforeEach(() => jest.resetAllMocks());

test('the gate asks until answered, waits for a child without consent, and stays out when the server has no S18-L', () => {
  expect(ageStep(null)).toBe('open');
  expect(ageStep({ age_group: null, guardian_consented_at: null })).toBe('ask');
  expect(ageStep({ age_group: 'UNDER_14', guardian_consented_at: null })).toBe('wait');
  expect(ageStep({ age_group: 'UNDER_14', guardian_consented_at: '2026-12-21T03:00:00Z' })).toBe('open');
  expect(ageStep({ age_group: 'AT_LEAST_14', guardian_consented_at: null })).toBe('open');
});

test('reading and saving the answer use their commands; a server without them answers null', async () => {
  rpc().mockResolvedValueOnce({ data: { age_group: null, guardian_consented_at: null }, error: null } as never);
  expect(await getMyAgeGroup()).toEqual({ age_group: null, guardian_consented_at: null });
  expect(rpc()).toHaveBeenLastCalledWith('get_my_age_group');
  rpc().mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } } as never);
  expect(await getMyAgeGroup()).toBeNull();
  rpc().mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'NOT_SIGNED_IN' } } as never);
  await expect(getMyAgeGroup()).rejects.toMatchObject({ code: '42501' });

  rpc().mockResolvedValueOnce({ data: { age_group: 'UNDER_14', guardian_consented_at: null }, error: null } as never);
  expect(await setMyAgeGroup('UNDER_14')).toEqual({ age_group: 'UNDER_14', guardian_consented_at: null });
  expect(rpc()).toHaveBeenLastCalledWith('set_my_age_group', { p_age_group: 'UNDER_14' });
  rpc().mockResolvedValueOnce({ data: null, error: { code: 'PT409', message: 'AGE_GROUP_FIXED' } } as never);
  const fixed = await setMyAgeGroup('AT_LEAST_14').catch((error: unknown) => error);
  expect(guardianErrorMessage(fixed)).toBe('나이는 이미 정해져 있어 바꿀 수 없어요. 잘못 골랐다면 운영자에게 문의해 주세요.');
});

test('a 아이 초대 sends fresh credentials with the consent version the app shows', async () => {
  jest.mocked(randomUUID).mockReturnValue('12345678-1234-4234-8234-123456789012');
  jest.mocked(getRandomBytesAsync).mockResolvedValue(Uint8Array.from({ length: 40 }, (_, index) => index));
  rpc().mockResolvedValue({ data: { household_id: 'home', invite_id: 'invite', expires_at: '2026-12-24T00:00:00Z' }, error: null } as never);
  const invite = await issueChildInvite('home');
  expect(invite).toEqual({ household_id: 'home', invite_id: 'invite', expires_at: '2026-12-24T00:00:00Z',
    token: '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f', code: '23456789' });
  expect(rpc()).toHaveBeenLastCalledWith('issue_household_child_invite', {
    p_request_id: '12345678-1234-4234-8234-123456789012', p_household_id: 'home',
    p_token: invite.token, p_code: invite.code, p_consent_version: '2026-12-21',
  });
  rpc().mockResolvedValueOnce({ data: null, error: { code: 'PT403', message: 'GUARDIAN_AGE_REQUIRED' } } as never);
  expect(guardianErrorMessage(await issueChildInvite('home').catch((error: unknown) => error))).toBe('만 14세 이상인 관리자만 아이 초대를 만들 수 있어요.');
  expect(guardianErrorMessage({ code: '22023', message: 'CONSENT_OUTDATED' })).toBe('동의 안내가 바뀌었어요. 앱을 업데이트한 뒤 다시 시도해 주세요.');
  expect(guardianErrorMessage({ code: 'PGRST202', message: 'Could not find the function' })).toBe('아이 초대는 서버 업데이트 뒤에 쓸 수 있어요.');
  expect(guardianErrorMessage({ code: '42501', message: 'FORBIDDEN' })).toBe('가족 공간 관리자만 할 수 있어요. 가족 정보를 새로 확인해 주세요.');
});

test('the app sends the version the server checks', () => {
  const migration = readFileSync(join(__dirname, '../../../../supabase/migrations/20261221000100_guardian_consent.sql'), 'utf8');
  expect(migration).toContain(`select '${guardianConsentVersion}'::text;`);
});

test('the app says the wait the server keeps before deleting an account without consent (S18-L-C)', () => {
  const migration = readFileSync(join(__dirname, '../../../../supabase/migrations/20261221000200_unconsented_child_cleanup.sql'), 'utf8');
  expect(migration).toContain(`select interval '${guardianConsentWaitDays} days';`);
});

test('the guardian reads what a consent must state, for both ways a child can sign up', () => {
  expect(guardianConsentNotice.purpose).toBe(privacyNotice.purpose);
  expect(guardianConsentNotice.items).toContain(privacyNotice.items.email);
  expect(guardianConsentNotice.items).toContain(privacyNotice.items.social);
  expect(guardianConsentNotice.retention).toContain(privacyNotice.retention);
  expect(guardianConsentNotice.refusal).toMatch(/동의하지 않을 수 있어요.+참여할 수 없어요/);
  // The privacy policy draft quotes the same lines.
  const draft = readFileSync(join(__dirname, '../../../../docs/PRIVACY_POLICY_DRAFT.md'), 'utf8').replace(/\r\n/g, '\n');
  for (const line of [guardianConsentNotice.title, guardianConsentNotice.intro, guardianConsentNotice.refusal, guardianConsentNotice.rights]) {
    expect(draft).toContain(line);
  }
});

test('refusals by age or consent read as such on both join paths and stop the retry', async () => {
  // The code path returns the refusal as a value with its reason; the link path raises it with the reason as message.
  rpc().mockResolvedValueOnce({ data: { error_code: 'PT403', reason: 'GUARDIAN_CONSENT_REQUIRED' }, error: null } as never);
  const byCode = await joinHousehold('ABCD-2345', 'request').catch((error: unknown) => error);
  expect(byCode).toEqual({ code: 'PT403', retryAfterSeconds: undefined, message: 'GUARDIAN_CONSENT_REQUIRED' });
  expect(inviteJoinErrorMessage(byCode)).toBe('만 14세 미만은 보호자가 만든 아이 초대로만 참여할 수 있어요. 가족 공간 관리자에게 아이 초대를 부탁해 주세요.');
  expect(isFinalInviteError(byCode)).toBe(true);
  rpc().mockResolvedValueOnce({ data: null, error: { code: 'PT403', message: 'CHILD_INVITE' } } as never);
  const byLink = await joinHousehold('a'.repeat(64), 'request').catch((error: unknown) => error);
  expect(inviteJoinErrorMessage(byLink)).toBe('만 14세 미만 아이를 위한 초대예요. 관리자에게 보통 초대를 요청해 주세요.');
  expect(inviteJoinErrorMessage({ code: 'PT403', message: 'AGE_GROUP_REQUIRED' })).toBe('먼저 나이를 확인해 주세요. 앱을 다시 열면 확인 화면이 나와요.');
  expect(inviteJoinErrorMessage({ code: 'PT404', message: 'INVITE_UNAVAILABLE' })).toBe('초대가 만료됐거나 사용할 수 없어요. 관리자에게 새 초대를 요청해 주세요.');
  expect(householdErrorMessage({ code: 'PT403', message: 'GUARDIAN_CONSENT_REQUIRED' }))
    .toBe('만 14세 미만은 보호자 동의를 받은 뒤 가족 공간을 만들 수 있어요. 보호자가 만든 아이 초대로 먼저 참여해 주세요.');
});
