import { useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityView } from '@/features/activity/ActivityView';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// FAM-003, from the family tab (`?member=` from a member row starts filtered to them). An activity opens its source's
// detail while the source exists.
export default function ActivityRoute() {
  const router = useRouter();
  const signal = useFocusSignal();
  const { member } = useLocalSearchParams<{ member?: string }>();
  const start = typeof member === 'string' && member ? member : null;
  return <HouseholdStackRoute title="가족 활동">{(household) => <ActivityView key={`${household.id}:${start ?? ''}`} householdId={household.id}
    member={start} refreshSignal={signal} onOpen={(_row, path) => router.push(path)} />}</HouseholdStackRoute>;
}
