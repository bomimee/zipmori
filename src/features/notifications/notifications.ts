import { memberLabel } from '@/features/household/members';
import { changeTaskStatus } from '@/features/tasks/tasks';
import { getConsumable, replaceConsumable } from '@/features/consumables/consumables';
import type { DeadlineCategory } from '@/features/deadlines/deadlines';
import { weekRange } from '@/features/news/news';
import { supabase } from '@/lib/supabase';
import type { Page } from '@/shared/data';
import { addDays, formatDay, householdMoment, householdToday, isClockTime } from '@/shared/dates';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';

export const notificationKinds = ['TASK', 'CONSUMABLE', 'DEADLINE', 'FAMILY', 'THANKS', 'NEWS', 'FRIDGE'] as const;
export type NotificationKind = (typeof notificationKinds)[number];
export type NotificationFilter = 'ALL' | NotificationKind;
export type ReadFilter = 'ALL' | 'UNREAD';
/** S24-F: SKIPPED is a chore that was passed over; only a chore is. */
export type SourceState = 'OPEN' | 'DONE' | 'SKIPPED' | 'DELETED';
export const notificationKindLabels: Record<NotificationKind, string> = {
  TASK: '집안일', CONSUMABLE: '교체', DEADLINE: '만료·생일', FAMILY: '가족 활동', THANKS: '고마워요', NEWS: '가족 소식',
  FRIDGE: '냉장고',
};
export const notificationFilterChoices: readonly { value: NotificationFilter; label: string }[] = [
  { value: 'ALL', label: '전체' }, ...notificationKinds.map((kind) => ({ value: kind, label: notificationKindLabels[kind] })),
];
export const readFilterChoices: readonly { value: ReadFilter; label: string }[] = [{ value: 'ALL', label: '전체' }, { value: 'UNREAD', label: '안 읽음' }];
export const notificationPageSize = 20;

/**
 * One COM-004 row: the source is read as it is now, so a title is null once it is deleted or no longer readable.
 * S23-D: a THANKS row is about a finished task (`subject_id`, `title`) and names who thanked in `actor_id`; it has
 * no due day, and its `source_state` is null unless the task is deleted.
 * S23-F: a DEADLINE row carries its deadline's `category` where the title is readable (absent from an older server),
 * so the reminder of a birthday is worded as one.
 * S23-J-B: a NEWS row is the household's week, told on its Sunday evening: `due_on` is the week's Monday, and it has
 * no subject, title, state or actor.
 * S24-B-B: a FRIDGE row is about a use-by date (`due_on`), not one food, so it has no subject. Its title is what the
 * fridge has with that date now ("우유 외 1개"); with nothing left the title is null and its `source_state` DONE.
 */
export type InboxNotification = {
  id: number; kind: NotificationKind; subject_id: string | null; due_on: string | null; days_before: number | null;
  shown_at: string; read_at: string | null; snoozed: boolean; title: string | null; source_state: SourceState | null;
  due_time: string | null; activity_kind: string | null; actor_id: string | null; category?: DeadlineCategory | null;
};
export type InboxFilters = { kind: NotificationFilter; read: ReadFilter };
export type InboxCursor = { at: string; id: number };

/** The kinds that remind of something due. */
type DueKind = Exclude<NotificationKind, 'FAMILY' | 'THANKS' | 'NEWS' | 'FRIDGE'>;
const deletedTitles: Record<DueKind, string> = { TASK: '삭제된 집안일', CONSUMABLE: '삭제된 소모품', DEADLINE: '삭제된 만료일' };
const doneLabels: Record<DueKind, string> = { TASK: '완료됨', CONSUMABLE: '교체됨', DEADLINE: '갱신됨' };
const isBirthday = (row: Pick<InboxNotification, 'kind' | 'category'>) => row.kind === 'DEADLINE' && row.category === 'BIRTHDAY';

