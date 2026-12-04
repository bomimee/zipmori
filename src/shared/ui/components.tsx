import { Button as ReusableButton } from '@/components/ui/button';
import { Card as ReusableCard } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Text as ReusableText } from '@/components/ui/text';
import type { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing } from './theme';

export function Screen({ title, children }: { title: string; children: ReactNode }) {
  return <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}><ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text accessibilityRole="header" style={styles.title}>{title}</Text>{children}
  </ScrollView></SafeAreaView>;
}
export function Card({ children }: { children: ReactNode }) { return <ReusableCard style={styles.card}>{children}</ReusableCard>; }
export function Heading({ children }: { children: ReactNode }) { return <Text accessibilityRole="header" style={styles.heading}>{children}</Text>; }
export function Body({ children }: { children: ReactNode }) { return <ReusableText style={styles.body}>{children}</ReusableText>; }
export function StatusMessage({ children }: { children: ReactNode }) {
  // Android supports ARIA role="status", but rejects accessibilityRole="status".
  return <Text role="status" accessibilityLiveRegion="polite">{children}</Text>;
}
export function Button({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return <ReusableButton accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.button, disabled && { opacity: 0.45 }]}><ReusableText style={styles.buttonText}>{label}</ReusableText></ReusableButton>;
}
export type FieldProps = ComponentProps<typeof Input> & { label: string; error?: string; endAdornment?: ReactNode };
export function Field({ label, error, endAdornment, style, ...inputProps }: FieldProps) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><View>
    <Input {...inputProps} accessibilityLabel={label} accessibilityHint={error} style={[styles.input, endAdornment ? { paddingRight: 60 } : undefined, error ? { borderColor: colors.danger } : undefined, style]} />
    {endAdornment && <View style={styles.endAdornment}>{endAdornment}</View>}
  </View>{!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}</View>;
}
export function Feedback({ state, onRetry }: { state: 'loading' | 'empty' | 'error'; onRetry?: () => void }) {
  if (state === 'loading') return <View accessible accessibilityRole="progressbar" accessibilityState={{ busy: true }} accessibilityLabel="불러오는 중"><ActivityIndicator accessible={false} color={colors.primary} /><Body>불러오는 중이에요.</Body></View>;
  return <Card>{state === 'empty' ? <Body>아직 등록된 내용이 없어요.</Body> : <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>불러오지 못했어요. 다시 시도해 주세요.</Text>}{state === 'error' && onRetry && <Button label="다시 시도" onPress={onRetry} />}</Card>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background }, content: { padding: spacing.large, gap: spacing.medium, maxWidth: 640, width: '100%', alignSelf: 'center' },
  title: { fontSize: 28, fontWeight: '700', color: colors.text, marginVertical: spacing.medium },
  heading: { fontSize: 18, fontWeight: '600', color: colors.text },
  card: { padding: spacing.medium, gap: spacing.medium, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border },
  body: { fontSize: 16, lineHeight: 25, color: colors.muted }, label: { fontSize: 15, fontWeight: '600', color: colors.text },
  field: { gap: spacing.small }, input: { minHeight: 48, padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 10, color: colors.text, backgroundColor: colors.surface },
  endAdornment: { position: 'absolute', right: 0, top: 0, bottom: 0, justifyContent: 'center' },
  error: { color: colors.danger, fontSize: 14 }, button: { minHeight: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, borderRadius: 12, padding: 12 },
  buttonText: { color: colors.surface, fontSize: 16, fontWeight: '600' },
});
