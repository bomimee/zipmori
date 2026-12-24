import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AssigneeFaces } from '@/features/avatar/AssigneeFaces';
import { Emoji } from '@/shared/ui/components';
import { pictureEmoji, pictureWord } from './pictures';

/**
 * S23-K: the front of a task row (TSK-001, HOM-001): the task's picture, when it has one, before the faces of whom it
 * is for. The picture is for the eye alone; the row's label already says the task's name.
 */
export function TaskRowLeading({ picture, assignees, me }: { picture?: string | null; assignees: readonly string[]; me: string | undefined }) {
  const emoji = pictureEmoji(picture);
  const faces = <AssigneeFaces ids={assignees} me={me} />;
  if (!emoji) return faces;
  return <View style={styles.leading}>
    <View testID="task-picture" style={styles.picture}><Emoji size={28}>{emoji}</Emoji></View>
    {faces}
  </View>;
}

/**
 * S23-K: the task's name beside its picture, large, at the top of TSK-003. Here the picture is read out too, by its
 * word, so that whoever does not see it still knows what the task shows.
 */
export function TaskPictureTitle({ picture, children }: { picture?: string | null; children: ReactNode }) {
  const emoji = pictureEmoji(picture);
  if (!emoji) return <>{children}</>;
  return <View style={styles.title}>
    <View testID="task-picture" accessible role="img" accessibilityLabel={`그림: ${pictureWord(picture)}`} style={styles.big}><Emoji size={40}>{emoji}</Emoji></View>
    <View style={styles.titleText}>{children}</View>
  </View>;
}

const styles = StyleSheet.create({
  leading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  picture: { width: 36, alignItems: 'center' },
  title: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  big: { width: 52, alignItems: 'center' },
  titleText: { flexShrink: 1 },
});
