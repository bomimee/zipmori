import { Text } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { householdToday } from '@/shared/dates';
import { Body, Button, Card, EmptyState, Heading, ListRow } from '@/shared/ui/components';
import { consumableRowDetail, defaultConsumableFilters, describeCycle } from './consumables';
import { useConsumableList } from './useConsumables';

type Props = {
  householdId: string;
  itemId: string;
  signal?: number;
  onOpen: (consumableId: string) => void;
  /** ITM003_BTN_AddConsumable: CNS-002 with this item. */
  onAdd: () => void;
};

/** ITM003_LinkedConsumables: the item's managed consumables, soonest first. */
export function ItemConsumables({ householdId, itemId, signal = 0, onOpen, onAdd }: Props) {
  const { session } = useAuth();
  const names = useMemberNames();
  const list = useConsumableList({ householdId, filters: defaultConsumableFilters, itemId, signal });
  const today = householdToday();
  return <Card>
    <Heading>연결 소모품</Heading>
    {list.status === 'loading' && <Body>소모품을 불러오고 있어요.</Body>}
    {list.status === 'error' && <>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.error}</Text>
      <Button variant="outline" label="소모품 다시 불러오기" onPress={list.retry} />
    </>}
    {list.status === 'ready' && !list.rows.length && <EmptyState emoji="🪥">이 물건의 소모품이 없어요. 필터처럼 갈아 줄 부품을 등록해 보세요.</EmptyState>}
    {list.rows.map((row) => <ListRow key={row.consumable_id} title={row.name}
      detail={`${consumableRowDetail(row, session?.user.id, today, names)} · ${describeCycle(row.cycle_value, row.cycle_unit)}`} onPress={() => onOpen(row.consumable_id)} />)}
    {list.hasMore && <Button variant="outline" label={list.loadingMore ? '불러오는 중…' : '더 보기'} disabled={list.loadingMore} onPress={list.loadMore} />}
    {!!list.moreError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.moreError}</Text>}
    <Button variant="outline" label="이 물건의 소모품 등록" onPress={onAdd} />
  </Card>;
}
