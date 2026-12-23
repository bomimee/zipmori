import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel } from '@/features/household/members';
import { addHeartNotice } from '@/features/stickers/heartNotice';
import { assigneeSummary, formatDue, taskStatusLabels } from '@/features/tasks/tasks';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { dDay, formatDay, householdMoment, householdToday } from '@/shared/dates';
import { describeReminders } from '@/shared/reminders';
import { Body, Button, Card, Feedback, Heading, ListRow, StatusMessage } from '@/shared/ui/components';
import { DateField, laterDays } from '@/shared/ui/DateField';
import { DeadlineDelete } from './DeadlineForm';
import {
  deadlineCategoryLabels, deadlineErrorMessage, deadlineStatusLabels, describeDeadlineReminderTo, describeRepeat, isStaleDeadlineError,
  renewDeadline, suggestedRenewal, validateRenewal, visibilityLabels, type Deadline, type DeadlineTask,
} from './deadlines';
import { requestFor, useDeadlineDetail, useDeadlineRenewals, useDeadlineTasks } from './useDeadlines';

type Props = {
  householdId: string;
  deadlineId: string;
  refreshSignal?: number;
  /** EXP003_BTN_Edit: EXP-002 EDIT. */
  onEdit: (deadline: Deadline) => void;
  /** EXP003_BTN_CreateTask: TSK-002 with DeadlineId. */
  onAddTask: (deadline: Deadline) => void;
  /** EXP003_BTN_OpenTask: TSK-003. */
  onOpenTask: (task: DeadlineTask) => void;
  /** Leave the screen: deleted here or no longer available. */
  onClose: () => void;
};

/** EXP-003: one deadline with its renewal, history and prep tasks. Editing is offered only where D-11 allows it. */
export function DeadlineDetail({ householdId, deadlineId, refreshSignal = 0, onEdit, onAddTask, onOpenTask, onClose }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const [reload, setReload] = useState(0);
  const signal = refreshSignal + reload;
  const detail = useDeadlineDetail(householdId, deadlineId, signal);
  const renewals = useDeadlineRenewals(householdId, deadlineId, signal);
  const tasks = useDeadlineTasks(householdId, deadlineId, signal);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const refresh = () => setReload((value) => value + 1);
  const deadline = detail.deadline;

  if (detail.status === 'loading') return <Feedback state="loading" />;
  if (!deadline) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <Button label="만료일 목록으로" onPress={onClose} /> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }

  const today = householdToday();
  const label = (id: string | null) => memberLabel(id, me, names);
  const facts = [
    `${deadlineCategoryLabels[deadline.category]} · 만료 ${formatDay(deadline.expires_on, today)} · ${dDay(deadline.days_left)} · ${deadlineStatusLabels[deadline.status]}`,
    `대상: ${deadline.target_member_id ? label(deadline.target_member_id) : '지정 안 함'}`,
    `갱신 담당: ${deadline.assignee_id ? label(deadline.assignee_id) : '지정 안 함'}`,
    `알림 받는 사람: ${describeDeadlineReminderTo(deadline, me, names)}`,
    deadline.reminders.length ? `알림: ${describeReminders(deadline.reminders)} 오전 9시` : '알림: 없음',
    `반복: ${describeRepeat(deadline.repeat_value, deadline.repeat_unit)}`,
    `공개 범위: ${visibilityLabels[deadline.visibility]}${deadline.visibility === 'SELECTED'
      ? ` (${[deadline.owner_id, ...deadline.members].map(label).join(', ')})` : ''}`,
    `등록한 사람: ${label(deadline.owner_id)}`,
  ];
  const stale = (text: string) => { setMessage(''); setError(text); refresh(); };

  return <>
    <Card>
      <Heading>{deadline.title}</Heading>
      {facts.map((fact) => <Body key={fact}>{fact}</Body>)}
      {!!deadline.description && <Body>{deadline.description}</Body>}
      {!deadline.reminder_to && <Body>담당자도 등록한 사람도 이 만료일을 볼 수 있는 가족 공간에 없어 알림을 보낼 사람이 없어요.{deadline.can_edit ? ' 수정에서 담당자를 정해 주세요.' : ''}</Body>}
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
      {!!message && <StatusMessage>{message}</StatusMessage>}
    </Card>
    {deadline.can_edit
      // Keyed by what they act on: a new round or version starts them afresh (S22-J: a reload keeps this screen mounted).
      ? <Renew key={deadline.round} householdId={householdId} deadline={deadline} today={today}
        onDone={(text) => { setError(''); setMessage(text); addHeartNotice(householdId, text, 'DEADLINE', setMessage); refresh(); }}
        onStale={stale} />
      : <Card><Body>이 만료일은 등록한 사람만 갱신하고 수정할 수 있어요. 준비 할 일은 함께 만들고 진행할 수 있어요.</Body></Card>}
    <Card>
      <Heading>준비할 일</Heading>
      {tasks.status === 'loading' && <Body>준비할 일을 불러오고 있어요.</Body>}
      {tasks.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{tasks.error}</Text>
        <Button variant="outline" label="준비할 일 다시 불러오기" onPress={tasks.retry} />
      </>}
      {tasks.status === 'ready' && !tasks.tasks.length && <Body>아직 준비할 일이 없어요. 서류 준비처럼 미리 할 일을 만들어 두세요.</Body>}
      {tasks.tasks.map((task) => <ListRow key={task.occurrence_id} title={task.title} onPress={() => onOpenTask(task)}
        detail={[taskStatusLabels[task.status], formatDue(task.due_date, task.due_time, today), assigneeSummary(task.assignees, me, names)].join(' · ')} />)}
      <Button variant="outline" label="준비 할 일 만들기" onPress={() => onAddTask(deadline)} />
      <Body>준비할 일은 이 만료일을 볼 수 있는 가족에게만 보이고, 그 가족만 담당할 수 있어요. 할 일을 완료해도 갱신은 따로 기록해요.</Body>
    </Card>
    <Card>
      <Heading>갱신 이력</Heading>
      {renewals.status === 'loading' && <Body>이력을 불러오고 있어요.</Body>}
      {renewals.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{renewals.error}</Text>
        <Button variant="outline" label="이력 다시 불러오기" onPress={renewals.retry} />
      </>}
      {renewals.status === 'ready' && !renewals.renewals.length && <Body>아직 갱신 기록이 없어요.</Body>}
      {renewals.renewals.map((entry) => <Body key={entry.renewal_id}>
        {`${entry.round}회차: ${formatDay(entry.previous_expires_on, today)} → ${formatDay(entry.expires_on, today)} · ${label(entry.renewed_by)} · 기록 ${householdMoment(entry.created_at)}`}
      </Body>)}
    </Card>
    {deadline.can_edit && <>
      <Card><Button variant="outline" label="수정" onPress={() => onEdit(deadline)} /></Card>
      <DeadlineDelete key={deadline.version} householdId={householdId} deadline={deadline} onDeleted={onClose} onStale={stale} />
    </>}
  </>;
}

