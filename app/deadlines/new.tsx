import { useLocalSearchParams, useRouter } from 'expo-router';
import { NewDeadline } from '@/features/deadlines/DeadlineFormScreens';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { isCalendarDate } from '@/shared/dates';

// EXP-002 create; `expires` starts on a calendar day (CAL001_BTN_Add). Saving opens EXP-003.
export default function NewDeadlineRoute() {
  const router = useRouter();
  const { expires } = useLocalSearchParams<{ expires?: string }>();
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/deadlines'));
  return <HouseholdStackRoute title="만료일 등록">{(household) => <NewDeadline key={`${household.id}:${expires ?? ''}`} householdId={household.id}
    initialExpiresOn={expires && isCalendarDate(expires) ? expires : undefined}
    onSaved={(id) => router.replace(`/deadlines/${id}`)} onCancel={leave} />}</HouseholdStackRoute>;
}
