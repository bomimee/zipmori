import type { CycleUnit } from '@/features/consumables/consumables';
import type { DeadlineCategory } from '@/features/deadlines/deadlines';
import type { TaskPicture } from '@/features/tasks/pictures';
import { describeRepeat, fillTaskOccurrences, isoWeekday, type RepeatDraft } from '@/features/tasks/repeat';
import { defaultTaskFilters, listTasks, type TaskCursor } from '@/features/tasks/tasks';
import { addDays, addMonths } from '@/shared/dates';

// S23-C: ready-made household routines. Chores become repeating tasks in one go (TSK-002 then TSK-005, the same
// commands as the forms); what needs a date or an item opens its own form with the name filled in.

/** How often a chore comes back. An empty `weekdays` means the household must say which days. */
export type StarterRhythm =
  | { frequency: 'DAILY'; interval: number }
  | { frequency: 'WEEKLY'; interval: number; weekdays: readonly number[] }
  | { frequency: 'MONTHLY'; interval: number; day: number };
/** `picture`: S23-K, what the task shows; a server that keeps no pictures yet makes the task without it. */
export type StarterChore = { id: string; title: string; picture: TaskPicture; rhythm: StarterRhythm };
export type StarterGroup = { id: string; emoji: string; title: string; chores: readonly StarterChore[] };
export type StarterDeadline = { id: string; emoji: string; title: string; category: DeadlineCategory };
export type StarterConsumable = { id: string; emoji: string; name: string; cycleValue: number; cycleUnit: CycleUnit };

/** ISO weekdays as in the repeat rule: 1 = 월 … 7 = 일. Collection days differ by building, so recycling asks. */
export const starterGroups: readonly StarterGroup[] = [
  { id: 'clean', emoji: '🧹', title: '청소', chores: [
    { id: 'vacuum', title: '청소기 돌리기', picture: 'BROOM', rhythm: { frequency: 'WEEKLY', interval: 1, weekdays: [6] } },
    { id: 'bathroom', title: '화장실 청소', picture: 'TOILET', rhythm: { frequency: 'WEEKLY', interval: 1, weekdays: [6] } },
    { id: 'bedding', title: '이불 빨래', picture: 'BED', rhythm: { frequency: 'WEEKLY', interval: 2, weekdays: [7] } },
    { id: 'fridge', title: '냉장고 정리', picture: 'SPONGE', rhythm: { frequency: 'MONTHLY', interval: 1, day: 1 } },
  ] },
  { id: 'trash', emoji: '♻️', title: '버리기', chores: [
    { id: 'recycling', title: '분리수거 내놓기', picture: 'RECYCLE', rhythm: { frequency: 'WEEKLY', interval: 1, weekdays: [] } },
    { id: 'food-waste', title: '음식물 쓰레기 버리기', picture: 'TRASH', rhythm: { frequency: 'DAILY', interval: 2 } },
  ] },
  { id: 'care', emoji: '🌱', title: '빨래·돌보기', chores: [
    { id: 'laundry', title: '빨래 돌리기', picture: 'LAUNDRY', rhythm: { frequency: 'WEEKLY', interval: 1, weekdays: [3, 6] } },
    { id: 'plants', title: '화분 물주기', picture: 'PLANT', rhythm: { frequency: 'WEEKLY', interval: 1, weekdays: [7] } },
  ] },
  { id: 'money', emoji: '💳', title: '돈·정리', chores: [
    { id: 'fee', title: '관리비 내기', picture: 'MONEY', rhythm: { frequency: 'MONTHLY', interval: 1, day: 25 } },
    { id: 'budget', title: '가계부 정리', picture: 'MONEY', rhythm: { frequency: 'MONTHLY', interval: 1, day: 31 } },
  ] },
];
export const starterChores: readonly StarterChore[] = starterGroups.flatMap((group) => group.chores);

