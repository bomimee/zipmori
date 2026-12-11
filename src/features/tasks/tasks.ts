import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';
import { addDays, householdMoment, householdToday, isCalendarDate, isClockTime } from '@/shared/dates';
import { memberLabel } from '@/features/household/members';

// S09: single tasks with assignees (TSK-001~003). Recurrence (S11) and steps (S10) come later.
export const taskViews = ['MY', 'SHARED', 'ALL'] as const;
export type TaskView = (typeof taskViews)[number];
export const taskViewLabels: Record<TaskView, string> = { MY: '내 할 일', SHARED: '공동 할 일', ALL: '전체' };
export const taskPeriods = ['TODAY', 'WEEK', 'ALL'] as const;
export type TaskPeriod = (typeof taskPeriods)[number];
export const taskPeriodLabels: Record<TaskPeriod, string> = { TODAY: '오늘', WEEK: '7일 안', ALL: '전체 기간' };
export const taskStatusFilters = ['ALL', 'READY', 'IN_PROGRESS', 'DONE', 'OVERDUE'] as const;
export type TaskStatusFilter = (typeof taskStatusFilters)[number];
export const taskStatusFilterLabels: Record<TaskStatusFilter, string> = {
  ALL: '모든 상태', READY: '예정', IN_PROGRESS: '진행 중', DONE: '완료', OVERDUE: '기한 지남',
};
export type TaskStatus = 'READY' | 'IN_PROGRESS' | 'DONE';
export const taskStatusLabels: Record<TaskStatus, string> = { READY: '예정', IN_PROGRESS: '진행 중', DONE: '완료' };
export const taskPriorities = ['LOW', 'NORMAL', 'HIGH'] as const;
export type TaskPriority = (typeof taskPriorities)[number];
export const taskPriorityLabels: Record<TaskPriority, string> = { LOW: '낮음', NORMAL: '보통', HIGH: '높음' };
export const taskPriorityChoices = taskPriorities.map((value) => ({ value, label: taskPriorityLabels[value] }));
export const taskPageSize = 50;
export const maxTaskAssignees = 20;

export type TaskSummary = {
  occurrence_id: string; task_id: string; title: string; priority: TaskPriority; due_date: string | null; due_time: string | null;
  status: TaskStatus; overdue: boolean; assignees: string[]; item_id: string | null; version: number; updated_at: string;
  total_count: number;
};
export type Task = Omit<TaskSummary, 'total_count'> & {
  description: string | null; notify: boolean; item_name: string | null;
  started_at: string | null; started_by: string | null; completed_at: string | null; completed_by: string | null;
  created_by: string | null; created_at: string;
};
export type TaskEventKind = 'CREATED' | 'UPDATED' | 'STARTED' | 'COMPLETED' | 'REOPENED' | 'DELETED' | 'UNASSIGNED';
export type TaskEvent = { id: number; actor_id: string | null; kind: TaskEventKind; detail: Record<string, unknown>; created_at: string };
export type TaskFilters = { view: TaskView; period: TaskPeriod; status: TaskStatusFilter; assignee: string | null; query: string };
export const defaultTaskFilters: TaskFilters = { view: 'ALL', period: 'ALL', status: 'ALL', assignee: null, query: '' };
/** The list key of the last row: a missing date is 'infinity' and a missing time '24:00'. */
export type TaskCursor = { dueDate: string; dueTime: string; id: string };
export type TaskPage = { rows: TaskSummary[]; next: TaskCursor | null };
export type TaskItemLink = { id: string; name: string };
/** TSK-002 input as typed; dates are YYYY-MM-DD and times HH:MM in the household time zone. */
export type TaskDraft = {
  title: string; description: string; priority: TaskPriority; dueDate: string; dueTime: string;
  assignees: string[]; item: TaskItemLink | null; notify: boolean;
};
export type TaskFieldErrors = Partial<Record<'title' | 'description' | 'dueDate' | 'dueTime' | 'assignees', string>>;
export type TaskAction = 'START' | 'COMPLETE' | 'REOPEN';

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
});
export const draftOfTask = (task: Task): TaskDraft => ({
  title: task.title, description: task.description ?? '', priority: task.priority, dueDate: task.due_date ?? '',
  dueTime: task.due_time?.slice(0, 5) ?? '', assignees: [...task.assignees],
  item: task.item_id && task.item_name ? { id: task.item_id, name: task.item_name } : null, notify: task.notify,
});

