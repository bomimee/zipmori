import { StyleSheet, Text, View } from 'react-native';
import { colors } from './theme';

/** The box of a checkbox (S23-G, S24-H). Decoration only: the control around it says its name and whether it is checked. */
export function CheckMark({ checked }: { checked: boolean }) {
  return <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.box, checked && styles.on]}>
    {checked && <Text style={styles.tick}>✓</Text>}
  </View>;
}

const styles = StyleSheet.create({
  box: {
    width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: colors.primary, backgroundColor: colors.surface,
    alignItems: 'center', justifyContent: 'center',
  },
  on: { borderColor: colors.sageText, backgroundColor: colors.sage },
  tick: { fontSize: 16, lineHeight: 20, fontWeight: '700', color: colors.sageText },
});
