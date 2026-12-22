import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useSignedPhoto } from '@/features/photos/singlePhoto';
import { colors, fonts } from '@/shared/ui/theme';
import { householdPhotoUrl } from './householdPhoto';

/**
 * COM002_GroupImage: the household's cover photo, signed while you are an active member (S03 policy). Without a
 * photo, or if it cannot be read or drawn, the first letter of the household name stands in.
 */
export function HouseholdCover({ path, name }: { path: string | null; name: string }) {
  const url = useSignedPhoto(path, householdPhotoUrl);
  // S22-H: a stored file that is no image (an upload before the fix) shows the letter instead of an empty square.
  const [broken, setBroken] = useState<string | null>(null);
  if (url && url !== broken) {
    return <Image source={{ uri: url }} resizeMethod="resize" onError={() => setBroken(url)} style={styles.photo} accessibilityLabel={`${name} 대표 사진`} />;
  }
  return <View style={[styles.photo, styles.empty]} accessible={false} importantForAccessibility="no-hide-descendants">
    <Text style={styles.initial}>{[...name.trim()][0] ?? '?'}</Text>
  </View>;
}

const styles = StyleSheet.create({
  photo: { width: 96, height: 96, borderRadius: 16, backgroundColor: colors.soft },
  empty: { alignItems: 'center', justifyContent: 'center' },
  initial: { color: colors.primary, fontSize: 36, fontFamily: fonts.heading },
});
