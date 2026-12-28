import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { addHeartNotice } from '@/features/stickers/heartNotice';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { householdToday } from '@/shared/dates';
import { Body, Button, Card, ChoiceGroup, EmptyState, Feedback, Field, ListRow, StatusMessage } from '@/shared/ui/components';
import {
  changeTaskStatus, defaultTaskFilters, isStaleTaskError, taskErrorMessage, taskPeriodLabels, taskPeriods, taskRowDetail,
  taskStatusFilterLabels, taskStatusFilters, taskViewLabels, taskViews, type TaskFilters, type TaskSummary,
} from './tasks';
import { QuickTask } from './QuickTask';
import { TaskRowLeading } from './TaskPicture';
import { requestFor, useTaskList } from './useTasks';

type Props = {
  householdId: string; refreshSignal?: number; onOpen: (task: TaskSummary) => void; onAdd: () => void;
  /** TSK001_BTN_Repeat: TSK-002 with `저장 후 반복 설정` chosen, then TSK-005. */
  onAddRepeating: () => void;
  /** S23-C: common chores to pick and register in one go. */
  onOpenStarter: () => void;
};

const viewChoices = taskViews.map((value) => ({ value, label: taskViewLabels[value] }));
const periodChoices = taskPeriods.map((value) => ({ value, label: taskPeriodLabels[value] }));
const statusChoices = taskStatusFilters.map((value) => ({ value, label: taskStatusFilterLabels[value] }));
// S22-E: an empty list is a picture and one short sentence.
const emptyTexts = {
  MY: { emoji: '🎉', text: '내가 맡은 할 일이 없어요.' },
  SHARED: { emoji: '🤝', text: '함께 맡은 할 일이 없어요.' },
  ALL: { emoji: '✏️', text: '아직 할 일이 없어요. 할 일을 추가해 보세요.' },
} as const;

