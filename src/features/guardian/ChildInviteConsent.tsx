import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Agreement } from '@/features/auth/Agreement';
import { Body, Button, Heading } from '@/shared/ui/components';
import { colors, spacing } from '@/shared/ui/theme';
import { guardianAgreementLabel, guardianConsentNotice } from './guardian';

/**
 * S18-L: the guardian's consent before a 아이 초대. The notice stays readable above the one required check; the
 * invite is made only with the check, and replaces the household's open invite (said before it happens).
 */
export function ChildInviteConsent({ disabled, onAgree, onCancel }: {
  disabled: boolean; onAgree: () => void; onCancel: () => void;
}) {
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');
  const rows: [string, string][] = [
    ['목적', guardianConsentNotice.purpose], ['항목', guardianConsentNotice.items], ['보유 기간', guardianConsentNotice.retention],
  ];
  const agree = () => {
    if (!agreed) return setError('법정대리인 동의에 체크해 주세요.');
    setError('');
    onAgree();
  };
  return <View style={styles.panel}>
    <Heading>아이 초대 만들기</Heading>
    <Body>{guardianConsentNotice.intro}</Body>
    <View style={styles.notice}>
      <Text accessibilityRole="header" style={styles.title}>{guardianConsentNotice.title}</Text>
      {rows.map(([name, value]) => <Text key={name} style={styles.line}><Text style={styles.name}>{name}</Text>{`  ${value}`}</Text>)}
      <Text style={styles.line}>{guardianConsentNotice.refusal}</Text>
      <Text style={styles.line}>{guardianConsentNotice.rights}</Text>
    </View>
    <Body>아이 초대는 만 14세 미만이라고 답한 아이 한 명이 72시간 안에 쓸 수 있어요. 만들면 지금 열려 있는 초대는 더 이상 쓸 수 없어요.</Body>
    <Agreement checked={agreed} label={guardianAgreementLabel} onToggle={() => { setAgreed(!agreed); setError(''); }} />
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    <Button label="동의하고 아이 초대 만들기" disabled={disabled} onPress={agree} />
    <Button variant="outline" label="아이 초대 그만두기" disabled={disabled} onPress={onCancel} />
  </View>;
}

const styles = StyleSheet.create({
  panel: { gap: spacing.small },
  notice: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: spacing.small, gap: 4, backgroundColor: colors.background },
  title: { color: colors.text, fontWeight: '600' },
  line: { color: colors.text, lineHeight: 20 },
  name: { color: colors.muted, fontWeight: '600' },
});
