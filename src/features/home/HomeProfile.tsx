import { StyleSheet, View } from 'react-native';
import { Button as ReusableButton } from '@/components/ui/button';
import { Text as ReusableText } from '@/components/ui/text';
import { MemberFace } from '@/features/avatar/MemberFace';
import { colors } from '@/shared/ui/theme';

/**
 * S24-A: the household in use and my face (the photo I show or my avatar, S18-J) at the end of the home's title line.
 * One button to my profile. A long household name is cut short on screen and read in full.
 */
export function HomeProfile({ householdName, me, onPress }: { householdName: string; me: string; onPress: () => void }) {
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
});
