import { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { addShoppingItem, createShoppingRequestId, shoppingErrorMessage } from '@/features/shopping/shopping';
import { useRowCommands } from '@/shared/rowCommands';
import { Body, Button, Card, ChipButton, EmptyState, Heading, ListRow, StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import { dishesFor, recipeSearchUrl, type DishMatch } from './dishes';
import { foodName } from './foodGuide';
import { FoodPicture } from './FoodPicture';
import { badgeText, isOver, type FridgeItem } from './fridge';
import { useFridge } from './useFridge';

/** How many of each part are shown before the rest is asked for. */
const shownDishes = 6;
const nameOf = (item: FridgeItem) => foodName(item.title);

/**
 * S24-O: what can be cooked from what the fridge has, the dishes that use up what should be eaten first in front, then
 * those that lack one thing, which can be written on the shopping list from here. How a dish is made is searched for
 * outside the app. S24-Q: a dish is shown with what it is mostly made of, or as it looks itself, and an ingredient as itself.
 */
export function DishesView({ householdId, refreshSignal = 0 }: { householdId: string; refreshSignal?: number }) {
  const { asked, busy, run, said, say, hush, request, settle } = useRowCommands(refreshSignal, shoppingErrorMessage, createShoppingRequestId);
  const state = useFridge(householdId, refreshSignal + asked);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState<readonly string[]>([]);
  const write = (at: string, title: string) => void run(async () => {
    await settle(at, state.change, async () => {
      const input = { householdId, title };
      await addShoppingItem(input, request('add', input));
      return { notice: `살 것에 적었어요: ${title}`, change: (items: FridgeItem[]) => items };
    });
  });
  const search = async (at: string) => {
    hush();
    try {
      await Linking.openURL(recipeSearchUrl(at));
    } catch {
      say(at, { error: '유튜브를 열지 못했어요. 잠시 뒤 다시 시도해 주세요.' });
    }
  };

  const failure = (text: string) => <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{text}</Text>;
  const items = state.value;
  if (state.status === 'loading') return <Body>냉장고를 살펴보고 있어요.</Body>;
  if (state.status === 'error' || !items) return <>
    {failure(state.error)}
    <Button variant="outline" label="냉장고 다시 불러오기" onPress={state.retry} />
  </>;
  const { ready, nearly } = dishesFor(items);
  const toBuy = (at: string, names: readonly string[]) => <View style={styles.chips}>{names.map((name) => <ChipButton key={name} emoji={<FoodPicture title={name} small />} label={name}
    accessibilityLabel={`살 것에 적기: ${name}`} disabled={busy} onPress={() => write(at, name)} />)}</View>;
  const row = ({ dish, have, missing, better, first }: DishMatch) => {
    const shown = open === dish.name;
    const from = have.map(nameOf).join(', ');
    return <View key={dish.name} style={styles.entry}>
      <ListRow title={dish.name} detail={missing ? `${missing.join(' 또는 ')}만 있으면 돼요 · 있는 것: ${from}` : `있는 것: ${from}`} leading={<FoodPicture title={dish.look} />}
        badge={first.length ? { text: `먼저 먹을 것 ${first.length}개`, tone: 'warn' } : undefined} onPress={() => { hush(); setOpen(shown ? null : dish.name); }} />
      {shown && <View role="group" accessibilityLabel={`${dish.name} 자세히`} style={styles.panel}>
        {first.length > 0 && <Body>{`먼저 먹을 것: ${first.map((item) => `${nameOf(item)} (${badgeText(item)})`).join(', ')}${first.some(isOver) ? '. 날짜가 지난 것은 상태를 먼저 확인하세요.' : ''}`}</Body>}
        {missing && <><Body>{missing.length > 1 ? '하나만 있으면 돼요. 누르면 살 것에 적어요.' : '누르면 살 것에 적어요.'}</Body>{toBuy(dish.name, missing)}</>}
        {better.length > 0 && <><Body>{`있으면 더 좋은 것${missing ? '' : '이에요. 누르면 살 것에 적어요.'}`}</Body>{toBuy(dish.name, better)}</>}
        {/* One dish is open at a time, so what is said is about this one. */}
        {!!said?.notice && <StatusMessage>{said.notice}</StatusMessage>}
        {!!said?.error && failure(said.error)}
        <Button variant="outline" label="📺 유튜브에서 만드는 법 찾기" accessibilityLabel={`${dish.name} 만드는 법 유튜브에서 찾기`} onPress={() => void search(dish.name)} />
      </View>}
    </View>;
  };
  const part = (title: string, found: DishMatch[]) => found.length > 0 && <Card>
    <Heading>{`${title} ${found.length}가지`}</Heading>
    <View role="group" accessibilityLabel={title} style={styles.list}>{(all.includes(title) ? found : found.slice(0, shownDishes)).map(row)}</View>
    {found.length > shownDishes && !all.includes(title) && <Button variant="outline" label={`${found.length - shownDishes}가지 더 보기`}
      accessibilityLabel={`${title} ${found.length - shownDishes}가지 더 보기`} onPress={() => setAll([...all, title])} />}
  </Card>;
  return <>
    {part('지금 만들 수 있어요', ready)}
    {part('하나만 더 있으면 돼요', nearly)}
    {!ready.length && !nearly.length && <Card><EmptyState emoji="🍳">{items.length
      ? "냉장고에 적은 것으로 만들 요리를 찾지 못했어요. '김치', '달걀', '두부'처럼 재료 이름으로 적으면 찾기 쉬워요."
      : '냉장고에 적은 것이 없어요. 있는 것을 적으면 만들 수 있는 요리를 찾아 드려요.'}</EmptyState></Card>}
    <Body>밥과 양념(간장, 고추장, 된장, 마늘, 기름 등)은 집에 있다고 보고 찾았어요. 소비기한이 지난 것은 빼고 찾아요.</Body>
  </>;
}

const styles = StyleSheet.create({
  error: { color: colors.danger },
  list: { gap: 8 },
  entry: { gap: 8 },
  panel: { gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
