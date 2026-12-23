import { useLocalSearchParams, useRouter } from 'expo-router';
import { NewDeadline } from '@/features/deadlines/DeadlineFormScreens';
import { deadlineCategories } from '@/features/deadlines/deadlines';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { isCalendarDate } from '@/shared/dates';

// EXP-002 create; `expires` starts on a calendar day (CAL001_BTN_Add), `title` and `category` start from a starter
// shortcut (S23-C). Saving opens EXP-003. A value the form would not take (or one given twice) is left out.
export default function NewDeadlineRoute() {
  const router = useRouter();
  const { expires, title, category } = useLocalSearchParams<{ expires?: string; title?: string; category?: string }>();
  const startTitle = typeof title === 'string' ? title.trim().slice(0, 100) : '';
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/deadlines'));
  return <HouseholdStackRoute title="만료일 등록">{(household) => <NewDeadline key={`${household.id}:${expires ?? ''}:${title ?? ''}:${category ?? ''}`} householdId={household.id}
    initialExpiresOn={expires && isCalendarDate(expires) ? expires : undefined}
    initialTitle={startTitle || undefined} initialCategory={deadlineCategories.find((value) => value === category)}
    onSaved={(id) => router.replace(`/deadlines/${id}`)} onCancel={leave} />}</HouseholdStackRoute>;
}
