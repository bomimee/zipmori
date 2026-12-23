import { useRouter } from 'expo-router';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { useFocusSignal } from '@/navigation/useFocusSignal';
import { Screen } from '@/shared/ui/components';
import { CalendarView } from './CalendarView';
import type { CalendarEvent } from './calendar';

const detailPath = (event: CalendarEvent) =>
  (event.kind === 'TASK' ? `/tasks/${event.id}` : event.kind === 'CONSUMABLE' ? `/consumables/${event.id}`
    : `/deadlines/${event.id}${event.category === 'BIRTHDAY' ? '?category=BIRTHDAY' : ''}`);

/** Schedule tab (CAL-001). The tab layout already requires a selected household; events refresh whenever the tab is shown. */
export function CalendarScreen() {
  const router = useRouter();
  const signal = useFocusSignal();
  const { selected } = useHousehold();
  return <Screen title="일정">
    {selected && <CalendarView key={selected.id} householdId={selected.id} refreshSignal={signal}
      onOpenEvent={(event) => router.push(detailPath(event))}
      onAddTask={(day) => router.push(`/tasks/new?due=${day}`)} onAddDeadline={(day) => router.push(`/deadlines/new?expires=${day}`)}
      onAddBirthday={(day) => router.push(`/deadlines/new?category=BIRTHDAY&expires=${day}`)}
      onOpenDeadlines={() => router.push('/deadlines')} onOpenConsumables={() => router.push('/consumables')} />}
  </Screen>;
}
