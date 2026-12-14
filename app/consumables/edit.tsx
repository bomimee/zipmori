import { useLocalSearchParams, useRouter } from 'expo-router';
import { EditConsumable } from '@/features/consumables/ConsumableFormScreens';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';

// CNS-002 EDIT
export default function EditConsumableRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const leave = () => (router.canGoBack() ? router.back() : router.replace(`/consumables/${id}`));
  return <HouseholdStackRoute title="소모품 설정 변경">{(household) => <EditConsumable key={`${household.id}:${id}`} householdId={household.id} consumableId={id}
    onSaved={leave} onCancel={leave} />}</HouseholdStackRoute>;
}