/** The row's first line: the source's current title, or what happened in the family. */
export function notificationTitle(row: InboxNotification, actorId: string | undefined, names?: ReadonlyMap<string, string>) {
  if (row.kind === 'FAMILY') {
    return row.activity_kind === 'ADMIN_TRANSFERRED' ? '가족 관리자가 바뀌었어요'
      : `${memberLabel(row.actor_id, actorId, names)}님이 가족에 참여했어요`;
  }
  if (row.kind === 'THANKS') return `${memberLabel(row.actor_id, actorId, names)}님이 고마워요를 보냈어요`;
  if (row.kind === 'NEWS') return '한 주 동안 가족이 함께 한 일을 모아 봤어요';
  if (row.kind === 'FRIDGE') return row.title ?? '이 날짜의 음식이 이제 없어요';
  return row.source_state === 'DELETED' || !row.title ? (isBirthday(row) ? '삭제된 생일' : deletedTitles[row.kind]) : row.title;
}

/** When it is due, in the words of each kind, e.g. "집안일 · 오늘 18:30까지"; the news names its week. */
function dueWords(row: InboxNotification, today: string) {
  if (row.kind === 'NEWS' && row.due_on) return `${notificationKindLabels.NEWS} · ${weekRange({ from: row.due_on, to: addDays(row.due_on, 6) })}`;
  if (row.kind === 'FAMILY' || row.kind === 'THANKS' || !row.due_on) return notificationKindLabels[row.kind];
  const day = formatDay(row.due_on, today);
  // S24-J-A: the date can be a printed one or a recommended one, and what shares it shares the notice.
  if (row.kind === 'FRIDGE') return `냉장고 · ${day}까지`;
  if (row.kind === 'TASK') return `집안일 · ${day}${row.due_time ? ` ${row.due_time.slice(0, 5)}` : ''}까지`;
  return row.kind === 'CONSUMABLE' ? `교체일 ${day}` : isBirthday(row) ? `생일 ${day}` : `만료일 ${day}`;
}

/**
 * The row's second line: kind and due day, the source's state now (TC-019), read state and when it arrived. A thanks
 * names the task it is for there, since its first line says who sent it.
 */
export function notificationDetail(row: InboxNotification, today = householdToday()) {
  const state = row.kind === 'FAMILY' || row.kind === 'NEWS' || row.kind === 'FRIDGE' ? null
    : row.kind === 'THANKS' ? (row.source_state === 'DELETED' || !row.title ? deletedTitles.TASK : row.title)
      // A birthday that has moved on to its next year is one that has passed, not one that was renewed.
      : row.source_state === 'DONE' ? (isBirthday(row) ? '지난 생일' : doneLabels[row.kind])
        : row.source_state === 'SKIPPED' ? '넘어감' : row.source_state === 'DELETED' ? '삭제되어 열 수 없음' : null;
  return [dueWords(row, today), state, row.snoozed && '미룬 알림', row.read_at ? '읽음' : '안 읽음', householdMoment(row.shown_at)]
    .filter(Boolean).join(' · ');
}

const detailRoots: Record<Exclude<NotificationKind, 'FAMILY' | 'NEWS' | 'FRIDGE'>, string> = {
  TASK: '/tasks', CONSUMABLE: '/consumables', DEADLINE: '/deadlines', THANKS: '/tasks',
};
/**
 * COM004_EVT_Open: the source's detail (family activity opens FAM-003, a thanks its task, the news the household's
 * weeks, a use-by date the fridge); none once the source is gone.
 */
export function notificationPath(row: Pick<InboxNotification, 'kind' | 'subject_id' | 'source_state' | 'category'>) {
  if (row.kind === 'FAMILY') return '/activity';
  if (row.kind === 'NEWS') return '/news';
  if (row.kind === 'FRIDGE') return '/fridge';
  if (row.source_state === 'DELETED' || !row.subject_id) return null;
  // A push carries no category, so the screen it opens names itself once the deadline is read.
  return `${detailRoots[row.kind]}/${row.subject_id}${isBirthday(row) ? '?category=BIRTHDAY' : ''}`;
}

/** COM004_BTN_Complete: an open task or replacement; a deadline needs its new date, so it opens instead. */
export const canComplete = (row: Pick<InboxNotification, 'kind' | 'source_state'>) =>
  row.source_state === 'OPEN' && (row.kind === 'TASK' || row.kind === 'CONSUMABLE');
