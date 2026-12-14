import { useRouter } from 'expo-router';
import { LocationBrowser } from '@/features/locations/LocationBrowser';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// LOC-001
export default function LocationsRoute() {
  const router = useRouter();
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="보관 장소">{(household) => <LocationBrowser key={household.id} householdId={household.id} refreshSignal={signal} mode={{
    kind: 'browse',
    onOpen: (location) => router.push(`/locations/${location.id}`),
    onAdd: (parent) => router.push(parent ? `/locations/new?parent=${parent.id}` : '/locations/new'),
    onShowItems: () => router.dismissTo('/items'),
  }} />}</HouseholdStackRoute>;
}
