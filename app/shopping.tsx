import { useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { ShoppingListView } from '@/features/shopping/ShoppingListView';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// S23-G, from the home row and the items tab: what the household has to buy, with the consumables whose replacement is due.
export default function ShoppingRoute() {
  const router = useRouter();
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="장보기 목록">{(household) => <ShoppingListView key={household.id} householdId={household.id}
    refreshSignal={signal} onOpenConsumable={(consumableId) => router.push(`/consumables/${consumableId}`)} />}</HouseholdStackRoute>;
}
