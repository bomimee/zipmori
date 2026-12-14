import { useRouter } from 'expo-router';
import { ConsumableList } from '@/features/consumables/ConsumableList';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// CNS-001, from the items tab (ITM001_BTN_Consumables).
export default function ConsumablesRoute() {
  const router = useRouter();
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="소모품 교체 관리">{(household) => <ConsumableList key={household.id} householdId={household.id} refreshSignal={signal}
    onOpen={(consumable) => router.push(`/consumables/${consumable.consumable_id}`)} onAdd={() => router.push('/consumables/new')} />}</HouseholdStackRoute>;
}
