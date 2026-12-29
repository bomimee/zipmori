import { memberLabel } from '@/features/household/members';
import { supabase } from '@/lib/supabase';
import { addDays, formatDay, householdMoment, isCalendarDate } from '@/shared/dates';
import type { Page } from '@/shared/data';
import { commonErrorMessage, errorCode } from '@/shared/errors';

// S15-B (FAM-003): what the family did to tasks, items, replacements and renewals, newest first.
export const activityKinds = ['TASK', 'ITEM', 'CONSUMABLE', 'DEADLINE'] as const;
export type ActivityKind = (typeof activityKinds)[number];
export type ActivityType = 'ALL' | ActivityKind;
export const activityKindLabels: Record<ActivityKind, string> = { TASK: '집안일', ITEM: '물건', CONSUMABLE: '교체', DEADLINE: '갱신' };
export const activityTypeChoices: readonly { value: ActivityType; label: string }[] = [
  { value: 'ALL', label: '전체' }, ...activityKinds.map((value) => ({ value, label: activityKindLabels[value] })),
];
export const activityPageSize = 20;
/** FAM003_DateFrom defaults to 30 days before today. */
export const activityDefaultDays = 30;

/** FAM003_ActivityList row. `target_id` opens TSK-003 (an occurrence), ITM-003, CNS-003 or EXP-003. */
export type Activity = {
  kind: ActivityKind; action: string; actor_id: string | null; occurred_at: string; target_id: string; title: string;
  item_name: string | null; detail: Record<string, string | null> | null; source_deleted: boolean; cursor_key: string;
  /** Every activity the filters match. */
  total_count: number;
};
export type ActivityFilters = { type: ActivityType; member: string | null; from: string; to: string };
export type ActivityCursor = { at: string; key: string };

export const defaultActivityFilters = (today: string): ActivityFilters =>
  ({ type: 'ALL', member: null, from: addDays(today, -activityDefaultDays), to: today });

/** FAM003_DateFrom/DateTo: real dates, the end not before the start. */
export function validateActivityRange(from: string, to: string) {
  const errors: { from?: string; to?: string } = {};
  if (!isCalendarDate(from.trim())) errors.from = '시작 날짜를 2026-03-01처럼 입력해 주세요.';
  if (!isCalendarDate(to.trim())) errors.to = '종료 날짜를 2026-03-31처럼 입력해 주세요.';
  if (!errors.from && !errors.to && to.trim() < from.trim()) errors.to = '종료 날짜는 시작 날짜와 같거나 뒤여야 해요.';
  return errors;
}

const actionLabels: Record<ActivityKind, Record<string, string>> = {
  TASK: {
    // S24-F: the list does not say what a chore was before, so REOPENED fits one that was done and one passed over.
    CREATED: '집안일 등록', UPDATED: '집안일 수정', STARTED: '집안일 시작', COMPLETED: '집안일 완료', SKIPPED: '집안일 넘기기', REOPENED: '다시 할 것으로',
    DELETED: '집안일 삭제', UNASSIGNED: '담당 해제', STEP_ADDED: '단계 추가', STEP_UPDATED: '단계 수정', STEP_COMPLETED: '단계 완료',
    STEP_REOPENED: '단계 완료 취소', STEP_DELETED: '단계 삭제', STEPS_REORDERED: '단계 순서 변경', REPEAT_SET: '반복 설정',
    REPEAT_STOPPED: '반복 중지',
  },
  ITEM: { CREATED: '물건 등록', UPDATED: '물건 수정', MOVED: '위치 이동', VERIFIED: '위치 확인', DELETED: '물건 삭제' },
  CONSUMABLE: { REPLACED: '소모품 교체' },
  DEADLINE: { RENEWED: '만료일 갱신' },
};
export const activityActionLabel = (row: Pick<Activity, 'kind' | 'action'>) => actionLabels[row.kind][row.action] ?? '기록';

/** Under the title: who, what, the change itself, when, and whether the source is gone. */
export function activityDetail(row: Activity, actorId: string | undefined, today: string, names?: ReadonlyMap<string, string>) {
  const detail = row.detail ?? {};
  const change = row.kind === 'ITEM' && row.action === 'MOVED' ? `${detail.from ?? '알 수 없는 장소'} → ${detail.to ?? '알 수 없는 장소'}`
    : row.kind === 'CONSUMABLE' ? [row.item_name && `물건 ${row.item_name}`, detail.next_replace_on && `다음 교체 ${formatDay(detail.next_replace_on, today)}`]
      .filter(Boolean).join(' · ')
      : row.kind === 'DEADLINE' && detail.expires_on ? `새 만료일 ${formatDay(detail.expires_on, today)}` : null;
  return [memberLabel(row.actor_id, actorId, names), activityActionLabel(row), change, householdMoment(row.occurred_at),
    row.source_deleted && '삭제된 항목'].filter(Boolean).join(' · ');
}

const detailRoots: Record<ActivityKind, string> = { TASK: '/tasks', ITEM: '/items', CONSUMABLE: '/consumables', DEADLINE: '/deadlines' };
/** FAM003_EVT_Select: the source's detail; a deleted source has none. */
export const activityPath = (row: Pick<Activity, 'kind' | 'target_id' | 'source_deleted'>) =>
  (row.source_deleted ? null : `${detailRoots[row.kind]}/${row.target_id}`);

export function activityErrorMessage(error: unknown) {
  if (errorCode(error) === '22023') return '조건을 확인해 주세요.';
  return commonErrorMessage(error) ?? '가족 활동을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
}

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/** FAM003_BTN_Filter / LoadMore: one page after `after` (the last row's time and key, passed back unchanged). */
export async function listFamilyActivity({ householdId, filters, after = null }: {
  householdId: string; filters: ActivityFilters; after?: ActivityCursor | null;
}): Promise<Page<Activity, ActivityCursor>> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_family_activity', {
    p_household_id: householdId, p_type: filters.type, p_member_id: filters.member, p_from: filters.from, p_to: filters.to,
    p_before_at: after?.at ?? null, p_before_key: after?.key ?? null, p_limit: activityPageSize,
  });
  if (error) throw error;
  const rows = (data ?? []) as Activity[];
  const last = rows.at(-1);
  return { rows, next: rows.length === activityPageSize && last ? { at: last.occurred_at, key: last.cursor_key } : null };
}
