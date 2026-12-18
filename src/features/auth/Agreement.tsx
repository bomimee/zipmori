import { Pressable, StyleSheet, Text, View } from 'react-native';
import { a11yState } from '@/shared/ui/a11y';
import { colors, spacing } from '@/shared/ui/theme';

export const termsLabel = '서비스 이용약관에 동의해요. (필수)';
export const privacyLabel = '개인정보 수집·이용에 동의해요. (필수)';
export const allAgreementsLabel = '이용약관과 개인정보 수집·이용에 모두 동의해요.';

/** COM001_TermsAgree·PrivacyAgree: one required agreement, as a checkbox. */
export function Agreement({ checked, label, onToggle, strong = false }: { checked: boolean; label: string; onToggle: () => void; strong?: boolean }) {
  // minHeight: a text-only Pressable is only as tall as its line (20px); every touch target is at least 48 (S21-K).
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={label} {...a11yState({ checked })} onPress={onToggle} style={styles.agreement}>
    <Text style={strong ? styles.strong : undefined}>{checked ? '✓ ' : '○ '}{label}</Text>
  </Pressable>;
}

/**
 * S18-I: one check for every agreement on the screen. It is checked only while all of them are, and sets or clears them
 * together; the separate checks stay below it, so each one can still be read and changed alone.
 */
export function AgreeAll({ checked, onChange }: { checked: readonly boolean[]; onChange: (all: boolean) => void }) {
  const all = checked.every(Boolean);
  return <Agreement strong checked={all} label={allAgreementsLabel} onToggle={() => onChange(!all)} />;
}

/** The email form asks for a password; a social sign-up brings what the provider gives instead. */
export type SignupMethod = 'email' | 'social';

/**
 * What a consent to collection must state (개인정보 보호법 제15조제2항): purpose, items, how long, and the right to
 * refuse with what refusing costs. The privacy policy draft quotes these lines (docs/PRIVACY_POLICY_DRAFT.md).
 */
export const privacyNotice = {
  title: '개인정보 수집·이용 안내',
  purpose: '본인 확인, 로그인, 가족 공간 서비스 제공, 알림',
  items: {
    email: '이메일 주소, 비밀번호, 닉네임',
    social: '로그인 제공자의 회원 식별자, 제공자가 주는 경우 이메일 주소·이름(별명)·프로필 사진 주소, 닉네임',
  } satisfies Record<SignupMethod, string>,
  retention: '회원 탈퇴 때까지. 탈퇴를 요청하면 30일 동안 복구할 수 있게 보관한 뒤 삭제해요.',
  refusal: '동의하지 않을 수 있어요. 다만 이 항목은 서비스 이용에 꼭 필요해서, 동의하지 않으면 가입할 수 없어요.',
};

/** Shown before the privacy agreement, so the account reads what it agrees to. */
export function PrivacyNotice({ method }: { method: SignupMethod }) {
  const rows: [string, string][] = [
    ['목적', privacyNotice.purpose], ['항목', privacyNotice.items[method]], ['보유 기간', privacyNotice.retention],
  ];
  return <View style={styles.notice}>
    <Text accessibilityRole="header" style={styles.title}>{privacyNotice.title}</Text>
    {rows.map(([name, value]) => <Text key={name} style={styles.line}><Text style={styles.name}>{name}</Text>{`  ${value}`}</Text>)}
    <Text style={styles.line}>{privacyNotice.refusal}</Text>
  </View>;
}

const styles = StyleSheet.create({
  agreement: { minHeight: 48, justifyContent: 'center' },
  strong: { color: colors.text, fontWeight: '600' },
  notice: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: spacing.small, gap: 4, backgroundColor: colors.background },
  title: { color: colors.text, fontWeight: '600' },
  line: { color: colors.text, lineHeight: 20 },
  name: { color: colors.muted, fontWeight: '600' },
});
