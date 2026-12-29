import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';
import { formatDay, householdClock, householdMoment, householdToday, isCalendarDate, isClockTime, timeInWords } from '@/shared/dates';
import { memberLabel } from '@/features/household/members';
import { describeRepeat, type RepeatFrequency, type RuleShape, type TaskRepeat } from './repeat';

// S09: single tasks with assignees (TSK-001~003); S10: steps and progress (TSK-004); S11: repeat rules (TSK-005, ./repeat).
export const taskViews = ['MY', 'SHARED', 'ALL'] as const;
export type TaskView = (typeof taskViews)[number];
export const taskViewLabels: Record<TaskView, string> = { MY: '내 집안일', SHARED: '공동 집안일', ALL: '전체' };
export const taskPeriods = ['TODAY', 'WEEK', 'ALL'] as const;
export type TaskPeriod = (typeof taskPeriods)[number];
export const taskPeriodLabels: Record<TaskPeriod, string> = { TODAY: '오늘', WEEK: '7일 안', ALL: '전체 기간' };
// S24-F: of what is still to do; what is behind the family is a list of its own (listTaskHistory).
export const taskStatusFilters = ['ALL', 'READY', 'IN_PROGRESS', 'OVERDUE'] as const;
export type TaskStatusFilter = (typeof taskStatusFilters)[number];
export const taskStatusFilterLabels: Record<TaskStatusFilter, string> = {
  ALL: '모든 상태', READY: '예정', IN_PROGRESS: '진행 중', OVERDUE: '기한 지남',
};
/** S24-F: SKIPPED was not done and is no longer to do: somebody passed it over, or its next turn came. */
export type TaskStatus = 'READY' | 'IN_PROGRESS' | 'DONE' | 'SKIPPED';
export const taskStatusLabels: Record<TaskStatus, string> = { READY: '예정', IN_PROGRESS: '진행 중', DONE: '완료', SKIPPED: '넘어감' };
export const taskPriorities = ['LOW', 'NORMAL', 'HIGH'] as const;
export type TaskPriority = (typeof taskPriorities)[number];
export const taskPriorityLabels: Record<TaskPriority, string> = { LOW: '낮음', NORMAL: '보통', HIGH: '높음' };
export const taskPriorityChoices = taskPriorities.map((value) => ({ value, label: taskPriorityLabels[value] }));
export const taskPageSize = 50;
export const maxTaskAssignees = 20;
export const maxTaskSteps = 50;

export type TaskSummary = {
  occurrence_id: string; task_id: string; title: string; priority: TaskPriority; due_date: string | null; due_time: string | null;
  status: TaskStatus; overdue: boolean; assignees: string[]; item_id: string | null; version: number; updated_at: string;
  total_count: number;
  /** Live steps; 0 means progress N/A (P-03). */
  step_count: number; done_step_count: number;
  /** The series has an active repeat rule (S11). */
  repeating: boolean;
  /** S23-K: the task's picture (null: none); absent from a server before migration 42. */
  picture?: string | null;
  /** S24-I: how often it comes back (null: it does not repeat); absent from a server before migration 47. */
  rhythm?: RuleShape | null;
};
export type Task = Omit<TaskSummary, 'total_count' | 'rhythm'> & {
  description: string | null; notify: boolean; item_name: string | null;
  started_at: string | null; started_by: string | null; completed_at: string | null; completed_by: string | null;
  created_by: string | null; created_at: string;
  /** S11: null for a task that never repeated. */
  repeat: TaskRepeat | null;
};
/** ITM003_LinkedTasks: one row a task linked to an item, its nearest open occurrence or else its last done one. */
export type ItemTask = Pick<TaskSummary, 'occurrence_id' | 'task_id' | 'title' | 'status' | 'due_date' | 'due_time' | 'overdue'
  | 'assignees' | 'repeating' | 'total_count'> & { completed_at: string | null };
export const itemTaskLimit = 20;
export type TaskEventKind = 'CREATED' | 'UPDATED' | 'STARTED' | 'COMPLETED' | 'REOPENED' | 'DELETED' | 'UNASSIGNED'
  | 'STEP_ADDED' | 'STEP_UPDATED' | 'STEP_COMPLETED' | 'STEP_REOPENED' | 'STEP_DELETED' | 'STEPS_REORDERED'
  | 'REPEAT_SET' | 'REPEAT_STOPPED' | 'SKIPPED';
