import { useLocalSearchParams, useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { NewItem } from '@/features/items/ItemFormScreens';

// ITM-002 create; `location` preselects the storage location (DefaultLocationId).
export default function NewItemRoute() {
  const router = useRouter();
  const { location } = useLocalSearchParams<{ location?: string }>();
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/items'));
  return <HouseholdStackRoute title="물건 등록">{(household) => <NewItem key={`${household.id}:${location ?? ''}`} householdId={household.id} locationId={location || undefined}
    onOpen={(id) => router.replace(`/items/${id}`)} onCancel={leave} />}</HouseholdStackRoute>;
}
