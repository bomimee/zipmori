import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { createShoppingRequestId, shoppingErrorMessage, withStored, type BoughtItem, type ShoppingList } from '@/features/shopping/shopping';
import { useShoppingList } from '@/features/shopping/useShoppingList';
import { formatDay, householdToday } from '@/shared/dates';
import { ABOVE, useRowCommands } from '@/shared/rowCommands';
import { Body, Button, Card, ChoiceGroup, Emoji, EmptyState, ListRow, StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import { suggestDay, type PutPlace, type Suggestion } from './foodGuide';
import { fridgeErrorMessage, fridgePlaces, placeEmoji, placeLabel, putFridgeItems, wrongUseBy, type FridgePlace } from './fridge';
import { UseByField } from './FridgeForm';
import { placeFor, usePutPlaces, type PutPlaces } from './putPlaces';

const placeChoices: readonly { value: PutPlace; label: string }[] = [
  ...fridgePlaces.map(({ value, label, emoji }) => ({ value, label: `${emoji} ${label}` })), { value: 'NONE', label: '안 넣음' },
];
const placeOrder: readonly (PutPlace | null)[] = [null, 'FRIDGE', 'FREEZER', 'PANTRY', 'NONE'];

/** What the person changed on a line; the rest is as its name says, also a date that was not given or taken out (''). */
type Change = { place?: PutPlace; useBy?: string };
type Row = { line: BoughtItem; place: PutPlace | null; useBy: string; suggestion: Suggestion | null };

const rowOf = (line: BoughtItem, change: Change | undefined, kept: PutPlaces, today: string): Row => {
  const place = change?.place ?? placeFor(line.title, kept);
  // Counted from the day it was bought, which may be some days ago.
  const suggestion = place && place !== 'NONE' ? suggestDay(line.title, place, today, householdToday(new Date(line.bought_at))) : null;
  return { line, place, suggestion, useBy: change?.useBy ?? suggestion?.day ?? '' };
};
const isSuggested = ({ useBy, suggestion }: Row) => !!useBy && useBy === suggestion?.day;
const goesIn = (row: Row): row is Row & { place: FridgePlace } => row.place !== null && row.place !== 'NONE';
const detailOf = (row: Row, today: string) => (goesIn(row)
  ? [placeLabel(row.place), row.useBy && !wrongUseBy(row.useBy) && `${isSuggested(row) ? '권장 ' : ''}${formatDay(row.useBy, today)}까지`].filter(Boolean).join(' · ')
  : '냉장고에 넣지 않아요');

/**
 * S24-J-A: everything bought, put in the fridge in one go. Each line already has its place, from its name or from how
 * the person put it right before, and a vegetable or fruit the day it is best eaten by; only what is wrong is changed.
 * What the app cannot place comes first with its choices open, and is left on the shopping list when it is not chosen.
 */
export function PutAwayView({ householdId, refreshSignal = 0, onOpenFridge, onClose }: {
  householdId: string; refreshSignal?: number; onOpenFridge: () => void; onClose: () => void;
}) {
  const { session } = useAuth();
  const today = householdToday();
  const { asked, busy, run, said, say, hush, request, settle } = useRowCommands(refreshSignal, fridgeErrorMessage, createShoppingRequestId);
  const state = useShoppingList(householdId, refreshSignal + asked);
  const { kept, learn } = usePutPlaces(session?.user.id, householdId, refreshSignal);
  const [changes, setChanges] = useState<Record<string, Change>>({});
  const [open, setOpen] = useState<string | null>(null);
  // The line whose date was refused: said there until it is changed, not while a date is being typed.
  const [refused, setRefused] = useState<string | null>(null);

  const failure = (text: string) => <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{text}</Text>;
  if (state.status === 'loading' || !kept) return <Body>산 것을 불러오고 있어요.</Body>;
  const list = state.value;
  if (state.status === 'error' || !list) return <>
    {failure(state.error || shoppingErrorMessage(null))}
    <Button variant="outline" label="산 것 다시 불러오기" onPress={state.retry} />
  </>;

  // By the place each had when the screen was shown, so that a row stays where it is while it is changed.
  const orderOf = (line: BoughtItem) => placeOrder.indexOf(placeFor(line.title, kept));
  const rows = list.bought.filter((line) => line.stored === false).sort((one, other) => orderOf(one) - orderOf(other))
    .map((line) => rowOf(line, changes[line.id], kept, today));
  const going = rows.filter(goesIn);
  const unsure = rows.filter((row) => row.place === null).length;
  const wrongDay = going.find((row) => wrongUseBy(row.useBy));

  const change = (id: string, part: Change) => {
    hush();
    setRefused(null);
    setChanges((current) => ({ ...current, [id]: { ...current[id], ...part } }));
  };
  const choose = ({ line }: Row, place: PutPlace) => {
    change(line.id, { place });
    learn(line.title, place);
  };
  const put = () => void run(async () => {
    if (wrongDay) {
      // The line may be out of sight above the button, so it is said here too.
      say(ABOVE, { error: `${wrongDay.line.title}: ${wrongUseBy(wrongDay.useBy)}` });
      setOpen(wrongDay.line.id);
      setRefused(wrongDay.line.id);
      return;
    }
    await settle(ABOVE, state.change, async () => {
      const foods = going.map((row) => ({ shoppingItemId: row.line.id, title: row.line.title, place: row.place, useBy: row.useBy || null, suggested: isSuggested(row) }));
      const input = { householdId, foods };
      const answers = await putFridgeItems(input, request('put', input));
      const done = answers.filter(({ outcome }) => outcome === 'PUT');
      const passed = answers.length - done.length;
      const undated = foods.some((food) => food.suggested && done.some(({ shoppingItemId, item }) => shoppingItemId === food.shoppingItemId && item && !item.use_by));
      setOpen(null);
      return {
        notice: [done.length ? `냉장고에 ${done.length}개를 넣었어요.` : '',
          passed ? `${passed}개는 다른 가족이 먼저 넣었거나 살 것으로 되돌려서 그대로 두었어요.` : '',
          undated ? '권장 날짜는 서버를 업데이트한 뒤부터 함께 저장돼요.' : ''].filter(Boolean).join(' '),
        change: (now: ShoppingList) => answers.reduce((current, { shoppingItemId, outcome }) =>
          (shoppingItemId && outcome !== 'GONE' ? withStored(current, shoppingItemId) : current), now),
      };
    });
  });

  return <>
    {!!said?.notice && <Card>
      <StatusMessage>{said.notice}</StatusMessage>
      <View style={styles.buttons}>
        <View style={styles.grow}><Button label="냉장고 보기" onPress={onOpenFridge} /></View>
        <View style={styles.grow}><Button variant="outline" label="장보기로 가기" onPress={onClose} /></View>
      </View>
    </Card>}
    {rows.length ? <Card>
      <Body>칸은 이름을 보고 미리 골랐어요. 틀린 것만 눌러서 바꿔 주세요.</Body>
      {going.some(isSuggested) && <Body>채소와 과일의 권장 날짜는 집에서 보통 맛있게 먹을 수 있는 때예요. 산 날부터 세었고, 상태를 보고 판단해 주세요.</Body>}
      <View accessibilityRole="list" accessibilityLabel="산 것" style={styles.list}>
        {rows.map((row) => {
          const { line, place } = row;
          const choices = <ChoiceGroup label="칸" accessibilityLabel={`${line.title} 칸`} options={placeChoices} value={place ?? ''} disabled={busy} onChange={(next) => choose(row, next)} />;
          if (place === null) return <View key={line.id} role="group" accessibilityLabel={`${line.title} 넣을 곳`} style={styles.panel}>
            <Text style={styles.title}>{line.title}</Text>
            <Body>어디에 넣을지 골라 주세요.</Body>
            {choices}
          </View>;
          return <View key={line.id} style={styles.entry}>
            <ListRow title={line.title} detail={detailOf(row, today)} leading={<Emoji size={22}>{goesIn(row) ? placeEmoji(row.place) : '🚫'}</Emoji>}
              disabled={busy} onPress={() => { hush(); setOpen((current) => (current === line.id ? null : line.id)); }} />
            {open === line.id && <View role="group" accessibilityLabel={`${line.title} 바꾸기`} style={styles.panel}>
              {choices}
              {goesIn(row) && <UseByField value={row.useBy} suggestion={row.suggestion} error={refused === line.id ? wrongUseBy(row.useBy) : undefined} disabled={busy}
                onChange={(useBy) => change(line.id, { useBy: useBy === row.suggestion?.day ? undefined : useBy })} />}
            </View>}
          </View>;
        })}
      </View>
      {unsure > 0 && <Body>{`칸을 고르지 않은 ${unsure}개는 산 것에 그대로 남아요.`}</Body>}
      {!!said?.error && failure(said.error)}
      <Button label={going.length ? `${going.length}개 냉장고에 넣기` : '넣을 것이 없어요'} disabled={busy || !going.length} onPress={put} />
    </Card> : !said?.notice && <EmptyState emoji="🧊">냉장고에 넣을 것이 없어요. 장보기에서 산 것을 표시하면 여기에 모여요.</EmptyState>}
  </>;
}

const styles = StyleSheet.create({
  error: { color: colors.danger },
  list: { gap: 8 },
  entry: { gap: 8 },
  buttons: { flexDirection: 'row', gap: 8 },
  grow: { flex: 1 },
  panel: { gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  title: { fontSize: 16, fontWeight: '600', color: colors.text },
});
