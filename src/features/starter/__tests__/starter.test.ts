import { cycleUnits, maxCycleValue } from '@/features/consumables/consumables';
import { deadlineCategories } from '@/features/deadlines/deadlines';
import { isTaskPicture } from '@/features/tasks/pictures';
import { fillTaskOccurrences, setTaskRepeat } from '@/features/tasks/repeat';
import { defaultTaskFilters, deleteTask, getTask, listTasks, type Task, type TaskSummary } from '@/features/tasks/tasks';
import { cancelChore, listRepeatingChores, starterChores, starterConsumables, starterDeadlines, starterGroups, titleKey } from '../starter';

jest.mock('@/features/tasks/tasks', () => ({ ...jest.requireActual('@/features/tasks/tasks'), listTasks: jest.fn(), deleteTask: jest.fn(), getTask: jest.fn() }));
jest.mock('@/features/tasks/repeat', () => ({ ...jest.requireActual('@/features/tasks/repeat'), fillTaskOccurrences: jest.fn(), setTaskRepeat: jest.fn() }));

const row = (title: string, repeating = true) => ({ occurrence_id: `o-${title}`, task_id: `t-${title}`, title, repeating }) as TaskSummary;
const named = (...titles: string[]) => titles.map((title) => ({ taskId: `t-${title}`, title }));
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

test('S23-C the tasks that already repeat are read after a fill, page by page, and reading stops after four pages', async () => {
  const order: string[] = [];
  jest.mocked(fillTaskOccurrences).mockImplementation(async () => { order.push('fill'); return filled; });
  jest.mocked(listTasks).mockImplementation(async ({ after }) => {
    order.push('list');
    // A one-off task of the same name is not in the way.
    // S24-E: a series listed on two pages is one task.
    return after ? { rows: [row('청소기 돌리기'), row('화분 물주기')], next: null } : { rows: [row('청소기 돌리기'), row('분리수거 내놓기', false)], next: cursor('o2') };
  });
  expect(await listRepeatingChores('home')).toEqual(named('청소기 돌리기', '화분 물주기'));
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
  expect(await listRepeatingChores('home')).toEqual(named('이불 빨래'));
  // A list that cannot be read is the caller's to report.
  jest.mocked(listTasks).mockRejectedValue(new Error('offline'));
  await expect(listRepeatingChores('home')).rejects.toThrow('offline');

  jest.mocked(listTasks).mockReset();
  jest.mocked(listTasks).mockImplementation(async ({ after }) => ({ rows: [row(`끝없는 목록 ${after?.id ?? ''}`)], next: cursor(`${after?.id ?? 'o'}+`) }));
  expect(await listRepeatingChores('home')).toEqual(named('끝없는 목록 ', '끝없는 목록 o+', '끝없는 목록 o++', '끝없는 목록 o+++'));
  expect(listTasks).toHaveBeenCalledTimes(4);
});

