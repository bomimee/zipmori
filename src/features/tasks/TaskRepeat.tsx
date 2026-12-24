import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { householdToday } from '@/shared/dates';
import { errorText } from '@/shared/errors';
import { Body, Button, Card, ChoiceGroup, Feedback, Field, Heading, MultiChoiceGroup } from '@/shared/ui/components';
import { DateField, laterDays } from '@/shared/ui/DateField';
import {
  describeRepeatDraft, isoWeekdayLabels, isoWeekdays, minRotation, previewTaskRepeat, repeatDraftOf, repeatFrequencies, repeatFrequencyLabels,
  setTaskRepeat, turnsFrom, validateRepeatDraft, type RepeatAssign, type RepeatDraft, type RepeatFieldErrors,
} from './repeat';
import { assigneeSummary, formatDue, isStaleTaskError, taskErrorMessage, type Task } from './tasks';
import { requestFor, useTaskDetail } from './useTasks';

type Props = {
  householdId: string;
  occurrenceId: string;
  refreshSignal?: number;
  /** Opened right after create with a repeat asked for: start with `반복 사용`. */
  startEnabled?: boolean;
  /** TSK005_BTN_Save: back to TSK-003, whose repeat line and history show what was saved. */
  onSaved: () => void;
  /** TSK005_BTN_Cancel. */
  onCancel: () => void;
  /** The task was deleted or is no longer available. */
  onClose: () => void;
};

const enabledChoices = [{ value: 'OFF', label: '반복 안 함' }, { value: 'ON', label: '반복 사용' }] as const;
const frequencyChoices = repeatFrequencies.map((value) => ({ value, label: repeatFrequencyLabels[value] }));
const endChoices = [{ value: 'NEVER', label: '종료 없음' }, { value: 'ON_DATE', label: '종료일 지정' }] as const;
const assignChoices = [{ value: 'FIXED', label: '매번 같은 담당자' }, { value: 'ROTATE', label: '돌아가며 한 명씩' }] as const;
const weekdayChoices = isoWeekdays.map((day) => ({ value: String(day), label: isoWeekdayLabels[day] }));
const intervalUnits = { DAILY: '일', WEEKLY: '주', MONTHLY: '개월' } as const;

/** TSK-005: the repeat rule of a task, saved from one occurrence and applying from it on. */
export function TaskRepeat({ householdId, occurrenceId, refreshSignal = 0, startEnabled = false, onSaved, onCancel, onClose }: Props) {
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState('');
  const detail = useTaskDetail(householdId, occurrenceId, refreshSignal + reload);
  if (detail.status === 'loading') return <Feedback state="loading" />;
  const task = detail.task;
  if (!task) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <Button label="할 일 목록으로" onPress={onClose} /> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }
  // The rule starts at this occurrence's slot (its original date) or, for a single task, its due date.
  const start = task.repeat?.scheduled_date ?? task.due_date;
  if (!start) {
    return <Card>
      <Heading>반복 설정</Heading>
      <Body>반복하려면 기한 날짜가 있어야 해요. 할 일 수정에서 기한을 먼저 정해 주세요.</Body>
      <Button variant="outline" label="돌아가기" onPress={onCancel} />
    </Card>;
  }
  return <RepeatForm key={task.version} householdId={householdId} task={task} start={start} notice={notice} startEnabled={startEnabled}
    onSaved={onSaved} onCancel={onCancel} onStale={(message) => { setNotice(message); setReload((value) => value + 1); }} />;
}

