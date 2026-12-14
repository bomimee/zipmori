import { useLoaded } from '@/shared/data';
import { getHomeSummary, homeErrorMessage, listHomeTasks, listUpcoming, type HomeTaskView } from './home';

type Params = { householdId: string };
const fetchSummary = ({ householdId }: Params) => getHomeSummary(householdId);
const fetchTasks = ({ householdId, view }: Params & { view: HomeTaskView }) => listHomeTasks(householdId, view);
const fetchUpcoming = ({ householdId }: Params) => listUpcoming(householdId);

// Each HOM-001 card loads, fails and retries on its own (HOM-001 rule: widgets fail independently).
export function useHomeSummary(householdId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchSummary, { householdId }, homeErrorMessage, signal);
  return { ...state, summary: value } as const;
}
export function useHomeTasks(householdId: string, view: HomeTaskView, signal = 0) {
  const { value, ...state } = useLoaded(fetchTasks, { householdId, view }, homeErrorMessage, signal);
  return { ...state, tasks: value ?? [] } as const;
}
export function useUpcoming(householdId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchUpcoming, { householdId }, homeErrorMessage, signal);
  return { ...state, entries: value?.entries ?? [], failed: value?.failed ?? [] } as const;
}
