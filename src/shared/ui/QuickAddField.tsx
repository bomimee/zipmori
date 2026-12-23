import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { Button as ReusableButton } from '@/components/ui/button';
import { Text as ReusableText } from '@/components/ui/text';
import { a11yState } from './a11y';
import { Emoji, Field } from './components';
import { colors, spacing } from './theme';

type Props = {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  /** The add button or the keyboard's done key, pressed with something typed. */
  onAdd: () => void;
  /** The add button's name in full; it shows only "추가". */
  addLabel: string;
  placeholder?: string;
  error?: string;
  /** What the last add did, e.g. "… 추가했어요". */
  notice?: string;
  busy?: boolean;
  maxLength?: number;
};

// On the web the Reusables button's own size classes beat `style` (S21-O), so the size is a class as well.
const addClass = 'h-12 sm:h-12 px-4';
// Room for the 64 wide button (two letters and 16 on each side) and a gap, so long text never runs under it. A plain
// object on purpose: on the web a StyleSheet style becomes a class that loses to the input's own `px-3`, while an
// inline style wins.
const inputRoom = { paddingRight: 72 };

/**
 * S23-B: one line and an add button, for adding things one after another. The done key adds and leaves the keyboard
 * open for the next line; on an empty line it closes the keyboard instead. Nothing can be added from an empty line.
 */
export function QuickAddField({ label, value, onChangeText, onAdd, addLabel, placeholder, error, notice, busy = false, maxLength }: Props) {
  const blank = !value.trim();
  const disabled = blank || busy;
  return <View style={styles.box}>
    <Field label={label} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.muted} error={error}
      maxLength={maxLength} returnKeyType="done" submitBehavior="submit" blurOnSubmit={false} style={inputRoom}
      onSubmitEditing={() => { if (blank) Keyboard.dismiss(); else onAdd(); }}
      endAdornment={<ReusableButton className={addClass} accessibilityRole="button" accessibilityLabel={addLabel} {...a11yState({ disabled, busy })}
        disabled={disabled} onPress={onAdd} style={[styles.add, disabled && { opacity: 0.45 }]}>
        <ReusableText style={styles.addText}>추가</ReusableText>
      </ReusableButton>} />
    {!!notice && <View style={styles.notice}>
      <Emoji size={16}>✅</Emoji>
      {/* Android supports ARIA role="status", but rejects accessibilityRole="status". */}
      <Text role="status" accessibilityLiveRegion="polite" style={styles.noticeText}>{notice}</Text>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  box: { gap: spacing.small },
  add: { minHeight: 48, minWidth: 64, borderRadius: 10, backgroundColor: colors.primary },
  addText: { color: colors.surface, fontSize: 16, fontWeight: '600' },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  noticeText: { flex: 1, fontSize: 15, lineHeight: 22, color: colors.sageText },
});
