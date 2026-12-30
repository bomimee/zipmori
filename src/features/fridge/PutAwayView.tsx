import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { pickPhoto, type PhotoSource } from '@/features/photos/pickPhoto';
import { buyShoppingItem, createShoppingRequestId, shoppingErrorMessage, shoppingTitleLimit, withStored, type ShoppingList } from '@/features/shopping/shopping';
import { useShoppingList } from '@/features/shopping/useShoppingList';
import { formatDay, householdToday } from '@/shared/dates';
import { isStaleError } from '@/shared/errors';
import { ABOVE, useRowCommands } from '@/shared/rowCommands';
import { Body, Button, Card, ChoiceGroup, Emoji, EmptyState, Field, ListRow, PillButton, StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import type { PutPlace } from './foodGuide';
import { boughtChoices, fridgeErrorMessage, fridgePlaces, notKnown, placeEmoji, placeLabel, putFridgeItems, wrongUseBy } from './fridge';
import { UseByField } from './FridgeForm';
import { usePutPlaces } from './putPlaces';
import { goesIn, isSuggested, putRows, wrongIn, type Change, type PutRow } from './putRows';
import { matchReceipt, noReceipt, readReceipt, receiptErrorMessage, receiptQuality, withDone, withRead, type Match, type Receipt } from './receipt';
import { ReceiptCard } from './ReceiptCard';

const placeChoices: readonly { value: PutPlace; label: string }[] = [
  ...fridgePlaces.map(({ value, label, emoji }) => ({ value, label: `${emoji} ${label}` })), { value: 'NONE', label: '안 넣음' },
];
/** How many things the server puts in at once. */
const putLimit = 100;
/** Where what the receipt's reader answered is said. */
const RECEIPT = 'receipt';

function detailOf(row: PutRow, today: string) {
  if (!goesIn(row)) return '냉장고에 넣지 않아요';
  if (!row.useBy || wrongUseBy(row.useBy)) return placeLabel(row.place);
  if (isSuggested(row) && row.useBy < today) return `${placeLabel(row.place)} · 권장 날짜 지남 · 상태를 확인하세요`;
  return `${placeLabel(row.place)} · ${isSuggested(row) ? '권장 ' : ''}${formatDay(row.useBy, today)}까지`;
}
/** Stands for the days the list and the receipts say, among the answers to '언제 샀어요?'. */
const asRecorded = 'RECORDED';
/** From which day the recommended dates of these rows are counted. */
function countedFrom(rows: readonly PutRow[], today: string) {
  const [day, ...others] = new Set(rows.map((row) => row.boughtOn));
  if (others.length) return '권장 날짜는 장보기와 영수증에 적힌 날부터 세었어요.';
  if (day === null) return '산 날을 몰라서 권장 날짜를 넣지 않아요.';
  const when = formatDay(day, today);
  // "오늘", "어제", but "1월 3일 (일)에".
  return `권장 날짜는 ${when}${when.endsWith(')') ? '에' : ''} 산 것으로 세었어요.`;
}
const namesOf = (rows: readonly PutRow[]) => `${rows.slice(0, 3).map((row) => row.title.trim()).join(', ')}${rows.length > 3 ? ` 외 ${rows.length - 3}개` : ''}`;
/** What the photos gave, and what became of the lines that are not among the rows. */
function summaryOf({ lines, photos, unread, repeated, empty }: Receipt, matches: ReadonlyMap<string, Match>) {
  if (!photos) return '';
  const bought = [...matches.values()].flatMap((match) => (match.kind === 'BOUGHT' ? [match.line] : []));
  const stored = bought.filter((line) => line.stored).length;
  return [
    lines.length ? `AI가 사진 ${photos}장에서 ${lines.length}개를 읽었어요.` : '',
    empty ? '방금 사진에서는 산 것을 찾지 못했어요. 영수증이 크고 또렷하게 나오게 다시 찍어 주세요.' : '',
    repeated ? `앞 사진과 겹치는 ${repeated}개는 뺐어요.` : '',
    bought.length > stored ? `${bought.length - stored}개는 장보기의 산 것과 합쳤어요.` : '',
    stored ? `${stored}개는 이미 냉장고에 넣은 것이라 뺐어요.` : '',
    unread ? `글자를 읽지 못한 것이 ${unread}개 있어요. 냉장고에서 직접 적어 주세요.` : '',
  ].filter(Boolean).join(' ');
}

/**
 * S24-J-A: everything bought, put in the fridge in one go. Each line already has its place, from its name or from how
 * the person put it right before, and a vegetable or fruit the day it is best eaten by; only what is wrong is changed.
 * What the app cannot place comes first with its choices open, and is left on the shopping list when it is not chosen.
 * S24-J-B: what was read from a receipt joins the same rows, once for what the list has already. A name on it that
 * still waits to be bought is marked as bought when it is put in. S24-K-B: the day it was all bought is said once above
 * the rows, for the vegetables and fruit whose recommended date is counted from it, and can be changed there.
 */
export function PutAwayView({ householdId, refreshSignal = 0, startWithReceipt = false, onOpenFridge, onClose }: {
  householdId: string; refreshSignal?: number;
  /** The receipt was asked for: its part is open from the start. */
  startWithReceipt?: boolean;
  onOpenFridge: () => void; onClose: () => void;
}) {
  const { session } = useAuth();
  const today = householdToday();
  const { asked, busy, run, said, say, hush, request, settle } = useRowCommands(refreshSignal, fridgeErrorMessage, createShoppingRequestId);
  const state = useShoppingList(householdId, refreshSignal + asked);
  const { kept, learn } = usePutPlaces(session?.user.id, householdId, refreshSignal);
  const [changes, setChanges] = useState<Record<string, Change>>({});
  const [open, setOpen] = useState<string | null>(null);
  // The row whose name or date was refused: said there until it is changed, not while it is being typed.
  const [refused, setRefused] = useState<string | null>(null);
  const [receipt, setReceipt] = useState(noReceipt);
  const [withReceipt, setWithReceipt] = useState(startWithReceipt);
  const [reading, setReading] = useState(false);
  // The day the person said all of it was bought, null when they do not know; undefined: as recorded.
  const [bought, setBought] = useState<string | null>();
  const [asking, setAsking] = useState(false);

  const failure = (text: string) => <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{text}</Text>;
  if (state.status === 'loading' || !kept) return <Body>산 것을 불러오고 있어요.</Body>;
  const list = state.value;
  if (state.status === 'error' || !list) return <>
    {failure(state.error || shoppingErrorMessage(null))}
    <Button variant="outline" label="산 것 다시 불러오기" onPress={state.retry} />
  </>;

  const matches = matchReceipt(receipt.lines, list);
  const rows = putRows({ list, lines: receipt.lines, matches, changes, kept, boughtOn: bought });
  const ready = rows.filter(goesIn);
  const going = ready.slice(0, putLimit);
  const unsure = rows.filter((row) => row.place === null);
  const unsureBought = unsure.filter((row) => !row.read).length;
  const marked = going.filter((row) => row.waiting);
  const dated = ready.filter((row) => row.keeps);

  const change = ({ id, receiptId }: PutRow, part: Change) => {
    hush();
    setRefused(null);
    // What was changed on the receipt's line before it was found on the list goes on from there.
    setChanges((current) => ({ ...current, [id]: { ...(receiptId ? current[receiptId] : undefined), ...current[id], ...part } }));
  };
  const choose = (row: PutRow, place: PutPlace) => {
    change(row, { place });
    learn(row.title, place);
  };
  const read = (source: PhotoSource) => void run(async () => {
    hush();
    try {
      const picked = await pickPhoto(source, { quality: receiptQuality });
      if (picked.kind === 'canceled') return;
      if (picked.kind === 'denied') {
        say(RECEIPT, { error: '카메라 권한이 없어 찍을 수 없어요. 기기 설정에서 카메라 권한을 허용하거나 앨범에서 골라 주세요.' });
        return;
      }
      setReading(true);
      const answer = await readReceipt(householdId, picked.photo);
      setReceipt((current) => withRead(current, answer, today));
    } catch (error) {
      say(RECEIPT, { error: receiptErrorMessage(error) });
    } finally {
      setReading(false);
    }
  });
  const put = () => void run(async () => {
    const wrong = going.find((row) => wrongIn(row));
    if (wrong) {
      // The row may be out of sight above the button, so it is said here too.
      const { title, useBy } = wrongIn(wrong)!;
      say(ABOVE, { error: title ?? `${wrong.title}: ${useBy}` });
      setOpen(wrong.id);
      setRefused(wrong.id);
      return;
    }
    await settle(ABOVE, state.change, async () => {
      const foods = going.map((row) => ({
        ...(row.shoppingItemId ? { shoppingItemId: row.shoppingItemId } : {}), title: row.title.trim(), place: row.place, useBy: row.useBy || null, suggested: isSuggested(row), boughtOn: row.boughtOn,
      }));
      const input = { householdId, foods };
      const id = request('put', input);
      for (const row of marked) {
        try {
          await buyShoppingItem({ householdId, itemId: row.shoppingItemId! }, createShoppingRequestId());
        } catch (error) {
          // Someone marked it, or took it off the list, meanwhile: putting it in says what became of it.
          if (!isStaleError(error)) throw error;
        }
      }
      const answers = await putFridgeItems(input, id);
      const became = going.map((row, index) => ({ row, ...answers[index] }));
      const done = became.filter(({ outcome }) => outcome === 'PUT');
      const passed = became.length - done.length;
      const undated = done.some(({ row, item }) => isSuggested(row) && item && !item.use_by);
      const dealtWith = became.filter(({ outcome }) => outcome !== 'GONE').map(({ row }) => row);
      setOpen(null);
      setBought(undefined);
      setAsking(false);
      setReceipt((current) => withDone(current, new Set(dealtWith.flatMap((row) => row.receiptId ?? []))));
      return {
        notice: [done.length ? `냉장고에 ${done.length}개를 넣었어요.` : '',
          passed ? `${passed}개는 다른 가족이 먼저 넣었거나 살 것으로 되돌려서 그대로 두었어요.` : '',
          undated ? '권장 날짜는 서버를 업데이트한 뒤부터 함께 저장돼요.' : ''].filter(Boolean).join(' '),
        change: (now: ShoppingList) => dealtWith.reduce((current, { shoppingItemId }) => (shoppingItemId ? withStored(current, shoppingItemId) : current), now),
      };
    });
  });

  const above = said?.at === RECEIPT ? null : said;
  return <>
    {!!above?.notice && <Card>
      <StatusMessage>{above.notice}</StatusMessage>
      <View style={styles.buttons}>
        <View style={styles.grow}><Button label="냉장고 보기" onPress={onOpenFridge} /></View>
        <View style={styles.grow}><Button variant="outline" label="장보기로 가기" onPress={onClose} /></View>
      </View>
    </Card>}
    <ReceiptCard open={withReceipt} onOpen={() => setWithReceipt(true)} busy={busy} reading={reading} summary={summaryOf(receipt, matches)}
      error={said?.at === RECEIPT ? said.error : undefined} onRead={read} />
    {rows.length ? <Card>
      <Body>{rows.some((row) => row.read) ? '칸은 이름을 보고 미리 골랐어요. 이름이나 칸이 틀린 것만 눌러서 바꿔 주세요.' : '칸은 이름을 보고 미리 골랐어요. 틀린 것만 눌러서 바꿔 주세요.'}</Body>
      {dated.length > 0 && <View role="group" accessibilityLabel="채소와 과일 산 날" style={styles.panel}>
        {asking ? <ChoiceGroup label="언제 샀어요?" options={[{ value: asRecorded, label: '적힌 날 그대로' }, ...boughtChoices(today, [bought ?? null])]}
          value={bought === undefined ? asRecorded : bought ?? notKnown} disabled={busy}
          onChange={(day) => { hush(); setBought(day === asRecorded ? undefined : day === notKnown ? null : day); }} />
          : <Text style={styles.title}>언제 샀어요?</Text>}
        <Body>{countedFrom(dated, today)}</Body>
        {!asking && <View style={styles.start}><PillButton label="산 날 바꾸기" disabled={busy} onPress={() => setAsking(true)} /></View>}
        <Body>권장 날짜는 채소와 과일을 집에서 보통 맛있게 먹을 수 있는 때예요. 상태를 보고 판단해 주세요.</Body>
      </View>}
      <View accessibilityRole="list" accessibilityLabel="산 것" style={styles.list}>
        {rows.map((row) => {
          const wrong = refused === row.id ? wrongIn(row) : null;
          const name = row.read && <Field label="이름" value={row.title} maxLength={shoppingTitleLimit} error={wrong?.title} editable={!busy}
            onChangeText={(title) => change(row, { title })} />;
          const choices = <ChoiceGroup label="칸" accessibilityLabel={`${row.title} 칸`} options={placeChoices} value={row.place ?? ''} disabled={busy} onChange={(next) => choose(row, next)} />;
          if (row.place === null) return <View key={row.id} role="group" accessibilityLabel={`${row.title} 넣을 곳`} style={styles.panel}>
            {name || <Text style={styles.title}>{row.title}</Text>}
            <Body>어디에 넣을지 골라 주세요.</Body>
            {choices}
          </View>;
          return <View key={row.id} style={styles.entry}>
            <ListRow title={row.title} detail={detailOf(row, today)} leading={<Emoji size={22}>{goesIn(row) ? placeEmoji(row.place) : '🚫'}</Emoji>}
              disabled={busy} onPress={() => { hush(); setOpen((current) => (current === row.id ? null : row.id)); }} />
            {open === row.id && <View role="group" accessibilityLabel={`${row.title} 바꾸기`} style={styles.panel}>
              {name}
              {choices}
              {goesIn(row) && <UseByField value={row.useBy} suggestion={row.suggestion} error={wrong?.useBy} disabled={busy}
                onChange={(useBy) => change(row, { useBy: useBy === row.suggestion?.day ? undefined : useBy })} />}
            </View>}
          </View>;
        })}
      </View>
      {unsureBought > 0 && <Body>{`칸을 고르지 않은 ${unsureBought}개는 산 것에 그대로 남아요.`}</Body>}
      {unsure.length > unsureBought && <Body>{`영수증에서 읽은 것 중 칸을 고르지 않은 ${unsure.length - unsureBought}개는 넣지 않아요.`}</Body>}
      {marked.length > 0 && <Body>{`넣으면 '살 것'에서도 산 것으로 표시돼요: ${namesOf(marked)}`}</Body>}
      {ready.length > putLimit && <Body>{`한 번에 ${putLimit}개까지 넣어요. 나머지는 그다음에 넣을 수 있어요.`}</Body>}
      {!!above?.error && failure(above.error)}
      <Button label={going.length ? `${going.length}개 냉장고에 넣기` : '넣을 것이 없어요'} disabled={busy || !going.length} onPress={put} />
    </Card> : !above?.notice && <EmptyState emoji="🧊">냉장고에 넣을 것이 없어요. 장보기에서 산 것을 표시하거나 영수증을 읽으면 여기에 모여요.</EmptyState>}
  </>;
}

const styles = StyleSheet.create({
  error: { color: colors.danger },
  list: { gap: 8 },
  entry: { gap: 8 },
  buttons: { flexDirection: 'row', gap: 8 },
  start: { flexDirection: 'row' },
  grow: { flex: 1 },
  panel: { gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  title: { fontSize: 16, fontWeight: '600', color: colors.text },
});
