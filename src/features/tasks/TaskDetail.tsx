import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { AssigneeFaces } from '@/features/avatar/AssigneeFaces';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { addHeartNotice } from '@/features/stickers/heartNotice';
import { TaskThanksCard } from '@/features/thanks/TaskThanksCard';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { householdMoment, householdToday } from '@/shared/dates';
import { Body, Button, Card, Feedback, Heading, MultiChoiceGroup, StatusMessage } from '@/shared/ui/components';
import {
  changeTaskStatus, deleteTask, describeTaskEvent, draftOfTask, formatDue, isStaleTaskError, statusText, stepsRemaining, taskActionErrorMessage, taskErrorMessage,
  taskPriorityLabels, updateTask, validateTaskDraft, type Task, type TaskAction,
} from './tasks';
import { TaskPictureTitle } from './TaskPicture';
import { describeRepeat, describeTurns } from './repeat';
import { requestFor, useTaskDetail, useTaskEvents } from './useTasks';

type Props = {
  householdId: string;
  occurrenceId: string;
  refreshSignal?: number;
  onEdit: (task: Task) => void;
  /** TSK003_BTN_SubTasks: TSK-004. */
  onSteps: (task: Task) => void;
  onOpenItem: (itemId: string) => void;
  /** TSK003_BTN_Repeat: TSK-005 from this occurrence. */
  onRepeat: (task: Task) => void;
  /** Leave the screen: the task was deleted here or is no longer available. */
  onClose: () => void;
};

type ActionWords = { button: string; busy: string; done: string };
const actionLabels: Record<TaskAction, ActionWords> = {
  START: { button: '시작', busy: '시작하는 중…', done: '시작했어요.' },
  COMPLETE: { button: '완료', busy: '완료하는 중…', done: '완료했어요.' },
  REOPEN: { button: '완료 취소', busy: '되돌리는 중…', done: '완료를 취소했어요.' },
  SKIP: { button: '이번엔 넘어가기', busy: '넘기는 중…', done: '이번엔 넘겼어요.' },
};
// S24-F: from passed over, the same two commands answer another question.
const skippedLabels: Partial<Record<TaskAction, ActionWords>> = {
  COMPLETE: { button: '사실 했어요', busy: '바꾸는 중…', done: '한 일로 바꿨어요.' },
  REOPEN: { button: '다시 할 것으로', busy: '되돌리는 중…', done: '다시 할 것으로 옮겼어요.' },
};
const wordsFor = (task: Task, action: TaskAction) => (task.status === 'SKIPPED' ? skippedLabels[action] : undefined) ?? actionLabels[action];
const actionsFor = (task: Task, today: string): TaskAction[] => {
  if (task.status === 'DONE') return ['REOPEN'];
  if (task.status === 'SKIPPED') return ['COMPLETE', 'REOPEN'];
  const open: TaskAction[] = task.status === 'READY' ? ['START', 'COMPLETE'] : ['COMPLETE'];
  // As in the list: only a chore whose day is behind is asked about.
  return task.due_date && task.due_date < today ? [...open, 'SKIP'] : open;
};