export type TaskEvent = { id: number; actor_id: string | null; kind: TaskEventKind; detail: Record<string, unknown>; created_at: string };
export type TaskFilters = { view: TaskView; period: TaskPeriod; status: TaskStatusFilter; assignee: string | null; query: string };
export const defaultTaskFilters: TaskFilters = { view: 'ALL', period: 'ALL', status: 'ALL', assignee: null, query: '' };
/** The list key of the last row: a missing date is 'infinity' and a missing time '24:00'. */
export type TaskCursor = { dueDate: string; dueTime: string; id: string };
export type TaskPage = { rows: TaskSummary[]; next: TaskCursor | null };
export const taskHistoryKinds = ['ALL', 'DONE', 'SKIPPED'] as const;
export type TaskHistoryKind = (typeof taskHistoryKinds)[number];
export const taskHistoryKindLabels: Record<TaskHistoryKind, string> = { ALL: '모두', DONE: '한 일', SKIPPED: '넘어간 일' };
/**
 * S24-F '지난 기록': a chore that was done, on the day it was done, or one passed over, on the day it was for. `ended_by`
 * is null when it was passed over by itself; `next_due_date` is the next turn of one passed over.
 */
export type TaskHistoryRow = {
  occurrence_id: string; task_id: string; title: string; picture: string | null; status: 'DONE' | 'SKIPPED'; day: string;
  ended_at: string; ended_by: string | null; next_due_date: string | null;
};
export type TaskHistoryCursor = { day: string; at: string; id: string };
export type TaskItemLink = { id: string; name: string };
/** TSK-002 DeadlineId (EXP003_BTN_CreateTask): only readers of the deadline may be assigned (D-10). */
export type TaskDeadlineLink = {
  id: string; title: string; allowedAssignees: string[];
  /** S23-F: a family birthday, which is called one and not an expiry. */
  birthday?: boolean;
  /** Reads the deadline again (ASSIGNEE_NOT_ALLOWED: who can read it changed while the form was open). */
  refresh?: () => void;
};
/** TSK-002 input as typed; dates are YYYY-MM-DD and times HH:MM in the household time zone. */
export type TaskDraft = {
  title: string; description: string; priority: TaskPriority; dueDate: string; dueTime: string;
  assignees: string[]; item: TaskItemLink | null; notify: boolean;
  /**
   * S23-K: the picture's name (null: none). Absent when the server keeps no pictures yet: an edit then leaves the
   * picture alone (the command as it was called before).
   */
  picture?: string | null;
};
export type TaskFieldErrors = Partial<Record<'title' | 'description' | 'dueDate' | 'dueTime' | 'assignees', string>>;
export type TaskAction = 'START' | 'COMPLETE' | 'REOPEN' | 'SKIP';
/** TSK-004: a step of one occurrence; no assignee means the parent's assignees. */
export type TaskStep = {
  id: string; title: string; description: string | null; assignee_id: string | null; step_position: number;
  completed_at: string | null; completed_by: string | null; version: number;
};
export type StepDraft = { title: string; description: string; assignee: string | null };
export type StepFieldErrors = Partial<Record<'title' | 'description', string>>;
export type StepAction = 'COMPLETE' | 'REOPEN';

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

export function createTaskRequestId() {
  return randomUUID();
}

const codePoints = (value: string) => Array.from(value).length;

/** TSK002_DueDate defaults to today and the creator is the first assignee (development default). */
export const newTaskDraft = (today: string, me: string | null): TaskDraft => ({
  title: '', description: '', priority: 'NORMAL', dueDate: today, dueTime: '', assignees: me ? [me] : [], item: null, notify: true,
  picture: null,
});
export const draftOfTask = (task: Task): TaskDraft => ({
  title: task.title, description: task.description ?? '', priority: task.priority, dueDate: task.due_date ?? '',
  dueTime: task.due_time?.slice(0, 5) ?? '', assignees: [...task.assignees],
  item: task.item_id && task.item_name ? { id: task.item_id, name: task.item_name } : null, notify: task.notify,
  picture: task.picture,
});

