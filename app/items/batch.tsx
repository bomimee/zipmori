import { useLocalSearchParams, useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { NewBatch } from '@/features/items/ItemFormScreens';

// ITM-004; `location` preselects the box. Saving shows the box (LOC-003).
export default function BoxBatchRoute() {
  const router = useRouter();
  const { location } = useLocalSearchParams<{ location?: string }>();
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/items'));
  return <HouseholdStackRoute title="상자에 한꺼번에 등록">{(household) => <NewBatch key={`${household.id}:${location ?? ''}`} householdId={household.id}
    locationId={location || undefined} onSaved={(boxId) => router.replace(`/locations/${boxId}`)} onCancel={leave} />}</HouseholdStackRoute>;
}
