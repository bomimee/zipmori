import { useMemo, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { coupangSearchUrl } from '@/features/consumables/consumables';
import { addFridgeItem, draftSuggestion, fridgeErrorMessage, undatedText, type FridgeDraft, type FridgeFood } from '@/features/fridge/fridge';
import { FoodPicture } from '@/features/fridge/FoodPicture';
import { FridgeForm } from '@/features/fridge/FridgeForm';
import { SplitQuestion } from '@/features/fridge/SplitQuestion';
import { namesKept, severalLimit, splitNames } from '@/features/fridge/severalThings';
import { countToPutAway, placeFor, usePutPlaces } from '@/features/fridge/putPlaces';
import { useTimesThrown } from '@/features/fridge/useWaste';
import { wasteHint } from '@/features/fridge/waste';
import { useMemberNames } from '@/features/household/MemberNames';
import { householdToday } from '@/shared/dates';
import { FIELD, useRowCommands, type Done as DoneWith } from '@/shared/rowCommands';
import { Body, Button, Card, ChipButton, EmptyState, Heading, StatusMessage } from '@/shared/ui/components';
import { CheckRow } from '@/shared/ui/CheckRow';
import { QuickAddField } from '@/shared/ui/QuickAddField';
import { colors } from '@/shared/ui/theme';
import {
  addShoppingItem, boughtDetail, boughtListLimit, buyConsumableSupply, buyShoppingItem, checkShoppingTitle, createShoppingRequestId,
  itemDetail, removeShoppingItem, returnShoppingItem, shoppingErrorMessage,
  supplyDetail, supplyLink, supplySearchWords, waitingCount, withAdded, withBought, withRemoved, withReturned, withStored,
  type BoughtItem, type ShoppingItem, type ShoppingList, type ShoppingSupply,
} from './shopping';
import { addShoppingItems, partedNotice, splitShoppingItem, writtenNotice, type AddedItem } from './staples';
import { StaplesCard } from './StaplesCard';
import { useShoppingList } from './useShoppingList';

const rowOf = {
  supply: (supply: ShoppingSupply) => `supply:${supply.consumable_id}`,
  item: (item: ShoppingItem) => `item:${item.id}`,
  bought: (line: BoughtItem) => `bought:${line.id}`,
};
type Done = DoneWith<ShoppingList>;
/** Where what went wrong with the names chosen from the often bought ones is said: under their card. */
const STAPLES = 'staples';

/**
 * S23-G: what the household has to buy. A consumable whose replacement is near or past is on the list by itself; anyone
 * writes down what else is needed, and whoever bought a thing checks it. What was bought stays for a week and can be
 * put back. One command runs at a time; what it did shows at once and the list is then read again, so what the
 * others did meanwhile shows too. S24-N: a line says so when the household threw that food away again and again lately.
 * S24-Q: each line has the picture of what it is. S24-S: several things written in one go are asked about and written together.
 * S24-T: a line that was kept as one and holds several names can be parted into a line for each.
 */
export function ShoppingListView({ householdId, refreshSignal = 0, onOpenConsumable, onPutAway, onReadReceipt, onStored }: {
  householdId: string; refreshSignal?: number;
  /** The consumable a part is for (CNS-003): its details, its purchase link and where it is marked as replaced. */
  onOpenConsumable: (consumableId: string) => void;
  /** Opens the screen that puts everything bought in the fridge in one go (S24-J-A). */
  onPutAway: () => void;
  /** Opens the same screen to photograph a receipt (S24-J-B): what is on the list is marked as bought (S24-L), and the rest need not be on it. */
  onReadReceipt: () => void;
  /** S24-K-A: something of the list went in the fridge, so what is known of the fridge is out of date. */
  onStored?: () => void;
}) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const today = householdToday();
  const { asked, busy, run, said, say, hush, request, settle } = useRowCommands(refreshSignal, shoppingErrorMessage, createShoppingRequestId);
  const state = useShoppingList(householdId, refreshSignal + asked);
  const { change } = state;
  const { kept } = usePutPlaces(me, householdId, refreshSignal);
  const thrown = useTimesThrown(householdId, refreshSignal);
  const [draft, setDraft] = useState('');
  // The bought line whose form for the fridge is open (S24-B).
  const [storing, setStoring] = useState<string | null>(null);
  // The line that is asked about: whether to part it (S24-T).
  const [parting, setParting] = useState<string | null>(null);
  const waitingItems = state.value?.items;
  const namesOf = useMemo(() => new Map(waitingItems?.map((item) => [item.id, namesKept(item.title)])), [waitingItems]);
  const act = (at: string, work: () => Promise<Done>) => void run(async () => { await settle(at, change, work); });

  const edit = (next: string) => {
    setDraft(next);
    // What was said about the last line is not about the one being typed.
    hush(FIELD);
  };
  const addOne = () => void run(async () => {
    const checked = checkShoppingTitle(draft);
    if (checked.error !== undefined) {
      say(FIELD, { error: checked.error });
      return;
    }
    const { title } = checked;
    await settle(FIELD, change, async () => {
      const input = { householdId, title };
      const receipt = await addShoppingItem(input, request('add', input));
      // A name typed while this one was being saved stays.
      setDraft((current) => (current.trim() === title ? '' : current));
      return {
        notice: `살 것에 적었어요: ${title}`,
        change: (list) => (receipt.id ? withAdded(list, { id: receipt.id, title, created_by: me ?? null }) : list),
      };
    });
  });
  /** The lines that were written for several names, on the list on screen. */
  const withWritten = (list: ShoppingList, items: readonly AddedItem[]) => items.filter((item) => item.outcome === 'ADDED')
    .reduce((now, { id, title }) => withAdded(now, { id, title, created_by: me ?? null }), list);
  // Several names in one step, `at` saying where they were asked for. One that waits on the list already is passed over.
  const writeAll = (at: string, titles: string[], written: () => void) => void run(async () => {
    const done = await settle(at, change, async () => {
      const input = { householdId, titles };
      const items = await addShoppingItems(input, request(at, input));
      return { notice: writtenNotice(items), change: (list: ShoppingList) => withWritten(list, items) };
    });
    if (done) written();
  });
  // S24-M: the names chosen from what the household often buys.
  const writeStaples = (titles: string[], written: () => void) => writeAll(STAPLES, titles, written);
  // S24-S: the names written in one go. They are not written as one unseen: which it is, is asked under the line.
  const several = splitNames(draft);
  const addAll = () => writeAll(FIELD, several, () => setDraft((current) => (current === draft ? '' : current)));
  const add = () => (several.length ? say(FIELD, { error: '아래에서 나눠 적을지 골라 주세요.' }) : addOne());
  const buy = (item: ShoppingItem) => act(rowOf.item(item), async () => {
    const input = { householdId, itemId: item.id };
    await buyShoppingItem(input, request('buy', input));
    const bought: BoughtItem = { id: item.id, title: item.title, consumable_id: null, bought_by: me ?? null, bought_at: new Date().toISOString() };
    return { notice: `샀어요: ${item.title}`, change: (list) => withBought(list, bought) };
  });
  const buySupply = (supply: ShoppingSupply) => act(rowOf.supply(supply), async () => {
    const input = { householdId, consumableId: supply.consumable_id, round: supply.round };
    const receipt = await buyConsumableSupply(input, request('supply', input));
    const bought: BoughtItem = {
      id: receipt.id, title: supply.title, consumable_id: supply.consumable_id, bought_by: me ?? null, bought_at: new Date().toISOString(),
    };
    return {
      notice: `샀어요: ${supply.title}. 바꾼 뒤에는 소모품에서 교체 완료를 눌러 주세요.`,
      // Without the mark's id it could not be put back: the list read next shows it.
      change: (list) => (receipt.id ? withBought(list, bought) : list),
    };
  });
  const putBack = (line: BoughtItem) => act(rowOf.bought(line), async () => {
    const input = { householdId, itemId: line.id };
    await returnShoppingItem(input, request('return', input));
    return { notice: `다시 살 것으로 옮겼어요: ${line.title}`, change: (list) => withReturned(list, line.id) };
  });
  const remove = (item: ShoppingItem) => act(rowOf.item(item), async () => {
    const input = { householdId, itemId: item.id };
    await removeShoppingItem(input, request('remove', input));
    return { notice: `목록에서 지웠어요: ${item.title}`, change: (list) => withRemoved(list, item.id) };
  });
  const part = (item: ShoppingItem, titles: string[]) => act(rowOf.item(item), async () => {
    const input = { householdId, itemId: item.id, titles };
    const done = await splitShoppingItem(input, request('part', input));
    // Whoever took the line off, it waits no longer.
    return { notice: partedNotice(item.title, done), change: (list) => withWritten(withRemoved(list, item.id), done.items) };
  });
  // S24-B: what was bought goes in the fridge under its own name unless it is changed in the form.
  const store = (line: BoughtItem, food: FridgeFood) => void run(async () => {
    const stored = await settle(rowOf.bought(line), change, async () => {
      const input = { householdId, shoppingItemId: line.id, ...food };
      const item = await addFridgeItem(input, request('store', input));
      return { notice: `냉장고에 넣었어요: ${food.title}${undatedText(food, item)}`, change: (now: ShoppingList) => withStored(now, line.id) };
    }, fridgeErrorMessage);
    if (stored) onStored?.();
  });
  // S24-J-A: where its name says it goes and, for a vegetable or fruit, the day it is best eaten by, counted from the day it was bought.
  const draftFor = (line: BoughtItem): FridgeDraft => {
    const known = placeFor(line.title, kept ?? new Map());
    const place = known === null || known === 'NONE' ? 'FRIDGE' : known;
    const bare: FridgeDraft = { title: line.title, place, useBy: '', suggested: true, boughtOn: householdToday(new Date(line.bought_at)) };
    return { ...bare, useBy: draftSuggestion(bare)?.day ?? '' };
  };
  // S22-K: the shop opens only when someone presses; the app reads no price and adds no partner tag.
  const open = async (at: string, address: string, failed: string) => {
    hush();
    try {
      await Linking.openURL(address);
    } catch {
      say(at, { error: failed });
    }
  };

  const list = state.value;
  // Put in the fridge or put back, here or by someone else: the form does not open by itself when the line is bought again.
  if (storing !== null && list && !list.bought.some((line) => line.id === storing && line.stored === false)) setStoring(null);
  // Parted, bought or taken off: it is not asked again by itself when the line is put back.
  if (parting !== null && list && !list.items.some((item) => item.id === parting)) setParting(null);
  const failure = (text: string) => <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{text}</Text>;
  /** Under the row that was pressed, while it is where it was. */
  const under = (row: string) => (said?.error && said.at === row ? failure(said.error) : null);
  const rows = list ? [...list.supplies.map(rowOf.supply), ...list.items.map(rowOf.item), ...list.bought.map(rowOf.bought)] : [];
  // Above the lists: what a command did, and a failure whose row is no longer shown.
  const above = said && said.at !== FIELD && !rows.includes(said.at) ? said : null;
  const answered = !!above && <>
    {!!above.notice && <StatusMessage>{above.notice}</StatusMessage>}
    {!!above.error && failure(above.error)}
  </>;
  if (state.status === 'loading') return <Body>장보기 목록을 불러오고 있어요.</Body>;
  if (state.status === 'error' || !list) return <>
    {answered}
    {failure(state.error)}
    <Button variant="outline" label="장보기 목록 다시 불러오기" onPress={state.retry} />
  </>;
  const waiting = waitingCount(list);
  const toPutAway = kept ? countToPutAway(list, kept) : 0;
  return <>
    <QuickAddField label="살 것 적기" placeholder="예: 우유 건전지 치즈" value={draft} onChangeText={edit} onAdd={add} addLabel="살 것 목록에 추가"
      error={said?.at === FIELD ? said.error : undefined} notice={said?.at === FIELD ? said.notice : undefined} busy={busy} maxLength={severalLimit} />
    {several.length > 0 && <SplitQuestion label="여러 가지 나눠 적기" things={several.map((title) => ({ title }))} busy={busy}
      split={{ label: `${several.length}개로 나눠 적기`, onPress: addAll }} other={{ label: '하나로 적기', onPress: addOne }} />}
    <StaplesCard householdId={householdId} list={list} refreshSignal={refreshSignal} busy={busy} onWrite={writeStaples} />
    {answered}
    <Card>
      <Heading>{waiting ? `살 것 ${waiting}개` : '살 것'}</Heading>
      <Body>교체일이 다가온 소모품은 자동으로 올라와요. 산 사람이 눌러서 표시해 주세요.</Body>
      {waiting ? <View accessibilityRole="list" accessibilityLabel="살 것" style={styles.list}>
        {list.supplies.map((supply) => {
          const row = rowOf.supply(supply);
          const link = supplyLink(supply);
          const words = supplySearchWords(supply);
          return <View key={row} style={styles.entry}>
            <View style={styles.line}>
              <View style={styles.grow}>
                <CheckRow title={supply.title} detail={supplyDetail(supply)} leading={<FoodPicture title={supply.title} />} checked={false} disabled={busy} onPress={() => buySupply(supply)} />
              </View>
              <ChipButton stacked emoji="🧻" label="소모품" accessibilityLabel={`소모품 보기: ${supply.title}`}
                onPress={() => onOpenConsumable(supply.consumable_id)} />
            </View>
            <View style={styles.chips}>
              <ChipButton emoji="🛒" label="쿠팡 최저가" accessibilityLabel={`쿠팡에서 최저가 검색: ${words}`}
                onPress={() => void open(row, coupangSearchUrl(words), '쿠팡을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.')} />
              {link !== null && <ChipButton emoji="🔗" label="구매 링크" accessibilityLabel={`구매 링크 열기: ${supply.title}`}
                onPress={() => void open(row, link, '구매 링크를 열지 못했어요. 소모품에서 주소를 확인해 주세요.')} />}
            </View>
            {under(row)}
          </View>;
        })}
        {list.items.map((item) => {
          const parts = namesOf.get(item.id) ?? [];
          return <View key={rowOf.item(item)} style={styles.entry}>
            <View style={styles.line}>
              <View style={styles.grow}>
                <CheckRow title={item.title} detail={[itemDetail(item, me, names), wasteHint(item.title, thrown)].filter(Boolean).join(' · ')}
                  leading={<FoodPicture title={item.title} />} checked={false} disabled={busy} onPress={() => buy(item)} />
              </View>
              <ChipButton stacked emoji="🗑️" label="지우기" accessibilityLabel={`목록에서 지우기: ${item.title}`} disabled={busy} onPress={() => remove(item)} />
            </View>
            {parts.length > 0 && (parting === item.id
              ? <SplitQuestion label={`${item.title} 나누기`} things={parts.map((title) => ({ title }))} busy={busy}
                split={{ label: `${parts.length}개로 나누기`, onPress: () => part(item, parts) }}
                other={{ label: '취소', accessibilityLabel: `${item.title} 나누기 취소`, onPress: () => setParting(null) }} />
              : <View style={styles.chips}><ChipButton emoji="✂️" label={`${parts.length}개로 나누기`} accessibilityLabel={`${parts.length}개로 나누기: ${item.title}`} disabled={busy}
                onPress={() => { hush(); setParting(item.id); }} /></View>)}
            {under(rowOf.item(item))}
          </View>;
        })}
      </View> : <EmptyState emoji="🛒">살 것이 없어요. 필요한 것이 생기면 위에 적어 주세요.</EmptyState>}
    </Card>
    <Button variant="outline" label="🧾 영수증으로 산 것 표시하기" accessibilityLabel="영수증으로 산 것 표시하기" disabled={busy} onPress={onReadReceipt} />
    {list.bought.length > 0 && <Card>
      <Heading>산 것 (최근 7일)</Heading>
      <Body>{`잘못 표시했으면 다시 눌러서 살 것으로 되돌려요.${list.bought.some((line) => line.stored === false) ? ' 먹을 것은 냉장고에 넣어 두세요.' : ''}`}</Body>
      {toPutAway > 1 && <Button label={`🧊 ${toPutAway}개 한꺼번에 냉장고에 넣기`} accessibilityLabel={`산 것 ${toPutAway}개 한꺼번에 냉장고에 넣기`} disabled={busy} onPress={onPutAway} />}
      <View accessibilityRole="list" accessibilityLabel="산 것" style={styles.list}>
        {list.bought.map((line) => {
          const consumableId = line.consumable_id;
          return <View key={rowOf.bought(line)} style={styles.entry}>
            <View style={styles.line}>
              <View style={styles.grow}>
                <CheckRow title={line.title} detail={boughtDetail(line, me, today, names)} leading={<FoodPicture title={line.title} />} checked strike disabled={busy} onPress={() => putBack(line)} />
              </View>
              {consumableId !== null && <ChipButton stacked emoji="🧻" label="소모품" accessibilityLabel={`소모품 보기: ${line.title}`}
                onPress={() => onOpenConsumable(consumableId)} />}
            </View>
            {line.stored === false && (storing === line.id
              ? <FridgeForm label={`${line.title} 냉장고에 넣기`} initial={draftFor(line)} suggest={draftSuggestion} saveLabel="냉장고에 넣기" busy={busy}
                onSave={(food) => store(line, food)} onCancel={() => setStoring(null)} />
              : <View style={styles.chips}><ChipButton emoji="🧊" label="냉장고에 넣기" accessibilityLabel={`냉장고에 넣기: ${line.title}`} disabled={busy}
                onPress={() => { hush(); setStoring(line.id); }} /></View>)}
            {under(rowOf.bought(line))}
          </View>;
        })}
      </View>
      {list.bought.length >= boughtListLimit && <Body>{`최근에 산 것 ${boughtListLimit}개까지 보여요.`}</Body>}
    </Card>}
  </>;
}

const styles = StyleSheet.create({
  error: { color: colors.danger },
  list: { gap: 8 },
  entry: { gap: 8 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  grow: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