/** TSK-003: status, due date and assignees, with start, complete, reopen, reassign, edit, history and delete. */
export function TaskDetail({ householdId, occurrenceId, refreshSignal = 0, onEdit, onSteps, onOpenItem, onRepeat, onClose }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const [reload, setReload] = useState(0);
  const signal = refreshSignal + reload;
  const detail = useTaskDetail(householdId, occurrenceId, signal);
  const events = useTaskEvents(householdId, occurrenceId, signal);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [reassigning, setReassigning] = useState(false);
  const [running, setRunning] = useState<TaskAction | null>(null);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const refresh = () => setReload((value) => value + 1);
  const task = detail.task;

  if (detail.status === 'loading') return <Feedback state="loading" />;
  if (!task) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <Button label="집안일 목록으로" onPress={onClose} /> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }

  const start = () => { setMessage(''); setError(''); };
  const report = (action: TaskAction, nextError: unknown) => {
    setError(taskActionErrorMessage(action, nextError));
    if (isStaleTaskError(nextError)) refresh();
  };
  const change = (action: TaskAction) => run(async () => {
    start();
    setRunning(action);
    const input = { householdId, occurrenceId: task.occurrence_id, action };
    try {
      await changeTaskStatus(input, requestFor(pending, input));
      pending.current = null;
      const done = `'${task.title}'을(를) ${wordsFor(task, action).done}`;
      setMessage(done);
      if (action === 'COMPLETE') addHeartNotice(householdId, done, 'TASK', setMessage);
      refresh();
    } catch (nextError) {
      report(action, nextError);
    } finally {
      setRunning(null);
    }
  });

  // Me first, as in the list rows.
  const remaining = stepsRemaining(task);
  const assignees = task.assignees.length
    ? [...task.assignees].sort((a, b) => Number(b === me) - Number(a === me)).map((id) => memberLabel(id, me, names)).join(', ')
    : '담당자 없음';
  const assigneeFact = `담당: ${assignees}`;
  const facts = [
    `상태: ${statusText(task)}`,
    `기한: ${formatDue(task.due_date, task.due_time, householdToday())}`,
    `우선순위: ${taskPriorityLabels[task.priority]}`,
    task.step_count ? `진행률: ${task.done_step_count}/${task.step_count} 단계 완료` : '진행률: 단계 없음',
    assigneeFact,
    !task.repeat ? '반복: 안 함' : !task.repeat.active ? '반복: 중지됨'
      // S23-H: a rule that takes turns says whose they are, in order.
      : [`반복: ${describeRepeat(task.repeat)}`, task.repeat.rotation && describeTurns(task.repeat.rotation, me, names)].filter(Boolean).join(' · '),
    task.started_at && `시작: ${householdMoment(task.started_at)} · ${memberLabel(task.started_by, me, names)}`,
    task.completed_at && `완료: ${householdMoment(task.completed_at)} · ${memberLabel(task.completed_by, me, names)}`,
  ].filter((fact): fact is string => !!fact);

  return <>
    <Card>
      <TaskPictureTitle picture={task.picture}><Heading>{task.title}</Heading></TaskPictureTitle>
      {facts.map((fact) => fact === assigneeFact && task.assignees.length
        ? <View key={fact} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <AssigneeFaces ids={task.assignees} me={me} max={5} />
          <View style={{ flexShrink: 1 }}><Body>{fact}</Body></View>
        </View>
        : <Body key={fact}>{fact}</Body>)}
      {task.status === 'SKIPPED' && <Body>{"하지 않고 지나간 집안일이에요. 했다면 '사실 했어요'를 눌러 주세요."}</Body>}
      {actionsFor(task, householdToday()).map((action) => <Button key={action}
        variant={action === 'COMPLETE' || (action === 'REOPEN' && task.status === 'DONE') ? 'primary' : 'outline'}
        label={running === action ? wordsFor(task, action).busy : wordsFor(task, action).button}
        disabled={busy || (action === 'COMPLETE' && remaining > 0)} onPress={() => void change(action)} />)}
      {task.status !== 'DONE' && remaining > 0 && <Body>{`남은 단계 ${remaining}개를 모두 끝내야 집안일을 완료할 수 있어요.`}</Body>}
      <Button variant="outline" label="세부 단계" disabled={busy} onPress={() => onSteps(task)} />
      <Button variant="outline" label="반복 설정" disabled={busy} onPress={() => onRepeat(task)} />
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
      {!!message && <StatusMessage>{message}</StatusMessage>}
    </Card>
    {task.status === 'DONE' && <TaskThanksCard householdId={householdId} occurrenceId={task.occurrence_id} doerId={task.completed_by}
      refreshSignal={signal} onStale={(text) => { start(); setError(text); refresh(); }} />}
    {reassigning
      ? <Reassign key={`reassign-${task.version}`} householdId={householdId} task={task} onDone={(text) => { setReassigning(false); start(); setMessage(text); refresh(); }}
        onStale={(text) => { setReassigning(false); start(); setError(text); refresh(); }} onCancel={() => setReassigning(false)} />
      : <Card>
        <Heading>집안일 정보</Heading>
        {task.description ? <Body>{task.description}</Body> : <Body>설명 없음</Body>}
        {task.item_id && (task.item_name
          ? <Button variant="outline" label={`관련 물건: ${task.item_name}`} onPress={() => onOpenItem(task.item_id!)} />
          : <Body>연결했던 물건이 삭제됐어요.</Body>)}
        <Body>{task.notify ? '알림: 받기 (기한 시각, 없으면 오전 9시)' : '알림: 받지 않기'}</Body>
        <Button variant="outline" label="담당 변경" disabled={busy} onPress={() => { start(); setReassigning(true); }} />
        <Button variant="outline" label="수정" disabled={busy} onPress={() => onEdit(task)} />
      </Card>}
    <Card>
      <Heading>이력</Heading>
      {events.status === 'loading' && <Body>이력을 불러오고 있어요.</Body>}
      {events.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{events.error}</Text>
        <Button variant="outline" label="이력 다시 불러오기" onPress={events.retry} />
      </>}
      {events.events.map((event) => <Body key={event.id}>{describeTaskEvent(event, me, names)}</Body>)}
    </Card>
    <TaskDelete key={`delete-${task.version}`} householdId={householdId} task={task} onDeleted={onClose} onStale={(text) => { start(); setError(text); refresh(); }} />
  </>;
}

