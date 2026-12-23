import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { addHeartNotice } from '@/features/stickers/heartNotice';
import { assigneeSummary, formatDue, taskStatusLabels } from '@/features/tasks/tasks';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { addDays, dDay, formatDay, householdMoment, householdToday } from '@/shared/dates';
import { describeReminders } from '@/shared/reminders';
import { Body, Button, Card, ChipButton, Feedback, Heading, ListRow, StatusMessage } from '@/shared/ui/components';
import { DateField, laterDays } from '@/shared/ui/DateField';
import {
  birthdayErrorMessage, birthdayFacts, birthdayNewcomers, birthdayPrepIdeas, keptFromPerson, validateNextBirthday,
} from './birthdays';
import { DeadlineDelete } from './DeadlineForm';
import {
  deadlineCategoryLabels, deadlineErrorMessage, deadlineStatusLabels, describeDeadlineReminderTo, describeRepeat, isStaleDeadlineError,
  renewDeadline, suggestedRenewal, validateRenewal, visibilityLabels, type Deadline, type DeadlineCategory, type DeadlineTask,
} from './deadlines';
import { requestFor, useDeadlineDetail, useDeadlineRenewals, useDeadlineTasks } from './useDeadlines';

type Props = {
  householdId: string;
  deadlineId: string;
  refreshSignal?: number;
  /** EXP003_BTN_Edit: EXP-002 EDIT. */
  onEdit: (deadline: Deadline) => void;
  /** EXP003_BTN_CreateTask: TSK-002 with DeadlineId; `title` starts it from an idea (S23-F, a birthday's). */
  onAddTask: (deadline: Deadline, title?: string) => void;
  /** EXP003_BTN_OpenTask: TSK-003. */
  onOpenTask: (task: DeadlineTask) => void;
  /** Leave the screen: deleted here or no longer available. */
  onClose: () => void;
  /** What it turned out to be once read, for the frame's title (a birthday is not an expiry). Keep it stable. */
  onCategory?: (category: DeadlineCategory) => void;
};

/**
 * EXP-003: one deadline with its renewal, history and prep tasks. Editing is offered only where D-11 allows it.
 * S23-F: a birthday is worded as one. A yearly one moves on by itself, so only a day set by hand is entered here.
 */
