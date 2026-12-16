import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel } from '@/features/household/members';
import { requestFor, useCommand, type PendingRequest } from '@/shared/commands';
import { useLoaded } from '@/shared/data';
import { errorCode, errorText } from '@/shared/errors';
import { Body, Button, Card, Heading, StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import { RoomScene } from './RoomScene';
import { fetchStickerBook } from './StickerBook';
import {
  clampPercent, createRoomRequestId, describePosition, dropSpot, listRoomStickers, moveStep, moveSticker, placeSticker, removeSticker,
  roomErrorMessage, roomLoadErrorMessage, stickerName, type RoomSticker,
} from './room';
import type { StickerId } from './stickerCatalog';
import { stickerErrorMessage } from './stickers';

type Room = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; stickers: RoomSticker[] };
const moves = [
  { label: '위로', dx: 0, dy: -moveStep }, { label: '아래로', dx: 0, dy: moveStep },
  { label: '왼쪽으로', dx: -moveStep, dy: 0 }, { label: '오른쪽으로', dx: moveStep, dy: 0 },
] as const;

/**
 * S21-D: the household's room. Tap a sticker in the room to choose it, then move, flip or put it back; place the
 * unlocked stickers that are not in the room yet. Every change is saved at once, as the person last saw the sticker.
 */
