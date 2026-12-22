import { Fragment } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ChipButton, Emoji } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import { locationKindEmoji, locationKindLabels, type Location, type LocationPathEntry } from './locations';

/**
 * S22-I (LOC003_Path): where this place is, as chips from the top level down. Each upper place opens; the place itself
 * is the last, filled chip. Upper places carry no kind in the trail, so they show 📍.
 */
export function LocationTrail({ location, onOpen }: { location: Location; onOpen: (entry: LocationPathEntry) => void }) {
  return <View style={styles.trail}>
    {location.path.map((entry) => <Fragment key={entry.id}>
      <ChipButton emoji="📍" label={entry.name} accessibilityLabel={`위쪽 장소 ${entry.name}`} onPress={() => onOpen(entry)} />
      <Text accessible={false} importantForAccessibility="no" accessibilityElementsHidden aria-hidden style={styles.arrow}>›</Text>
    </Fragment>)}
    <View accessible accessibilityLabel={`지금 장소 ${location.name}, ${locationKindLabels[location.kind]}`} style={styles.current}>
      <Emoji size={16}>{locationKindEmoji[location.kind]}</Emoji>
      <Text numberOfLines={1} style={styles.currentText}>{location.name}</Text>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  trail: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  arrow: { fontSize: 20, color: colors.muted },
  current: {
    minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, borderRadius: 24,
    backgroundColor: colors.primary, maxWidth: '100%', flexShrink: 1,
  },
  currentText: { color: colors.surface, fontSize: 15, fontWeight: '700', flexShrink: 1 },
});