/** TSK-002 exceptions: a title of 1~100 characters and at least one assignee are required. */
export function validateTaskDraft(draft: TaskDraft): TaskFieldErrors {
  const errors: TaskFieldErrors = {};
  const title = draft.title.trim();
  if (codePoints(title) < 1 || codePoints(title) > 100) errors.title = '집안일 이름은 1~100자로 입력해 주세요.';
  if (codePoints(draft.description.trim()) > 1000) errors.description = '설명은 1000자 이하로 입력해 주세요.';
  const dueDate = draft.dueDate.trim();
  const dueTime = draft.dueTime.trim();
  if (dueDate && !isCalendarDate(dueDate)) errors.dueDate = '기한은 2026-03-01처럼 실제 날짜로 입력해 주세요.';
  if (dueTime && !isClockTime(dueTime)) errors.dueTime = '시간은 09:30처럼 00:00~23:59로 입력해 주세요.';
  else if (dueTime && !dueDate) errors.dueTime = '시간을 정하려면 기한 날짜도 입력해 주세요.';
  if (!draft.assignees.length) errors.assignees = '담당자를 1명 이상 선택해 주세요.';
  else if (draft.assignees.length > maxTaskAssignees) errors.assignees = `담당자는 ${maxTaskAssignees}명까지 선택할 수 있어요.`;
  return errors;
}

/** "오늘 09:30", "내일", "12월 24일 (목)" or "기한 없음". */
export function formatDue(dueDate: string | null, dueTime: string | null, today = householdToday()) {
  if (!dueDate) return '기한 없음';
  return `${formatDay(dueDate, today)}${dueTime ? ` ${dueTime.slice(0, 5)}` : ''}`;
}
/** OVERDUE is shown beside the status, never instead of it. */
export const statusText = (task: Pick<TaskSummary, 'status' | 'overdue'>) =>
  task.overdue ? `${taskStatusLabels[task.status]} · 기한 지남` : taskStatusLabels[task.status];

/** "나", "나 외 1명" or "구성원 1a2b3c4d 외 2명" (a nickname from `names` when known), naming me first when I am one of them. */
export function assigneeSummary(assignees: readonly string[], actorId: string | undefined, names?: ReadonlyMap<string, string>) {
  if (!assignees.length) return '담당자 없음';
  const first = actorId && assignees.includes(actorId) ? actorId : assignees[0];
  const others = assignees.length - 1;
  return others ? `${memberLabel(first, actorId, names)} 외 ${others}명` : memberLabel(first, actorId, names);
}
/** TSK003_Progress: "단계 2/5", or '' when there are no steps (progress N/A). */
export const progressText = (task: Pick<TaskSummary, 'step_count' | 'done_step_count'>) =>
  task.step_count ? `단계 ${task.done_step_count}/${task.step_count}` : '';
/** P-03: the parent completes only when every live step is done. */
export const stepsRemaining = (task: Pick<TaskSummary, 'step_count' | 'done_step_count'>) => task.step_count - task.done_step_count;

/** TSK-001 row of something to do: due, how it stands unless it only waits, late, step progress, assignees and a high priority. */
export const taskRowDetail = (task: TaskSummary, actorId: string | undefined, today: string, names?: ReadonlyMap<string, string>) => [
  formatDue(task.due_date, task.due_time, today), task.status !== 'READY' && taskStatusLabels[task.status], task.overdue && '기한 지남',
  task.repeating && '반복', progressText(task),
  task.assignees.length ? `담당 ${assigneeSummary(task.assignees, actorId, names)}` : '담당자 없음',
  task.priority === 'HIGH' && '우선순위 높음',
].filter(Boolean).join(' · ');

/** S24-I: a repeating chore's one line: how often it comes back, when it is next and whose turn that is. */
export const repeatRowDetail = (task: TaskSummary, actorId: string | undefined, today: string, names?: ReadonlyMap<string, string>) => [
  task.rhythm ? describeRepeat(task.rhythm) : '반복', `다음 ${formatDue(task.due_date, task.due_time, today)}`,
  task.assignees.length ? `담당 ${assigneeSummary(task.assignees, actorId, names)}` : '담당자 없음',
  task.priority === 'HIGH' && '우선순위 높음',
].filter(Boolean).join(' · ');

