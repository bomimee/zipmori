import { cycleUnits, maxCycleValue } from '@/features/consumables/consumables';
import { deadlineCategories } from '@/features/deadlines/deadlines';
import { isTaskPicture } from '@/features/tasks/pictures';
import { fillTaskOccurrences, maxRepeatInterval, validateRepeatDraft } from '@/features/tasks/repeat';
import { defaultTaskFilters, listTasks, type TaskSummary } from '@/features/tasks/tasks';
import {
  describeRhythm, firstDay, listRepeatingTitles, needsWeekdays, rhythmDraft, rhythmWith, starterChores, starterConsumables, starterDeadlines,
  starterGroups, titleKey, type StarterRhythm,
} from '../starter';

jest.mock('@/features/tasks/tasks', () => ({ ...jest.requireActual('@/features/tasks/tasks'), listTasks: jest.fn() }));
jest.mock('@/features/tasks/repeat', () => ({ ...jest.requireActual('@/features/tasks/repeat'), fillTaskOccurrences: jest.fn() }));

// A Wednesday.
const today = '2026-12-23';
const weekly = (weekdays: number[], interval = 1): StarterRhythm => ({ frequency: 'WEEKLY', interval, weekdays });
const monthly = (day: number): StarterRhythm => ({ frequency: 'MONTHLY', interval: 1, day });
const chore = (id: string) => starterChores.find((entry) => entry.id === id)!;
const row = (title: string, repeating = true) => ({ occurrence_id: `o-${title}`, title, repeating }) as TaskSummary;
const cursor = (id: string) => ({ dueDate: '2026-12-24', dueTime: '24:00', id });
const filled = { household_id: 'home', through: '2027-03-23', generated: 0 };

beforeEach(() => { jest.resetAllMocks(); });

test('S23-C the catalogue holds what the forms would take: unique names, real weekdays and days, known categories and units', () => {
  expect(starterChores).toHaveLength(starterGroups.reduce((count, group) => count + group.chores.length, 0));
  expect(new Set(starterChores.map((entry) => entry.id)).size).toBe(starterChores.length);
  expect(new Set(starterChores.map((entry) => titleKey(entry.title))).size).toBe(starterChores.length);
  for (const { title, rhythm } of starterChores) {
    expect(title.trim()).toBe(title);
    expect(Array.from(title).length).toBeGreaterThan(0);
    expect(Array.from(title).length).toBeLessThanOrEqual(100);
    expect(Number.isInteger(rhythm.interval) && rhythm.interval >= 1 && rhythm.interval <= maxRepeatInterval).toBe(true);
    if (rhythm.frequency === 'WEEKLY') expect(rhythm.weekdays.every((day) => Number.isInteger(day) && day >= 1 && day <= 7)).toBe(true);
    if (rhythm.frequency === 'MONTHLY') expect(Number.isInteger(rhythm.day) && rhythm.day >= 1 && rhythm.day <= 31).toBe(true);
    // Once it has a weekday, TSK-005's own check passes it.
    const ready = rhythm.frequency === 'WEEKLY' && !rhythm.weekdays.length ? { ...rhythm, weekdays: [1] } : rhythm;
    expect(validateRepeatDraft(rhythmDraft(ready), firstDay(ready, today))).toEqual({});
  }
  // Collection days differ by building, so only recycling comes without a suggested day.
  expect(starterChores.filter((entry) => needsWeekdays(entry.rhythm)).map((entry) => entry.id)).toEqual(['recycling']);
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

test('S23-C a chore starts on today or the nearest day its rhythm names; a day the month lacks is its last day', () => {
  expect(firstDay({ frequency: 'DAILY', interval: 2 }, today)).toBe('2026-12-23');
  // Weekly: today when it is one of the days, else the next one, into next week if need be.
  expect(firstDay(weekly([3]), today)).toBe('2026-12-23');
  // Today comes before a later day of the same week.
  expect(firstDay(weekly([3, 6]), today)).toBe('2026-12-23');
  expect(firstDay(weekly([6]), today)).toBe('2026-12-26');
  expect(firstDay(weekly([1]), today)).toBe('2026-12-28');
  expect(firstDay(weekly([1, 5]), today)).toBe('2026-12-25');
  expect(firstDay(weekly([2], 2), today)).toBe('2026-12-29');
  // Monthly: this month while the day is still ahead, else next month.
  expect(firstDay(monthly(23), today)).toBe('2026-12-23');
  expect(firstDay(monthly(25), today)).toBe('2026-12-25');
  expect(firstDay(monthly(31), today)).toBe('2026-12-31');
  expect(firstDay(monthly(1), today)).toBe('2027-01-01');
  expect(firstDay(monthly(22), today)).toBe('2027-01-22');
  // D-05: the 31st of a short month is its last day, and that day counts as "still ahead" when it is today.
  expect(firstDay(monthly(31), '2027-02-10')).toBe('2027-02-28');
  expect(firstDay(monthly(31), '2027-02-28')).toBe('2027-02-28');
  expect(firstDay(monthly(31), '2026-04-30')).toBe('2026-04-30');
  expect(firstDay(monthly(30), '2027-01-31')).toBe('2027-02-28');
  expect(firstDay(monthly(29), '2028-02-01')).toBe('2028-02-29');
});

test('S23-C a rhythm becomes the repeat form\'s values and the repeat rule\'s words; chosen weekdays replace the suggested ones', () => {
  expect(rhythmDraft(chore('bedding').rhythm)).toEqual({
    enabled: true, frequency: 'WEEKLY', interval: '2', weekdays: [7], dayOfMonth: '1', endType: 'NEVER', endDate: '', notifyBefore: '0',
    assign: 'FIXED', rotation: [],
  });
  expect(rhythmDraft(chore('fee').rhythm)).toMatchObject({ frequency: 'MONTHLY', interval: '1', weekdays: [], dayOfMonth: '25' });
  expect(rhythmDraft(chore('food-waste').rhythm)).toMatchObject({ frequency: 'DAILY', interval: '2', weekdays: [] });
  expect(['vacuum', 'bedding', 'laundry', 'food-waste', 'fridge', 'budget', 'recycling'].map((id) => describeRhythm(chore(id).rhythm))).toEqual([
    '매주 토', '2주마다 일', '매주 수·토', '2일마다', '매월 1일', '매월 31일 (없는 날은 그달 말일)', '매주 · 요일 고르기',
  ]);
  expect(describeRhythm(weekly([], 2))).toBe('2주마다 · 요일 고르기');

  expect(rhythmWith(chore('recycling'), [5, 2])).toEqual({ frequency: 'WEEKLY', interval: 1, weekdays: [2, 5] });
  expect(rhythmWith(chore('vacuum'))).toBe(chore('vacuum').rhythm);
  expect(rhythmWith(chore('vacuum'), [])).toEqual({ frequency: 'WEEKLY', interval: 1, weekdays: [] });
  // Weekdays mean nothing to a monthly or daily chore.
  expect(rhythmWith(chore('fee'), [1])).toBe(chore('fee').rhythm);
  expect(needsWeekdays(rhythmWith(chore('recycling'), [2]))).toBe(false);
  expect(needsWeekdays(chore('food-waste').rhythm)).toBe(false);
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
