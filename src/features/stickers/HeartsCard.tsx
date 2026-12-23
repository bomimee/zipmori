import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLoaded } from '@/shared/data';
import { Body, Button, Card, Heading } from '@/shared/ui/components';
import { RoomScene } from './RoomScene';
import { fetchStickerBook, HeartProgress, HeartTotal } from './StickerBook';
import { listRoomStickers, roomLoadErrorMessage } from './room';
import { stickerErrorMessage } from './stickers';

const fetchRoom = ({ householdId }: { householdId: string }) => listRoomStickers(householdId);

/**
 * S21-C/D on home: the household's room as it is decorated, its hearts and the next sticker. Like the unread badge it
 * is a hint: what cannot load (for example before the server has the feature) is left out or explained, and the room
 * and the sticker book still open and show the error there. `children` sit under the hearts, above the buttons: what
 * the household does with its hearts besides stickers (S23-E, its wish).
 */
export function HeartsCard({ householdId, refreshSignal = 0, onOpen, onDecorate, children }: {
  householdId: string; refreshSignal?: number; onOpen: () => void; onDecorate: () => void; children?: ReactNode;
}) {
  const state = useLoaded(fetchStickerBook, { householdId }, stickerErrorMessage, refreshSignal);
  const room = useLoaded(fetchRoom, { householdId }, roomLoadErrorMessage, refreshSignal);
  const book = state.status === 'ready' ? state.value : null;
  const placed = room.status === 'ready' ? room.value ?? [] : null;
  return <Card>
    <Heading>우리집</Heading>
    {placed && placed.length > 0 && <RoomScene stickers={placed} />}
    {placed && !placed.length && <Body>모은 스티커를 방에 놓아 우리집을 꾸며 보세요.</Body>}
    {book ? <>
      <HeartTotal count={book.hearts} size={34} extra={`오늘 +${book.today}`} label={`함께 모은 하트 ${book.hearts}개, 오늘 ${book.today}개`} />
      <HeartProgress book={book} />
    </> : <Body>할 일을 마치면 가족 하트가 쌓이고, 하트가 모이면 스티커가 열려요.</Body>}
    {children}
    <View style={styles.actions}>
      <View style={styles.action}><Button label="꾸미기" accessibilityLabel="우리집 꾸미기" onPress={onDecorate} /></View>
      <View style={styles.action}><Button variant="outline" label="스티커북 보기" onPress={onOpen} /></View>
    </View>
  </Card>;
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  action: { flexGrow: 1 },
});
