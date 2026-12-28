import { cycleUnits, maxCycleValue } from '@/features/consumables/consumables';
import { deadlineCategories } from '@/features/deadlines/deadlines';
import { isTaskPicture } from '@/features/tasks/pictures';
import { fillTaskOccurrences } from '@/features/tasks/repeat';
import { defaultTaskFilters, listTasks, type TaskSummary } from '@/features/tasks/tasks';
import { listRepeatingTitles, starterChores, starterConsumables, starterDeadlines, starterGroups, titleKey } from '../starter';

jest.mock('@/features/tasks/tasks', () => ({ ...jest.requireActual('@/features/tasks/tasks'), listTasks: jest.fn() }));
jest.mock('@/features/tasks/repeat', () => ({ ...jest.requireActual('@/features/tasks/repeat'), fillTaskOccurrences: jest.fn() }));

const row = (title: string, repeating = true) => ({ occurrence_id: `o-${title}`, title, repeating }) as TaskSummary;
const cursor = (id: string) => ({ dueDate: '2026-12-24', dueTime: '24:00', id });
const filled = { household_id: 'home', through: '2027-03-23', generated: 0 };

beforeEach(() => { jest.resetAllMocks(); });

test('S23-C the catalogue holds what the forms would take: unique names, no rhythm of our own (S24-C), known categories and units', () => {
  expect(starterChores).toHaveLength(starterGroups.reduce((count, group) => count + group.chores.length, 0));
  expect(new Set(starterChores.map((entry) => entry.id)).size).toBe(starterChores.length);
  expect(new Set(starterChores.map((entry) => titleKey(entry.title))).size).toBe(starterChores.length);
  for (const entry of starterChores) {
    const { title } = entry;
    expect(Object.keys(entry).sort()).toEqual(['id', 'picture', 'title']);
    expect(title.trim()).toBe(title);
    expect(Array.from(title).length).toBeGreaterThan(0);
    expect(Array.from(title).length).toBeLessThanOrEqual(100);
  }
  // S23-K: each chore suggests a picture the server keeps.
  expect(starterChores.every((entry) => isTaskPicture(entry.picture))).toBe(true);
  expect(Object.fromEntries(starterChores.map((entry) => [entry.id, entry.picture]))).toEqual({
    vacuum: 'BROOM', bathroom: 'TOILET', bedding: 'BED', fridge: 'SPONGE', recycling: 'RECYCLE', 'food-waste': 'TRASH', laundry: 'LAUNDRY',
    plants: 'PLANT', fee: 'MONEY', budget: 'MONEY',
  });
  for (const entry of starterDeadlines) {
    expect(deadlineCategories).toContain(entry.category);
    expect(entry.title.length).toBeLessThanOrEqual(100);
  }
  for (const entry of starterConsumables) {
    expect(cycleUnits).toContain(entry.cycleUnit);
    expect(entry.cycleValue >= 1 && entry.cycleValue <= maxCycleValue).toBe(true);
  }
  expect(new Set([...starterDeadlines, ...starterConsumables].map((entry) => entry.id)).size).toBe(starterDeadlines.length + starterConsumables.length);
});

test('S23-C names compare without regard to spaces or letter case', () => {
  expect(titleKey('  분리수거   내놓기 ')).toBe(titleKey('분리수거 내놓기'));
  expect(titleKey('Wash CAR')).toBe(titleKey('wash car'));
});

test('S23-C the names of tasks that already repeat are read after a fill, page by page, and reading stops after four pages', async () => {
  const order: string[] = [];
  jest.mocked(fillTaskOccurrences).mockImplementation(async () => { order.push('fill'); return filled; });
  jest.mocked(listTasks).mockImplementation(async ({ after }) => {
    order.push('list');
    // A one-off task of the same name is not in the way.
    return after ? { rows: [row('화분 물주기')], next: null } : { rows: [row('청소기 돌리기'), row('분리수거 내놓기', false)], next: cursor('o2') };
  });
  expect(await listRepeatingTitles('home')).toEqual(['청소기 돌리기', '화분 물주기']);
  expect(order).toEqual(['fill', 'list', 'list']);
  expect(jest.mocked(fillTaskOccurrences).mock.calls).toEqual([['home']]);
  // Occurrences still to do, of everyone, of every period: where a repeating task always shows.
  const ready = { ...defaultTaskFilters, status: 'READY' };
  expect(ready).toMatchObject({ view: 'ALL', period: 'ALL', assignee: null, query: '' });
  expect(jest.mocked(listTasks).mock.calls.map(([input]) => input)).toEqual([
    { householdId: 'home', filters: ready, after: null }, { householdId: 'home', filters: ready, after: cursor('o2') },
  ]);

  // D-06: a failed fill still lists what exists.
  jest.mocked(fillTaskOccurrences).mockRejectedValue(new Error('offline'));
  jest.mocked(listTasks).mockResolvedValue({ rows: [row('이불 빨래')], next: null });
  expect(await listRepeatingTitles('home')).toEqual(['이불 빨래']);
  // A list that cannot be read is the caller's to report.
  jest.mocked(listTasks).mockRejectedValue(new Error('offline'));
  await expect(listRepeatingTitles('home')).rejects.toThrow('offline');

  jest.mocked(listTasks).mockReset();
  jest.mocked(listTasks).mockImplementation(async ({ after }) => ({ rows: [row(`끝없는 목록 ${after?.id ?? ''}`)], next: cursor(`${after?.id ?? 'o'}+`) }));
  expect(await listRepeatingTitles('home')).toEqual(['끝없는 목록 ', '끝없는 목록 o+', '끝없는 목록 o++', '끝없는 목록 o+++']);
  expect(listTasks).toHaveBeenCalledTimes(4);
});
