import { useLocalSearchParams, useRouter } from 'expo-router';
import { LocationItems } from '@/features/items/LocationItems';
import { LocationDetail } from '@/features/locations/LocationDetail';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { PhotoSection } from '@/features/photos/PhotoSection';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// LOC-003
export default function LocationDetailRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const signal = useFocusSignal();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/locations'));
  return <HouseholdStackRoute title="장소 상세">{(household) => <LocationDetail key={`${household.id}:${id}`} householdId={household.id} locationId={id} refreshSignal={signal}
    onOpen={(location) => router.push(`/locations/${location.id}`)}
    onAddChild={(parent) => router.push(parent ? `/locations/new?parent=${parent.id}` : '/locations/new')}
    onEdit={(location) => router.push(`/locations/edit?id=${location.id}`)}
    onClose={close}
    renderPhotos={(location, photoSignal) => <PhotoSection householdId={household.id} target={{ kind: 'LOCATION', id: location.id }} signal={photoSignal} />}
    renderItems={(location, itemSignal) => <LocationItems householdId={household.id} location={location} signal={itemSignal}
      onOpen={(item) => router.push(`/items/${item.id}`)} onAdd={(place) => router.push(`/items/new?location=${place.id}`)}
      onAddBatch={(box) => router.push(`/items/batch?location=${box.id}`)} />} />}</HouseholdStackRoute>;
}
