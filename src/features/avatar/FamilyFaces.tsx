import { StyleSheet, Text, View } from 'react-native';
import { useMemberIds, useMemberNames } from '@/features/household/MemberNames';
import { memberLabel } from '@/features/household/members';
import { colors } from '@/shared/ui/theme';
import { MemberFace } from './MemberFace';

/**
 * S21-B: the household's active members as faces with their names, in joining order. Nothing until they load. Each
 * face is the photo they show or their avatar (S18-J).
 */
export function FamilyFaces({ me }: { me: string | undefined }) {
  const ids = useMemberIds();
  const names = useMemberNames();
  if (!ids.length) return null;
  return <View accessibilityRole="list" accessibilityLabel="우리 가족" style={styles.row}>
    {ids.map((id) => <View key={id} style={styles.face}>
      <MemberFace userId={id} size={44} />
      <Text style={styles.name} numberOfLines={1}>{memberLabel(id, me, names)}</Text>
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  face: { alignItems: 'center', gap: 4, width: 60 },
  name: { fontSize: 13, color: colors.softText },
});
