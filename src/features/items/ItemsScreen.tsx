import { useRouter } from 'expo-router';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { useFocusSignal } from '@/navigation/useFocusSignal';
import { Screen } from '@/shared/ui/components';
import { ItemList } from './ItemList';
import { ItemsInUse } from './ItemsInUse';
import { useItemHolds } from './useHolds';

/** Items tab (ITM-001). The tab layout already requires a selected household. */
export function ItemsScreen() {
  const signal = useFocusSignal();
  const { selected } = useHousehold();
  return <Screen title="물건">
    {selected && <HouseholdItems key={selected.id} householdId={selected.id} signal={signal} />}
  </Screen>;
}

/** The household's items, with the things someone has now first (S23-I) and a mark beside each of them in the list. */
function HouseholdItems({ householdId, signal }: { householdId: string; signal: number }) {
  const router = useRouter();
  const { holds, marks } = useItemHolds(householdId, signal);
  return <>
    <ItemsInUse holds={holds} onOpen={(itemId) => router.push(`/items/${itemId}`)} />
    <ItemList householdId={householdId} refreshSignal={signal} marks={marks} mode={{
      kind: 'browse',
      onOpen: (item) => router.push(`/items/${item.id}`),
      onAdd: (place) => router.push(place ? `/items/new?location=${place.id}` : '/items/new'),
      onLocations: () => router.push('/locations'),
      onAddBatch: () => router.push('/items/batch'),
      onConsumables: () => router.push('/consumables'),
      onShopping: () => router.push('/shopping'),
    }} />
  </>;
}