export const openTaskGroups = ['PAST', 'TODAY', 'NEXT', 'UNDATED', 'REPEATS'] as const;
export type OpenTaskGroup = (typeof openTaskGroups)[number];
export const openTaskGroupLabels: Record<OpenTaskGroup, string> = { PAST: '지난 일', TODAY: '오늘', NEXT: '앞으로', UNDATED: '기한 없음', REPEATS: '반복하는 집안일' };
/**
 * S24-F: what is to do, in the list's own order (due day, time, id) under the group its day belongs to; a group without
 * any is left out. A chore started between the two reads of a page (useOpenTasks) is in both: the later copy counts.
 * S24-I: the turns of a repeating chore that are still ahead are one line, its next turn; one that was started is not
 * waiting for its day, so it stays among 앞으로. A server before migration 47 gives the turns of a week, folded here.
 */
export function groupOpenTasks(rows: readonly TaskSummary[], today: string): { group: OpenTaskGroup; tasks: TaskSummary[] }[] {
  const latest = new Map<string, TaskSummary>();
  for (const row of rows) {
    const known = latest.get(row.occurrence_id);
    if (!known || known.version < row.version) latest.set(row.occurrence_id, row);
  }
  const key = (task: TaskSummary) => `${task.due_date ?? 'infinity'} ${task.due_time ?? '24:00'} ${task.occurrence_id}`;
  const sorted = [...latest.values()].sort((a, b) => (key(a) < key(b) ? -1 : 1));
  const groupOf = ({ due_date: due, repeating, status }: TaskSummary): OpenTaskGroup => {
    if (!due) return 'UNDATED';
    if (due <= today) return due < today ? 'PAST' : 'TODAY';
    return repeating && status === 'READY' ? 'REPEATS' : 'NEXT';
  };
  const isNextTurn = (task: TaskSummary, index: number, tasks: TaskSummary[]) => tasks.findIndex((other) => other.task_id === task.task_id) === index;
  return openTaskGroups.map((group) => {
    const tasks = sorted.filter((task) => groupOf(task) === group);
    return { group, tasks: group === 'REPEATS' ? tasks.filter(isNextTurn) : tasks };
  }).filter(({ tasks }) => tasks.length);
}
/** S24-F '지난 기록' row: when and by whom it was done, or that it was passed over (by somebody or by itself) and when it is next. */
export const taskHistoryDetail = (row: TaskHistoryRow, actorId: string | undefined, today: string, names?: ReadonlyMap<string, string>) =>
  (row.status === 'DONE' ? [timeInWords(householdClock(row.ended_at)), memberLabel(row.ended_by, actorId, names)]
    : [row.ended_by ? `넘겼어요 · ${memberLabel(row.ended_by, actorId, names)}` : '넘어갔어요', row.next_due_date && `다음은 ${formatDay(row.next_due_date, today)}`])
    .filter(Boolean).join(' · ');
/** The rows of one day together, in the order they came (the latest day first). */
export function groupTaskHistory(rows: readonly TaskHistoryRow[]): { day: string; rows: TaskHistoryRow[] }[] {
  const days: { day: string; rows: TaskHistoryRow[] }[] = [];
  for (const row of rows) {
    if (days.at(-1)?.day !== row.day) days.push({ day: row.day, rows: [] });
    days.at(-1)!.rows.push(row);
  }
  return days;
}

