import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { ItemList } from '@/features/items/ItemList';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel, orderMembers } from '@/features/household/members';
import { useHouseholdMembers } from '@/features/household/useMembers';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { formatDay, householdToday, isCalendarDate } from '@/shared/dates';
import { errorCode, errorText } from '@/shared/errors';
import { Body, Button, Card, ChoiceGroup, Field, Heading, MultiChoiceGroup, PictureChoiceGroup } from '@/shared/ui/components';
import { DateField, TimeField, soonDays } from '@/shared/ui/DateField';
import {
  createDeadlineTask, createTask, draftOfTask, isStaleTaskError, newTaskDraft, taskErrorMessage, taskPriorityChoices, updateTask, validateTaskDraft,
  type Task, type TaskDeadlineLink, type TaskDraft, type TaskFieldErrors, type TaskItemLink,
} from './tasks';
import { taskPictureChoices } from './pictures';
import { describeRepeatDraft, firstRepeatDay, oncePlan, planDraft, setTaskRepeat, validateRepeatPlan, type RepeatPlanErrors } from './repeat';
import { RepeatPlanFields } from './RepeatFields';
import { requestFor } from './useTasks';

type Props = {
  householdId: string;
  /** Edit mode when present (TSK-002 EDIT); otherwise a new task, optionally linked to `initialItem`. */
  task?: Task;
  initialItem?: TaskItemLink | null;
  /** Create mode: a prep task for this deadline (EXP003_BTN_CreateTask); its readers are the only assignees. */
  deadline?: TaskDeadlineLink;
  /** Create mode: the due date to start from (CAL001_BTN_Add on a chosen day); today otherwise. */
  initialDueDate?: string;
  /** Create mode: the name to start from (S23-F, an idea for a birthday). */
  initialTitle?: string;
  onSaved: (occurrenceId: string) => void;
  onCancel: () => void;
  /** Edit mode: replace the form with the latest stored copy. */
  onReload?: () => void;
};

const notifyChoices = [{ value: 'ON', label: '받기' }, { value: 'OFF', label: '받지 않기' }] as const;
const pictureNotReady = '그림은 서버를 업데이트한 뒤에 붙일 수 있어요. 그림을 \'없음\'으로 두고 저장해 주세요.';