/** The kinds with nothing to come back to later: what happened, and a use-by date that would be another day's by then. */
const notSnoozed: readonly NotificationKind[] = ['FAMILY', 'THANKS', 'NEWS', 'FRIDGE'];
/** COM004_BTN_Snooze: anything still open (D-12). */
export const canSnooze = (row: Pick<InboxNotification, 'kind' | 'source_state'>) =>
  !notSnoozed.includes(row.kind) && row.source_state === 'OPEN';

export function notificationErrorMessage(error: unknown) {
  const code = errorCode(error);
  const message = errorText(error);
  if (['ALREADY_DONE', 'ALREADY_REPLACED', 'ROUND_CHANGED', 'SOURCE_CHANGED'].includes(message) || code === 'PT409') {
    return '이미 처리된 항목이에요. 최신 상태로 새로 고쳤어요.';
  }
  if (message === 'STEPS_REMAINING') return '아직 끝나지 않은 단계가 있어요. 상세에서 단계를 확인해 주세요.';
  if (code === 'PT404') return '이 항목을 찾을 수 없어요. 목록을 새로 고쳤어요.';
  if (message === 'NOT_SNOOZABLE') return '이 알림은 미룰 수 없어요.';
  if (code === '42501' || message === 'FORBIDDEN') return '이 항목을 처리할 권한이 없어요.';
  if (code === '22023') return '조건을 확인해 주세요.';
  return commonErrorMessage(error) ?? '알림을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/** COM004_NotificationList: one page after `after` (the last row's time and id). */
export async function listNotifications({ householdId, filters, after = null }: {
  householdId: string; filters: InboxFilters; after?: InboxCursor | null;
}): Promise<Page<InboxNotification, InboxCursor>> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_notifications', {
    p_household_id: householdId, p_kind: filters.kind, p_unread_only: filters.read === 'UNREAD',
    p_before_at: after?.at ?? null, p_before_id: after?.id ?? null, p_limit: notificationPageSize,
  });
  if (error) throw error;
  const rows = (data ?? []) as InboxNotification[];
  const last = rows.at(-1);
  return { rows, next: rows.length === notificationPageSize && last ? { at: last.shown_at, id: last.id } : null };
}

/** COM004_UnreadCount for the household. */
export async function countUnreadNotifications(householdId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('count_unread_notifications', { p_household_id: householdId });
  if (error) throw error;
  return Number(data ?? 0);
}

/** COM004_EVT_Open (one id) or BTN_ReadAll (`ids` null): returns how many became read. */
export async function markNotificationsRead(householdId: string, ids: number[] | null) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('mark_notifications_read', { p_household_id: householdId, p_ids: ids });
  if (error) throw error;
  return Number(data ?? 0);
}

/** COM004_BTN_Snooze: back unread a day later (D-12), for this person only. */
export async function snoozeNotification(notificationId: number) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('snooze_notification', { p_notification_id: notificationId, p_until: null });
  if (error) throw error;
  return ((data ?? []) as { notification_id: number; snoozed_until: string }[])[0];
}

/**
 * COM004_BTN_Complete: the source's own command, checked by the server against its state now, then the
 * notification is read. Completing and reading are two events (COM-004 rule).
 */
export async function completeFromNotification(householdId: string, row: InboxNotification, requestId: string, today = householdToday()) {
  if (!canComplete(row) || !row.subject_id) throw Object.assign(new Error('NOT_COMPLETABLE'), { code: '22023' });
  if (row.kind === 'TASK') {
    await changeTaskStatus({ householdId, occurrenceId: row.subject_id, action: 'COMPLETE' }, requestId);
  } else {
    const current = await getConsumable(householdId, row.subject_id);
    // The replacement this notification asked for was already recorded elsewhere.
    if (current.next_replace_on !== row.due_on) throw Object.assign(new Error('ROUND_CHANGED'), { code: 'PT409' });
    await replaceConsumable({ householdId, consumableId: row.subject_id, expectedRound: current.round, replacedOn: today }, requestId);
  }
  await markNotificationsRead(householdId, [row.id]);
}

