import { useRouter } from 'expo-router';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { useFocusSignal } from '@/navigation/useFocusSignal';
import { Screen } from '@/shared/ui/components';
import { ItemList } from './ItemList';

/** Items tab (ITM-001). The tab layout already requires a selected household. */
export function ItemsScreen() {
  const router = useRouter();
  const signal = useFocusSignal();
  const { selected } = useHousehold();
  return <Screen title="물건">
    {selected && <ItemList key={selected.id} householdId={selected.id} refreshSignal={signal} mode={{
      kind: 'browse',
      onOpen: (item) => router.push(`/items/${item.id}`),
      onAdd: (place) => router.push(place ? `/items/new?location=${place.id}` : '/items/new'),
      onLocations: () => router.push('/locations'),
      onAddBatch: () => router.push('/items/batch'),
      onConsumables: () => router.push('/consumables'),
      onShopping: () => router.push('/shopping'),
    }} />}
  </Screen>;
}