export const taskEventLabels: Record<TaskEventKind, string> = {
  CREATED: '등록', UPDATED: '수정', STARTED: '시작', COMPLETED: '완료', REOPENED: '완료 취소', DELETED: '삭제', UNASSIGNED: '담당 해제',
  STEP_ADDED: '단계 추가', STEP_UPDATED: '단계 수정', STEP_COMPLETED: '단계 완료', STEP_REOPENED: '단계 완료 취소', STEP_DELETED: '단계 삭제',
  STEPS_REORDERED: '단계 순서 변경', REPEAT_SET: '반복 설정', REPEAT_STOPPED: '반복 중지', SKIPPED: '이번엔 넘어가기',
};
const taskFieldLabels: Record<string, string> = {
  title: '이름', description: '설명', priority: '우선순위', notify: '알림', item: '관련 물건', due: '기한', assignees: '담당자', assignee: '담당',
  picture: '그림',
};
/** TSK003_History line: what happened, by whom and when (household time). */
export function describeTaskEvent(event: TaskEvent, actorId: string | undefined, names?: ReadonlyMap<string, string>) {
  let what = taskEventLabels[event.kind];
  if (event.kind === 'REOPENED' && event.detail.from === 'SKIPPED') what = '다시 할 것으로';
  const { fields, user_id: userId, title, step_id: stepId } = event.detail;
  if (typeof title === 'string' && event.kind.startsWith('STEP_')) what = `${what} '${title}'`;
  if ((event.kind === 'UPDATED' || event.kind === 'STEP_UPDATED') && Array.isArray(fields)) {
    what = fields.length ? `${what} (${fields.map((field) => taskFieldLabels[String(field)] ?? String(field)).join('·')})` : `${what} (바뀐 내용 없음)`;
  }
  if (event.kind === 'STARTED' && stepId) what = `${what} (첫 단계 완료)`;
  if (event.kind === 'REPEAT_SET' && typeof event.detail.frequency === 'string') {
    const { frequency, interval, weekdays: days, day_of_month: day, end_date: end, rotation } = event.detail;
    // S23-H: the record keeps how many take turns, not who.
    what = `${what} (${describeRepeat({
      frequency: frequency as RepeatFrequency, interval: Number(interval), weekdays: Array.isArray(days) ? days.map(Number) : null,
      day_of_month: typeof day === 'number' ? day : null, end_date: typeof end === 'string' ? end : null,
    })}${typeof rotation === 'number' ? ` · ${rotation}명이 돌아가며` : ''})`;
  }
  if (event.kind === 'REPEAT_STOPPED' && typeof event.detail.after === 'string') {
    const after = event.detail.after;
    what = `${what} (${Number(after.slice(5, 7))}월 ${Number(after.slice(8, 10))}일 회차까지)`;
  }
  // A null user_id is an account deleted after withdrawing (S18-D): the event stays, named '탈퇴한 구성원'.
  if (event.kind === 'UNASSIGNED' && (typeof userId === 'string' || userId === null)) {
    const why = event.detail.reason === 'ACCESS_REVOKED' ? '만료일을 볼 수 있는 범위에서 빠짐' : '가족 공간에서 나감';
    what = `${memberLabel(userId, actorId, names)} ${stepId ? '단계 ' : ''}${what} (${why})`;
  }
  return `${what} · ${memberLabel(event.actor_id, actorId, names)} · ${householdMoment(event.created_at)}`;
}

