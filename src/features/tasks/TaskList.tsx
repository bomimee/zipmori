import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button as ReusableButton } from '@/components/ui/button';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { addHeartNotice } from '@/features/stickers/heartNotice';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { householdToday } from '@/shared/dates';
import { Body, Button, Card, ChoiceGroup, EmptyState, Feedback, Field, Heading, ListRow } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import {
  changeTaskStatus, defaultTaskFilters, groupOpenTasks, isStaleTaskError, openTaskGroupLabels, taskActionErrorMessage, taskPeriodLabels,
  taskPeriods, taskRowDetail, taskStatusFilterLabels, taskStatusFilters, taskViewLabels, taskViews, type TaskFilters, type TaskSummary,
} from './tasks';
import { QuickTask } from './QuickTask';
import { AnsweredTask } from './AnsweredTask';
import { TaskRowLeading } from './TaskPicture';
import { requestFor, useOpenTasks } from './useTasks';

type Props = {
  householdId: string; refreshSignal?: number; onOpen: (task: TaskSummary) => void; onAdd: () => void;
  /** S23-C: common chores to pick and register in one go. */
  onOpenStarter: () => void;
};

const viewChoices = taskViews.map((value) => ({ value, label: taskViewLabels[value] }));
const periodChoices = taskPeriods.map((value) => ({ value, label: taskPeriodLabels[value] }));
const statusChoices = taskStatusFilters.map((value) => ({ value, label: taskStatusFilterLabels[value] }));
// S22-E: an empty list is a picture and one short sentence.
const emptyTexts = {
  MY: { emoji: '🎉', text: '내가 맡은 집안일이 없어요.' },
  SHARED: { emoji: '🤝', text: '함께 맡은 집안일이 없어요.' },
  ALL: { emoji: '✏️', text: '지금 할 집안일이 없어요. 하나 추가해 보세요.' },
} as const;
/** What was just answered for, shown in the chore's place until the list is read again; `version` is the chore's after it. */
type Answer = { action: 'COMPLETE' | 'SKIP'; text: string; version: number };

/**
 * TSK-001 '할 것' (S24-F): my, shared or all tasks still to do, by period, state, assignee and keyword, in due order
 * under 지난 일, 오늘, 앞으로 and 기한 없음. A task without steps is answered for in its row: 했어요, and for one behind
 * its day also 이번엔 넘어가기. The answer shows there, with the way back.
 */
