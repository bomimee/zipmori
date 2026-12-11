import { useLocalSearchParams, useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { ItemConsumables } from '@/features/consumables/ItemConsumables';
import { ItemDetail } from '@/features/items/ItemDetail';
import { PhotoSection } from '@/features/photos/PhotoSection';
import { ItemTasks } from '@/features/tasks/ItemTasks';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// ITM-003
export default function ItemDetailRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const signal = useFocusSignal();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/items'));
  return <HouseholdStackRoute title="물건 상세">{(household) => <ItemDetail key={`${household.id}:${id}`} householdId={household.id} itemId={id} refreshSignal={signal}
    onEdit={(item) => router.push(`/items/edit?id=${item.id}`)}
    onOpenLocation={(locationId) => router.push(`/locations/${locationId}`)}
    onClose={close}
    renderPhotos={(item, photoSignal) => <PhotoSection householdId={household.id} target={{ kind: 'ITEM', id: item.id }} signal={photoSignal} />}
    renderTasks={(item, listSignal) => <ItemTasks householdId={household.id} itemId={item.id} signal={listSignal}
      onOpen={(occurrenceId) => router.push(`/tasks/${occurrenceId}`)} onAdd={() => router.push(`/tasks/new?item=${item.id}`)} />}
    renderConsumables={(item, listSignal) => <ItemConsumables householdId={household.id} itemId={item.id} signal={listSignal}
      onOpen={(consumableId) => router.push(`/consumables/${consumableId}`)} onAdd={() => router.push(`/consumables/new?item=${item.id}`)} />} />}</HouseholdStackRoute>;
}
