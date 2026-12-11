import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { Body, Button, Card, Heading } from '@/shared/ui/components';
import { deleteLocation, isStaleLocationError, locationErrorMessage, type Location } from './locations';
import { requestFor, useCommand, type PendingRequest } from './useLocations';

type Props = { householdId: string; location: Location; onDeleted: () => void; onStale: () => void };

/** P-06: no cascading delete. Child locations and items must be moved or deleted first. */
export function LocationDelete({ householdId, location, onDeleted, onStale }: Props) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);

  const remove = () => run(async () => {
    const input = { householdId, locationId: location.id, expectedVersion: location.version };
    setError('');
    try {
      await deleteLocation(input, requestFor(pending, input));
      pending.current = null;
      onDeleted();
    } catch (nextError) {
      setError(locationErrorMessage(nextError));
      if (isStaleLocationError(nextError) || (nextError as { message?: string })?.message === 'LOCATION_NOT_EMPTY') {
        setConfirming(false);
        onStale();
      }
    }
  });

  return <Card>
    <Heading>장소 삭제</Heading>
    {location.child_count > 0 || location.item_count > 0
      ? <Body>하위 장소나 물건이 있어 지금은 삭제할 수 없어요. 먼저 다른 곳으로 옮기거나 삭제해 주세요.</Body>
      : confirming ? <>
        <Body>{`'${location.name}'을(를) 삭제할까요? 삭제하면 장소 목록에서 사라져요.`}</Body>
        <Button variant="danger" label={busy ? '삭제하는 중…' : '삭제 확정'} disabled={busy} onPress={() => void remove()} />
        <Button variant="outline" label="삭제 취소" disabled={busy} onPress={() => { setConfirming(false); setError(''); }} />
      </> : <Button variant="danger" label="장소 삭제" onPress={() => setConfirming(true)} />}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
  </Card>;
}
