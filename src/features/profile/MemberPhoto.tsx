import { Image, StyleSheet } from 'react-native';
import { Avatar } from '@/features/avatar/Avatar';
import { useAvatarOf } from '@/features/household/MemberNames';
import { useSignedPhoto } from '@/features/photos/singlePhoto';
import { colors } from '@/shared/ui/theme';
import { profilePhotoUrl } from './profile';

/**
 * FAM001_ProfileImage: a member's current profile photo. Storage signs it only while you share a household (S18);
 * without a photo, or if it cannot be read, their avatar (S21-B) stands in, as decoration: the name is read next to it.
 */
export function MemberPhoto({ path, name, userId }: { path: string | null; name: string; userId: string }) {
  const url = useSignedPhoto(path, profilePhotoUrl);
  const avatarOf = useAvatarOf();
  if (url) return <Image source={{ uri: url }} style={styles.photo} accessibilityLabel={`${name} 프로필 사진`} />;
  return <Avatar style={avatarOf(userId)} size={44} />;
}

const styles = StyleSheet.create({
  photo: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.soft },
});
