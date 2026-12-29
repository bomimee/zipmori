import { StyleSheet, View } from 'react-native';
import { Button as ReusableButton } from '@/components/ui/button';
import { Text as ReusableText } from '@/components/ui/text';
import { MemberFace } from '@/features/avatar/MemberFace';
import { colors } from '@/shared/ui/theme';

/**
 * S24-A: the household in use and my face (the photo I show or my avatar, S18-J) at the end of the home's title line.
 * One button to my profile. A long household name is cut short on screen and read in full. S24-G: with `onSwitch` (I am
 * in more than one space) the name is a button of its own that offers the others.
 */
export function HomeProfile({ householdName, me, onPress, onSwitch }: { householdName: string; me: string; onPress: () => void; onSwitch?: () => void }) {
  if (onSwitch) {
    return <View style={styles.content}>
      <ReusableButton variant="outline" className="h-auto shrink rounded-full border-primary bg-card px-3 py-1 sm:h-auto" accessibilityRole="button"
        accessibilityLabel={`${householdName}, 가족 공간 바꾸기`} onPress={onSwitch} style={styles.switcher}>
        <View style={styles.inSwitcher}>
          <ReusableText numberOfLines={1} className="text-primary" style={styles.switchName}>{householdName}</ReusableText>
          <ReusableText className="text-primary" style={styles.arrow}>▾</ReusableText>
        </View>
      </ReusableButton>
      <ReusableButton variant="ghost" className="h-auto shrink-0 px-0 py-1 sm:h-auto" accessibilityRole="button" accessibilityLabel="내 프로필"
        onPress={onPress} style={styles.face}><MemberFace userId={me} size={40} /></ReusableButton>
    </View>;
  }
  // As in ListRow, on the web the size and shrink classes of the Reusables button would otherwise beat the style.
  return <ReusableButton variant="ghost" className="h-auto shrink px-0 py-1 sm:h-auto" accessibilityRole="button"
    accessibilityLabel={`${householdName}, 내 프로필`} onPress={onPress} style={styles.button}>
    <View style={styles.content}>
      <ReusableText numberOfLines={1} style={styles.name}>{householdName}</ReusableText>
      <MemberFace userId={me} size={40} />
    </View>
  </ReusableButton>;
}

const styles = StyleSheet.create({
  button: { height: 'auto', minHeight: 48, flexShrink: 1, paddingHorizontal: 0, paddingVertical: 4 },
  content: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  name: { fontSize: 16, fontWeight: '600', color: colors.softText, flexShrink: 1 },
  switcher: { height: 'auto', minHeight: 48, flexShrink: 1, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 24, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.surface },
  inSwitcher: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  switchName: { fontSize: 15, fontWeight: '600', color: colors.primary, flexShrink: 1 },
  arrow: { fontSize: 15, color: colors.primary },
  face: { height: 'auto', minHeight: 48, minWidth: 48, paddingHorizontal: 0, paddingVertical: 4 },
});
