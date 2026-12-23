import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Progress } from '@/components/ui/progress';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { HeartIcon } from '@/features/stickers/HeartIcon';
import { requestFor, useCommand, type PendingRequest } from '@/shared/commands';
import { useLoaded } from '@/shared/data';
import { householdToday } from '@/shared/dates';
import { Body, Button, Card, ChoiceGroup, Emoji, Field, Heading, StatusMessage } from '@/shared/ui/components';
import { colors, fonts } from '@/shared/ui/theme';
import {
  changeFamilyWish, checkWishTitle, createWishRequestId, defaultWishHearts, getFamilyWish, grantFamilyWish, grantedDetail, grantedWishLimit,
  isStaleWishError, makeFamilyWish, removeFamilyWish, wishDaysAtLeast, wishErrorMessage, wishHeartOptions, wishHearts, wishProgress, wishReady,
  wishRemaining, wishSince, wishTitleLimit, wishWriter, type FamilyWish, type WishBoard,
} from './wish';

/**
 * The board for `useLoaded`. Each read is a new object: after a command the screen waits for the board read again, and
 * tells it from the one the command acted on by that.
 */
export const fetchWishBoard = async ({ householdId }: { householdId: string }): Promise<WishBoard> => ({ ...(await getFamilyWish(householdId)) });

