import { useRouter } from 'expo-router';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { useFocusSignal } from '@/navigation/useFocusSignal';
import { Screen } from '@/shared/ui/components';
import { TaskList } from './TaskList';

/** Tasks tab (TSK-001). The tab layout already requires a selected household. */
export function TasksScreen() {
  const router = useRouter();
  const signal = useFocusSignal();
  const { selected } = useHousehold();
  return <Screen title="할 일">
    {selected && <TaskList key={selected.id} householdId={selected.id} refreshSignal={signal}
      onOpen={(task) => router.push(`/tasks/${task.occurrence_id}`)} onAdd={() => router.push('/tasks/new')}
      onAddRepeating={() => router.push('/tasks/new?repeat=1')} onOpenStarter={() => router.push('/starter')} />}
  </Screen>;
}
