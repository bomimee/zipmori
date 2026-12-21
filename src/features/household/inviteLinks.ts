import { guardianRefusalMessage } from '@/features/guardian/refusals';

const tokenPattern = /^[a-f0-9]{64}$/i;
const linkPattern = /^zipmori:\/\/\/?invite\?token=([a-f0-9]{64})$/i;
export const inviteCodeAlphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const codePattern = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-?[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/i;

export function normalizeInviteCode(value: unknown): string | null {
  return typeof value === 'string' && codePattern.test(value.trim()) ? value.trim().replace('-', '').toUpperCase() : null;
}

export function normalizeInviteToken(value: unknown): string | null {
  return typeof value === 'string' && tokenPattern.test(value.trim()) ? value.trim().toLowerCase() : null;
}

export function parseInviteInput(value: string): string | null {
  const input = value.trim();
  return normalizeInviteToken(input) ?? normalizeInviteToken(linkPattern.exec(input)?.[1]) ?? normalizeInviteCode(input);
}

export function createInviteLink(token: string): string {
  const normalized = normalizeInviteToken(token);
  if (!normalized) throw new Error('Invalid invite');
  return `zipmori:///invite?token=${normalized}`;
}

export function inviteJoinErrorMessage(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  const refusal = guardianRefusalMessage(error);
  if (refusal) return refusal;
  if (code === 'PT404') return '초대가 만료됐거나 사용할 수 없어요. 관리자에게 새 초대를 요청해 주세요.';
  if (code === 'PT409') return '초대 요청이 충돌했어요. 초대를 다시 열어 주세요.';
  if (code === 'PT422') return '가족 공간 정원이 가득 찼어요. 관리자에게 문의해 주세요.';
  if (code === 'PT429') {
    const seconds = typeof error === 'object' && error !== null && 'retryAfterSeconds' in error ? Number(error.retryAfterSeconds) : NaN;
    return Number.isFinite(seconds) && seconds > 0
      ? `초대 코드 입력 시도가 너무 많아요. 약 ${Math.ceil(seconds / 60)}분 후 다시 시도해 주세요.`
      : '초대 코드 입력 시도가 너무 많아요. 잠시 후 다시 시도해 주세요.';
  }
  if (code === '28000' || code === '42501') return '로그인 상태를 확인하고 초대를 다시 열어 주세요.';
  if (code === '22023') return '초대 링크 또는 8자리 코드를 확인해 주세요.';
  return '참여 결과를 확인하지 못했어요. 네트워크를 확인한 뒤 같은 요청으로 다시 확인해 주세요.';
}

export function isFinalInviteError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error &&
    ['PT403', 'PT404', 'PT409', 'PT422', '28000', '42501', '22023'].includes(String(error.code));
}
