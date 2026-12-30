import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLoaded } from '@/shared/data';
import { ABOVE, FIELD, useRowCommands } from '@/shared/rowCommands';
import { Body, Button, Card, ChipButton, Heading, MultiChoiceGroup, PillButton, StatusMessage } from '@/shared/ui/components';
import { QuickAddField } from '@/shared/ui/QuickAddField';
import { colors } from '@/shared/ui/theme';
import { checkTitle, createShoppingRequestId, shoppingTitleLimit, type ShoppingList } from './shopping';
import { addStaple, getStaples, offeredStaples, removeStaple, splitStaples, stapleErrorMessage, withoutStaple, withStaple, type Staple } from './staples';

const fetchStaples = ({ householdId }: { householdId: string }) => getStaples(householdId);

/**
 * S24-M: what the household often buys. Closed it is one button; open, the names are chosen and written on the list
 * together, or the kept names are changed. A name is kept by typing it, or by pressing one that was on the list lately.
 * On a server that does not keep them yet there is nothing to see.
 */
export function StaplesCard({ householdId, list, refreshSignal, busy: listBusy, onWrite }: {
  householdId: string; list: ShoppingList; refreshSignal: number;
  /** The list is being changed. */
  busy: boolean;
  /** Writes the names on the list; `written` is called once they are there. */
  onWrite: (titles: string[], written: () => void) => void;
}) {
  const { asked, busy: ownBusy, run, said, say, hush, request, settle } = useRowCommands(refreshSignal, stapleErrorMessage, createShoppingRequestId);
  const state = useLoaded(fetchStaples, { householdId }, stapleErrorMessage, refreshSignal + asked);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [draft, setDraft] = useState('');
  const busy = listBusy || ownBusy;

  if (state.status === 'ready' && !state.value) return null;
  if (!open) return <Button variant="outline" label="⭐ 자주 사는 것에서 고르기" accessibilityLabel="자주 사는 것에서 고르기" disabled={busy} onPress={() => setOpen(true)} />;
  const close = () => { hush(); setPicked([]); setEditing(false); setOpen(false); };
  const failure = (text: string) => <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{text}</Text>;
  const staples = state.value;
  if (!staples) return <Card>
    <Heading>자주 사는 것</Heading>
    {state.status === 'loading' ? <Body>자주 사는 것을 불러오고 있어요.</Body> : <>
      {failure(state.error)}
      <Button variant="outline" label="자주 사는 것 다시 불러오기" onPress={state.retry} />
    </>}
  </Card>;

  const keep = (at: string, value: string) => void run(async () => {
    const checked = checkTitle(value, '이름');
    if (checked.error !== undefined) {
      say(at, { error: checked.error });
      return;
    }
    const { title } = checked;
    // The first name kept is seldom the last: it stays where names are kept.
    setEditing(true);
    await settle(at, state.change, async () => {
      const input = { householdId, title };
      const staple = await addStaple(input, request('keep', input));
      // A name typed while this one was being saved stays.
      setDraft((current) => (at === FIELD && current.trim() === title ? '' : current));
      return { notice: `자주 사는 것에 저장했어요: ${title}`, change: (now: Staple[] | null) => (now && staple.id ? withStaple(now, staple) : now) };
    });
  });
  const forget = (staple: Staple) => void run(async () => {
    await settle(ABOVE, state.change, async () => {
      const input = { householdId, stapleId: staple.id };
      await removeStaple(input, request('forget', input));
      return { notice: `자주 사는 것에서 지웠어요: ${staple.title}`, change: (now: Staple[] | null) => now && withoutStaple(now, staple.id) };
    });
  });

  if (editing || !staples.length) {
    const offered = offeredStaples(staples, list);
    return <Card>
      <Heading>{staples.length ? '자주 사는 것 고치기' : '자주 사는 것'}</Heading>
      {!staples.length && <Body>우유나 휴지처럼 자주 사는 것을 저장해 두세요. 다음부터 골라서 한 번에 살 것에 넣을 수 있어요.</Body>}
      <QuickAddField label="자주 사는 것 적기" placeholder="예: 우유, 휴지" value={draft} onChangeText={(next) => { setDraft(next); hush(FIELD); }} onAdd={() => keep(FIELD, draft)}
        addLabel="자주 사는 것에 저장" error={said?.at === FIELD ? said.error : undefined} notice={said?.at === FIELD ? said.notice : undefined} busy={busy} maxLength={shoppingTitleLimit} />
      {offered.length > 0 && <View role="group" accessibilityLabel="장보기에 있던 것 저장하기" style={styles.group}>
        <Text style={styles.label}>장보기에 있던 것</Text>
        <Body>누르면 저장해요.</Body>
        <View style={styles.chips}>{offered.map((title) => <ChipButton key={title} emoji="⭐" label={title} accessibilityLabel={`자주 사는 것에 저장: ${title}`} disabled={busy} onPress={() => keep(ABOVE, title)} />)}</View>
      </View>}
      {staples.length > 0 && <View role="group" accessibilityLabel="저장한 것 지우기" style={styles.group}>
        <Text style={styles.label}>{`저장한 것 ${staples.length}개`}</Text>
        <Body>누르면 지워요. 살 것에 적은 것은 그대로예요.</Body>
        <View style={styles.chips}>{staples.map((staple) => <ChipButton key={staple.id} emoji="🗑️" label={staple.title} accessibilityLabel={`자주 사는 것에서 지우기: ${staple.title}`} disabled={busy} onPress={() => forget(staple)} />)}</View>
      </View>}
      {said?.at === ABOVE && !!said.notice && <StatusMessage>{said.notice}</StatusMessage>}
      {said?.at === ABOVE && !!said.error && failure(said.error)}
      <Button variant="outline" label={staples.length ? '다 고쳤어요' : '닫기'} onPress={() => (staples.length ? setEditing(false) : close())} />
    </Card>;
  }

  const { toPick, listed } = splitStaples(staples, list);
  // What was written down or taken off meanwhile is not chosen any more.
  const chosen = toPick.filter((staple) => picked.includes(staple.id));
  return <Card>
    <Heading>자주 사는 것</Heading>
    {toPick.length > 0 && <MultiChoiceGroup label="살 것에 넣을 것을 골라 주세요" options={toPick.map(({ id, title }) => ({ value: id, label: title }))}
      values={chosen.map(({ id }) => id)} disabled={busy} onChange={setPicked} />}
    {listed.length > 0 && <Body>{toPick.length ? `이미 살 것에 있어요: ${listed.map(({ title }) => title).join(', ')}` : '저장한 것이 모두 이미 살 것에 있어요.'}</Body>}
    <View style={styles.chips}>
      {toPick.length > 1 && <PillButton label={chosen.length === toPick.length ? '모두 빼기' : '모두 고르기'} disabled={busy}
        onPress={() => setPicked(chosen.length === toPick.length ? [] : toPick.map(({ id }) => id))} />}
      <PillButton label="목록 고치기" accessibilityLabel="자주 사는 것 고치기" disabled={busy} onPress={() => { hush(); setEditing(true); }} />
      <PillButton label="닫기" accessibilityLabel="자주 사는 것 닫기" onPress={close} />
    </View>
    {toPick.length > 0 && <Button label={chosen.length ? `${chosen.length}개 살 것에 넣기` : '넣을 것을 골라 주세요'} disabled={busy || !chosen.length}
      onPress={() => onWrite(chosen.map(({ title }) => title), close)} />}
  </Card>;
}

const styles = StyleSheet.create({
  error: { color: colors.danger },
  group: { gap: 8 },
  label: { fontSize: 16, fontWeight: '600', color: colors.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
