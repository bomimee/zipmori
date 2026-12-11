import { useLocalSearchParams, useRouter } from 'expo-router';
import { NewLocation } from '@/features/locations/LocationFormScreens';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';

// LOC-002 create; `parent` preselects the parent location.
export default function NewLocationRoute() {
  const router = useRouter();
  const { parent } = useLocalSearchParams<{ parent?: string }>();
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/locations'));
  return <HouseholdStackRoute title="장소 추가">{(household) => <NewLocation key={`${household.id}:${parent ?? ''}`} householdId={household.id} parentId={parent || undefined}
    onSaved={(id) => router.replace(`/locations/${id}`)} onCancel={leave} />}</HouseholdStackRoute>;
}
