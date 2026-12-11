import { useRouter } from 'expo-router';
import { NewDeadline } from '@/features/deadlines/DeadlineFormScreens';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';

// EXP-002 create. Saving opens EXP-003.
export default function NewDeadlineRoute() {
  const router = useRouter();
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/deadlines'));
  return <HouseholdStackRoute title="만료일 등록">{(household) => <NewDeadline key={household.id} householdId={household.id}
    onSaved={(id) => router.replace(`/deadlines/${id}`)} onCancel={leave} />}</HouseholdStackRoute>;
}
