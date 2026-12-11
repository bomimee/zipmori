import { useRouter } from 'expo-router';
import { ActivityView } from '@/features/activity/ActivityView';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// FAM-003, from the family tab. An activity opens its source's detail while the source exists.
export default function ActivityRoute() {
  const router = useRouter();
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="가족 활동">{(household) => <ActivityView key={household.id} householdId={household.id}
    refreshSignal={signal} onOpen={(_row, path) => router.push(path)} />}</HouseholdStackRoute>;
}
