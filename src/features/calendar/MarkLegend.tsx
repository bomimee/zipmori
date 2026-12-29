import { StyleSheet, Text, View } from 'react-native';
import { colors } from '@/shared/ui/theme';
import { calendarMarkLabels, calendarMarks } from './calendar';
import { markHex, type MarkColors } from './markColors';

/** S24-D: what each dot of the calendar means, under the calendar and where the colors are chosen. */
export function MarkLegend({ chosen }: { chosen: MarkColors }) {
  return <View style={styles.legend}>
    {calendarMarks.map((mark) => <View key={mark} style={styles.item}>
      <View testID={`legend-${mark}`} style={[styles.dot, { backgroundColor: markHex(chosen[mark]) }]} />
      <Text style={styles.text}>{calendarMarkLabels[mark]}</Text>
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 16, rowGap: 6 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 9, height: 9, borderRadius: 4.5 },
  text: { color: colors.softText, fontSize: 14 },
});
