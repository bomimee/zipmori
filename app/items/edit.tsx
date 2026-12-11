import { useLocalSearchParams, useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { EditItem } from '@/features/items/ItemFormScreens';

// ITM-002 EDIT
export default function EditItemRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const leave = () => (router.canGoBack() ? router.back() : router.replace(`/items/${id}`));
  return <HouseholdStackRoute title="물건 수정">{(household) => <EditItem key={`${household.id}:${id}`} householdId={household.id} itemId={id}
    onSaved={leave} onCancel={leave} />}</HouseholdStackRoute>;
}
