import { StyleSheet, Text, View } from 'react-native';
import { Progress } from '@/components/ui/progress';
import { useLoaded } from '@/shared/data';
import { Body, Button, Card, Heading } from '@/shared/ui/components';
import { colors, fonts } from '@/shared/ui/theme';
import { StickerArt } from './StickerArt';
import { heartRules, stickerKinds } from './stickerCatalog';
import {
  getStickerBook, isNewSticker, nextSticker, progressToNext, stickerErrorMessage, stickerStatus, type StickerBook,
} from './stickers';

export const fetchStickerBook = ({ householdId }: { householdId: string }) => getStickerBook(householdId);

/** The next sticker and the hearts left, in words; the bar beside it repeats that for the eye only. */
export function HeartProgress({ book }: { book: StickerBook }) {
  const next = nextSticker(book);
  if (!next) return <Body>모든 스티커를 모았어요.</Body>;
  return <View style={styles.progress}>
    <Body>{`${next.sticker.name}까지 하트 ${next.remaining}개 남았어요.`}</Body>
    <View accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Progress value={progressToNext(book)} className="h-3 bg-secondary" indicatorClassName="bg-primary" />
    </View>
  </View>;
}

/** S21-C: the household's hearts, how they are earned, and every sticker with whether it is unlocked. */
export function StickerBookView({ householdId, refreshSignal = 0, onDecorate }: {
  householdId: string; refreshSignal?: number; /** S21-D: the room to place the unlocked stickers in. */ onDecorate?: () => void;
}) {
  const state = useLoaded(fetchStickerBook, { householdId }, stickerErrorMessage, refreshSignal);
  if (state.status === 'loading') return <Body>스티커북을 불러오고 있어요.</Body>;
  if (state.status === 'error' || !state.value) return <>
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{state.error}</Text>
    <Button variant="outline" label="스티커북 다시 불러오기" onPress={state.retry} />
  </>;
  const book = state.value;
  const open = book.stickers.filter((sticker) => sticker.unlocked).length;
  return <>
    <Card>
      <Heading>함께 모은 하트</Heading>
      <Text style={styles.total}>{`하트 ${book.hearts}개`}</Text>
      <Body>{`오늘 ${book.today}개 모았어요. 하루에 ${book.daily_limit}개까지 모여요.`}</Body>
      <HeartProgress book={book} />
      <Body>가족 모두의 하트예요. 누가 몇 개 모았는지는 세지 않아요.</Body>
    </Card>
    <Card>
      <Heading>하트 모으는 법</Heading>
      {heartRules.map((rule) => <Body key={rule.label}>{`${rule.label}: 하트 ${rule.hearts}개`}</Body>)}
      <Body>완료를 취소하면 그 하트도 돌아가요. 한 번 열린 스티커는 하트가 줄어도 닫히지 않아요.</Body>
    </Card>
    <Card>
      <Heading>{`모은 스티커 ${open} / ${book.stickers.length}`}</Heading>
      {onDecorate && <Button label="우리집 꾸미기" onPress={onDecorate} />}
      <View accessibilityRole="list" accessibilityLabel="스티커" style={styles.grid}>
        {book.stickers.map((sticker) => {
          const fresh = isNewSticker(sticker);
          return <View key={sticker.id} accessible accessibilityLabel={`${sticker.name}, ${stickerKinds[sticker.kind]}, ${stickerStatus(sticker)}`}
            style={[styles.tile, sticker.unlocked ? styles.openTile : styles.lockedTile, fresh && styles.newTile]}>
            <StickerArt id={sticker.id} locked={!sticker.unlocked} />
            <Text style={styles.name} numberOfLines={1}>{sticker.name}</Text>
            <Text style={[styles.status, fresh && styles.newStatus]} numberOfLines={1}>
              {sticker.unlocked ? (fresh ? '새로 열림' : stickerKinds[sticker.kind]) : `하트 ${sticker.hearts_needed}개`}
            </Text>
          </View>;
        })}
      </View>
    </Card>
  </>;
}

const styles = StyleSheet.create({
  progress: { gap: 6 },
  total: { fontFamily: fonts.heading, fontSize: 28, color: colors.primary },
  error: { color: colors.danger },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: '31%', minHeight: 112, borderRadius: 16, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', gap: 4, padding: 6 },
  openTile: { backgroundColor: colors.surface },
  lockedTile: { backgroundColor: colors.soft },
  newTile: { borderColor: colors.primary, borderWidth: 2 },
  name: { fontSize: 14, color: colors.text },
  status: { fontSize: 12, color: colors.softText },
  newStatus: { color: colors.primary },
});
