import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { useFocusSignal } from '@/navigation/useFocusSignal';
import { PillButton, Screen } from '@/shared/ui/components';
import { TaskHistory } from './TaskHistory';
import { TaskList } from './TaskList';

/**
 * Tasks tab (TSK-001). S24-F: what is still to do, or what is behind the family. Which of the two is in the address
 * (`?view=history`), as on the shopping tab. The tab layout already requires a selected household.
 */
export function TasksScreen() {
  const router = useRouter();
  const signal = useFocusSignal();
  const { selected } = useHousehold();
  const { view } = useLocalSearchParams<{ view?: string }>();
  const history = view === 'history';
  return <Screen title="집안일">
    <View style={styles.views}>
      <PillButton label="할 것" accessibilityLabel="할 것 보기" selected={!history} onPress={() => router.setParams({ view: undefined })} />
      <PillButton label="지난 기록" accessibilityLabel="지난 기록 보기" selected={history} onPress={() => router.setParams({ view: 'history' })} />
    </View>
    {selected && (history ? <TaskHistory key={selected.id} householdId={selected.id} refreshSignal={signal}
      onOpen={(occurrenceId) => router.push(`/tasks/${occurrenceId}`)} />
    : <TaskList key={selected.id} householdId={selected.id} refreshSignal={signal}
      onOpen={(task) => router.push(`/tasks/${task.occurrence_id}`)} onAdd={() => router.push('/tasks/new')}
      onOpenStarter={() => router.push('/starter')} />)}
  </Screen>;
}

const styles = StyleSheet.create({ views: { flexDirection: 'row', gap: 8 } });