describe('S24-E taking a chore out', () => {
  type Row = { id: string; due: string; status?: 'READY' | 'IN_PROGRESS'; task?: string; time?: string; far?: boolean };
  let rows: (TaskSummary & { far: boolean })[];
  let sent: string[];
  const chore = { taskId: 'laundry', title: '빨래 돌리기' };
  let request = 0;
  const told = jest.fn();
  const weekly = { rule_id: 'rule', frequency: 'WEEKLY', interval: 2, weekdays: [1, 4], day_of_month: null, starts_on: '2026-12-01', end_date: null, notify_before: 0, active: true, scheduled_date: null };
  const newId = () => `request-${++request}`;
  const serve = (list: Row[], repeating = true, untouched: string[] = []) => {
    rows = list.map(({ id, due, status = 'READY', task = 'laundry', time, far = false }) => ({
      occurrence_id: id, task_id: task, title: '빨래 돌리기', status, due_date: due, due_time: time ?? null, version: 1, repeating, far,
    }) as TaskSummary & { far: boolean });
    // As the server lists: page by page, and a later occurrence of a series only once nothing nearer of it is left.
    jest.mocked(listTasks).mockImplementation(async ({ filters, after }) => {
      const match = rows.filter((entry) => entry.status === filters.status);
      const shown = match.filter((entry) => !entry.far || !match.some((other) => other.task_id === entry.task_id && !other.far));
      const from = after ? shown.findIndex((entry) => entry.occurrence_id === after.id) + 1 : 0;
      const page = shown.slice(from, from + 2);
      return { rows: page, next: from + 2 < shown.length ? cursor(page[1].occurrence_id) : null };
    });
    jest.mocked(setTaskRepeat).mockImplementation(async (input, id) => {
      sent.push(`stop ${input.occurrenceId} v${input.expectedVersion} ${input.draft.enabled} ${id}`);
      rows = rows.filter((entry) => !untouched.includes(entry.occurrence_id))
        .map((entry) => (entry.task_id === 'laundry' ? { ...entry, repeating: false, version: entry.occurrence_id === input.occurrenceId ? 2 : entry.version } : entry));
      return {} as never;
    });
    jest.mocked(deleteTask).mockImplementation(async (input, id) => {
      sent.push(`delete ${input.occurrenceId} v${input.expectedVersion} ${id}`);
      rows = rows.filter((entry) => entry.occurrence_id !== input.occurrenceId);
      return {} as never;
    });
  };
  beforeEach(() => {
    sent = [];
    request = 0;
    jest.mocked(getTask).mockResolvedValue({ repeat: weekly } as Task);
  });

  test('S24-H how often it came back is read before the repeat is stopped, and told', async () => {
    serve([{ id: 'today', due: '2026-12-23' }]);
    jest.mocked(getTask).mockImplementation(async (household, id) => {
      sent.push(`read ${household} ${id}`);
      return { repeat: weekly } as Task;
    });
    told.mockImplementation(() => { sent.push('told'); });
    await cancelChore('home', chore, told, newId);
    expect(sent).toEqual(['read home today', 'told', 'stop today v1 false request-1', 'delete today v2 request-2']);
    expect(told.mock.calls).toEqual([[{ every: 'WEEKLY', interval: '2', weekdays: [1, 4], dayOfMonth: '' }]]);
  });

  test('S24-H a rhythm that cannot be read, or a task that does not repeat, tells nothing and is taken out all the same', async () => {
    serve([{ id: 'today', due: '2026-12-23' }]);
    jest.mocked(getTask).mockRejectedValueOnce(new Error('offline'));
    await cancelChore('home', chore, told, newId);
    expect(rows).toEqual([]);
    serve([{ id: 'once', due: '2026-12-23' }], false);
    await cancelChore('home', chore, told, newId);
    expect(rows).toEqual([]);
    expect(told).not.toHaveBeenCalled();
    expect(getTask).toHaveBeenCalledTimes(1);
  });

  test('stops at the earliest one still to do, started or not, then deletes what is left, near and far; another task of the name stays', async () => {
    serve([
      // They fill the first page, so the chore itself is on the ones after it.
      { id: 'other', due: '2026-12-01', task: 'other-laundry' }, { id: 'other-2', due: '2026-12-02', task: 'other-laundry' }, { id: 'late', due: '2026-12-21' }, { id: 'today', due: '2026-12-23' }, { id: 'next', due: '2026-12-26' },
      { id: 'moved', due: '2027-02-01', far: true }, { id: 'started', due: '2026-12-20', status: 'IN_PROGRESS' },
    ], true, ['today', 'next']);
    await cancelChore('home', chore, told, newId);
    expect(sent).toEqual(['stop started v1 false request-1', 'delete started v2 request-2', 'delete late v1 request-3', 'delete moved v1 request-4']);
    expect(rows.map((entry) => entry.occurrence_id)).toEqual(['other', 'other-2']);
  });

  test('a far one that was changed is deleted once nothing nearer hides it', async () => {
    serve([{ id: 'today', due: '2026-12-23', time: '09:00:00' }, { id: 'early', due: '2026-12-23', time: '08:00:00' }, { id: 'moved', due: '2027-02-01', far: true }]);
    await cancelChore('home', chore, told, newId);
    expect(sent).toEqual(['stop early v1 false request-1', 'delete early v2 request-2', 'delete today v1 request-3', 'delete moved v1 request-4']);
    expect(rows).toEqual([]);
    expect(jest.mocked(listTasks).mock.calls.every(([input]) => input.householdId === 'home' && input.filters.query === '빨래 돌리기' && input.filters.period === 'ALL' && input.filters.view === 'ALL')).toBe(true);
  });

  test('what does not repeat is only deleted, what is already gone sends nothing, and a refusal is the caller\'s to tell', async () => {
    serve([{ id: 'once', due: '2026-12-23' }], false);
    await cancelChore('home', chore, told, newId);
    expect(sent).toEqual(['delete once v1 request-1']);
    await cancelChore('home', chore, told, newId);
    expect(sent).toHaveLength(1);

    serve([{ id: 'today', due: '2026-12-23' }]);
    jest.mocked(setTaskRepeat).mockRejectedValueOnce({ code: 'PT409', message: 'TASK_CHANGED' });
    await expect(cancelChore('home', chore, told, newId)).rejects.toMatchObject({ message: 'TASK_CHANGED' });
    expect(rows).toHaveLength(1);
    // A server that never lets go does not keep the screen waiting for ever.
    jest.mocked(deleteTask).mockResolvedValue({} as never);
    await expect(cancelChore('home', chore, told, newId)).rejects.toThrow('occurrences are left');
  });
});
