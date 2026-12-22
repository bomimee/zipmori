import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Body, Button, Card, Emoji, EmptyState, Feedback, Heading, StatusMessage, TileButton, Tiles } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import { LocationBrowser } from './LocationBrowser';
import { LocationDelete } from './LocationDelete';
import { LocationTrail } from './LocationTrail';
import {
  formatLocationTrail, isStaleLocationError, locationDepth, locationErrorMessage, locationKindEmoji, locationKindLabels,
  maxLocationDepth, trailOf, updateLocation, type Location, type LocationTarget,
} from './locations';
import { requestFor, useCommand, useLocationDetail, useLocationList, type PendingRequest } from './useLocations';

type Props = {
  householdId: string;
  locationId: string;
  refreshSignal?: number;
  /** A place inside, or an upper place from the trail. */
  onOpen: (location: Pick<Location, 'id'>) => void;
  onAddChild: (parent: LocationTarget) => void;
  onEdit: (location: Location) => void;
  /** Leave the screen: the location was deleted here or is no longer available. */
  onClose: () => void;
  /** LOC003_Items: the items stored here, re-read whenever this screen reloads. */
  renderItems?: (location: Location, signal: number) => ReactNode;
  /** LOC003_Photos, composed by the route and shown first (S22-J). */
  renderPhotos?: (location: Location, signal: number) => ReactNode;
};

/**
 * LOC-003: path, type, description, child locations and items, with move and delete. S22-I: the path is a row of chips,
 * and what is inside (places as tiles, then the items kept here) shares one card, so the nesting is seen at a glance.
 * S22-J: the photos come first, where adding one is easy to find.
 */
export function LocationDetail({ householdId, locationId, refreshSignal = 0, onOpen, onAddChild, onEdit, onClose, renderItems, renderPhotos }: Props) {
  const [reload, setReload] = useState(0);
  // Both counters only grow, so their sum changes whenever either one does.
  const signal = refreshSignal + reload;
  const detail = useLocationDetail(householdId, locationId, signal);
  const children = useLocationList({ householdId, parentId: locationId, signal });
  const [moving, setMoving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const refresh = () => setReload((value) => value + 1);
  const location = detail.location;

  if (detail.status === 'loading') return <Feedback state="loading" />;
  if (!location) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <Button label="보관 장소 목록으로" onPress={onClose} /> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }

  const move = (target: LocationTarget) => run(async () => {
    setMoving(false);
    setMessage('');
    setError('');
    if ((target?.id ?? null) === location.parent_id) return;
    const input = {
      householdId, locationId: location.id, expectedVersion: location.version, parentId: target?.id ?? null,
      name: location.name, kind: location.kind, description: location.description ?? '',
    };
    try {
      await updateLocation(input, requestFor(pending, input));
      pending.current = null;
      setMessage(`'${location.name}'을(를) ${formatLocationTrail(target?.trail ?? [])}(으)로 옮겼어요.`);
    } catch (nextError) {
      setError(locationErrorMessage(nextError));
      if (!isStaleLocationError(nextError)) return;
    }
    refresh();
  });

  if (moving) {
    return <LocationBrowser householdId={householdId} mode={{ kind: 'select', movingId: location.id, onSelect: (target) => void move(target), onCancel: () => setMoving(false) }} />;
  }

  const canAddChild = locationDepth(location) < maxLocationDepth;
  return <>
    {renderPhotos?.(location, signal)}
    <LocationTrail location={location} onOpen={onOpen} />
    <Card>
      <View style={styles.title}>
        <Emoji size={40}>{locationKindEmoji[location.kind]}</Emoji>
        <View style={styles.titleText}><Heading>{location.name}</Heading><Body>{locationKindLabels[location.kind]}</Body></View>
      </View>
      {!!location.description && <Body>{location.description}</Body>}
      <View style={styles.actions}>
        <View style={styles.action}><Button variant="outline" label="수정" disabled={busy} onPress={() => onEdit(location)} /></View>
        <View style={styles.action}><Button variant="outline" label={busy ? '옮기는 중…' : '장소 이동'} disabled={busy} onPress={() => { setMessage(''); setError(''); setMoving(true); }} /></View>
      </View>
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
      {!!message && <StatusMessage>{message}</StatusMessage>}
    </Card>
    <Card>
      <View testID="location-inside" style={styles.inside}>
        <Heading>{`${location.name} 안에`}</Heading>
        {children.status === 'loading' && <Feedback state="loading" />}
        {children.status === 'error' && <>
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{children.error}</Text>
          <Button variant="outline" label="하위 장소 다시 불러오기" onPress={children.retry} />
        </>}
        {children.status === 'ready' && children.rows.length === 0 && <EmptyState emoji="📭">아직 하위 장소가 없어요.</EmptyState>}
        {children.rows.length > 0 && <Tiles>{children.rows.map((child) => <TileButton key={child.id} emoji={locationKindEmoji[child.kind]} title={child.name}
          badges={[child.child_count ? `안쪽 ${child.child_count}곳` : '', child.total_item_count ? `물건 ${child.total_item_count}` : ''].filter(Boolean)}
          // The words the list row used to say: kind, places inside, items including everything inside.
          accessibilityLabel={`${child.name}, ${[locationKindLabels[child.kind], child.child_count ? `하위 ${child.child_count}곳` : '',
            child.total_item_count ? `물건 ${child.total_item_count}개` : ''].filter(Boolean).join(' · ')}`}
          onPress={() => onOpen(child)} />)}</Tiles>}
        {children.hasMore && <Button variant="outline" label={children.loadingMore ? '불러오는 중…' : '더 보기'} disabled={children.loadingMore} onPress={children.loadMore} />}
        {!!children.moreError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{children.moreError}</Text>}
        {canAddChild
          ? <Button variant="outline" label="하위 장소 추가" disabled={busy} onPress={() => onAddChild({ id: location.id, trail: trailOf(location) })} />
          : <Body>{`${maxLocationDepth}단계 장소라 하위 장소를 더 만들 수 없어요.`}</Body>}
        {renderItems && <View style={styles.divider} />}
        {renderItems?.(location, signal)}
      </View>
    </Card>
    <LocationDelete key={location.version} householdId={householdId} location={location} onDeleted={onClose} onStale={refresh} />
  </>;
}

const styles = StyleSheet.create({
  title: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  titleText: { flex: 1, gap: 2 },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1 },
  inside: { gap: 16 },
  divider: { height: 1, backgroundColor: colors.border },
});
