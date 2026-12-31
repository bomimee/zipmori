import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { briefList } from '@/features/shopping/shopping';
import { formatDay, householdToday } from '@/shared/dates';
import { FIELD, useRowCommands } from '@/shared/rowCommands';
import { Body, Button, Card, Emoji, EmptyState, Heading, ListRow, PillButton, RoundButton, StatusMessage } from '@/shared/ui/components';
import { QuickAddField } from '@/shared/ui/QuickAddField';
import { colors } from '@/shared/ui/theme';
import {
  addFridgeItem, badgeText, changeDraft, checkFridgeDraft, createFridgeRequestId, draftOf, draftSuggestion, emptyDraft, finishFridgeItem, fridgeDetail,
  fridgeErrorMessage, fridgeGroups, fridgePlaces, groupOf, isOver, keptSuggestion, lacksDay, putFridgeItems, splitFridgeItem, undatedText, updateFridgeItem, withEdited, withFinished, withPut,
  type FridgeDraft, type FridgeFood, type FridgeItem, type FridgePlace,
} from './fridge';
import { keepsFor } from './foodGuide';
import { FoodPicture } from './FoodPicture';
import { FridgeFields, FridgeForm } from './FridgeForm';
import { usePutPlaces } from './putPlaces';
import { SplitQuestion } from './SplitQuestion';
import { foodsOf, severalLimit, splitNames } from './severalThings';
import { useFridge } from './useFridge';

/** What is open under a row: the form to correct it, or the question whether to buy it again, eaten or thrown away. */
type Gone = keyof typeof goneWords;
/**
 * `asking`: what is asked in the form, in the place of the button pressed there, as closing the form would move it off the
 * screen: whether it was thrown away (S24-N), or is several things (S24-S).
 */
type Panel = { id: string; kind: 'EDIT' | Gone; asking?: 'DISCARD' | 'SPLIT' };
const goneWords = { FINISH: '다 먹었어요', DISCARD: '버렸어요' };
const undatedOf = (foods: readonly FridgeFood[], items: readonly (FridgeItem | null)[]) => foods.map((food, index) => undatedText(food, items[index])).find(Boolean) ?? '';
/** The person's own date, which goes on each of several things. */
const sharedDay = ([{ useBy, suggested }]: readonly FridgeFood[]) =>
  (useBy && !suggested ? `소비기한은 모두 ${formatDay(useBy, householdToday())}까지로 넣어요. 다르면 넣은 뒤에 줄을 눌러 고쳐 주세요.` : undefined);

/**
 * S24-B: what food the household has and where, the soonest use-by date first. A name is enough to put something in;
 * the place starts as the one chosen last and a date is given only when wanted. Finishing something asks whether to
 * buy it again. One command runs at a time, as on the shopping list. S24-K-A: what is past its date, what to eat first,
 * the rest and what has no date are apart, and what is past a date can be said to be thrown away. S24-K-B: a vegetable
 * or fruit is asked when it was bought, today unless said otherwise, and one that went in without a date can be given the
 * day later. S24-N: what is thrown away is remembered, also when it was not past its date yet, to be looked back on.
 * S24-R: a round mark at the end of a row says that it was eaten or thrown away; what was pressed is said in the question.
 * S24-S: several things written in one go are asked about and go in together, each with its place; what went in as one
 * can be parted from its form.
 */