/** TSK-002: a title and at least one assignee; due date (today by default), time, priority, item and notify are optional. */
export function TaskForm({ householdId, task, initialItem = null, deadline, initialDueDate, initialTitle = '', onSaved, onCancel, onReload }: Props) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  // What a prep task is for, in its own word.
  const what = deadline?.birthday ? '생일' : '만료일';
  const [baseline] = useState<TaskDraft>(() => (task ? draftOfTask(task)
    : { ...newTaskDraft(initialDueDate ?? householdToday(), me ?? null), item: initialItem, title: initialTitle }));
  const [draft, setDraft] = useState(baseline);
  const [pickingItem, setPickingItem] = useState(false);
  const [errors, setErrors] = useState<TaskFieldErrors>({});
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // S24-C, create mode only: once or a repeat is chosen here, and the day is then where the repeat starts.
  const repeatable = !task && !deadline;
  const [plan, setPlan] = useState(oncePlan);
  const [planErrors, setPlanErrors] = useState<RepeatPlanErrors>({});
  // A rule is saved from a stored occurrence (S11). When only the rule failed, this is the task already made.
  const [made, setMade] = useState<Awaited<ReturnType<typeof createTask>> | null>(null);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const pendingRepeat = useRef<PendingRequest>(null);
  const members = useHouseholdMembers(householdId);
  const dirty = plan !== oncePlan || JSON.stringify(draft) !== JSON.stringify(baseline);
  const typedDay = draft.dueDate.trim();
  const start = isCalendarDate(typedDay) ? typedDay : householdToday();
  const repeat = planDraft(plan, start);
  const repeats = repeatable && repeat.enabled;
  const edit = (changes: Partial<TaskDraft>) => {
    setDraft((current) => ({ ...current, ...changes }));
    setConfirmDiscard(false);
  };
  // D-10: a prep task is assigned only to people who can read its deadline.
  const active = orderMembers(members.members, me).filter((member) => !deadline || deadline.allowedAssignees.includes(member.user_id));
  // Someone chosen earlier who has since left (or can no longer read the deadline) stays visible, so they can be taken off.
  const departed = draft.assignees.filter((id) => members.status === 'ready' && !active.some((member) => member.user_id === id));
  const stillHere = (id: string) => members.members.some((member) => member.user_id === id);
  const assigneeChoices = [
    ...active.map((member) => ({ value: member.user_id, label: memberLabel(member.user_id, me, names) })),
    ...departed.map((id) => ({ value: id, label: `${memberLabel(id, me, names)} (${deadline && stillHere(id) ? `이 ${what}을 볼 수 없음` : '가족 공간에서 나감'})` })),
  ];

  // The task stays made whatever happens here, so trying again sends only the rule.
  const saveRepeat = async (receipt: NonNullable<typeof made>) => {
    const input = { householdId, occurrenceId: receipt.occurrence_id, expectedVersion: receipt.version, draft: repeat };
    try {
      await setTaskRepeat(input, requestFor(pendingRepeat, input));
      pendingRepeat.current = null;
      onSaved(receipt.occurrence_id);
    } catch (nextError) {
      setMade(receipt);
      setError(taskErrorMessage(nextError));
    }
  };
  const retryRepeat = (receipt: NonNullable<typeof made>) => run(async () => {
    setError('');
    await saveRepeat(receipt);
  });

  const save = () => run(async () => {
    const fieldErrors = validateTaskDraft(draft);
    const nextPlanErrors = repeats ? validateRepeatPlan(plan, start) : {};
    if (deadline && !fieldErrors.assignees && draft.assignees.some((id) => !deadline.allowedAssignees.includes(id))) {
      fieldErrors.assignees = `이 ${what}을 볼 수 있는 가족만 담당할 수 있어요. 볼 수 없는 담당자를 빼 주세요.`;
    }
    if (repeats && !fieldErrors.dueDate && !typedDay) fieldErrors.dueDate = '반복을 시작할 날짜를 정해 주세요.';
    setErrors(fieldErrors);
    setPlanErrors(nextPlanErrors);
    setError('');
    if (Object.keys(fieldErrors).length || Object.keys(nextPlanErrors).length) return;
    const values = { householdId, ...draft };
    try {
      if (task) {
        const input = { ...values, occurrenceId: task.occurrence_id, expectedVersion: task.version };
        const receipt = await updateTask(input, requestFor(pending, input));
        pending.current = null;
        onSaved(receipt.occurrence_id);
        return;
      }
      if (deadline) {
        const input = { ...values, item: null, deadlineId: deadline.id };
        const receipt = await createDeadlineTask(input, requestFor(pending, input));
        pending.current = null;
        onSaved(receipt.occurrence_id);
        return;
      }
      // A repeat's first task is due on the first day the rule names, not on a day it does not.
      const input = repeats ? { ...values, dueDate: firstRepeatDay(repeat, start) } : values;
      const receipt = await createTask(input, requestFor(pending, input));
      pending.current = null;
      if (repeats) await saveRepeat(receipt);
      else onSaved(receipt.occurrence_id);
    } catch (nextError) {
      const reason = errorText(nextError);
      // S23-K: a server before migration 42 keeps no pictures (PGRST202 for a command with one).
      setError(draft.picture && errorCode(nextError) === 'PGRST202' ? pictureNotReady
        : deadline && errorCode(nextError) === 'PT404' ? `연결할 ${what}을 찾을 수 없어요. 삭제됐거나 볼 수 있는 범위가 바뀌었어요.`
        : deadline && reason === 'ASSIGNEE_NOT_ALLOWED' ? `${what} 준비할 일은 그 ${what}을 볼 수 있는 가족만 담당할 수 있어요. 담당자를 다시 골라 주세요.`
          : taskErrorMessage(nextError));
      if (reason === 'ASSIGNEE_NOT_MEMBER') members.retry();
      if (reason === 'ASSIGNEE_NOT_ALLOWED') deadline?.refresh?.();
      if (reason === 'ITEM_NOT_FOUND') setDraft((current) => ({ ...current, item: null }));
      setStale(!!task && isStaleTaskError(nextError));
    }
  });

  if (pickingItem) {
    return <ItemList householdId={householdId} mode={{
      kind: 'select',
      onSelect: (item) => { edit({ item: { id: item.id, name: item.name } }); setPickingItem(false); },
      onCancel: () => setPickingItem(false),
    }} />;
  }

  if (made) {
    return <Card>
      <Heading>반복은 아직 저장하지 못했어요</Heading>
      <Body>{`'${draft.title.trim()}'은(는) 한 번 하는 집안일로 등록됐어요. 반복만 다시 저장하면 돼요.`}</Body>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>
      <Button label={busy ? '저장하는 중…' : '반복 다시 저장'} disabled={busy} onPress={() => void retryRepeat(made)} />
      <Button variant="outline" label="반복 없이 두기" disabled={busy} onPress={() => onSaved(made.occurrence_id)} />
    </Card>;
  }

  return <Card>
    {deadline && <Body>{`준비할 ${what}: ${deadline.title}. 이 ${what}을 볼 수 있는 가족만 보고 맡을 수 있어요.`}</Body>}
    {task?.repeat && <Body>반복 집안일의 한 회차예요. 기한·시간·담당은 이 회차만, 나머지는 반복 전체가 바뀌어요. 앞으로의 담당·시간은 반복 설정에서 바꿔요.</Body>}
    <Field label="집안일 이름" value={draft.title} onChangeText={(title) => edit({ title })} error={errors.title} maxLength={100} />
    {/* S23-K: not for a deadline's task (made by its own command), nor where the server keeps no pictures yet. */}
    {!deadline && draft.picture !== undefined && <PictureChoiceGroup label="그림 (선택)" options={taskPictureChoices} value={draft.picture}
      onChange={(picture) => edit({ picture })} disabled={busy} />}
    {members.status === 'ready' && <MultiChoiceGroup label="담당자 (1명 이상)" options={assigneeChoices} values={draft.assignees}
      onChange={(assignees) => edit({ assignees })} error={errors.assignees} disabled={busy} />}
    {members.status === 'loading' && <Body>가족 목록을 불러오고 있어요.</Body>}
    {members.status === 'error' && <>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{members.error}</Text>
      <Button variant="outline" label="가족 목록 다시 불러오기" onPress={members.retry} />
    </>}
    {repeatable && <RepeatPlanFields plan={plan} draft={repeat} errors={planErrors} disabled={busy}
      onChange={(next) => { setPlan(next); setPlanErrors({}); setConfirmDiscard(false); }} />}
    <DateField label={repeats ? '시작일 (예: 2026-03-01)' : '기한 (선택, 예: 2026-03-01)'} value={draft.dueDate} onChangeText={(dueDate) => edit({ dueDate })}
      error={errors.dueDate} presets={soonDays(householdToday())} disabled={busy} clearable={!repeats} />
    {repeats && !!typedDay && !Object.keys(validateRepeatPlan(plan, start)).length
      && <Body>{`${describeRepeatDraft(repeat)} · 처음은 ${formatDay(firstRepeatDay(repeat, start))}`}</Body>}
    <TimeField label="시간 (선택, 예: 09:30)" value={draft.dueTime} onChangeText={(dueTime) => edit({ dueTime })} error={errors.dueTime} disabled={busy} clearable />
    <ChoiceGroup label="우선순위" options={taskPriorityChoices} value={draft.priority} onChange={(priority) => edit({ priority })} disabled={busy} />
    {!deadline && <>
      <Body>{draft.item ? `관련 물건: ${draft.item.name}` : '관련 물건 없음'}</Body>
      <Button variant="outline" label={draft.item ? '관련 물건 바꾸기' : '관련 물건 선택 (선택)'} disabled={busy} onPress={() => setPickingItem(true)} />
      {draft.item && <Button variant="outline" label="물건 연결 해제" disabled={busy} onPress={() => edit({ item: null })} />}
    </>}
    <Field label="설명 (선택)" value={draft.description} onChangeText={(description) => edit({ description })} error={errors.description}
      multiline numberOfLines={4} maxLength={1000} textAlignVertical="top" style={{ height: 'auto', minHeight: 96 }} />
    <ChoiceGroup label="알림" options={notifyChoices} value={draft.notify ? 'ON' : 'OFF'} onChange={(value) => edit({ notify: value === 'ON' })} disabled={busy} />
    <Body>기한 시각(없으면 오전 9시)에 담당자(없으면 등록한 사람)에게 알려요. 기한이 없으면 보내지 않아요.</Body>
    {repeats && <Body>{"끝나는 날과 돌아가며 맡기는 저장한 뒤 '반복 설정'에서 정해요."}</Body>}
    <Button label={busy ? '저장하는 중…' : '저장'} disabled={busy || stale} onPress={() => void save()} />
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {stale && onReload && <Button variant="outline" label="최신 내용 다시 불러오기" onPress={onReload} />}
    {confirmDiscard ? <>
      <Heading>작성 중인 내용을 버릴까요?</Heading>
      <Button variant="danger" label="버리고 나가기" onPress={onCancel} />
      <Button variant="outline" label="계속 작성" onPress={() => setConfirmDiscard(false)} />
    </> : <Button variant="outline" label="취소" disabled={busy} onPress={() => (dirty ? setConfirmDiscard(true) : onCancel())} />}
  </Card>;
}
