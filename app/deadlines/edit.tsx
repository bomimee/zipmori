import { useLocalSearchParams, useRouter } from 'expo-router';
import { EditDeadline } from '@/features/deadlines/DeadlineFormScreens';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';

// EXP-002 EDIT. Deleting here (EXP002_BTN_Delete) returns to EXP-001. `category=BIRTHDAY` (from EXP-003) names the
// screen; which form is shown follows the deadline itself.
export default function EditDeadlineRoute() {
  const router = useRouter();
  const { id, category } = useLocalSearchParams<{ id: string; category?: string }>();
  const leave = () => (router.canGoBack() ? router.back() : router.replace(`/deadlines/${id}`));
  return <HouseholdStackRoute title={category === 'BIRTHDAY' ? '가족 생일 수정' : '만료일 수정'}>{(household) => <EditDeadline key={`${household.id}:${id}`} householdId={household.id} deadlineId={id}
    onSaved={leave} onCancel={leave} onDeleted={() => router.replace('/deadlines')} />}</HouseholdStackRoute>;
}
