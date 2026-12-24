import { useState } from 'react';
import { Text, View } from 'react-native';
import { Body, Button, Card, ChoiceGroup, EmptyState, Feedback, Field, Heading, ListRow } from '@/shared/ui/components';
import { LocationBrowser } from '@/features/locations/LocationBrowser';
import {
  defaultItemFilters, formatItemPlace, itemCategoryChoices, itemCategoryLabels, itemSortLabels, itemSorts,
  type ItemCategory, type ItemFilters, type ItemPlace, type ItemSort, type ItemSummary,
} from './items';
import { useItemList } from './useItems';

export type ItemListMode =
  | { kind: 'browse'; onOpen: (item: ItemSummary) => void; onAdd: (place: ItemPlace | null) => void; onLocations: () => void; onAddBatch?: () => void;
      /** ITM001_BTN_Consumables: CNS-001. */
      onConsumables?: () => void;
      /** S23-G: what the household has to buy. */
      onShopping?: () => void }
  /** Other screens pick an item (CNS-002, TSK-002). */
  | { kind: 'select'; onSelect: (item: ItemSummary) => void; onCancel: () => void };

type Props = {
  householdId: string; mode: ItemListMode; refreshSignal?: number;
  /** S23-I: what to say beside the items someone has ("하준 쓰는 중"), by item id. */
  marks?: ReadonlyMap<string, string>;
};

const categoryFilterChoices = [{ value: 'ALL' as const, label: '전체' }, ...itemCategoryChoices];
const sortChoices = itemSorts.map((value) => ({ value, label: itemSortLabels[value] }));

/** A row's second line; `mark` (who has the item) comes first, where it is seen on a narrow screen. */
export const itemRowDetail = (item: ItemSummary, mark = '') => [
  mark, formatItemPlace(item.location_path), itemCategoryLabels[item.category], item.quantity === 1 ? '' : `${item.quantity}개`,
].filter(Boolean).join(' · ');

/** ITM-001: search, filter by category or location, sort and page through the household's items. */
export function ItemList({ householdId, mode, refreshSignal = 0, marks }: Props) {
  const [filters, setFilters] = useState<ItemFilters>(defaultItemFilters);
  const [searchInput, setSearchInput] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [pickingPlace, setPickingPlace] = useState(false);
  const list = useItemList({ householdId, filters, signal: refreshSignal });
  const change = (next: Partial<ItemFilters>) => setFilters((current) => ({ ...current, ...next }));
  const search = () => change({ query: searchInput.trim().slice(0, 100) });
  const filtered = !!filters.query || !!filters.category || !!filters.location;

  if (pickingPlace) {
    return <LocationBrowser householdId={householdId} mode={{
      kind: 'place', onSelect: (place) => { change({ location: place }); setPickingPlace(false); }, onCancel: () => setPickingPlace(false),
    }} />;
  }

  const summary = [
    filters.query && `'${filters.query}' 검색`,
    filters.category && itemCategoryLabels[filters.category],
    filters.location && `${formatItemPlace(filters.location.trail)} 안`,
  ].filter(Boolean).join(' · ');
  const empty = filtered ? { emoji: '🔎', text: '조건에 맞는 물건이 없어요.' }
    : { emoji: '📦', text: mode.kind === 'browse' ? '아직 물건이 없어요. 이름과 보관 장소만 넣어 등록해 보세요.' : '아직 등록된 물건이 없어요.' };

  return <>
    {mode.kind === 'select' && <Card>
      <Heading>물건 선택</Heading>
      <Body>연결할 물건을 눌러 선택해 주세요.</Body>
      <Button variant="outline" label="선택 취소" onPress={mode.onCancel} />
    </Card>}
    {mode.kind === 'browse' && <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1 }}><Button label="물건 등록" onPress={() => mode.onAdd(filters.location)} /></View>
      <View style={{ flex: 1 }}><Button variant="outline" label="보관 장소" onPress={mode.onLocations} /></View>
    </View>}
    {mode.kind === 'browse' && mode.onAddBatch && <Button variant="outline" label="상자에 한꺼번에 등록" onPress={mode.onAddBatch} />}
    {mode.kind === 'browse' && (mode.onConsumables || mode.onShopping) && <View style={{ flexDirection: 'row', gap: 8 }}>
      {mode.onConsumables && <View style={{ flex: 1 }}><Button variant="outline" label="소모품 교체 관리" onPress={mode.onConsumables} /></View>}
      {mode.onShopping && <View style={{ flex: 1 }}><Button variant="outline" label="장보기 목록" onPress={mode.onShopping} /></View>}
    </View>}
    <Field label="물건 검색" value={searchInput} onChangeText={setSearchInput} maxLength={100} returnKeyType="search" onSubmitEditing={search} />
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1 }}><Button variant="outline" label="검색" onPress={search} /></View>
      <View style={{ flex: 1 }}><Button variant="outline" label={showFilters ? '필터 닫기' : '필터·정렬'} onPress={() => setShowFilters((value) => !value)} /></View>
    </View>
    {showFilters && <Card>
      <ChoiceGroup label="카테고리" options={categoryFilterChoices} value={filters.category ?? 'ALL'}
        onChange={(value) => change({ category: value === 'ALL' ? null : value as ItemCategory })} />
      <Body>{`위치: ${filters.location ? `${formatItemPlace(filters.location.trail)} (하위 장소 포함)` : '전체'}`}</Body>
      <Button variant="outline" label="위치로 거르기" onPress={() => setPickingPlace(true)} />
      {filters.location && <Button variant="outline" label="위치 필터 해제" onPress={() => change({ location: null })} />}
      <ChoiceGroup label="정렬" options={sortChoices} value={filters.sort} onChange={(sort: ItemSort) => change({ sort })} />
    </Card>}
    {filtered && <Button variant="outline" label="검색·필터 초기화" onPress={() => { setFilters({ ...defaultItemFilters, sort: filters.sort }); setSearchInput(''); }} />}
    {list.status === 'ready' && <Body>{summary ? `${summary} · 물건 ${list.total}개` : `물건 ${list.total}개`}</Body>}
    {list.status === 'loading' && <Feedback state="loading" />}
    {list.status === 'error' && <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.error}</Text>
      <Button label="다시 시도" onPress={list.retry} />
    </Card>}
    {list.status === 'ready' && list.rows.length === 0 && <Card><EmptyState emoji={empty.emoji}>{empty.text}</EmptyState></Card>}
    {list.rows.map((item) => <ListRow key={item.id} title={item.name} detail={itemRowDetail(item, marks?.get(item.id))}
      onPress={() => (mode.kind === 'browse' ? mode.onOpen(item) : mode.onSelect(item))} />)}
    {list.hasMore && <Button variant="outline" label={list.loadingMore ? '불러오는 중…' : '더 보기'} disabled={list.loadingMore} onPress={list.loadMore} />}
    {!!list.moreError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.moreError}</Text>}
  </>;
}