/** TSK-001: my, shared or all tasks by period, status, assignee and keyword, in due order. */
export function TaskList({ householdId, refreshSignal = 0, onOpen, onAdd, onAddRepeating, onOpenStarter }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const [filters, setFilters] = useState<TaskFilters>(defaultTaskFilters);
  const [searchInput, setSearchInput] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [reload, setReload] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const list = useTaskList({ householdId, filters, signal: refreshSignal + reload });
  const members = useHouseholdMembers(householdId, refreshSignal);
  const today = householdToday();
  const change = (next: Partial<TaskFilters>) => {
    setFilters((current) => ({ ...current, ...next }));
    setMessage('');
    setError('');
  };
  const search = () => change({ query: searchInput.trim().slice(0, 100) });
  const narrowed = filters.period !== 'ALL' || filters.status !== 'ALL' || !!filters.assignee || !!filters.query;
  const assigneeChoices = [
    { value: 'ALL', label: '모든 담당자' },
    ...orderMembers(members.members, me).map((member) => ({ value: member.user_id, label: memberLabel(member.user_id, me, names) })),
  ];

  // TSK001_BTN_Complete: only for tasks without steps; steps are finished on TSK-004 first (P-03).
  const complete = (task: TaskSummary) => run(async () => {
    setMessage('');
    setError('');
    const input = { householdId, occurrenceId: task.occurrence_id, action: 'COMPLETE' as const };
    try {
      await changeTaskStatus(input, requestFor(pending, input));
      pending.current = null;
      const done = `'${task.title}'을(를) 완료했어요.`;
      setMessage(done);
      addHeartNotice(householdId, done, 'TASK', setMessage);
      setReload((value) => value + 1);
    } catch (nextError) {
      setError(taskErrorMessage(nextError));
      if (isStaleTaskError(nextError)) setReload((value) => value + 1);
    }
  });

  const summary = [
    taskViewLabels[filters.view],
    filters.period !== 'ALL' && taskPeriodLabels[filters.period],
    filters.status !== 'ALL' && taskStatusFilterLabels[filters.status],
    filters.assignee && `담당 ${memberLabel(filters.assignee, me, names)}`,
    filters.query && `'${filters.query}' 검색`,
    `할 일 ${list.total}개`,
  ].filter(Boolean).join(' · ');

  return <>
    {me && <QuickTask householdId={householdId} me={me} onAdded={() => setReload((value) => value + 1)} />}
    <Button label="할 일 추가" onPress={onAdd} />
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1 }}><Button variant="outline" label="반복 할 일 추가" onPress={onAddRepeating} /></View>
      <View style={{ flex: 1 }}><Button variant="outline" label="🧺 생활 묶음" accessibilityLabel="생활 묶음: 자주 하는 일 고르기" onPress={onOpenStarter} /></View>
    </View>
    <ChoiceGroup label="목록 구분" options={viewChoices} value={filters.view} onChange={(view) => change({ view })} />
    <Field label="할 일 검색" value={searchInput} onChangeText={setSearchInput} maxLength={100} returnKeyType="search" onSubmitEditing={search} />
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1 }}><Button variant="outline" label="검색" onPress={search} /></View>
      <View style={{ flex: 1 }}><Button variant="outline" label={showFilters ? '필터 닫기' : '필터'} onPress={() => setShowFilters((value) => !value)} /></View>
    </View>
    {showFilters && <Card>
      <ChoiceGroup label="기간" options={periodChoices} value={filters.period} onChange={(period) => change({ period })} />
      <Body>오늘·7일 안에는 지난 할 일도 보여요.</Body>
      <ChoiceGroup label="상태" options={statusChoices} value={filters.status} onChange={(status) => change({ status })} />
      {members.status === 'ready' && <ChoiceGroup label="담당자" options={assigneeChoices} value={filters.assignee ?? 'ALL'}
        onChange={(value) => change({ assignee: value === 'ALL' ? null : value })} />}
      {members.status === 'loading' && <Body>가족 목록을 불러오고 있어요.</Body>}
      {members.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{members.error}</Text>
        <Button variant="outline" label="가족 목록 다시 불러오기" onPress={members.retry} />
      </>}
    </Card>}
    {narrowed && <Button variant="outline" label="검색·필터 초기화" onPress={() => {
      change({ ...defaultTaskFilters, view: filters.view });
      setSearchInput('');
    }} />}
    {!!message && <StatusMessage>{message}</StatusMessage>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {list.status === 'ready' && <Body>{summary}</Body>}
    {list.status === 'loading' && <Feedback state="loading" />}
    {list.status === 'error' && <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.error}</Text>
      <Button label="다시 시도" onPress={list.retry} />
    </Card>}
    {list.status === 'ready' && list.rows.length === 0 && <Card>
      {narrowed ? <EmptyState emoji="🔎">조건에 맞는 할 일이 없어요.</EmptyState>
        : <EmptyState emoji={emptyTexts[filters.view].emoji}>{emptyTexts[filters.view].text}</EmptyState>}
    </Card>}
    {list.rows.map((task) => <View key={task.occurrence_id} style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1 }}><ListRow title={task.title} detail={taskRowDetail(task, me, today, names)} onPress={() => onOpen(task)}
        leading={<TaskRowLeading picture={task.picture} assignees={task.assignees} me={me} />} /></View>
      {task.status !== 'DONE' && task.step_count === 0 && <View style={{ width: 84, justifyContent: 'center' }}>
        <Button variant="outline" label="완료" accessibilityLabel={`${task.title} 바로 완료`} disabled={busy} onPress={() => void complete(task)} />
      </View>}
    </View>)}
    {list.hasMore && <Button variant="outline" label={list.loadingMore ? '불러오는 중…' : '더 보기'} disabled={list.loadingMore} onPress={list.loadMore} />}
    {!!list.moreError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.moreError}</Text>}
  </>;
}
