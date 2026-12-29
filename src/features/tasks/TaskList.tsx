import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button as ReusableButton } from '@/components/ui/button';
import { Text as ReusableText } from '@/components/ui/text';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { addHeartNotice } from '@/features/stickers/heartNotice';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { householdToday } from '@/shared/dates';
import { a11yState } from '@/shared/ui/a11y';
import { CheckMark } from '@/shared/ui/CheckMark';
import { Body, Button, Card, ChoiceGroup, EmptyState, Feedback, Field, Heading, ListRow, StatusMessage } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import {
  changeTaskStatus, defaultTaskFilters, groupOpenTasks, isStaleTaskError, openTaskGroupLabels, repeatRowDetail, taskActionErrorMessage, taskPeriodLabels,
  taskPeriods, taskRowDetail, taskStatusFilterLabels, taskStatusFilters, taskViewLabels, taskViews, type TaskFilters, type TaskStatus, type TaskSummary,
} from './tasks';
import { QuickTask } from './QuickTask';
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
type RowAction = 'COMPLETE' | 'SKIP' | 'REOPEN';
/** What a chore is since its box was pressed, until the list is read again; `version` is the chore's after it. */
type Answer = { status: TaskStatus; text: string; version: number };
const answerTexts: Record<RowAction, string> = { COMPLETE: '완료했어요.', SKIP: '이번엔 넘어갔어요.', REOPEN: '' };
/** What a box shows while its command is on the way. */
const nextStatus: Record<RowAction, TaskStatus> = { COMPLETE: 'DONE', SKIP: 'SKIPPED', REOPEN: 'READY' };
const isClosed = (status: TaskStatus) => status === 'DONE' || status === 'SKIPPED';

/**
 * TSK-001 '할 것' (S24-F): my, shared or all tasks still to do, by period, state, assignee and keyword, in due order
 * under 지난 일, 오늘, 앞으로 and 기한 없음. A task without steps has a checkbox (S24-H): checked it is done, unchecked it
 * is to do again. One behind its day has another, for passing it over this time. What was checked stays in its place
 * until the list is read again. A repeating chore's turns ahead are one line under 반복하는 집안일 (S24-I), which opens the
 * next of them.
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
  const [sending, setSending] = useState<{ id: string; status: TaskStatus } | null>(null);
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
  const statusOf = (task: TaskSummary) => (sending?.id === task.occurrence_id ? sending.status : answerOf(task)?.status ?? task.status);

  // TSK001_BTN_Complete: only for tasks without steps; steps are finished on TSK-004 first (P-03).
  const act = (task: TaskSummary, action: RowAction) => run(async () => {
    setProblem(null);
    setError('');
    const id = task.occurrence_id;
    const input = { householdId, occurrenceId: id, action };
    // The box answers the press at once; a failure puts it back as it was.
    setSending({ id, status: nextStatus[action] });
    try {
      const { status, version } = await changeTaskStatus(input, requestFor(pending, input));
      pending.current = null;
      const text = answerTexts[action];
      setAnswers((current) => ({ ...current, [id]: { status, text, version } }));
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
    } finally {
      setSending(null);
    }
  });

  const groups = groupOpenTasks(list.rows, today);
  // What is counted is what is listed: not what was just checked off, nor turns folded into one line.
  const listed = groups.flatMap(({ tasks }) => tasks);
  const open = list.total - (list.rows.length - listed.length) - listed.filter((task) => isClosed(statusOf(task))).length;
  const summary = [
    taskViewLabels[filters.view],
    filters.period !== 'ALL' && taskPeriodLabels[filters.period],
    filters.status !== 'ALL' && taskStatusFilterLabels[filters.status],
    filters.assignee && `담당 ${memberLabel(filters.assignee, me, names)}`,
    filters.query && `'${filters.query}' 검색`,
    `할 것 ${Math.max(0, open)}개`,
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
    {groups.map(({ group, tasks }) => <View key={group} style={styles.group}>
      <Heading>{openTaskGroupLabels[group]}</Heading>
      {group === 'PAST' && <Body>{"했으면 체크하고, 안 했으면 '이번엔 넘어가기'를 체크해 주세요."}</Body>}
      {tasks.map((task) => {
        const leading = <TaskRowLeading picture={task.picture} assignees={task.assignees} me={me} />;
        if (group === 'REPEATS') {
          return <ListRow key={task.occurrence_id} title={task.title} detail={repeatRowDetail(task, me, today, names)} onPress={() => onOpen(task)} leading={leading} />;
        }
        const status = statusOf(task);
        const [done, skipped] = [status === 'DONE', status === 'SKIPPED'];
        const now = { ...task, status, overdue: task.overdue && !isClosed(status) };
        const said = sending?.id === task.occurrence_id ? '' : answerOf(task)?.text;
        const past = group === 'PAST';
        return <View key={task.occurrence_id} style={past ? styles.past : styles.waiting}>
          <View style={styles.line}>
            {task.step_count === 0 && <CheckButton label={`${task.title} 했어요`} checked={done} disabled={busy} onPress={() => void act(task, done ? 'REOPEN' : 'COMPLETE')} />}
            <View style={styles.fill}><ListRow title={task.title} detail={taskRowDetail(now, me, today, names)} urgent={now.overdue} done={done} onPress={() => onOpen(task)}
              leading={leading} /></View>
          </View>
          {past && !done && <CheckButton label={`${task.title} 이번엔 넘어가기`} text="이번엔 넘어가기" checked={skipped} disabled={busy}
            onPress={() => void act(task, skipped ? 'REOPEN' : 'SKIP')} />}
          {!!said && <StatusMessage>{said}</StatusMessage>}
          {problem?.id === task.occurrence_id && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{problem.text}</Text>}
        </View>;
      })}
    </View>)}
    {list.hasMore && <Button variant="outline" label={list.loadingMore ? '불러오는 중…' : '더 보기'} disabled={list.loadingMore} onPress={list.loadMore} />}
    {!!list.moreError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.moreError}</Text>}
  </>;
}

/** S24-H: a checkbox beside a chore, or with its own words under it. `label` names the chore too, for a screen reader. */
function CheckButton({ label, text, checked, disabled, onPress }: { label: string; text?: string; checked: boolean; disabled: boolean; onPress: () => void }) {
  // As on the shopping list: that it is off is said by `disabled` alone.
  // On the web the padding in the class wins, so both boxes stand on one line only with the same numbers there.
  return <ReusableButton variant="ghost" className={`h-auto py-0 sm:h-auto ${text ? 'px-[11px]' : 'px-0'}`} role="checkbox" accessibilityLabel={label} {...a11yState({ checked })}
    disabled={disabled} onPress={onPress} style={[styles.check, text ? styles.checkWide : undefined, disabled && { opacity: 0.45 }]}>
    <CheckMark checked={checked} />
    {!!text && <ReusableText style={styles.checkText}>{text}</ReusableText>}
  </ReusableButton>;
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  waiting: { gap: 8 },
  past: { gap: 4, padding: 8, borderRadius: 16, backgroundColor: colors.soft },
  line: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  fill: { flex: 1 },
  check: { width: 48, height: 'auto', minHeight: 48, paddingHorizontal: 0, paddingVertical: 0, borderRadius: 12 },
  checkWide: { width: 'auto', alignSelf: 'flex-start', flexDirection: 'row', justifyContent: 'flex-start', gap: 11, paddingHorizontal: 11 },
  checkText: { fontSize: 15, fontWeight: '600', color: colors.text },
});