function RepeatForm({ householdId, task, start, notice, startEnabled, onSaved, onCancel, onStale }: {
  householdId: string; task: Task; start: string; notice: string; startEnabled: boolean;
  onSaved: () => void; onCancel: () => void; onStale: (message: string) => void;
}) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const [draft, setDraft] = useState<RepeatDraft>(() => {
    const initial = repeatDraftOf(task.repeat, start);
    return startEnabled ? { ...initial, enabled: true } : initial;
  });
  const [errors, setErrors] = useState<RepeatFieldErrors>({});
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<string[] | null>(null);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const members = useHouseholdMembers(householdId);
  const active = !!task.repeat?.active;
  const today = householdToday();
  const valid = !Object.keys(validateRepeatDraft(draft, start)).length;
  // S23-H: the members who can take turns, me first; nobody until the family is read. Someone of the order who has
  // since left stays visible, so they can be taken off: the server refuses an order with them. Before the family is
  // read nobody is known to have left.
  const everyone = orderMembers(members.members, me).map((member) => member.user_id);
  const departed = members.status === 'ready' ? draft.rotation.filter((id) => !everyone.includes(id)) : [];
  const turnChoices = [
    ...everyone.map((id) => ({ value: id, label: memberLabel(id, me, names) })),
    ...departed.map((id) => ({ value: id, label: `${memberLabel(id, me, names)} (가족 공간에서 나감)` })),
  ];
  const rotating = draft.assign === 'ROTATE';
  // Turns need two people, so a household of one is not asked, and nobody is before the family is read. Turns that
  // are chosen, and a rule that takes them, keep the choice: there is a way back to the same people.
  const offersTurns = rotating || !!task.repeat?.rotation || everyone.length >= minRotation;
  const turns = turnsFrom(draft.rotation, task.assignees);
  // TSK005_EVT_ChangeFrequency: any change shows the fields of the chosen type and drops an old preview.
  const edit = (changes: Partial<RepeatDraft>) => {
    setDraft((current) => ({ ...current, ...changes }));
    setPreview(null);
  };
  const check = (next: RepeatDraft) => {
    const fieldErrors = validateRepeatDraft(next, start);
    setErrors(fieldErrors);
    setError('');
    return !Object.keys(fieldErrors).length;
  };
  // Turns chosen with nobody in them start with the people of this occurrence who are in the family, in the order the
  // choices are shown.
  const chooseAssign = (assign: RepeatAssign) => edit(assign === 'ROTATE' && !draft.rotation.length
    ? { assign, rotation: everyone.filter((id) => task.assignees.includes(id)) } : { assign });

  const showPreview = () => run(async () => {
    if (!check(draft)) return;
    try {
      setPreview(await previewTaskRepeat({ householdId, start, draft }));
    } catch (nextError) {
      setError(taskErrorMessage(nextError));
    }
  });
  const save = () => run(async () => {
    if (!draft.enabled && !active) {
      setErrors({});
      setError('반복 사용을 고르면 규칙을 저장할 수 있어요.');
      return;
    }
    if (!check(draft)) return;
    const input = { householdId, occurrenceId: task.occurrence_id, expectedVersion: task.version, draft };
    try {
      await setTaskRepeat(input, requestFor(pending, input));
      pending.current = null;
      onSaved();
    } catch (nextError) {
      if (isStaleTaskError(nextError)) onStale(taskErrorMessage(nextError));
      else setError(taskErrorMessage(nextError));
      // Someone of the order has left: with the list read again they show as gone.
      if (errorText(nextError) === 'ASSIGNEE_NOT_MEMBER') members.retry();
    }
  });

  return <Card>
    <Heading>반복 설정</Heading>
    <Body>{`할 일: ${task.title}`}</Body>
    <Body>{`시작: ${formatDue(start, task.due_time)} (이 회차)`}</Body>
    {!!notice && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{notice}</Text>}
    <ChoiceGroup label="반복 사용" options={enabledChoices} value={draft.enabled ? 'ON' : 'OFF'} disabled={busy}
      onChange={(value) => { edit({ enabled: value === 'ON' }); setErrors({}); setError(''); }} />
    {draft.enabled && <>
      <ChoiceGroup label="반복 유형" options={frequencyChoices} value={draft.frequency} disabled={busy} onChange={(frequency) => edit({ frequency })} />
      <Field label={`반복 간격 (${intervalUnits[draft.frequency]}마다, 1~365)`} value={draft.interval} keyboardType="number-pad" maxLength={3}
        error={errors.interval} onChangeText={(interval) => edit({ interval })} />
      {draft.frequency === 'WEEKLY' && <MultiChoiceGroup label="요일 (1개 이상)" options={weekdayChoices} disabled={busy}
        values={draft.weekdays.map(String)} error={errors.weekdays} onChange={(days) => edit({ weekdays: days.map(Number).sort((a, b) => a - b) })} />}
      {draft.frequency === 'MONTHLY' && <>
        <Field label="반복할 날짜 (1~31일)" value={draft.dayOfMonth} keyboardType="number-pad" maxLength={2} error={errors.dayOfMonth}
          onChangeText={(dayOfMonth) => edit({ dayOfMonth })} />
        {Number(draft.dayOfMonth) >= 29 && <Body>{`그날이 없는 달은 말일에 만들고, 다음 달은 다시 ${Number(draft.dayOfMonth)}일에 만들어요.`}</Body>}
      </>}
      <ChoiceGroup label="종료 조건" options={endChoices} value={draft.endType} disabled={busy} onChange={(endType) => edit({ endType })} />
      {draft.endType === 'ON_DATE' && <>
        <DateField label="종료일 (예: 2027-12-31)" value={draft.endDate} error={errors.endDate} onChangeText={(endDate) => edit({ endDate })}
          presets={laterDays(today, [3, 6, 12])} today={today} min={today} disabled={busy} />
      </>}
      {offersTurns && <ChoiceGroup label="담당 방식" options={assignChoices} value={draft.assign} disabled={busy} onChange={chooseAssign} />}
      {rotating ? <>
        {members.status === 'ready' && <MultiChoiceGroup label={`돌아가며 맡을 가족 (${minRotation}명 이상, 누른 순서대로)`} options={turnChoices}
          values={draft.rotation} error={errors.rotation} disabled={busy} onChange={(rotation) => edit({ rotation })} />}
        {members.status === 'loading' && <Body>가족 목록을 불러오고 있어요.</Body>}
        {/* An order with someone who has left cannot be saved, so it is not told as turns. */}
        {departed.length > 0 ? <Body>가족 공간에서 나간 사람이 순서에 있어요. 눌러서 빼 주세요.</Body>
          : draft.rotation.length >= minRotation
            ? <Body>{`이 회차 담당은 그대로예요(${assigneeSummary(task.assignees, me, names)}). 다음 회차부터 ${turns.map((id) => memberLabel(id, me, names)).join(' → ')} 순서로 한 명씩 맡아요.`}</Body>
            : <Body>{`${minRotation}명 이상 고르면 누른 순서대로 한 명씩 돌아가며 맡아요.`}</Body>}
        <Body>순서를 바꾸려면 뺐다가 다시 골라 주세요. 이 회차의 시각·세부 단계는 앞으로 만들 회차에 그대로 들어가요.</Body>
      </> : <>
        <Body>{`매 회차 담당: ${assigneeSummary(task.assignees, me, names)}${task.due_time ? ` · ${task.due_time.slice(0, 5)}` : ''}`}</Body>
        <Body>이 회차의 담당·시각·세부 단계가 앞으로 만들 회차에 그대로 들어가요. 나중에 바꾸면 반복을 다시 저장해 주세요.</Body>
      </>}
      {members.status === 'error' && <>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{members.error}</Text>
        <Button variant="outline" label="가족 목록 다시 불러오기" onPress={members.retry} />
      </>}
      <Field label="미리 알림 (며칠 전, 0~30)" value={draft.notifyBefore} keyboardType="number-pad" maxLength={2} error={errors.notifyBefore}
        onChangeText={(notifyBefore) => edit({ notifyBefore })} />
      <Body>회차마다 기한의 이 일수 전에 알림을 보내요(0이면 기한 당일, 시각이 없으면 오전 9시).</Body>
      {valid && <Body>{`규칙: ${describeRepeatDraft(draft)}`}</Body>}
      <Button variant="outline" label={busy ? '계산하는 중…' : '예정일 보기'} disabled={busy} onPress={() => void showPreview()} />
      {preview && <View accessibilityLabel="다음 예정일">
        <Heading>{preview.length ? `다음 예정일 ${preview.length}회` : '다음 예정일'}</Heading>
        {preview.length ? preview.map((day) => <Body key={day}>{formatDue(day, task.due_time)}</Body>) : <Body>조건에 맞는 날짜가 없어요.</Body>}
        {!preview.includes(start) && preview.length > 0 && <Body>{`이 회차(${formatDue(start, null)})는 그대로 두고 다음 날짜부터 규칙을 따라요.`}</Body>}
        {preview.some((day) => day < today) && <Body>오늘보다 지난 날짜는 새로 만들지 않고 오늘부터 만들어요.</Body>}
      </View>}
    </>}
    {active && draft.enabled && <Body>이 회차부터 바뀌어요. 이후 아직 손대지 않은 회차는 새 규칙으로 다시 만들고, 완료했거나 바꾼 회차는 그대로 남아요.</Body>}
    {active && !draft.enabled && <Body>반복을 끄면 이 회차 다음부터 만들지 않아요. 지난 회차와 완료 기록은 그대로 남아요.</Body>}
    <Button label={busy ? '저장하는 중…' : '저장'} disabled={busy} onPress={() => void save()} />
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    <Button variant="outline" label="취소" disabled={busy} onPress={onCancel} />
  </Card>;
}
