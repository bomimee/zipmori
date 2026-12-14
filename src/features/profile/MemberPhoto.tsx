import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { colors } from '@/shared/ui/theme';
import { profilePhotoUrl } from './profile';

/**
 * FAM001_ProfileImage: a member's current profile photo. Storage signs it only while you share a household (S18);
 * without a photo, or if it cannot be read, the first letter of the name stands in (the name is read next to it).
 */
export function MemberPhoto({ path, name }: { path: string | null; name: string }) {
  const [loaded, setLoaded] = useState<{ path: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!path) return;
    let active = true;
    void profilePhotoUrl(path).then((url) => { if (active) setLoaded({ path, url }); });
    return () => { active = false; };
  }, [path]);
  const url = path && loaded?.path === path ? loaded.url : null;
  if (url) return <Image source={{ uri: url }} style={styles.photo} accessibilityLabel={`${name} 프로필 사진`} />;
  return <View style={[styles.photo, styles.empty]} accessible={false} importantForAccessibility="no-hide-descendants">
    <Text style={styles.initial}>{[...name.trim()][0] ?? '?'}</Text>
  </View>;
}

const styles = StyleSheet.create({
  photo: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.border },
  empty: { alignItems: 'center', justifyContent: 'center' },
  initial: { color: colors.primary, fontSize: 18, fontWeight: '700' },
});