export function TaskList({ householdId, refreshSignal = 0, onOpen, onAdd, onOpenStarter }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const [filters, setFilters] = useState<TaskFilters>(defaultTaskFilters);
  const [searchInput, setSearchInput] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [reload, setReload] = useState(0);
  const [answers, setAnswers] = useState<Readonly<Record<string, Answer>>>({});
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const list = useOpenTasks({ householdId, filters, signal: refreshSignal + reload });
  const members = useHouseholdMembers(householdId, refreshSignal);
  const today = householdToday();
  const change = (next: Partial<TaskFilters>) => {
    setFilters((current) => ({ ...current, ...next }));
    setProblem(null);
    setError('');
  };
  const search = () => change({ query: searchInput.trim().slice(0, 100) });
  const narrowed = filters.period !== 'ALL' || filters.status !== 'ALL' || !!filters.assignee || !!filters.query;
  const assigneeChoices = [
    { value: 'ALL', label: '모든 담당자' },
    ...orderMembers(members.members, me).map((member) => ({ value: member.user_id, label: memberLabel(member.user_id, me, names) })),
  ];
  // An answer is about the copy it was given for: one read since then, taken back by somebody else, shows as it is.
  const answerOf = (task: TaskSummary) => (answers[task.occurrence_id]?.version > task.version ? answers[task.occurrence_id] : undefined);

  // TSK001_BTN_Complete: only for tasks without steps; steps are finished on TSK-004 first (P-03).
  const act = (task: TaskSummary, action: 'COMPLETE' | 'SKIP' | 'REOPEN') => run(async () => {
    setProblem(null);
    setError('');
    const id = task.occurrence_id;
    const input = { householdId, occurrenceId: id, action };
    try {
      const { version } = await changeTaskStatus(input, requestFor(pending, input));
      pending.current = null;
      if (action === 'REOPEN') {
        setAnswers(({ [id]: _back, ...others }) => others);
        return;
      }
      const text = action === 'COMPLETE' ? `'${task.title}'을(를) 완료했어요.` : `'${task.title}'은(는) 이번엔 넘어갔어요.`;
      setAnswers((current) => ({ ...current, [id]: { action, text, version } }));
      if (action === 'COMPLETE') {
        addHeartNotice(householdId, text, 'TASK', (update) => setAnswers((current) => (current[id]
          ? { ...current, [id]: { ...current[id], text: update(current[id].text) } } : current)));
      }
    } catch (nextError) {
      const why = taskActionErrorMessage(action, nextError);
      if (isStaleTaskError(nextError)) {
        setError(why);
        setReload((value) => value + 1);
      } else setProblem({ id, text: why });
    }
  });

  const summary = [
    taskViewLabels[filters.view],
    filters.period !== 'ALL' && taskPeriodLabels[filters.period],
    filters.status !== 'ALL' && taskStatusFilterLabels[filters.status],
    filters.assignee && `담당 ${memberLabel(filters.assignee, me, names)}`,
    filters.query && `'${filters.query}' 검색`,
    `할 것 ${Math.max(0, list.total - list.rows.filter((task) => answerOf(task)).length)}개`,
  ].filter(Boolean).join(' · ');

  return <>
    {me && <QuickTask householdId={householdId} me={me} onAdded={() => setReload((value) => value + 1)} />}
    {/* S24-C: one way in; once or a repeat is chosen in the form. */}
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1 }}><Button label="집안일 추가" onPress={onAdd} /></View>
      <View style={{ flex: 1 }}><Button variant="outline" label="🧺 생활 묶음" accessibilityLabel="생활 묶음: 자주 하는 일 고르기" onPress={onOpenStarter} /></View>
    </View>
    <ChoiceGroup label="목록 구분" options={viewChoices} value={filters.view} onChange={(view) => change({ view })} />
    {/* S24-F: folded, so the list itself starts higher; the summary says what is in effect. */}
    <Button variant="outline" label={showFilters ? '검색·필터 닫기' : '검색·필터'} onPress={() => setShowFilters((value) => !value)} />
    {showFilters && <Card>
      <Field label="집안일 검색" value={searchInput} onChangeText={setSearchInput} maxLength={100} returnKeyType="search" onSubmitEditing={search} />
      <Button variant="outline" label="검색" onPress={search} />
      <ChoiceGroup label="기간" options={periodChoices} value={filters.period} onChange={(period) => change({ period })} />
      <Body>오늘·7일 안에는 지난 집안일도 보여요.</Body>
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
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {list.status === 'ready' && <Body>{summary}</Body>}
    {list.status === 'loading' && <Feedback state="loading" />}
    {list.status === 'error' && <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.error}</Text>
      <Button label="다시 시도" onPress={list.retry} />
    </Card>}
    {list.status === 'ready' && list.rows.length === 0 && <Card>
      {narrowed ? <EmptyState emoji="🔎">조건에 맞는 집안일이 없어요.</EmptyState>
        : <EmptyState emoji={emptyTexts[filters.view].emoji}>{emptyTexts[filters.view].text}</EmptyState>}
    </Card>}
    {groupOpenTasks(list.rows, today).map(({ group, tasks }) => <View key={group} style={styles.group}>
      <Heading>{openTaskGroupLabels[group]}</Heading>
      {group === 'PAST' && <Body>어떻게 됐는지 알려 주세요.</Body>}
      {tasks.map((task) => {
        const answer = answerOf(task);
        if (answer) {
          return <AnsweredTask key={task.occurrence_id} done={answer.action === 'COMPLETE'} text={answer.text}
            problem={problem?.id === task.occurrence_id ? problem.text : ''} undo={{ label: `${task.title} 되돌리기`, disabled: busy, onPress: () => void act(task, 'REOPEN') }} />;
        }
        const past = group === 'PAST';
        const row = <ListRow title={task.title} detail={taskRowDetail(task, me, today, names)} urgent={task.overdue} onPress={() => onOpen(task)}
          leading={<TaskRowLeading picture={task.picture} assignees={task.assignees} me={me} />} />;
        const done = () => void act(task, 'COMPLETE');
        return <View key={task.occurrence_id} style={past ? styles.past : styles.waiting}>
          {past ? row : <View style={styles.line}>
            {task.step_count === 0 && <CheckOff label={`${task.title} 했어요`} disabled={busy} onPress={done} />}
            <View style={styles.fill}>{row}</View>
          </View>}
          {past && <View style={styles.answers}>
            {task.step_count === 0 && <View style={styles.fill}><Button label="했어요" accessibilityLabel={`${task.title} 했어요`} disabled={busy} onPress={done} /></View>}
            <View style={styles.wide}><Button variant="outline" label="이번엔 넘어가기" accessibilityLabel={`${task.title} 이번엔 넘어가기`} disabled={busy} onPress={() => void act(task, 'SKIP')} /></View>
          </View>}
          {problem?.id === task.occurrence_id && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{problem.text}</Text>}
        </View>;
      })}
    </View>)}
    {list.hasMore && <Button variant="outline" label={list.loadingMore ? '불러오는 중…' : '더 보기'} disabled={list.loadingMore} onPress={list.loadMore} />}
    {!!list.moreError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.moreError}</Text>}
  </>;
}

/** An empty circle to press once it is done: a button that said '완료' read as if it were (S24-F). */
function CheckOff({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  return <ReusableButton variant="ghost" className="h-auto rounded-full px-0 py-0 sm:h-auto" accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.check, disabled && { opacity: 0.45 }]}>
    <View style={styles.circle} />
  </ReusableButton>;
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  waiting: { gap: 8 },
  past: { gap: 8, padding: 8, borderRadius: 16, backgroundColor: colors.soft },
  line: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  answers: { flexDirection: 'row', gap: 8 },
  fill: { flex: 1 },
  wide: { flex: 1.4 },
  check: { width: 48, height: 'auto', minHeight: 48, paddingHorizontal: 0, paddingVertical: 0, borderRadius: 24 },
  circle: { width: 28, height: 28, borderRadius: 14, borderWidth: 2.5, borderColor: colors.primary, backgroundColor: colors.surface },
});
