import { useState } from 'react';
import { Image } from 'react-native';
import { useAvatarOf, usePhotoOf } from '@/features/household/MemberNames';
import { colors } from '@/shared/ui/theme';
import { Avatar } from './Avatar';

/**
 * S18-J: a member as their households see them: the profile photo they chose to show, otherwise their avatar (S21-B).
 * A photo that fails to load falls back to the avatar. With `label` the photo is announced; without, both are
 * decoration next to a name that is read already.
 */
export function MemberFace({ userId, size, label }: { userId: string; size: number; label?: string }) {
  const photoOf = usePhotoOf();
  const avatarOf = useAvatarOf();
  const url = photoOf(userId);
  const [failed, setFailed] = useState<string>();
  if (url && url !== failed) {
    // resizeMethod: Android draws a network photo at full size unless told to shrink it while decoding, and a large
    // phone photo (50MP) then exceeds the texture limit and is silently not drawn (S22-A).
    return <Image testID="member-photo" source={{ uri: url }} resizeMethod="resize" onError={() => setFailed(url)} accessible={!!label} accessibilityLabel={label}
      aria-hidden={!label} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.soft }} />;
  }
  return <Avatar style={avatarOf(userId)} size={size} />;
}
