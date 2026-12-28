import { useRouter } from 'expo-router';
import { CalendarView } from './CalendarView';
import type { CalendarEvent } from './calendar';

const detailPath = (event: CalendarEvent) =>
  (event.kind === 'TASK' ? `/tasks/${event.id}` : event.kind === 'CONSUMABLE' ? `/consumables/${event.id}`
    : `/deadlines/${event.id}${event.category === 'BIRTHDAY' ? '?category=BIRTHDAY' : ''}`);

/** CAL-001 where it lives since S24-A: on the home. Each event opens its own detail and an add starts on the chosen day. */
export function CalendarSchedule({ householdId, refreshSignal }: { householdId: string; refreshSignal: number }) {
  const router = useRouter();
  return <CalendarView householdId={householdId} refreshSignal={refreshSignal}
    onOpenEvent={(event) => router.push(detailPath(event))}
    onAddTask={(day) => router.push(`/tasks/new?due=${day}`)} onAddDeadline={(day) => router.push(`/deadlines/new?expires=${day}`)}
    onAddBirthday={(day) => router.push(`/deadlines/new?category=BIRTHDAY&expires=${day}`)}
    onOpenDeadlines={() => router.push('/deadlines')} onOpenConsumables={() => router.push('/consumables')} />;
}