// SET-002
export type NotificationSettings = {
  push_enabled: boolean; task_enabled: boolean; consumable_enabled: boolean; deadline_enabled: boolean;
  family_activity_enabled: boolean; quiet_enabled: boolean; quiet_start: string; quiet_end: string; version: number;
  /** S23-J-B: the week's family news on Sunday evening; absent from a server without the switch. */
  news_enabled?: boolean;
};
export type SettingsValues = Omit<NotificationSettings, 'version'>;
export const defaultNotificationSettings: SettingsValues = {
  push_enabled: true, task_enabled: true, consumable_enabled: true, deadline_enabled: true, family_activity_enabled: false,
  quiet_enabled: false, quiet_start: '22:00', quiet_end: '08:00',
};
/** SET002_BTN_Reset: the first values, the news switch on where the server has it. */
export const resetSettings = (saved: NotificationSettings): SettingsValues =>
  (saved.news_enabled === undefined ? defaultNotificationSettings : { ...defaultNotificationSettings, news_enabled: true });
type TypeKey = 'task_enabled' | 'consumable_enabled' | 'deadline_enabled' | 'family_activity_enabled' | 'news_enabled';
/** Each kind's switch, shown where the server has it. */
export const typeToggles: readonly { key: TypeKey; label: string; detail: string }[] = [
  { key: 'task_enabled', label: '집안일 알림', detail: '기한이 다가온 내 집안일' },
  { key: 'consumable_enabled', label: '교체 알림', detail: '교체일이 다가온 소모품' },
  { key: 'deadline_enabled', label: '만료·생일·소비기한 알림', detail: '만료일, 가족 생일, 냉장고 소비기한' },
  { key: 'family_activity_enabled', label: '가족 활동', detail: '구성원 참여와 관리자 변경' },
  { key: 'news_enabled', label: '주간 가족 소식', detail: '일요일 저녁 7시, 한 주 동안 가족이 함께 한 일' },
];

const clock = (value: string) => value.slice(0, 5);
const normalize = (row: NotificationSettings): NotificationSettings => ({ ...row, quiet_start: clock(row.quiet_start), quiet_end: clock(row.quiet_end) });

/** SET002_BTN_SaveQuiet: HH:MM, different start and end; crossing midnight is allowed. */
export function validateQuietWindow(start: string, end: string) {
  const errors: { start?: string; end?: string } = {};
  if (!isClockTime(start)) errors.start = '시작 시각을 00:00~23:59 형식으로 입력해 주세요.';
  if (!isClockTime(end)) errors.end = '종료 시각을 00:00~23:59 형식으로 입력해 주세요.';
  if (!errors.start && !errors.end && start === end) errors.end = '시작과 종료 시각이 같을 수 없어요.';
  return errors;
}

/** "22:00 ~ 다음 날 08:00" or "13:00 ~ 15:30". */
export const quietWindowLabel = (start: string, end: string) => `${start} ~ ${end <= start ? '다음 날 ' : ''}${end}`;

export function settingsErrorMessage(error: unknown) {
  const code = errorCode(error);
  if (code === 'PT409') return '다른 기기에서 설정이 바뀌어 최신 설정을 다시 불러왔어요. 다시 확인해 주세요.';
  if (errorText(error) === 'QUIET_WINDOW') return '방해금지 시작과 종료 시각을 확인해 주세요.';
  return commonErrorMessage(error) ?? '알림 설정을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.';
}

export async function getNotificationSettings(): Promise<NotificationSettings> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_notification_settings');
  if (error) throw error;
  return normalize(((data ?? []) as NotificationSettings[])[0]);
}

/**
 * SET002_EVT_TogglePush / ToggleType / BTN_SaveQuiet / BTN_Reset: every value at once, against the version read. The
 * news switch goes only to a server that gave it: one without it knows the nine values alone.
 */
export async function saveNotificationSettings(expectedVersion: number, values: SettingsValues): Promise<NotificationSettings> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('save_notification_settings', {
    p_expected_version: expectedVersion, p_push_enabled: values.push_enabled, p_task_enabled: values.task_enabled,
    p_consumable_enabled: values.consumable_enabled, p_deadline_enabled: values.deadline_enabled,
    p_family_activity_enabled: values.family_activity_enabled, p_quiet_enabled: values.quiet_enabled,
    p_quiet_start: values.quiet_start, p_quiet_end: values.quiet_end,
    ...(values.news_enabled === undefined ? {} : { p_news_enabled: values.news_enabled }),
  });
  if (error) throw error;
  return normalize(((data ?? []) as NotificationSettings[])[0]);
}