/** What a wish says and the hearts it takes: the same fields to make one and to change one. */
function WishForm({ initial, dailyLimit, submitLabel, busyLabel, busy, disabled, onSubmit, onCancel }: {
  initial?: { title: string; hearts: number }; dailyLimit: number; submitLabel: string; busyLabel: string; busy: boolean; disabled: boolean;
  onSubmit: (title: string, hearts: number) => void; onCancel?: () => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [hearts, setHearts] = useState(initial?.hearts ?? defaultWishHearts);
  const [titleError, setTitleError] = useState('');
  const days = wishDaysAtLeast(hearts, dailyLimit);
  const submit = () => {
    const checked = checkWishTitle(title);
    if (checked.error !== undefined) setTitleError(checked.error);
    else onSubmit(checked.title, hearts);
  };
  return <>
    <Field label="소원" placeholder="예: 치킨 파티, 놀이공원 가기" value={title} maxLength={wishTitleLimit} editable={!disabled} error={titleError}
      onChangeText={(next) => { setTitle(next); setTitleError(''); }} returnKeyType="done" />
    <ChoiceGroup label="필요한 하트" options={wishHeartOptions(initial?.hearts)} value={String(hearts)} disabled={disabled}
      onChange={(value) => setHearts(Number(value))} />
    {days !== null && <Body>{`하루에 하트 ${dailyLimit}개까지 모여서, ${hearts}개는 빨라도 ${days}일이 걸려요.`}</Body>}
    <Button label={busy ? busyLabel : submitLabel} disabled={disabled} onPress={submit} />
    {onCancel && <Button variant="outline" label="고치기 취소" disabled={disabled} onPress={onCancel} />}
  </>;
}

/**
 * S23-E: what the household wishes for together and how far along it is. Anyone in it writes the wish down, changes it,
 * takes it away or, once the hearts are gathered, says it came true. The hearts are the ones earned since the wish was
 * made; they are not spent, so the sticker book keeps its total. A command the wish no longer allows (someone else was
 * first) is explained and the board is read again.
 */
export function WishView({ householdId, refreshSignal = 0 }: { householdId: string; refreshSignal?: number }) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const today = householdToday();
  const [asked, setAsked] = useState(0);
  const state = useLoaded(fetchWishBoard, { householdId }, wishErrorMessage, refreshSignal + asked);
  // What is open on the wish card, and for which wish: another wish starts closed.
  const [opened, setOpened] = useState<{ wishId: string; part: 'changing' | 'removing' } | null>(null);
  const [answer, setAnswer] = useState<{ visit: number; notice?: string; error?: string } | null>(null);
  // The board a finished command acted on: until the one read after it arrives, nothing more is sent.
  const [settling, setSettling] = useState<WishBoard | null>(null);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const board = state.value;
  const waiting = busy || (settling !== null && settling === board);
  // What a command answered stays until the screen is shown again.
  const said = answer?.visit === refreshSignal ? answer : null;

  // What is sent is also what the request is told by: sent again as it was it is the same request, changed it is another.
  const send = <Input,>(command: (input: Input, requestId: string) => Promise<unknown>, input: Input, done: string) => void run(async () => {
    setAnswer(null);
    try {
      await command(input, requestFor(pending, input, createWishRequestId));
      setAnswer({ visit: refreshSignal, notice: done });
    } catch (failure) {
      setAnswer({ visit: refreshSignal, error: wishErrorMessage(failure) });
      // Anything else can be sent again as it is: the same request, so the server answers it once.
      if (!isStaleWishError(failure)) return;
    }
    // Done, or the wish is no longer as shown: the next command is a new request, and the board is read again.
    pending.current = null;
    setOpened(null);
    setSettling(board);
    setAsked((count) => count + 1);
  });
  const make = (title: string, heartsNeeded: number) => send(makeFamilyWish, { householdId, title, heartsNeeded }, `소원을 정했어요: ${title}`);
  const change = (wish: FamilyWish, title: string, heartsNeeded: number) => send(changeFamilyWish,
    { householdId, wishId: wish.id, expectedVersion: wish.version, title, heartsNeeded }, `소원을 고쳤어요: ${title}`);
  const remove = (wish: FamilyWish) => send(removeFamilyWish,
    { householdId, wishId: wish.id, expectedVersion: wish.version }, `소원을 지웠어요: ${wish.title}`);
  const grant = (wish: FamilyWish) => send(grantFamilyWish,
    { householdId, wishId: wish.id, expectedVersion: wish.version }, `소원을 이뤘어요! 축하해요: ${wish.title}`);

  const answered = <>
    {!!said?.notice && <StatusMessage>{said.notice}</StatusMessage>}
    {!!said?.error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{said.error}</Text>}
  </>;
  if (state.status === 'loading') return <Body>가족 소원을 불러오고 있어요.</Body>;
  if (state.status === 'error' || !board) return <>
    {answered}
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{state.error}</Text>
    <Button variant="outline" label="가족 소원 다시 불러오기" onPress={state.retry} />
  </>;
  const { wish } = board;
  const ready = !!wish && wishReady(wish);
  const part = wish && opened?.wishId === wish.id ? opened.part : 'view';
  return <>
    {answered}
    {wish ? <Card>
      <Heading>지금 소원</Heading>
      <View style={styles.titleRow}>
        <Emoji size={30}>🎁</Emoji>
        <Text style={styles.title}>{wish.title}</Text>
      </View>
      <View accessible accessibilityLabel={`하트 ${wish.hearts_needed}개 가운데 ${wishHearts(wish)}개를 모았어요.`} style={styles.heartsRow}>
        <HeartIcon size={28} />
        <Text style={styles.hearts}>{`${wishHearts(wish)} / ${wish.hearts_needed}`}</Text>
      </View>
      {/* The line above says the hearts; the bar repeats them for the eye only (aria-hidden hides it on the web and on phones). */}
      <View testID="wish-bar" aria-hidden>
        <Progress value={wishProgress(wish)} className="h-3 bg-secondary" indicatorClassName="bg-primary" />
      </View>
      <Body>{ready ? '하트를 다 모았어요! 가족과 함께 소원을 이룬 다음 눌러 주세요.' : `하트 ${wishRemaining(wish)}개를 더 모으면 소원을 이룰 수 있어요.`}</Body>
      <Body>{[wishWriter(wish, me, names), wishSince(wish, today)].filter(Boolean).join(' ')}</Body>
      {part === 'view' && <>
        {ready && <Button label={busy ? '기록하는 중…' : '🎉 소원을 이뤘어요'} accessibilityLabel={busy ? '기록하는 중' : '소원을 이뤘어요'}
          disabled={waiting} onPress={() => grant(wish)} />}
        <Button variant="outline" label="소원 고치기" disabled={waiting} onPress={() => setOpened({ wishId: wish.id, part: 'changing' })} />
        <Button variant="danger" label="소원 지우기" disabled={waiting} onPress={() => setOpened({ wishId: wish.id, part: 'removing' })} />
      </>}
      {/* Changed by someone else meanwhile: the form starts again from what the wish says now. */}
      {part === 'changing' && <WishForm key={wish.version} initial={{ title: wish.title, hearts: wish.hearts_needed }} dailyLimit={board.daily_limit}
        submitLabel="고친 소원 저장" busyLabel="저장하는 중…" busy={busy} disabled={waiting}
        onSubmit={(title, hearts) => change(wish, title, hearts)} onCancel={() => setOpened(null)} />}
      {part === 'removing' && <>
        <Body>{`'${wish.title}' 소원을 지울까요? 모은 하트와 스티커는 그대로예요. 지운 소원은 이룬 소원에 남지 않고, 새 소원은 하트를 0개부터 모아요.`}</Body>
        <Button variant="danger" label={busy ? '지우는 중…' : '지우기 확정'} disabled={waiting} onPress={() => remove(wish)} />
        <Button variant="outline" label="지우기 취소" disabled={waiting} onPress={() => setOpened(null)} />
      </>}
    </Card> : <Card>
      <Heading>가족 소원 정하기</Heading>
      <Body>가족이 함께 이루고 싶은 일을 하나 정해요. 소원을 정한 뒤에 모은 하트가 다 차면 이룰 수 있어요. 하트는 쓰이지 않고 스티커북에 그대로 남아요.</Body>
      <WishForm dailyLimit={board.daily_limit} submitLabel="소원 정하기" busyLabel="정하는 중…" busy={busy} disabled={waiting} onSubmit={make} />
    </Card>}
    {board.granted.length > 0 && <Card>
      <Heading>이룬 소원</Heading>
      <View accessibilityRole="list" accessibilityLabel="이룬 소원" style={styles.granted}>
        {board.granted.map((entry) => <View key={entry.id} accessible accessibilityLabel={`${entry.title}, ${grantedDetail(entry, today)}`} style={styles.grantedRow}>
          <Emoji size={24}>🎉</Emoji>
          <View style={styles.grantedText}>
            <Text style={styles.grantedTitle}>{entry.title}</Text>
            <Text style={styles.grantedDetail}>{grantedDetail(entry, today)}</Text>
          </View>
        </View>)}
      </View>
      {board.granted.length >= grantedWishLimit && <Body>{`최근에 이룬 소원 ${grantedWishLimit}개를 보여요.`}</Body>}
    </Card>}
  </>;
}

const styles = StyleSheet.create({
  error: { color: colors.danger },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1, fontFamily: fonts.heading, fontSize: 22, color: colors.text },
  heartsRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hearts: { fontFamily: fonts.heading, fontSize: 24, color: colors.text },
  granted: { gap: 8 },
  grantedRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  grantedText: { flex: 1 },
  grantedTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  grantedDetail: { fontSize: 14, color: colors.softText },
});