export function DeadlineDetail({ householdId, deadlineId, refreshSignal = 0, onEdit, onAddTask, onOpenTask, onClose, onCategory }: Props) {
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
  const category = deadline?.category;
  useEffect(() => { if (category) onCategory?.(category); }, [category, onCategory]);

  if (detail.status === 'loading') return <Feedback state="loading" />;
  if (!deadline) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <Button label="만료일 목록으로" onPress={onClose} /> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }

  const today = householdToday();
  const label = (id: string | null) => memberLabel(id, me, names);
  const birthday = deadline.category === 'BIRTHDAY';
  // The member a birthday is kept from, named wherever something is said not to be shown to them.
  const unseen = birthday && keptFromPerson(deadline) ? label(deadline.target_member_id) : null;
  const facts = birthday ? birthdayFacts(deadline, me, today, names) : [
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
      {!birthday && !deadline.reminder_to && <Body>담당자도 등록한 사람도 이 만료일을 볼 수 있는 가족 공간에 없어 알림을 보낼 사람이 없어요.{deadline.can_edit ? ' 수정에서 담당자를 정해 주세요.' : ''}</Body>}
      {birthday && <Body>푸시 알림에는 생일 이름을 보이지 않고 일반 안내 문구로 보내요.</Body>}
      {!!unseen && deadline.can_share && <BirthdayNewcomers householdId={householdId} deadline={deadline} label={label} />}
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
      {!!message && <StatusMessage>{message}</StatusMessage>}
    </Card>
    {!deadline.can_edit
      ? <Card><Body>{birthday ? '이 생일은 등록한 사람만 고칠 수 있어요. 준비 할 일은 함께 만들고 진행할 수 있어요.'
        : '이 만료일은 등록한 사람만 갱신하고 수정할 수 있어요. 준비 할 일은 함께 만들고 진행할 수 있어요.'}</Body></Card>
      // A birthday has nothing to move before it has passed. A yearly one then moves on by itself (the server's
      // reminder step), which is said until it has; one whose day changes each year is given its next day here.
      : birthday && deadline.status !== 'EXPIRED' ? null
        : birthday && deadline.repeat_value
          ? <Card><Body>생일이 지났어요. 곧 다음 해 같은 날로 넘어가요. 바로 바꾸려면 수정에서 저장해 주세요.</Body></Card>
          // Keyed by what they act on: a new round or version starts them afresh (S22-J: a reload keeps this screen mounted).
          : <Renew key={deadline.round} householdId={householdId} deadline={deadline} today={today}
            onDone={(text) => { setError(''); setMessage(text); addHeartNotice(householdId, text, 'DEADLINE', setMessage); refresh(); }}
            onStale={stale} />}
    <Card>
      <Heading>준비할 일</Heading>
      {tasks.status === 'loading' && <Body>준비할 일을 불러오고 있어요.</Body>}
      {tasks.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{tasks.error}</Text>
        <Button variant="outline" label="준비할 일 다시 불러오기" onPress={tasks.retry} />
      </>}
      {tasks.status === 'ready' && !tasks.tasks.length && <Body>{birthday ? '아직 준비할 일이 없어요. 선물이나 케이크처럼 미리 챙길 일을 만들어 보세요.'
        : '아직 준비할 일이 없어요. 서류 준비처럼 미리 할 일을 만들어 두세요.'}</Body>}
      {tasks.tasks.map((task) => <ListRow key={task.occurrence_id} title={task.title} onPress={() => onOpenTask(task)}
        detail={[taskStatusLabels[task.status], formatDue(task.due_date, task.due_time, today), assigneeSummary(task.assignees, me, names)].join(' · ')} />)}
      {/* Ideas not made yet: each opens the task form with its name filled in. */}
      {birthday && tasks.status === 'ready' && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {birthdayPrepIdeas.filter((idea) => !tasks.tasks.some((task) => task.title === idea.title)).map((idea) => <ChipButton key={idea.title}
          emoji={idea.emoji} label={idea.title} accessibilityLabel={`${idea.title} 할 일 만들기`} onPress={() => onAddTask(deadline, idea.title)} />)}
      </View>}
      <Button variant="outline" label="준비 할 일 만들기" onPress={() => onAddTask(deadline)} />
      <Body>{birthday ? `준비할 일은 이 생일을 볼 수 있는 가족에게만 보이고, 그 가족만 담당할 수 있어요.${unseen ? ` ${unseen}님에게는 보이지 않아요.` : ''}`
        : '준비할 일은 이 만료일을 볼 수 있는 가족에게만 보이고, 그 가족만 담당할 수 있어요. 할 일을 완료해도 갱신은 따로 기록해요.'}</Body>
    </Card>
    {/* A birthday has a history only when its day was set by hand. */}
    {(!birthday || renewals.status === 'error' || renewals.renewals.length > 0) && <Card>
      <Heading>{birthday ? '날짜를 넘긴 기록' : '갱신 이력'}</Heading>
      {renewals.status === 'loading' && <Body>이력을 불러오고 있어요.</Body>}
      {renewals.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{renewals.error}</Text>
        <Button variant="outline" label="이력 다시 불러오기" onPress={renewals.retry} />
      </>}
      {renewals.status === 'ready' && !renewals.renewals.length && <Body>아직 갱신 기록이 없어요.</Body>}
      {renewals.renewals.map((entry) => <Body key={entry.renewal_id}>
        {`${entry.round}회차: ${formatDay(entry.previous_expires_on, today)} → ${formatDay(entry.expires_on, today)} · ${label(entry.renewed_by)} · 기록 ${householdMoment(entry.created_at)}`}
      </Body>)}
    </Card>}
    {deadline.can_edit && <>
      <Card><Button variant="outline" label="수정" onPress={() => onEdit(deadline)} /></Card>
      <DeadlineDelete key={deadline.version} householdId={householdId} deadline={deadline} onDeleted={onClose} onStale={stale} />
    </>}
  </>;
}

