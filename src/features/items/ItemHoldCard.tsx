import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { Body, Button, Card, EmptyState, Heading, StatusMessage } from '@/shared/ui/components';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { householdToday } from '@/shared/dates';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { holdErrorMessage, holdItem, holdLine, isChangedHolderError, isMissingItemError, releaseItem } from './holds';
import { useItemHold } from './useHolds';
import { requestFor } from './useItems';

type Props = {
  householdId: string;
  itemId: string;
  signal?: number;
  /** The thing is gone (deleted meanwhile): the screen around this card reads it again. */
  onGone: () => void;
};

/**
 * S23-I on ITM-003: who took the thing from its place, and since when. Anyone of the household says they have it now,
 * or that it is back. The item's place and its last check are left as they are. While the mark loads and when it
 * cannot load (for example before the server has the feature) the card is not there.
 */
export function ItemHoldCard({ householdId, itemId, signal = 0, onGone }: Props) {
  const { session } = useAuth();
  const names = useMemberNames();
  const me = session?.user.id;
  const [reload, setReload] = useState(0);
  const state = useItemHold(householdId, itemId, signal + reload);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  // One request at a time: sent again as it was, it keeps its id; taking and putting back never share one.
  const pending = useRef<PendingRequest>(null);
  if (!state.value || !me) return null;
  const hold = state.value.find((entry) => entry.item_id === itemId) ?? null;
  const mine = hold?.holder_id === me;
  const readAgain = () => setReload((value) => value + 1);

  const fail = (nextError: unknown) => {
    setError(holdErrorMessage(nextError));
    if (isChangedHolderError(nextError)) readAgain();
    if (isMissingItemError(nextError)) onGone();
  };
  const take = () => run(async () => {
    const input = { householdId, itemId, expectedHolderId: hold?.holder_id ?? null };
    setMessage('');
    setError('');
    try {
      const { heldAt } = await holdItem(input, requestFor(pending, { hold: input }));
      pending.current = null;
      // Shown at once; the read that follows brings the mark as the server keeps it.
      state.change(() => [{ item_id: itemId, item_name: hold?.item_name ?? '', holder_id: me, held_at: heldAt || new Date().toISOString() }]);
      readAgain();
      setMessage(hold ? '지금은 내가 쓰는 것으로 바꿨어요.' : '쓰는 중으로 표시했어요.');
    } catch (nextError) {
      fail(nextError);
    }
  });
  const putBack = (holderId: string) => run(async () => {
    const input = { householdId, itemId, expectedHolderId: holderId };
    setMessage('');
    setError('');
    try {
      await releaseItem(input, requestFor(pending, { release: input }));
      pending.current = null;
      state.change(() => []);
      readAgain();
      setMessage('제자리에 둔 것으로 표시했어요.');
    } catch (nextError) {
      fail(nextError);
    }
  });

  return <Card>
    <Heading>지금 쓰는 사람</Heading>
    {hold ? <EmptyState emoji="🙋">{holdLine(hold, me, householdToday(), names)}</EmptyState>
      : <Body>쓰는 사람이 없어요. 가져가서 쓰는 동안 표시해 두면 가족이 찾아다니지 않아도 돼요.</Body>}
    {!hold && <Button variant="outline" label="내가 쓰는 중이에요" disabled={busy} onPress={() => void take()} />}
    {hold && !mine && <Button variant="outline" label="지금은 내가 써요" disabled={busy} onPress={() => void take()} />}
    {hold && <Button variant="outline" label={mine ? '제자리에 뒀어요' : '제자리에 돌아왔어요'} disabled={busy} onPress={() => void putBack(hold.holder_id)} />}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {!!message && <StatusMessage>{message}</StatusMessage>}
  </Card>;
}
