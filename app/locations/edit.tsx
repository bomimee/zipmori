import { useLocalSearchParams, useRouter } from 'expo-router';
import { EditLocation } from '@/features/locations/LocationFormScreens';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';

// LOC-002 EDIT
export default function EditLocationRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const leave = () => (router.canGoBack() ? router.back() : router.replace(`/locations/${id}`));
  return <HouseholdStackRoute title="장소 수정">{(household) => <EditLocation key={`${household.id}:${id}`} householdId={household.id} locationId={id}
    onSaved={leave} onCancel={leave} onDeleted={() => router.dismissTo('/locations')} />}</HouseholdStackRoute>;
}
