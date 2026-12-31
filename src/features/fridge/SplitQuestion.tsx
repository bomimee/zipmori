import { StyleSheet, Text, View } from 'react-native';
import { Button } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import { FoodPicture } from './FoodPicture';
import { placeLabel, type FridgePlace } from './fridge';

type Choice = { label: string; accessibilityLabel?: string; onPress: () => void };

/**
 * S24-S: asks whether what was written is several things, and shows them as they would be, in the fridge with the place
 * of each. It is never parted without the answer: 딸기 우유 is one thing and looks like two.
 */
export function SplitQuestion({ label, things, note, split, other, busy }: {
  /** Names the question for a screen reader. */
  label: string;
  things: readonly { title: string; place?: FridgePlace }[];
  /** What else holds for all of them. */
  note?: string;
  split: Choice; other: Choice; busy: boolean;
}) {
  return <View role="group" accessibilityLabel={label} style={styles.panel}>
    {/* Said once when it comes, not again with every letter. */}
    <Text accessibilityLiveRegion="polite" style={styles.question}>여러 가지로 보여요. 나눠 적을까요?</Text>
    <View accessibilityRole="list" accessibilityLabel="나눠 적을 것" style={styles.row}>
      {things.map(({ title, place }) => <View key={title} accessible accessibilityLabel={place ? `${title}, ${placeLabel(place)}` : title} style={styles.thing}>
        <FoodPicture small title={title} place={place} />
        <Text style={styles.name}>{title}</Text>
        {place !== undefined && <Text style={styles.place}>{placeLabel(place)}</Text>}
      </View>)}
    </View>
    {!!note && <Text style={styles.note}>{note}</Text>}
    <View style={styles.row}>
      <Button label={split.label} accessibilityLabel={split.accessibilityLabel} disabled={busy} onPress={split.onPress} />
      <Button variant="outline" label={other.label} accessibilityLabel={other.accessibilityLabel} disabled={busy} onPress={other.onPress} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  panel: { gap: 12, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  question: { fontSize: 16, fontWeight: '600', color: colors.text },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  // No border: these are not to be pressed.
  thing: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 10, backgroundColor: colors.soft, flexShrink: 1 },
  name: { flexShrink: 1, fontSize: 16, color: colors.text },
  place: { fontSize: 14, color: colors.softText },
  note: { fontSize: 15, lineHeight: 22, color: colors.muted },
});
