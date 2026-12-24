import { useRef, useState, type ReactNode } from 'react';
import { Text } from 'react-native';
import { Body, Button, Card, Feedback, Heading, StatusMessage } from '@/shared/ui/components';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel } from '@/features/household/members';
import { LocationBrowser } from '@/features/locations/LocationBrowser';
import {
  deleteItem, formatItemPlace, getItem, isStaleItemError, itemCategoryLabels, itemErrorMessage, moveItem,
  verifyItemLocation, type Item, type ItemPlace,
} from './items';
import { ItemHoldCard } from './ItemHoldCard';
import { requestFor, useItemDetail } from './useItems';

type Props = {
  householdId: string;
  itemId: string;
  refreshSignal?: number;
  onEdit: (item: Item) => void;
  onOpenLocation: (locationId: string) => void;
  /** Leave the screen: the item was deleted here or is no longer available. */
  onClose: () => void;
  /** ITM003_Photos, composed by the route. */
  renderPhotos?: (item: Item, signal: number) => ReactNode;
  /** ITM003_LinkedTasks with ITM003_BTN_AddTask, composed by the route. */
  renderTasks?: (item: Item, signal: number) => ReactNode;
  /** ITM003_LinkedConsumables with ITM003_BTN_AddConsumable, composed by the route. */
  renderConsumables?: (item: Item, signal: number) => ReactNode;
};

const formatTime = (value: string) => new Date(value).toLocaleString('ko-KR');

/** ITM-003: where the item is, who last checked it, who is using it now (S23-I), and edit, move, verify and delete. */
export function ItemDetail({ householdId, itemId, refreshSignal = 0, onEdit, onOpenLocation, onClose, renderPhotos, renderTasks, renderConsumables }: Props) {
  const { session } = useAuth();
  const names = useMemberNames();
  const [reload, setReload] = useState(0);
  const signal = refreshSignal + reload;
  const detail = useItemDetail(householdId, itemId, signal);
  const [moving, setMoving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const refresh = () => setReload((value) => value + 1);
  const item = detail.item;

  if (detail.status === 'loading') return <Feedback state="loading" />;
  if (!item) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <Button label="물건 목록으로" onPress={onClose} /> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }

  const report = (nextError: unknown) => {
    setError(itemErrorMessage(nextError));
    if (isStaleItemError(nextError)) refresh();
  };
  const start = () => { setMessage(''); setError(''); };

  const move = (place: ItemPlace) => run(async () => {
    setMoving(false);
    start();
    if (place.id === item.location_id) return;
    const input = { householdId, itemId: item.id, expectedVersion: item.version, locationId: place.id };
    try {
      await moveItem(input, requestFor(pending, input));
      pending.current = null;
      setMessage(`'${item.name}'을(를) ${formatItemPlace(place.trail)}(으)로 옮겼어요.`);
      refresh();
    } catch (nextError) {
      report(nextError);
    }
  });

  // ITM-003 rule: read the latest location right before confirming it.
  const verify = () => run(async () => {
    start();
    try {
      const latest = await getItem(householdId, item.id);
      if (latest.location_id !== item.location_id) {
        setError(`다른 가족이 위치를 바꿨어요. 지금 위치는 ${formatItemPlace(latest.location_path)}예요. 확인한 뒤 다시 눌러 주세요.`);
        refresh();
        return;
      }
      const input = { householdId, itemId: item.id, locationId: latest.location_id };
      await verifyItemLocation(input, requestFor(pending, input));
      pending.current = null;
      setMessage(`${formatItemPlace(latest.location_path)}에 있는 것을 확인했어요.`);
      refresh();
    } catch (nextError) {
      report(nextError);
    }
  });

  if (moving) {
    return <LocationBrowser householdId={householdId} mode={{ kind: 'place', onSelect: (place) => void move(place), onCancel: () => setMoving(false) }} />;
  }

  const facts = [
    `카테고리: ${itemCategoryLabels[item.category]}`,
    `수량: ${item.quantity}개`,
    item.brand && `브랜드: ${item.brand}`,
    item.model_name && `모델명: ${item.model_name}`,
    item.purchase_date && `구매일: ${item.purchase_date}`,
    item.tags.length > 0 && `태그: ${item.tags.join(', ')}`,
  ].filter((fact): fact is string => !!fact);

  return <>
    <Card>
      <Heading>{item.name}</Heading>
      <Body>{`위치: ${formatItemPlace(item.location_path)}`}</Body>
      <Body>{`마지막 확인: ${formatTime(item.last_verified_at)} · ${memberLabel(item.last_verified_by, session?.user.id, names)}`}</Body>
      <Button label={busy ? '확인하는 중…' : '이 위치에 있어요'} disabled={busy} onPress={() => void verify()} />
      <Button variant="outline" label={busy ? '처리하는 중…' : '위치 이동'} disabled={busy} onPress={() => { start(); setMoving(true); }} />
      <Button variant="outline" label="보관 장소 보기" disabled={busy} onPress={() => onOpenLocation(item.location_id)} />
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
      {!!message && <StatusMessage>{message}</StatusMessage>}
    </Card>
    <ItemHoldCard householdId={householdId} itemId={item.id} signal={signal} onGone={refresh} />
    {renderPhotos?.(item, signal)}
    <Card>
      <Heading>물건 정보</Heading>
      {facts.map((fact) => <Body key={fact}>{fact}</Body>)}
      {!!item.description && <Body>{item.description}</Body>}
      <Button variant="outline" label="수정" disabled={busy} onPress={() => onEdit(item)} />
    </Card>
    {renderTasks?.(item, signal)}
    {renderConsumables?.(item, signal)}
    <ItemDelete key={item.version} householdId={householdId} item={item} onDeleted={onClose} onStale={(text) => { start(); setError(text); refresh(); }} />
  </>;
}

// A stale copy is reported to the detail, which re-reads it (this card then restarts).
function ItemDelete({ householdId, item, onDeleted, onStale }: { householdId: string; item: Item; onDeleted: () => void; onStale: (message: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const remove = () => run(async () => {
    const input = { householdId, itemId: item.id, expectedVersion: item.version };
    setError('');
    try {
      await deleteItem(input, requestFor(pending, input));
      pending.current = null;
      onDeleted();
    } catch (nextError) {
      if (isStaleItemError(nextError)) onStale(itemErrorMessage(nextError));
      else setError(itemErrorMessage(nextError));
    }
  });
  return <Card>
    <Heading>물건 삭제</Heading>
    {confirming ? <>
      <Body>{`'${item.name}'을(를) 삭제할까요? 삭제하면 물건 목록과 검색에서 사라져요.`}</Body>
      <Button variant="danger" label={busy ? '삭제하는 중…' : '삭제 확정'} disabled={busy} onPress={() => void remove()} />
      <Button variant="outline" label="삭제 취소" disabled={busy} onPress={() => { setConfirming(false); setError(''); }} />
    </> : <Button variant="danger" label="물건 삭제" onPress={() => setConfirming(true)} />}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
  </Card>;
}
