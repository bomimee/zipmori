import type { CycleUnit } from '@/features/consumables/consumables';
import type { DeadlineCategory } from '@/features/deadlines/deadlines';
import type { TaskPicture } from '@/features/tasks/pictures';
import { fillTaskOccurrences } from '@/features/tasks/repeat';
import { defaultTaskFilters, listTasks, type TaskCursor } from '@/features/tasks/tasks';

// S23-C: ready-made household routines. Chores become tasks in one go, each as often as the household says (TSK-002
// then TSK-005, the same commands as the forms); what needs a date or an item opens its own form with the name filled in.

/** `picture`: S23-K, what the task shows; a server that keeps no pictures yet makes the task without it. */
export type StarterChore = { id: string; title: string; picture: TaskPicture };
export type StarterGroup = { id: string; emoji: string; title: string; chores: readonly StarterChore[] };
export type StarterDeadline = { id: string; emoji: string; title: string; category: DeadlineCategory };
export type StarterConsumable = { id: string; emoji: string; name: string; cycleValue: number; cycleUnit: CycleUnit };

/** Names only: how often each comes back is the household's to choose (S24-C). */
export const starterGroups: readonly StarterGroup[] = [
  { id: 'clean', emoji: '🧹', title: '청소', chores: [
    { id: 'vacuum', title: '청소기 돌리기', picture: 'BROOM' },
    { id: 'bathroom', title: '화장실 청소', picture: 'TOILET' },
    { id: 'bedding', title: '이불 빨래', picture: 'BED' },
    { id: 'fridge', title: '냉장고 정리', picture: 'SPONGE' },
  ] },
  { id: 'trash', emoji: '♻️', title: '버리기', chores: [
    { id: 'recycling', title: '분리수거 내놓기', picture: 'RECYCLE' },
    { id: 'food-waste', title: '음식물 쓰레기 버리기', picture: 'TRASH' },
  ] },
  { id: 'care', emoji: '🌱', title: '빨래·돌보기', chores: [
    { id: 'laundry', title: '빨래 돌리기', picture: 'LAUNDRY' },
    { id: 'plants', title: '화분 물주기', picture: 'PLANT' },
  ] },
  { id: 'money', emoji: '💳', title: '돈·정리', chores: [
    { id: 'fee', title: '관리비 내기', picture: 'MONEY' },
    { id: 'budget', title: '가계부 정리', picture: 'MONEY' },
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
