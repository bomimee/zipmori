import { useState } from 'react';
import { Text, View } from 'react-native';
import { Body, Button, Card, Emoji, EmptyState, Feedback, Field, Heading, ListRow } from '@/shared/ui/components';
import {
  formatLocationTrail, isInsideLocation, locationDepth, locationKindEmoji, locationKindLabels, maxLocationDepth, trailOf,
  type Location, type LocationKind, type LocationPathEntry, type LocationTarget,
} from './locations';
import { useLocationList } from './useLocations';

export type LocationBrowserMode =
  | { kind: 'browse'; onOpen: (location: Location) => void; onAdd: (parent: LocationTarget) => void; onShowItems?: () => void }
  | {
    /** Choose where an item is stored: any location, never the top level itself. */
    kind: 'place';
    onSelect: (place: { id: string; trail: LocationPathEntry[] }) => void;
    onCancel: () => void;
    /** Create a location at the current level and use it (ITM002_BTN_AddLocation). */
    onAdd?: (parent: LocationTarget) => void;
    /** Only locations of this type can be chosen (ITM004_BoxLocation: BOX); others can still be entered. */
    only?: LocationKind;
  }
  | {
    kind: 'select';
    /** When moving a location: it and everything inside it cannot become its parent. */
    movingId?: string;
    onSelect: (parent: LocationTarget) => void;
    onCancel: () => void;
  };

type Props = { householdId: string; mode: LocationBrowserMode; refreshSignal?: number };

function rowDetail(location: Location, searching: boolean) {
  const parts = [locationKindLabels[location.kind]];
  if (location.child_count > 0) parts.push(`하위 ${location.child_count}곳`);
  if (location.total_item_count > 0) parts.push(`물건 ${location.total_item_count}개`);
  if (searching) parts.push(formatLocationTrail(location.path));
  return parts.join(' · ');
}

/** LOC-001: browse the hierarchy level by level, search by name, or pick a parent or an item's place. */
export function LocationBrowser({ householdId, mode, refreshSignal = 0 }: Props) {
  const [trail, setTrail] = useState<LocationPathEntry[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const parentId = trail.at(-1)?.id ?? null;
  const list = useLocationList({ householdId, parentId: query ? null : parentId, query, signal: refreshSignal });
  const movingId = mode.kind === 'select' ? mode.movingId : undefined;

  const openLevel = (next: LocationPathEntry[]) => { setTrail(next); setQuery(''); setSearchInput(''); };
  const search = () => setQuery(searchInput.trim().slice(0, 100));

  // Pressing a row opens it (browse) or chooses it (select); a separate action enters its level.
  const renderRow = (location: Location) => {
    const inside = isInsideLocation(location, movingId);
    const full = locationDepth(location) >= maxLocationDepth;
    const reason = mode.kind === 'place'
      ? (mode.only && location.kind !== mode.only ? `${locationKindLabels[mode.only]}만 고를 수 있어요` : '')
      : mode.kind !== 'select' ? '' : inside ? '옮기는 장소 또는 그 안의 장소예요' : full ? `${maxLocationDepth}단계 장소라 하위에 둘 수 없어요` : '';
    const detail = rowDetail(location, !!query);
    return <View key={location.id} style={{ gap: 8 }}>
      <ListRow title={location.name} detail={reason ? `${detail} · ${reason}` : detail} disabled={!!reason} leading={<Emoji>{locationKindEmoji[location.kind]}</Emoji>}
        onPress={() => (mode.kind === 'browse' ? mode.onOpen(location) : mode.onSelect({ id: location.id, trail: trailOf(location) }))} />
      {!inside && location.child_count > 0 && <Button variant="outline" label={`${location.name} 안의 장소 보기`} onPress={() => openLevel(trailOf(location))} />}
    </View>;
  };

  const empty = query ? { emoji: '🔎', text: '검색 결과가 없어요.' }
    : trail.length ? { emoji: '📭', text: '이 안에는 장소가 없어요.' }
      : { emoji: '🏠', text: mode.kind === 'select' ? '아직 등록된 장소가 없어요.' : '아직 장소가 없어요. 방이나 가구부터 추가해 보세요.' };

  return <>
    {mode.kind === 'select' && <Card>
      <Heading>{movingId ? '옮길 위치 선택' : '상위 장소 선택'}</Heading>
      <EmptyState emoji="👆">장소를 누르면 그 안에 둬요. 더 안쪽은 ‘안의 장소 보기’로 들어가요.</EmptyState>
      <Button variant="outline" label="최상위에 두기" onPress={() => mode.onSelect(null)} />
      <Button variant="outline" label="선택 취소" onPress={mode.onCancel} />
    </Card>}
    {mode.kind === 'place' && <Card>
      <Heading>{mode.only ? `${locationKindLabels[mode.only]} 선택` : '보관 장소 선택'}</Heading>
      <EmptyState emoji="👆">{mode.only
        ? `${locationKindLabels[mode.only]}을(를) 누르면 그곳에 담아요. 안쪽에 있으면 ‘안의 장소 보기’로 들어가요.`
        : '장소를 누르면 그곳에 보관해요. 더 안쪽은 ‘안의 장소 보기’로 들어가요.'}</EmptyState>
      <Button variant="outline" label="선택 취소" onPress={mode.onCancel} />
    </Card>}
    <Field label="장소 검색" value={searchInput} onChangeText={setSearchInput} maxLength={100} returnKeyType="search" onSubmitEditing={search} />
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1 }}><Button variant="outline" label="검색" onPress={search} /></View>
      {!!query && <View style={{ flex: 1 }}><Button variant="outline" label="검색 지우기" onPress={() => { setQuery(''); setSearchInput(''); }} /></View>}
    </View>
    <Body>{query ? `'${query}' 검색 결과` : `현재 위치: ${formatLocationTrail(trail)}`}</Body>
    {!query && trail.length > 0 && <Button variant="outline" label="상위로 이동" onPress={() => openLevel(trail.slice(0, -1))} />}
    {mode.kind !== 'select' && mode.onAdd && !query && <Button variant={mode.kind === 'place' ? 'outline' : 'primary'}
      label={mode.kind === 'place' ? (mode.only ? `여기에 새 ${locationKindLabels[mode.only]} 추가` : '여기에 새 장소 추가') : '장소 추가'} disabled={trail.length >= maxLocationDepth}
      onPress={() => mode.onAdd?.(trail.length ? { id: trail[trail.length - 1].id, trail } : null)} />}
    {mode.kind === 'browse' && mode.onShowItems && <Button variant="outline" label="전체 물건 보기" onPress={mode.onShowItems} />}
    {list.status === 'loading' && <Feedback state="loading" />}
    {list.status === 'error' && <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.error}</Text>
      <Button label="다시 시도" onPress={list.retry} />
      {trail.length > 0 && <Button variant="outline" label="최상위로 이동" onPress={() => openLevel([])} />}
    </Card>}
    {list.status === 'ready' && list.rows.length === 0 && <Card><EmptyState emoji={empty.emoji}>{empty.text}</EmptyState></Card>}
    {list.rows.map(renderRow)}
    {list.hasMore && <Button variant="outline" label={list.loadingMore ? '불러오는 중…' : '더 보기'} disabled={list.loadingMore} onPress={list.loadMore} />}
    {!!list.moreError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.moreError}</Text>}
  </>;
}