export function taskErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'ASSIGNEE_REQUIRED') return '담당자를 1명 이상 선택해 주세요.';
  if (message === 'ASSIGNEE_NOT_MEMBER') return '선택한 담당자 중 지금 가족 구성원이 아닌 사람이 있어요. 담당자를 다시 골라 주세요.';
  if (message === 'ASSIGNEE_NOT_ALLOWED') return '만료일 준비할 일은 그 만료일을 볼 수 있는 가족만 담당할 수 있어요. 담당자를 다시 골라 주세요.';
  if (message === 'DEADLINE_TASK_NO_REPEAT') return '만료일 준비할 일은 반복할 수 없어요. 만료일을 갱신한 뒤 새 준비할 일을 만들어 주세요.';
  if (message === 'ITEM_NOT_FOUND') return '연결한 물건이 삭제됐거나 접근할 수 없어요. 물건 연결을 해제하거나 다시 골라 주세요.';
  if (message === 'ALREADY_DONE') return '이미 완료된 집안일이에요. 최신 상태를 확인해 주세요.';
  if (message === 'ALREADY_STARTED') return '이미 시작된 집안일이에요. 최신 상태를 확인해 주세요.';
  if (message === 'ALREADY_SKIPPED') return '이미 넘어간 집안일이에요. 최신 상태를 확인해 주세요.';
  if (message === 'NEXT_TURN_CAME') return "다음 차례가 이미 와서 할 것으로 되돌릴 수 없어요. 했다면 '사실 했어요'를 눌러 주세요.";
  if (message === 'NOT_DONE') return '완료되지 않은 집안일이라 완료를 취소할 수 없어요. 최신 상태를 확인해 주세요.';
  if (message === 'STEPS_REMAINING') return '아직 끝나지 않은 단계가 있어요. 단계를 모두 끝낸 뒤 집안일을 완료해 주세요.';
  if (message === 'PARENT_DONE') return '완료된 집안일의 단계는 바꿀 수 없어요. 집안일의 완료를 취소한 뒤 다시 시도해 주세요.';
  if (message === 'STEP_ALREADY_DONE') return '이미 완료된 단계예요. 최신 상태를 확인해 주세요.';
  if (message === 'STEP_NOT_DONE') return '완료되지 않은 단계라 완료를 취소할 수 없어요. 최신 상태를 확인해 주세요.';
  if (message === 'STEP_DONE') return '완료한 단계는 완료를 취소한 뒤 수정해 주세요.';
  if (message === 'STEP_CHANGED') return '다른 가족이 먼저 이 단계를 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.';
  if (message === 'STEPS_CHANGED') return '다른 가족이 단계를 추가하거나 삭제했어요. 최신 순서를 불러왔으니 다시 바꿔 주세요.';
  if (message === 'STEP_LIMIT') return `단계는 ${maxTaskSteps}개까지 만들 수 있어요.`;
  if (message === 'STEP_NOT_FOUND') return '단계를 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.';
  if (message === 'WEEKDAYS_REQUIRED') return '매주 반복은 요일을 1개 이상 골라 주세요.';
  if (message === 'END_BEFORE_START') return '종료일은 이 회차 날짜 이후로 골라 주세요.';
  if (message === 'DUE_DATE_REQUIRED') return '반복하려면 기한 날짜가 있어야 해요. 집안일 수정에서 기한을 먼저 정해 주세요.';
  if (message === 'NOT_REPEATING') return '이미 반복하지 않는 집안일이에요. 최신 상태를 확인해 주세요.';
  if (message === 'TASK_CHANGED' || code === 'PT409') return '다른 가족이 먼저 이 집안일을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.';
  if (code === 'PT404') return '집안일을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.';
  if (code === '42501') return '이 가족 공간의 집안일에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  if (code === '22023') return '입력값을 다시 확인해 주세요.';
  return '집안일 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
/** S24-F: a server before migration 46 does not know SKIP and calls it a wrong value. */
export const taskActionErrorMessage = (action: TaskAction, error: unknown) => (action === 'SKIP' && errorCode(error) === '22023'
  ? "'이번엔 넘어가기'는 서버 업데이트 뒤에 쓸 수 있어요." : taskErrorMessage(error));
/** S24-F: the history comes with migration 46 (PGRST202 before it); what is to do is read as before. */
export const taskHistoryErrorMessage = (error: unknown) => (errorCode(error) === 'PGRST202'
  ? "'지난 기록'은 서버 업데이트 뒤에 볼 수 있어요. '할 것'은 그대로 쓸 수 있어요." : taskErrorMessage(error));
/** The stored copy is outdated or gone: reload before trying again. */
/** ITM003_LinkedTasks: a missing target here is the item, not a task. */
export const itemTaskErrorMessage = (error: unknown) =>
  errorCode(error) === 'PT404' ? '물건을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.' : taskErrorMessage(error);
export const isStaleTaskError = (error: unknown) => ['PT409', 'PT404'].includes(errorCode(error)) && errorText(error) !== 'ITEM_NOT_FOUND';

const nullable = (value: string) => value.trim() || null;

export async function listTasks({ householdId, filters, after = null }: {
  householdId: string; filters: TaskFilters; after?: TaskCursor | null;
}): Promise<TaskPage> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_tasks', {
    p_household_id: householdId, p_view: filters.view, p_period: filters.period, p_status: filters.status,
    p_assignee: filters.assignee, p_query: nullable(filters.query),
    p_after_due_date: after?.dueDate ?? null, p_after_due_time: after?.dueTime ?? null, p_after_id: after?.id ?? null,
    p_limit: taskPageSize,
  });
  if (error) throw error;
  const rows = (data ?? []) as TaskSummary[];
  const last = rows.at(-1);
  const next = rows.length === taskPageSize && last
    ? { dueDate: last.due_date ?? 'infinity', dueTime: last.due_time ?? '24:00', id: last.occurrence_id }
    : null;
  return { rows, next };
}

