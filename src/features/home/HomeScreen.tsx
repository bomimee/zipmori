import { useRouter } from 'expo-router';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { useFocusSignal } from '@/navigation/useFocusSignal';
import { Body, Card, Heading, Screen } from '@/shared/ui/components';
import { HomeDashboard } from './HomeDashboard';

/** Home tab (HOM-001). The tab layout already requires a selected household; counts refresh whenever the tab is shown. */
export function HomeScreen() {
  const router = useRouter();
  const signal = useFocusSignal();
  const { selected } = useHousehold();
  return <Screen title="집모리">
    {selected ? <HomeDashboard key={selected.id} householdId={selected.id} householdName={selected.name} refreshSignal={signal}
      onOpenTask={(task) => router.push(`/tasks/${task.occurrence_id}`)}
      onOpenUpcoming={(entry) => router.push(entry.kind === 'CONSUMABLE' ? `/consumables/${entry.consumable.consumable_id}`
        : `/deadlines/${entry.deadline.deadline_id}${entry.deadline.category === 'BIRTHDAY' ? '?category=BIRTHDAY' : ''}`)}
      onAddTask={() => router.push('/tasks/new')} onAddItem={() => router.push('/items/new')} onAddDeadline={() => router.push('/deadlines/new')}
      onViewTasks={() => router.push('/tasks')} onViewCalendar={() => router.push('/calendar')}
      onSearch={() => router.push('/search')} onNotifications={() => router.push('/notifications')}
      onOpenStickers={() => router.push('/stickers')} onOpenRoom={() => router.push('/room')} onOpenStarter={() => router.push('/starter')}
      onOpenWish={() => router.push('/wish')} onOpenShopping={() => router.push('/shopping')}
      onOpenNews={() => router.push('/news')} />
      : <Card>
        <Heading>함께 관리할 가족 공간</Heading>
        <Body>가족 탭에서 공간을 선택하고 함께할 가족을 초대할 수 있어요.</Body>
      </Card>}
  </Screen>;
}
