import { StyleSheet, Text, View } from 'react-native';
import { Body, Button, ChipButton, EmptyState, Feedback, Heading } from '@/shared/ui/components';
import { trailOf, type Location } from '@/features/locations/locations';
import { defaultItemFilters, itemCategoryEmoji, itemCategoryLabels, type ItemPlace, type ItemSummary } from './items';
import { useItemHolds } from './useHolds';
import { useItemList } from './useItems';

type Props = {
  householdId: string;
  location: Location;
  signal: number;
  onOpen: (item: ItemSummary) => void;
  onAdd: (place: ItemPlace) => void;
  /** ITM-004 for a box: several names at once. */
  onAddBatch?: (box: ItemPlace) => void;
};

/**
 * LOC003_Items: items stored directly in this location, and the total including everything inside. S22-I: a section of
 * the place's "inside" card, each item a chip with its category's picture (the name says the category and count).
 * S23-I: an item someone has says who, with a raised hand for its picture.
 */
export function LocationItems({ householdId, location, signal, onOpen, onAdd, onAddBatch }: Props) {
  const place: ItemPlace = { id: location.id, trail: trailOf(location) };
  const list = useItemList({ householdId, signal, filters: { ...defaultItemFilters, location: place, includeChildren: false, sort: 'NAME' } });
  const { marks } = useItemHolds(householdId, signal);
  const inside = location.total_item_count - location.item_count;
  return <View style={styles.section}>
    <Heading>물건</Heading>
    <Body>{inside > 0 ? `이곳에 ${location.item_count}개, 하위 장소까지 모두 ${location.total_item_count}개` : `이곳에 ${location.item_count}개`}</Body>
    {list.status === 'loading' && <Feedback state="loading" />}
    {list.status === 'error' && <>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.error}</Text>
      <Button variant="outline" label="물건 다시 불러오기" onPress={list.retry} />
    </>}
    {list.status === 'ready' && list.rows.length === 0 && <EmptyState emoji="📭">이 장소에 바로 둔 물건이 없어요.</EmptyState>}
    {list.rows.length > 0 && <View style={styles.chips}>{list.rows.map((item) => {
      const mark = marks.get(item.id);
      return <ChipButton key={item.id} emoji={mark ? '🙋' : itemCategoryEmoji[item.category]}
        label={item.quantity === 1 ? item.name : `${item.name} ×${item.quantity}`} note={mark}
        accessibilityLabel={`${item.name}, ${[mark, itemCategoryLabels[item.category], item.quantity === 1 ? '' : `${item.quantity}개`].filter(Boolean).join(' · ')}`}
        onPress={() => onOpen(item)} />;
    })}</View>}
    {list.hasMore && <Button variant="outline" label={list.loadingMore ? '불러오는 중…' : '더 보기'} disabled={list.loadingMore} onPress={list.loadMore} />}
    {!!list.moreError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.moreError}</Text>}
    <Button label="물건 추가" onPress={() => onAdd(place)} />
    {location.kind === 'BOX' && onAddBatch && <Button variant="outline" label="이 상자에 한꺼번에 등록" onPress={() => onAddBatch(place)} />}
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
