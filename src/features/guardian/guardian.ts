import { supabase } from '@/lib/supabase';
import { createHouseholdRequestId, inviteCredentials, type HouseholdInvite } from '@/features/household/household';
import { privacyNotice } from '@/features/auth/Agreement';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';
import { guardianRefusalMessage } from './refusals';

export { guardianRefusalMessage };

// S18-L: 만 14세 미만 가입 (개인정보 보호법 제22조의2, user decision 2026-12-21: 가구 안 보호자 승인, 방식 A).
// Every account answers once whether it is under 14. A child joins through a 아이 초대 that a household admin aged 14
// or over makes after agreeing to the consent below; the server records the consent when the child uses it.

export type AgeGroup = 'UNDER_14' | 'AT_LEAST_14';
export type AgeAnswer = {
  age_group: AgeGroup | null;
  guardian_consented_at: string | null;
  /** While a child waits for a guardian: when the account is deleted without consent (S18-L-C, migration 32). */
  delete_after?: string | null;
};
/** What the app shows over everything: the question, the wait for a guardian, or nothing. */
export type AgeStep = 'ask' | 'wait' | 'open';

/** How long a child waits for a guardian's consent before the account is deleted (migration 32). */
export const guardianConsentWaitDays = 7;

/** The consent text's version. The server refuses any other (CONSENT_OUTDATED); a new text needs a new migration. */
export const guardianConsentVersion = '2026-12-21';

export const ageChoices = [
  { value: 'AT_LEAST_14', label: '만 14세 이상' },
  { value: 'UNDER_14', label: '만 14세 미만' },
] as const satisfies readonly { value: AgeGroup; label: string }[];

/**
 * What the guardian reads before making a 아이 초대: what a consent must state (제15조제2항: purpose, items, how long,
 * the right to refuse and what refusing costs) for the child, and what the guardian can ask later. The privacy policy
 * draft quotes these lines (docs/PRIVACY_POLICY_DRAFT.md).
 */
export const guardianConsentNotice = {
  title: '만 14세 미만 아이의 개인정보 수집·이용 동의 (법정대리인)',
  intro: '만 14세 미만 아이가 집모리를 쓰려면 법정대리인(부모 등)의 동의가 필요해요. 이 초대로 들어오는 아이의 개인정보를 아래처럼 처리해요.',
  purpose: privacyNotice.purpose,
  items: `이메일로 가입하면 ${privacyNotice.items.email}. 소셜 로그인으로 가입하면 ${privacyNotice.items.social}.`,
  retention: `${privacyNotice.retention} 동의 기록(동의한 보호자 계정, 동의 시각, 안내의 판)은 아이 계정이 있는 동안 보관해요.`,
  refusal: '동의하지 않을 수 있어요. 동의하지 않으면 아이는 집모리 가족 공간에 참여할 수 없어요.',
  rights: '법정대리인은 아이의 개인정보 열람·정정·삭제·처리 정지와 동의 철회를 요청할 수 있어요.',
};
export const guardianAgreementLabel = '나는 이 초대로 들어올 아이의 법정대리인(부모 등)이고, 위 내용에 동의해요. (필수)';

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/** Ask until answered; an answer of under 14 waits for a guardian's consent. */
export function ageStep(answer: AgeAnswer | null): AgeStep {
  if (!answer) return 'open';
  if (!answer.age_group) return 'ask';
  return answer.age_group === 'UNDER_14' && !answer.guardian_consented_at ? 'wait' : 'open';
}

/** The caller's answer, or null when the server has no S18-L yet (migration 31): then the app asks nothing. */
export async function getMyAgeGroup(): Promise<AgeAnswer | null> {
  const { data, error } = await requireSupabase().rpc('get_my_age_group');
  if (errorCode(error) === 'PGRST202') return null;
  if (error) throw error;
  return data as AgeAnswer;
}

/** Saved once; the same answer again is accepted, another is refused (AGE_GROUP_FIXED). */
export async function setMyAgeGroup(ageGroup: AgeGroup): Promise<AgeAnswer> {
  const { data, error } = await requireSupabase().rpc('set_my_age_group', { p_age_group: ageGroup });
  if (error) throw error;
  return data as AgeAnswer;
}

/** A 아이 초대: the household's open invite is replaced by one carrying the guardian's consent to this version. */
export async function issueChildInvite(householdId: string, requestId = createHouseholdRequestId()): Promise<HouseholdInvite> {
  const { token, code } = await inviteCredentials();
  const { data, error } = await requireSupabase().rpc('issue_household_child_invite', {
    p_request_id: requestId, p_household_id: householdId, p_token: token, p_code: code, p_consent_version: guardianConsentVersion,
  });
  if (error) throw error;
  return { ...(data as Omit<HouseholdInvite, 'token' | 'code'>), token, code };
}

export function guardianErrorMessage(error: unknown): string {
  const refusal = guardianRefusalMessage(error);
  if (refusal) return refusal;
  const message = errorText(error);
  if (errorCode(error) === 'PGRST202') return '아이 초대는 서버 업데이트 뒤에 쓸 수 있어요.';
  if (message === 'CONSENT_OUTDATED') return '동의 안내가 바뀌었어요. 앱을 업데이트한 뒤 다시 시도해 주세요.';
  if (message === 'AGE_GROUP_FIXED') return '나이는 이미 정해져 있어 바꿀 수 없어요. 잘못 골랐다면 운영자에게 문의해 주세요.';
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  if (code === '42501') return '가족 공간 관리자만 할 수 있어요. 가족 정보를 새로 확인해 주세요.';
  if (code === 'PT422') return '가족 공간 정원이 가득 찼어요. 구성원을 확인해 주세요.';
  if (code === '22023') return '입력한 값을 다시 확인해 주세요.';
  if (code === 'PT409') return '다른 요청과 겹쳤어요. 화면을 새로 확인해 주세요.';
  return '요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
