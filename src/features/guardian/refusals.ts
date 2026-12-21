import { errorCode, errorText } from '@/shared/errors';

// S18-L: kept apart from guardian.ts so the household module can use it without importing that one back.
/** The server's PT403 reasons (link path: the message; code path: `reason`, passed on as the message). */
export function guardianRefusalMessage(error: unknown): string | undefined {
  if (errorCode(error) !== 'PT403') return undefined;
  const reason = errorText(error);
  if (reason === 'GUARDIAN_CONSENT_REQUIRED') return '만 14세 미만은 보호자가 만든 아이 초대로만 참여할 수 있어요. 가족 공간 관리자에게 아이 초대를 부탁해 주세요.';
  if (reason === 'CHILD_INVITE') return '만 14세 미만 아이를 위한 초대예요. 관리자에게 보통 초대를 요청해 주세요.';
  if (reason === 'AGE_GROUP_REQUIRED') return '먼저 나이를 확인해 주세요. 앱을 다시 열면 확인 화면이 나와요.';
  if (reason === 'GUARDIAN_AGE_REQUIRED') return '만 14세 이상인 관리자만 아이 초대를 만들 수 있어요.';
  return '만 14세 미만 보호자 동의 규칙 때문에 처리하지 못했어요.';
}
