import { StyleSheet, Text, View } from 'react-native';
import { Progress } from '@/components/ui/progress';
import { useLoaded } from '@/shared/data';
import { Body, Button, Card, Heading } from '@/shared/ui/components';
import { colors, fonts } from '@/shared/ui/theme';
import { HeartIcon } from './HeartIcon';
import { StickerArt } from './StickerArt';
import { heartRules, stickerKinds, type HeartSource } from './stickerCatalog';
import {
  getStickerBook, isNewSticker, nextSticker, progressToNext, stickerErrorMessage, stickerStatus, type StickerBook,
} from './stickers';

export const fetchStickerBook = ({ householdId }: { householdId: string }) => getStickerBook(householdId);

// S22-C: what earns hearts, as a picture before its name.
const ruleIcons: Record<HeartSource, string> = { TASK: '✅', CONSUMABLE: '🧻', DEADLINE: '📅' };

/** S22-C: a number of hearts as a heart and the number, read as `label`. */
export function HeartTotal({ count, label, size = 40, extra }: { count: number; label: string; size?: number; extra?: string }) {
  return <View accessible accessibilityLabel={label} style={styles.totalRow}>
    <HeartIcon size={size} />
    <Text style={[styles.total, { fontSize: Math.round(size * 0.8) }]}>{count}</Text>
    {!!extra && <Text style={styles.extra}>{extra}</Text>}
  </View>;
}

/**
 * The next sticker and the hearts left: its locked drawing, a heart and the number, read as one sentence; the bar
 * beside it repeats that for the eye only.
 */
export function HeartProgress({ book }: { book: StickerBook }) {
  const next = nextSticker(book);
  if (!next) return <Body>모든 스티커를 모았어요.</Body>;
  return <View style={styles.progress}>
    <View accessible accessibilityLabel={`${next.sticker.name}까지 하트 ${next.remaining}개 남았어요.`} style={styles.nextRow}>
      <StickerArt id={next.sticker.id} size={40} locked />
      <Text style={styles.nextText}>{`${next.sticker.name}까지`}</Text>
      <HeartIcon size={22} />
      <Text style={styles.nextCount}>{next.remaining}</Text>
    </View>
    {/* aria-hidden is what hides it on the web, where the two props before it do nothing. */}
    <View testID="heart-bar" accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden aria-hidden>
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
      <Heading>우리 가족 하트</Heading>
      <HeartTotal count={book.hearts} label={`우리 가족 하트 ${book.hearts}개`} size={44} />
      <View accessible accessibilityLabel={`오늘 ${book.today}개 모았어요. 하루에 ${book.daily_limit}개까지 모여요.`} style={styles.todayRow}>
        <Text style={styles.todayLabel}>오늘</Text>
        {book.daily_limit > 0 && book.daily_limit <= 12
          ? Array.from({ length: book.daily_limit }, (_, index) => <HeartIcon key={index} size={20} faded={index >= book.today} />)
          : <Text style={styles.todayLabel}>{`${book.today} / ${book.daily_limit}`}</Text>}
      </View>
      <HeartProgress book={book} />
    </Card>
    <Card>
      <Heading>하트 모으는 법</Heading>
      {heartRules.map((rule) => <View key={rule.source} accessible accessibilityLabel={`${rule.label}: 하트 ${rule.hearts}개`} style={styles.ruleRow}>
        <Text style={styles.ruleIcon}>{ruleIcons[rule.source]}</Text>
        <Text style={styles.ruleLabel}>{rule.label}</Text>
        <View style={styles.ruleHearts}>{Array.from({ length: rule.hearts }, (_, index) => <HeartIcon key={index} size={28} />)}</View>
      </View>)}
      <Body>완료를 취소하면 하트도 돌아가요. 열린 스티커는 그대로예요.</Body>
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
            {sticker.unlocked ? <Text style={[styles.status, fresh && styles.newStatus]} numberOfLines={1}>
              {fresh ? '새로 열림' : stickerKinds[sticker.kind]}
            </Text> : <View style={styles.need}><HeartIcon size={14} /><Text style={styles.status}>{sticker.hearts_needed}</Text></View>}
          </View>;
        })}
      </View>
    </Card>
  </>;
}

const styles = StyleSheet.create({
  progress: { gap: 6 },
  totalRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  total: { fontFamily: fonts.heading, fontSize: 32, color: colors.text },
  extra: { fontSize: 15, fontWeight: '600', color: colors.primary, backgroundColor: colors.soft, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4, overflow: 'hidden' },
  todayRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  todayLabel: { fontSize: 15, fontWeight: '600', color: colors.softText, marginRight: 4 },
  nextRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  nextText: { fontSize: 16, color: colors.text },
  nextCount: { fontFamily: fonts.heading, fontSize: 20, color: colors.text },
  ruleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  ruleIcon: { fontSize: 26 },
  ruleLabel: { flex: 1, fontSize: 16, color: colors.text },
  ruleHearts: { flexDirection: 'row', gap: 2 },
  need: { flexDirection: 'row', alignItems: 'center', gap: 2 },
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
