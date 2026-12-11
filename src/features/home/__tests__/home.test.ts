import { defaultConsumableFilters, listConsumables } from '@/features/consumables/consumables';
import { defaultDeadlineFilters, listDeadlines } from '@/features/deadlines/deadlines';
import { fillTaskOccurrences } from '@/features/tasks/repeat';
import { supabase } from '@/lib/supabase';
import { getHomeSummary, listHomeTasks, listUpcoming } from '../home';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('@/features/tasks/repeat', () => ({ fillTaskOccurrences: jest.fn() }));
jest.mock('@/features/consumables/consumables', () => ({ ...jest.requireActual('@/features/consumables/consumables'), listConsumables: jest.fn() }));
jest.mock('@/features/deadlines/deadlines', () => ({ ...jest.requireActual('@/features/deadlines/deadlines'), listDeadlines: jest.fn() }));

const forbidden = { code: '42501', message: 'FORBIDDEN' };
beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(fillTaskOccurrences).mockResolvedValue({ household_id: 'home', through: '2027-03-11', generated: 0 });
});

test('the counts come from one read; no row reads as zero and a refusal is passed on', async () => {
  const counts = { today_task_count: 2, overdue_task_count: 1, replace_count: 0, expiry_count: 3 };
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: [counts], error: null } as never);
  await expect(getHomeSummary('home')).resolves.toEqual(counts);
  expect(supabase!.rpc).toHaveBeenLastCalledWith('get_home_summary', { p_household_id: 'home' });
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: [], error: null } as never);
  await expect(getHomeSummary('home')).resolves.toEqual({ today_task_count: 0, overdue_task_count: 0, replace_count: 0, expiry_count: 0 });
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: null, error: forbidden } as never);
  await expect(getHomeSummary('home')).rejects.toEqual(forbidden);
});

test('task cards fill repeat occurrences first (D-06); a failed fill still lists what exists', async () => {
  const row = { occurrence_id: 'o1', title: '분리수거' };
  jest.mocked(supabase!.rpc).mockResolvedValue({ data: [row], error: null } as never);
  await expect(listHomeTasks('home', 'SHARED')).resolves.toEqual([row]);
  expect(fillTaskOccurrences).toHaveBeenCalledWith('home');
  expect(jest.mocked(fillTaskOccurrences).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(supabase!.rpc).mock.invocationCallOrder[0]);
  expect(supabase!.rpc).toHaveBeenLastCalledWith('list_home_tasks', { p_household_id: 'home', p_view: 'SHARED', p_limit: 5 });

  jest.mocked(fillTaskOccurrences).mockRejectedValueOnce(new Error('offline'));
  await expect(listHomeTasks('home', 'MY')).resolves.toEqual([row]);
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: null, error: forbidden } as never);
  await expect(listHomeTasks('home', 'MY')).rejects.toEqual(forbidden);
});

test('upcoming reads the first replacement and deadline pages; one failing is reported, both failing is an error', async () => {
  jest.mocked(listConsumables).mockResolvedValue({ rows: [], next: null });
  jest.mocked(listDeadlines).mockRejectedValue(new Error('offline'));
  await expect(listUpcoming('home')).resolves.toEqual({ entries: [], failed: ['DEADLINE'] });
  expect(listConsumables).toHaveBeenCalledWith({ householdId: 'home', filters: defaultConsumableFilters });
  expect(listDeadlines).toHaveBeenCalledWith({ householdId: 'home', filters: defaultDeadlineFilters });
  jest.mocked(listConsumables).mockRejectedValue(forbidden);
  await expect(listUpcoming('home')).rejects.toEqual(forbidden);
});