// EXP003_BTN_Renew (TC-016, D-09): a new date entered for the round shown. The usual period is offered, not assumed.
function Renew({ householdId, deadline, today, onDone, onStale }: {
  householdId: string; deadline: Deadline; today: string; onDone: (message: string) => void; onStale: (message: string) => void;
}) {
  const [day, setDay] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const suggestion = suggestedRenewal(deadline);
  const renew = () => run(async () => {
    const invalid = validateRenewal(day, deadline.expires_on);
    if (invalid) { setError(invalid); return; }
    setError('');
    const input = { householdId, deadlineId: deadline.deadline_id, expectedRound: deadline.round, expiresOn: day.trim() };
    try {
      const receipt = await renewDeadline(input, requestFor(pending, input));
      pending.current = null;
      setDay('');
      onDone(`갱신했어요. 새 만료일은 ${formatDay(receipt.expires_on, today)}이고, 알림도 새 날짜로 다시 잡았어요.`);
    } catch (nextError) {
      if (isStaleDeadlineError(nextError)) onStale(deadlineErrorMessage(nextError));
      else setError(deadlineErrorMessage(nextError));
    }
  });
  return <Card>
    <Heading>갱신 완료</Heading>
    <Body>{`지금 만료일은 ${formatDay(deadline.expires_on, today)}이에요. 갱신한 뒤의 새 만료일을 입력해 주세요.`}</Body>
    <DateField label="새 만료일 (예: 2028-03-01)" value={day} onChangeText={(text) => { setDay(text); setError(''); }}
      presets={laterDays(deadline.expires_on, [12, 24])} today={today} disabled={busy} />
    {!!suggestion && day.trim() !== suggestion && <Button variant="outline"
      label={`${describeRepeat(deadline.repeat_value, deadline.repeat_unit)} 기준 ${suggestion}로 채우기`}
      onPress={() => { setDay(suggestion); setError(''); }} />}
    <Button label={busy ? '기록하는 중…' : '갱신 완료'} disabled={busy} onPress={() => void renew()} />
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
  </Card>;
}
