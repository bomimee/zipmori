import { useRouter } from 'expo-router';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { useFocusSignal } from '@/navigation/useFocusSignal';
import { Screen } from '@/shared/ui/components';
import { ShoppingListView } from './ShoppingListView';

/** Shopping tab (S23-G, a tab since S24-A). The tab layout already requires a selected household; the list is read again whenever the tab is shown. */
export function ShoppingScreen() {
  const router = useRouter();
  const signal = useFocusSignal();
  const { selected } = useHousehold();
  return <Screen title="장보기">
    {selected && <ShoppingListView key={selected.id} householdId={selected.id} refreshSignal={signal}
      onOpenConsumable={(consumableId) => router.push(`/consumables/${consumableId}`)} />}
  </Screen>;
}