export function FridgeView({ householdId, refreshSignal = 0, onReadReceipt, onReview, onCook }: {
  householdId: string; refreshSignal?: number;
  /** Opens the screen that looks back on what was thrown away (S24-N); without it none is offered. */
  onReview?: () => void;
  /** Opens the screen of what can be cooked from the fridge (S24-O); without it none is offered. */
  onCook?: () => void;
  /** Opens the screen that fills the fridge from a photo of a receipt (S24-J-B); without it none is offered. */
  onReadReceipt?: () => void;
}) {
  const today = householdToday();
  const { asked, busy, run, said, say, hush, request, settle } = useRowCommands(refreshSignal, fridgeErrorMessage, createFridgeRequestId);
  const state = useFridge(householdId, refreshSignal + asked);
  const { change } = state;
  const { session } = useAuth();
  const { kept } = usePutPlaces(session?.user.id, householdId, refreshSignal);
  const [draft, setDraft] = useState(emptyDraft());
  const [dateError, setDateError] = useState<string>();
  const [shown, setShown] = useState<FridgePlace | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);

  // S24-J-A: a vegetable or fruit comes with the day it is best eaten by. The next thing starts as bought on the day it is written.
  const edit = (part: Partial<Omit<FridgeDraft, 'suggested'>>) => {
    setDraft((current) => changeDraft(current.title.trim() ? current : { ...current, boughtOn: householdToday() }, part, draftSuggestion));
    setDateError(undefined);
    hush(FIELD);
  };
  /** What `names` are in the fridge, written or kept as `from`. */
  const partsOf = (names: string[], from: FridgeDraft) => (names.length ? foodsOf(names, from, kept ?? new Map()) : []);
  const several = partsOf(splitNames(draft.title), draft);
  const addAll = () => void run(async () => {
    const written = draft.title;
    await settle(FIELD, change, async () => {
      const input = { householdId, foods: several };
      const put = (await putFridgeItems(input, request('several', input))).map((answer) => answer.item);
      setDraft((current) => (current.title === written ? emptyDraft(current.place) : current));
      setShown((current) => (several.some((food) => food.place !== current) ? null : current));
      return { notice: `냉장고에 ${several.length}개를 넣었어요: ${briefList(several.map((food) => food.title))}${undatedOf(several, put)}`,
        change: (items) => put.reduce(withPut, items) };
    });
  });
  const addOne = () => void run(async () => {
    const checked = checkFridgeDraft(draft);
    if (checked.errors) {
      if (checked.errors.title) say(FIELD, { error: checked.errors.title });
      setDateError(checked.errors.useBy);
      return;
    }
    // Kept only where it was asked.
    const food = { ...checked.food, boughtOn: keepsFor(checked.food.title, checked.food.place) === null ? null : checked.food.boughtOn };
    await settle(FIELD, change, async () => {
      const input = { householdId, ...food };
      const item = await addFridgeItem(input, request('add', input));
      // A name typed while this one was being saved stays, with the place and date chosen for it.
      setDraft((current) => (current.title.trim() === food.title ? emptyDraft(current.place) : current));
      // What was just put in is not hidden by the place being looked at.
      setShown((current) => (current === food.place ? current : null));
      return { notice: `냉장고에 넣었어요: ${food.title}${undatedText(food, item)}`, change: (items) => withPut(items, item) };
    });
  });
  // Several things are not written as one unseen: which it is, is asked under the line.
  const add = () => (several.length ? say(FIELD, { error: '아래에서 나눠 적을지 골라 주세요.' }) : addOne());
  const split = (item: FridgeItem, foods: FridgeFood[]) => void run(async () => {
    const done = await settle(item.id, change, async () => {
      const input = { householdId, item, foods };
      const { parted, first, others } = await splitFridgeItem(input, request('split', input));
      const names = briefList(foods.map((food) => food.title));
      return {
        notice: parted ? `${foods.length}개로 나눴어요: ${names}${undatedOf(foods, [first, ...others])}`
          : `나머지 ${others.length}개는 넣었어요. 원래 것은 그사이 다른 가족이 고치거나 뺐으니 목록을 확인해 주세요: ${item.title}`,
        change: (items: FridgeItem[]) => others.reduce(withPut, withEdited(items, first)),
      };
    });
    if (done) setPanel(null);
  });
  const save = (item: FridgeItem, food: FridgeFood) => void run(async () => {
    const saved = await settle(item.id, change, async () => {
      const input = { householdId, itemId: item.id, version: item.version, recommended: item.suggested ? item.use_by : null, ...food };
      const next = await updateFridgeItem(input, request('update', input));
      return { notice: `고쳤어요: ${food.title}${undatedText(food, next)}`, change: (items) => withEdited(items, next) };
    });
    if (saved) setPanel(null);
  });
  const finish = (item: FridgeItem, buyAgain: boolean, thrownAway: boolean) => void run(async () => {
    const finished = await settle(item.id, change, async () => {
      const input = { householdId, itemId: item.id, buyAgain, thrownAway };
      const listed = await finishFridgeItem(input, request('finish', input));
      const words = listed === 'ADDED' ? ' 장보기에 적었어요.' : listed === 'ALREADY' ? ' 이미 살 것에 있어요.' : '';
      return { notice: `냉장고에서 뺐어요: ${item.title}${words && `.${words}`}`, change: (items: FridgeItem[]) => withFinished(items, item.id) };
    });
    if (finished) setPanel(null);
  });
  const toggle = (item: FridgeItem, kind: Panel['kind']) => {
    hush();
    setPanel((current) => (current?.id === item.id && current.kind === kind ? null : { id: item.id, kind }));
  };

  const items = state.value;
  const failure = (text: string) => <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{text}</Text>;
  // Another place may have been emptied meanwhile: with one place left there is nothing to choose.
  const places = fridgePlaces.map((place) => ({ ...place, count: items?.filter((item) => item.place === place.value).length ?? 0 })).filter((place) => place.count);
  const looking = places.length > 1 && places.some((place) => place.value === shown) ? shown : null;
  const rows = items?.filter((item) => looking === null || item.place === looking) ?? [];
  const marks = rows.some(isOver) ? '다 먹었으면 ✓, 버렸으면 🗑️를 눌러 주세요.' : '다 먹었으면 ✓를 눌러 주세요.';
  const groups = fridgeGroups.map((group) => ({ ...group, rows: rows.filter((item) => groupOf(item) === group.value) })).filter((group) => group.rows.length);
  // Above the list: what a command did, and a failure whose row is no longer shown.
  const above = said && said.at !== FIELD && !rows.some((item) => item.id === said.at) ? said : null;
  const answered = !!above && <>
    {!!above.notice && <StatusMessage>{above.notice}</StatusMessage>}
    {!!above.error && failure(above.error)}
  </>;
  if (state.status === 'loading') return <Body>냉장고를 불러오고 있어요.</Body>;
  if (state.status === 'error' || !items) return <>
    {answered}
    {failure(state.error)}
    <Button variant="outline" label="냉장고 다시 불러오기" onPress={state.retry} />
  </>;
  return <>
    <QuickAddField label="냉장고에 넣을 것 적기" placeholder="예: 두부 김치 우유" value={draft.title} onChangeText={(title) => edit({ title })} onAdd={add}
      addLabel="냉장고에 넣기" error={said?.at === FIELD ? said.error : undefined} notice={said?.at === FIELD ? said.notice : undefined} busy={busy}
      maxLength={severalLimit} />
    {several.length > 0 && <SplitQuestion label="여러 가지 나눠 적기" things={several} note={sharedDay(several)} busy={busy}
      split={{ label: `${several.length}개로 나눠 적기`, onPress: addAll }} other={{ label: '하나로 적기', onPress: addOne }} />}
    {/* Asked once there is something to put in, so the list stays near the top and the next thing starts without a date. */}
    {!!draft.title.trim() && !several.length && <FridgeFields draft={draft} onChange={edit} suggestion={draftSuggestion(draft)} error={dateError} disabled={busy} />}
    {!!onReadReceipt && !draft.title.trim() && <Button variant="outline" label="🧾 영수증으로 채우기" accessibilityLabel="영수증으로 채우기" disabled={busy} onPress={onReadReceipt} />}
    {answered}
    <Card>
      <Heading>{items.length ? `냉장고에 있는 것 ${items.length}개` : '냉장고에 있는 것'}</Heading>
      {items.length ? <>
        <Body>{`${items.some((item) => item.suggested) ? '소비기한이나 권장 날짜가' : '소비기한이'} 가까운 것부터 보여요. 줄을 누르면 고치고, ${marks}`}</Body>
        {!!onCook && <Button variant="outline" label="🍳 있는 것으로 해먹을 요리 보기" accessibilityLabel="있는 것으로 해먹을 요리 보기" disabled={busy} onPress={onCook} />}
        {places.length > 1 && <View style={styles.chips}>
          <PillButton label="전체" accessibilityLabel="전체 칸 보기" selected={looking === null} onPress={() => setShown(null)} />
          {places.map((place) => <PillButton key={place.value} label={`${place.label} ${place.count}`} accessibilityLabel={`${place.label} ${place.count}개만 보기`}
            selected={looking === place.value} onPress={() => setShown(place.value)} />)}
        </View>}
        {/* The headings and rows are one list of siblings: a row that comes under another heading keeps what is typed in its form. */}
        <View role="group" accessibilityLabel="냉장고에 있는 것" style={styles.list}>
          {groups.flatMap((group) => [
            <View key={group.value} style={styles.group}>
              <Emoji size={14}>{group.emoji}</Emoji>
              <Text accessibilityRole="header" style={styles.groupTitle}>{`${group.title} ${group.rows.length}개`}</Text>
            </View>,
            ...(group.rows.some(lacksDay) ? [<Body key="day">채소와 과일은 눌러서 산 날을 고르면 권장 날짜를 넣어 드려요.</Body>] : []),
            ...group.rows.map((item) => {
              const open = panel?.id === item.id ? panel.kind : null;
              const over = isOver(item);
              const mark = badgeText(item);
              const parts = open === 'EDIT' ? partsOf(splitNames(item.title), draftOf(item)) : [];
              const gone = (kind: Gone, mark: string) => <RoundButton mark={mark} accessibilityLabel={`${goneWords[kind]}: ${item.title}`}
                selected={open === kind} disabled={busy} onPress={() => toggle(item, kind)} />;
              const question = (kind: Gone, onCancel: () => void) => <View role="group" accessibilityLabel={`${item.title} ${goneWords[kind]}`} style={styles.panel}>
                <Text style={styles.question}>{`${goneWords[kind]}. 장보기에 다시 적을까요?`}</Text>
                <Body>어느 쪽이든 냉장고에서 빠져요.</Body>
                <View style={styles.chips}>
                  <Button label="장보기에 적기" accessibilityLabel={`${item.title} 장보기에 적기`} disabled={busy} onPress={() => finish(item, true, kind === 'DISCARD')} />
                  <Button variant="outline" label="적지 않기" accessibilityLabel={`${item.title} 적지 않기`} disabled={busy} onPress={() => finish(item, false, kind === 'DISCARD')} />
                  <Button variant="outline" label="취소" accessibilityLabel={`${item.title} ${goneWords[kind]} 취소`} disabled={busy} onPress={onCancel} />
                </View>
              </View>;
              return <View key={item.id} style={styles.entry}>
                <View style={styles.line}>
                  <View style={styles.grow}>
                    <ListRow title={item.title} detail={fridgeDetail(item, today)} badge={mark ? { text: mark, tone: group.value === 'PAST' ? 'danger' : 'warn' } : undefined}
                      leading={<FoodPicture title={item.title} place={item.place} />} disabled={busy} onPress={() => toggle(item, 'EDIT')} />
                  </View>
                  <View style={styles.marks}>
                    {gone('FINISH', '✓')}
                    {over && gone('DISCARD', '🗑️')}
                  </View>
                </View>
                {open !== null && open !== 'EDIT' && question(open, () => setPanel(null))}
                {open === 'EDIT' && <FridgeForm label={`${item.title} 고치기`} initial={draftOf(item)} suggest={keptSuggestion(item)} saveLabel="저장" busy={busy}
                  onSave={(food) => save(item, food)} onCancel={() => setPanel(null)}>
                  {parts.length > 0 && (panel?.asking === 'SPLIT'
                    ? <SplitQuestion label={`${item.title} 나누기`} things={parts} note={sharedDay(parts)} busy={busy}
                      split={{ label: `${parts.length}개로 나누기`, onPress: () => split(item, parts) }}
                      other={{ label: '취소', accessibilityLabel: `${item.title} 나누기 취소`, onPress: () => setPanel({ id: item.id, kind: 'EDIT' }) }} />
                    : <Button variant="outline" label={`✂️ ${parts.length}개로 나누기`} accessibilityLabel={`${parts.length}개로 나누기: ${item.title}`} disabled={busy}
                      onPress={() => { hush(); setPanel({ id: item.id, kind: 'EDIT', asking: 'SPLIT' }); }} />)}
                  {/* Past its date the row itself offers it. */}
                  {!over && (panel?.asking === 'DISCARD' ? question('DISCARD', () => setPanel({ id: item.id, kind: 'EDIT' }))
                    : <Button variant="outline" label="🗑️ 버렸어요" accessibilityLabel={`버렸어요: ${item.title}`} disabled={busy}
                      onPress={() => { hush(); setPanel({ id: item.id, kind: 'EDIT', asking: 'DISCARD' }); }} />)}
                  {/* Written down by mistake: it was neither eaten nor thrown away. */}
                  <Button variant="outline" label="냉장고에서 지우기" accessibilityLabel={`${item.title} 냉장고에서 지우기`} disabled={busy} onPress={() => finish(item, false, false)} />
                </FridgeForm>}
                {said?.error && said.at === item.id ? failure(said.error) : null}
              </View>;
            }),
          ])}
        </View>
      </> : <EmptyState emoji="🧊">아직 적은 것이 없어요. 위에 적거나, 장보기의 산 것에서 넣어 주세요.</EmptyState>}
    </Card>
    {!!onReview && <Button variant="outline" label="🗑️ 버린 음식 돌아보기" accessibilityLabel="버린 음식 돌아보기" disabled={busy} onPress={onReview} />}
  </>;
}

const styles = StyleSheet.create({
  error: { color: colors.danger },
  list: { gap: 8 },
  entry: { gap: 8 },
  group: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  groupTitle: { flexShrink: 1, fontSize: 16, fontWeight: '700', color: colors.text },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  grow: { flex: 1 },
  marks: { flexDirection: 'row', gap: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  panel: { gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  question: { fontSize: 16, fontWeight: '600', color: colors.text },
});
