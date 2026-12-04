import { StyleSheet, Text, View } from 'react-native';
import type { ColorValue } from 'react-native';

type IconName = 'home' | 'items' | 'tasks' | 'calendar' | 'family';

// Small vector-like shapes keep navigation icons independent of system glyph fonts.
export function TabIcon({ name, color }: { name: IconName; color?: ColorValue }) {
  const stroke = { borderColor: color };
  return <View style={styles.frame} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    {name === 'home' && <><View style={[styles.roof, stroke]} /><View style={[styles.house, stroke]} /></>}
    {name === 'items' && <><View style={[styles.backBox, stroke]} /><View style={[styles.box, stroke]} /></>}
    {name === 'tasks' && <View style={[styles.box, stroke]}><Text style={[styles.check, { color }]}>✓</Text></View>}
    {name === 'calendar' && <View style={[styles.box, stroke]}><View style={[styles.calendarLine, { backgroundColor: color }]} /><View style={styles.dates}>{[0, 1, 2, 3].map((key) => <View key={key} style={[styles.dot, { backgroundColor: color }]} />)}</View></View>}
    {name === 'family' && <><View style={[styles.head, { left: 2 }, stroke]} /><View style={[styles.head, { right: 2 }, stroke]} /><View style={[styles.shoulders, { left: 0 }, stroke]} /><View style={[styles.shoulders, { right: 0 }, stroke]} /></>}
  </View>;
}

const styles = StyleSheet.create({
  frame: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  box: { width: 19, height: 19, borderWidth: 1.8, borderRadius: 3, backgroundColor: 'transparent' },
  backBox: { width: 15, height: 15, position: 'absolute', left: 0, top: 0, borderWidth: 1.8, borderRadius: 3 },
  roof: { width: 14, height: 14, top: 1, position: 'absolute', borderTopWidth: 1.8, borderLeftWidth: 1.8, transform: [{ rotate: '45deg' }] },
  house: { width: 15, height: 13, borderWidth: 1.8, borderTopWidth: 0, top: 4 },
  check: { fontSize: 16, lineHeight: 17, textAlign: 'center' },
  calendarLine: { height: 1.8, marginTop: 4 },
  dates: { flexDirection: 'row', flexWrap: 'wrap', width: 10, gap: 2, margin: 3 },
  dot: { width: 3, height: 3, borderRadius: 1 },
  head: { width: 8, height: 8, borderWidth: 1.8, borderRadius: 4, position: 'absolute', top: 2 },
  shoulders: { width: 12, height: 10, borderWidth: 1.8, borderRadius: 6, position: 'absolute', bottom: 2 },
});
