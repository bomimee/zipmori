import { StyleSheet, Text, View } from 'react-native';
import { StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';

/** S24-F: ✓ for what was done, a broken circle with a line for what was passed over. The words beside it say the same. */
export function TaskMark({ done }: { done: boolean }) {
  return <View testID={done ? 'task-done' : 'task-skipped'} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.mark, done ? styles.done : styles.skipped]}>
    {done ? <Text style={styles.tick}>✓</Text> : <View style={styles.dash} />}
  </View>;
}

/** A passed-over chore that was done after all, in the place its row had in '지난 기록'. */
export function AnsweredTask({ text }: { text: string }) {
  return <View style={styles.answered}>
    <TaskMark done />
    <View style={styles.text}><StatusMessage>{text}</StatusMessage></View>
  </View>;
}

const styles = StyleSheet.create({
  mark: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  done: { backgroundColor: colors.sage },
  tick: { fontSize: 16, lineHeight: 20, fontWeight: '700', color: colors.sageText },
  skipped: { borderWidth: 2, borderStyle: 'dashed', borderColor: colors.muted },
  dash: { width: 10, height: 2.5, backgroundColor: colors.muted },
  answered: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1,
    borderColor: colors.border, backgroundColor: colors.background,
  },
  text: { flex: 1 },
});
