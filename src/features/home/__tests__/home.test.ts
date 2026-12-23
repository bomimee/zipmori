import { defaultConsumableFilters, listConsumables } from '@/features/consumables/consumables';
import { defaultDeadlineFilters, listDeadlines, type DeadlineSummary } from '@/features/deadlines/deadlines';
import { fillTaskOccurrences } from '@/features/tasks/repeat';
import { supabase } from '@/lib/supabase';
import { getHomeSummary, listHomeTasks, listUpcoming, mergeUpcoming, upcomingDetail, upcomingTitle } from '../home';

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

test('S23-F HOM001_Upcoming words a birthday as one: when it is, how far, and who sees it; an expiry keeps its category', () => {
  const today = '2026-12-11';
  const deadline = (extra: Partial<DeadlineSummary>): DeadlineSummary => ({
    deadline_id: 'b1', category: 'BIRTHDAY', title: '엄마 생일', expires_on: '2026-12-18', status: 'DUE_SOON', days_left: 7, target_member_id: 'mom',
    assignee_id: null, visibility: 'SELECTED', owner_id: 'me', can_edit: true, reminder_to: null, round: 1, version: 1,
    updated_at: '2026-12-11T00:00:00Z', sort_key: '2026-12-18', total_count: 3, due_count: 1, ...extra,
  });
  const entry = (extra: Partial<DeadlineSummary> = {}) => {
    const row = deadline(extra);
    return { kind: 'DEADLINE' as const, date: row.expires_on, deadline: row };
  };
  expect(upcomingTitle(entry())).toBe('엄마 생일');
  expect(upcomingDetail(entry(), 'me', today)).toBe('생일 · 12월 18일 (금) · D-7 · 곧 생일 · 선택한 가족만');
  expect(upcomingDetail(entry({ expires_on: today, days_left: 0, visibility: 'HOUSEHOLD' }), 'me', today)).toBe('생일 · 오늘 · D-day · 오늘 생일');
  expect(upcomingDetail(entry({ expires_on: '2026-12-09', days_left: -2, status: 'EXPIRED', visibility: 'PRIVATE' }), 'me', today))
    .toBe('생일 · 12월 9일 (수) · D+2 · 지난 생일 · 나만 보기');
  // Far off there is no state to say.
  expect(upcomingDetail(entry({ expires_on: '2027-05-03', days_left: 143, status: 'NORMAL', visibility: 'HOUSEHOLD' }), 'me', today))
    .toBe('생일 · 2027년 5월 3일 (월) · D-143');
  expect(upcomingDetail(entry({ category: 'DOCUMENT', title: '여권', visibility: 'HOUSEHOLD' }), 'me', today)).toBe('만료 · 문서 · 12월 18일 (금) · D-7 · 만료 임박');

  // It keeps its place by date among the others.
  const rows = [deadline({ deadline_id: 'car', category: 'CAR', title: '자동차 보험', expires_on: '2026-12-20', days_left: 9 }), deadline({})];
  expect(mergeUpcoming([], rows).map(upcomingTitle)).toEqual(['엄마 생일', '자동차 보험']);
});
