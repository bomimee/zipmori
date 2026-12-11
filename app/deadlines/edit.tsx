import { useLocalSearchParams, useRouter } from 'expo-router';
import { EditDeadline } from '@/features/deadlines/DeadlineFormScreens';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';

// EXP-002 EDIT. Deleting here (EXP002_BTN_Delete) returns to EXP-001.
export default function EditDeadlineRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const leave = () => (router.canGoBack() ? router.back() : router.replace(`/deadlines/${id}`));
  return <HouseholdStackRoute title="만료일 수정">{(household) => <EditDeadline key={`${household.id}:${id}`} householdId={household.id} deadlineId={id}
    onSaved={leave} onCancel={leave} onDeleted={() => router.replace('/deadlines')} />}</HouseholdStackRoute>;
}
