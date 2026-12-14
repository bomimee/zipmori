import { Pressable, Text } from 'react-native';

export const termsLabel = '서비스 이용약관에 동의해요. (필수)';
export const privacyLabel = '개인정보 수집·이용에 동의해요. (필수)';

/** COM001_TermsAgree·PrivacyAgree: one required agreement, as a checkbox. */
export function Agreement({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: () => void }) {
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked }} onPress={onToggle}>
    <Text>{checked ? '✓ ' : '○ '}{label}</Text>
  </Pressable>;
}