/** S24-F '지난 기록': done and passed-over chores, the latest day first, a page at a time. */
export async function listTaskHistory({ householdId, kind, after = null }: {
  householdId: string; kind: TaskHistoryKind; after?: TaskHistoryCursor | null;
}): Promise<{ rows: TaskHistoryRow[]; next: TaskHistoryCursor | null }> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_task_history', {
    p_household_id: householdId, p_kind: kind, p_before_day: after?.day ?? null, p_before_at: after?.at ?? null,
    p_before_id: after?.id ?? null, p_limit: taskPageSize,
  });
  if (error) throw error;
  const rows = (data ?? []) as TaskHistoryRow[];
  const last = rows.at(-1);
  return { rows, next: rows.length === taskPageSize && last ? { day: last.day, at: last.ended_at, id: last.occurrence_id } : null };
}

export async function getTask(householdId: string, occurrenceId: string): Promise<Task> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_task', { p_household_id: householdId, p_occurrence_id: occurrenceId });
  if (error) throw error;
  const [row] = (data ?? []) as Task[];
  if (!row) throw { code: 'PT404', message: 'NOT_FOUND' };
  return row;
}

/** ITM003_LinkedTasks: open ones first by due date, then done ones, the latest completion first (S19-D). */
export async function listItemTasks(householdId: string, itemId: string): Promise<ItemTask[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_item_tasks', { p_household_id: householdId, p_item_id: itemId, p_limit: itemTaskLimit });
  if (error) throw error;
  return (data ?? []) as ItemTask[];
}

export async function listTaskEvents(householdId: string, occurrenceId: string): Promise<TaskEvent[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_task_events', { p_household_id: householdId, p_occurrence_id: occurrenceId, p_limit: 50 });
  if (error) throw error;
  return (data ?? []) as TaskEvent[];
}

type TaskValues = { householdId: string } & TaskDraft;
const fields = (input: TaskValues) => ({
  p_title: input.title.trim(), p_description: nullable(input.description), p_priority: input.priority,
  p_due_date: nullable(input.dueDate), p_due_time: nullable(input.dueTime), p_assignees: [...input.assignees].sort(),
  p_item_id: input.item?.id ?? null, p_notify: input.notify,
});
type Receipt = { household_id: string; task_id: string; occurrence_id: string; version: number };

/**
 * TSK-002 save. A task without a picture is made by the command as it was called before, so a server before migration
 * 42 makes it too. `dropUnknownPicture`: where the picture was only suggested (the starter kit), such a server makes
 * the task without it, with the same request.
 */
export async function createTask(input: TaskValues, requestId: string, { dropUnknownPicture = false } = {}) {
  const client = requireSupabase();
  const values = { p_request_id: requestId, p_household_id: input.householdId, ...fields(input) };
  let { data, error } = await client.rpc('create_task', input.picture ? { ...values, p_picture: input.picture } : values);
  if (error && input.picture && dropUnknownPicture && errorCode(error) === 'PGRST202') ({ data, error } = await client.rpc('create_task', values));
  if (error) throw error;
  return data as Receipt;
}

/** EXP003_BTN_CreateTask: a prep task linked to a deadline it inherits its visibility from (D-10); no item, no repeat. */
export async function createDeadlineTask(input: TaskValues & { deadlineId: string }, requestId: string) {
  const client = requireSupabase();
  const { p_item_id: _noItem, ...taskFields } = fields(input);
  const { data, error } = await client.rpc('create_deadline_task', {
    p_request_id: requestId, p_household_id: input.householdId, p_deadline_id: input.deadlineId, ...taskFields,
  });
  if (error) throw error;
  return data as Receipt & { deadline_id: string };
}

/** TSK-002 EDIT. Without a picture known (`undefined`), the command as it was called before leaves the picture alone. */
export async function updateTask(input: TaskValues & { occurrenceId: string; expectedVersion: number }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('update_task', {
    p_request_id: requestId, p_household_id: input.householdId, p_occurrence_id: input.occurrenceId,
    p_expected_version: input.expectedVersion, ...fields(input), ...(input.picture === undefined ? {} : { p_picture: input.picture }),
  });
  if (error) throw error;
  return data as Receipt;
}

