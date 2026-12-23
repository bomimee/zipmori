import { useCallback, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { DeadlineDetail } from '@/features/deadlines/DeadlineDetail';
import type { DeadlineCategory } from '@/features/deadlines/deadlines';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// EXP-003. The title follows what the deadline is (S23-F): `category=BIRTHDAY` says so before it is read, and the
// detail says so once it is. What was learned belongs to that deadline: another id starts from its own hint.
export default function DeadlineDetailRoute() {
  const router = useRouter();
  const { id, category } = useLocalSearchParams<{ id: string; category?: string }>();
  const signal = useFocusSignal();
  const [learned, setLearned] = useState<{ id: string; birthday: boolean } | null>(null);
  const birthday = learned?.id === id ? learned.birthday : category === 'BIRTHDAY';
  const learn = useCallback((read: DeadlineCategory) => setLearned({ id, birthday: read === 'BIRTHDAY' }), [id]);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/deadlines'));
  return <HouseholdStackRoute title={birthday ? '가족 생일' : '만료일 상세'}>{(household) => <DeadlineDetail key={`${household.id}:${id}`} householdId={household.id} deadlineId={id}
    refreshSignal={signal} onCategory={learn}
    onEdit={(deadline) => router.push(`/deadlines/edit?id=${deadline.deadline_id}${deadline.category === 'BIRTHDAY' ? '&category=BIRTHDAY' : ''}`)}
    onAddTask={(deadline, title) => router.push(`/tasks/new?deadline=${deadline.deadline_id}${title ? `&title=${encodeURIComponent(title)}` : ''}`)}
    onOpenTask={(task) => router.push(`/tasks/${task.occurrence_id}`)} onClose={close} />}</HouseholdStackRoute>;
}
