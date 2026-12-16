import { StyleSheet, Text, View } from 'react-native';
import { useAvatarOf } from '@/features/household/MemberNames';
import { colors } from '@/shared/ui/theme';
import { Avatar } from './Avatar';
import { facesFor } from './avatars';

/**
 * S21-F: small overlapping faces of the people a task or schedule is assigned to, me first. Decoration only: the names
 * are in the text next to them, so screen readers skip the faces (`aria-hidden` for the web, where the iOS and Android
 * props do nothing). Nothing when nobody is assigned.
 */
export function AssigneeFaces({ ids, me, max = 3, size = 28 }: {
  ids: readonly (string | null)[]; me: string | undefined; max?: number; size?: number;
}) {
  const avatarOf = useAvatarOf();
  const { shown, extra } = facesFor(ids, me, max);
  if (!shown.length) return null;
  const ring = { width: size + 4, height: size + 4, borderRadius: (size + 4) / 2 };
  return <View testID="assignee-faces" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={styles.row}>
    {shown.map((id, index) => <View key={id} style={[styles.ring, ring, index > 0 && { marginLeft: -size / 3 }]}>
      <Avatar style={avatarOf(id)} size={size} />
    </View>)}
    {extra > 0 && <View style={[styles.ring, styles.more, ring, { marginLeft: -size / 3 }]}>
      <Text style={[styles.moreText, { fontSize: Math.round(size * 0.4) }]}>{`+${extra}`}</Text>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  ring: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  more: { backgroundColor: colors.soft },
  moreText: { fontWeight: '600', color: colors.text },
});