/** S23-F: members who joined after a kept birthday was registered do not read it until its owner saves it again. */
function BirthdayNewcomers({ householdId, deadline, label }: { householdId: string; deadline: Deadline; label: (id: string) => string }) {
  const members = useHouseholdMembers(householdId);
  // Until the family is read it has no members, so nobody in it counts as new.
  const newcomers = birthdayNewcomers(deadline, members.members.map((member) => member.user_id));
  if (!newcomers.length) return null;
  return <Body>{`새로 온 가족 ${newcomers.map(label).join(', ')}님에게는 아직 이 생일이 보이지 않아요. 수정에서 저장하면 함께 볼 수 있어요.`}</Body>;
}

// EXP003_BTN_Renew (TC-016, D-09): a new date entered for the round shown. The usual period is offered, not assumed.
// S23-F: for a birthday whose day changes each year (a lunar one) this is where its next day is set.
function Renew({ householdId, deadline, today, onDone, onStale }: {
  householdId: string; deadline: Deadline; today: string; onDone: (message: string) => void; onStale: (message: string) => void;
}) {
  const birthday = deadline.category === 'BIRTHDAY';
  const describe = birthday ? birthdayErrorMessage : deadlineErrorMessage;
  const [day, setDay] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const suggestion = suggestedRenewal(deadline);
  const renew = () => run(async () => {
    const invalid = (birthday ? validateNextBirthday : validateRenewal)(day, deadline.expires_on);
    if (invalid) { setError(invalid); return; }
    setError('');
    const input = { householdId, deadlineId: deadline.deadline_id, expectedRound: deadline.round, expiresOn: day.trim() };
    try {
      const receipt = await renewDeadline(input, requestFor(pending, input));
      pending.current = null;
      setDay('');
      onDone(birthday ? `다음 생일은 ${formatDay(receipt.expires_on, today)}로 정했어요. 알림도 새 날짜로 다시 잡았어요.`
        : `갱신했어요. 새 만료일은 ${formatDay(receipt.expires_on, today)}이고, 알림도 새 날짜로 다시 잡았어요.`);
    } catch (nextError) {
      if (isStaleDeadlineError(nextError)) onStale(describe(nextError));
      else setError(describe(nextError));
    }
  });
  return <Card>
    <Heading>{birthday ? '다음 생일 날짜 정하기' : '갱신 완료'}</Heading>
    <Body>{birthday ? `지난 생일은 ${formatDay(deadline.expires_on, today)}이었어요. 다음 생일 날짜를 입력해 주세요.`
      : `지금 만료일은 ${formatDay(deadline.expires_on, today)}이에요. 갱신한 뒤의 새 만료일을 입력해 주세요.`}</Body>
    <DateField label={birthday ? '다음 생일 (예: 2028-05-03)' : '새 만료일 (예: 2028-03-01)'} value={day} onChangeText={(text) => { setDay(text); setError(''); }}
      presets={birthday ? undefined : laterDays(deadline.expires_on, [12, 24])} min={birthday ? addDays(deadline.expires_on, 1) : undefined}
      today={today} disabled={busy} />
    {!!suggestion && day.trim() !== suggestion && <Button variant="outline"
      label={`${describeRepeat(deadline.repeat_value, deadline.repeat_unit)} 기준 ${suggestion}로 채우기`}
      onPress={() => { setDay(suggestion); setError(''); }} />}
    <Button label={busy ? '기록하는 중…' : birthday ? '다음 생일로 넘기기' : '갱신 완료'} disabled={busy} onPress={() => void renew()} />
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
  </Card>;
}
