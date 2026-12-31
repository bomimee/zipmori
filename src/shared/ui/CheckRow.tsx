import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { a11yState } from './a11y';
import { CheckMark } from './CheckMark';
import { colors } from './theme';

/**
 * One thing of a shopping list as a wide checkbox: checked means bought (S23-G), or that it will be marked so (S24-L).
 * It is read as "우유 샀어요" with what the second line says, so the box alone tells a screen reader what checking it
 * means. `strike`: a checked one is over and done with, and is crossed out. `leading` (S24-Q): a picture before the
 * name, hidden from screen readers.
 */
export function CheckRow({ title, detail, checked, strike = false, leading, disabled, onPress }: {
  title: string; detail: string; checked: boolean; strike?: boolean; leading?: ReactNode; disabled: boolean; onPress: () => void;
}) {
  // h-auto: as in ListRow, on the web the size classes of the Reusables button would otherwise beat the row's own height.
  // That it is off is said by `disabled` alone: the button tells a screen reader from it on the phone and on the web.
  return <Button variant="outline" className="h-auto sm:h-auto" role="checkbox" accessibilityLabel={detail ? `${title} 샀어요, ${detail}` : `${title} 샀어요`}
    {...a11yState({ checked })} disabled={disabled} onPress={onPress} style={[styles.row, disabled && { opacity: 0.45 }]}>
    <View style={[styles.content, !!leading && styles.pictured]}>
      <CheckMark checked={checked} />
      {leading}
      <View style={styles.text}>
        <Text style={[styles.title, checked && strike && styles.struck]}>{title}</Text>
        {!!detail && <Text style={styles.detail}>{detail}</Text>}
      </View>
    </View>
  </Button>;
}

const styles = StyleSheet.create({
  // The look of ListRow, with the box before the text.
  row: {
    height: 'auto', minHeight: 56, justifyContent: 'flex-start', paddingVertical: 12, paddingHorizontal: 12, borderRadius: 12,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
  },
  content: { flexDirection: 'row', alignItems: 'center', gap: 12, flexGrow: 1, flexShrink: 1 },
  // The picture takes from the width of the words, which a narrow phone has little of.
  pictured: { gap: 8 },
  text: { flexShrink: 1, gap: 2 },
  title: { fontSize: 16, fontWeight: '600', color: colors.text },
  struck: { color: colors.muted, textDecorationLine: 'line-through' },
  detail: { fontSize: 14, color: colors.muted },
});