// TSK003_BTN_Assignee: the same edit as TSK-002 with only the assignees changed.
function Reassign({ householdId, task, onDone, onStale, onCancel }: {
  householdId: string; task: Task; onDone: (message: string) => void; onStale: (message: string) => void; onCancel: () => void;
}) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const members = useHouseholdMembers(householdId);
  const [assignees, setAssignees] = useState(task.assignees);
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const active = orderMembers(members.members, me);
  const departed = assignees.filter((id) => !active.some((member) => member.user_id === id));
  const choices = [
    ...active.map((member) => ({ value: member.user_id, label: memberLabel(member.user_id, me, names) })),
    ...departed.map((id) => ({ value: id, label: `${memberLabel(id, me, names)} (가족 공간에서 나감)` })),
  ];
  const save = () => run(async () => {
    const draft = { ...draftOfTask(task), assignees };
    const invalid = validateTaskDraft(draft).assignees;
    setError(invalid ?? '');
    if (invalid) return;
    const input = { householdId, occurrenceId: task.occurrence_id, expectedVersion: task.version, ...draft };
    try {
      await updateTask(input, requestFor(pending, input));
      pending.current = null;
      onDone('담당자를 바꿨어요.');
    } catch (nextError) {
      if (isStaleTaskError(nextError)) onStale(taskErrorMessage(nextError));
      else setError(taskErrorMessage(nextError));
    }
  });
  return <Card>
    <Heading>담당 변경</Heading>
    {members.status === 'loading' && <Body>가족 목록을 불러오고 있어요.</Body>}
    {members.status === 'error' && <>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{members.error}</Text>
      <Button variant="outline" label="가족 목록 다시 불러오기" onPress={members.retry} />
    </>}
    {members.status === 'ready' && <MultiChoiceGroup label="담당자 (1명 이상)" options={choices} values={assignees} onChange={setAssignees} disabled={busy} />}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    <Button label={busy ? '저장하는 중…' : '담당자 저장'} disabled={busy || members.status !== 'ready'} onPress={() => void save()} />
    <Button variant="outline" label="담당 변경 취소" disabled={busy} onPress={onCancel} />
  </Card>;
}

// A stale copy is reported to the detail, which re-reads it (this card then restarts).
function TaskDelete({ householdId, task, onDeleted, onStale }: { householdId: string; task: Task; onDeleted: () => void; onStale: (message: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const remove = () => run(async () => {
    const input = { householdId, occurrenceId: task.occurrence_id, expectedVersion: task.version };
    setError('');
    try {
      await deleteTask(input, requestFor(pending, input));
      pending.current = null;
      onDeleted();
    } catch (nextError) {
      if (isStaleTaskError(nextError)) onStale(taskErrorMessage(nextError));
      else setError(taskErrorMessage(nextError));
    }
  });
  return <Card>
    <Heading>집안일 삭제</Heading>
    {confirming ? <>
      <Body>{task.repeat
        ? `'${task.title}'의 이 회차만 삭제할까요? 다른 회차와 완료 기록은 그대로 남아요.${task.repeat.active ? ' 반복은 계속돼요. 반복을 멈추려면 반복 설정에서 꺼 주세요.' : ''}`
        : `'${task.title}'을(를) 삭제할까요? 삭제하면 집안일 목록에서 사라져요.`}</Body>
      <Button variant="danger" label={busy ? '삭제하는 중…' : '삭제 확정'} disabled={busy} onPress={() => void remove()} />
      <Button variant="outline" label="삭제 취소" disabled={busy} onPress={() => { setConfirming(false); setError(''); }} />
    </> : <Button variant="danger" label="집안일 삭제" onPress={() => setConfirming(true)} />}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
  </Card>;
}
