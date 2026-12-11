import { useLocalSearchParams, useRouter } from 'expo-router';
import { NewConsumable } from '@/features/consumables/ConsumableFormScreens';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';

// CNS-002 create; `item` links it to an item (ITM002_BTN_AddConsumable, ITM003_BTN_AddConsumable). Saving opens CNS-003.
export default function NewConsumableRoute() {
  const router = useRouter();
  const { item } = useLocalSearchParams<{ item?: string }>();
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/consumables'));
  return <HouseholdStackRoute title="소모품 등록">{(household) => <NewConsumable key={`${household.id}:${item ?? ''}`} householdId={household.id}
    itemId={item || undefined} onSaved={(id) => router.replace(`/consumables/${id}`)} onCancel={leave} />}</HouseholdStackRoute>;
}