/** TSK-002 exceptions: a title of 1~100 characters and at least one assignee are required. */
export function validateTaskDraft(draft: TaskDraft): TaskFieldErrors {
  const errors: TaskFieldErrors = {};
  const title = draft.title.trim();
  if (codePoints(title) < 1 || codePoints(title) > 100) errors.title = '할 일 이름은 1~100자로 입력해 주세요.';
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

const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
/** "오늘 09:30", "내일", "12월 24일 (목)" or "기한 없음". */
export function formatDue(dueDate: string | null, dueTime: string | null, today = householdToday()) {
  if (!dueDate) return '기한 없음';
  const time = dueTime ? ` ${dueTime.slice(0, 5)}` : '';
  if (dueDate === today) return `오늘${time}`;
  if (dueDate === addDays(today, 1)) return `내일${time}`;
  if (dueDate === addDays(today, -1)) return `어제${time}`;
  const date = new Date(`${dueDate}T00:00:00Z`);
  const year = dueDate.slice(0, 4) === today.slice(0, 4) ? '' : `${date.getUTCFullYear()}년 `;
  return `${year}${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일 (${weekdays[date.getUTCDay()]})${time}`;
}
/** OVERDUE is shown beside the status, never instead of it. */
export const statusText = (task: Pick<TaskSummary, 'status' | 'overdue'>) =>
  task.overdue ? `${taskStatusLabels[task.status]} · 기한 지남` : taskStatusLabels[task.status];

/** "나", "나 외 1명" or "구성원 1a2b3c4d 외 2명", naming me first when I am one of them. */
export function assigneeSummary(assignees: readonly string[], actorId: string | undefined) {
  if (!assignees.length) return '담당자 없음';
  const first = actorId && assignees.includes(actorId) ? actorId : assignees[0];
  const others = assignees.length - 1;
  return others ? `${memberLabel(first, actorId)} 외 ${others}명` : memberLabel(first, actorId);
}
/** TSK-001 row: due, status (with overdue), assignees and a high priority. */
export const taskRowDetail = (task: TaskSummary, actorId: string | undefined, today: string) => [
  formatDue(task.due_date, task.due_time, today), statusText(task),
  task.assignees.length ? `담당 ${assigneeSummary(task.assignees, actorId)}` : '담당자 없음',
  task.priority === 'HIGH' && '우선순위 높음',
].filter(Boolean).join(' · ');

export const taskEventLabels: Record<TaskEventKind, string> = {
  CREATED: '등록', UPDATED: '수정', STARTED: '시작', COMPLETED: '완료', REOPENED: '완료 취소', DELETED: '삭제', UNASSIGNED: '담당 해제',
};
const taskFieldLabels: Record<string, string> = {
  title: '이름', description: '설명', priority: '우선순위', notify: '알림', item: '관련 물건', due: '기한', assignees: '담당자',
};
/** TSK003_History line: what happened, by whom and when (household time). */
export function describeTaskEvent(event: TaskEvent, actorId: string | undefined) {
  let what = taskEventLabels[event.kind];
  const { fields, user_id: userId } = event.detail;
  if (event.kind === 'UPDATED' && Array.isArray(fields)) {
    what = fields.length ? `${what} (${fields.map((field) => taskFieldLabels[String(field)] ?? String(field)).join('·')})` : `${what} (바뀐 내용 없음)`;
  }
  if (event.kind === 'UNASSIGNED' && typeof userId === 'string') what = `${memberLabel(userId, actorId)} ${what} (가족 공간에서 나감)`;
  return `${what} · ${memberLabel(event.actor_id, actorId)} · ${householdMoment(event.created_at)}`;
}

export function taskErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'ASSIGNEE_REQUIRED') return '담당자를 1명 이상 선택해 주세요.';
  if (message === 'ASSIGNEE_NOT_MEMBER') return '선택한 담당자 중 지금 가족 구성원이 아닌 사람이 있어요. 담당자를 다시 골라 주세요.';
  if (message === 'ITEM_NOT_FOUND') return '연결한 물건이 삭제됐거나 접근할 수 없어요. 물건 연결을 해제하거나 다시 골라 주세요.';
  if (message === 'ALREADY_DONE') return '이미 완료된 할 일이에요. 최신 상태를 확인해 주세요.';
  if (message === 'ALREADY_STARTED') return '이미 시작된 할 일이에요. 최신 상태를 확인해 주세요.';
  if (message === 'NOT_DONE') return '완료되지 않은 할 일이라 완료를 취소할 수 없어요. 최신 상태를 확인해 주세요.';
  if (message === 'TASK_CHANGED' || code === 'PT409') return '다른 가족이 먼저 이 할 일을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.';
  if (code === 'PT404') return '할 일을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.';
  if (code === '42501') return '이 가족 공간의 할 일에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  if (code === '22023') return '입력값을 다시 확인해 주세요.';
  return '할 일 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
/** The stored copy is outdated or gone: reload before trying again. */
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

export async function getTask(householdId: string, occurrenceId: string): Promise<Task> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_task', { p_household_id: householdId, p_occurrence_id: occurrenceId });
  if (error) throw error;
  const [row] = (data ?? []) as Task[];
  if (!row) throw { code: 'PT404', message: 'NOT_FOUND' };
  return row;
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

export async function createTask(input: TaskValues, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('create_task', { p_request_id: requestId, p_household_id: input.householdId, ...fields(input) });
  if (error) throw error;
  return data as Receipt;
}

export async function updateTask(input: TaskValues & { occurrenceId: string; expectedVersion: number }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('update_task', {
    p_request_id: requestId, p_household_id: input.householdId, p_occurrence_id: input.occurrenceId,
    p_expected_version: input.expectedVersion, ...fields(input),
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

export async function deleteTask(input: { householdId: string; occurrenceId: string; expectedVersion: number }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('delete_task', {
    p_request_id: requestId, p_household_id: input.householdId, p_occurrence_id: input.occurrenceId, p_expected_version: input.expectedVersion,
  });
  if (error) throw error;
  return data as { household_id: string; occurrence_id: string; deleted: true };
}