export async function changeTaskStatus(input: { householdId: string; occurrenceId: string; action: TaskAction }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('change_task_status', {
    p_request_id: requestId, p_household_id: input.householdId, p_occurrence_id: input.occurrenceId, p_action: input.action,
  });
  if (error) throw error;
  return data as { household_id: string; occurrence_id: string; status: TaskStatus; version: number };
}

/** A single task is deleted with its occurrence; a repeating occurrence is deleted on its own and the series goes on (S11). */
export async function deleteTask(input: { householdId: string; occurrenceId: string; expectedVersion: number }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('delete_task', {
    p_request_id: requestId, p_household_id: input.householdId, p_occurrence_id: input.occurrenceId, p_expected_version: input.expectedVersion,
  });
  if (error) throw error;
  return data as { household_id: string; occurrence_id: string; deleted: true };
}

/** TSK-004 input checks: a step name of 1~100 characters and a description of up to 1000. */
export function validateStepDraft(draft: StepDraft): StepFieldErrors {
  const errors: StepFieldErrors = {};
  const title = codePoints(draft.title.trim());
  if (title < 1 || title > 100) errors.title = '단계 이름은 1~100자로 입력해 주세요.';
  if (codePoints(draft.description.trim()) > 1000) errors.description = '단계 설명은 1000자 이하로 입력해 주세요.';
  return errors;
}

export async function listTaskSteps(householdId: string, occurrenceId: string): Promise<TaskStep[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_task_steps', { p_household_id: householdId, p_occurrence_id: occurrenceId });
  if (error) throw error;
  return (data ?? []) as TaskStep[];
}

type StepProgress = { step_count: number; done_step_count: number };
const stepFields = (draft: StepDraft) => ({
  p_title: draft.title.trim(), p_description: nullable(draft.description), p_assignee: draft.assignee,
});

export async function addTaskStep(input: { householdId: string; occurrenceId: string } & StepDraft, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('add_task_step', {
    p_request_id: requestId, p_household_id: input.householdId, p_occurrence_id: input.occurrenceId, ...stepFields(input),
  });
  if (error) throw error;
  return data as { occurrence_id: string; step_id: string; version: number } & StepProgress;
}

export async function updateTaskStep(input: { householdId: string; stepId: string; expectedVersion: number } & StepDraft, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('update_task_step', {
    p_request_id: requestId, p_household_id: input.householdId, p_step_id: input.stepId, p_expected_version: input.expectedVersion,
    ...stepFields(input),
  });
  if (error) throw error;
  return data as { occurrence_id: string; step_id: string; version: number };
}

export async function changeTaskStep(input: { householdId: string; stepId: string; action: StepAction }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('change_task_step', {
    p_request_id: requestId, p_household_id: input.householdId, p_step_id: input.stepId, p_action: input.action,
  });
  if (error) throw error;
  return data as { occurrence_id: string; step_id: string; completed: boolean; parent_status: TaskStatus } & StepProgress;
}

export async function deleteTaskStep(input: { householdId: string; stepId: string; expectedVersion: number }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('delete_task_step', {
    p_request_id: requestId, p_household_id: input.householdId, p_step_id: input.stepId, p_expected_version: input.expectedVersion,
  });
  if (error) throw error;
  return data as { occurrence_id: string; step_id: string; deleted: true } & StepProgress;
}

/** TSK004_BTN_Reorder: the whole order as read; a changed set of steps is refused (STEPS_CHANGED). */
export async function reorderTaskSteps(input: { householdId: string; occurrenceId: string; stepIds: string[] }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('reorder_task_steps', {
    p_request_id: requestId, p_household_id: input.householdId, p_occurrence_id: input.occurrenceId, p_step_ids: input.stepIds,
  });
  if (error) throw error;
  return data as { occurrence_id: string; step_ids: string[] };
}

/** The step order with one step moved up (-1) or down (+1); unchanged at either end. */
export function moveStep(ids: readonly string[], id: string, offset: -1 | 1) {
  const from = ids.indexOf(id);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= ids.length) return [...ids];
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}