export function RoomEditor({ householdId, refreshSignal = 0 }: { householdId: string; refreshSignal?: number }) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const [room, setRoom] = useState<Room>({ status: 'loading' });
  const [bookSignal, setBookSignal] = useState(0);
  const book = useLoaded(fetchStickerBook, { householdId }, stickerErrorMessage, refreshSignal + bookSignal);
  const [selectedId, setSelectedId] = useState<StickerId | null>(null);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const [roomSignal, setRoomSignal] = useState(0);
  const reloadRoom = () => setRoomSignal((value) => value + 1);

  // The room as saved. A reload keeps the room on screen until the answer comes; an answer from before a newer
  // reload is dropped.
  useEffect(() => {
    let active = true;
    listRoomStickers(householdId).then((stickers) => {
      if (active) setRoom({ status: 'ready', stickers });
    }).catch((error: unknown) => {
      if (active) setRoom({ status: 'error', error: roomLoadErrorMessage(error) });
    });
    return () => { active = false; };
  }, [householdId, refreshSignal, roomSignal]);

  const stickers = room.status === 'ready' ? room.stickers : [];
  const selected = stickers.find((sticker) => sticker.sticker_id === selectedId) ?? null;
  const who = (id: string | null) => memberLabel(id, me, names);
  const describe = (sticker: RoomSticker) =>
    `${stickerName(sticker.sticker_id)}, ${describePosition(sticker.x, sticker.y)}, 놓은 사람 ${who(sticker.placed_by)}`;

  const command = (action: () => Promise<string>) => run(async () => {
    setNotice('');
    setFailure('');
    try {
      setNotice(await action());
      pending.current = null;
    } catch (error) {
      setFailure(roomErrorMessage(error));
      // The room changed under us: show it as it is now.
      if (errorCode(error) === 'PT409' || errorCode(error) === 'PT404') reloadRoom();
      if (errorText(error) === 'STICKER_LOCKED') setBookSignal((value) => value + 1);
    }
  });

  const place = (stickerId: StickerId) => command(async () => {
    const input = { householdId, stickerId, ...dropSpot };
    const receipt = await placeSticker(input, requestFor(pending, ['place', input], createRoomRequestId));
    const now = new Date().toISOString();
    setRoom((current) => current.status !== 'ready' ? current : { status: 'ready', stickers: [...current.stickers, {
      sticker_id: stickerId, x: receipt.x, y: receipt.y, flipped: receipt.flipped, placed_by: me ?? null, placed_at: now,
      updated_by: me ?? null, updated_at: now, version: receipt.version,
    }] });
    setSelectedId(stickerId);
    return `${stickerName(stickerId)} 스티커를 놓았어요. 방에서 골라 자리를 옮길 수 있어요.`;
  });

  const change = (sticker: RoomSticker, x: number, y: number, flipped: boolean, done: string) => command(async () => {
    const input = { householdId, stickerId: sticker.sticker_id, expectedVersion: sticker.version, x, y, flipped };
    const receipt = await moveSticker(input, requestFor(pending, ['move', input], createRoomRequestId));
    setRoom((current) => current.status !== 'ready' ? current : { status: 'ready', stickers: current.stickers.map((entry) =>
      entry.sticker_id === sticker.sticker_id ? { ...entry, x: receipt.x, y: receipt.y, flipped: receipt.flipped, version: receipt.version,
        updated_by: me ?? null, updated_at: new Date().toISOString() } : entry) });
    return done;
  });

  const putBack = (sticker: RoomSticker) => command(async () => {
    const input = { householdId, stickerId: sticker.sticker_id, expectedVersion: sticker.version };
    await removeSticker(input, requestFor(pending, ['remove', input], createRoomRequestId));
    setRoom((current) => current.status !== 'ready' ? current
      : { status: 'ready', stickers: current.stickers.filter((entry) => entry.sticker_id !== sticker.sticker_id) });
    setSelectedId(null);
    return `${stickerName(sticker.sticker_id)} 스티커를 스티커북에 넣었어요.`;
  });

  if (room.status === 'loading') return <Body>방을 불러오고 있어요.</Body>;
  if (room.status === 'error') return <>
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{room.error}</Text>
    <Button variant="outline" label="방 다시 불러오기" onPress={() => { setRoom({ status: 'loading' }); reloadRoom(); }} />
  </>;

  const placed = new Set(stickers.map((sticker) => sticker.sticker_id));
  const unlocked = book.status === 'ready' && book.value ? book.value.stickers.filter((sticker) => sticker.unlocked) : [];
  const tray = unlocked.filter((sticker) => !placed.has(sticker.id));
  const locked = book.status === 'ready' && book.value ? book.value.stickers.length - unlocked.length : 0;
  const name = selected ? stickerName(selected.sticker_id) : '';

  return <>
    <RoomScene stickers={stickers} selected={selectedId} describe={describe}
      onSelect={(sticker) => { setSelectedId(sticker.sticker_id); setNotice(''); setFailure(''); }} />
    {!!notice && <StatusMessage>{notice}</StatusMessage>}
    {!!failure && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{failure}</Text>}
    {selected ? <Card>
      <Heading>{`고른 스티커: ${name}`}</Heading>
      <Body>{`${describePosition(selected.x, selected.y)} · 놓은 사람 ${who(selected.placed_by)}`}</Body>
      {selected.updated_by !== selected.placed_by && <Body>{`마지막으로 옮긴 사람 ${who(selected.updated_by)}`}</Body>}
      <View style={styles.controls}>
        {moves.map((step) => {
          const x = clampPercent(selected.x + step.dx);
          const y = clampPercent(selected.y + step.dy);
          return <View key={step.label} style={styles.control}>
            <Button variant="outline" label={step.label} accessibilityLabel={`${name} ${step.label} 옮기기`}
              disabled={busy || (x === selected.x && y === selected.y)}
              onPress={() => change(selected, x, y, selected.flipped, `${name} 스티커를 옮겼어요. 지금 자리: ${describePosition(x, y)}.`)} />
          </View>;
        })}
      </View>
      <Button variant="outline" label="좌우 뒤집기" accessibilityLabel={`${name} 좌우 뒤집기`} disabled={busy}
        onPress={() => change(selected, selected.x, selected.y, !selected.flipped, `${name} 스티커를 뒤집었어요.`)} />
      <Button variant="outline" label="스티커북에 다시 넣기" accessibilityLabel={`${name} 스티커북에 다시 넣기`} disabled={busy}
        onPress={() => putBack(selected)} />
    </Card> : <Body>{stickers.length ? '방에서 스티커를 골라 옮기거나 뒤집을 수 있어요.' : '아직 놓은 스티커가 없어요. 아래 모은 스티커에서 골라 놓아 보세요.'}</Body>}
    <Card>
      <Heading>모은 스티커</Heading>
      {book.status === 'loading' && <Body>모은 스티커를 불러오고 있어요.</Body>}
      {book.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{book.error}</Text>
        <Button variant="outline" label="모은 스티커 다시 불러오기" onPress={book.retry} />
      </>}
      {book.status === 'ready' && !tray.length && <Body>모은 스티커를 모두 놓았어요.</Body>}
      {tray.map((sticker) => <Button key={sticker.id} variant="outline" label={`${sticker.name} 놓기`} disabled={busy} onPress={() => place(sticker.id)} />)}
      {locked > 0 && <Body>{`아직 열리지 않은 스티커 ${locked}개는 하트를 모으면 열려요.`}</Body>}
    </Card>
  </>;
}

const styles = StyleSheet.create({
  error: { color: colors.danger },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  control: { flexGrow: 1, flexBasis: '45%' },
});