export const starterDeadlines: readonly StarterDeadline[] = [
  { id: 'car-insurance', emoji: '🚗', title: '자동차 보험', category: 'CAR' },
  { id: 'license', emoji: '🪪', title: '운전면허 갱신', category: 'DOCUMENT' },
  { id: 'passport', emoji: '🛂', title: '여권', category: 'DOCUMENT' },
  { id: 'lease', emoji: '🏠', title: '전월세 계약', category: 'CONTRACT' },
  { id: 'insurance', emoji: '🛡️', title: '보험 갱신', category: 'INSURANCE' },
  { id: 'checkup', emoji: '🩺', title: '건강검진', category: 'OTHER' },
];
export const starterConsumables: readonly StarterConsumable[] = [
  { id: 'toothbrush', emoji: '🪥', name: '칫솔', cycleValue: 3, cycleUnit: 'MONTH' },
  { id: 'water-filter', emoji: '💧', name: '정수기 필터', cycleValue: 6, cycleUnit: 'MONTH' },
  { id: 'air-filter', emoji: '🌬️', name: '공기청정기 필터', cycleValue: 6, cycleUnit: 'MONTH' },
  { id: 'sponge', emoji: '🧽', name: '수세미', cycleValue: 1, cycleUnit: 'MONTH' },
];

/** The chore's rhythm with the weekdays chosen on the screen in place of the suggested ones. */
export const rhythmWith = (chore: StarterChore, weekdays?: readonly number[]): StarterRhythm =>
  (chore.rhythm.frequency === 'WEEKLY' && weekdays ? { ...chore.rhythm, weekdays: [...weekdays].sort((a, b) => a - b) } : chore.rhythm);

/** A weekly chore nobody has given a day yet cannot be registered. */
export const needsWeekdays = (rhythm: StarterRhythm) => rhythm.frequency === 'WEEKLY' && !rhythm.weekdays.length;

/**
 * The first day a chore is due, which is also where its repeat starts: today, or the nearest day after it that the
 * rhythm names. A day the month does not have is its last day, as in the repeat rule (D-05).
 */
export function firstDay(rhythm: StarterRhythm, today: string) {
  if (rhythm.frequency === 'DAILY') return today;
  if (rhythm.frequency === 'WEEKLY') {
    for (let ahead = 0; ahead < 7; ahead += 1) {
      const day = addDays(today, ahead);
      if (rhythm.weekdays.includes(isoWeekday(day))) return day;
    }
    return today;
  }
  const wanted = `${today.slice(0, 8)}${String(rhythm.day).padStart(2, '0')}`;
  const thisMonth = addMonths(wanted, 0);
  return thisMonth >= today ? thisMonth : addMonths(wanted, 1);
}

/** The rhythm as TSK-005's form values: no end date, no early reminder and the same people every time. */
export const rhythmDraft = (rhythm: StarterRhythm): RepeatDraft => ({
  enabled: true, frequency: rhythm.frequency, interval: String(rhythm.interval),
  weekdays: rhythm.frequency === 'WEEKLY' ? [...rhythm.weekdays] : [],
  dayOfMonth: rhythm.frequency === 'MONTHLY' ? String(rhythm.day) : '1',
  endType: 'NEVER', endDate: '', notifyBefore: '0', assign: 'FIXED', rotation: [],
});

/** "매주 토", "2주마다 일", "2일마다", "매월 25일" in the words of the repeat rule; "매주 · 요일 고르기" while no day is chosen. */
export const describeRhythm = (rhythm: StarterRhythm) => (needsWeekdays(rhythm)
  ? `${rhythm.interval > 1 ? `${rhythm.interval}주마다` : '매주'} · 요일 고르기`
  : describeRepeat({
    frequency: rhythm.frequency, interval: rhythm.interval,
    weekdays: rhythm.frequency === 'WEEKLY' ? rhythm.weekdays : null,
    day_of_month: rhythm.frequency === 'MONTHLY' ? rhythm.day : null,
  }));

/** Names compare without regard to spaces at the ends, runs of spaces or letter case. */
export const titleKey = (title: string) => title.trim().replace(/\s+/g, ' ').toLowerCase();

const titlePages = 4;
/**
 * The names of the household's tasks that already repeat, so a chore is not set up twice. A repeating task shows its
 * next occurrence still to do (TSK-001), so those are what is read, after the occurrences are filled as the tasks
 * tab does (D-06; a failed fill still lists). A one-off task of the same name is not in the way. At most four pages.
 */
export async function listRepeatingTitles(householdId: string): Promise<string[]> {
  try {
    await fillTaskOccurrences(householdId);
  } catch {
    // Listed anyway; nothing is lost.
  }
  const titles: string[] = [];
  let after: TaskCursor | null = null;
  for (let page = 0; page < titlePages; page += 1) {
    const result = await listTasks({ householdId, filters: { ...defaultTaskFilters, status: 'READY' }, after });
    titles.push(...result.rows.filter((row) => row.repeating).map((row) => row.title));
    if (!result.next) break;
    after = result.next;
  }
  return titles;
}
