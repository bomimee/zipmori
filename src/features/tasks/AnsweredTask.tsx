import { StyleSheet, Text, View } from 'react-native';
import { Button, StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';

/** S24-F: ✓ for what was done, a broken circle with a line for what was passed over. The words beside it say the same. */
export function TaskMark({ done }: { done: boolean }) {
  return <View testID={done ? 'task-done' : 'task-skipped'} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.mark, done ? styles.done : styles.skipped]}>
    {done ? <Text style={styles.tick}>✓</Text> : <View style={styles.dash} />}
  </View>;
}

/** What became of a chore, in the place its row had, with a way back when there is one. */
export function AnsweredTask({ done, text, problem = '', undo }: {
  done: boolean; text: string; problem?: string; undo?: { label: string; disabled: boolean; onPress: () => void };
}) {
  return <View style={styles.answered}>
    <View style={styles.line}>
      <TaskMark done={done} />
      <View style={styles.text}><StatusMessage>{text}</StatusMessage></View>
      {undo && <Button variant="outline" label="되돌리기" accessibilityLabel={undo.label} disabled={undo.disabled} onPress={undo.onPress} />}
    </View>
    {!!problem && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{problem}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  mark: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  done: { backgroundColor: colors.sage },
  tick: { fontSize: 16, lineHeight: 20, fontWeight: '700', color: colors.sageText },
  skipped: { borderWidth: 2, borderStyle: 'dashed', borderColor: colors.muted },
  dash: { width: 10, height: 2.5, backgroundColor: colors.muted },
  answered: { gap: 8, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1 },
});
