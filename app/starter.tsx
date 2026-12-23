import { useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { StarterKit } from '@/features/starter/StarterKit';

// S23-C: common chores registered in one go as repeating tasks. A deadline or a consumable goes on to its own form
// (EXP-002, CNS-002) with the name filled in; the names are the catalogue's, never something a person typed.
export default function StarterRoute() {
  const router = useRouter();
  return <HouseholdStackRoute title="생활 묶음">{(household) => <StarterKit key={household.id} householdId={household.id}
    onViewTasks={() => router.dismissTo('/tasks')}
    onAddDeadline={(entry) => router.push(`/deadlines/new?title=${encodeURIComponent(entry.title)}&category=${entry.category}`)}
    onAddConsumable={(entry) => router.push(`/consumables/new?name=${encodeURIComponent(entry.name)}&cycle=${entry.cycleValue}&unit=${entry.cycleUnit}`)} />}</HouseholdStackRoute>;
}
