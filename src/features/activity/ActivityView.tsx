import { useState } from 'react';
import { Text } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { usePagedList } from '@/shared/data';
import { formatDay, householdToday } from '@/shared/dates';
import { Body, Button, Card, ChoiceGroup, EmptyState, Heading, ListRow } from '@/shared/ui/components';
import { DateField, pastDays } from '@/shared/ui/DateField';
import {
  activityDetail, activityErrorMessage, activityPath, activityTypeChoices, defaultActivityFilters,
  listFamilyActivity, validateActivityRange, type Activity, type ActivityCursor, type ActivityFilters,
} from './activity';

type Props = {
  householdId: string;
  refreshSignal?: number;
  /** FAM003_EVT_Select: the source's detail, when it still exists. */
  onOpen: (row: Activity, path: string) => void;
  /** FAM001_EVT_SelectMember: start filtered to this member's activity. */
  member?: string | null;
};
type Params = { householdId: string; filters: ActivityFilters };
const fetchActivity = (params: Params, after: ActivityCursor | null) => listFamilyActivity({ ...params, after });
const everyone = 'ALL';

/** FAM-003: the family's recent activity, filtered by kind, member and dates, a page at a time. */
export function ActivityView({ householdId, refreshSignal = 0, onOpen, member = null }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const today = householdToday();
  const [applied, setApplied] = useState<ActivityFilters>(() => ({ ...defaultActivityFilters(today), member }));
  const [draft, setDraft] = useState<ActivityFilters>(applied);
  const [errors, setErrors] = useState<{ from?: string; to?: string }>({});
  const members = useHouseholdMembers(householdId);
  const list = usePagedList(fetchActivity, { householdId, filters: applied }, activityErrorMessage, refreshSignal);
  const total = list.rows[0]?.total_count ?? 0;
  const memberChoices = [
    { value: everyone, label: '전체' },
    ...orderMembers(members.members, me).map((member) => ({ value: member.user_id, label: memberLabel(member.user_id, me, names) })),
  ];

  const apply = (next: ActivityFilters) => {
    const trimmed = { ...next, from: next.from.trim(), to: next.to.trim() };
    const found = validateActivityRange(trimmed.from, trimmed.to);
    setErrors(found);
    if (found.from || found.to) return;
    setDraft(trimmed);
    setApplied(trimmed);
  };
  const reset = () => apply(defaultActivityFilters(today));

  return <>
    <Card>
      <ChoiceGroup label="유형" options={activityTypeChoices} value={draft.type} onChange={(type) => setDraft((current) => ({ ...current, type }))} />
      {members.status === 'ready' && <ChoiceGroup label="구성원" options={memberChoices} value={draft.member ?? everyone}
        onChange={(value) => setDraft((current) => ({ ...current, member: value === everyone ? null : value }))} />}
      <DateField label="시작 날짜 (예: 2026-03-01)" value={draft.from} error={errors.from} presets={pastDays(today)} today={today} max={today}
        onChangeText={(from) => setDraft((current) => ({ ...current, from }))} />
      <DateField label="종료 날짜 (예: 2026-03-31)" value={draft.to} error={errors.to} presets={pastDays(today).slice(0, 2)} today={today} max={today}
        onChangeText={(to) => setDraft((current) => ({ ...current, to }))} />
      <Button label="조건 적용" onPress={() => apply(draft)} />
      <Button variant="outline" label="초기화" onPress={reset} />
    </Card>
    <Card>
      <Heading>가족 활동</Heading>
      {list.status === 'ready' && <Body>{`${formatDay(applied.from, today)} ~ ${formatDay(applied.to, today)} · 활동 ${total}건`}</Body>}
      {list.status === 'loading' && <Body>가족 활동을 불러오고 있어요.</Body>}
      {list.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.error}</Text>
        <Button label="다시 시도" onPress={list.retry} />
      </>}
      {list.status === 'ready' && !list.rows.length && <EmptyState emoji="🔎">이 조건에 맞는 활동이 없어요.</EmptyState>}
      {list.rows.map((row) => {
        const path = activityPath(row);
        return <ListRow key={row.cursor_key} title={row.title} detail={activityDetail(row, me, today, names)}
          disabled={!path} onPress={() => { if (path) onOpen(row, path); }} />;
      })}
      {list.rows.some((row) => row.source_deleted) && <Body>삭제된 항목의 기록은 남지만 열 수 없어요.</Body>}
      {!!list.moreError && <Text accessibilityRole="alert">{list.moreError}</Text>}
      {list.hasMore && <Button variant="outline" label={list.loadingMore ? '불러오는 중…' : '더 보기'} disabled={list.loadingMore} onPress={list.loadMore} />}
    </Card>
  </>;
}
