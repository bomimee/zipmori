import { StyleSheet, Text, View } from 'react-native';
import { StickerArt } from '@/features/stickers/StickerArt';
import { useLoaded } from '@/shared/data';
import { Body, Button, Card, Emoji, EmptyState, Heading } from '@/shared/ui/components';
import { colors, fonts } from '@/shared/ui/theme';
import {
  getFamilyNews, newsErrorMessage, oftenDone, stickerNames, weekHasNews, weekRange, weekWork, workLines, type FamilyNews, type FamilyWeek,
} from './news';

/** The news for `useLoaded`. */
export const fetchFamilyNews = ({ householdId }: { householdId: string }): Promise<FamilyNews> => getFamilyNews(householdId);

function Line({ emoji, text }: { emoji: string; text: string }) {
  return <View accessible accessibilityLabel={text} style={styles.line}>
    <Emoji size={22}>{emoji}</Emoji>
    <Text style={styles.lineText}>{text}</Text>
  </View>;
}

/** One week: how much was done together, each kind on a line, then the tasks done most often. */
function WeekCard({ title, week, empty }: { title: string; week: FamilyWeek; empty: string }) {
  const work = weekWork(week);
  const often = oftenDone(week);
  return <Card>
    <Heading>{title}</Heading>
    <Body>{weekRange(week)}</Body>
    {!weekHasNews(week) ? <EmptyState emoji="🌱">{empty}</EmptyState> : <>
      {work > 0 && <Text style={styles.total}>{`함께 한 일 ${work}개`}</Text>}
      <View accessibilityRole="list" accessibilityLabel={`${title} 소식`} style={styles.lines}>
        {workLines(week).map((line) => <Line key={line.key} emoji={line.emoji} text={line.text} />)}
        {week.thanks > 0 && <Line emoji="💛" text={`고마워요를 ${week.thanks}번 전했어요`} />}
        {week.wishes.length > 0 && <Line emoji="🎁" text={`소원을 이뤘어요: ${week.wishes.join(', ')}`} />}
        {week.stickers.length > 0 && <Line emoji="✨" text={`새 스티커를 모았어요: ${stickerNames(week)}`} />}
      </View>
      {/* The line above names the stickers; the pictures repeat them for the eye only (StickerArt is hidden from readers). */}
      {week.stickers.length > 0 && <View testID={`news-stickers-${week.from}`} style={styles.stickers}>
        {week.stickers.map((id) => <StickerArt key={id} id={id} size={44} />)}
      </View>}
      {!!often && <Body>{`자주 한 일: ${often}`}</Body>}
    </>}
  </Card>;
}

/**
 * S23-J: what the household did together this week so far and the week before, Monday to Sunday. Nobody is named and
 * nothing is counted per person; every member sees the same numbers, because only what all of the family may read is
 * counted.
 */
export function NewsView({ householdId, refreshSignal = 0 }: { householdId: string; refreshSignal?: number }) {
  const state = useLoaded(fetchFamilyNews, { householdId }, newsErrorMessage, refreshSignal);
  if (state.status === 'loading') return <Body>가족 소식을 불러오고 있어요.</Body>;
  if (state.status === 'error' || !state.value) return <>
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{state.error}</Text>
    <Button variant="outline" label="가족 소식 다시 불러오기" onPress={state.retry} />
  </>;
  const news = state.value;
  return <>
    <WeekCard title="이번 주" week={news.thisWeek} empty="이번 주에 함께 한 일이 아직 없어요. 할 일을 끝내거나 고마워요를 전하면 여기에 모여요." />
    <WeekCard title="지난주" week={news.lastWeek} empty="지난주에는 함께 한 일이 없었어요." />
    <Body>누가 몇 개 했는지는 세지 않아요. 가족 모두가 볼 수 있는 일만 세서 누구에게나 같은 소식이 보여요.</Body>
  </>;
}

const styles = StyleSheet.create({
  error: { color: colors.danger },
  total: { fontFamily: fonts.heading, fontSize: 24, color: colors.text },
  lines: { gap: 6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
  lineText: { flex: 1, fontSize: 16, color: colors.text },
  stickers: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
