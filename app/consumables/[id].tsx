import { useLocalSearchParams, useRouter } from 'expo-router';
import { ConsumableDetail } from '@/features/consumables/ConsumableDetail';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// CNS-003
export default function ConsumableDetailRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const signal = useFocusSignal();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/consumables'));
  return <HouseholdStackRoute title="소모품 상세">{(household) => <ConsumableDetail key={`${household.id}:${id}`} householdId={household.id} consumableId={id}
    refreshSignal={signal} onEdit={(consumable) => router.push(`/consumables/edit?id=${consumable.consumable_id}`)}
    onOpenItem={(itemId) => router.push(`/items/${itemId}`)} onAddTask={(consumable) => router.push(`/tasks/new?item=${consumable.item_id}`)}
    onClose={close} />}</HouseholdStackRoute>;
}
